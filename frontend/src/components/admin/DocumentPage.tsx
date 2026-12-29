import { useEffect, useState } from "react";
import {
  getDocument, getDocumentContent, getDocumentStatus, reindexDocument,
  type DocContent, type DocDetails,
} from "../../lib/admin";
import { Icon } from "../Icon";
import { Link, navigate } from "../../lib/router";
import { DeleteDocModal, ReplaceModal } from "./DocModals";
import { StatusBadge, ago, errText, fmtDate, fmtSize, useToast } from "./ui";

const MAX_ROWS = 500;
const tail = (s: string) => {
  const parts = s.replace(/\\/g, "").split(">").map((x) => x.trim());
  return { head: parts.slice(0, -1).slice(-1).join(""), leaf: parts[parts.length - 1] };
};

export default function DocumentPage({ id }: { id: string }) {
  const toast = useToast();
  const [doc, setDoc] = useState<DocDetails | null>(null);
  const [content, setContent] = useState<DocContent | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cErr, setCErr] = useState<string | null>(null);
  const [max, setMax] = useState(50000);
  const [tick, setTick] = useState(0);
  const [dialog, setDialog] = useState<"delete" | "replace" | null>(null);
  const refresh = () => setTick((t) => t + 1);

  useEffect(() => {
    let live = true;
    setErr(null);
    getDocument(id)
      .then((d) => { if (live) setDoc(d); })
      .catch((e) => { if (live) setErr(errText(e)); });
    return () => { live = false; };
  }, [id, tick]);

  useEffect(() => {
    let live = true;
    setCErr(null);
    getDocumentContent(id, max)
      .then((c) => { if (live) setContent(c); })
      .catch((e) => { if (live) setCErr(errText(e)); });
    return () => { live = false; };
  }, [id, max, tick]);

  const processing = doc?.status === "processing";
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(async () => {
      try {
        const s = await getDocumentStatus(id);
        if (s.status !== "processing") refresh();
      } catch { /* try again on the next tick */ }
    }, 3000);
    return () => clearInterval(t);
  }, [processing, id]);

  async function reindex() {
    try {
      await reindexDocument(id);
      toast({ tone: "info", title: `Reindexing ${doc?.name ?? "document"}`, text: "Status updates on this page." });
      refresh();
    } catch (e) {
      toast({ tone: "err", title: "Couldn't reindex", text: errText(e) });
    }
  }

  if (err && !doc) {
    return (
      <>
        <div className="a-top"><div><p><Link to="/console/documents" className="cr">Documents</Link></p><h1>Document not found</h1></div></div>
        <div className="err" role="alert"><span>{err}</span><button type="button" onClick={refresh}><Icon name="refresh" size={14} />Retry</button></div>
      </>
    );
  }
  if (!doc) return <p className="a-empty" role="status">Loading document</p>;

  const stat = (label: string, v: string) => <div className="a-pn a-st"><span>{label}</span><b>{v}</b></div>;
  const rows = doc.sections.slice(0, MAX_ROWS);

  return (
    <>
      <div className="a-top">
        <div className="min0">
          <p><Link to="/console/documents" className="cr">Documents</Link> / <span className="mono">{doc.path}</span></p>
          <h1 className="a-cl">{doc.name} <StatusBadge status={doc.status} /></h1>
        </div>
        <div className="a-cl wrap">
          <button type="button" className="a-btn" onClick={() => setDialog("replace")}><Icon name="up" />Replace file</button>
          <button type="button" className="a-btn" onClick={reindex} disabled={processing}><Icon name="refresh" />Reindex</button>
          <button type="button" className="a-btn d" onClick={() => setDialog("delete")}><Icon name="trash" />Delete</button>
        </div>
      </div>

      {doc.status === "failed" && doc.error && (
        <div className="err" role="alert"><span>Indexing failed: {doc.error}</span><button type="button" onClick={reindex}><Icon name="refresh" size={14} />Reindex</button></div>
      )}
      {processing && <div className="a-note" role="status">This document is being indexed. The page updates when it finishes.</div>}

      <div className="a-stats">
        {stat("Chunks", String(doc.chunk_count))}
        {stat("Size", content ? fmtSize(content.size_bytes) : "–")}
        {stat("Last indexed", ago(doc.last_ingested_at))}
        {stat("Added", fmtDate(doc.created_at))}
      </div>

      <div className="a-split" style={{ gridTemplateColumns: "minmax(0,5fr) minmax(0,7fr)" }}>
        <div className="a-pn">
          <div className="a-ch"><span>Sections</span><span className="a-badge ok">{doc.chunk_count} chunks</span></div>
          <div className="a-scroll tall">
            <table className="a-t fx">
              <thead><tr><th scope="col" style={{ width: "18%" }}>Chunk</th><th scope="col" style={{ width: "82%" }}>Section</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={2} className="a-empty">No chunks yet.</td></tr>}
                {rows.map((s) => {
                  const t = tail(s.section);
                  return (
                    <tr key={s.chunk_index}>
                      <td className="mono m">{s.chunk_index}</td>
                      <td><div className="tx" title={s.section.replace(/\\/g, "")}>{t.head && <span className="m">{t.head} &rsaquo; </span>}<b>{t.leaf}</b></div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {doc.sections.length > MAX_ROWS && <p className="a-sub pad">Showing the first {MAX_ROWS} of {doc.sections.length} sections.</p>}
        </div>

        <div className="a-pn">
          <div className="a-ch">
            <span>Content preview</span>
            {content?.truncated && <span className="a-badge pr">Truncated &middot; first {content.content.length.toLocaleString()} characters</span>}
          </div>
          {cErr ? <p className="a-inerr pad" role="alert">{cErr}</p> : !content ? <p className="a-empty">Loading preview</p> : <pre className="a-pre tall">{content.content}</pre>}
          {content?.truncated && max < 300000 && (
            <div className="pad"><button type="button" className="a-btn" onClick={() => setMax(300000)}>Load up to 300,000 characters</button></div>
          )}
        </div>
      </div>

      {dialog === "delete" && <DeleteDocModal doc={doc} onClose={() => setDialog(null)} onDeleted={() => navigate("/console/documents")} />}
      {dialog === "replace" && <ReplaceModal doc={doc} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
    </>
  );
}
