import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { makeApp } from "./helpers.js";
import type { AppContext } from "../src/context.js";

let app: FastifyInstance;
let ctx: AppContext;
beforeEach(async () => ({ app, ctx } = await makeApp()));
afterEach(async () => app.close());

const json = (r: { payload: string }) => JSON.parse(r.payload);

describe("sessions", () => {
  it("creates a session with an 8-char slug, host token and edit tokens (accepts lng)", async () => {
    const r = await app.inject({ method: "POST", url: "/api/sessions", payload: { title: "Friday drinks", participants: [{ name: "Kavit", location: { lat: 51.4613, lng: -0.1156, label: "Brixton" }, mode: "transit" }] } });
    expect(r.statusCode).toBe(201);
    const b = json(r);
    expect(b.slug).toMatch(/^[abcdefghijkmnpqrstuvwxyz23456789]{8}$/);
    expect(b.shareUrl).toBe("/s/" + b.slug);
    expect(b.hostToken).toBeTruthy();
    expect(b.version).toBe(1);
    expect(b.session).toMatchObject({ title: "Friday drinks", objective: "fair", status: "planning", confirmedVenueId: null });
    expect(b.participants[0].location).toMatchObject({ lat: 51.4613, lon: -0.1156, label: "Brixton" });
    expect(b.participants[0].editToken).toBeTruthy();
  });

  it("creates an empty session and supports the flat participant field", async () => {
    const e = json(await app.inject({ method: "POST", url: "/api/sessions", payload: {} }));
    expect(e.participants).toEqual([]);
    const f = json(await app.inject({ method: "POST", url: "/api/sessions", payload: { participant: { name: "Zed", lat: 51.5, lng: -0.1, mode: "cycling" } } }));
    expect(f.participants).toHaveLength(1);
    expect(f.participants[0].mode).toBe("cycling");
  });

  it("rejects invalid modes and >8 participants", async () => {
    const bad = await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: [{ location: { lat: 51.5, lon: -0.1 }, mode: "flying" }] } });
    expect(bad.statusCode).toBe(400);
    const many = await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: Array.from({ length: 9 }, () => ({ location: { lat: 51.5, lon: -0.1 }, mode: "transit" })) } });
    expect(many.statusCode).toBe(400);
  });

  it("adds, updates, removes participants; enforces wrong tokens; computes result with >=2 participants", async () => {
    const c = json(await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: [{ name: "K", location: { lat: 51.4613, lon: -0.1156 }, mode: "transit" }] } }));
    const slug: string = c.slug;
    let g = json(await app.inject({ method: "GET", url: "/api/sessions/" + slug }));
    expect(g.result).toBeNull();

    const add = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "add", participant: { name: "Alex", location: { lat: 51.52, lon: -0.1, label: "Old Street" }, mode: "cycling" } } }));
    expect(add.version).toBe(2);
    expect(add.issued.editToken).toBeTruthy();
    expect(add.participants).toHaveLength(2);
    expect(add.result.candidates.length).toBeGreaterThan(0);
    const alex: string = add.issued.participantId;

    const wrong = await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "update", id: alex, editToken: "nope", patch: { mode: "driving" } } });
    expect(wrong.statusCode).toBe(403);
    const ok = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "update", id: alex, editToken: add.issued.editToken, patch: { mode: "driving" } } }));
    expect(ok.participants.find((p: { id: string }) => p.id === alex).mode).toBe("driving");
    const host = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "update", id: alex, editToken: c.hostToken, patch: { mode: "walking", location: { label: "Shoreditch" } } } }));
    expect(host.participants.find((p: { id: string }) => p.id === alex)).toMatchObject({ mode: "walking", location: { label: "Shoreditch" } });

    const flat = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { id: alex, lat: 51.53, lng: -0.09, label: "Hoxton", mode: "cycling" } }));
    expect(flat.participants.find((p: { id: string }) => p.id === alex).location).toMatchObject({ lat: 51.53, lon: -0.09, label: "Hoxton" });

    const poll = await app.inject({ method: "GET", url: `/api/sessions/${slug}?sinceVersion=${flat.version}` });
    expect(poll.statusCode).toBe(304);

    const del = json(await app.inject({ method: "DELETE", url: `/api/sessions/${slug}/participants/${alex}` }));
    expect(del.participants).toHaveLength(1);
    expect(del.result).toBeNull();

    const add2 = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "add", participant: { location: { lat: 51.5, lon: -0.12 }, mode: "transit" } } }));
    const rem = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}/participants`, payload: { op: "remove", id: add2.issued.participantId } }));
    expect(rem.participants).toHaveLength(1);

    expect((await app.inject({ method: "GET", url: "/api/sessions/zzzzzzzz" })).statusCode).toBe(404);
    expect(ctx.db.prepare("SELECT COUNT(*) n FROM sessions").get()).toEqual({ n: 1 });
  });

  it("caps participants at 8", async () => {
    const c = json(await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: Array.from({ length: 8 }, (_, i) => ({ location: { lat: 51.5 + i / 100, lon: -0.1 }, mode: "transit" })) } }));
    const r = await app.inject({ method: "PATCH", url: `/api/sessions/${c.slug}/participants`, payload: { op: "add", participant: { location: { lat: 51.5, lon: -0.1 }, mode: "transit" } } });
    expect(r.statusCode).toBe(400);
  });

  it("supports votes (toggle) and lock-in via /lock and PATCH session", async () => {
    const c = json(await app.inject({ method: "POST", url: "/api/sessions", payload: { participants: [{ location: { lat: 51.54, lon: -0.14 }, mode: "transit" }, { location: { lat: 51.46, lon: -0.11 }, mode: "cycling" }] } }));
    const slug: string = c.slug;
    const [p1, p2] = c.participants.map((p: { id: string }) => p.id);
    let v = json(await app.inject({ method: "POST", url: `/api/sessions/${slug}/votes`, payload: { candidateId: "area_1", participantId: p1 } }));
    expect(v).toMatchObject({ voted: true, tally: { area_1: 1 } });
    v = json(await app.inject({ method: "POST", url: `/api/sessions/${slug}/votes`, payload: { venueId: "area_1", voterId: p2 } }));
    expect(v.tally.area_1).toBe(2);
    v = json(await app.inject({ method: "POST", url: `/api/sessions/${slug}/votes`, payload: { candidateId: "area_1", participantId: p1 } }));
    expect(v).toMatchObject({ voted: false, tally: { area_1: 1 } });
    expect((await app.inject({ method: "POST", url: `/api/sessions/${slug}/votes`, payload: { candidateId: "area_1" } })).statusCode).toBe(400);

    const lock = json(await app.inject({ method: "POST", url: `/api/sessions/${slug}/lock`, payload: { venueId: "area_2" } }));
    expect(lock.session).toMatchObject({ status: "confirmed", confirmedVenueId: "area_2" });
    expect(lock.lockedVenueId).toBe("area_2");
    const g = json(await app.inject({ method: "GET", url: `/api/sessions/${slug}` }));
    expect(g.session.confirmedVenueId).toBe("area_2");
    expect(g.tally.area_1).toBe(1);
    const un = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}`, payload: { status: "planning", confirmedVenueId: null } }));
    expect(un.session).toMatchObject({ status: "planning", confirmedVenueId: null });
    const conf = json(await app.inject({ method: "PATCH", url: `/api/sessions/${slug}`, payload: { objective: "fastest", confirmedVenueId: "seed:mildreds" } }));
    expect(conf.session).toMatchObject({ status: "confirmed", confirmedVenueId: "seed:mildreds", objective: "fastest" });
    expect(conf.result.objective).toBe("fastest");
    const unlock = json(await app.inject({ method: "POST", url: `/api/sessions/${slug}/lock`, payload: { unlock: true } }));
    expect(unlock.session.status).toBe("planning");
  });
});
