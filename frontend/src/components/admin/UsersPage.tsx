import { useEffect, useState } from "react";
import { deleteUser, getUser, listUsers, setUserRole, type Page, type Role, type UserProfile, type UserRow } from "../../lib/admin";
import type { User } from "../../lib/api";
import { Icon } from "../Icon";
import { DialogHead, Modal, Pager, RoleBadge, SearchBox, Seg, ago, errText, fmtDate, initials, useDebounced, useToast } from "./ui";

const PAGE = 10;
const SORTS: [string, string][] = [
  ["-created_at", "Newest first"], ["created_at", "Oldest first"], ["name", "Name A–Z"],
  ["-name", "Name Z–A"], ["email", "Email A–Z"], ["-email", "Email Z–A"],
];
const FILTERS: { value: Role | ""; label: string }[] = [{ value: "", label: "All" }, { value: "admin", label: "Admins" }, { value: "user", label: "Users" }];
const ROLE_OPTS: { value: Role; label: string }[] = [{ value: "user", label: "User" }, { value: "admin", label: "Admin" }];

function RoleModal({ user, role, onClose, onDone }: { user: UserProfile; role: Role; onClose: () => void; onDone: (p: UserProfile) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toAdmin = role === "admin";
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      onDone(await setUserRole(user.id, role));
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal label="Change role" onClose={onClose} locked={busy}>
      <DialogHead icon="users" tone="g" title={toAdmin ? `Make ${user.name} an admin?` : `Change ${user.name} to User?`}>
        {toAdmin ? "Admins can upload and delete documents and manage users. You can change this back later." : "They will lose access to the admin console. You can change this back later."}
      </DialogHead>
      <div className="a-well center"><RoleBadge role={user.role} /><Icon name="arrow" /><RoleBadge role={role} /></div>
      {err && <p className="a-inerr" role="alert">{err}</p>}
      <div className="a-ft">
        <button type="button" className="a-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="a-btn p" onClick={go} disabled={busy}>{busy ? "Saving" : toAdmin ? "Make admin" : "Change to User"}</button>
      </div>
    </Modal>
  );
}

function DeleteUserModal({ user, onClose, onDone }: { user: UserProfile; onClose: () => void; onDone: () => void }) {
  const [val, setVal] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = val.trim().toLowerCase() === user.email.toLowerCase();
  async function go() {
    if (!ok) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteUser(user.id);
      onDone();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal label="Delete user" onClose={onClose} locked={busy}>
      <DialogHead icon="trash" tone="r" title={`Delete ${user.name}?`}>
        This permanently deletes the account and everything tied to it: conversations, messages and sign-in tokens. This can't be undone.
      </DialogHead>
      <div className="a-well">
        <span className="av">{initials(user.name)}</span>
        <div className="grow min0"><b className="tx">{user.name}</b><small className="tx">{user.email}</small></div>
        <span className="mono a-sub">{user.conversation_count} chats &middot; {user.message_count} messages</span>
      </div>
      <label className="a-lb" htmlFor="confirm-email">Type {user.email} to confirm</label>
      <div className="a-in"><input id="confirm-email" value={val} autoComplete="off" placeholder={user.email} onChange={(e) => setVal(e.target.value)} /></div>
      {err && <p className="a-inerr" role="alert">{err}</p>}
      <div className="a-ft">
        <button type="button" className="a-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="a-btn dd" onClick={go} disabled={!ok || busy}><Icon name="trash" />{busy ? "Deleting" : "Delete user"}</button>
      </div>
    </Modal>
  );
}

function BlockedModal({ user, onClose, onChangeRole }: { user: UserProfile; onClose: () => void; onChangeRole: () => void }) {
  return (
    <Modal label="Admins can't be deleted" onClose={onClose}>
      <DialogHead icon="alert" tone="a" title="Admins can't be deleted">
        {user.name} is an admin. Change the role to User first, then delete the account.
      </DialogHead>
      <div className="a-well">
        <span className="av">{initials(user.name)}</span>
        <div className="grow min0"><b className="tx">{user.name}</b><small className="tx">{user.email}</small></div>
        <RoleBadge role={user.role} />
      </div>
      <div className="a-ft">
        <button type="button" className="a-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="a-btn p" onClick={onChangeRole}>Change role to User</button>
      </div>
    </Modal>
  );
}

export default function UsersPage({ me }: { me: User }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [filter, setFilter] = useState<Role | "">("");
  const [sort, setSort] = useState("-created_at");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<UserRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [pErr, setPErr] = useState<string | null>(null);
  const [role, setRole] = useState<Role>("user");
  const [dialog, setDialog] = useState<"role" | "delete" | "blocked" | null>(null);
  const refresh = () => setTick((t) => t + 1);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErr(null);
    listUsers({ page, page_size: PAGE, q: dq.trim(), role: filter, sort })
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setErr(errText(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [page, dq, filter, sort, tick]);

  useEffect(() => {
    if (!selected) { setProfile(null); return; }
    let live = true;
    setProfile(null);
    setPErr(null);
    getUser(selected)
      .then((p) => { if (live) { setProfile(p); setRole(p.role); } })
      .catch((e) => { if (live) setPErr(errText(e)); });
    return () => { live = false; };
  }, [selected]);

  const isSelf = !!profile && ((!!me.id && profile.id === me.id) || profile.email.toLowerCase() === me.email.toLowerCase());

  function roleDone(p: UserProfile) {
    setProfile(p);
    setRole(p.role);
    setDialog(null);
    toast({ tone: "ok", title: `${p.name} is now ${p.role === "admin" ? "an admin" : "a user"}` });
    refresh();
  }
  function deleted() {
    toast({ tone: "ok", title: `${profile?.name ?? "User"} deleted` });
    setDialog(null);
    setSelected(null);
    refresh();
  }

  const rows = data?.items ?? [];

  return (
    <>
      <div className="a-top"><div><h1>Users</h1><p>Manage who can sign in and who is an admin</p></div></div>
      <div className="a-split" style={{ gridTemplateColumns: "minmax(0,1fr) 340px", gap: 24 }}>
        <div className="min0">
          <div className="a-bar">
            <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search by name or email" label="Search users" />
            <Seg value={filter} options={FILTERS} label="Filter by role" onChange={(v) => { setFilter(v); setPage(1); }} />
            <label className="a-sel">
              <span className="a-vh">Sort by</span>
              <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
                {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <Icon name="chevd" />
            </label>
          </div>

          {err && <div className="err" role="alert"><span>{err}</span><button type="button" onClick={refresh}><Icon name="refresh" size={14} />Retry</button></div>}

          <div className="a-pn a-scroll">
            <table className="a-t">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "46%" }}>User</th>
                  <th scope="col" style={{ width: "16%" }}>Role</th>
                  <th scope="col" style={{ width: "24%" }}>Joined</th>
                  <th scope="col" className="r" style={{ width: "14%" }}>Open</th>
                </tr>
              </thead>
              <tbody>
                {loading && rows.length === 0 && <tr><td colSpan={4} className="a-empty">Loading users</td></tr>}
                {!loading && !err && rows.length === 0 && <tr><td colSpan={4} className="a-empty">No users match these filters.</td></tr>}
                {rows.map((u) => (
                  <tr key={u.id} className={u.id === selected ? "sel" : undefined}>
                    <td>
                      <button type="button" className="a-who" aria-current={u.id === selected ? "true" : undefined} onClick={() => setSelected(u.id)}>
                        <span className="av">{initials(u.name)}</span>
                        <span className="min0"><b className="tx">{u.name}</b><small className="tx">{u.email}</small></span>
                      </button>
                    </td>
                    <td><RoleBadge role={u.role} /></td>
                    <td className="m">{fmtDate(u.created_at)}</td>
                    <td className="r"><button type="button" className="ibtn" aria-label={`Open profile of ${u.name}`} onClick={() => setSelected(u.id)}><Icon name="chevr" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && data.total > 0 && <Pager page={page} pageSize={PAGE} total={data.total} noun="users" onPage={setPage} />}
        </div>

        <aside className="a-pn a-panel" aria-label="User profile">
          {!selected && <p className="a-empty">Select a user to see their activity and manage their role.</p>}
          {selected && pErr && <p className="a-inerr" role="alert">{pErr}</p>}
          {selected && !pErr && !profile && <p className="a-empty" role="status">Loading profile</p>}
          {profile && (
            <>
              <div className="a-cl big">
                <span className="av lg">{initials(profile.name)}</span>
                <div className="min0"><b className="tx">{profile.name}</b><small className="tx">{profile.email}</small></div>
              </div>
              <div className="a-kv">
                <div><span>Conversations</span><b>{profile.conversation_count}</b></div>
                <div><span>Messages</span><b>{profile.message_count}</b></div>
                <div><span>Last active</span><b>{ago(profile.last_active_at, "Never")}</b></div>
                <div><span>Joined</span><b>{fmtDate(profile.created_at)}</b></div>
              </div>
              <div className="a-sec">
                <b>Role</b>
                <Seg value={role} options={ROLE_OPTS} label="Role" onChange={setRole} disabled={isSelf} />
                <p className="a-hint">{isSelf ? "This is your own account, so its role can't be changed here." : "Admins can manage documents and users."}</p>
                <button type="button" className="a-btn p wide" disabled={isSelf || role === profile.role} onClick={() => setDialog("role")}>Save role</button>
              </div>
              <div className="a-sec">
                <b>Delete account</b>
                <p className="a-hint">Removes this user with their chats, messages and sign-in tokens. Admins must be changed to User first.</p>
                <button type="button" className="a-btn d wide" disabled={isSelf} onClick={() => setDialog(profile.role === "admin" ? "blocked" : "delete")}>
                  <Icon name="trash" />Delete user
                </button>
              </div>
            </>
          )}
        </aside>
      </div>

      {dialog === "role" && profile && <RoleModal user={profile} role={role} onClose={() => setDialog(null)} onDone={roleDone} />}
      {dialog === "delete" && profile && <DeleteUserModal user={profile} onClose={() => setDialog(null)} onDone={deleted} />}
      {dialog === "blocked" && profile && <BlockedModal user={profile} onClose={() => setDialog(null)} onChangeRole={() => { setRole("user"); setDialog("role"); }} />}
    </>
  );
}
