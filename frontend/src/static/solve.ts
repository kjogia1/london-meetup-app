// Browser-direct static-mode solver (GitHub Pages build, VITE_STATIC_MODE=true).
// Port of backend/src/solver/solve.ts + travelTimes.ts + scoring.ts:
//  - Stage 1: approximate hub field (Thames-aware estimates, cached TfL values when present) -> expanding time bands
//    -> intersection of per-person isochrones -> fair zone; no-overlap => closest fair compromise (NO_OVERLAP warning).
//  - Stage 1b: candidate hubs in/near the zone, pre-ranked, top 14.
//  - Stage 2: live TfL Journey Planner calls from the browser for transit participants (London departure time,
//    concurrency cap, per-solve call budget and 18 s wall-clock budget); failures/timeouts/budget => estimate.
//    Cycling/driving always use the Thames-aware estimate (source "estimated").
//  - Same fairness score S(c) = max + lambda*(max-min) + alpha*mean, 800 m clustering, whole-minute rounding.
// P0 scope: includeVenues is always false (ranked areas/stations only).
import type { Feature, Polygon, Position } from "geojson";
import type {
  AreaGeometry,
  FairZoneFeature,
  IsochroneEntry,
  LatLon,
  MeetingCandidate,
  Mode,
  Objective,
  Participant,
  PersonTime,
  SolveResult,
  SolveWarning,
  TimeSource,
} from "../types/meetup";
import { haversineKm, intersectConvex, pointInRing, projector, type XY } from "../lib/geo";
import { buildDirections } from "../lib/directions";
import { LONDON_HUBS, type Hub } from "./hubs";
import { circleRing, convexHullLL, estimateMinutes, estimatedIsochrone } from "./estimate";
import { peekTfl, tflJourneyMinutes } from "./tfl";

export interface StaticSolveOptions {
  objective?: Objective;
  departureTime?: string | null;
  maxResults?: number;
  signal?: AbortSignal;
}

interface TravelTime {
  minutes: number | null;
  source: TimeSource;
}

export const TIME_BANDS = [20, 30, 40, 50, 60, 75, 90, 120];
const MIN_SEPARATION_KM = 0.8;
const TFL_CONCURRENCY = 6;
const TFL_MAX_CALLS_PER_SOLVE = 28;
const TFL_SOLVE_BUDGET_MS = 18000;

const PRESETS: Record<Objective, { lambda: number; alpha: number }> = {
  fair: { lambda: 0.75, alpha: 0.2 },
  fastest: { lambda: 0.15, alpha: 0.5 },
};

function stats(times: number[]) {
  const min = Math.min(...times);
  const max = Math.max(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const r = (n: number) => Math.round(n * 10) / 10;
  return { minMinutes: r(min), maxMinutes: r(max), spreadMinutes: r(max - min), avgMinutes: r(avg) };
}

function score(times: number[], objective: Objective): number {
  const { lambda, alpha } = PRESETS[objective];
  const s = stats(times);
  return Math.round((s.maxMinutes + lambda * s.spreadMinutes + alpha * s.avgMinutes) * 100) / 100;
}

function fairnessSummary(times: number[], relaxed = false): string {
  const s = stats(times);
  const lo = Math.round(s.minMinutes);
  const hi = Math.round(s.maxMinutes);
  const core = lo === hi ? `Everyone within ${hi} min` : `Everyone within ${lo}–${hi} min`;
  return relaxed ? `Closest fair zone: ${core.charAt(0).toLowerCase()}${core.slice(1)}` : core;
}

// ---------- geometry (planar, London-centred projection; all solver polygons are convex) ----------

const PROJ = projector({ lat: 51.5, lon: -0.12 });
const toXYRing = (ring: Position[]): XY[] => {
  const r = ring.map(([lon, lat]) => PROJ.toXY({ lat: lat!, lon: lon! }));
  if (r.length > 1 && r[0]!.x === r[r.length - 1]!.x && r[0]!.y === r[r.length - 1]!.y) r.pop();
  return r;
};
const outerRing = (f: Feature<AreaGeometry>): Position[] => (f.geometry.type === "Polygon" ? f.geometry.coordinates[0]! : f.geometry.coordinates[0]![0]!);

function xyToFeature(ring: XY[]): Feature<Polygon> {
  const coords: Position[] = ring.map((p) => {
    const ll = PROJ.toLL(p);
    return [Math.round(ll.lon * 1e5) / 1e5, Math.round(ll.lat * 1e5) / 1e5];
  });
  if (coords.length) coords.push(coords[0]!);
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [coords] }, properties: {} };
}

function intersectAll(fs: Array<Feature<AreaGeometry>>): Feature<AreaGeometry> | null {
  if (!fs.length) return null;
  const r = intersectConvex(fs.map((f) => toXYRing(outerRing(f))));
  return r.length >= 3 ? xyToFeature(r) : null;
}

function inside(p: LatLon, f: Feature<AreaGeometry>): boolean {
  return pointInRing(PROJ.toXY(p), toXYRing(outerRing(f)));
}

function bufferedHull(points: LatLon[], bufferKm: number): Feature<Polygon> {
  const verts: Array<[number, number]> = [];
  for (const p of points) verts.push(...(circleRing(p, bufferKm, 12).slice(0, -1) as Array<[number, number]>));
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [convexHullLL(verts)] }, properties: {} };
}

// ---------- per-solve TfL engine ----------

class Engine {
  cacheHits = 0;
  tflCalls = 0;
  degraded = new Set<string>();
  used: Record<"transit" | "street", Set<TimeSource>> = { transit: new Set(), street: new Set() };
  private budgetLeft = TFL_MAX_CALLS_PER_SOLVE;
  private deadline: number;
  private active = 0;
  private queue: Array<() => void> = [];
  private ctrl = new AbortController();

  private depart: Date;
  constructor(depart: Date, external?: AbortSignal) {
    this.depart = depart;
    this.deadline = Date.now() + TFL_SOLVE_BUDGET_MS;
    external?.addEventListener("abort", () => this.ctrl.abort(), { once: true });
  }

  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= TFL_CONCURRENCY) await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  approxFrom(from: LatLon, mode: Mode, targets: LatLon[]): TravelTime[] {
    return targets.map((t) => {
      if (mode === "transit") {
        const c = peekTfl(from, t, this.depart);
        if (c !== undefined && c !== null) {
          this.cacheHits++;
          return { minutes: c, source: "tfl" };
        }
      }
      return { minutes: estimateMinutes(from, t, mode), source: "estimated" };
    });
  }

  private est(pid: string, from: LatLon, targets: LatLon[], mode: Mode): TravelTime[] {
    this.degraded.add(pid);
    return targets.map((t) => ({ minutes: estimateMinutes(from, t, mode), source: "estimated" as const }));
  }

  async timesFrom(pid: string, from: LatLon, mode: Mode, targets: LatLon[]): Promise<TravelTime[]> {
    let out: TravelTime[];
    if (mode !== "transit") {
      out = this.est(pid, from, targets, mode);
    } else {
      out = await this.transitTimes(pid, from, targets);
    }
    const bucket = mode === "transit" ? "transit" : "street";
    out.forEach((o) => this.used[bucket].add(o.source));
    return out;
  }

  private async transitTimes(pid: string, from: LatLon, targets: LatLon[]): Promise<TravelTime[]> {
    const out: Array<TravelTime | undefined> = new Array(targets.length);
    const todo: number[] = [];
    targets.forEach((t, i) => {
      const c = peekTfl(from, t, this.depart);
      if (c !== undefined) {
        this.cacheHits++;
        if (c === null) {
          out[i] = { minutes: estimateMinutes(from, t, "transit"), source: "estimated" };
          this.degraded.add(pid);
        } else out[i] = { minutes: c, source: "tfl" };
      } else todo.push(i);
    });
    const remainingMs = this.deadline - Date.now();
    if (remainingMs > 250 && this.budgetLeft > 0 && todo.length > 0 && !this.ctrl.signal.aborted) {
      const live = todo.splice(0, Math.max(0, this.budgetLeft));
      this.budgetLeft -= live.length;
      const batch = Promise.all(
        live.map((i) =>
          this.slot(async () => {
            if (Date.now() >= this.deadline || this.ctrl.signal.aborted) return;
            try {
              this.tflCalls++;
              const m = await tflJourneyMinutes(from, targets[i]!, this.depart, this.ctrl.signal);
              if (m === null) {
                out[i] = { minutes: estimateMinutes(from, targets[i]!, "transit"), source: "estimated" };
                this.degraded.add(pid);
              } else out[i] = { minutes: m, source: "tfl" };
            } catch {
              /* estimate below */
            }
          }),
        ),
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        batch.finally(() => {
          if (timer) clearTimeout(timer);
        }),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            this.ctrl.abort(); // stop outstanding TfL requests once the budget is spent
            resolve();
          }, remainingMs);
        }),
      ]);
    }
    const rest = targets.map((_, i) => i).filter((i) => out[i] === undefined);
    if (rest.length) {
      this.degraded.add(pid);
      rest.forEach((i) => (out[i] = { minutes: estimateMinutes(from, targets[i]!, "transit"), source: "estimated" }));
    }
    return out as TravelTime[];
  }
}

function personTimes(ps: Participant[], ts: TravelTime[]): PersonTime[] {
  return ps.map((p, i) => {
    const t = ts[i]!;
    return {
      participantId: p.id,
      mode: p.mode,
      minutes: t.minutes === null ? null : Math.round(t.minutes),
      reachable: t.minutes !== null,
      source: t.source,
      ...(t.source === "estimated" ? { note: "Estimated travel time" } : {}),
    };
  });
}

interface Scored {
  h: Hub;
  ci: number;
  times: TravelTime[];
  values: number[];
  score: number;
}

export async function staticSolve(participants: Participant[], opts: StaticSolveOptions = {}): Promise<SolveResult> {
  const started = Date.now();
  const objective: Objective = opts.objective ?? "fair";
  const maxResults = opts.maxResults ?? 5;
  const warnings: SolveWarning[] = [];
  const ps = participants;
  const depart = opts.departureTime ? new Date(opts.departureTime) : new Date();
  const engine = new Engine(Number.isNaN(depart.getTime()) ? new Date() : depart, opts.signal);
  const departUsed = Number.isNaN(depart.getTime()) ? new Date() : depart;
  const hubs = LONDON_HUBS;
  const hubPts = hubs.map((h) => ({ lat: h.lat, lon: h.lon }));

  const field: TravelTime[][] = ps.map((p) => engine.approxFrom(p.location, p.mode, hubPts));
  const hubTime = (pi: number, hi: number) => field[pi]![hi]!.minutes ?? Infinity;

  const isoCache = new Map<string, { feature: Feature<AreaGeometry>; source: TimeSource }>();
  const isoFor = (pi: number, band: number) => {
    const k = `${pi}:${band}`;
    let v = isoCache.get(k);
    if (!v) {
      const p = ps[pi]!;
      if (p.mode === "transit") {
        const reach = hubs.filter((_, hi) => hubTime(pi, hi) <= band + 3);
        if (reach.length >= 3) {
          const anyEstimated = field[pi]!.some((t) => t.source === "estimated");
          v = { feature: bufferedHull(reach, 0.6), source: anyEstimated ? "estimated" : "tfl" };
        } else {
          v = { feature: estimatedIsochrone(p.location, band, "transit"), source: "estimated" };
        }
      } else {
        v = { feature: estimatedIsochrone(p.location, band, p.mode), source: "estimated" };
      }
      isoCache.set(k, v);
    }
    return v;
  };

  let band = TIME_BANDS[0]!;
  let zone: Feature<AreaGeometry> | null = null;
  let relaxed = false;
  const bandsTried: number[] = [];
  for (const b of TIME_BANDS) {
    bandsTried.push(b);
    const inter = intersectAll(ps.map((_, pi) => isoFor(pi, b).feature));
    if (inter && hubs.some((h) => inside(h, inter))) {
      band = b;
      zone = inter;
      if (b > 60) relaxed = true;
      break;
    }
  }

  if (!zone) {
    relaxed = true;
    let best = 0;
    let bestScore = Infinity;
    hubs.forEach((_, hi) => {
      const ts = ps.map((_, pi) => hubTime(pi, hi));
      if (ts.some((t) => !Number.isFinite(t))) return;
      const s = score(ts, objective);
      if (s < bestScore) {
        bestScore = s;
        best = hi;
      }
    });
    const ts = ps.map((_, pi) => hubTime(pi, best));
    band = Math.max(TIME_BANDS[0]!, Math.ceil(Math.max(...ts.filter(Number.isFinite)) / 5) * 5);
    zone = bufferedHull([hubs[best]!], 0.9);
    warnings.push({
      code: "NO_OVERLAP",
      message: `No common area reachable by everyone within ${bandsTried[bandsTried.length - 1]} min; showing the closest fair compromise (${hubs[best]!.name}, ~${band} min).`,
    });
  }

  let pool = hubs.map((h, hi) => ({ h, hi })).filter(({ h }) => inside(h, zone!));
  if (pool.length < 5) {
    const hubScore = (h: Hub) => score(ps.map((_, pi) => { const t = hubTime(pi, hubs.indexOf(h)); return Number.isFinite(t) ? t : 999; }), objective);
    const centre: Hub = pool.length ? pool[0]!.h : hubs.reduce((a, h) => (hubScore(h) < hubScore(a) ? h : a), hubs[0]!);
    const extra = hubs
      .map((h, hi) => ({ h, hi, d: haversineKm(h, centre) }))
      .filter((x) => !pool.some((p) => p.hi === x.hi))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6 - pool.length);
    pool = pool.concat(extra.map(({ h, hi }) => ({ h, hi })));
  }
  const preRanked = pool
    .map(({ h, hi }) => ({ h, hi, s: score(ps.map((_, pi) => (Number.isFinite(hubTime(pi, hi)) ? hubTime(pi, hi) : 999)), objective) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 14);

  const candPts = preRanked.map(({ h }) => ({ lat: h.lat, lon: h.lon }));
  const exact: TravelTime[][] = await Promise.all(ps.map((p) => engine.timesFrom(p.id, p.location, p.mode, candPts)));

  const scoredHubs: Scored[] = preRanked.map(({ h }, ci) => {
    const times = ps.map((_, pi) => exact[pi]![ci]!);
    const values = times.map((t) => t.minutes ?? Infinity);
    const finite = values.every(Number.isFinite);
    const s = finite ? score(values, objective) : Infinity;
    return { h, ci, times, values, score: s };
  });
  scoredHubs.sort((a, b) => a.score - b.score);

  const picked: Scored[] = [];
  for (const s of scoredHubs) {
    if (!Number.isFinite(s.score) && picked.length) continue;
    if (picked.every((q) => haversineKm(q.h, s.h) >= MIN_SEPARATION_KM)) picked.push(s);
    if (picked.length >= maxResults) break;
  }
  for (const s of scoredHubs) {
    if (picked.length >= Math.min(3, maxResults)) break;
    if (!picked.includes(s)) picked.push(s);
  }

  const candidates: MeetingCandidate[] = picked.map((s, i) => {
    const vals = s.values.filter(Number.isFinite);
    const st = stats(vals.length ? vals : [0]);
    const dest = { lat: s.h.lat, lon: s.h.lon };
    return {
      id: `area_${i + 1}`,
      kind: s.h.kind,
      name: s.h.name,
      lat: s.h.lat,
      lon: s.h.lon,
      score: Number.isFinite(s.score) ? s.score : 9999,
      times: personTimes(ps, s.times),
      summary: st,
      fairnessSummary: fairnessSummary(vals.length ? vals : [0], relaxed),
      directions: buildDirections(ps, dest, s.h.name),
    };
  });
  if (candidates.length < 3) warnings.push({ code: "FEW_CANDIDATES", message: "Fewer than 3 distinct visitable meeting areas were found." });

  const isochrones: IsochroneEntry[] = ps.map((p, pi) => {
    const iso = isoFor(pi, band);
    return { participantId: p.id, minutes: band, geojson: iso.feature, source: iso.source };
  });

  const top = candidates[0];
  if (ps.length >= 3 && top) {
    const t = top.times.map((x) => x.minutes ?? 0);
    t.forEach((v, i) => {
      const others = t.filter((_, j) => j !== i).sort((a, b) => a - b);
      const med = others[Math.floor(others.length / 2)] ?? 0;
      if (med > 0 && v > 2 * med) warnings.push({ code: "OUTLIER", message: `${ps[i]!.name ?? `Participant ${i + 1}`} is much further away; results favour reducing their trip.` });
    });
  }

  if (relaxed && !warnings.some((w) => w.code === "NO_OVERLAP")) {
    warnings.push({ code: "NO_OVERLAP", message: `Everyone can only meet within ~${band} min; showing the closest fair compromise.` });
  }

  const degraded = engine.degraded.size > 0;
  if (degraded) {
    const names = ps.filter((p) => engine.degraded.has(p.id)).map((p) => p.name ?? p.id);
    warnings.push({ code: "PROVIDER_DEGRADED", message: `Some travel times are estimates (routing provider unavailable or budget reached) for: ${names.join(", ")}.` });
  }
  const label = (set: Set<TimeSource>, used: boolean) => (!used ? "n/a" : set.size ? [...set].join("+") : "estimated");
  const fairZone: FairZoneFeature = {
    type: "Feature",
    geometry: zone.geometry,
    properties: {
      bandMinutes: band,
      relaxed,
      label: top
        ? `${relaxed ? "Closest fair zone" : "Fair zone"} · ${Math.round(top.summary.minMinutes)}–${Math.round(top.summary.maxMinutes)} min each`
        : relaxed ? `Closest fair zone (~${band} min each)` : `Fair zone · ~${band} min each`,
      bandsTried,
    },
  };

  return {
    objective,
    fairZone,
    isochrones,
    candidates,
    warnings,
    meta: {
      computedMs: Date.now() - started,
      cacheHits: engine.cacheHits,
      providers: {
        transit: label(engine.used.transit, ps.some((p) => p.mode === "transit")),
        street: label(engine.used.street, ps.some((p) => p.mode !== "transit")),
      },
      degraded,
      bandMinutes: band,
      fairnessSummary: top?.fairnessSummary,
      departureTime: departUsed.toISOString(),
    },
  };
}
