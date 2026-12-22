import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import type { AppContext } from "../context.js";
import type { Objective, Participant, SolveResult } from "../types.js";
import { SolveSchema } from "../schemas.js";
import { solve, type SolveInput } from "../solver/solve.js";
import { TravelTimeEngine } from "../solver/travelTimes.js";
import { departureBucket } from "../providers/tfl.js";
import { snap } from "../geo.js";

/** Short-lived solve-result cache (per input hash) so polling/live recalculation is cheap. */
const SOLVE_TTL_MS = 15 * 60_000;
const memo = new Map<string, { result: SolveResult; expires: number }>();

function inputHash(input: SolveInput): string {
  const key = JSON.stringify({
    p: input.participants.map((p) => [p.id, snap(p.location, 50), p.mode]),
    o: input.objective,
    d: departureBucket(input.departureTime ?? new Date()),
    v: input.includeVenues,
    i: input.includeIsochrones,
    c: input.categories ?? null,
    m: input.maxResults,
    cap: input.maxMinutesPerPerson ?? null,
  });
  return createHash("sha1").update(key).digest("hex");
}

export async function runSolve(ctx: AppContext, input: SolveInput): Promise<{ result: SolveResult; hash: string; memoHit: boolean }> {
  const h = inputHash(input);
  const m = memo.get(h);
  if (m && m.expires > Date.now()) {
    return { result: { ...m.result, meta: { ...m.result.meta, cacheHits: (m.result.meta?.cacheHits ?? 0) + 1, computedMs: 0 } }, hash: h, memoHit: true };
  }
  const engine = new TravelTimeEngine(ctx.cfg, ctx.travelCache, ctx.valhalla, ctx.tfl, ctx.ors);
  const result = await solve(input, engine, ctx.venues);
  memo.set(h, { result, expires: Date.now() + SOLVE_TTL_MS });
  if (memo.size > 500) memo.delete(memo.keys().next().value!);
  return { result, hash: h, memoHit: false };
}

export async function computeForSession(ctx: AppContext, parts: Participant[], objective: Objective, departureTime: string | null) {
  return runSolve(ctx, {
    participants: parts.map((p) => ({ id: p.id, name: p.name, location: { lat: p.location.lat, lon: p.location.lon }, mode: p.mode })),
    objective,
    departureTime: departureTime ? new Date(departureTime) : null,
    includeVenues: true,
    includeIsochrones: true,
    maxResults: 5,
  });
}

export async function solveRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/solve", async (req, reply) => {
    const parsed = SolveSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => (i.path.length ? i.path.join(".") + ": " : "") + i.message).join("; ") });
    }
    const b = parsed.data;
    const ids = new Set<string>();
    const participants = b.participants.map((p, i) => {
      let id = p.id ?? "p" + (i + 1);
      while (ids.has(id)) id = id + "_" + i;
      ids.add(id);
      return { id, name: p.name, location: { lat: p.location.lat, lon: p.location.lon }, mode: p.mode };
    });
    const input: SolveInput = {
      participants,
      objective: b.objective ?? b.preset ?? "fair",
      departureTime: b.departureTime ? new Date(b.departureTime) : null,
      includeVenues: b.includeVenues ?? true,
      includeIsochrones: b.includeIsochrones ?? true,
      categories: b.categories,
      maxResults: b.maxResults ?? 5,
      maxMinutesPerPerson: b.maxMinutesPerPerson,
    };
    try {
      const { result } = await runSolve(ctx, input);
      return result;
    } catch (e) {
      req.log.error(e);
      return reply.code(500).send({ error: "solve_failed", message: "Could not compute meeting spots" });
    }
  });
}
