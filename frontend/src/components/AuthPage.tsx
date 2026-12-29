import { useState, type FormEvent } from "react";

export type AuthMode = "login" | "signup";
export interface AuthValues { name: string; email: string; password: string }

export default function AuthPage({ onSubmit }: { onSubmit: (mode: AuthMode, v: AuthValues) => Promise<void> }) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(mode, { name: name.trim(), email: email.trim(), password });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="brand">
          <img className="logo" src="/logo.png" alt="" />
          <div><b>KnowledgeOps</b><small>Django docs assistant</small></div>
        </div>
        <h1>{signup ? "Create your account" : "Sign in"}</h1>
        <p className="sub">{signup ? "Get cited answers from the official Django docs." : "Pick up where you left off."}</p>
        {signup && (
          <label className="fld">Name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        <label className="fld">Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label className="fld">Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 8 : undefined}
            maxLength={255} required />
        </label>
        {error && <div className="err" role="alert">{error}</div>}
        <button className="primary" disabled={busy}>
          {busy ? "Please wait" : signup ? "Create account" : "Sign in"}
        </button>
        <p className="switch">
          {signup ? "Already have an account?" : "New here?"}
          <button type="button" className="linkbtn" onClick={() => { setMode(signup ? "login" : "signup"); setError(null); }}>
            {signup ? "Sign in" : "Create an account"}
          </button>
        </p>
      </form>
    </div>
  );
}
