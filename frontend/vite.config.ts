import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev proxy: the browser calls /auth and /chat on port 5173, and Vite forwards them to the API.
// Each forwarded request is printed in this terminal. Change the port if your API runs elsewhere.
const target = "http://127.0.0.1:3000";

const forward = {
  target,
  changeOrigin: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  configure: (proxy: any) => {
    proxy.on("proxyReq", (_p: unknown, req: { method?: string; url?: string }) =>
      console.log(`[proxy] ${req.method} ${req.url}`));
    proxy.on("error", (err: Error, req: { url?: string }) =>
      console.log(`[proxy] FAILED ${req.url}: ${err.message}`));
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/auth": forward, "/chat": forward, "/admin": forward, "/ingestion": forward },
  },
});
