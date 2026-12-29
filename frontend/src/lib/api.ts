export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");

/** localStorage that never throws (private mode, blocked storage). */
export const ls = {
  get(k: string): string | null {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string) {
    try { localStorage.setItem(k, v); } catch { /* storage unavailable */ }
  },
  del(k: string) {
    try { localStorage.removeItem(k); } catch { /* storage unavailable */ }
  },
};

const TOKEN_KEY = "ko.token";
export const tokenStore = {
  get: () => ls.get(TOKEN_KEY),
  set: (t: string) => ls.set(TOKEN_KEY, t),
  clear: () => ls.del(TOKEN_KEY),
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface User { id?: string; email: string; name?: string; role?: string }
export interface Source { n: number; title?: string | null; section?: string | null; path?: string | null }

export interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  error?: string;
}
export interface ConvoSummary { id: string; title: string; updatedAt: number }

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);

/** Reads the exp claim of a JWT. Returns false if the token can't be decoded. */
export function tokenExpired(token: string): boolean {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part));
    return typeof payload.exp === "number" && payload.exp * 1000 < Date.now() + 5000;
  } catch {
    return false;
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    const d = data?.detail ?? data?.message;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) return d.map((e: { msg?: string }) => e.msg ?? "Invalid input").join(". ");
  } catch { /* body is not JSON */ }
  if (res.status === 429) return "Too many requests. Wait a moment and try again.";
  if (res.status >= 500) return "The server hit an error. Try again in a moment.";
  return `Request failed (${res.status}).`;
}

const log = (method: string, path: string, result: number | string) => {
  if (import.meta.env.DEV) console.log(`[api] ${method} ${path} -> ${result}`);
};

const NETWORK_MSG = "Can't reach the server. Check your connection and try again.";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function request<T = any>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const token = tokenStore.get();
  if (auth && token) headers.set("Authorization", `Bearer ${token}`);
  const method = init.method ?? "GET";
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    log(method, path, "network error");
    throw new ApiError(0, NETWORK_MSG);
  }
  log(method, path, res.status);
  if (res.status === 401 && auth) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  return (await res.json().catch(() => ({}))) as T;
}

export async function signup(name: string, email: string, password: string) {
  await request("/auth/signup", { method: "POST", body: JSON.stringify({ name, email, password }) }, false);
}

/** The login response shape isn't in the OpenAPI spec, so several common token field names are accepted. */
export async function login(email: string, password: string) {
  const d = await request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }, false);
  const token = d?.access_token ?? d?.token ?? d?.accessToken ?? d?.data?.access_token;
  if (typeof token !== "string" || !token) throw new ApiError(500, "Signed in, but the server returned no access token.");
  tokenStore.set(token);
}

/** The role claim inside the access token, used when /auth/me does not return a role. */
function tokenRole(): string | undefined {
  const t = tokenStore.get();
  if (!t) return undefined;
  try {
    const p = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof p.role === "string" ? p.role : undefined;
  } catch {
    return undefined;
  }
}

export async function me(): Promise<User> {
  const d = await request("/auth/me");
  const u = d?.user ?? d ?? {};
  const r = u.role;
  const role = (typeof r === "string" ? r : r?.role_name ?? r?.name ?? tokenRole()) as string | undefined;
  return { id: u.id, email: String(u.email ?? ""), name: u.name, role: role?.toLowerCase() };
}

export const isAdmin = (u: User) => u.role === "admin";

export interface StreamHandlers {
  onMeta: (conversationId: string) => void;
  onToken: (text: string) => void;
  onDone: (sources: Source[]) => void;
}

/** POST /chat and parse the server-sent events (meta, token, done). EventSource can't be used: it can't POST or send headers. */
export async function streamChat(
  question: string,
  conversationId: string | null,
  h: StreamHandlers,
  signal: AbortSignal,
) {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/chat`, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ question, conversation_id: conversationId }),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    log("POST", "/chat", "network error");
    throw new ApiError(0, NETWORK_MSG);
  }
  log("POST", "/chat", res.status);
  if (res.status === 401) onUnauthorized();
  if (!res.ok || !res.body) throw new ApiError(res.status, await readError(res));

  let finished = false;
  const dispatch = (block: string) => {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let p: any;
    try { p = JSON.parse(data.join("\n")); } catch { return; }
    if (event === "meta" && typeof p.conversation_id === "string") h.onMeta(p.conversation_id);
    else if (event === "token" && typeof p.text === "string") h.onToken(p.text);
    else if (event === "done") { finished = true; h.onDone(Array.isArray(p.sources) ? p.sources : []); }
    else if (event === "error") throw new ApiError(500, p.message ?? p.detail ?? "The answer was interrupted.");
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) !== -1) {
      dispatch(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
  }
  if (buf.trim()) dispatch(buf);
  if (!finished) throw new ApiError(0, "The connection dropped before the answer finished.");
}

/* ---------- conversations ---------- */

// The shapes of these responses aren't in the OpenAPI spec, so the mapping below is tolerant of field names.
/* eslint-disable @typescript-eslint/no-explicit-any */
function toSources(v: any): Source[] | undefined {
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return undefined; }
  }
  return Array.isArray(v) && v.length ? v : undefined;
}

function toMsg(r: any): Msg {
  const role = String(r?.sender ?? r?.role ?? "").toLowerCase().includes("assistant") ? "assistant" : "user";
  return { id: String(r?.id ?? uid()), role, content: String(r?.content ?? ""), sources: toSources(r?.sources) };
}

export async function listConversations(): Promise<ConvoSummary[]> {
  const d = await request("/chat/conversations");
  const rows: any[] = Array.isArray(d) ? d : d?.conversations ?? [];
  return rows
    .map((c) => ({
      id: String(c.id),
      title: String(c.title || "New chat"),
      updatedAt: Date.parse(c.updated_at ?? c.created_at ?? "") || 0,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The API returns messages newest first; they are reversed here so they read top to bottom. */
export async function getConversation(id: string): Promise<Msg[]> {
  const d = await request(`/chat/conversations/${encodeURIComponent(id)}`);
  const rows: any[] = Array.isArray(d?.messages) ? d.messages : [];
  return rows.map(toMsg).reverse();
}

export async function deleteConversation(id: string) {
  await request(`/chat/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function renameConversation(id: string, title: string) {
  await request(`/chat/conversations/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) });
}
