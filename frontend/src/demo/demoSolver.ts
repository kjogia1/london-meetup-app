// Local demo solver: a lightweight stand-in for POST /api/solve while the backend is not reachable.
// It produces the same SolveResult shape as docs/routing-and-backend-architecture.md §4.4.
// Travel times are straight-line estimates with mode-specific speeds and fixed overheads
// (backend §5.4 last-resort model), so results are approximate by design.
import type { Feature, Polygon } from "geojson";
import type {
  LatLon,
  MeetingCandidate,
  Mode,
  Objective,
  Participant,
  PersonTime,
  SolveRequest,
  SolveResult,
  SolveWarning,
  VenueCategory,
} from "../types/meetup";
import {
  centroidXY,
  convexHull,
  destination,
  haversineKm,
  intersectConvex,
  pointInRing,
  projector,
  ringToPolygon,
  type XY,
} from "../lib/geo";
import { LONDON_AREAS, LONDON_VENUES } from "./londonData";
import { buildDirections } from "../lib/directions";

interface ModeModel {
  kmh: number; // effective door-to-door speed incl. detour factor
  overhead: number; // fixed minutes (waiting, parking, access)
  detour: number; // route vs straight-line factor for isochrone shape
}

const MODELS: Record<Mode, ModeModel> = {
  transit: { kmh: 17, overhead: 7, detour: 1.35 },
  cycling: { kmh: 14, overhead: 2, detour: 1.3 },
  driving: { kmh: 22, overhead: 5, detour: 1.4 },
  walking: { kmh: 4.8, overhead: 0, detour: 1.3 },
};

export function estimateMinutes(from: LatLon, to: LatLon, mode: Mode): number {
  const m = MODELS[mode] ?? MODELS.transit;
  const km = haversineKm(from, to);
  if (km < 0.05) return 1;
  return Math.max(1, Math.round(m.overhead + (km * m.detour * 60) / m.kmh));
}

/** Straight-line radius (km) reachable within `minutes` for a mode. */
function radiusKm(minutes: number, mode: Mode): number {
  const m = MODELS[mode] ?? MODELS.transit;
  return Math.max(0.15, ((minutes - m.overhead) * m.kmh) / 60 / m.detour);
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/** Organic-looking convex isochrone polygon around an origin. */
function isochroneRing(origin: LatLon, minutes: number, mode: Mode, seed: string): XY[] {
  const proj = projector(origin);
  const base = radiusKm(minutes, mode);
  const s = hashSeed(seed + mode) * Math.PI * 2;
  const n = 40;
  const ring: XY[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 360;
    const t = (a * Math.PI) / 180;
    // smooth low-frequency wobble, deterministic per participant
    const wobble = 1 + 0.09 * Math.sin(3 * t + s) + 0.05 * Math.cos(5 * t - s) + 0.03 * Math.sin(2 * t + 2 * s);
    ring.push(proj.toXY(destination(origin, base * wobble, a)));
  }
  return convexHull(ring);
}

function scoreFor(times: number[], objective: Objective): number {
  const max = Math.max(...times);
  const min = Math.min(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  // Weights from backend §3.3
  if (objective === "fastest") return 0.25 * max + 0.25 * (max - min) + 1.0 * avg;
  return 1.0 * max + 0.75 * (max - min) + 0.1 * avg;
}

function summarize(times: PersonTime[]) {
  const vals = times.map((t) => t.minutes ?? Infinity).filter((v) => Number.isFinite(v));
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 0;
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  return { minMinutes: min, maxMinutes: max, spreadMinutes: max - min, avgMinutes: Math.round(avg * 10) / 10 };
}

function timesTo(participants: Participant[], dest: LatLon): PersonTime[] {
  return participants.map((p) => ({
    participantId: p.id,
    mode: p.mode,
    minutes: estimateMinutes(p.location, dest, p.mode),
    reachable: true,
  }));
}

function round5(n: number) {
  return Math.round(n * 1e5) / 1e5;
}

const MIN_SEPARATION_KM = 0.8; // backend §3.4: areas at least ~800 m apart
const BANDS = [15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120];

export interface DemoSolveOptions {
  objective?: Objective;
  maxResults?: number;
}

export function demoSolve(participants: Participant[], opts: DemoSolveOptions = {}): SolveResult {
  const t0 = performance.now();
  const objective = opts.objective ?? "fair";
  const warnings: SolveWarning[] = [];

  if (participants.length === 1) {
    const p = participants[0];
    const ring = isochroneRing(p.location, 20, p.mode, p.id);
    const proj = projector(p.location);
    return {
      objective,
      fairZone: null,
      isochrones: [{ participantId: p.id, minutes: 20, geojson: ringToPolygon(ring, proj.toLL) }],
      candidates: [],
      warnings: [{ code: "NEED_MORE_PARTICIPANTS", message: "Add at least 1 more person or share the link" }],
      meta: { demo: true, computedMs: Math.round(performance.now() - t0) },
    };
  }

  // Project onto a plane centred on the participants' centroid.
  const centre: LatLon = {
    lat: participants.reduce((s, p) => s + p.location.lat, 0) / participants.length,
    lon: participants.reduce((s, p) => s + p.location.lon, 0) / participants.length,
  };
  const proj = projector(centre);

  // 1) Find the smallest band where all isochrones overlap.
  let band = BANDS[BANDS.length - 1];
  let rings: XY[][] = [];
  let overlap: XY[] = [];
  for (const b of BANDS) {
    rings = participants.map((p) => {
      const r = isochroneRing(p.location, b, p.mode, p.id).map((q) => {
        const ll = projector(p.location).toLL(q);
        return proj.toXY(ll);
      });
      return r;
    });
    overlap = intersectConvex(rings);
    if (overlap.length >= 3) {
      band = b;
      break;
    }
  }
  const noOverlapWithinHour = overlap.length < 3 || band > 45;
  if (band > 45) {
    warnings.push({
      code: "NO_OVERLAP",
      message: `No overlap within 45 min, so the travel-time window was widened to ${band} min.`,
    });
  }

  // 2) Candidate points: grid inside the overlap (or a compromise region when there is none).
  let region: XY[];
  if (overlap.length >= 3) {
    region = overlap;
  } else {
    // Compromise: hull of participant locations, sampled on a grid, scored by the objective.
    region = convexHull(participants.map((p) => proj.toXY(p.location)));
    if (region.length < 3) {
      const c = proj.toXY(centre);
      region = [
        { x: c.x - 2, y: c.y - 2 },
        { x: c.x + 2, y: c.y - 2 },
        { x: c.x + 2, y: c.y + 2 },
        { x: c.x - 2, y: c.y + 2 },
      ];
    }
  }
  const xs = region.map((p) => p.x);
  const ys = region.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const step = Math.max(0.15, Math.max(maxX - minX, maxY - minY) / 24);
  const grid: Array<{ ll: LatLon; times: number[]; score: number }> = [];
  for (let x = minX; x <= maxX + 1e-9; x += step) {
    for (let y = minY; y <= maxY + 1e-9; y += step) {
      if (region.length >= 3 && !pointInRing({ x, y }, region)) continue;
      const ll = proj.toLL({ x, y });
      const times = participants.map((p) => estimateMinutes(p.location, ll, p.mode));
      grid.push({ ll, times, score: scoreFor(times, objective) });
    }
  }
  if (!grid.length) {
    const ll = proj.toLL(centroidXY(region));
    const times = participants.map((p) => estimateMinutes(p.location, ll, p.mode));
    grid.push({ ll, times, score: scoreFor(times, objective) });
  }
  grid.sort((a, b) => a.score - b.score);

  // 3) Cluster into 3–5 distinct meeting areas (backend §3.4), preferring known London areas/stations.
  //    Named areas near the best grid points are scored at the area itself; grid points fill any gaps.
  const maxAreas = Math.min(5, Math.max(3, opts.maxResults ?? 5));
  const areaPicks: Array<{ ll: LatLon; name: string; kind: "area" | "station" }> = [];
  const usedNames = new Set<string>();
  type Scored = { ll: LatLon; name: string; kind: "area" | "station"; score: number; named: boolean };
  const pool: Scored[] = [];
  const bestGridScore = grid[0].score;
  const overlapCentre = proj.toLL(centroidXY(region.length >= 3 ? region : [grid[0] && proj.toXY(grid[0].ll)].filter(Boolean) as XY[]));
  for (const a of LONDON_AREAS) {
    const nearBest = grid.slice(0, 40).some((g) => haversineKm(a, g.ll) <= 1.5) || haversineKm(a, overlapCentre) <= 2.5;
    if (!nearBest) continue;
    const times = participants.map((p) => estimateMinutes(p.location, a, p.mode));
    pool.push({ ll: { lat: a.lat, lon: a.lon }, name: a.name, kind: a.kind, score: scoreFor(times, objective), named: true });
  }
  for (const g of grid.slice(0, 60)) pool.push({ ll: g.ll, name: "", kind: "area", score: g.score, named: false });
  // Keep candidates reasonably close to the optimum so "distinct" doesn't mean "much worse".
  const tolerance = Math.max(4, bestGridScore * 0.15);
  pool.sort((a, b) => a.score - b.score || (a.named === b.named ? 0 : a.named ? -1 : 1));
  const tryPick = (limit: number) => {
    for (const s of pool) {
      if (areaPicks.length >= maxAreas) break;
      if (s.score > bestGridScore + limit) continue;
      if (areaPicks.some((p) => haversineKm(p.ll, s.ll) < MIN_SEPARATION_KM)) continue;
      if (s.named) {
        if (usedNames.has(s.name)) continue;
        usedNames.add(s.name);
        areaPicks.push({ ll: s.ll, name: s.name, kind: s.kind });
      } else {
        // Skip unnamed points that sit next to a named area already considered.
        const nearNamed = LONDON_AREAS.some((a) => haversineKm(a, s.ll) < 0.5);
        if (nearNamed) continue;
        let near = LONDON_AREAS[0];
        let nd = Infinity;
        for (const a of LONDON_AREAS) {
          const d = haversineKm(a, s.ll);
          if (d < nd) {
            nd = d;
            near = a;
          }
        }
        const label = nd <= 3 ? `Near ${near.name}` : `Meeting area ${areaPicks.length + 1}`;
        areaPicks.push({ ll: s.ll, name: usedNames.has(label) ? `Meeting area ${areaPicks.length + 1}` : label, kind: "area" });
        usedNames.add(label);
      }
    }
  };
  tryPick(tolerance);
  if (areaPicks.length < 3) tryPick(tolerance * 3);
  if (areaPicks.length < 3) tryPick(Infinity);
  // Present areas in score order.
  areaPicks.sort((a, b) => {
    const sa = scoreFor(participants.map((p) => estimateMinutes(p.location, a.ll, p.mode)), objective);
    const sb = scoreFor(participants.map((p) => estimateMinutes(p.location, b.ll, p.mode)), objective);
    return sa - sb;
  });

  const candidates: MeetingCandidate[] = [];
  areaPicks.forEach((a, i) => {
    const times = timesTo(participants, a.ll);
    candidates.push({
      id: `area_${i + 1}`,
      kind: a.kind,
      name: a.name,
      lat: round5(a.ll.lat),
      lon: round5(a.ll.lon),
      score: Math.round(scoreFor(times.map((t) => t.minutes ?? 999), objective) * 100) / 100,
      times,
      summary: summarize(times),
      directions: buildDirections(participants, a.ll, a.name),
    });
  });

  // 4) Venues within ~1.2 km of the top areas.
  const venueSeen = new Set<string>();
  const venues: MeetingCandidate[] = [];
  areaPicks.forEach((a, i) => {
    const near = LONDON_VENUES.map((v) => ({ v, d: haversineKm(a.ll, v) }))
      .filter(({ v, d }) => d <= 1.2 && !venueSeen.has(v.name))
      .sort((p, q) => p.d - q.d)
      .slice(0, 6);
    for (const { v } of near) {
      venueSeen.add(v.name);
      const times = timesTo(participants, v);
      venues.push({
        id: `venue_${venues.length + 1}`,
        kind: "venue",
        name: v.name,
        lat: round5(v.lat),
        lon: round5(v.lon),
        category: v.category as VenueCategory,
        areaId: `area_${i + 1}`,
        address: `${v.area}, London`,
        score: Math.round(scoreFor(times.map((t) => t.minutes ?? 999), objective) * 100) / 100,
        times,
        summary: summarize(times),
        directions: buildDirections(participants, v, v.name),
      });
    }
  });
  venues.sort((a, b) => a.score - b.score);

  const all = [...candidates, ...venues].sort((a, b) => a.score - b.score);

  // 5) Isochrones + fair zone at the chosen band.
  const isoRings = participants.map((p) => {
    const own = projector(p.location);
    return isochroneRing(p.location, band, p.mode, p.id).map((q) => proj.toXY(own.toLL(q)));
  });
  const inter = intersectConvex(isoRings);
  let fairZone: SolveResult["fairZone"] = null;
  if (inter.length >= 3) {
    const poly = ringToPolygon(inter, proj.toLL) as Feature<Polygon>;
    fairZone = { ...poly, properties: { bandMinutes: band } };
  } else {
    // Show the best compromise area as a small zone so the map is never empty.
    const best = grid[0].ll;
    const bp = projector(best);
    const ring: XY[] = [];
    for (let i = 0; i < 32; i++) ring.push(bp.toXY(destination(best, 0.45, (i / 32) * 360)));
    const poly = ringToPolygon(ring, bp.toLL) as Feature<Polygon>;
    fairZone = { ...poly, properties: { bandMinutes: band, compromise: true } };
    if (!warnings.some((w) => w.code === "NO_OVERLAP"))
      warnings.push({ code: "NO_OVERLAP", message: "Travel areas don't overlap; showing the closest fair compromise." });
  }
  if (noOverlapWithinHour && !warnings.some((w) => w.code === "NO_OVERLAP")) {
    warnings.push({ code: "NO_OVERLAP", message: "Travel areas don't overlap; showing the closest fair compromise." });
  }

  warnings.push({
    code: "DEMO_ESTIMATES",
    message: "Demo mode: travel times are straight-line estimates, not real routing.",
  });

  return {
    objective,
    fairZone,
    isochrones: participants.map((p, i) => ({
      participantId: p.id,
      minutes: band,
      geojson: ringToPolygon(
        isoRings[i].map((q) => projector(p.location).toXY(proj.toLL(q))),
        projector(p.location).toLL,
      ),
    })),
    candidates: all,
    warnings,
    meta: { demo: true, computedMs: Math.round(performance.now() - t0), providers: { demo: "local-estimate" } },
  };
}

export function demoSolveRequest(req: SolveRequest, participants: Participant[]): SolveResult {
  return demoSolve(participants, { objective: req.objective, maxResults: req.maxResults });
}
