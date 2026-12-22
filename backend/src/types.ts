// Shared API types — mirror frontend/src/types/meetup.ts and docs/routing-and-backend-architecture.md §4.3.
import type { Feature, Polygon, MultiPolygon, FeatureCollection } from "geojson";

export type Mode = "transit" | "cycling" | "driving" | "walking";
export type Objective = "fair" | "fastest";
export type VenueCategory = "pub" | "bar" | "cafe" | "restaurant" | "park" | "other";
export type SessionStatus = "planning" | "confirmed";
/** Where a travel time came from. "estimated" = local fallback model (flagged degraded). */
export type TimeSource = "valhalla" | "ors" | "tfl" | "estimated";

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

export interface PersonTime {
  participantId: string;
  mode: Mode;
  minutes: number | null;
  reachable: boolean;
  note?: string;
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
  score: number;
  times: PersonTime[];
  summary: { minMinutes: number; maxMinutes: number; spreadMinutes: number; avgMinutes: number };
  directions: DirectionsLink[];
  address?: string;
  areaId?: string;
  /** Human fairness string, e.g. "Everyone within 18–24 min". */
  fairnessSummary?: string;
}

export type AreaGeometry = Polygon | MultiPolygon;

export interface FairZoneFeature extends Feature<AreaGeometry> {
  properties: { bandMinutes: number; [key: string]: unknown };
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
    providers?: Record<string, string>;
    degraded?: boolean;
    fairnessSummary?: string;
    bandMinutes?: number;
    departureTime?: string;
    demo?: boolean;
  };
}

export interface SessionInfo {
  title?: string | null;
  objective: Objective;
  departureTime?: string | null;
  status: SessionStatus | string;
  confirmedVenueId?: string | null;
}
