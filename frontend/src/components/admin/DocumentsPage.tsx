import { useEffect, useState } from "react";
import {
  getDocumentStatus, listDocuments, reindexDocument, uploadDocument,
  type Doc, type DocProgress, type DocStatus, type Page,
} from "../../lib/admin";
import { Icon } from "../Icon";
import { Link } from "../../lib/router";
import { BulkModal, DeleteDocModal, FilePick } from "./DocModals";
import { Pager, SearchBox, Seg, StatusBadge, ago, errText, useDebounced, useToast } from "./ui";

const PAGE = 10;
const SORTS: [string, string][] = [
  ["path", "Path A–Z"], ["-path", "Path Z–A"], ["-last_ingested_at", "Recently indexed"],
  ["last_ingested_at", "Least recently indexed"], ["-created_at", "Newest added"], ["created_at", "Oldest added"],
];
const FILTERS: { value: DocStatus | ""; label: string }[] = [
  { value: "", label: "All" }, { value: "indexed", label: "Indexed" }, { value: "processing", label: "Processing" },
  { value: "failed", label: "Failed" }, { value: "pending", label: "Pending" },
];

interface Stats { total: number; indexed: number; processing: number; failed: number }

function stageText(p?: DocProgress): string | null {
  const s = p?.stage;
  if (!s) return null;
  for (const k of ["message", "stage", "step", "name"]) if (typeof s[k] === "string") return String(s[k]);
  return null;
}

export default function DocumentsPage() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [status, setStatus] = useState<DocStatus | "">("");
  const [sort, setSort] = useState("path");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<Doc> | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [prog, setProg] = useState<Record<string, DocProgress>>({});
  const [del, setDel] = useState<Doc | null>(null);
  const [bulk, setBulk] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => setTick((t) => t + 1);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErr(null);
    listDocuments({ page, page_size: PAGE, q: dq.trim(), status, sort })
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setErr(errText(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [page, dq, status, sort, tick]);

  useEffect(() => {
    let live = true;
    Promise.all((["", "indexed", "processing", "failed"] as const).map((s) => listDocuments({ page_size: 1, status: s })))
      .then(([a, b, c, d]) => { if (live) setStats({ total: a.total, indexed: b.total, processing: c.total, failed: d.total }); })
      .catch(() => { /* stat cards simply stay empty */ });
    return () => { live = false; };
  }, [tick]);

  // Poll the light status endpoint while any document on screen is being processed.
  const processing = (data?.items ?? []).filter((d) => d.status === "processing").map((d) => d.id).join(",");
  useEffect(() => {
    if (!processing) return;
    const ids = processing.split(",");
    const t = setInterval(async () => {
      const res = await Promise.allSettled(ids.map(getDocumentStatus));
      const next: Record<string, DocProgress> = {};
      let finished = false;
      res.forEach((r) => {
        if (r.status !== "fulfilled") return;
        next[r.value.id] = r.value;
        if (r.value.status !== "processing") finished = true;
      });
      setProg((p) => ({ ...p, ...next }));
      if (finished) refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [processing]);

  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    try {
      const r = await uploadDocument(file, target);
      toast({ tone: "ok", title: `${r.name ?? file.name} uploaded`, text: `About ${r.estimated_chunks} chunks to index. Status updates on this page.` });
      setFile(null);
      setTarget("");
      setPage(1);
      refresh();
    } catch (e) {
      toast({ tone: "err", title: "Upload failed", text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function reindex(d: Doc) {
    try {
      await reindexDocument(d.id);
      toast({ tone: "info", title: `Reindexing ${d.name}`, text: "Status updates on this page." });
      refresh();
    } catch (e) {
      toast({ tone: "err", title: `Couldn't reindex ${d.name}`, text: errText(e) });
    }
  }

  const stat = (label: string, v: number | undefined, cls = "") => (
    <div className="a-pn a-st"><span>{label}</span><b className={cls}>{v ?? "–"}</b></div>
  );
  const items = data?.items ?? [];

  return (
    <>
      <div className="a-top">
        <div><h1>Documents</h1><p>The files the assistant answers from</p></div>
        <button type="button" className="a-btn" onClick={() => setBulk(true)}><Icon name="layers" />Bulk ingestion</button>
      </div>

      <div className="a-stats">
        {stat("Total documents", stats?.total)}
        {stat("Indexed", stats?.indexed, "ok")}
        {stat("Processing", stats?.processing, "pr")}
        {stat("Failed", stats?.failed, "fl")}
      </div>

      <div className="a-up">
        <FilePick file={file} onFile={setFile} />
        <label className="a-in up-path"><input value={target} maxLength={300} placeholder="Target path (defaults to the file name)" aria-label="Target path" onChange={(e) => setTarget(e.target.value)} /></label>
        <button type="button" className="a-btn p" onClick={upload} disabled={!file || busy}>{busy ? "Uploading" : "Upload"}</button>
      </div>

      <div className="a-bar">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search by path or name" label="Search documents" />
        <Seg value={status} options={FILTERS} label="Filter by status" onChange={(v) => { setStatus(v); setPage(1); }} />
        <label className="a-sel">
          <span className="a-vh">Sort by</span>
          <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
          </select>
          <Icon name="chevd" />
        </label>
      </div>

      {err && (
        <div className="err" role="alert"><span>{err}</span><button type="button" onClick={refresh}><Icon name="refresh" size={14} />Retry</button></div>
      )}

      <div className="a-pn a-scroll">
        <table className="a-t">
          <thead>
            <tr>
              <th scope="col" style={{ width: "38%" }}>Document</th>
              <th scope="col" style={{ width: "16%" }}>Status</th>
              <th scope="col" className="r" style={{ width: "10%" }}>Chunks</th>
              <th scope="col" style={{ width: "18%" }}>Last indexed</th>
              <th scope="col" className="r" style={{ width: "18%" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 && <tr><td colSpan={5} className="a-empty">Loading documents</td></tr>}
            {!loading && !err && items.length === 0 && (
              <tr><td colSpan={5} className="a-empty">{q || status ? "No documents match these filters." : "No documents yet. Upload a file above to get started."}</td></tr>
            )}
            {items.map((d) => {
              const p = prog[d.id];
              const live = d.status === "processing" ? p?.status ?? d.status : d.status;
              return (
                <tr key={d.id}>
                  <td>
                    <div className="a-cl">
                      <Icon name="doc" />
                      <div className="min0">
                        <Link to={`/console/documents/${d.id}`} className="a-name">{d.name}</Link>
                        <small className="mono tx">{d.path}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={live} title={d.error ?? undefined} />
                    {live === "processing" && (
                      <>
                        <div className="a-pb"><i /></div>
                        {stageText(p) && <small className="a-sub">{stageText(p)}</small>}
                      </>
                    )}
                  </td>
                  <td className="r mono">{live === "processing" ? "–" : p?.chunk_count ?? d.chunk_count}</td>
                  <td className="m">
                    {live === "processing" ? "Running now" : d.last_ingested_at ? ago(d.last_ingested_at) : d.status === "pending" ? "Not indexed yet" : "Never"}
                  </td>
                  <td>
                    <div className="a-cl end">
                      <Link to={`/console/documents/${d.id}`} className="ibtn" aria-label={`View ${d.name}`}><Icon name="eye" /></Link>
                      <button type="button" className="ibtn" aria-label={`Reindex ${d.name}`} onClick={() => reindex(d)} disabled={live === "processing"}><Icon name="refresh" /></button>
                      <button type="button" className="ibtn" aria-label={`Delete ${d.name}`} onClick={() => setDel(d)}><Icon name="trash" /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && <Pager page={page} pageSize={PAGE} total={data.total} noun="documents" onPage={setPage} />}

      {del && <DeleteDocModal doc={del} onClose={() => setDel(null)} onDeleted={() => { setDel(null); refresh(); }} />}
      {bulk && <BulkModal onClose={() => setBulk(false)} onDone={refresh} />}
    </>
  );
}
