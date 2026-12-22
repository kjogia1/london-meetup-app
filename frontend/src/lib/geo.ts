import type { Feature, FeatureCollection, Polygon, Position, MultiPolygon, Geometry } from "geojson";
import type { AreaGeometry, IsochroneEntry, LatLon } from "../types/meetup";

const R = 6371; // km
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Destination point given distance (km) and bearing (degrees). */
export function destination(from: LatLon, distKm: number, bearingDeg: number): LatLon {
  const d = distKm / R;
  const br = rad(bearingDeg);
  const lat1 = rad(from.lat);
  const lon1 = rad(from.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 =
    lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lon: deg(lon2) };
}

// ---------- Local planar projection (km) ----------
export interface XY {
  x: number;
  y: number;
}

export function projector(origin: LatLon) {
  const kx = 111.32 * Math.cos(rad(origin.lat));
  const ky = 110.574;
  return {
    toXY: (p: LatLon): XY => ({ x: (p.lon - origin.lon) * kx, y: (p.lat - origin.lat) * ky }),
    toLL: (p: XY): LatLon => ({ lon: origin.lon + p.x / kx, lat: origin.lat + p.y / ky }),
  };
}

function ringArea(r: XY[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j].x * r[i].y - r[i].x * r[j].y;
  return a / 2;
}

export function pointInRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Sutherland–Hodgman clip of a (convex-clipper) subject polygon. Works when the clip polygon is convex. */
function clipConvex(subject: XY[], clip: XY[]): XY[] {
  if (subject.length < 3 || clip.length < 3) return [];
  const ccw = ringArea(clip) > 0;
  const inside = (p: XY, a: XY, b: XY) => {
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    return ccw ? cross >= -1e-12 : cross <= 1e-12;
  };
  const intersect = (p: XY, q: XY, a: XY, b: XY): XY => {
    const r = { x: q.x - p.x, y: q.y - p.y };
    const s = { x: b.x - a.x, y: b.y - a.y };
    const denom = r.x * s.y - r.y * s.x;
    if (Math.abs(denom) < 1e-15) return q;
    const t = ((a.x - p.x) * s.y - (a.y - p.y) * s.x) / denom;
    return { x: p.x + t * r.x, y: p.y + t * r.y };
  };
  let output = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const input = output;
    output = [];
    if (!input.length) break;
    let prev = input[input.length - 1];
    for (const cur of input) {
      const curIn = inside(cur, a, b);
      const prevIn = inside(prev, a, b);
      if (curIn) {
        if (!prevIn) output.push(intersect(prev, cur, a, b));
        output.push(cur);
      } else if (prevIn) {
        output.push(intersect(prev, cur, a, b));
      }
      prev = cur;
    }
  }
  return output;
}

export function intersectConvex(polys: XY[][]): XY[] {
  if (!polys.length) return [];
  let acc = polys[0];
  for (let i = 1; i < polys.length; i++) {
    acc = clipConvex(acc, polys[i]);
    if (acc.length < 3) return [];
  }
  return Math.abs(ringArea(acc)) < 1e-6 ? [] : acc;
}

export function centroidXY(ring: XY[]): XY {
  const a = ringArea(ring);
  if (Math.abs(a) < 1e-12) {
    const n = ring.length || 1;
    return ring.reduce((s, p) => ({ x: s.x + p.x / n, y: s.y + p.y / n }), { x: 0, y: 0 });
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j].x * ring[i].y - ring[i].x * ring[j].y;
    cx += (ring[j].x + ring[i].x) * f;
    cy += (ring[j].y + ring[i].y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/** Convex hull (Andrew's monotone chain). */
export function convexHull(points: XY[]): XY[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: XY[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: XY[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function ringToPolygon(ring: XY[], toLL: (p: XY) => LatLon): Feature<Polygon> {
  const coords: Position[] = ring.map((p) => {
    const ll = toLL(p);
    return [round6(ll.lon), round6(ll.lat)];
  });
  if (coords.length) coords.push(coords[0]);
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [coords] } };
}

/** Extract outer rings from any isochrone shape the backend might send. */
export function outerRings(g: IsochroneEntry["geojson"] | Geometry | null | undefined): Position[][] {
  if (!g) return [];
  if ((g as Feature).type === "Feature") return outerRings((g as Feature).geometry as Geometry);
  if ((g as FeatureCollection).type === "FeatureCollection")
    return (g as FeatureCollection).features.flatMap((f) => outerRings(f.geometry as Geometry));
  const geom = g as AreaGeometry | Geometry;
  if (geom.type === "Polygon") return geom.coordinates.length ? [geom.coordinates[0]] : [];
  if (geom.type === "MultiPolygon") return (geom as MultiPolygon).coordinates.map((p) => p[0]).filter(Boolean);
  return [];
}

export function boundsOf(points: LatLon[]): [[number, number], [number, number]] | null {
  if (!points.length) return null;
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity;
  for (const p of points) {
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}
