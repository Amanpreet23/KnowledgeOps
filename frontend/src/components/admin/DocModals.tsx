import { useState } from "react";
import { deleteDocument, ingestionStatus, replaceDocument, startIngestion, type Doc } from "../../lib/admin";
import { Icon } from "../Icon";
import { DialogHead, Modal, errText, fmtSize, useToast } from "./ui";

export function FilePick({ file, onFile }: { file: File | null; onFile: (f: File | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={over ? "a-drop over" : "a-drop"}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onFile(f);
      }}
    >
      <Icon name="up" />
      {file ? (
        <>
          <div className="grow min0"><b className="tx">{file.name}</b><small>{fmtSize(file.size)} &middot; ready to upload</small></div>
          <button type="button" className="ibtn" aria-label="Remove file" onClick={() => onFile(null)}><Icon name="x" /></button>
        </>
      ) : (
        <div className="grow">
          Drop a file here or <label className="a-lnk">browse<input type="file" className="a-vh" onChange={(e) => onFile(e.target.files?.[0] ?? null)} /></label>
        </div>
      )}
    </div>
  );
}

export function DeleteDocModal({ doc, onClose, onDeleted }: { doc: Doc; onClose: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      await deleteDocument(doc.id);
      toast({ tone: "ok", title: `${doc.name} deleted` });
      onDeleted();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal label="Delete document" onClose={onClose} locked={busy}>
      <DialogHead icon="trash" tone="r" title={`Delete ${doc.name}?`}>
        This removes the file and its {doc.chunk_count} chunks from the knowledge base. The assistant stops answering from it right away. This can't be undone.
      </DialogHead>
      <div className="a-well"><Icon name="doc" /><span className="mono">{doc.path}</span></div>
      {err && <p className="a-inerr" role="alert">{err}</p>}
      <div className="a-ft">
        <button type="button" className="a-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="a-btn dd" onClick={go} disabled={busy}><Icon name="trash" />{busy ? "Deleting" : "Delete document"}</button>
      </div>
    </Modal>
  );
}

export function ReplaceModal({ doc, onClose, onDone }: { doc: Doc; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await replaceDocument(doc.id, file);
      toast({ tone: "info", title: `Reindexing ${doc.name}`, text: `About ${r.estimated_chunks ?? "?"} chunks. Status updates on this page.` });
      onDone();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal label="Replace file" onClose={onClose} locked={busy}>
      <DialogHead icon="up" tone="g" title={`Replace ${doc.name}`}>
        The path stays the same. To move a document, delete it and upload it again.
      </DialogHead>
      <FilePick file={file} onFile={setFile} />
      {err && <p className="a-inerr" role="alert">{err}</p>}
      <div className="a-ft">
        <button type="button" className="a-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="a-btn p" onClick={go} disabled={!file || busy}>{busy ? "Uploading" : "Replace and reindex"}</button>
      </div>
    </Modal>
  );
}

const pretty = (v: unknown) => {
  try { return JSON.stringify(v, null, 2).slice(0, 3000); } catch { return String(v); }
};

export function BulkModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [dry, setDry] = useState(true);
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);

  async function run() {
    const n = limit.trim() === "" ? null : Number(limit);
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 1000)) {
      setErr("Limit must be a whole number from 1 to 1000, or empty for all files.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      setOut(pretty(await startIngestion(dry, n)));
      if (!dry) onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    try { setState(pretty(await ingestionStatus())); } catch (e) { setState(errText(e)); }
  }

  return (
    <Modal label="Bulk ingestion" onClose={onClose} locked={busy}>
      <DialogHead icon="layers" tone="g" title="Bulk ingestion">Index the files in the server's document folder.</DialogHead>
      <div className="a-well between">
        <div><b>Dry run</b><small>List what would be indexed without changing anything.</small></div>
        <button type="button" role="switch" aria-checked={dry} aria-label="Dry run" className={dry ? "a-sw on" : "a-sw"} onClick={() => setDry(!dry)} disabled={busy || out !== null}><i /></button>
      </div>
      <label className="a-lb" htmlFor="lim">Limit files</label>
      <div className="a-in"><input id="lim" type="number" min={1} max={1000} inputMode="numeric" placeholder="All files" value={limit} disabled={busy || out !== null} onChange={(e) => setLimit(e.target.value)} /></div>
      <p className="a-hint">Optional. From 1 to 1000.</p>
      {err && <p className="a-inerr" role="alert">{err}</p>}
      {out !== null && <pre className="a-pre sm" aria-label="Server response">{out}</pre>}
      {state !== null && <pre className="a-pre sm" aria-label="Ingestion status">{state}</pre>}
      <div className="a-ft">
        {out !== null ? (
          <>
            <button type="button" className="a-btn" onClick={check}>Check status</button>
            <button type="button" className="a-btn p" onClick={onClose}>Done</button>
          </>
        ) : (
          <>
            <button type="button" className="a-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="a-btn p" onClick={run} disabled={busy}>{busy ? "Working" : dry ? "Run dry run" : "Start ingestion"}</button>
          </>
        )}
      </div>
    </Modal>
  );
}
