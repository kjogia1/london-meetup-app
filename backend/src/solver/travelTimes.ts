import type { Config } from "../config.js";
import type { LatLon, Mode, TimeSource } from "../types.js";
import { SqliteCache, DAY } from "../cache.js";
import { snap } from "../geo.js";
import { estimatedIsochrone as estIso, estimateMinutes } from "../providers/fallback.js";
import type { ValhallaClient, StreetMode } from "../providers/valhalla.js";
import type { OrsClient } from "../providers/ors.js";
import type { TflClient } from "../providers/tfl.js";
import type { Feature, Polygon, MultiPolygon } from "geojson";

export interface TravelTime {
  minutes: number | null;
  source: TimeSource;
}

export interface SolveContextStats {
  cacheHits: number;
  tflCalls: number;
  degradedParticipants: Set<string>;
  usedSources: Set<TimeSource>;
  usedByMode: Record<"transit" | "street", Set<TimeSource>>;
}

/**
 * Per-solve travel-time engine. Computes one-to-many times from a participant to targets,
 * choosing the provider by mode and falling back to the flagged estimate per participant.
 */
export class TravelTimeEngine {
  stats: SolveContextStats = { cacheHits: 0, tflCalls: 0, degradedParticipants: new Set(), usedSources: new Set(), usedByMode: { transit: new Set(), street: new Set() } };
  private tflBudgetLeft: number;
  private deadlineMs: number;
  private valhallaOk: boolean | null = null;

  constructor(
    private cfg: Config,
    private cache: SqliteCache,
    private valhalla: ValhallaClient,
    private tfl: TflClient,
    private ors?: OrsClient,
    tflBudget?: number,
  ) {
    this.tflBudgetLeft = tflBudget ?? cfg.tflMaxCallsPerSolve;
    this.deadlineMs = Date.now() + cfg.tflSolveTimeBudgetMs;
  }

  async valhallaAvailable(): Promise<boolean> {
    if (this.valhallaOk === null) this.valhallaOk = await this.valhalla.isHealthy();
    return this.valhallaOk;
  }

  private est(p: string, from: LatLon, targets: LatLon[], mode: Mode): TravelTime[] {
    this.stats.degradedParticipants.add(p);
    this.stats.usedSources.add("estimated");
    return targets.map((t) => ({ minutes: estimateMinutes(from, t, mode), source: "estimated" as const }));
  }

  async timesFrom(participantId: string, from: LatLon, mode: Mode, targets: LatLon[], depart: Date): Promise<TravelTime[]> {
    if (!targets.length) return [];
    if (mode === "transit") return this.transitTimes(participantId, from, targets, depart);
    return this.streetTimes(participantId, from, mode, targets);
  }

  private async streetTimes(pid: string, from: LatLon, mode: StreetMode, targets: LatLon[]): Promise<TravelTime[]> {
    const out: Array<TravelTime | undefined> = new Array(targets.length);
    const missing: number[] = [];
    targets.forEach((t, i) => {
      const vc = this.cache.get<{ minutes: number | null }>(`valhalla:${mode}:${snap(from)}>${snap(t)}`);
      if (vc) {
        this.stats.cacheHits++;
        out[i] = { minutes: vc.minutes, source: "valhalla" };
        return;
      }
      const oc = this.cache.get<{ minutes: number | null }>(`ors:${mode}:${snap(from)}>${snap(t)}`);
      if (oc) {
        this.stats.cacheHits++;
        out[i] = { minutes: oc.minutes, source: "ors" };
        return;
      }
      missing.push(i);
    });
    if (missing.length) {
      if (await this.valhallaAvailable()) {
        try {
          const res = await this.valhalla.matrix(from, missing.map((i) => targets[i]!), mode);
          missing.forEach((ti, k) => {
            const m = res[k] ?? null;
            const minutes = m === null ? null : Math.round(m * 10) / 10;
            out[ti] = { minutes, source: "valhalla" };
            this.cache.set(`valhalla:${mode}:${snap(from)}>${snap(targets[ti]!)}`, { minutes }, 30 * DAY, { kind: "matrix", provider: "valhalla" });
          });
        } catch {
          this.valhalla.markUnhealthy();
          this.valhallaOk = false;
        }
      }
      if (missing.some((i) => out[i] === undefined) && this.ors?.isConfigured()) {
        const stillMissing = missing.filter((i) => out[i] === undefined);
        try {
          const res = await this.ors.matrix(from, stillMissing.map((i) => targets[i]!), mode);
          stillMissing.forEach((ti, k) => {
            const m = res[k] ?? null;
            const minutes = m === null ? null : Math.round(m * 10) / 10;
            out[ti] = { minutes, source: "ors" };
            this.cache.set(`ors:${mode}:${snap(from)}>${snap(targets[ti]!)}`, { minutes }, 30 * DAY, { kind: "matrix", provider: "ors" });
          });
        } catch {
          /* fall through to estimate */
        }
      }
      if (missing.some((i) => out[i] === undefined)) {
        const est = this.est(pid, from, targets, mode);
        missing.forEach((i) => {
          if (out[i] === undefined) out[i] = est[i];
        });
      }
    }
    out.forEach((o) => { if (o) { this.stats.usedSources.add(o.source); this.stats.usedByMode["street"].add(o.source); } });
    return out as TravelTime[];
  }

  private async transitTimes(pid: string, from: LatLon, targets: LatLon[], depart: Date): Promise<TravelTime[]> {
    const out: Array<TravelTime | undefined> = new Array(targets.length);
    // 1) cache
    const todo: number[] = [];
    targets.forEach((t, i) => {
      const c = this.tfl.peekCached(from, t, depart);
      if (c !== undefined) {
        this.stats.cacheHits++;
        out[i] = { minutes: c, source: "tfl" };
      } else todo.push(i);
    });
    // 2) live TfL within per-solve call and wall-clock budgets
    let failures = 0;
    const remainingMs = this.deadlineMs - Date.now();
    if (remainingMs > 250 && this.tflBudgetLeft > 0 && todo.length > 0) {
      const live = todo.splice(0, Math.max(0, this.tflBudgetLeft));
      this.tflBudgetLeft -= live.length;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const batch = Promise.all(
        live.map(async (i) => {
          if (Date.now() >= this.deadlineMs) return;
          try {
            const r = await this.tfl.journeyMinutes(from, targets[i]!, depart);
            this.stats.tflCalls += r.cached ? 0 : 1;
            if (r.minutes === null) {
              // No transit journey (night gap etc.) — estimate instead and note degradation.
              const e = estimateMinutes(from, targets[i]!, "transit");
              out[i] = { minutes: e, source: "estimated" };
              this.stats.degradedParticipants.add(pid);
            } else out[i] = { minutes: r.minutes, source: "tfl" };
          } catch {
            failures++;
          }
        }),
      );
      await Promise.race([
        batch.finally(() => { if (timer) clearTimeout(timer); }),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, remainingMs); }),
      ]);
    }
    // 3) remaining / failed → estimate
    const rest = targets.map((_, i) => i).filter((i) => out[i] === undefined);
    if (rest.length) {
      const est = this.est(pid, from, targets, "transit");
      rest.forEach((i) => (out[i] = est[i]));
    }
    void failures;
    out.forEach((o) => { if (o) { this.stats.usedSources.add(o.source); this.stats.usedByMode["transit"].add(o.source); } });
    return out as TravelTime[];
  }

  /** Isochrone polygon for a participant at a given minute band. */
  async isochrone(pid: string, from: LatLon, mode: Mode, minutes: number): Promise<{ feature: Feature<Polygon | MultiPolygon>; source: TimeSource }> {
    if (mode !== "transit" && (await this.valhallaAvailable())) {
      const key = `valhalla:iso:${mode}:${snap(from)}:${minutes}`;
      const c = this.cache.get<Feature<Polygon | MultiPolygon>>(key);
      if (c) {
        this.stats.cacheHits++;
        return { feature: c, source: "valhalla" };
      }
      try {
        const feats = await this.valhalla.isochrone(from, [minutes], mode);
        const f = feats.find((x) => x.geometry && (x.geometry.type === "Polygon" || x.geometry.type === "MultiPolygon"));
        if (f) {
          this.cache.set(key, f, 7 * DAY, { kind: "isochrone", provider: "valhalla" });
          return { feature: f, source: "valhalla" };
        }
      } catch {
        this.valhalla.markUnhealthy();
        this.valhallaOk = false;
      }
      this.stats.degradedParticipants.add(pid);
    }
    if (mode !== "transit" && this.ors?.isConfigured()) {
      const key = `ors:iso:${mode}:${snap(from)}:${minutes}`;
      const c = this.cache.get<Feature<Polygon | MultiPolygon>>(key);
      if (c) {
        this.stats.cacheHits++;
        return { feature: c, source: "ors" };
      }
      try {
        const f = await this.ors.isochrone(from, minutes, mode);
        if (f) {
          this.cache.set(key, f, 7 * DAY, { kind: "isochrone", provider: "ors" });
          return { feature: f, source: "ors" };
        }
      } catch {
        /* fall through to estimate */
      }
      this.stats.degradedParticipants.add(pid);
    }
    return { feature: estIso(from, minutes, mode), source: "estimated" };
  }

  /** Cheap approximate times (local model) — used for the Stage 1 hub field to protect provider quotas. */
  approxFrom(pid: string, from: LatLon, mode: Mode, targets: LatLon[], depart: Date): TravelTime[] {
    void pid;
    return targets.map((t) => {
      if (mode === "transit") {
        const c = this.tfl.peekCached(from, t, depart);
        if (c !== undefined && c !== null) {
          this.stats.cacheHits++;
          return { minutes: c, source: "tfl" };
        }
      } else {
        const c = this.cache.get<{ minutes: number | null }>(`valhalla:${mode}:${snap(from)}>${snap(t)}`);
        if (c) {
          this.stats.cacheHits++;
          return { minutes: c.minutes, source: "valhalla" };
        }
      }
      return { minutes: estimateMinutes(from, t, mode), source: "estimated" };
    });
  }
}
