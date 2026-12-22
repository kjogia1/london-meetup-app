import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import type { AppContext } from "../context.js";
import type { Mode, Objective, Participant, SessionInfo, SolveResult } from "../types.js";
import { CreateSessionSchema, LockSchema, ParticipantPatchSchema, PatchSessionSchema, VoteSchema } from "../schemas.js";
import { computeForSession } from "./solve.js";

const SLUG_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // matches frontend randomSlug
export function randomSlug(len = 8): string {
  const bytes = randomBytes(len);
  return Array.from(bytes, (b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join("");
}
const token = (prefix: string) => prefix + "_" + randomBytes(16).toString("base64url");
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const pid = () => "p_" + randomBytes(5).toString("hex");
const SESSION_TTL_MS = 90 * 24 * 3600_000;

interface SessionRow {
  slug: string; title: string | null; departure_time: string | null; objective: Objective; status: string;
  confirmed_venue_id: string | null; version: number; host_token_hash: string; result_json: string | null; result_hash: string | null;
}
interface ParticipantRow {
  id: string; slug: string; name: string | null; label: string; lat: number; lon: number; precision: string | null; mode: Mode; edit_token_hash: string;
}

export class SessionStore {
  constructor(private ctx: AppContext) {}
  private get db() { return this.ctx.db; }

  get(slug: string): SessionRow | undefined {
    return this.db.prepare("SELECT * FROM sessions WHERE slug = ?").get(slug) as SessionRow | undefined;
  }
  participants(slug: string): ParticipantRow[] {
    return this.db.prepare("SELECT * FROM participants WHERE slug = ? ORDER BY position, created_at").all(slug) as unknown as ParticipantRow[];
  }
  toParticipants(rows: ParticipantRow[]): Participant[] {
    return rows.map((r) => ({
      id: r.id,
      ...(r.name ? { name: r.name } : {}),
      location: { lat: r.lat, lon: r.lon, label: r.label, ...(r.precision ? { precision: r.precision as Participant["location"]["precision"] } : {}) },
      mode: r.mode,
    }));
  }
  info(s: SessionRow): SessionInfo {
    return { title: s.title, objective: s.objective, departureTime: s.departure_time, status: s.status, confirmedVenueId: s.confirmed_venue_id };
  }
  votes(slug: string) {
    const rows = this.db.prepare("SELECT candidate_id, voter_id FROM votes WHERE slug = ? ORDER BY created_at").all(slug) as Array<{ candidate_id: string; voter_id: string }>;
    const tally: Record<string, number> = {};
    for (const r of rows) tally[r.candidate_id] = (tally[r.candidate_id] ?? 0) + 1;
    return { tally, votes: rows.map((r) => ({ candidateId: r.candidate_id, voterId: r.voter_id })) };
  }
  bump(slug: string) {
    const now = Date.now();
    this.db.prepare("UPDATE sessions SET version = version + 1, updated_at = ?, expires_at = ? WHERE slug = ?").run(now, now + SESSION_TTL_MS, slug);
  }
  touch(slug: string) {
    this.db.prepare("UPDATE sessions SET expires_at = ? WHERE slug = ?").run(Date.now() + SESSION_TTL_MS, slug);
  }
}

export async function sessionRoutes(app: FastifyInstance, ctx: AppContext) {
  const store = new SessionStore(ctx);
  const db = ctx.db;

  const notFound = { error: "session_not_found", message: "Session not found" };

  async function resultFor(s: SessionRow, parts: Participant[]): Promise<SolveResult | null> {
    if (parts.length < 2) return null;
    const { result, hash: h } = await computeForSession(ctx, parts, s.objective, s.departure_time);
    if (s.result_hash !== h) db.prepare("UPDATE sessions SET result_json = ?, result_hash = ? WHERE slug = ?").run(JSON.stringify(result), h, s.slug);
    return result;
  }

  function view(s: SessionRow) {
    return { slug: s.slug, version: s.version, session: store.info(s), participants: store.toParticipants(store.participants(s.slug)), ...store.votes(s.slug), lockedVenueId: s.confirmed_venue_id };
  }

  // ---- Create ----
  app.post("/api/sessions", async (req, reply) => {
    const parsed = CreateSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const body = parsed.data;
    const inputs = [...body.participants, ...(body.participant ? [body.participant] : [])];
    if (inputs.length > 8) return reply.code(400).send({ error: "validation_error", message: "At most 8 participants are supported" });
    let slug = randomSlug();
    while (store.get(slug)) slug = randomSlug();
    const hostToken = token("host");
    const now = Date.now();
    db.prepare(
      "INSERT INTO sessions (slug, title, departure_time, objective, status, version, host_token_hash, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, 'planning', 1, ?, ?, ?, ?)",
    ).run(slug, body.title ?? null, body.departureTime ?? null, body.objective ?? "fair", hash(hostToken), now, now, now + SESSION_TTL_MS);
    const created: Array<Participant & { editToken: string }> = [];
    inputs.forEach((p, i) => {
      const id = pid();
      const et = token("edit");
      const label = p.location.label ?? p.name ?? (p.location.lat.toFixed(4) + ", " + p.location.lon.toFixed(4));
      db.prepare("INSERT INTO participants (id, slug, name, label, lat, lon, precision, mode, edit_token_hash, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        id, slug, p.name ?? null, label, p.location.lat, p.location.lon, p.location.precision ?? null, p.mode, hash(et), i, now + i,
      );
      created.push({ id, ...(p.name ? { name: p.name } : {}), location: { lat: p.location.lat, lon: p.location.lon, label, ...(p.location.precision ? { precision: p.location.precision } : {}) }, mode: p.mode, editToken: et });
    });
    const s = store.get(slug)!;
    return reply.code(201).send({ slug, shareUrl: "/s/" + slug, hostToken, version: 1, session: store.info(s), participants: created });
  });

  // ---- Read (supports ?sinceVersion= and If-None-Match) ----
  app.get<{ Params: { slug: string }; Querystring: { sinceVersion?: string; compute?: string } }>("/api/sessions/:slug", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const etag = '"' + s.slug + "-" + s.version + '"';
    reply.header("ETag", etag);
    if (req.query.sinceVersion !== undefined && Number(req.query.sinceVersion) === s.version) return reply.code(304).send();
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    store.touch(s.slug);
    const parts = store.toParticipants(store.participants(s.slug));
    const result = req.query.compute === "false" ? null : await resultFor(s, parts);
    return { ...view(s), participants: parts, result };
  });

  // ---- Session-level changes (objective, departureTime, title, status, confirmedVenueId = lock-in) ----
  app.patch<{ Params: { slug: string } }>("/api/sessions/:slug", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const parsed = PatchSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const b = parsed.data;
    const next = {
      objective: b.objective ?? s.objective,
      departure_time: b.departureTime === undefined ? s.departure_time : b.departureTime,
      title: b.title === undefined ? s.title : b.title,
      status: b.status ?? s.status,
      confirmed: b.confirmedVenueId === undefined ? s.confirmed_venue_id : b.confirmedVenueId,
    };
    if (b.confirmedVenueId && b.status === undefined) next.status = "confirmed";
    if (b.confirmedVenueId === null && b.status === undefined) next.status = "planning";
    db.prepare("UPDATE sessions SET objective = ?, departure_time = ?, title = ?, status = ?, confirmed_venue_id = ? WHERE slug = ?").run(
      next.objective, next.departure_time, next.title, next.status, next.confirmed, s.slug,
    );
    store.bump(s.slug);
    const s2 = store.get(s.slug)!;
    const parts = store.toParticipants(store.participants(s.slug));
    return { ...view(s2), participants: parts, result: await resultFor(s2, parts) };
  });

  const authorized = (s: SessionRow, p: ParticipantRow, editToken?: string, hostToken?: string, headers: Record<string, unknown> = {}) => {
    const hEdit = editToken ?? (headers["x-edit-token"] as string | undefined);
    const hHost = hostToken ?? (headers["x-host-token"] as string | undefined);
    if (hHost && hash(hHost) === s.host_token_hash) return true;
    if (hEdit && (hash(hEdit) === p.edit_token_hash || hash(hEdit) === s.host_token_hash)) return true;
    // No-login MVP: if the client sends no token at all, allow (anyone with the link may edit, per PRD §5).
    // A token that is sent but wrong is rejected.
    if (!hEdit && !hHost) return true;
    return false;
  };

  // ---- Participants: op-based (frontend contract) or flat add/update ----
  app.patch<{ Params: { slug: string } }>("/api/sessions/:slug/participants", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const parsed = ParticipantPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const op = parsed.data;
    const rows = store.participants(s.slug);
    let issued: { participantId: string; editToken: string } | undefined;
    const now = Date.now();

    const add = (p: { name?: string; mode: Mode; location: { lat: number; lon: number; label?: string; precision?: string } }) => {
      if (rows.length >= 8) return false;
      const id = pid();
      const et = token("edit");
      const label = p.location.label ?? p.name ?? (p.location.lat.toFixed(4) + ", " + p.location.lon.toFixed(4));
      db.prepare("INSERT INTO participants (id, slug, name, label, lat, lon, precision, mode, edit_token_hash, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        id, s.slug, p.name ?? null, label, p.location.lat, p.location.lon, p.location.precision ?? null, p.mode, hash(et), rows.length, now,
      );
      issued = { participantId: id, editToken: et };
      return true;
    };
    const tooMany = { error: "too_many_participants", message: "At most 8 participants are supported" };
    const noPart = { error: "participant_not_found", message: "Participant not found" };
    const forbidden = { error: "forbidden", message: "The editToken or hostToken supplied is not valid for this participant" };

    if ("op" in op) {
      if (op.op === "add") {
        if (!add(op.participant)) return reply.code(400).send(tooMany);
      } else {
        const target = rows.find((r) => r.id === op.id);
        if (!target) return reply.code(404).send(noPart);
        if (!authorized(s, target, op.editToken, op.hostToken, req.headers as Record<string, unknown>)) return reply.code(403).send(forbidden);
        if (op.op === "remove") {
          db.prepare("DELETE FROM participants WHERE id = ?").run(op.id);
          db.prepare("DELETE FROM votes WHERE slug = ? AND voter_id = ?").run(s.slug, op.id);
        } else {
          const loc = op.patch.location;
          const newLat = loc?.lat ?? target.lat;
          const newLon = loc?.lon ?? loc?.lng ?? target.lon;
          db.prepare("UPDATE participants SET name = ?, label = ?, lat = ?, lon = ?, precision = ?, mode = ? WHERE id = ?").run(
            op.patch.name ?? target.name, loc?.label ?? target.label, newLat, newLon, loc?.precision ?? target.precision, op.patch.mode ?? target.mode, op.id,
          );
        }
      }
    } else if (op.id) {
      const target = rows.find((r) => r.id === op.id);
      if (!target) return reply.code(404).send(noPart);
      if (!authorized(s, target, op.editToken, undefined, req.headers as Record<string, unknown>)) return reply.code(403).send(forbidden);
      db.prepare("UPDATE participants SET name = ?, label = ?, lat = ?, lon = ?, mode = ? WHERE id = ?").run(op.name ?? target.name, op.label ?? target.label, op.lat, (op.lon ?? op.lng)!, op.mode, op.id);
    } else {
      if (!add({ name: op.name, mode: op.mode, location: { lat: op.lat, lon: (op.lon ?? op.lng)!, label: op.label } })) return reply.code(400).send(tooMany);
    }
    store.bump(s.slug);
    const s2 = store.get(s.slug)!;
    const parts = store.toParticipants(store.participants(s.slug));
    return { version: s2.version, participants: parts, result: await resultFor(s2, parts), ...(issued ? { issued } : {}) };
  });

  // ---- Delete participant (flat route) ----
  app.delete<{ Params: { slug: string; id: string }; Querystring: { editToken?: string } }>("/api/sessions/:slug/participants/:id", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const target = store.participants(s.slug).find((r) => r.id === req.params.id);
    if (!target) return reply.code(404).send({ error: "participant_not_found", message: "Participant not found" });
    const body = (req.body ?? {}) as { editToken?: string; hostToken?: string };
    if (!authorized(s, target, body.editToken ?? req.query.editToken, body.hostToken, req.headers as Record<string, unknown>))
      return reply.code(403).send({ error: "forbidden", message: "The editToken or hostToken supplied is not valid for this participant" });
    db.prepare("DELETE FROM participants WHERE id = ?").run(target.id);
    db.prepare("DELETE FROM votes WHERE slug = ? AND voter_id = ?").run(s.slug, target.id);
    store.bump(s.slug);
    const s2 = store.get(s.slug)!;
    const parts = store.toParticipants(store.participants(s.slug));
    return { version: s2.version, participants: parts, result: await resultFor(s2, parts) };
  });

  // ---- Votes (lightweight upvote toggle) ----
  app.post<{ Params: { slug: string } }>("/api/sessions/:slug/votes", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const parsed = VoteSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const b = parsed.data;
    const candidateId = b.candidateId ?? b.venueId;
    if (!candidateId) return reply.code(400).send({ error: "validation_error", message: "candidateId (or venueId) is required" });
    const voter = b.participantId ?? b.voterId;
    if (!voter) return reply.code(400).send({ error: "validation_error", message: "participantId (or voterId) is required" });
    const existing = db.prepare("SELECT 1 FROM votes WHERE slug = ? AND candidate_id = ? AND voter_id = ?").get(s.slug, candidateId, voter);
    const want = b.vote ?? !existing; // toggle by default
    if (want) db.prepare("INSERT OR IGNORE INTO votes (slug, candidate_id, voter_id, created_at) VALUES (?, ?, ?, ?)").run(s.slug, candidateId, voter, Date.now());
    else db.prepare("DELETE FROM votes WHERE slug = ? AND candidate_id = ? AND voter_id = ?").run(s.slug, candidateId, voter);
    store.bump(s.slug);
    return { version: store.get(s.slug)!.version, candidateId, voted: !!want, ...store.votes(s.slug) };
  });

  app.get<{ Params: { slug: string } }>("/api/sessions/:slug/votes", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    return store.votes(s.slug);
  });

  // ---- Lock-in ----
  app.post<{ Params: { slug: string } }>("/api/sessions/:slug/lock", async (req, reply) => {
    const s = store.get(req.params.slug);
    if (!s) return reply.code(404).send(notFound);
    const parsed = LockSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") });
    const b = parsed.data;
    const id = b.unlock ? null : (b.candidateId ?? b.venueId ?? null);
    if (!b.unlock && !id) return reply.code(400).send({ error: "validation_error", message: "candidateId (or venueId) is required" });
    db.prepare("UPDATE sessions SET confirmed_venue_id = ?, status = ? WHERE slug = ?").run(id, id ? "confirmed" : "planning", s.slug);
    store.bump(s.slug);
    const s2 = store.get(s.slug)!;
    return { ...view(s2), result: await resultFor(s2, store.toParticipants(store.participants(s.slug))) };
  });
}
