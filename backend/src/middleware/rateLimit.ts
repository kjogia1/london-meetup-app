import type { FastifyInstance } from "fastify";
import { SlidingWindowLimiter } from "../cache.js";
import type { Config } from "../config.js";

/** Per-IP sliding-window limits: overall, /api/solve (incl. session recomputes), /api/geocode. */
export function registerRateLimits(app: FastifyInstance, cfg: Config) {
  const overall = new SlidingWindowLimiter(cfg.rateLimitPerMin);
  const solve = new SlidingWindowLimiter(cfg.solveRateLimitPerMin);
  const geocode = new SlidingWindowLimiter(cfg.geocodeRateLimitPerMin);
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/") || url === "/api/health") return;
    const ip = req.ip;
    const checks = [overall.check(ip)];
    if (url === "/api/solve") checks.push(solve.check(ip));
    if (url === "/api/geocode") checks.push(geocode.check(ip));
    const blocked = checks.find((c) => !c.allowed);
    if (blocked) {
      reply.header("Retry-After", String(blocked.retryAfterSec));
      return reply.code(429).send({ error: "rate_limited", message: "Too many requests, please slow down.", retryAfterSec: blocked.retryAfterSec });
    }
    reply.header("X-RateLimit-Remaining", String(checks[0]!.remaining));
  });
}
