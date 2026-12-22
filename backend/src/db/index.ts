import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SEED_VENUES } from "../data/seedVenues.js";

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  slug TEXT PRIMARY KEY,
  title TEXT,
  departure_time TEXT,
  objective TEXT NOT NULL DEFAULT 'fair',
  status TEXT NOT NULL DEFAULT 'planning',
  confirmed_venue_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  host_token_hash TEXT NOT NULL,
  result_json TEXT,
  result_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL REFERENCES sessions(slug) ON DELETE CASCADE,
  name TEXT,
  label TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  precision TEXT,
  mode TEXT NOT NULL,
  edit_token_hash TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_participants_slug ON participants(slug);
CREATE TABLE IF NOT EXISTS votes (
  slug TEXT NOT NULL REFERENCES sessions(slug) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL,
  voter_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (slug, candidate_id, voter_id)
);
CREATE TABLE IF NOT EXISTS geocode_cache (
  key TEXT PRIMARY KEY,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS travel_time_cache (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,            -- 'journey' | 'matrix' | 'isochrone'
  provider TEXT NOT NULL,        -- 'tfl' | 'valhalla' | 'estimated'
  value_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ttc_expires ON travel_time_cache(expires_at);
CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  area TEXT,
  address TEXT,
  opening_hours TEXT,
  tags_json TEXT,
  source TEXT NOT NULL DEFAULT 'seed'
);
CREATE INDEX IF NOT EXISTS idx_venues_latlon ON venues(lat, lon);
CREATE TABLE IF NOT EXISTS provider_usage (
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, day)
);
`;

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  seedVenues(db);
  return db;
}

/** Insert seed venues that are missing (never overwrites imported OSM rows). */
export function seedVenues(db: DB): number {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO venues (id, name, category, lat, lon, area, address, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'seed')`,
  );
  let n = 0;
  db.exec("BEGIN");
  try {
    for (const s of SEED_VENUES) {
      const r = stmt.run(s.id, s.name, s.category, s.lat, s.lon, s.area, s.address ?? `${s.area}, London`);
      n += Number(r.changes);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return n;
}
