import { useEffect, useState, type ReactNode } from "react";
import type { User } from "../../lib/api";
import { Link, usePath } from "../../lib/router";
import { Icon } from "../Icon";
import DocumentPage from "./DocumentPage";
import DocumentsPage from "./DocumentsPage";
import UsersPage from "./UsersPage";
import { ToastProvider, initials } from "./ui";

export default function AdminApp({ user, onLogout }: { user: User; onLogout: () => void }) {
  const path = usePath();
  const [open, setOpen] = useState(false);
  const label = user.name || user.email || "Admin";

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    document.title = "Admin console · KnowledgeOps";
    return () => { document.title = "KnowledgeOps"; };
  }, []);

  const onUsers = path.startsWith("/console/users");
  const m = path.match(/^\/console\/documents\/([^/]+)\/?$/);
  let view: ReactNode;
  if (m) view = <DocumentPage key={m[1]} id={m[1]} />;
  else if (onUsers) view = <UsersPage me={user} />;
  else view = <DocumentsPage />;

  return (
    <ToastProvider>
      <div className="shell">
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <aside className={open ? "side open" : "side"} aria-label="Admin navigation">
          <div className="brand">
            <img className="logo" src="/logo.png" alt="" />
            <div><b>KnowledgeOps</b><small>Admin console</small></div>
          </div>
          <nav className="a-nav">
            <div className="lbl">Knowledge base</div>
            <Link to="/console/documents" className="nv" aria-current={!onUsers ? "page" : undefined}><Icon name="doc" />Documents</Link>
            <div className="lbl" style={{ marginTop: 12 }}>People</div>
            <Link to="/console/users" className="nv" aria-current={onUsers ? "page" : undefined}><Icon name="users" />Users</Link>
          </nav>
          <Link to="/" className="nv"><Icon name="back" />Back to chat</Link>
          <div className="me">
            <div className="av" aria-hidden="true">{initials(label)}</div>
            <div className="who"><span>{label}</span><small>Admin</small></div>
            <button type="button" className="ibtn" aria-label="Sign out" onClick={onLogout}><Icon name="logout" size={18} /></button>
          </div>
        </aside>
        <main className="a-main">
          <div className="a-mbar">
            <button type="button" className="ibtn" aria-label="Open navigation" onClick={() => setOpen(true)}><Icon name="menu" size={20} /></button>
            <b>Admin console</b>
          </div>
          {view}
        </main>
      </div>
    </ToastProvider>
  );
}
