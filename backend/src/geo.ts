import type { Position } from "geojson";
import type { LatLon } from "./types.js";

const R = 6371.0088;
export const rad = (d: number) => (d * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;

export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function destination(from: LatLon, distKm: number, bearingDeg: number): LatLon {
  const d = distKm / R;
  const br = rad(bearingDeg);
  const lat1 = rad(from.lat);
  const lon1 = rad(from.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lon: deg(lon2) };
}

export const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Snap a coordinate to a grid of roughly `meters` for cache keys. */
export function snap(p: LatLon, meters = 100): string {
  const dLat = meters / 110574;
  const dLon = meters / (111320 * Math.cos(rad(p.lat)));
  return `${(Math.round(p.lat / dLat) * dLat).toFixed(5)},${(Math.round(p.lon / dLon) * dLon).toFixed(5)}`;
}

export function circleRing(center: LatLon, radiusKm: number, steps = 48): Position[] {
  const ring: Position[] = [];
  for (let i = 0; i < steps; i++) {
    const p = destination(center, radiusKm, (360 * i) / steps);
    ring.push([round5(p.lon), round5(p.lat)]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** Andrew monotone chain convex hull. Input/output as [lon, lat]. Returns a closed ring. */
export function convexHull(points: Position[]): Position[] {
  const pts = [...points].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
  if (pts.length <= 2) return pts;
  const cross = (o: Position, a: Position, b: Position) => (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!);
  const lower: Position[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Position[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  if (hull.length) hull.push(hull[0]!);
  return hull;
}

/** Greater London bounding box. */
export const LONDON_BBOX = { minLon: -0.5103, minLat: 51.2867, maxLon: 0.334, maxLat: 51.6919 };
export function inGreaterLondon(p: LatLon): boolean {
  return p.lon >= LONDON_BBOX.minLon && p.lon <= LONDON_BBOX.maxLon && p.lat >= LONDON_BBOX.minLat && p.lat <= LONDON_BBOX.maxLat;
}
