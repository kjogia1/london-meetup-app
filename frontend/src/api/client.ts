// Typed client for the backend API in docs/routing-and-backend-architecture.md §4.4.
// Every call tries the real backend first and falls back to local behaviour (demo solver,
// direct Photon geocoding, browser-local sessions) when the backend is unreachable.
import { P0_INCLUDE_VENUES } from "../types/meetup";
import type {
  CreateSessionRequest,
  CreateSessionResponse,
  GeocodeResponse,
  GeocodeResult,
  GetSessionResponse,
  LatLon,
  Objective,
  Participant,
  ParticipantPatchOp,
  PatchParticipantsResponse,
  PatchSessionRequest,
  SolveRequest,
  SolveResult,
} from "../types/meetup";
import { demoSolve } from "../demo/demoSolver";
import { staticGeocode } from "../static/geocode";
import { staticSolve } from "../static/solve";

/** Static hosting (GitHub Pages): no backend; geocode via Photon and solve in the browser (TfL direct). */
export const STATIC_MODE: boolean = (import.meta.env.VITE_STATIC_MODE as string | undefined) === "true";

/** Base URL of the API. Defaults to same-origin "/api" (proxied to the backend by Vite in dev). */
export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined) ?? "/api";
/** Set VITE_DEMO_FALLBACK=false to disable the local demo fallback (e.g. to test backend errors). */
const DEMO_FALLBACK = (import.meta.env.VITE_DEMO_FALLBACK as string | undefined) !== "false";
const TIMEOUT_MS = 8000;
/** /api/solve can take >20s on cold outer-London TfL calls (cached repeats ~1 ms). */
export const SOLVE_TIMEOUT_MS = 35000;
/** P0 default: areas & stations only. Set true to enable the P1 venue layer. */
export const INCLUDE_VENUES_DEFAULT = P0_INCLUDE_VENUES;

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
  /** True when the backend could not be reached at all (network error, proxy 5xx with no backend, timeout). */
  get unreachable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504 || this.status === 404 && this.code === "NO_BACKEND";
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const external = init.signal;
  if (external) external.addEventListener("abort", () => ctrl.abort(), { once: true });
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
    });
  } catch (e) {
    if (external?.aborted) throw e;
    throw new ApiError(0, "Backend unreachable");
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    // Vite's dev proxy answers 5xx with an empty/HTML body when nothing listens on the backend port.
    if (body === null && res.status >= 500) throw new ApiError(res.status, "Backend unreachable", "NO_BACKEND");
    if (res.status === 503 && (body as { error?: string } | null)?.error === "backend_unavailable")
      throw new ApiError(503, "Backend unreachable", "NO_BACKEND");
    if (body === null && res.status === 404) throw new ApiError(404, "Not found", "NO_BACKEND");
    const msg = (body as { message?: string; error?: string } | null)?.message ?? (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  if (body === null) throw new ApiError(res.status, "Unexpected non-JSON response", "NO_BACKEND");
  return body as T;
}

function isUnreachable(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 0 || ((e.status >= 500 || e.status === 404) && e.code === "NO_BACKEND"));
}

// ---------------- Backend status ----------------

export type BackendStatus = "unknown" | "online" | "demo";
let backendStatus: BackendStatus = "unknown";
const statusListeners = new Set<(s: BackendStatus) => void>();
function setStatus(s: BackendStatus) {
  if (s !== backendStatus) {
    backendStatus = s;
    statusListeners.forEach((l) => l(s));
  }
}
export function getBackendStatus() {
  return backendStatus;
}
export function onBackendStatus(l: (s: BackendStatus) => void) {
  statusListeners.add(l);
  return () => {
    statusListeners.delete(l);
  };
}

// ---------------- Solve ----------------

export interface SolveOutcome {
  result: SolveResult;
  demo: boolean;
}

export async function solve(participants: Participant[], opts: Partial<SolveRequest> = {}, signal?: AbortSignal): Promise<SolveOutcome> {
  const body: SolveRequest = {
    participants: participants.map((p) => ({ id: p.id, location: { lat: p.location.lat, lon: p.location.lon }, mode: p.mode })),
    objective: opts.objective ?? "fair",
    departureTime: opts.departureTime ?? null,
    includeVenues: opts.includeVenues ?? INCLUDE_VENUES_DEFAULT,
    categories: opts.categories,
    maxResults: opts.maxResults ?? 5,
  };
  if (STATIC_MODE && participants.length >= 2) {
    const result = await staticSolve(participants, {
      objective: body.objective,
      departureTime: body.departureTime,
      maxResults: body.maxResults,
      signal,
    });
    return { result: normalizeResult(result), demo: false };
  }
  if (participants.length < 2) {
    // Backend requires 2-8 participants; show the local single-person preview isochrone instead.
    return { result: demoSolve(participants, { objective: body.objective }), demo: false };
  }
  try {
    const result = await request<SolveResult>("/solve", { method: "POST", body: JSON.stringify(body), signal }, SOLVE_TIMEOUT_MS);
    setStatus("online");
    return { result: normalizeResult(result), demo: false };
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e instanceof ApiError && e.status === 422) {
      // No feasible meeting point: surface as a result with a warning rather than an exception.
      setStatus("online");
      return {
        result: { objective: body.objective ?? "fair", fairZone: null, isochrones: [], candidates: [], warnings: [{ code: "NO_FEASIBLE_POINT", message: e.message }] },
        demo: false,
      };
    }
    // Backend reachable but rejected the request (4xx): surface the error, never label it Demo mode.
    if (e instanceof ApiError && !isUnreachable(e) && e.status < 500) throw e;
    if (!DEMO_FALLBACK) throw e;
    if (isUnreachable(e)) setStatus("demo");
    else if (e instanceof ApiError) {
      // Backend reachable but errored (e.g. 429/500): fall back but mark the estimate.
      const r = demoSolve(participants, { objective: body.objective });
      r.warnings.unshift({ code: "BACKEND_ERROR", message: `Routing service error (${e.status}): showing estimated results.` });
      r.meta = { ...r.meta, degraded: true };
      // Backend is reachable, so this is an "Estimated" result, not "Demo mode".
      return { result: r, demo: false };
    }
    // Small delay so loading skeletons are visible and the UI feels consistent.
    await new Promise((r) => setTimeout(r, 250));
    return { result: demoSolve(participants, { objective: body.objective }), demo: true };
  }
}

/** Defensive normalisation so slightly different backend payloads still render. */
export function normalizeResult(raw: SolveResult): SolveResult {
  const r = raw ?? ({} as SolveResult);
  const warnings = Array.isArray(r.warnings)
    ? r.warnings
        .map((w) => (typeof w === "string" ? { code: "WARNING", message: w as string } : w))
        .filter((w) => w && typeof w.message === "string")
    : [];
  const candidates = (Array.isArray(r.candidates) ? r.candidates : []).map((c) => ({
    ...c,
    times: Array.isArray(c.times) ? c.times : [],
    directions: Array.isArray(c.directions) ? c.directions : [],
  }));
  return {
    ...r,
    isochrones: Array.isArray(r.isochrones) ? r.isochrones : [],
    candidates,
    warnings,
    fairZone: r.fairZone ?? null,
    meta: r.meta ? { ...r.meta } : undefined,
  };
}

// ---------------- Geocode ----------------

function photonLabel(props: Record<string, unknown>): string {
  const parts: string[] = [];
  const name = props.name as string | undefined;
  const street = props.street as string | undefined;
  const hn = props.housenumber as string | undefined;
  if (name) parts.push(name);
  if (street && street !== name) parts.push(hn ? `${hn} ${street}` : street);
  const district = props.district as string | undefined;
  const city = props.city as string | undefined;
  if (district && !parts.includes(district)) parts.push(district);
  if (city && !parts.includes(city)) parts.push(city);
  const pc = props.postcode as string | undefined;
  if (pc) parts.push(pc);
  const country = props.country as string | undefined;
  if (!city && country) parts.push(country);
  return parts.join(", ");
}

async function photonGeocode(q: string, limit: number, bias: LatLon | undefined, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const params = new URLSearchParams({ q, limit: String(limit), lang: "en" });
  if (bias) {
    params.set("lat", String(bias.lat));
    params.set("lon", String(bias.lon));
  }
  const res = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
  if (!res.ok) throw new Error(`Geocoding failed (${res.status})`);
  const data = (await res.json()) as { features?: Array<{ properties: Record<string, unknown>; geometry: { coordinates: [number, number] } }> };
  return (data.features ?? []).map((f) => ({
    label: photonLabel(f.properties),
    lat: f.geometry.coordinates[1],
    lon: f.geometry.coordinates[0],
    type: f.properties.type as string | undefined,
    source: "photon",
  }));
}

async function photonReverse(p: LatLon): Promise<string | null> {
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lon}&lang=en`);
    if (!res.ok) return null;
    const data = (await res.json()) as { features?: Array<{ properties: Record<string, unknown> }> };
    const f = data.features?.[0];
    return f ? photonLabel(f.properties) : null;
  } catch {
    return null;
  }
}

export async function reverseGeocode(p: LatLon): Promise<string> {
  const label = await photonReverse(p);
  return label ?? `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
}

export async function geocode(q: string, opts: { limit?: number; bias?: LatLon; signal?: AbortSignal } = {}): Promise<GeocodeResult[]> {
  const limit = opts.limit ?? 6;
  if (STATIC_MODE) return staticGeocode(q, limit, opts.bias, opts.signal);
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (opts.bias) {
    params.set("lat", String(opts.bias.lat));
    params.set("lon", String(opts.bias.lon));
  }
  try {
    const data = await request<GeocodeResponse>(`/geocode?${params}`, { signal: opts.signal }, 5000);
    return data.results ?? [];
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    return photonGeocode(q, limit, opts.bias, opts.signal);
  }
}

// ---------------- Sessions ----------------
// Browser-local sessions keep /m/:roomId links working (on this device) while the backend DB is not live.
// Cross-device sharing before the backend is live uses the stateless "#s=" URL fragment (see lib/shareState.ts).

const LOCAL_PREFIX = "meetup.localSession.";

interface LocalSession extends GetSessionResponse {
  tokens: Record<string, string>;
  hostToken: string;
}

function readLocal(slug: string): LocalSession | null {
  try {
    const raw = localStorage.getItem(LOCAL_PREFIX + slug);
    return raw ? (JSON.parse(raw) as LocalSession) : null;
  } catch {
    return null;
  }
}
function writeLocal(s: LocalSession) {
  try {
    localStorage.setItem(LOCAL_PREFIX + s.slug, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
export function isLocalSlug(slug: string) {
  return readLocal(slug) !== null;
}

export function randomSlug(len = 8): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
export function randomId(prefix = "p"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export interface SessionHandle {
  slug: string;
  local: boolean;
  hostToken?: string;
  tokens: Record<string, string>;
  data: GetSessionResponse;
}

export async function createSession(req: CreateSessionRequest): Promise<SessionHandle> {
  try {
    const r = await request<CreateSessionResponse>("/sessions", { method: "POST", body: JSON.stringify(req) });
    setStatus("online");
    const tokens: Record<string, string> = {};
    for (const p of r.participants ?? []) if (p.editToken) tokens[p.id] = p.editToken;
    return {
      slug: r.slug,
      local: false,
      hostToken: r.hostToken,
      tokens,
      data: { slug: r.slug, version: r.version, session: r.session, participants: (r.participants ?? []).map(stripToken), result: null },
    };
  } catch (e) {
    if (!DEMO_FALLBACK || !isUnreachable(e)) throw e;
    setStatus("demo");
    const slug = randomSlug();
    const tokens: Record<string, string> = {};
    const participants: Participant[] = req.participants.map((p) => {
      const id = randomId();
      tokens[id] = randomId("tok");
      return { id, ...p };
    });
    const local: LocalSession = {
      slug,
      version: 1,
      session: { title: req.title ?? null, objective: req.objective ?? "fair", departureTime: req.departureTime ?? null, status: "planning" },
      participants,
      result: null,
      tokens,
      hostToken: randomId("host"),
    };
    writeLocal(local);
    return { slug, local: true, hostToken: local.hostToken, tokens, data: local };
  }
}

function stripToken(p: Participant & { editToken?: string }): Participant {
  const { editToken: _t, ...rest } = p;
  void _t;
  return rest;
}

/** Returns null when the session does not exist anywhere. */
export async function getSession(slug: string, signal?: AbortSignal): Promise<SessionHandle | null> {
  try {
    const r = await request<GetSessionResponse>(`/sessions/${encodeURIComponent(slug)}`, { signal });
    setStatus("online");
    return { slug, local: false, tokens: {}, data: { ...r, result: r.result ? normalizeResult(r.result) : null } };
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e instanceof ApiError && e.status === 404 && e.code !== "NO_BACKEND") return readLocalHandle(slug);
    if (isUnreachable(e)) {
      setStatus("demo");
      return readLocalHandle(slug);
    }
    throw e;
  }
}

function readLocalHandle(slug: string): SessionHandle | null {
  const l = readLocal(slug);
  if (!l) return null;
  return { slug, local: true, hostToken: l.hostToken, tokens: l.tokens, data: l };
}

export async function patchParticipants(
  handle: SessionHandle,
  op: ParticipantPatchOp,
): Promise<{ version: number; participants: Participant[]; result: SolveResult | null; issued?: { participantId: string; editToken: string } }> {
  if (!handle.local) {
    const r = await request<PatchParticipantsResponse>(`/sessions/${encodeURIComponent(handle.slug)}/participants`, {
      method: "PATCH",
      body: JSON.stringify(op),
    });
    return { ...r, result: r.result ? normalizeResult(r.result) : null };
  }
  const l = readLocal(handle.slug);
  if (!l) throw new ApiError(404, "Session not found");
  let issued: { participantId: string; editToken: string } | undefined;
  if (op.op === "add") {
    const id = randomId();
    l.participants.push({ id, ...op.participant });
    const editToken = randomId("tok");
    l.tokens[id] = editToken;
    issued = { participantId: id, editToken };
  } else if (op.op === "update") {
    l.participants = l.participants.map((p) => (p.id === op.id ? { ...p, ...op.patch } : p));
  } else {
    l.participants = l.participants.filter((p) => p.id !== op.id);
    delete l.tokens[op.id];
  }
  l.version += 1;
  writeLocal(l);
  return { version: l.version, participants: l.participants, result: null, issued };
}

export async function patchSession(handle: SessionHandle, patch: PatchSessionRequest): Promise<void> {
  if (!handle.local) {
    await request(`/sessions/${encodeURIComponent(handle.slug)}`, { method: "PATCH", body: JSON.stringify(patch) });
    return;
  }
  const l = readLocal(handle.slug);
  if (!l) return;
  l.session = { ...l.session, ...patch };
  l.version += 1;
  writeLocal(l);
}

/** Cheap version check for polling (backend §4.4: ?sinceVersion=). */
export async function pollSession(handle: SessionHandle, sinceVersion: number, signal?: AbortSignal): Promise<GetSessionResponse | null> {
  if (handle.local) {
    const l = readLocal(handle.slug);
    return l && l.version !== sinceVersion ? l : null;
  }
  try {
    const res = await fetch(`${API_BASE}/sessions/${encodeURIComponent(handle.slug)}?sinceVersion=${sinceVersion}`, { signal });
    if (res.status === 304 || !res.ok) return null;
    const r = (await res.json()) as GetSessionResponse;
    return r.version !== sinceVersion ? { ...r, result: r.result ? normalizeResult(r.result) : null } : null;
  } catch {
    return null;
  }
}

export function localObjective(handle: SessionHandle, objective: Objective) {
  void handle;
  void objective;
}
