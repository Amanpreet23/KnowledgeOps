import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { DocStatus, Role } from "../../lib/admin";
import { Icon, type IconName } from "../Icon";

export const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function fmtDate(iso: string | null | undefined, none = "Never"): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return none;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function ago(iso: string | null | undefined, none = "Never"): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return none;
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "Just now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)} min ago`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)} h ago`;
  const d = h / 24;
  if (d < 2) return "Yesterday";
  if (d < 30) return `${Math.floor(d)} days ago`;
  return fmtDate(iso);
}

export const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

const LABEL: Record<DocStatus, string> = { indexed: "Indexed", processing: "Processing", failed: "Failed", pending: "Pending" };
const CLS: Record<DocStatus, string> = { indexed: "ok", processing: "pr", failed: "fl", pending: "pe" };

export function StatusBadge({ status, title }: { status: DocStatus; title?: string }) {
  return <span className={`a-badge ${CLS[status] ?? "pe"}`} title={title}>{LABEL[status] ?? status}</span>;
}

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`a-badge ${role === "admin" ? "ok" : "pe"}`}>{role === "admin" ? "Admin" : "User"}</span>;
}

/* ---------- dialogs: the native <dialog> element gives focus trapping, Escape and a backdrop ---------- */
export function Modal({ label, onClose, locked, children }: { label: string; onClose: () => void; locked?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="a-dlg"
      aria-label={label}
      onCancel={(e) => { e.preventDefault(); if (!locked) onClose(); }}
      onClick={(e) => { if (e.target === ref.current && !locked) onClose(); }}
    >
      <div className="a-dgi">{children}</div>
    </dialog>
  );
}

export function DialogHead({ icon, tone, title, children }: { icon: IconName; tone: "r" | "g" | "a"; title: string; children?: ReactNode }) {
  return (
    <div className="a-hd">
      <div className={`a-ico ${tone}`}><Icon name={icon} size={18} /></div>
      <div><h2>{title}</h2>{children && <p>{children}</p>}</div>
    </div>
  );
}

/* ---------- toasts ---------- */
interface Toast { id: number; tone: "ok" | "err" | "info"; title: string; text?: string }
type Push = (t: Omit<Toast, "id">) => void;
const ToastCtx = createContext<Push>(() => {});
export const useToast = () => useContext(ToastCtx);

const TOAST_ICON: Record<Toast["tone"], IconName> = { ok: "check", err: "alert", info: "refresh" };
const TOAST_TONE: Record<Toast["tone"], string> = { ok: "g", err: "r", info: "a" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const drop = (id: number) => setList((l) => l.filter((x) => x.id !== id));
  const push = useCallback<Push>((t) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { ...t, id }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 7000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="a-toasts" role="status" aria-live="polite">
        {list.map((t) => (
          <div className="a-toast" key={t.id}>
            <div className={`a-ico ${TOAST_TONE[t.tone]} sm`}><Icon name={TOAST_ICON[t.tone]} size={16} /></div>
            <div className="min0"><b>{t.title}</b>{t.text && <small>{t.text}</small>}</div>
            <button type="button" className="ibtn" aria-label="Dismiss" onClick={() => drop(t.id)}><Icon name="x" size={16} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- small controls ---------- */
export function Seg<T extends string>({ value, options, onChange, label, disabled }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean;
}) {
  return (
    <div className="a-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="a-in grow">
      <Icon name="search" />
      <input value={value} maxLength={100} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function pageList(page: number, pages: number): (number | "gap")[] {
  const set = [...new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  set.forEach((n, i) => {
    if (i > 0 && n - set[i - 1] > 1) out.push("gap");
    out.push(n);
  });
  return out;
}

export function Pager({ page, pageSize, total, noun, onPage }: { page: number; pageSize: number; total: number; noun: string; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="a-pg">
      <span>{total} {noun} &middot; Page {Math.min(page, pages)} of {pages}</span>
      <div className="a-cl" style={{ gap: 8 }}>
        <button type="button" className="a-btn sq" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="chevl" /></button>
        <div className="a-seg">
          {pageList(page, pages).map((n, i) =>
            n === "gap" ? <span key={`g${i}`} className="gap">&hellip;</span> : (
              <button key={n} type="button" aria-pressed={n === page} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</button>
            ))}
        </div>
        <button type="button" className="a-btn sq" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><Icon name="chevr" /></button>
      </div>
    </div>
  );
}
