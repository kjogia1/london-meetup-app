import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { makeApp, LON01 } from "./helpers.js";
import type { AppContext } from "../src/context.js";
import { score, stats, fairnessSummary, PRESETS } from "../src/solver/scoring.js";
import { intersectAll, intersectPair, asFeature } from "../src/solver/solve.js";
import { estimatedIsochrone, estimateMinutes, crossesThames } from "../src/providers/fallback.js";
import { polygon } from "@turf/helpers";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import type { SolveResult, MeetingCandidate } from "../src/types.js";

let app: FastifyInstance;
let ctx: AppContext;
beforeEach(async () => ({ app, ctx } = await makeApp()));
afterEach(async () => app.close());

const post = async (payload: unknown) => app.inject({ method: "POST", url: "/api/solve", payload: payload as object });
const areas = (r: SolveResult) => r.candidates.filter((c) => c.kind !== "venue");

function expectContract(r: SolveResult, n: number) {
  expect(["fair", "fastest"]).toContain(r.objective);
  expect(r.fairZone).not.toBeNull();
  expect(r.fairZone!.type).toBe("Feature");
  expect(["Polygon", "MultiPolygon"]).toContain(r.fairZone!.geometry.type);
  expect(typeof r.fairZone!.properties.bandMinutes).toBe("number");
  const a = areas(r);
  expect(a.length).toBeGreaterThanOrEqual(3);
  expect(a.length).toBeLessThanOrEqual(5);
  for (const c of r.candidates) {
    expect(c.times).toHaveLength(n);
    expect(c.summary.spreadMinutes).toBeCloseTo(c.summary.maxMinutes - c.summary.minMinutes, 1);
    expect(c.directions).toHaveLength(n);
    expect(c.directions[0]!.google).toContain("google.com/maps/dir");
    expect(c.directions[0]!.apple).toContain("maps.apple.com");
    expect(c.directions[0]!.citymapper).toContain("citymapper.com");
    expect(c.fairnessSummary).toMatch(/Everyone within \d+(–\d+)? min/i);
    expect(c.lat).toBeGreaterThan(51.28);
    expect(c.lat).toBeLessThan(51.7);
  }
  for (let i = 1; i < a.length; i++) expect(a[i]!.score).toBeGreaterThanOrEqual(a[i - 1]!.score);
  // distinct areas >= ~800 m apart
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
    const d = Math.hypot((a[i]!.lat - a[j]!.lat) * 110.57, (a[i]!.lon - a[j]!.lon) * 69.5);
    expect(d).toBeGreaterThanOrEqual(0.75);
  }
}

describe("scoring", () => {
  it("applies fair and fastest presets", () => {
    const t = [10, 20, 30]; // max 30, spread 20, avg 20
    expect(PRESETS.fair).toEqual({ lambda: 0.75, alpha: 0.2 });
    expect(PRESETS.fastest).toEqual({ lambda: 0.15, alpha: 0.5 });
    expect(score(t, "fair")).toBeCloseTo(30 + 0.75 * 20 + 0.2 * 20, 5);
    expect(score(t, "fastest")).toBeCloseTo(30 + 0.15 * 20 + 0.5 * 20, 5);
  });
  it("fair prefers equal times over a slightly lower max with big spread; fastest prefers lower average", () => {
    const equal = [25, 25, 25];
    const skewed = [5, 5, 24];
    expect(score(equal, "fair")).toBeLessThan(score(skewed, "fair"));
    expect(score(skewed, "fastest")).toBeLessThan(score(equal, "fastest"));
  });
  it("computes stats and summary strings", () => {
    expect(stats([18.2, 24.4, 20])).toEqual({ minMinutes: 18.2, maxMinutes: 24.4, spreadMinutes: 6.2, avgMinutes: 20.9 });
    expect(fairnessSummary([18.2, 24.4])).toBe("Everyone within 18–24 min");
    expect(fairnessSummary([20, 20])).toBe("Everyone within 20 min");
    expect(fairnessSummary([30, 41], true)).toBe("Closest fair zone: everyone within 30–41 min");
  });
});

describe("geometry", () => {
  it("intersects polygons and returns null for disjoint ones", () => {
    const a = asFeature(estimatedIsochrone({ lat: 51.5, lon: -0.12 }, 30, "cycling"));
    const b = asFeature(estimatedIsochrone({ lat: 51.52, lon: -0.1 }, 30, "cycling"));
    const far = asFeature(estimatedIsochrone({ lat: 51.65, lon: 0.25 }, 10, "walking"));
    const i = intersectPair(a, b);
    expect(i).not.toBeNull();
    expect(intersectAll([a, b, far])).toBeNull();
    expect(booleanPointInPolygon([(-0.12 - 0.1) / 2, (51.5 + 51.52) / 2], i as never)).toBe(true);
    void polygon;
  });
  it("fallback model is mode-calibrated and penalises Thames crossings", () => {
    const camden = { lat: 51.5393, lon: -0.1427 };
    const brixton = { lat: 51.4627, lon: -0.1145 };
    expect(crossesThames(camden, brixton)).toBe(true);
    expect(estimateMinutes(camden, brixton, "cycling")).toBeLessThan(estimateMinutes(camden, brixton, "walking"));
    expect(estimateMinutes(camden, brixton, "driving")).toBeLessThan(estimateMinutes(camden, brixton, "cycling"));
    const iso = estimatedIsochrone(camden, 30, "cycling");
    expect(iso.geometry.coordinates[0]![0]).toEqual(iso.geometry.coordinates[0]!.at(-1));
    expect(iso.properties!.source).toBe("estimated");
  });
});

describe("POST /api/solve", () => {
  it("solves a mixed-mode London group (LON-01) with contract-shaped output", async () => {
    const res = await post({ participants: LON01, objective: "fair", departureTime: "2026-12-23T18:00:00Z" });
    expect(res.statusCode).toBe(200);
    const r = JSON.parse(res.payload) as SolveResult;
    expectContract(r, 4);
    expect(r.isochrones).toHaveLength(4);
    expect(r.candidates.some((c) => c.kind === "venue")).toBe(true);
    // offline => estimated, flagged degraded
    expect(r.meta!.degraded).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain("PROVIDER_DEGRADED");
    for (const c of r.candidates) for (const t of c.times) expect(t.source).toBe("estimated");
    const venues = r.candidates.filter((c) => c.kind === "venue");
    for (const v of venues) {
      expect(v.category).toBeTruthy();
      expect(v.areaId).toMatch(/^area_/);
    }
  });

  it("accepts preset and lng aliases, and honours includeVenues/includeIsochrones/categories", async () => {
    const res = await post({
      participants: LON01.map(({ id, mode, location }) => ({ id, mode, lat: location.lat, lng: location.lon })),
      preset: "fastest",
      includeVenues: false,
      includeIsochrones: false,
    });
    const r = JSON.parse(res.payload) as SolveResult;
    expect(r.objective).toBe("fastest");
    expect(r.candidates.every((c) => c.kind !== "venue")).toBe(true);
    expect(r.isochrones).toEqual([]);
    const cats = JSON.parse((await post({ participants: LON01, categories: ["park"] })).payload) as SolveResult;
    const vs = cats.candidates.filter((c) => c.kind === "venue");
    expect(vs.length).toBeGreaterThan(0);
    expect(vs.every((v) => v.category === "park")).toBe(true);
  });

  it("fair vs fastest can choose different rankings but both return valid results", async () => {
    const fair = JSON.parse((await post({ participants: LON01, objective: "fair" })).payload) as SolveResult;
    const fast = JSON.parse((await post({ participants: LON01, objective: "fastest" })).payload) as SolveResult;
    expectContract(fair, 4);
    expectContract(fast, 4);
    const avg = (c: MeetingCandidate) => c.summary.avgMinutes;
    expect(avg(areas(fast)[0]!)).toBeLessThanOrEqual(avg(areas(fair)[0]!) + 5);
  });

  it("handles an identical-postcode group (everyone starts together)", async () => {
    const same = { lat: 51.50373, lon: -0.01912 };
    const r = JSON.parse((await post({ participants: [
      { id: "1", location: same, mode: "transit" },
      { id: "2", location: same, mode: "cycling" },
      { id: "3", location: same, mode: "driving" },
    ] })).payload) as SolveResult;
    expectContract(r, 3);
    const top = areas(r)[0]!;
    expect(top.summary.maxMinutes).toBeLessThanOrEqual(15);
  });

  it("expands time bands progressively and returns a compromise when there is no overlap (LON-07)", async () => {
    const r = JSON.parse((await post({ participants: [
      { id: "a", name: "Amir", location: { lat: 51.54657, lon: -0.47795 }, mode: "transit" },
      { id: "b", name: "Beth", location: { lat: 51.55866, lon: 0.25085 }, mode: "transit" },
      { id: "c", name: "Carl", location: { lat: 51.39998, lon: 0.01734 }, mode: "driving" },
    ], departureTime: "2026-12-26T19:00:00Z" })).payload) as SolveResult;
    expectContract(r, 3);
    const tried = r.fairZone!.properties.bandsTried as number[];
    expect(tried.length).toBeGreaterThan(1);
    for (let i = 1; i < tried.length; i++) expect(tried[i]!).toBeGreaterThan(tried[i - 1]!);
    if (r.fairZone!.properties.relaxed) {
      expect(r.warnings.map((w) => w.code)).toContain("NO_OVERLAP");
      expect(String(r.fairZone!.properties.label)).toMatch(/Closest fair zone/);
    }
  });

  it("reports CAP_EXCEEDED instead of failing when a per-person cap cannot be met", async () => {
    const res = await post({ participants: [
      { id: "a", location: { lat: 51.54657, lon: -0.47795 }, mode: "transit" },
      { id: "b", location: { lat: 51.55866, lon: 0.25085 }, mode: "transit" },
    ], maxMinutesPerPerson: 25 });
    expect(res.statusCode).toBe(200);
    const r = JSON.parse(res.payload) as SolveResult;
    expect(areas(r).length).toBeGreaterThan(0);
    expect(r.warnings.map((w) => w.code)).toContain("CAP_EXCEEDED");
  });

  it("validates participant count and modes", async () => {
    expect((await post({ participants: [LON01[0]] })).statusCode).toBe(400);
    expect((await post({ participants: Array.from({ length: 9 }, (_, i) => ({ id: String(i), location: { lat: 51.5, lon: -0.1 }, mode: "transit" })) })).statusCode).toBe(400);
    expect((await post({ participants: [LON01[0], { ...LON01[1], mode: "teleport" }] })).statusCode).toBe(400);
    expect((await post({ participants: [LON01[0], { id: "x", location: { lat: 151, lon: 0 }, mode: "transit" }] })).statusCode).toBe(400);
    expect((await post({ participants: LON01, departureTime: "not a date" })).statusCode).toBe(400);
  });

  it("caches repeated solves", async () => {
    const body = { participants: LON01, departureTime: "2026-12-23T18:00:00Z" };
    const first = JSON.parse((await post(body)).payload) as SolveResult;
    const second = JSON.parse((await post(body)).payload) as SolveResult;
    expect(second.meta!.computedMs).toBe(0);
    expect(first.meta!.computedMs).toBeGreaterThanOrEqual(0);
    expect(second.candidates.map((c) => c.id)).toEqual(first.candidates.map((c) => c.id));
  });

  it("runs all 12 QA London benchmark scenarios without errors", async () => {
    const { readFileSync } = await import("node:fs");
    const fx = JSON.parse(readFileSync(new URL("../../qa/fixtures/london-benchmarks.json", import.meta.url), "utf8"));
    expect(fx.scenarios.length).toBe(12);
    for (const s of fx.scenarios) {
      const participants = s.participants.map((p: { name: string; lat: number; lng: number; mode: string }, i: number) => ({ id: "p" + i, name: p.name, location: { lat: p.lat, lon: p.lng }, mode: p.mode }));
      const res = await post({ participants, objective: s.objective ?? "fair", departureTime: "2026-12-26T18:00:00Z" });
      expect(res.statusCode, s.id).toBe(200);
      const r = JSON.parse(res.payload) as SolveResult;
      expect(areas(r).length, s.id).toBeGreaterThanOrEqual(1);
      for (const c of r.candidates) expect(c.times.length).toBe(participants.length);
    }
  });
});

describe("provider degradation", () => {
  it("falls back to flagged estimates when Valhalla and TfL are unreachable (single-provider timeout)", async () => {
    await app.close();
    ({ app, ctx } = await makeApp({ providerMode: "auto", valhallaUrl: "http://127.0.0.1:9", tflBaseUrl: "http://127.0.0.1:9", tflTimeoutMs: 500, valhallaTimeoutMs: 500 }));
    const res = await post({ participants: LON01 });
    expect(res.statusCode).toBe(200);
    const r = JSON.parse(res.payload) as SolveResult;
    expectContract(r, 4);
    expect(r.meta!.degraded).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain("PROVIDER_DEGRADED");
    expect(r.meta!.providers).toMatchObject({ transit: "estimated", street: "estimated" });
  });

  it("uses TfL live for transit when reachable (skipped if network unavailable)", async () => {
    let online = false;
    try {
      online = (await fetch("https://api.tfl.gov.uk/Line/Mode/tube/Status", { signal: AbortSignal.timeout(4000) })).ok;
    } catch { online = false; }
    if (!online) return;
    await app.close();
    ({ app, ctx } = await makeApp({ providerMode: "auto", valhallaUrl: "http://127.0.0.1:9" }));
    const r = JSON.parse((await post({ participants: [LON01[0], LON01[1]], departureTime: "2026-12-23T18:00:00Z" })).payload) as SolveResult;
    const sources = new Set(r.candidates.flatMap((c) => c.times.map((t) => t.source)));
    expect(sources.has("tfl")).toBe(true);
    const calls = ctx.tfl.calls;
    await post({ participants: [LON01[0], LON01[1]], departureTime: "2026-12-23T18:05:00Z", objective: "fair" });
    expect(ctx.tfl.calls).toBe(calls); // same 15-min bucket => served from cache
  });
});
