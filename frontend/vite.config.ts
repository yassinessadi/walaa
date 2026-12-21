import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built into walaa/web/editor/, which the Walaa server serves at /editor.
// `npm run dev` serves it at http://localhost:5173/editor/ and sends API calls to the server.
const API = ["/blocs", "/tools", "/skills", "/approvals", "/agents", "/static", "/health"];

export default defineConfig({
  base: "/editor/",
  plugins: [react()],
  build: { outDir: "../walaa/web/editor", emptyOutDir: true, sourcemap: false },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(API.map((p) => [p, { target: "http://127.0.0.1:4317", changeOrigin: false }])),
  },
});
