import type { DB } from "./db/index.js";

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

/** SQLite TTL cache with a small in-process LRU in front. */
export class SqliteCache {
  private mem = new Map<string, { value: unknown; expires: number }>();
  hits = 0;
  misses = 0;
  constructor(private db: DB, private table: "geocode_cache" | "travel_time_cache", private memMax = 2000) {}

  get<T>(key: string, allowStale = false): T | undefined {
    const now = Date.now();
    const m = this.mem.get(key);
    if (m && (allowStale || m.expires > now)) {
      this.hits++;
      this.mem.delete(key);
      this.mem.set(key, m);
      return m.value as T;
    }
    const row = this.db
      .prepare(`SELECT ${this.table === "geocode_cache" ? "response_json" : "value_json"} AS v, expires_at FROM ${this.table} WHERE key = ?`)
      .get(key) as { v: string; expires_at: number } | undefined;
    if (row && (allowStale || row.expires_at > now)) {
      this.hits++;
      const value = JSON.parse(row.v) as T;
      this.remember(key, value, row.expires_at);
      return value;
    }
    this.misses++;
    return undefined;
  }

  set(key: string, value: unknown, ttlMs: number, meta: { kind?: string; provider?: string } = {}): void {
    const now = Date.now();
    const expires = now + ttlMs;
    const json = JSON.stringify(value);
    if (this.table === "geocode_cache") {
      this.db
        .prepare("INSERT OR REPLACE INTO geocode_cache (key, response_json, created_at, expires_at) VALUES (?, ?, ?, ?)")
        .run(key, json, now, expires);
    } else {
      this.db
        .prepare("INSERT OR REPLACE INTO travel_time_cache (key, kind, provider, value_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(key, meta.kind ?? "journey", meta.provider ?? "unknown", json, now, expires);
    }
    this.remember(key, value, expires);
  }

  private remember(key: string, value: unknown, expires: number) {
    this.mem.set(key, { value, expires });
    if (this.mem.size > this.memMax) {
      const first = this.mem.keys().next().value;
      if (first !== undefined) this.mem.delete(first);
    }
  }

  purgeExpired(): number {
    const r = this.db.prepare(`DELETE FROM ${this.table} WHERE expires_at < ?`).run(Date.now() - 7 * DAY);
    return Number(r.changes);
  }
}

/** Per-provider daily outbound call budget (UTC day). */
export class DailyQuota {
  constructor(private db: DB) {}
  private day() {
    return new Date().toISOString().slice(0, 10);
  }
  used(provider: string): number {
    const r = this.db.prepare("SELECT count FROM provider_usage WHERE provider = ? AND day = ?").get(provider, this.day()) as { count: number } | undefined;
    return r?.count ?? 0;
  }
  /** Returns false if the budget is exhausted; otherwise records one call. */
  tryConsume(provider: string, limit: number, n = 1): boolean {
    if (this.used(provider) + n > limit) return false;
    this.db
      .prepare(
        "INSERT INTO provider_usage (provider, day, count) VALUES (?, ?, ?) ON CONFLICT(provider, day) DO UPDATE SET count = count + excluded.count",
      )
      .run(provider, this.day(), n);
    return true;
  }
}

/** Token bucket for outbound provider calls. */
export class TokenBucket {
  private tokens: number;
  private last = Date.now();
  constructor(private ratePerSec: number, private burst = Math.max(1, ratePerSec)) {
    this.tokens = this.burst;
  }
  private refill() {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.ratePerSec);
    this.last = now;
  }
  tryTake(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }
  async take(maxWaitMs = 5000): Promise<boolean> {
    const deadline = Date.now() + maxWaitMs;
    while (!this.tryTake()) {
      if (Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  }
}

/** Simple concurrency limiter. */
export class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/** Per-IP sliding-window limiter. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs = 60_000) {}
  check(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((arr[0]! + this.windowMs - now) / 1000)) };
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 10000) {
      for (const [k, v] of this.hits) if (!v.length || now - v[v.length - 1]! > this.windowMs) this.hits.delete(k);
    }
    return { allowed: true, remaining: this.limit - arr.length, retryAfterSec: 0 };
  }
}
