import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { GeocodeQuerySchema, VenuesQuerySchema } from "../schemas.js";

export async function geocodeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/geocode", async (req, reply) => {
    const parsed = GeocodeQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const { q, limit, lat } = parsed.data;
    const lon = parsed.data.lon ?? parsed.data.lng;
    // Length guard: autocomplete needs >= 2 characters (client debounces ~250-300 ms).
    if (q.trim().length < 2) return { results: [], cached: false, degraded: false };
    const r = await ctx.photon.search(q, limit, lat !== undefined && lon !== undefined ? { lat, lon } : undefined);
    return { results: r.results, cached: r.cached, degraded: r.degraded, source: r.source, attribution: "© OpenStreetMap contributors" };
  });

  app.get("/api/venues", async (req, reply) => {
    const parsed = VenuesQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const q = parsed.data;
    let lat = q.lat;
    let lon = q.lon ?? q.lng;
    if ((lat === undefined || lon === undefined) && q.slug && q.candidateId) {
      const row = ctx.db.prepare("SELECT result_json FROM sessions WHERE slug = ?").get(q.slug) as { result_json: string | null } | undefined;
      if (!row) return reply.code(404).send({ error: "session_not_found", message: "Session not found" });
      const res = row.result_json ? (JSON.parse(row.result_json) as { candidates: Array<{ id: string; lat: number; lon: number }> }) : null;
      const c = res?.candidates.find((x) => x.id === q.candidateId);
      if (!c) return reply.code(404).send({ error: "candidate_not_found", message: "Candidate not found in the session's latest result" });
      lat = c.lat;
      lon = c.lon;
    }
    if (lat === undefined || lon === undefined) return reply.code(400).send({ error: "validation_error", message: "lat and lon (or slug and candidateId) are required" });
    const venues = ctx.venues.nearby({ lat, lon }, q.radius / 1000, q.categories, q.limit).map((v) => ({
      id: v.id,
      name: v.name,
      category: v.category,
      lat: v.lat,
      lon: v.lon,
      ...(v.opening_hours ? { openingHours: v.opening_hours } : {}),
      address: v.address ?? undefined,
      source: v.source,
      ...(v.tags ? { tags: v.tags } : {}),
      distanceMeters: Math.round(v.distanceKm * 1000),
    }));
    return { venues, attribution: "© OpenStreetMap contributors" };
  });
}
