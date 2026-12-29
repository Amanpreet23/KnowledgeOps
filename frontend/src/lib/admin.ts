import { request } from "./api";

export type DocStatus = "pending" | "indexed" | "failed" | "processing";
export type Role = "admin" | "user";

export interface Doc {
  id: string; path: string; name: string; status: DocStatus; chunk_count: number;
  error: string | null; last_ingested_at: string | null; created_at: string;
}
export interface Section { chunk_index: number; section: string }
export interface DocDetails extends Doc { sections: Section[] }
export interface DocContent { id: string; path: string; name: string; content: string; size_bytes: number; truncated: boolean }
export interface DocProgress {
  id: string; status: DocStatus; error: string | null; chunk_count: number;
  last_ingested_at: string | null; stage?: Record<string, unknown> | null;
}
export interface Page<T> { items: T[]; total: number; page: number; page_size: number }
export interface UserRow { id: string; name: string; email: string; created_at: string; role: Role }
export interface UserProfile extends UserRow { conversation_count: number; message_count: number; last_active_at: string | null }

const qs = (p: Record<string, string | number | undefined | null>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
};

/* documents */
export const listDocuments = (p: { page?: number; page_size?: number; q?: string; status?: DocStatus | ""; sort?: string }) =>
  request<Page<Doc>>(`/admin/documents${qs(p)}`);
export const getDocument = (id: string) => request<DocDetails>(`/admin/documents/${id}`);
export const getDocumentContent = (id: string, max_chars = 50000) =>
  request<DocContent>(`/admin/documents/${id}/content${qs({ max_chars })}`);
export const getDocumentStatus = (id: string) => request<DocProgress>(`/admin/documents/${id}/status`);
export function uploadDocument(file: File, path?: string) {
  const f = new FormData();
  f.append("file", file);
  if (path?.trim()) f.append("path", path.trim());
  return request<Doc & { estimated_chunks: number }>("/admin/documents", { method: "POST", body: f });
}
export function replaceDocument(id: string, file: File) {
  const f = new FormData();
  f.append("file", file);
  return request<Doc & { estimated_chunks: number }>(`/admin/documents/${id}`, { method: "PUT", body: f });
}
export const reindexDocument = (id: string) => request<Doc>(`/admin/documents/${id}/reindex`, { method: "POST" });
export const deleteDocument = (id: string) => request(`/admin/documents/${id}`, { method: "DELETE" });

/* ingestion */
export const startIngestion = (dry_run: boolean, limit_files: number | null) =>
  request("/ingestion/", { method: "POST", body: JSON.stringify({ dry_run, limit_files }) });
export const ingestionStatus = () => request("/ingestion/status");

/* users */
export const listUsers = (p: { page?: number; page_size?: number; q?: string; role?: Role | ""; sort?: string }) =>
  request<Page<UserRow>>(`/admin/users${qs(p)}`);
export const getUser = (id: string) => request<UserProfile>(`/admin/users/${id}`);
export const setUserRole = (id: string, role: Role) =>
  request<UserProfile>(`/admin/users/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) });
export const deleteUser = (id: string) => request(`/admin/users/${id}`, { method: "DELETE" });
