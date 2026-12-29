import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import AuthPage, { type AuthMode, type AuthValues } from "./components/AuthPage";
import AdminApp from "./components/admin/AdminApp";
import ChatApp from "./components/ChatApp";
import { ApiError, isAdmin, login, me, setUnauthorizedHandler, signup, tokenExpired, tokenStore, type User } from "./lib/api";
import { Link, usePath } from "./lib/router";

type Auth = { s: "loading" } | { s: "out" } | { s: "in"; user: User };

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? (
      <div className="boot">
        Something went wrong.
        <button type="button" className="linkbtn" onClick={() => location.reload()}>Reload the page</button>
      </div>
    ) : this.props.children;
  }
}

function Shell() {
  const [auth, setAuth] = useState<Auth>({ s: "loading" });
  const path = usePath();
  const logout = useCallback(() => { tokenStore.clear(); setAuth({ s: "out" }); }, []);

  // Restore the session on load. Any 401 from the API signs the user out.
  useEffect(() => {
    setUnauthorizedHandler(logout);
    const t = tokenStore.get();
    if (!t || tokenExpired(t)) { logout(); return; }
    me()
      .then((user) => setAuth({ s: "in", user }))
      .catch((e) => { if (!(e instanceof ApiError) || e.status !== 401) setAuth({ s: "out" }); });
  }, [logout]);

  // Sign out when the access token expires while the app is open.
  useEffect(() => {
    if (auth.s !== "in") return;
    const id = setInterval(() => {
      const t = tokenStore.get();
      if (!t || tokenExpired(t)) logout();
    }, 30000);
    return () => clearInterval(id);
  }, [auth.s, logout]);

  async function authenticate(mode: AuthMode, v: AuthValues) {
    if (mode === "signup") await signup(v.name, v.email, v.password);
    await login(v.email, v.password);
    setAuth({ s: "in", user: await me() });
  }

  if (auth.s === "loading") return <div className="boot" role="status">Loading</div>;
  if (auth.s === "out") return <AuthPage onSubmit={authenticate} />;
  if (path.startsWith("/console")) {
    return isAdmin(auth.user) ? (
      <AdminApp key={auth.user.email || auth.user.id} user={auth.user} onLogout={logout} />
    ) : (
      <div className="boot" style={{ flexDirection: "column", gap: 12 }}>
        <span>You don't have access to the admin console.</span>
        <Link to="/" className="linkbtn">Back to chat</Link>
      </div>
    );
  }
  return <ChatApp key={auth.user.email || auth.user.id} user={auth.user} onLogout={logout} />;
}

export default function App() {
  return <Boundary><Shell /></Boundary>;
}
