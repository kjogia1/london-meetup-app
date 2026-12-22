/**
 * Import London venues (pubs, bars, cafes, restaurants, parks) into SQLite.
 *
 * Sources (pick one):
 *   --overpass            one-off download from an Overpass instance (NOT used at runtime)
 *   --geojson <file>      GeoJSON FeatureCollection exported from the .osm.pbf with osmium, e.g.
 *                         osmium tags-filter greater-london.osm.pbf n/amenity=pub,bar,cafe,restaurant n/leisure=park w/amenity=pub,bar,cafe,restaurant w/leisure=park -o pois.osm.pbf
 *                         osmium export pois.osm.pbf -o pois.geojson --add-unique-id=type_id
 *   --pbf <file>          runs the osmium commands above for you if `osmium` is installed
 *
 * Usage: npm run import:venues -- --overpass [--replace]
 */
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";

type Cat = "pub" | "bar" | "cafe" | "restaurant" | "park";
interface Row { id: string; name: string; category: Cat; lat: number; lon: number; opening_hours?: string; address?: string; tags: Record<string, string> }

function categoryOf(tags: Record<string, string>): Cat | null {
  if (tags.leisure === "park") return "park";
  const a = tags.amenity;
  if (a === "pub" || a === "bar" || a === "cafe" || a === "restaurant") return a;
  return null;
}

async function fromOverpass(): Promise<Row[]> {
  const q = `[out:json][timeout:180];
area["name"="Greater London"]["boundary"="administrative"]->.gl;
(
  nwr["amenity"~"^(pub|bar|cafe|restaurant)$"]["name"](area.gl);
  nwr["leisure"="park"]["name"](area.gl);
);
out center tags;`;
  const endpoints = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
  let lastErr: unknown;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "MeetupApp-London/0.1 (one-off venue import)" },
        body: "data=" + encodeURIComponent(q),
        signal: AbortSignal.timeout(240_000),
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = (await res.json()) as { elements: Array<{ type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> };
      const rows: Row[] = [];
      for (const e of data.elements) {
        const tags = e.tags ?? {};
        const cat = categoryOf(tags);
        const lat = e.lat ?? e.center?.lat;
        const lon = e.lon ?? e.center?.lon;
        if (!cat || !tags.name || lat === undefined || lon === undefined) continue;
        rows.push({ id: `osm:${e.type[0]}${e.id}`, name: tags.name, category: cat, lat, lon, opening_hours: tags.opening_hours, address: addressOf(tags), tags });
      }
      return rows;
    } catch (e) {
      lastErr = e;
      console.warn(`Overpass ${url} failed: ${(e as Error).message}`);
    }
  }
  throw lastErr;
}

function addressOf(tags: Record<string, string>): string | undefined {
  const parts = [[tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" "), tags["addr:city"] ?? "London", tags["addr:postcode"]].filter(Boolean);
  return parts.length > 1 ? parts.join(", ") : undefined;
}

function fromGeojson(file: string): Row[] {
  const fc = JSON.parse(readFileSync(file, "utf8")) as { features: Array<{ id?: string; properties: Record<string, string>; geometry: { type: string; coordinates: unknown } }> };
  const rows: Row[] = [];
  fc.features.forEach((f, i) => {
    const tags = f.properties ?? {};
    const cat = categoryOf(tags);
    if (!cat || !tags.name) return;
    const c = centroid(f.geometry);
    if (!c) return;
    rows.push({ id: `osm:${f.id ?? i}`, name: tags.name, category: cat, lat: c[1], lon: c[0], opening_hours: tags.opening_hours, address: addressOf(tags), tags });
  });
  return rows;
}

function centroid(g: { type: string; coordinates: unknown }): [number, number] | null {
  const pts: Array<[number, number]> = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x) && typeof x[0] === "number" && typeof x[1] === "number") pts.push([x[0], x[1]]);
    else if (Array.isArray(x)) x.forEach(walk);
  };
  walk(g.coordinates);
  if (!pts.length) return null;
  return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
}

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
let rows: Row[];
if (args.includes("--overpass")) rows = await fromOverpass();
else if (arg("--geojson")) rows = fromGeojson(arg("--geojson")!);
else if (arg("--pbf")) {
  const pbf = arg("--pbf")!;
  if (!existsSync(pbf)) throw new Error(`Missing ${pbf}`);
  mkdirSync("data/osm", { recursive: true });
  execFileSync("osmium", ["tags-filter", pbf, "nwr/amenity=pub,bar,cafe,restaurant", "nwr/leisure=park", "-o", "data/osm/pois.osm.pbf", "--overwrite"]);
  execFileSync("osmium", ["export", "data/osm/pois.osm.pbf", "-o", "data/osm/pois.geojson", "--overwrite", "--add-unique-id=type_id"]);
  rows = fromGeojson("data/osm/pois.geojson");
} else {
  console.error("Choose a source: --overpass | --geojson <file> | --pbf <file>");
  process.exit(1);
}

const cfg = loadConfig();
const db = openDatabase(process.env.DB_PATH ?? cfg.dbPath);
if (args.includes("--replace")) db.prepare("DELETE FROM venues WHERE source IN ('osm','seed')").run();
const stmt = db.prepare(`INSERT OR REPLACE INTO venues (id, name, category, lat, lon, address, opening_hours, tags_json, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'osm')`);
db.exec("BEGIN");
for (const r of rows) stmt.run(r.id, r.name, r.category, r.lat, r.lon, r.address ?? null, r.opening_hours ?? null, JSON.stringify(r.tags));
db.exec("COMMIT");
const counts = db.prepare("SELECT source, category, COUNT(*) n FROM venues GROUP BY source, category ORDER BY source, category").all();
console.log(`Imported ${rows.length} OSM venues.`);
console.table(counts);
db.close();
