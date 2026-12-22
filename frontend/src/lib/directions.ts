import type { DirectionsLink, LatLon, Mode, Participant } from "../types/meetup";

const GOOGLE_MODE: Record<Mode, string> = {
  transit: "transit",
  cycling: "bicycling",
  driving: "driving",
  walking: "walking",
};
const APPLE_FLAG: Record<Mode, string> = { transit: "r", cycling: "w", driving: "d", walking: "w" };
const CITYMAPPER_MODE: Record<Mode, string> = {
  transit: "transit",
  cycling: "bike",
  driving: "drive",
  walking: "walk",
};

const c = (p: LatLon) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;

export function googleDirectionsUrl(from: LatLon, to: LatLon, mode: Mode): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${c(from)}&destination=${c(to)}&travelmode=${GOOGLE_MODE[mode]}`;
}

export function appleDirectionsUrl(from: LatLon, to: LatLon, mode: Mode): string {
  return `https://maps.apple.com/?saddr=${c(from)}&daddr=${c(to)}&dirflg=${APPLE_FLAG[mode]}`;
}

export function citymapperUrl(from: LatLon, to: LatLon, mode: Mode, name?: string): string {
  const end = `${c(to)}${name ? `&endname=${encodeURIComponent(name)}` : ""}`;
  return `https://citymapper.com/directions?startcoord=${c(from)}&endcoord=${end}&${CITYMAPPER_MODE[mode]}=1`;
}

export function buildDirections(participants: Participant[], dest: LatLon, name?: string): DirectionsLink[] {
  return participants.map((p) => ({
    participantId: p.id,
    google: googleDirectionsUrl(p.location, dest, p.mode),
    apple: appleDirectionsUrl(p.location, dest, p.mode),
    citymapper: citymapperUrl(p.location, dest, p.mode, name),
  }));
}
