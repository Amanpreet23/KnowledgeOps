import asyncio
import os
import re
import tempfile
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from tortoise.exceptions import IntegrityError
from tortoise.expressions import Q

from database import models
from database.models import IngestStatus
from database.pydantic_models import (
    Document, DocumentContent, DocumentDetails, DocumentPage, DocumentStatusOut,
    DocumentUpload, Section,
)
from utils.helper import chunk_file, require_admin_access
import logging
from utils.ingestion_helper import DocumentBusy, enqueue, get_stage, remove_document

logger = logging.getLogger(__name__)

document_router = APIRouter(
    prefix="/admin/documents",
    tags=["Admin: Documents"],
    dependencies=[Depends(require_admin_access)],
)

MAX_UPLOAD_BYTES = 300 * 1024
MAX_DEPTH = 6
PATH_RE = re.compile(r"^[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*$")
EXCLUDED_DIRS = {d.strip() for d in os.getenv("EXCLUDE_DIRS", "").split(",") if d.strip()}

SortField = Literal[
    "path", "-path", "last_ingested_at", "-last_ingested_at", "created_at", "-created_at"
]


# Helpers
def validate_doc_path(raw: str) -> str:
    path = (raw or "").strip()
    if not path or len(path) > 255:
        raise HTTPException(422, "Path is required and must be at most 255 characters")
    if not PATH_RE.match(path):
        raise HTTPException(
            422, "Path may only contain letters, digits, '.', '_', '-' and '/' "
                 "(no leading slash, spaces or backslashes)")
    parts = path.split("/")
    if len(parts) > MAX_DEPTH:
        raise HTTPException(422, f"Path may be at most {MAX_DEPTH} levels deep")
    if any(p.startswith(".") for p in parts):
        raise HTTPException(422, "Hidden or relative path segments are not allowed")
    if not path.endswith(".txt"):
        raise HTTPException(422, "Only .txt files are supported")
    if any(p in EXCLUDED_DIRS for p in parts[:-1]):
        raise HTTPException(422, "That folder is excluded from ingestion")
    return path


def _target(path: str) -> Path:
    base = Path(os.environ["DOCS_DIR"]).resolve()
    target = (base / path).resolve()
    if base not in target.parents:
        raise HTTPException(422, "Path is outside the docs folder")
    return target


def _write_atomic(target: Path, data: bytes):
    """Write to a temp file, then rename, so a crash never leaves a half-written document."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=target.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except Exception:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


async def read_upload_text(file: UploadFile) -> str:
    """Read and validate an uploaded .txt file. Raises 413/422 with a clear message."""
    data = await file.read(MAX_UPLOAD_BYTES + 1)   # never read more than the cap
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File is larger than {MAX_UPLOAD_BYTES // 1024} KB")
    if not data.strip():
        raise HTTPException(422, "File is empty")
    if b"\x00" in data:
        raise HTTPException(422, "This doesn't look like a text file")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(422, "File must be UTF-8 text")
    return text.replace("\r\n", "\n")


async def _claim(document_id: UUID) -> bool:
    """Atomically move INDEXED/FAILED -> PENDING. False if the document is busy (or gone).
    This is what stops two admins from editing the same document at once."""
    changed = await models.Document.filter(
        id=document_id, status__in=[IngestStatus.INDEXED, IngestStatus.FAILED]
    ).update(status=IngestStatus.PENDING, error=None)
    return changed > 0


async def _enqueue_or_fail(document_id: UUID):
    """Queue the job. If it was somehow already queued, leave a recoverable 'failed' row."""
    if not await enqueue(document_id):
        await models.Document.filter(id=document_id).update(
            status=IngestStatus.FAILED,
            error="Could not queue the job. Use reindex to retry.",
        )
        raise HTTPException(409, "The document was busy. Please try again in a moment.")


# Read
@document_router.get("", response_model=DocumentPage)
async def list_documents(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    q: str | None = Query(None, max_length=100, description="Search in path or name"),
    status_filter: IngestStatus | None = Query(None, alias="status"),
    sort: SortField = "path",
):
    qs = models.Document.all()
    if q and q.strip():
        term = q.strip()
        qs = qs.filter(Q(path__icontains=term) | Q(name__icontains=term))
    if status_filter:
        qs = qs.filter(status=status_filter)

    total = await qs.count()
    rows = await qs.order_by(sort, "id").offset((page - 1) * page_size).limit(page_size)
    return DocumentPage(
        items=[Document.model_validate(d) for d in rows],
        total=total, page=page, page_size=page_size,
    )


@document_router.get("/{document_id}", response_model=DocumentDetails, description="List all the chunks for this document")
async def get_document(document_id: UUID):
    doc = await models.Document.get_or_none(id=document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    chunks = await models.ChunkMetadata.filter(document=doc).order_by("chunk_index")
    return DocumentDetails(
        **Document.model_validate(doc).model_dump(),
        sections=[Section(chunk_index=c.chunk_index, section=c.section) for c in chunks],
    )


@document_router.get("/{document_id}/status", response_model=DocumentStatusOut)
async def get_document_status(document_id: UUID):
    """Light endpoint for polling every few seconds."""
    doc = await models.Document.get_or_none(id=document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return DocumentStatusOut(
        id=doc.id, status=doc.status, error=doc.error,
        chunk_count=doc.chunk_count, last_ingested_at=doc.last_ingested_at,
        stage=get_stage(doc.id),   # live detail while pending/processing, otherwise None
    )


def _read_preview(path: Path, max_chars: int) -> str:
    """Read at most max_chars + 1 characters, so a huge file never loads fully into memory."""
    with open(path, encoding="utf-8", errors="replace") as f:   # text mode also normalises \r\n
        return f.read(max_chars + 1)


@document_router.get("/{document_id}/content", response_model=DocumentContent)
async def get_document_content(
    document_id: UUID,
    max_chars: int = Query(50_000, ge=1, le=300_000, description="Preview the document's context length in characters"),
):
    """The document's raw text (as stored on disk) for a preview. Not rendered HTML."""
    doc = await models.Document.get_or_none(id=document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    target = _target(doc.path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="The file is missing on disk")

    text = await asyncio.to_thread(_read_preview, target, max_chars)
    return DocumentContent(
        id=doc.id, path=doc.path, name=doc.name,
        content=text[:max_chars],
        size_bytes=target.stat().st_size,
        truncated=len(text) > max_chars,
    )


# Upload (new document)
@document_router.post("", status_code=202, response_model=DocumentUpload)
async def upload_document(
    file: UploadFile = File(...),
    path: str | None = Form(None, description="Target path, e.g. howto/my-guide.txt. Defaults to the file name."),
):
    rel = validate_doc_path(path or file.filename or "")
    text = await read_upload_text(file)

    records = await asyncio.to_thread(chunk_file, rel, text)
    if not records:
        raise HTTPException(422, "No indexable content found (the file is empty or only markup and links)")

    if await models.Document.filter(path__iexact=rel).exists():
        raise HTTPException(409, "A document with this path already exists. Use update to replace it.")
    target = _target(rel)
    if target.exists():
        raise HTTPException(409, "A file with this path already exists on disk")

    # Create the row first: the unique constraint settles any race between two uploads.
    try:
        doc = await models.Document.create(
            path=rel, name=rel.rsplit("/", 1)[-1], content_hash="",
            chunk_count=0, status=IngestStatus.PENDING,
        )
    except IntegrityError:
        raise HTTPException(409, "A document with this path already exists")

    try:
        await asyncio.to_thread(_write_atomic, target, text.encode("utf-8"))
    except Exception:
        await doc.delete()
        raise HTTPException(500, "Could not save the file")

    await _enqueue_or_fail(doc.id)   # worker: pending -> processing -> indexed/failed
    return DocumentUpload(**Document.model_validate(doc).model_dump(), estimated_chunks=len(records))


# Update (replace the content of an existing document)
@document_router.put("/{document_id}", status_code=202, response_model=DocumentUpload)
async def update_document(document_id: UUID, file: UploadFile = File(...)):
    """Replaces the content. The path stays the same (to move a document, delete it and upload again)."""
    doc = await models.Document.get_or_none(id=document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")

    text = await read_upload_text(file)
    records = await asyncio.to_thread(chunk_file, doc.path, text)
    if not records:
        raise HTTPException(422, "No indexable content found (the file is empty or only markup and links)")

    target = _target(doc.path)
    if doc.status == IngestStatus.INDEXED and target.is_file():
        current = await asyncio.to_thread(target.read_text, encoding="utf-8", errors="replace")
        if current.replace("\r\n", "\n") == text:
            raise HTTPException(409, "No changes: the content is identical to the current version. "
                                     "Use reindex to re-embed it anyway.")

    previous_status = doc.status
    if not await _claim(doc.id):
        raise HTTPException(409, "This document is being processed right now. Try again when it finishes.")

    try:
        await asyncio.to_thread(_write_atomic, target, text.encode("utf-8"))
    except Exception:
        await models.Document.filter(id=doc.id).update(status=previous_status)
        raise HTTPException(500, "Could not save the file")

    await _enqueue_or_fail(doc.id)
    doc = await models.Document.get(id=doc.id)
    return DocumentUpload(**Document.model_validate(doc).model_dump(), estimated_chunks=len(records))


# Reindex (retry a failed document, or force a re-embed)
@document_router.post("/{document_id}/reindex", status_code=202, response_model=Document)
async def reindex_document(document_id: UUID):
    doc = await models.Document.get_or_none(id=document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    if not _target(doc.path).is_file():
        raise HTTPException(409, "The file is missing on disk. Upload it again with update, or delete the document.")
    if not await _claim(doc.id):
        raise HTTPException(409, "This document is being processed right now. Try again when it finishes.")

    await _enqueue_or_fail(doc.id)
    doc = await models.Document.get(id=doc.id)
    return Document.model_validate(doc)


@document_router.delete("/{document_id}", status_code=204)
async def delete_document(document_id: UUID):
    try:
        found = await remove_document(document_id)
    except DocumentBusy:
        raise HTTPException(409, "An ingestion job is running or this document is being processed. Try again shortly.")
    except Exception:
        logger.exception("Delete failed for %s", document_id)
        raise HTTPException(500, "Delete failed part-way. It is safe to try again.")
    if not found:
        raise HTTPException(404, "Document not found")