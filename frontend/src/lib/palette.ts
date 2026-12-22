import type { Mode, VenueCategory } from "../types/meetup";

/** Participant palette from docs/design-spec.md §4, extended with two extra hues for groups of 7–8. */
export const PARTICIPANT_COLORS = [
  "#4F46E5", // Indigo
  "#0D9488", // Teal
  "#D97706", // Amber
  "#E11D48", // Rose
  "#7C3AED", // Violet
  "#0284C7", // Sky
  "#65A30D", // Lime (extension)
  "#DB2777", // Pink (extension)
];

export const FAIR_ZONE_COLOR = "#059669"; // emerald

export function participantColor(index: number): string {
  return PARTICIPANT_COLORS[index % PARTICIPANT_COLORS.length];
}

export const MODE_LABEL: Record<Mode, string> = {
  transit: "Transit",
  cycling: "Cycle",
  driving: "Drive",
  walking: "Walk",
};

export const MODE_LONG_LABEL: Record<Mode, string> = {
  transit: "Public transport",
  cycling: "Cycling",
  driving: "Driving",
  walking: "Walking",
};

export const MODE_EMOJI: Record<Mode, string> = {
  transit: "🚇",
  cycling: "🚲",
  driving: "🚗",
  walking: "🚶",
};

export const CATEGORY_LABEL: Record<VenueCategory, string> = {
  pub: "Pub",
  bar: "Bar",
  cafe: "Cafe",
  restaurant: "Restaurant",
  park: "Park",
  other: "Place",
};

export const CATEGORY_EMOJI: Record<VenueCategory, string> = {
  pub: "🍺",
  bar: "🍸",
  cafe: "☕",
  restaurant: "🍽️",
  park: "🌳",
  other: "📍",
};

export function initials(name: string | undefined, index: number): string {
  const n = (name ?? "").trim();
  if (!n) return String(index + 1);
  const parts = n.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return n[0].toUpperCase();
}

export function displayName(name: string | undefined, index: number): string {
  return (name ?? "").trim() || `Person ${index + 1}`;
}
