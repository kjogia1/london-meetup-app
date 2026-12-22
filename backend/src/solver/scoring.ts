import type { Objective } from "../types.js";

/**
 * S(c) = max(t_i) + λ·(max(t_i) − min(t_i)) + α·mean(t_i)
 * fair:    λ = 0.75, α = 0.2  (task RBE-2 spec; see README note on doc §3.3 weights)
 * fastest: λ = 0.15, α = 0.5
 */
export const PRESETS: Record<Objective, { lambda: number; alpha: number }> = {
  fair: { lambda: 0.75, alpha: 0.2 },
  fastest: { lambda: 0.15, alpha: 0.5 },
};

export interface TimeStats {
  minMinutes: number;
  maxMinutes: number;
  spreadMinutes: number;
  avgMinutes: number;
}

export function stats(times: number[]): TimeStats {
  const min = Math.min(...times);
  const max = Math.max(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const r = (n: number) => Math.round(n * 10) / 10;
  return { minMinutes: r(min), maxMinutes: r(max), spreadMinutes: r(max - min), avgMinutes: r(avg) };
}

export function score(times: number[], objective: Objective): number {
  const { lambda, alpha } = PRESETS[objective];
  const s = stats(times);
  return Math.round((s.maxMinutes + lambda * s.spreadMinutes + alpha * s.avgMinutes) * 100) / 100;
}

export function fairnessSummary(times: number[], relaxed = false): string {
  const s = stats(times);
  const lo = Math.round(s.minMinutes);
  const hi = Math.round(s.maxMinutes);
  const core = lo === hi ? `Everyone within ${hi} min` : `Everyone within ${lo}–${hi} min`;
  return relaxed ? `Closest fair zone: ${core.charAt(0).toLowerCase()}${core.slice(1)}` : core;
}
