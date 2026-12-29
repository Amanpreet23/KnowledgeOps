"""Ingestion: (1) full sync of the docs folder, (2) one-document jobs for the admin panel.

Both write to Pinecone and Postgres, so they share one lock and never run at the same time.
"""
import asyncio
import hashlib
import logging
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID
from dotenv import load_dotenv
from pinecone import Pinecone
from tortoise.transactions import in_transaction

from database.models import ChunkMetadata, Document, IngestStatus
from utils.helper import chunk_file, scan_docs

load_dotenv()

logger = logging.getLogger(__name__)

NS = os.getenv("PINECONE_NAMESPACE", "django-docs")
BATCH = int(os.getenv("BATCH",96) )          # max documents per upsert request on an index that embeds a field
DELETE_BATCH = int(os.getenv("DELETE_BATCH",1000))  # max ids per delete request
MAX_FAILURES = int(os.getenv("max_failures",5))      # full run: stop after this many failed files
CHUNKER_VERSION = "1"  # bump when the cleaning/chunking rules change, to force re-embedding

_lock = threading.Lock()          # guards the full-run status slot
_write_lock = asyncio.Lock()      # only one writer to Pinecone/Postgres at a time
status = {"state": "idle"}        # full-run status (in memory)


def _now():
    return datetime.now(timezone.utc)


def _fresh_status(dry_run):
    return {
        "state": "running", "dry_run": dry_run,
        "files_scanned": 0, "files_total": 0, "files_done": 0, "files_failed": 0,
        "files_new": 0, "files_changed": 0, "files_skipped": 0, "files_removed": 0,
        "chunks_upserted": 0, "tokens_used": 0,
        "summary": None, "error": None, "errors": [],
        "started_at": _now().isoformat(), "finished_at": None,
    }


def try_start(dry_run: bool) -> bool:
    """Claim the single full-run slot. False if a full run is already active."""
    with _lock:
        if status.get("state") == "running":
            return False
        status.clear()
        status.update(_fresh_status(dry_run))
        return True


def _file_hash(text: str) -> str:
    return hashlib.sha256(f"{CHUNKER_VERSION}\n{text}".encode()).hexdigest()


# ---------- Pinecone helpers (blocking; always called through asyncio.to_thread) ----------
def _get_index():
    pc = Pinecone(api_key=os.environ["PINECONE_API_KEY"])
    return pc.index(name=os.getenv("PINECONE_INDEX", "knowledge-ops"))


def _wait_until_empty(index, timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        try:
            r = index.documents.search(
                namespace=NS, top_k=1,
                score_by=[{"type": "embed", "fields": ["chunk_text"], "query": "django"}],
            )
        except Exception:
            return   # namespace gone or empty
        if not r.matches:
            return
        time.sleep(3)
    raise RuntimeError("Namespace did not empty within the timeout")


def _wipe(index):
    index.documents.delete(namespace=NS, delete_all=True)
    _wait_until_empty(index)


def _upsert_with_retry(index, batch, tries=4):
    for attempt in range(tries):
        try:
            return index.documents.upsert(namespace=NS, documents=batch)
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(2 ** attempt * 2)   # 2s, 4s, 8s


def _delete_ids(index, ids):
    for i in range(0, len(ids), DELETE_BATCH):
        index.documents.delete(namespace=NS, ids=ids[i:i + DELETE_BATCH])


# ---------- one file (used by both the full run and the single-document jobs) ----------
async def _sync_file(index, path, text, content_hash, on_batch=None):
    """on_batch(batch_size, total_chunks, tokens_used) is called after each uploaded batch."""
    records = chunk_file(path, text)
    documents = [{
        "_id": r["id"], "title": r["title"], "chunk_text": r["chunk_text"],
        "path": r["path"], "section": r["section"],
    } for r in records]
    new_ids = {d["_id"] for d in documents}
    if on_batch:
        on_batch(0, len(documents), 0)  # lets the status show "0 of N" before the first batch finishes


    doc = await Document.get_or_none(path=path)
    old_ids = []
    if doc:
        old_ids = await ChunkMetadata.filter(document=doc).values_list("id", flat=True)

    # 1) Pinecone first
    for i in range(0, len(documents), BATCH):
        batch = documents[i:i + BATCH]
        resp = await asyncio.to_thread(_upsert_with_retry, index, batch)
        usage = getattr(resp, "usage", None)
        tokens = getattr(usage, "embed_total_tokens", 0) or 0
        if on_batch:
            on_batch(len(batch), len(documents), tokens)

    stale = [i for i in old_ids if i not in new_ids]
    if stale:
        await asyncio.to_thread(_delete_ids, index, stale)

    # 2) Postgres only after Pinecone succeeded
    title = (records[0]["title"] if records else path.rsplit("/", 1)[-1])[:255]
    async with in_transaction():
        if doc is None:
            doc = await Document.create(
                path=path, name=title, content_hash=content_hash,
                chunk_count=len(records), status=IngestStatus.INDEXED,
                error=None, last_ingested_at=_now(),
            )
        else:
            doc.name = title
            doc.content_hash = content_hash
            doc.chunk_count = len(records)
            doc.status = IngestStatus.INDEXED
            doc.error = None
            doc.last_ingested_at = _now()
            await doc.save()
        await ChunkMetadata.filter(document=doc).delete()
        await ChunkMetadata.bulk_create([
            ChunkMetadata(id=r["id"], document=doc, chunk_index=n, section=r["section"])
            for n, r in enumerate(records)
        ])


async def _mark_failed(path, error):
    await Document.update_or_create(
        path=path,
        defaults={
            "name": path.rsplit("/", 1)[-1][:255],
            "content_hash": "",   # empty hash guarantees a retry on the next run
            "status": IngestStatus.FAILED,
            "error": error[:2000],
        },
    )


# Part 1: full run (whole docs folder)
def _full_run_progress(batch_size, total_chunks, tokens):
    status["chunks_upserted"] += batch_size
    status["tokens_used"] += tokens


async def run_ingestion(dry_run: bool = True, limit_files: int | None = None):
    """Call try_start() first. Waits for any single-document job in progress."""
    async with _write_lock:
        await _run_ingestion_unlocked(dry_run, limit_files)


async def _run_ingestion_unlocked(dry_run, limit_files):
    try:
        files = await asyncio.to_thread(scan_docs, limit_files)
        status["files_scanned"] = len(files)

        existing = {d.path: d for d in await Document.all()}
        hashes = {p: _file_hash(t) for p, t in files}

        todo = [(p, t) for p, t in files
                if p not in existing
                or existing[p].status != IngestStatus.INDEXED
                or existing[p].content_hash != hashes[p]]
        # a limited run only sees part of the folder, so it never treats other files as removed
        removed = [] if limit_files else [p for p in existing if p not in hashes]

        status["files_total"] = len(todo)
        status["files_new"] = sum(1 for p, _ in todo if p not in existing)
        status["files_changed"] = len(todo) - status["files_new"]
        status["files_skipped"] = len(files) - len(todo)
        status["files_removed"] = len(removed)

        if dry_run:
            chunks = await asyncio.to_thread(
                lambda: sum(len(chunk_file(p, t)) for p, t in todo)
            )
            status["summary"] = {"chunks_to_upsert": chunks}
            status["state"] = "completed"
            return

        index = await asyncio.to_thread(_get_index)

        if not existing:   # nothing tracked yet: clear any leftover vectors (e.g. test data)
            await asyncio.to_thread(_wipe, index)

        for path, text in todo:
            try:
                await _sync_file(index, path, text, hashes[path], on_batch=_full_run_progress)
            except Exception as e:
                status["files_failed"] += 1
                status["errors"] = (status["errors"] + [f"{path}: {type(e).__name__}: {e}"[:300]])[-10:]
                await _mark_failed(path, f"{type(e).__name__}: {e}")
                if status["files_failed"] >= MAX_FAILURES:
                    raise RuntimeError(f"Stopped after {MAX_FAILURES} failed files")
            status["files_done"] += 1

        for path in removed:
            doc = existing[path]
            ids = await ChunkMetadata.filter(document=doc).values_list("id", flat=True)
            if ids:
                await asyncio.to_thread(_delete_ids, index, list(ids))
            await doc.delete()   # chunk rows go with it (cascade)

        status["state"] = "completed" if status["files_failed"] == 0 else "completed_with_errors"
    except Exception as e:
        status["state"] = "failed"
        status["error"] = f"{type(e).__name__}: {e}"
    finally:
        status["finished_at"] = _now().isoformat()


# Part 2: one-document jobs (admin panel): queue + a single worker
_queue: asyncio.Queue = asyncio.Queue()
_queued: set = set()          # ids waiting or running, to ignore double clicks
_stages: dict[str, dict] = {}  # live detail for the status endpoint, e.g. embedding 24 of 60


def _abs_path(rel: str) -> Path:
    """Resolve a document path inside DOCS_DIR, refusing anything that escapes it."""
    base = Path(os.environ["DOCS_DIR"]).resolve()
    target = (base / rel).resolve()
    if base not in target.parents:
        raise ValueError("Path is outside the docs folder")
    return target


def _read_file(rel: str) -> str:
    path = _abs_path(rel)
    if not path.is_file():
        raise FileNotFoundError(f"File not found on disk: {rel}")
    return path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")


def get_stage(document_id) -> dict | None:
    return _stages.get(str(document_id))


async def enqueue(document_id: UUID) -> bool:
    """Queue a document (its row must exist and its file be on disk). False if already queued."""
    if document_id in _queued:
        return False
    _queued.add(document_id)
    await _queue.put(document_id)
    return True


async def recover_interrupted() -> int:
    """Run once at startup: jobs cut off by a restart are marked failed so they can be retried."""
    return await Document.filter(
        status__in=[IngestStatus.PENDING, IngestStatus.PROCESSING]
    ).update(
        status=IngestStatus.FAILED,
        error="Interrupted by a server restart. Use reindex to retry.",
        content_hash="",
    )


async def _process_document(document_id: UUID):
    key = str(document_id)
    doc = await Document.get_or_none(id=document_id)
    if doc is None:
        return
    try:
        await Document.filter(id=document_id).update(status=IngestStatus.PROCESSING, error=None)
        _stages[key] = {"stage": "reading", "chunks_done": 0, "chunks_total": 0, "tokens_used": 0}

        text = await asyncio.to_thread(_read_file, doc.path)
        content_hash = _file_hash(text)
        index = await asyncio.to_thread(_get_index)

        _stages[key]["stage"] = "embedding"

        def on_batch(batch_size, total_chunks, tokens):
            st = _stages[key]
            st["chunks_done"] += batch_size
            st["chunks_total"] = total_chunks
            st["tokens_used"] += tokens

        await _sync_file(index, doc.path, text, content_hash, on_batch=on_batch)
    except Exception as e:
        logger.exception("Document job failed: %s", doc.path)
        await Document.filter(id=document_id).update(
            status=IngestStatus.FAILED,
            error=f"{type(e).__name__}: {e}"[:2000],
            content_hash="",   # guarantees a retry later
        )
    finally:
        _stages.pop(key, None)


async def worker():
    """Start once at app startup (asyncio.create_task(worker())). Processes jobs one by one."""
    while True:
        document_id = await _queue.get()
        try:
            async with _write_lock:
                await _process_document(document_id)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Worker error")
        finally:
            _queued.discard(document_id)
            _queue.task_done()


class DocumentBusy(Exception):
    """An ingestion job is running, or this document is queued or being processed."""


def _delete_file(rel: str):
    _abs_path(rel).unlink(missing_ok=True)


async def remove_document(document_id: UUID) -> bool:
    """Delete vectors, then the file, then the database rows. False if the document doesn't exist."""
    if _write_lock.locked():
        raise DocumentBusy()
    async with _write_lock:
        doc = await Document.get_or_none(id=document_id)
        if doc is None:
            return False
        if doc.status in (IngestStatus.PENDING, IngestStatus.PROCESSING):
            raise DocumentBusy()

        # Known chunk ids, plus the ids the file would produce (catches vectors from a half-failed upload)
        ids = set(await ChunkMetadata.filter(document=doc).values_list("id", flat=True))
        try:
            text = await asyncio.to_thread(_read_file, doc.path)
            ids.update(r["id"] for r in await asyncio.to_thread(chunk_file, doc.path, text))
        except FileNotFoundError:
            pass

        if ids:
            index = await asyncio.to_thread(_get_index)
            await asyncio.to_thread(_delete_ids, index, list(ids))
        await asyncio.to_thread(_delete_file, doc.path)
        await doc.delete()   # chunk rows go with it (cascade)
        return True
