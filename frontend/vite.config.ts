import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built into walaa/web/app/, which the Walaa server serves at /app.
// `npm run dev` serves it at http://localhost:5173/app/ and sends API calls to the server.
const API = ["/blocs", "/tools", "/skills", "/approvals", "/agents", "/static", "/health", "/classic"];

export default defineConfig({
  base: "/app/",
  plugins: [react()],
  // MUI + React come to ~500 kB (160 kB zipped), fine for an app served from this computer.
  build: { outDir: "../walaa/web/app", emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 700 },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(API.map((p) => [p, { target: "http://127.0.0.1:4317", changeOrigin: false }])),
  },
});
