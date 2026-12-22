import type { Config } from "../config.js";
import type { LatLon } from "../types.js";
import { DailyQuota, DAY, SqliteCache } from "../cache.js";
import { LONDON_HUBS } from "../data/hubs.js";

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  type?: string;
  source: string;
}

export const LONDON_BIAS = { lat: 51.5074, lon: -0.1278, bbox: "-0.5103,51.2867,0.3340,51.6919" };
const GEOCODE_TTL = 7 * DAY;

export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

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

/** Offline fallback: match curated hubs + postcode-free local names. */
export function localHubSearch(q: string, limit: number): GeocodeResult[] {
  const nq = normalizeQuery(q).replace(/[^a-z0-9& ]/g, "");
  if (!nq) return [];
  return LONDON_HUBS.filter((h) => h.name.toLowerCase().replace(/[^a-z0-9& ]/g, "").includes(nq) || h.id.replace(/-/g, " ").includes(nq))
    .slice(0, limit)
    .map((h) => ({ label: `${h.name}, London`, lat: h.lat, lon: h.lon, type: "station", source: "local-hubs" }));
}

export class PhotonClient {
  calls = 0;
  constructor(private cfg: Config, private cache: SqliteCache, private quota: DailyQuota) {}

  async search(q: string, limit: number, bias?: LatLon): Promise<{ results: GeocodeResult[]; cached: boolean; degraded: boolean; source: string }> {
    const b = bias ?? LONDON_BIAS;
    const key = `photon:${normalizeQuery(q)}:${limit}:${b.lat.toFixed(1)},${b.lon.toFixed(1)}`;
    const hit = this.cache.get<GeocodeResult[]>(key);
    if (hit) return { results: hit, cached: true, degraded: false, source: "cache" };

    if (this.cfg.providerMode !== "offline" && this.quota.tryConsume("photon", this.cfg.photonDailyQuota)) {
      try {
        const params = new URLSearchParams({
          q: q.trim(),
          limit: String(limit),
          lang: "en",
          lat: String(b.lat),
          lon: String(b.lon),
          bbox: LONDON_BIAS.bbox,
        });
        this.calls++;
        const res = await fetch(`${this.cfg.photonBaseUrl}/api/?${params}`, {
          headers: { "User-Agent": this.cfg.userAgent, Accept: "application/json" },
          signal: AbortSignal.timeout(this.cfg.photonTimeoutMs),
        });
        if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
        const data = (await res.json()) as { features?: Array<{ properties: Record<string, unknown>; geometry: { coordinates: [number, number] } }> };
        const results = (data.features ?? []).map((f) => ({
          label: photonLabel(f.properties),
          lat: f.geometry.coordinates[1],
          lon: f.geometry.coordinates[0],
          type: f.properties.type as string | undefined,
          source: "photon",
        }));
        this.cache.set(key, results, results.length ? GEOCODE_TTL : DAY);
        return { results, cached: false, degraded: false, source: "photon" };
      } catch {
        /* fall through to local */
      }
    }
    const stale = this.cache.get<GeocodeResult[]>(key, true);
    if (stale) return { results: stale, cached: true, degraded: true, source: "cache-stale" };
    return { results: localHubSearch(q, limit), cached: false, degraded: true, source: "local-hubs" };
  }
}
