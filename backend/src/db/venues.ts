import type { DB } from "./index.js";
import type { LatLon, VenueCategory } from "../types.js";
import { haversineKm } from "../geo.js";

export interface VenueRow {
  id: string;
  name: string;
  category: VenueCategory;
  lat: number;
  lon: number;
  area: string | null;
  address: string | null;
  opening_hours: string | null;
  source: string;
  tags?: Record<string, string>;
}

export class VenueStore {
  constructor(private db: DB) {}

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM venues").get() as { n: number }).n;
  }

  nearby(centre: LatLon, radiusKm: number, categories?: VenueCategory[], limit = 50): Array<VenueRow & { distanceKm: number }> {
    const dLat = radiusKm / 110.574;
    const dLon = radiusKm / (111.32 * Math.cos((centre.lat * Math.PI) / 180));
    let sql = "SELECT id, name, category, lat, lon, area, address, opening_hours, source, tags_json FROM venues WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?";
    const args: Array<string | number> = [centre.lat - dLat, centre.lat + dLat, centre.lon - dLon, centre.lon + dLon];
    if (categories?.length) {
      sql += ` AND category IN (${categories.map(() => "?").join(",")})`;
      args.push(...categories);
    }
    const rows = this.db.prepare(sql).all(...args) as unknown as Array<VenueRow & { tags_json: string | null }>;
    // Prefer venues with known opening hours (a proxy for well-maintained OSM entries), keep seed data as a fallback.
    const hasOsm = rows.some((r) => r.source === "osm");
    const pool = hasOsm ? rows.filter((r) => r.source === "osm") : rows;
    return pool
      .map((r) => ({ ...r, tags: r.tags_json ? (JSON.parse(r.tags_json) as Record<string, string>) : undefined, distanceKm: haversineKm(centre, r) }))
      .filter((r) => r.distanceKm <= radiusKm)
      .sort((a, b) => {
        const ra = a.distanceKm - (a.opening_hours ? 0.15 : 0);
        const rb = b.distanceKm - (b.opening_hours ? 0.15 : 0);
        return ra - rb;
      })
      .filter((r) => !/lounge|staff|private/i.test(r.name) || r.category === "park")
      .filter((r, _i, arr) => {
        // Dedupe node/way duplicates and chain branches close together: same normalised name within 150 m.
        const key = r.name.toLowerCase().replace(/[^a-z0-9]/g, "");
        const first = arr.find((o) => o.name.toLowerCase().replace(/[^a-z0-9]/g, "") === key && haversineKm(o, r) < 0.15);
        return first === r;
      })
      .slice(0, limit);
  }
}
