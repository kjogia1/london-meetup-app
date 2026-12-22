import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { loadConfig, type Config } from "./config.js";
import { createContext, type AppContext } from "./context.js";
import { registerRateLimits } from "./middleware/rateLimit.js";
import { sessionRoutes } from "./routes/sessions.js";
import { solveRoutes } from "./routes/solve.js";
import { geocodeRoutes } from "./routes/geocode.js";

export interface BuildOptions {
  config?: Partial<Config>;
  dbPath?: string;
  logger?: boolean;
}

export async function buildApp(opts: BuildOptions = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const cfg = { ...loadConfig(), ...opts.config };
  const ctx = createContext(cfg, opts.dbPath ?? cfg.dbPath);
  const app = Fastify({ logger: opts.logger ? { level: cfg.logLevel } : false, trustProxy: true, bodyLimit: 256 * 1024 });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // same-origin / curl
      const ok = cfg.corsOrigins.includes("*") || cfg.corsOrigins.includes(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      cb(null, ok);
    },
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    exposedHeaders: ["ETag", "Retry-After"],
  });

  // Tolerate DELETE/POST requests that declare JSON but send an empty body.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const text = (body as string).trim();
    if (!text) return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }), undefined);
    }
  });

  registerRateLimits(app, cfg);

  app.get("/api/health", async () => {
    let sqlite: "ok" | "error" = "ok";
    let venueCount = 0;
    try {
      ctx.db.prepare("SELECT 1").get();
      venueCount = ctx.venues.count();
    } catch {
      sqlite = "error";
    }
    const [valhalla, tfl] = await Promise.all([ctx.valhalla.isHealthy(), ctx.tfl.isHealthy()]);
    return {
      status: sqlite === "ok" ? "ok" : "degraded",
      sqlite,
      venues: venueCount,
      providers: {
        valhalla: { url: cfg.valhallaUrl, ready: valhalla, fallback: valhalla ? null : (ctx.ors.isConfigured() ? "ors" : "estimated") },
        ors: { configured: ctx.ors.isConfigured(), matrixUsed: ctx.quota.used("ors_matrix"), matrixQuota: cfg.orsMatrixDailyQuota, isochroneUsed: ctx.quota.used("ors_isochrone"), isochroneQuota: cfg.orsIsochroneDailyQuota },
        tfl: { ready: tfl, mode: cfg.providerMode, dailyUsed: ctx.quota.used("tfl"), dailyQuota: cfg.tflDailyQuota },
        photon: { mode: cfg.providerMode, dailyUsed: ctx.quota.used("photon"), dailyQuota: cfg.photonDailyQuota },
      },
      degraded: !valhalla && !ctx.ors.isConfigured(),
      uptimeSec: Math.round((Date.now() - ctx.startedAt) / 1000),
      attribution: ["© OpenStreetMap contributors", "Powered by TfL Open Data"],
    };
  });

  await sessionRoutes(app, ctx);
  await solveRoutes(app, ctx);
  await geocodeRoutes(app, ctx);

  const staticDir = cfg.staticDir && fs.existsSync(path.join(cfg.staticDir, "index.html")) ? path.resolve(cfg.staticDir) : null;
  const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
  };
  app.setNotFoundHandler((req, reply) => {
    const urlPath = (req.url.split("?")[0] ?? "/").replace(/^\/+/, "");
    if (req.method === "GET" && staticDir && !urlPath.startsWith("api/") && urlPath !== "api") {
      const candidate = path.resolve(staticDir, urlPath || "index.html");
      const file = candidate.startsWith(staticDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(staticDir, "index.html");
      const ext = path.extname(file);
      if (ext && ext !== ".html") reply.header("Cache-Control", "public, max-age=31536000, immutable");
      return reply.type(MIME[ext] ?? "application/octet-stream").send(fs.readFileSync(file));
    }
    return reply.code(404).send({ error: "not_found", message: "No route " + req.method + " " + req.url });
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    reply.code(status).send({ error: status === 400 ? "validation_error" : "internal_error", message: status >= 500 ? "Internal error" : err.message });
  });
  app.addHook("onClose", async () => ctx.db.close());
  return { app, ctx };
}
