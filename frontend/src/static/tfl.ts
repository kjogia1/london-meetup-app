// Browser-direct TfL Journey Planner client for static mode (api.tfl.gov.uk sends Access-Control-Allow-Origin: *).
// Mirrors backend/src/providers/tfl.ts request shape and London-time departure handling, with an in-memory cache.
import type { LatLon } from "../types/meetup";

const TFL_BASE = "https://api.tfl.gov.uk";
const LONDON_TZ = "Europe/London";

export function londonParts(d: Date) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON_TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: p.year!, m: p.month!, d: p.day!, hh: Number(p.hour), mm: Number(p.minute) };
}

function departureBucket(d: Date): string {
  const p = londonParts(d);
  const mm = Math.floor(p.mm / 15) * 15;
  return `${p.y}${p.m}${p.d}T${String(p.hh).padStart(2, "0")}${String(mm).padStart(2, "0")}`;
}

const snap = (n: number) => n.toFixed(3);
const key = (from: LatLon, to: LatLon, depart: Date) =>
  `${snap(from.lat)},${snap(from.lon)}>${snap(to.lat)},${snap(to.lon)}@${departureBucket(depart)}`;

const cache = new Map<string, number | null>();

/** undefined = not cached. */
export function peekTfl(from: LatLon, to: LatLon, depart: Date): number | null | undefined {
  return cache.get(key(from, to, depart));
}

export class TflFailure extends Error {}

/** Fastest public-transport journey duration in minutes (null = no journey found, e.g. night gap). */
export async function tflJourneyMinutes(from: LatLon, to: LatLon, depart: Date, signal: AbortSignal, timeoutMs = 6000): Promise<number | null> {
  const k = key(from, to, depart);
  if (cache.has(k)) return cache.get(k)!;
  const p = londonParts(depart);
  const params = new URLSearchParams({
    date: `${p.y}${p.m}${p.d}`,
    time: `${String(p.hh).padStart(2, "0")}${String(p.mm).padStart(2, "0")}`,
    timeIs: "Departing",
    journeyPreference: "leasttime",
    mode: "tube,overground,elizabeth-line,dlr,bus,tram,national-rail,walking",
  });
  const url = `${TFL_BASE}/Journey/JourneyResults/${from.lat.toFixed(5)},${from.lon.toFixed(5)}/to/${to.lat.toFixed(5)},${to.lon.toFixed(5)}?${params}`;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (res.status === 404) {
      cache.set(k, null);
      return null;
    }
    if (!res.ok) throw new TflFailure(`TfL HTTP ${res.status}`);
    const data = (await res.json()) as { journeys?: Array<{ duration?: number }> };
    const durations = (data.journeys ?? []).map((j) => j.duration).filter((x): x is number => typeof x === "number");
    const minutes = durations.length ? Math.min(...durations) : null;
    cache.set(k, minutes);
    return minutes;
  } catch (e) {
    if (e instanceof TflFailure) throw e;
    throw new TflFailure(`TfL request failed: ${(e as Error)?.message ?? e}`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
