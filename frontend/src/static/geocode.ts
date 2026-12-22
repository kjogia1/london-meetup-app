// Browser-direct Photon geocoding for static mode, matching the backend /api/geocode request
// (London bias + Greater London bbox) and result shape.
import type { GeocodeResult, LatLon } from "../types/meetup";
import { LONDON_HUBS } from "./hubs";

const LONDON_BIAS = { lat: 51.5074, lon: -0.1278, bbox: "-0.5103,51.2867,0.3340,51.6919" };

export function photonLabel(props: Record<string, unknown>): string {
  const parts: string[] = [];
  const name = props.name as string | undefined;
  const street = props.street as string | undefined;
  const hn = props.housenumber as string | undefined;
  if (name) parts.push(name);
  if (street && street !== name) parts.push(hn ? `${hn} ${street}` : street);
  for (const k of ["district", "city", "postcode"]) {
    const v = props[k] as string | undefined;
    if (v && !parts.includes(v)) parts.push(v);
  }
  const country = props.country as string | undefined;
  if (!props.city && country) parts.push(country);
  return parts.join(", ");
}

function localHubSearch(q: string, limit: number): GeocodeResult[] {
  const nq = q.trim().toLowerCase().replace(/\s+/g, " ").replace(/[^a-z0-9& ]/g, "");
  if (!nq) return [];
  return LONDON_HUBS.filter((h) => h.name.toLowerCase().replace(/[^a-z0-9& ]/g, "").includes(nq) || h.id.replace(/-/g, " ").includes(nq))
    .slice(0, limit)
    .map((h) => ({ label: `${h.name}, London`, lat: h.lat, lon: h.lon, type: "station", source: "local-hubs" }));
}

export async function staticGeocode(q: string, limit: number, bias: LatLon | undefined, signal?: AbortSignal): Promise<GeocodeResult[]> {
  if (q.trim().length < 2) return [];
  const b = bias ?? LONDON_BIAS;
  const params = new URLSearchParams({ q: q.trim(), limit: String(limit), lang: "en", lat: String(b.lat), lon: String(b.lon), bbox: LONDON_BIAS.bbox });
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`https://photon.komoot.io/api/?${params}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
    const data = (await res.json()) as { features?: Array<{ properties: Record<string, unknown>; geometry: { coordinates: [number, number] } }> };
    return (data.features ?? []).map((f) => ({
      label: photonLabel(f.properties),
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
      type: f.properties.type as string | undefined,
      source: "photon",
    }));
  } catch (e) {
    if (signal?.aborted) throw e;
    return localHubSearch(q, limit);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
