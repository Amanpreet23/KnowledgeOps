# KnowledgeOps web (chat + admin console)

Black-themed chat UI for the KnowledgeOps API. React, TypeScript, Vite.

## Run

1. Put your logo at `public/logo.png`.
2. Start the API on http://127.0.0.1:3000.
3. In this folder:

```bash
npm install
npm run dev        # http://localhost:5173
```

In development, `/auth` and `/chat` go through the Vite proxy (`vite.config.ts`), so CORS is not needed. Each proxied request is printed in the terminal, and each API call is logged in the browser console as `[api] ...` (development only).

## Production build

```bash
cp .env.example .env     # set VITE_API_URL=https://your-api-origin
npm run build            # output in dist/
```

If the site and API are on different origins, the API must allow the site origin through CORS, including the `Authorization` header.

## API used

| Feature | Endpoint |
|---|---|
| Sign up (then signs in automatically) | `POST /auth/signup` |
| Sign in | `POST /auth/login` |
| Restore session | `GET /auth/me` |
| Ask a question, streamed (events `meta`, `token`, `done`, `error`) | `POST /chat` |
| List chats | `GET /chat/conversations` |
| Open a chat | `GET /chat/conversations/{id}` |
| Rename a chat | `PATCH /chat/conversations/{id}` with `{ "title": "..." }` |
| Delete a chat | `DELETE /chat/conversations/{id}` |

- The login token is read from `access_token` (`token` and `accessToken` also work). To change that, edit `login()` in `src/lib/api.ts`.
- There is no refresh endpoint. When the token expires or the API returns 401, the user is signed out.
- Streaming uses `fetch` and a small SSE parser, because `EventSource` cannot send POST requests or an Authorization header.
- Chat history lives on the server. Nothing but the access token is stored in the browser.

## Layout

```text
src/
  App.tsx                 auth gate, session restore, error boundary
  hooks/useChat.ts        chats, streaming, open, rename, delete
  lib/api.ts              API client, SSE parser, types
  components/
    AuthPage.tsx          sign in and sign up
    ChatApp.tsx           sidebar and page layout
    Thread.tsx            messages, sources, empty state
    Markdown.tsx          answer rendering, code blocks, citation chips
    Composer.tsx          message box, send and stop
  styles.css
```

## Admin console

Admins get an **Admin console** link in the chat sidebar, which opens `/console/documents`.

| Screen | Path | API |
|---|---|---|
| Documents (upload, search, filter, sort, reindex, delete, bulk ingestion) | `/console/documents` | `GET/POST /admin/documents`, `POST /admin/documents/{id}/reindex`, `DELETE /admin/documents/{id}`, `POST /ingestion/` |
| Document detail (sections, content preview, replace file) | `/console/documents/{id}` | `GET /admin/documents/{id}`, `/content`, `/status`, `PUT /admin/documents/{id}` |
| Users (search, role filter, profile, change role, delete) | `/console/users` | `GET /admin/users`, `GET /admin/users/{id}`, `PATCH /admin/users/{id}/role`, `DELETE /admin/users/{id}` |

- Admin status comes from the `role` returned by `GET /auth/me`, with the `role` claim in the access token as a fallback. The server still enforces admin access on every route; the UI check only hides pages.
- Dialogs use the native `<dialog>` element, so they trap focus and close with Escape.
- Processing documents are polled through `/admin/documents/{id}/status` every few seconds.
- The UI routes start with `/console` on purpose, so they never clash with the API's `/admin` paths in the dev proxy. A production host must serve `index.html` for every `/console/*` path.
- The proxy in `vite.config.ts` forwards `/auth`, `/chat`, `/admin` and `/ingestion`.
