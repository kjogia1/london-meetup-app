import { describe, it, expect, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { makeApp, LON01 } from "./helpers.js";
import { SqliteCache, DailyQuota, SlidingWindowLimiter, TokenBucket } from "../src/cache.js";
import { openDatabase } from "../src/db/index.js";
import { departureBucket, londonParts } from "../src/providers/tfl.js";

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

describe("caching", () => {
  it("stores and expires TTL entries and can serve stale values", async () => {
    const db = openDatabase(":memory:");
    const c = new SqliteCache(db, "travel_time_cache", 2);
    c.set("k1", { minutes: 12 }, 60_000, { kind: "journey", provider: "tfl" });
    expect(c.get("k1")).toEqual({ minutes: 12 });
    c.set("k2", { minutes: 1 }, -1);
    expect(c.get("k2")).toBeUndefined();
    expect(c.get("k2", true)).toEqual({ minutes: 1 });
    // survives LRU eviction via SQLite
    c.set("a", 1, 60_000); c.set("b", 2, 60_000); c.set("d", 3, 60_000);
    expect(c.get("k1")).toEqual({ minutes: 12 });
    db.close();
  });
  it("caches geocode results in SQLite (offline falls back to local hubs)", async () => {
    const built = await makeApp();
    app = built.app;
    const r1 = JSON.parse((await app.inject({ method: "GET", url: "/api/geocode?q=brixton" })).payload);
    expect(r1.degraded).toBe(true);
    expect(r1.results[0].label).toMatch(/Brixton/);
    const r2 = JSON.parse((await app.inject({ method: "GET", url: "/api/geocode?q=Brixton%20" })).payload);
    // local fallback is not cached; seed cache directly to verify cache path
    built.ctx.geocodeCache.set("photon:camden:6:51.5,-0.1", [{ label: "Camden", lat: 51.54, lon: -0.14, source: "photon" }], 60_000);
    const r3 = JSON.parse((await app.inject({ method: "GET", url: "/api/geocode?q=camden" })).payload);
    expect(r3.cached).toBe(true);
    expect(r3.results[0].label).toBe("Camden");
    const short = JSON.parse((await app.inject({ method: "GET", url: "/api/geocode?q=b" })).payload);
    expect(short.results).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/geocode" })).statusCode).toBe(400);
    void r2;
  });
  it("buckets departure times to 15 minutes in London time", () => {
    expect(departureBucket(new Date("2026-12-23T18:00:00Z"))).toBe("20261223T1800");
    expect(departureBucket(new Date("2026-12-23T18:14:59Z"))).toBe("20261223T1800");
    expect(departureBucket(new Date("2026-12-23T18:15:00Z"))).toBe("20261223T1815");
    // BST check: July 12:05Z = 13:05 London
    expect(londonParts(new Date("2026-07-01T12:05:00Z")).hh).toBe(13);
  });
});

describe("rate limits and quotas", () => {
  it("sliding window blocks after the limit and recovers after the window", () => {
    const l = new SlidingWindowLimiter(3, 1000);
    const t0 = 1_000_000;
    expect(l.check("ip", t0).allowed).toBe(true);
    expect(l.check("ip", t0 + 1).allowed).toBe(true);
    expect(l.check("ip", t0 + 2).allowed).toBe(true);
    const blocked = l.check("ip", t0 + 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(l.check("other", t0 + 3).allowed).toBe(true);
    expect(l.check("ip", t0 + 1001).allowed).toBe(true);
  });
  it("returns 429 with Retry-After when /api/solve exceeds its per-IP limit", async () => {
    const built = await makeApp({ solveRateLimitPerMin: 2 });
    app = built.app;
    const body = { participants: LON01 };
    expect((await app.inject({ method: "POST", url: "/api/solve", payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/solve", payload: body })).statusCode).toBe(200);
    const third = await app.inject({ method: "POST", url: "/api/solve", payload: body });
    expect(third.statusCode).toBe(429);
    expect(third.headers["retry-after"]).toBeTruthy();
    expect(JSON.parse(third.payload).error).toBe("rate_limited");
    // health is exempt
    expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
  });
  it("enforces the overall per-IP limit", async () => {
    const built = await makeApp({ rateLimitPerMin: 3 });
    app = built.app;
    for (let i = 0; i < 3; i++) expect((await app.inject({ method: "GET", url: "/api/venues?lat=51.5&lon=-0.12" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/venues?lat=51.5&lon=-0.12" })).statusCode).toBe(429);
  });
  it("daily provider quota guard stops consumption at the limit", () => {
    const db = openDatabase(":memory:");
    const q = new DailyQuota(db);
    expect(q.tryConsume("tfl", 2)).toBe(true);
    expect(q.tryConsume("tfl", 2)).toBe(true);
    expect(q.tryConsume("tfl", 2)).toBe(false);
    expect(q.used("tfl")).toBe(2);
    expect(q.tryConsume("photon", 1)).toBe(true);
    db.close();
  });
  it("token bucket limits bursts", () => {
    const b = new TokenBucket(1, 2);
    expect(b.tryTake()).toBe(true);
    expect(b.tryTake()).toBe(true);
    expect(b.tryTake()).toBe(false);
  });
});

describe("health, venues, cors", () => {
  it("reports health with provider readiness", async () => {
    const built = await makeApp();
    app = built.app;
    const r = await app.inject({ method: "GET", url: "/api/health" });
    expect(r.statusCode).toBe(200);
    const h = JSON.parse(r.payload);
    expect(h.sqlite).toBe("ok");
    expect(h.venues).toBeGreaterThan(50);
    expect(h.providers.valhalla.ready).toBe(false);
    expect(h.providers.valhalla.fallback).toBe("estimated");
  });
  it("lists venues near a point filtered by category, and by session candidate", async () => {
    const built = await makeApp();
    app = built.app;
    const r = JSON.parse((await app.inject({ method: "GET", url: "/api/venues?lat=51.5152&lon=-0.1419&radius=900&categories=pub,bar" })).payload);
    expect(r.venues.length).toBeGreaterThan(0);
    expect(r.venues.every((v: { category: string }) => v.category === "pub" || v.category === "bar")).toBe(true);
    expect(r.attribution).toContain("OpenStreetMap");
    expect((await app.inject({ method: "GET", url: "/api/venues" })).statusCode).toBe(400);
    const s = JSON.parse((await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: LON01 } })).payload);
    await app.inject({ method: "GET", url: "/api/sessions/" + s.slug });
    const bySlug = await app.inject({ method: "GET", url: `/api/venues?slug=${s.slug}&candidateId=area_1` });
    expect(bySlug.statusCode).toBe(200);
  });
  it("allows the Vite dev origin via CORS", async () => {
    const built = await makeApp();
    app = built.app;
    const r = await app.inject({ method: "OPTIONS", url: "/api/solve", headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" } });
    expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
  it("returns JSON 404 for unknown routes", async () => {
    const built = await makeApp();
    app = built.app;
    const r = await app.inject({ method: "GET", url: "/api/nope" });
    expect(r.statusCode).toBe(404);
    expect(JSON.parse(r.payload).error).toBe("not_found");
  });
});
