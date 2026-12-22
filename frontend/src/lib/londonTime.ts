// Departure-time helpers. The backend interprets offset-less ISO strings in its own zone and
// returns UTC instants; we treat the picker value as Europe/London wall-clock time and always
// send an unambiguous UTC ISO-8601 instant.
const TZ = "Europe/London";

function partsIn(d: Date) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute };
}

/** Offset of Europe/London from UTC (ms) at instant d. */
function offsetMs(d: Date): number {
  const p = partsIn(d);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(d.getTime() / 60000) * 60000;
}

/** "YYYY-MM-DDTHH:mm" read as London local time -> UTC ISO string (or null if invalid). */
export function londonInputToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = wall - offsetMs(new Date(wall));
  t = wall - offsetMs(new Date(t));
  return new Date(t).toISOString();
}

/** UTC ISO -> "YYYY-MM-DDTHH:mm" in London local time (for <input type="datetime-local">). */
export function isoToLondonInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = partsIn(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/** Short London-local label, e.g. "Wed 23 Dec, 18:30". */
export function formatLondon(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(d)
    .replace(",", "");
}

/** Compact London-local label for tight mobile bars, e.g. "Wed 18:30". */
export function formatLondonCompact(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short" }).format(d);
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return `${wd} ${hm}`;
}

/** Round any decimal numbers inside backend-supplied label strings (e.g. "28.3–32.1 min"). */
export function roundDecimalsInText(s: string): string {
  return s.replace(/\d+\.\d+/g, (m) => String(Math.round(Number(m))));
}
