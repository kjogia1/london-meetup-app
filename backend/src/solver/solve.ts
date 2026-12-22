import intersect from "@turf/intersect";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { featureCollection, polygon, point } from "@turf/helpers";
import type { Feature, Polygon, MultiPolygon, Position } from "geojson";
import type {
  AreaGeometry, FairZoneFeature, IsochroneEntry, LatLon, MeetingCandidate, Mode, Objective,
  Participant, PersonTime, SolveResult, SolveWarning, TimeSource, VenueCategory,
} from "../types.js";
import { LONDON_HUBS, type Hub } from "../data/hubs.js";
import { circleRing, convexHull, haversineKm, round5 } from "../geo.js";
import { TravelTimeEngine, type TravelTime } from "./travelTimes.js";
import { fairnessSummary, score, stats } from "./scoring.js";
import type { VenueStore, VenueRow } from "../db/venues.js";

export interface SolveParticipant {
  id: string;
  name?: string;
  location: LatLon;
  mode: Mode;
}

export interface SolveInput {
  participants: SolveParticipant[];
  objective: Objective;
  departureTime?: Date | null;
  includeVenues: boolean;
  includeIsochrones: boolean;
  categories?: VenueCategory[];
  maxResults: number;
  maxMinutesPerPerson?: number;
}

export const TIME_BANDS = [20, 30, 40, 50, 60, 75, 90, 120];
const MIN_SEPARATION_KM = 0.8;

// ---------- polygon helpers ----------

export function asFeature(g: Feature<AreaGeometry> | AreaGeometry): Feature<AreaGeometry> {
  return (g as Feature<AreaGeometry>).type === "Feature" ? (g as Feature<AreaGeometry>) : { type: "Feature", geometry: g as AreaGeometry, properties: {} };
}

function polygonsOf(f: Feature<AreaGeometry>): Polygon[] {
  if (f.geometry.type === "Polygon") return [f.geometry];
  return f.geometry.coordinates.map((c) => ({ type: "Polygon", coordinates: c }));
}

/** Intersection of two (multi)polygons; null if empty. */
export function intersectPair(a: Feature<AreaGeometry>, b: Feature<AreaGeometry>): Feature<AreaGeometry> | null {
  const pieces: Polygon[] = [];
  for (const pa of polygonsOf(a)) {
    for (const pb of polygonsOf(b)) {
      try {
        const r = intersect(featureCollection([polygon(pa.coordinates), polygon(pb.coordinates)]));
        if (r) pieces.push(...polygonsOf(r as Feature<AreaGeometry>));
      } catch {
        /* degenerate geometry: treat as no overlap */
      }
    }
  }
  if (!pieces.length) return null;
  if (pieces.length === 1) return { type: "Feature", geometry: pieces[0]!, properties: {} };
  return { type: "Feature", geometry: { type: "MultiPolygon", coordinates: pieces.map((p) => p.coordinates) }, properties: {} };
}

export function intersectAll(fs: Array<Feature<AreaGeometry>>): Feature<AreaGeometry> | null {
  if (!fs.length) return null;
  let acc: Feature<AreaGeometry> | null = fs[0]!;
  for (let i = 1; i < fs.length && acc; i++) acc = intersectPair(acc, fs[i]!);
  return acc;
}

function inside(p: LatLon, f: Feature<AreaGeometry>): boolean {
  try {
    return booleanPointInPolygon(point([p.lon, p.lat]), f as Feature<Polygon | MultiPolygon>);
  } catch {
    return false;
  }
}

/** Buffered hull around points (each point gets a small circle; hull of all circle vertices). */
function bufferedHull(points: LatLon[], bufferKm: number): Feature<Polygon> {
  const verts: Position[] = [];
  for (const p of points) verts.push(...circleRing(p, bufferKm, 12).slice(0, -1));
  const hull = convexHull(verts);
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [hull] }, properties: {} };
}

// ---------- directions ----------

const G_MODE: Record<Mode, string> = { transit: "transit", cycling: "bicycling", driving: "driving", walking: "walking" };
const A_FLAG: Record<Mode, string> = { transit: "r", cycling: "w", driving: "d", walking: "w" };

export function directionsFor(participants: SolveParticipant[], dest: LatLon) {
  return participants.map((p) => {
    const o = `${p.location.lat.toFixed(5)},${p.location.lon.toFixed(5)}`;
    const d = `${dest.lat.toFixed(5)},${dest.lon.toFixed(5)}`;
    return {
      participantId: p.id,
      google: `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&travelmode=${G_MODE[p.mode]}`,
      apple: `https://maps.apple.com/?saddr=${o}&daddr=${d}&dirflg=${A_FLAG[p.mode]}`,
      citymapper: `https://citymapper.com/directions?startcoord=${o}&endcoord=${d}`,
    };
  });
}

function personTimes(participants: SolveParticipant[], ts: TravelTime[]): PersonTime[] {
  return participants.map((p, i) => {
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

interface Scored<T> {
  item: T;
  times: TravelTime[];
  values: number[];
  score: number;
}

// ---------- solver ----------

export async function solve(input: SolveInput, engine: TravelTimeEngine, venues: VenueStore): Promise<SolveResult> {
  const started = Date.now();
  const warnings: SolveWarning[] = [];
  const ps = input.participants;
  const depart = input.departureTime ?? new Date();
  const hubs = LONDON_HUBS;
  const hubPts = hubs.map((h) => ({ lat: h.lat, lon: h.lon }));

  // Stage 1 hub field: approximate (cached provider values where available, else local model) to keep provider calls low.
  const field: TravelTime[][] = [];
  for (const p of ps) field.push(engine.approxFrom(p.id, p.location, p.mode, hubPts, depart));
  const hubTime = (pi: number, hi: number) => field[pi]![hi]!.minutes ?? Infinity;

  // ---- Stage 1: expanding time bands ----
  const isoCache = new Map<string, { feature: Feature<AreaGeometry>; source: TimeSource }>();
  const isoFor = async (pi: number, band: number) => {
    const k = `${pi}:${band}`;
    let v = isoCache.get(k);
    if (!v) {
      const p = ps[pi]!;
      if (p.mode === "transit") {
        // Transit isochrone: reachable hubs + buffered hull (TfL has no isochrone endpoint).
        const reach = hubs.filter((_, hi) => hubTime(pi, hi) <= band + 3);
        if (reach.length >= 3) {
          const anyEstimated = field[pi]!.some((t) => t.source === "estimated");
          v = { feature: bufferedHull(reach, 0.6), source: anyEstimated ? "estimated" : "tfl" };
        } else {
          const r = await engine.isochrone(p.id, p.location, "transit", band);
          v = { feature: r.feature as Feature<AreaGeometry>, source: r.source };
        }
      } else {
        const r = await engine.isochrone(p.id, p.location, p.mode, band);
        v = { feature: r.feature as Feature<AreaGeometry>, source: r.source };
      }
      isoCache.set(k, v);
    }
    return v;
  };

  const cap = input.maxMinutesPerPerson;
  let band = TIME_BANDS[0]!;
  let zone: Feature<AreaGeometry> | null = null;
  let relaxed = false;
  const bandsTried: number[] = [];
  for (const b of TIME_BANDS) {
    if (cap !== undefined && b > cap && zone === null && bandsTried.length) break;
    bandsTried.push(b);
    const polys: Array<Feature<AreaGeometry>> = [];
    for (let pi = 0; pi < ps.length; pi++) polys.push((await isoFor(pi, b)).feature);
    const inter = intersectAll(polys);
    if (inter && hubs.some((h) => inside(h, inter))) {
      band = b;
      zone = inter;
      if (b > 60) relaxed = true;
      break;
    }
    if (inter && !zone) {
      // Overlap exists but contains no curated hub; keep looking a little, but remember it.
    }
  }

  if (!zone) {
    // No overlap with a hub (QA no-overlap case): compromise = hub minimising the fairness score.
    relaxed = true;
    let best = 0;
    let bestScore = Infinity;
    hubs.forEach((_, hi) => {
      const ts = ps.map((_, pi) => hubTime(pi, hi));
      if (ts.some((t) => !Number.isFinite(t))) return;
      const s = score(ts, input.objective);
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

  // ---- Stage 1b: candidate hubs in/near the fair zone ----
  let pool = hubs.map((h, hi) => ({ h, hi })).filter(({ h }) => inside(h, zone!));
  if (pool.length < 5) {
    // widen: hubs nearest to any hub inside the zone
    const hubScore = (h: Hub) => score(ps.map((_, pi) => { const t = hubTime(pi, hubs.indexOf(h)); return Number.isFinite(t) ? t : 999; }), input.objective);
    const centre: Hub = pool.length ? pool[0]!.h : hubs.reduce((a, h) => (hubScore(h) < hubScore(a) ? h : a), hubs[0]!);
    const extra = hubs
      .map((h, hi) => ({ h, hi, d: haversineKm(h, centre) }))
      .filter((x) => !pool.some((p) => p.hi === x.hi))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6 - pool.length);
    pool = pool.concat(extra.map(({ h, hi }) => ({ h, hi })));
  }
  // Pre-rank by approximate field score, keep top 14 for exact evaluation.
  const preRanked = pool
    .map(({ h, hi }) => ({ h, hi, s: score(ps.map((_, pi) => (Number.isFinite(hubTime(pi, hi)) ? hubTime(pi, hi) : 999)), input.objective) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 14);

  // ---- Stage 2: exact matrix to candidate hubs ----
  const candPts = preRanked.map(({ h }) => ({ lat: h.lat, lon: h.lon }));
  const exact: TravelTime[][] = [];
  for (const p of ps) exact.push(await engine.timesFrom(p.id, p.location, p.mode, candPts, depart));

  const scoredHubs: Array<Scored<{ h: Hub; ci: number }>> = preRanked.map(({ h }, ci) => {
    const times = ps.map((_, pi) => exact[pi]![ci]!);
    const values = times.map((t) => t.minutes ?? Infinity);
    const finite = values.every(Number.isFinite);
    let s = finite ? score(values, input.objective) : Infinity;
    if (cap !== undefined && finite && Math.max(...values) > cap) s += 1000;
    return { item: { h, ci }, times, values, score: s };
  });
  scoredHubs.sort((a, b) => a.score - b.score);

  // Cluster into distinct areas (>= 800 m apart).
  const picked: typeof scoredHubs = [];
  for (const s of scoredHubs) {
    if (!Number.isFinite(s.score) && picked.length) continue;
    if (picked.every((q) => haversineKm(q.item.h, s.item.h) >= MIN_SEPARATION_KM)) picked.push(s);
    if (picked.length >= input.maxResults) break;
  }
  for (const s of scoredHubs) {
    if (picked.length >= Math.min(3, input.maxResults)) break;
    if (!picked.includes(s)) picked.push(s);
  }

  const candidates: MeetingCandidate[] = [];
  picked.forEach((s, i) => {
    const h = s.item.h;
    const vals = s.values.filter(Number.isFinite);
    const st = stats(vals.length ? vals : [0]);
    const dest = { lat: h.lat, lon: h.lon };
    candidates.push({
      id: `area_${i + 1}`,
      kind: h.kind,
      name: h.name,
      lat: h.lat,
      lon: h.lon,
      score: Number.isFinite(s.score) ? s.score : 9999,
      times: personTimes(ps, s.times),
      summary: st,
      fairnessSummary: fairnessSummary(vals.length ? vals : [0], relaxed),
      directions: directionsFor(ps, dest),
    });
  });
  if (candidates.length < 3) warnings.push({ code: "FEW_CANDIDATES", message: "Fewer than 3 distinct visitable meeting areas were found." });

  // Venues inside the winning areas (P1 layer, returned when includeVenues).
  if (input.includeVenues && picked.length) {
    const seen = new Set<string>();
    const venueCands: MeetingCandidate[] = [];
    picked.forEach((s, i) => {
      const near = venues.nearby(s.item.h, 1.0, input.categories, 40).filter((v) => !seen.has(v.id));
      // prefer venues whose category was requested; cap per area
      const perArea = near.slice(0, 6);
      for (const v of perArea) {
        seen.add(v.id);
        venueCands.push(venueCandidate(v, s, ps, input, `area_${i + 1}`, relaxed));
      }
    });
    venueCands.sort((a, b) => a.score - b.score);
    candidates.push(...venueCands.slice(0, Math.max(12, input.maxResults * 3)));
  }

  // Isochrones at the chosen band.
  const isochrones: IsochroneEntry[] = [];
  if (input.includeIsochrones) {
    for (let pi = 0; pi < ps.length; pi++) {
      const iso = await isoFor(pi, band);
      isochrones.push({ participantId: ps[pi]!.id, minutes: band, geojson: iso.feature, source: iso.source });
    }
  }

  const top = candidates.find((c) => c.kind !== "venue");
  if (top) {
    const vals = top.times.map((t) => t.minutes).filter((m): m is number => m !== null);
    if (cap !== undefined && vals.length && Math.max(...vals) > cap) {
      warnings.push({ code: "CAP_EXCEEDED", message: `No meeting point keeps everyone within ${cap} min; best compromise shown.` });
    }
    // Outlier detection.
  }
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

  const degraded = engine.stats.degradedParticipants.size > 0;
  if (degraded) {
    const names = ps.filter((p) => engine.stats.degradedParticipants.has(p.id)).map((p, i) => p.name ?? p.id ?? String(i));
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
    objective: input.objective,
    fairZone,
    isochrones,
    candidates,
    warnings,
    meta: {
      computedMs: Date.now() - started,
      cacheHits: engine.stats.cacheHits,
      providers: {
        transit: label(engine.stats.usedByMode.transit, ps.some((p) => p.mode === "transit")),
        street: label(engine.stats.usedByMode.street, ps.some((p) => p.mode !== "transit")),
      },
      degraded,
      bandMinutes: band,
      fairnessSummary: top?.fairnessSummary,
      departureTime: depart.toISOString(),
    },
  };
}

function venueCandidate(
  v: VenueRow,
  area: Scored<{ h: Hub; ci: number }>,
  ps: SolveParticipant[],
  input: SolveInput,
  areaId: string,
  relaxed: boolean,
): MeetingCandidate {
  // Venue time = hub time + walking leg from hub to venue (~4.8 km/h, 1.25 circuity), 0 if < 150 m.
  const d = haversineKm(area.item.h, v);
  const walk = d < 0.15 ? 0 : ((d * 1.25) / 4.8) * 60;
  const times: TravelTime[] = area.times.map((t) => ({ minutes: t.minutes === null ? null : t.minutes + walk, source: t.source }));
  const values = times.map((t) => t.minutes ?? Infinity);
  const finite = values.every(Number.isFinite);
  // Small relevance bonus for venues with richer data.
  const relevance = (v.opening_hours ? 0.3 : 0) + (v.source === "osm" ? 0.1 : 0);
  const s = finite ? Math.round((score(values, input.objective) - relevance) * 100) / 100 : 9999;
  const vals = values.filter(Number.isFinite);
  return {
    id: v.id,
    kind: "venue",
    name: v.name,
    lat: round5(v.lat),
    lon: round5(v.lon),
    category: v.category,
    areaId,
    address: v.address ?? (v.area ? `${v.area}, London` : undefined),
    score: s,
    times: personTimes(ps, times),
    summary: stats(vals.length ? vals : [0]),
    fairnessSummary: fairnessSummary(vals.length ? vals : [0], relaxed),
    directions: directionsFor(ps, v),
  };
}

