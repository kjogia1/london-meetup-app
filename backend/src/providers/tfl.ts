import type { Config } from "../config.js";
import type { LatLon } from "../types.js";
import { DailyQuota, DAY, HOUR, Semaphore, SqliteCache, TokenBucket } from "../cache.js";
import { snap } from "../geo.js";

export interface JourneyResult {
  minutes: number | null;
  cached: boolean;
}

export class TflError extends Error {
  constructor(message: string, public reason: "quota" | "rate" | "http" | "network" | "disabled") {
    super(message);
  }
}

const LONDON_TZ = "Europe/London";

/** London local date/time parts for a Date. */
export function londonParts(d: Date) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON_TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: p.year!, m: p.month!, d: p.day!, hh: Number(p.hour), mm: Number(p.minute), weekday: p.weekday! };
}

/** Departure bucket: London date + time rounded down to 15 minutes. */
export function departureBucket(d: Date): string {
  const p = londonParts(d);
  const mm = Math.floor(p.mm / 15) * 15;
  return `${p.y}${p.m}${p.d}T${String(p.hh).padStart(2, "0")}${String(mm).padStart(2, "0")}`;
}

export class TflClient {
  private sem: Semaphore;
  private bucket: TokenBucket;
  private healthy: boolean | null = null;
  private lastCheck = 0;
  calls = 0;
  constructor(private cfg: Config, private cache: SqliteCache, private quota: DailyQuota) {
    this.sem = new Semaphore(cfg.tflMaxConcurrency);
    this.bucket = new TokenBucket(cfg.tflRatePerSec);
  }

  get enabled() {
    return this.cfg.providerMode !== "offline";
  }

  async isHealthy(ttlMs = 60_000): Promise<boolean> {
    if (!this.enabled) return false;
    if (this.healthy !== null && Date.now() - this.lastCheck < ttlMs) return this.healthy;
    try {
      const res = await fetch(`${this.cfg.tflBaseUrl}/Line/Mode/tube/Status`, {
        headers: { "User-Agent": this.cfg.userAgent },
        signal: AbortSignal.timeout(3000),
      });
      this.healthy = res.ok;
    } catch {
      this.healthy = false;
    }
    this.lastCheck = Date.now();
    return this.healthy;
  }

  cacheKey(from: LatLon, to: LatLon, depart: Date) {
    return `tfl:${snap(from, 150)}>${snap(to, 150)}@${departureBucket(depart)}`;
  }

  peekCached(from: LatLon, to: LatLon, depart: Date): number | null | undefined {
    const v = this.cache.get<{ minutes: number | null }>(this.cacheKey(from, to, depart));
    return v ? v.minutes : undefined;
  }

  /** Fastest public-transport journey duration in minutes (null = no journey found). */
  async journeyMinutes(from: LatLon, to: LatLon, depart: Date): Promise<JourneyResult> {
    const key = this.cacheKey(from, to, depart);
    const hit = this.cache.get<{ minutes: number | null }>(key);
    if (hit) return { minutes: hit.minutes, cached: true };
    if (!this.enabled) throw new TflError("TfL disabled (offline mode)", "disabled");
    if (!this.quota.tryConsume("tfl", this.cfg.tflDailyQuota)) throw new TflError("TfL daily quota exhausted", "quota");

    return this.sem.run(async () => {
      // Re-check cache: another concurrent request may have filled it.
      const again = this.cache.get<{ minutes: number | null }>(key);
      if (again) return { minutes: again.minutes, cached: true };
      if (!(await this.bucket.take(4000))) throw new TflError("TfL outbound rate limit", "rate");
      const p = londonParts(depart);
      const params = new URLSearchParams({
        date: `${p.y}${p.m}${p.d}`,
        time: `${String(p.hh).padStart(2, "0")}${String(p.mm).padStart(2, "0")}`,
        timeIs: "Departing",
        journeyPreference: "leasttime",
        mode: "tube,overground,elizabeth-line,dlr,bus,tram,national-rail,walking",
      });
      if (this.cfg.tflAppKey) params.set("app_key", this.cfg.tflAppKey);
      const url = `${this.cfg.tflBaseUrl}/Journey/JourneyResults/${from.lat.toFixed(5)},${from.lon.toFixed(5)}/to/${to.lat.toFixed(5)},${to.lon.toFixed(5)}?${params}`;
      this.calls++;
      let res: Response;
      try {
        res = await fetch(url, { headers: { "User-Agent": this.cfg.userAgent, Accept: "application/json" }, signal: AbortSignal.timeout(this.cfg.tflTimeoutMs) });
      } catch (e) {
        throw new TflError(`TfL network error: ${(e as Error).message}`, "network");
      }
      if (res.status === 300) {
        // Ambiguous location: pick the first disambiguation option.
        const body = (await res.json()) as { toLocationDisambiguation?: { disambiguationOptions?: Array<{ parameterValue?: string }> }; fromLocationDisambiguation?: { disambiguationOptions?: Array<{ parameterValue?: string }> } };
        void body;
      }
      if (res.status === 404) {
        // No journey found (e.g. no service at that time).
        this.cache.set(key, { minutes: null }, 6 * HOUR, { kind: "journey", provider: "tfl" });
        return { minutes: null, cached: false };
      }
      if (!res.ok) throw new TflError(`TfL HTTP ${res.status}`, "http");
      const data = (await res.json()) as { journeys?: Array<{ duration?: number }> };
      const durations = (data.journeys ?? []).map((j) => j.duration).filter((x): x is number => typeof x === "number");
      const minutes = durations.length ? Math.min(...durations) : null;
      this.cache.set(key, { minutes }, minutes === null ? 6 * HOUR : DAY, { kind: "journey", provider: "tfl" });
      return { minutes, cached: false };
    });
  }
}
