// Types aligned with docs/routing-and-backend-architecture.md §4.3 (shared types) and §4.4 (endpoints).
import type { Feature, Polygon, MultiPolygon, FeatureCollection, Geometry } from "geojson";

export type Mode = "transit" | "cycling" | "driving" | "walking";
/** Modes offered in the MVP UI (walking is in the backend type but is P1). */
export const MVP_MODES: Mode[] = ["transit", "cycling", "driving"];
export type Objective = "fair" | "fastest";
export type VenueCategory = "pub" | "bar" | "cafe" | "restaurant" | "park" | "other";
export type SessionStatus = "planning" | "confirmed";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface ParticipantLocation extends LatLon {
  label: string;
  precision?: "exact" | "postcode" | "neighbourhood";
}

export interface Participant {
  id: string;
  name?: string;
  location: ParticipantLocation;
  mode: Mode;
}

/** Where a travel time came from (backend `TimeSource`). "estimated" = fallback model, flagged degraded. */
export type TimeSource = "valhalla" | "tfl" | "estimated";

export interface PersonTime {
  participantId: string;
  mode: Mode;
  minutes: number | null;
  reachable: boolean;
  note?: string;
  /** Live backend: "tfl" | "valhalla" | "estimated". */
  source?: TimeSource;
}

export interface DirectionsLink {
  participantId: string;
  google: string;
  apple: string;
  citymapper?: string;
}

export interface MeetingCandidate {
  id: string;
  kind: "area" | "station" | "venue";
  name: string;
  lat: number;
  lon: number;
  category?: VenueCategory;
  score: number; // lower is better
  times: PersonTime[];
  summary: { minMinutes: number; maxMinutes: number; spreadMinutes: number; avgMinutes: number };
  directions: DirectionsLink[];
  // --- Optional extensions (not in the contract; rendered only when present) ---
  address?: string;
  /** Id of the parent meeting area when this candidate is a venue inside it. */
  areaId?: string;
  /** Live backend: human fairness string, e.g. "Everyone within 18–24 min". */
  fairnessSummary?: string;
}

export type AreaGeometry = Polygon | MultiPolygon;

export interface FairZoneProperties {
  bandMinutes: number;
  /** True when the isochrones didn't overlap and the zone is a widened compromise. */
  relaxed?: boolean;
  /** e.g. "Fair zone · 28–32 min each" / "Closest fair zone · 54–54 min each". */
  label?: string;
  bandsTried?: number[];
  [key: string]: unknown;
}

export interface FairZoneFeature extends Feature<AreaGeometry> {
  properties: FairZoneProperties;
}

export interface IsochroneEntry {
  participantId: string;
  minutes: number;
  geojson: Feature<AreaGeometry> | FeatureCollection<AreaGeometry> | AreaGeometry;
  source?: TimeSource;
}

export interface SolveWarning {
  code: string;
  message: string;
}

export interface SolveResult {
  objective: Objective;
  fairZone: FairZoneFeature | null;
  isochrones: IsochroneEntry[];
  candidates: MeetingCandidate[];
  warnings: SolveWarning[];
  meta?: {
    computedMs?: number;
    cacheHits?: number;
    /** e.g. { transit: "tfl" | "tfl+estimated" | "n/a", street: "estimated" | "valhalla" | "n/a" }. */
    providers?: Record<string, string>;
    /** True when any travel time came from the estimated fallback model. */
    degraded?: boolean;
    fairnessSummary?: string;
    bandMinutes?: number;
    /** ISO-8601 UTC instant actually used for the solve. */
    departureTime?: string;
    /** Set by the client when the local demo solver produced this result. */
    demo?: boolean;
  };
}

/** Known backend warning codes (backend/src/solver/solve.ts). */
export type SolveWarningCode =
  | "NO_OVERLAP"
  | "CAP_EXCEEDED"
  | "OUTLIER"
  | "FEW_CANDIDATES"
  | "PROVIDER_DEGRADED"
  | "NEED_MORE_PARTICIPANTS"
  | "DEMO_ESTIMATES"
  | "BACKEND_ERROR"
  | "NO_FEASIBLE_POINT";

/** P0 scope: areas & stations only (venues are P1). */
export const P0_INCLUDE_VENUES = false;

/** True when a live (non-demo) result contains any estimated travel time. */
export function resultIsEstimated(r: SolveResult | null | undefined): boolean {
  if (!r || r.meta?.demo) return false;
  if (r.meta?.degraded) return true;
  if (Object.values(r.meta?.providers ?? {}).some((v) => String(v).includes("estimated"))) return true;
  if (r.candidates.some((c) => c.times?.some((t) => t.source === "estimated"))) return true;
  if (r.isochrones.some((i) => i.source === "estimated")) return true;
  return r.warnings.some((w) => w.code === "PROVIDER_DEGRADED");
}

// ---- Sessions ----

export interface SessionInfo {
  title?: string | null;
  objective: Objective;
  departureTime?: string | null;
  status: SessionStatus | string;
  confirmedVenueId?: string | null;
}

export interface CreateSessionRequest {
  title?: string | null;
  departureTime?: string | null;
  objective?: Objective;
  participants: Array<Pick<Participant, "name" | "location" | "mode">>;
}

export interface CreateSessionResponse {
  slug: string;
  shareUrl: string;
  hostToken?: string;
  version: number;
  session: SessionInfo;
  participants: Array<Participant & { editToken?: string }>;
}

export interface GetSessionResponse {
  slug: string;
  version: number;
  session: SessionInfo;
  participants: Participant[];
  result: SolveResult | null;
}

export type ParticipantPatchOp =
  | { op: "add"; participant: Pick<Participant, "name" | "location" | "mode"> }
  | { op: "update"; id: string; editToken?: string; patch: Partial<Pick<Participant, "name" | "location" | "mode">> }
  | { op: "remove"; id: string; editToken?: string };

export interface PatchParticipantsResponse {
  version: number;
  participants: Participant[];
  result: SolveResult | null;
  issued?: { participantId: string; editToken: string };
}

export interface PatchSessionRequest {
  objective?: Objective;
  departureTime?: string | null;
  title?: string | null;
  status?: SessionStatus;
  confirmedVenueId?: string | null;
}

// ---- Solve ----

export interface SolveRequest {
  participants: Array<{ id: string; location: LatLon; mode: Mode }>;
  objective?: Objective;
  departureTime?: string | null;
  includeVenues?: boolean;
  categories?: VenueCategory[];
  maxResults?: number;
}

// ---- Geocode ----

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  type?: string;
  source?: string;
}

export interface GeocodeResponse {
  results: GeocodeResult[];
}

// ---- Venues ----

export interface Venue {
  id: string;
  name: string;
  category: VenueCategory;
  lat: number;
  lon: number;
  openingHours?: string;
  openNow?: boolean;
  tags?: Record<string, string>;
}

export interface VenuesResponse {
  venues: Venue[];
  attribution?: string;
}

export type AnyGeometry = Geometry;
