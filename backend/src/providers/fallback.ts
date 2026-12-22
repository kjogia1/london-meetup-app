/**
 * Graceful local fallback travel-time model, used when Valhalla is unreachable, TfL fails,
 * or PROVIDER_MODE=offline. Always reported as source: "estimated" with degraded: true.
 *
 * Model: haversine distance x London circuity factor (+ Thames crossing penalty for street modes),
 * divided by a mode speed, plus fixed access/egress overheads (walk to station, parking).
 */
import type { Feature, Polygon } from "geojson";
import type { LatLon, Mode } from "../types.js";
import { circleRing, destination, haversineKm, round5 } from "../geo.js";

export const MODE_SPEED_KMH: Record<Mode, number> = { walking: 4.8, cycling: 15, driving: 24, transit: 22 };
export const CIRCUITY: Record<Mode, number> = { walking: 1.25, cycling: 1.3, driving: 1.4, transit: 1.3 };
const OVERHEAD_MIN: Record<Mode, number> = { walking: 0, cycling: 2, driving: 6, transit: 9 };

// Coarse Thames centreline through Greater London (lon, lat).
const THAMES: Array<[number, number]> = [
  [-0.51, 51.445], [-0.40, 51.425], [-0.335, 51.425], [-0.305, 51.445], [-0.28, 51.465], [-0.235, 51.47],
  [-0.20, 51.47], [-0.185, 51.482], [-0.165, 51.482], [-0.14, 51.486], [-0.125, 51.49], [-0.11, 51.505],
  [-0.098, 51.5075], [-0.075, 51.504], [-0.05, 51.5045], [-0.03, 51.491], [-0.01, 51.488], [0.0, 51.506],
  [0.03, 51.502], [0.06, 51.50], [0.10, 51.49], [0.20, 51.49], [0.335, 51.47],
];

export function thamesLatAt(lon: number): number {
  if (lon <= THAMES[0]![0]) return THAMES[0]![1];
  for (let i = 1; i < THAMES.length; i++) {
    const [x0, y0] = THAMES[i - 1]!;
    const [x1, y1] = THAMES[i]!;
    if (lon <= x1) return y0 + ((lon - x0) / (x1 - x0)) * (y1 - y0);
  }
  return THAMES[THAMES.length - 1]![1];
}

export function crossesThames(a: LatLon, b: LatLon): boolean {
  // East of the Thames Barrier the river widens; still treat as crossing for estimates.
  const sideA = a.lat >= thamesLatAt(a.lon);
  const sideB = b.lat >= thamesLatAt(b.lon);
  return sideA !== sideB;
}

export function estimateMinutes(a: LatLon, b: LatLon, mode: Mode): number {
  const d = haversineKm(a, b);
  if (d < 0.03) return 0;
  let routeKm = d * CIRCUITY[mode];
  let minutes = (routeKm / MODE_SPEED_KMH[mode]) * 60 + OVERHEAD_MIN[mode];
  if (mode === "transit" && d < 1.2) {
    // Short transit trips are usually walked.
    minutes = (d * CIRCUITY.walking) / MODE_SPEED_KMH.walking * 60;
  }
  if (crossesThames(a, b)) {
    if (mode === "driving") minutes += 5;
    else if (mode === "cycling" || mode === "walking") minutes += 2;
    else minutes += 1;
  }
  if (mode === "driving" && d > 8) minutes *= 0.85; // faster arterial/orbital roads on longer trips
  return Math.round(minutes * 10) / 10;
}

/** Radius (straight-line km) reachable in `minutes` for the estimated model (inverse of estimateMinutes, ignoring river). */
export function estimatedRadiusKm(minutes: number, mode: Mode): number {
  const travel = Math.max(0, minutes - OVERHEAD_MIN[mode]);
  return (travel / 60) * MODE_SPEED_KMH[mode] / CIRCUITY[mode];
}

/** Synthetic isochrone polygon for the estimated model. */
export function estimatedIsochrone(origin: LatLon, minutes: number, mode: Mode): Feature<Polygon> {
  const r = Math.max(0.15, estimatedRadiusKm(minutes, mode));
  let ring;
  if (mode === "transit") {
    // Transit reach is elongated along radial lines; approximate with a slightly lobed circle.
    ring = [];
    for (let i = 0; i < 48; i++) {
      const bearing = (360 * i) / 48;
      const wobble = 1 + 0.08 * Math.cos((bearing * Math.PI) / 45);
      const p = destination(origin, r * wobble, bearing);
      ring.push([round5(p.lon), round5(p.lat)]);
    }
    ring.push(ring[0]!);
  } else {
    ring = circleRing(origin, r);
  }
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [ring] },
    properties: { minutes, mode, source: "estimated" },
  };
}
