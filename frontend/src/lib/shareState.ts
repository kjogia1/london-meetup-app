// Stateless share links: the whole meetup is encoded in the URL fragment (#s=...),
// so links work across devices even before the backend session store is live.
// Fragment (not query) keeps locations out of server logs and Referer headers.
import type { Mode, Objective, Participant } from "../types/meetup";

export interface SharedState {
  v: 1;
  t?: string;
  o?: Objective;
  p: Array<[name: string, lat: number, lon: number, label: string, mode: Mode]>;
  /** confirmed candidate id */
  c?: string;
  /** departure time (UTC ISO), when not "Leave now" */
  d?: string;
}

/** Primary shareable link prefix (P0). "/m/" stays as a working alias for older links. */
export const SHARE_PATH = "/s/";

/** Prefix of the page currently open, so stateless /m/ links keep their alias while editing. */
export function currentSharePath(): string {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/m/") ? "/m/" : SHARE_PATH;
}

const MODES: Mode[] = ["transit", "cycling", "driving", "walking"];

function toB64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

export function encodeShareState(participants: Participant[], opts: { title?: string; objective?: Objective; confirmedId?: string | null; departureTime?: string | null } = {}): string {
  const state: SharedState = {
    v: 1,
    p: participants.map((p) => [p.name ?? "", Math.round(p.location.lat * 1e5) / 1e5, Math.round(p.location.lon * 1e5) / 1e5, p.location.label, p.mode]),
  };
  if (opts.title) state.t = opts.title;
  if (opts.objective && opts.objective !== "fair") state.o = opts.objective;
  if (opts.confirmedId) state.c = opts.confirmedId;
  if (opts.departureTime) state.d = opts.departureTime;
  return toB64Url(new TextEncoder().encode(JSON.stringify(state)));
}

export function decodeShareState(encoded: string): { participants: Participant[]; title?: string; objective?: Objective; confirmedId?: string; departureTime?: string } | null {
  try {
    const state = JSON.parse(new TextDecoder().decode(fromB64Url(encoded))) as SharedState;
    if (!state || state.v !== 1 || !Array.isArray(state.p)) return null;
    const participants: Participant[] = [];
    state.p.slice(0, 8).forEach((row, i) => {
      const [name, lat, lon, label, mode] = row;
      if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
      participants.push({
        id: `s_${i + 1}_${Math.abs(Math.round(lat * 1e4))}_${Math.abs(Math.round(lon * 1e4))}`,
        name: typeof name === "string" && name ? name : undefined,
        location: { lat, lon, label: typeof label === "string" ? label : `${lat.toFixed(4)}, ${lon.toFixed(4)}` },
        mode: MODES.includes(mode) ? mode : "transit",
      });
    });
    return { participants, title: state.t, objective: state.o, confirmedId: state.c, departureTime: typeof state.d === "string" ? state.d : undefined };
  } catch {
    return null;
  }
}

export function readShareFragment(hash: string = window.location.hash) {
  const m = /(?:^#|[#&])s=([A-Za-z0-9_-]+)/.exec(hash);
  return m ? decodeShareState(m[1]) : null;
}

/** Reads shared state from the URL fragment (#s=...) or, as a fallback, the query string (?s=...). */
export function readShareFromLocation(loc: Pick<Location, "hash" | "search"> = window.location) {
  const frag = readShareFragment(loc.hash);
  if (frag) return frag;
  const m = /(?:^|[?&])s=([A-Za-z0-9_-]+)/.exec(loc.search);
  return m ? decodeShareState(m[1]) : null;
}

/**
 * Static hosting (GitHub Pages) has no server-side routes, so shared links stay on the page itself:
 * <origin><base path>#s=<encoded state>. Opening it anywhere restores the whole meetup.
 */
export function buildStaticShareUrl(encoded: string): string {
  return `${window.location.origin}${window.location.pathname}#s=${encoded}`;
}

export function buildShareUrl(slug: string, encoded: string | null): string {
  const base = `${window.location.origin}${SHARE_PATH}${encodeURIComponent(slug)}`;
  return encoded ? `${base}#s=${encoded}` : base;
}

export function randomRoomId(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
