import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { Config } from "../config.js";
import type { LatLon } from "../types.js";
import type { StreetMode } from "./valhalla.js";
import { DailyQuota } from "../cache.js";

const PROFILE: Record<StreetMode, string> = {
  cycling: "cycling-regular",
  driving: "driving-car",
  walking: "foot-walking",
};

/**
 * Optional free-tier OpenRouteService client for street routing (cycling, driving, walking)
 * on Node-only hosts where self-hosted Valhalla Docker isn't running.
 * Activated only when ORS_API_KEY is configured; enforces hard daily quota guards below ORS free limits.
 */
export class OrsClient {
  constructor(private cfg: Config, private quota: DailyQuota) {}

  isConfigured(): boolean {
    return this.cfg.providerMode !== "offline" && Boolean(this.cfg.orsApiKey);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    if (!this.cfg.orsApiKey) throw new Error("ORS_API_KEY not set");
    const res = await fetch(`${this.cfg.orsBaseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, application/geo+json",
        Authorization: this.cfg.orsApiKey,
        "User-Agent": this.cfg.userAgent,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.cfg.orsTimeoutMs),
    });
    if (!res.ok) throw new Error(`ORS ${path} HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  /** One-to-many matrix: minutes from `source` to each target (null when unreachable). */
  async matrix(source: LatLon, targets: LatLon[], mode: StreetMode): Promise<Array<number | null>> {
    if (!targets.length) return [];
    if (!this.isConfigured()) throw new Error("ORS disabled");
    if (!this.quota.tryConsume("ors_matrix", this.cfg.orsMatrixDailyQuota)) {
      throw new Error("ORS matrix daily quota reached");
    }
    const locations: Array<[number, number]> = [
      [source.lon, source.lat],
      ...targets.map((t): [number, number] => [t.lon, t.lat]),
    ];
    const destinations = targets.map((_, i) => i + 1);
    const r = await this.post<{ durations?: Array<Array<number | null>> }>(`/v2/matrix/${PROFILE[mode]}`, {
      locations,
      sources: [0],
      destinations,
      metrics: ["duration"],
    });
    const row = r.durations?.[0] ?? [];
    return targets.map((_, i) => {
      const sec = row[i];
      return sec === null || sec === undefined ? null : sec / 60;
    });
  }

  /** Isochrone polygon (minutes) as GeoJSON feature. */
  async isochrone(origin: LatLon, minutes: number, mode: StreetMode): Promise<Feature<Polygon | MultiPolygon> | null> {
    if (!this.isConfigured()) throw new Error("ORS disabled");
    if (!this.quota.tryConsume("ors_isochrone", this.cfg.orsIsochroneDailyQuota)) {
      throw new Error("ORS isochrone daily quota reached");
    }
    const r = await this.post<{ features?: Array<Feature<Polygon | MultiPolygon>> }>(`/v2/isochrones/${PROFILE[mode]}`, {
      locations: [[origin.lon, origin.lat]],
      range: [Math.round(minutes * 60)],
      range_type: "time",
      smoothing: 15,
    });
    const f = r.features?.find((x) => x.geometry && (x.geometry.type === "Polygon" || x.geometry.type === "MultiPolygon"));
    return f ?? null;
  }
}
