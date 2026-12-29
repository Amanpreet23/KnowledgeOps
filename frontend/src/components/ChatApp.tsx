import { useEffect, useRef, useState } from "react";
import { useChat } from "../hooks/useChat";
import { isAdmin, type User } from "../lib/api";
import { Link } from "../lib/router";
import type { Convo } from "../lib/store";
import Composer from "./Composer";
import { Icon } from "./Icon";
import Thread from "./Thread";

function group(convos: Convo[]) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const week = today - 6 * 86400000;
  const g: Record<string, Convo[]> = { Today: [], "Previous 7 days": [], Older: [] };
  for (const c of convos) (c.updatedAt >= today ? g.Today : c.updatedAt >= week ? g["Previous 7 days"] : g.Older).push(c);
  return Object.entries(g).filter(([, v]) => v.length);
}

export default function ChatApp({ user, onLogout }: { user: User; onLogout: () => void }) {
  const chat = useChat();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const settled = useRef(false);
  const locked = chat.status === "streaming";
  const active = chat.convos.find((c) => c.id === chat.activeId);
  const label = user.name || user.email || "Account";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        chat.newChat();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chat.newChat]);

  const pick = (id: string) => { void chat.select(id); setOpen(false); };
  const fresh = () => { chat.newChat(); setOpen(false); };
  const del = (c: Convo) => { void chat.remove(c.id); };
  const startEdit = (c: Convo) => { settled.current = false; setDraft(c.title); setEditing(c.id); };
  // Enter or leaving the field saves; Escape cancels. The guard stops the save from running twice.
  const finish = (c: Convo, save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setEditing(null);
    const title = draft.trim();
    if (save && title && title !== c.title) void chat.rename(c.id, title);
  };

  return (
    <div className="shell">
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={open ? "side open" : "side"} aria-label="Conversations">
        <div className="brand">
          <img className="logo" src="/logo.png" alt="" />
          <div><b>KnowledgeOps</b><small>Django docs assistant</small></div>
        </div>
        <button type="button" className="newbtn" onClick={fresh} disabled={locked}>
          <Icon name="plus" /><span>New chat</span><kbd>Ctrl K</kbd>
        </button>
        <nav className="list">
          {!chat.listReady && <p className="empty-list" role="status">Loading chats</p>}
          {chat.listReady && chat.convos.length === 0 && (
            <p className="empty-list">Your chats appear here after you ask a question.</p>
          )}
          {group(chat.convos).map(([name, items]) => (
            <div key={name}>
              <div className="grp">{name}</div>
              {items.map((c) => (
                <div key={c.id} className={c.id === chat.activeId ? "item on" : "item"}>
                  {editing === c.id ? (
                    <input className="ren" value={draft} maxLength={100} autoFocus aria-label="Rename chat"
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => finish(c, true)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(c, true);
                        if (e.key === "Escape") finish(c, false);
                      }} />
                  ) : (
                    <>
                      <button type="button" className="t" onClick={() => pick(c.id)} disabled={locked}
                        aria-current={c.id === chat.activeId ? "page" : undefined}>{c.title}</button>
                      <button type="button" className="e" aria-label={`Rename ${c.title}`} onClick={() => startEdit(c)}>
                        <Icon name="edit" size={15} />
                      </button>
                      <button type="button" className="x" aria-label={`Delete ${c.title}`} onClick={() => del(c)} disabled={locked}>
                        <Icon name="trash" size={15} />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          ))}
        </nav>
        {isAdmin(user) && (
          <Link to="/console/documents" className="nv"><Icon name="shield" />Admin console</Link>
        )}
        <div className="me">
          <div className="av" aria-hidden="true">{label[0]?.toUpperCase()}</div>
          <div className="who"><span>{label}</span>{user.name && <small>{user.email}</small>}</div>
          <button type="button" className="ibtn" aria-label="Sign out" onClick={onLogout}><Icon name="logout" size={18} /></button>
        </div>
      </aside>

      <main className="main">
        <header className="head">
          <button type="button" className="ibtn menu" aria-label="Open conversations" onClick={() => setOpen(true)}>
            <Icon name="menu" size={20} />
          </button>
          <h1>{active?.title ?? "New chat"}</h1>
          <div className="badge"><i />Grounded in the Django docs</div>
        </header>
        {chat.notice && (
          <div className="err banner" role="alert">
            <span>{chat.notice}</span>
            <button type="button" onClick={chat.dismiss}>Dismiss</button>
          </div>
        )}
        <Thread messages={chat.messages} status={chat.status} resetKey={chat.activeId ?? "new"}
          loading={chat.opening} onRetry={chat.retry} onPick={chat.send} />
        <Composer status={chat.status} onSend={chat.send} onStop={chat.stop} />
      </main>
    </div>
  );
}
