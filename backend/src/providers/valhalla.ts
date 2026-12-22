import type { Feature, Polygon, MultiPolygon } from "geojson";
import type { Config } from "../config.js";
import type { LatLon, Mode } from "../types.js";

export type StreetMode = Exclude<Mode, "transit">;
export const COSTING: Record<StreetMode, string> = { cycling: "bicycle", driving: "auto", walking: "pedestrian" };

export class ValhallaClient {
  private healthy: boolean | null = null;
  private lastCheck = 0;
  calls = 0;
  constructor(private cfg: Config) {}

  get enabled() {
    return this.cfg.providerMode !== "offline";
  }

  async isHealthy(ttlMs = 30_000): Promise<boolean> {
    if (!this.enabled) return false;
    if (this.healthy !== null && Date.now() - this.lastCheck < ttlMs) return this.healthy;
    try {
      const res = await fetch(`${this.cfg.valhallaUrl}/status`, { signal: AbortSignal.timeout(1500) });
      this.healthy = res.ok;
    } catch {
      this.healthy = false;
    }
    this.lastCheck = Date.now();
    return this.healthy;
  }

  markUnhealthy() {
    this.healthy = false;
    this.lastCheck = Date.now();
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    this.calls++;
    const res = await fetch(`${this.cfg.valhallaUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": this.cfg.userAgent },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.cfg.valhallaTimeoutMs),
    });
    if (!res.ok) throw new Error(`Valhalla ${path} HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  /** Route duration in minutes. */
  async route(from: LatLon, to: LatLon, mode: StreetMode): Promise<number> {
    const r = await this.post<{ trip: { summary: { time: number } } }>("/route", {
      locations: [{ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }],
      costing: COSTING[mode],
      directions_options: { units: "kilometers" },
    });
    return r.trip.summary.time / 60;
  }

  /** One-to-many matrix: minutes from `source` to each target (null when unreachable). */
  async matrix(source: LatLon, targets: LatLon[], mode: StreetMode): Promise<Array<number | null>> {
    if (!targets.length) return [];
    const r = await this.post<{ sources_to_targets: Array<Array<{ time: number | null }>> }>("/sources_to_targets", {
      sources: [{ lat: source.lat, lon: source.lon }],
      targets: targets.map((t) => ({ lat: t.lat, lon: t.lon })),
      costing: COSTING[mode],
    });
    const row = r.sources_to_targets?.[0] ?? [];
    return targets.map((_, i) => {
      const t = row[i]?.time;
      return t === null || t === undefined ? null : t / 60;
    });
  }

  /** Isochrone contours (minutes) as GeoJSON polygons. */
  async isochrone(origin: LatLon, minutes: number[], mode: StreetMode): Promise<Array<Feature<Polygon | MultiPolygon>>> {
    const r = await this.post<{ features: Array<Feature<Polygon | MultiPolygon>> }>("/isochrone", {
      locations: [{ lat: origin.lat, lon: origin.lon }],
      costing: COSTING[mode],
      contours: minutes.map((m) => ({ time: m })),
      polygons: true,
      denoise: 0.3,
      generalize: 50,
    });
    return r.features ?? [];
  }
}
