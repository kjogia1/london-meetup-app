import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// When the backend isn't running, reply 503 JSON instead of letting the proxy emit a 502,
// so the browser console stays clean and the client falls back to demo mode.
function apiProxy(target: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    configure(proxy) {
      proxy.on("error", (_err, _req, res) => {
        const r = res as { writeHead?: (s: number, h: Record<string, string>) => void; end?: (b: string) => void; destroy?: () => void };
        if (typeof r.writeHead === "function") {
          r.writeHead(503, { "Content-Type": "application/json" });
          r.end?.(JSON.stringify({ error: "backend_unavailable" }));
        } else {
          r.destroy?.();
        }
      });
    },
  };
}

// The backend architecture doc does not fix a port, so the dev proxy target defaults to
// http://localhost:3000 (Fastify default-ish) and can be overridden with BACKEND_URL.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.BACKEND_URL || "http://localhost:3000";
  // GitHub Pages serves project sites under /<repo>/; set VITE_BASE_PATH=/london-meetup-app/ for that build.
  let base = env.VITE_BASE_PATH || "/";
  if (!base.startsWith("/") && !base.startsWith(".")) base = "/" + base;
  if (!base.endsWith("/")) base += "/";
  return {
    base,
    plugins: [react(), tailwindcss()],
    server: {
      host: true,
      allowedHosts: true,
      proxy: {
        "/api": apiProxy(backend),
      },
    },
    preview: {
      host: true,
      allowedHosts: true,
      proxy: {
        "/api": apiProxy(backend),
      },
    },
    build: {
      // MapLibre is large but lazily loaded; keep the warning threshold sensible.
      chunkSizeWarningLimit: 1200,
    },
  };
});
