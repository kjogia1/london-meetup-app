import type { Config } from "./config.js";
import { openDatabase, type DB } from "./db/index.js";
import { VenueStore } from "./db/venues.js";
import { DailyQuota, SqliteCache } from "./cache.js";
import { ValhallaClient } from "./providers/valhalla.js";
import { OrsClient } from "./providers/ors.js";
import { TflClient } from "./providers/tfl.js";
import { PhotonClient } from "./providers/photon.js";

export interface AppContext {
  cfg: Config;
  db: DB;
  venues: VenueStore;
  travelCache: SqliteCache;
  geocodeCache: SqliteCache;
  quota: DailyQuota;
  valhalla: ValhallaClient;
  ors: OrsClient;
  tfl: TflClient;
  photon: PhotonClient;
  startedAt: number;
}

export function createContext(cfg: Config, dbPath = cfg.dbPath): AppContext {
  const db = openDatabase(dbPath);
  const travelCache = new SqliteCache(db, "travel_time_cache");
  const geocodeCache = new SqliteCache(db, "geocode_cache");
  const quota = new DailyQuota(db);
  return {
    cfg,
    db,
    venues: new VenueStore(db),
    travelCache,
    geocodeCache,
    quota,
    valhalla: new ValhallaClient(cfg),
    ors: new OrsClient(cfg, quota),
    tfl: new TflClient(cfg, travelCache, quota),
    photon: new PhotonClient(cfg, geocodeCache, quota),
    startedAt: Date.now(),
  };
}
