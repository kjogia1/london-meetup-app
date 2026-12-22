/** Live smoke test: health, Photon geocode proxy, TfL journey planner, one transit solve. Skips cleanly if offline. */
import { buildApp } from "../src/app.js";

const { app, ctx } = await buildApp({ dbPath: ":memory:", config: { providerMode: "auto" } });
const out: Record<string, unknown> = {};
const health = await app.inject({ method: "GET", url: "/api/health" });
out.health = { status: health.statusCode, body: JSON.parse(health.payload) };

const t0 = Date.now();
const geo = await app.inject({ method: "GET", url: "/api/geocode?q=brixton" });
const g = JSON.parse(geo.payload);
out.geocode = { status: geo.statusCode, source: g.source, degraded: g.degraded, ms: Date.now() - t0, top: g.results.slice(0, 3).map((r: { label: string; lat: number; lon: number }) => `${r.label} (${r.lat},${r.lon})`) };

try {
  const t1 = Date.now();
  const j = await ctx.tfl.journeyMinutes({ lat: 51.53929, lon: -0.14274 }, { lat: 51.50373, lon: -0.01912 }, new Date("2026-12-23T18:00:00Z"));
  out.tflJourney = { from: "Camden Town", to: "Canary Wharf", depart: "2026-12-23 18:00 London", minutes: j.minutes, ms: Date.now() - t1 };
} catch (e) {
  out.tflJourney = { error: (e as Error).message };
}

const t2 = Date.now();
const solve = await app.inject({ method: "POST", url: "/api/solve", payload: { participants: [
  { id: "a", name: "Aisha", location: { lat: 51.53929, lon: -0.14274 }, mode: "transit" },
  { id: "b", name: "Ben", location: { lat: 51.46296, lon: -0.11453 }, mode: "transit" },
  { id: "c", name: "Chloe", location: { lat: 51.52338, lon: -0.07525 }, mode: "cycling" },
  { id: "d", name: "Dev", location: { lat: 51.4923, lon: -0.22362 }, mode: "driving" },
], departureTime: "2026-12-23T18:00:00Z" } });
const s = JSON.parse(solve.payload);
out.solve = { status: solve.statusCode, ms: Date.now() - t2, meta: s.meta, warnings: s.warnings, tflCalls: ctx.tfl.calls,
  areas: s.candidates.filter((c: { kind: string }) => c.kind !== "venue").map((c: { name: string; fairnessSummary: string; times: Array<{ minutes: number; source: string }> }) => `${c.name} — ${c.fairnessSummary} [${c.times.map((t) => t.minutes + " " + t.source).join(", ")}]`),
  venueCount: s.candidates.filter((c: { kind: string }) => c.kind === "venue").length };
const t3 = Date.now();
const again = await app.inject({ method: "POST", url: "/api/solve", payload: { participants: [
  { id: "a", name: "Aisha", location: { lat: 51.53929, lon: -0.14274 }, mode: "transit" },
  { id: "b", name: "Ben", location: { lat: 51.46296, lon: -0.11453 }, mode: "transit" },
  { id: "c", name: "Chloe", location: { lat: 51.52338, lon: -0.07525 }, mode: "cycling" },
  { id: "d", name: "Dev", location: { lat: 51.4923, lon: -0.22362 }, mode: "driving" },
], departureTime: "2026-12-23T18:00:00Z" } });
out.solveRepeat = { ms: Date.now() - t3, status: again.statusCode, tflCallsTotal: ctx.tfl.calls };
console.log(JSON.stringify(out, null, 2));
await app.close();
