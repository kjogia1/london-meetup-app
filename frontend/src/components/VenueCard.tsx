import type { MeetingCandidate, Participant } from "../types/meetup";
import { CATEGORY_EMOJI, CATEGORY_LABEL, displayName, initials, MODE_EMOJI, participantColor } from "../lib/palette";
import { appleDirectionsUrl, googleDirectionsUrl } from "../lib/directions";

export function fairnessLabel(c: MeetingCandidate): { text: string; tone: "good" | "ok" | "poor" } {
  const s = c.summary.spreadMinutes;
  if (s <= 5) return { text: "Very fair", tone: "good" };
  if (s <= 10) return { text: "Fair", tone: "ok" };
  return { text: "Uneven", tone: "poor" };
}

interface Props {
  candidate: MeetingCandidate;
  rank: number;
  participants: Participant[];
  selected: boolean;
  votes: number;
  voted: boolean;
  confirmed: boolean;
  onSelect: () => void;
  onVote: () => void;
  onConfirm: () => void;
  /** P1 group voting & lock-in. Hidden in P0 (areas & stations only). */
  showVoting?: boolean;
}

export function TimePills({ c, participants }: { c: MeetingCandidate; participants: Participant[] }) {
  const idx = new Map(participants.map((p, i) => [p.id, i]));
  return (
    <div className="flex flex-wrap gap-1.5">
      {c.times.map((t) => {
        const i = idx.get(t.participantId) ?? 0;
        const p = participants[i];
        const color = participantColor(i);
        return (
          <span
            key={t.participantId}
            className="tabular inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-semibold"
            style={{ borderColor: color + "55", background: color + "14", color }}
            title={`${displayName(p?.name, i)}: ${t.minutes !== null ? Math.round(t.minutes) : "?"} min by ${t.mode}${t.source === "estimated" ? " (estimated)" : t.source === "tfl" ? " (live TfL)" : ""}`}
          >
            <span>{initials(p?.name, i)}</span>
            <span>{t.reachable && t.minutes !== null ? `${Math.round(t.minutes)}m` : "n/a"}</span>
            <span aria-hidden>{MODE_EMOJI[t.mode]}</span>
            {t.source === "estimated" && (
              <span className="text-[10px] font-bold opacity-80" aria-label="estimated">
                ~
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

export function DirectionsButtons({ c, participants, meId }: { c: MeetingCandidate; participants: Participant[]; meId?: string }) {
  // Show a link per participant; compact list.
  return (
    <ul className="space-y-1.5">
      {participants.map((p, i) => {
        const d = c.directions?.find((x) => x.participantId === p.id);
        const google = d?.google ?? googleDirectionsUrl(p.location, c, p.mode);
        const apple = d?.apple ?? appleDirectionsUrl(p.location, c, p.mode);
        return (
          <li key={p.id} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: participantColor(i) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-slate-700">
              {displayName(p.name, i)}
              {meId === p.id ? " (you)" : ""} <span aria-hidden>{MODE_EMOJI[p.mode]}</span>
            </span>
            <a
              href={google}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Google Maps
            </a>
            <a
              href={apple}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Apple Maps
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default function VenueCard({ candidate: c, rank, participants, selected, votes, voted, confirmed, onSelect, onVote, onConfirm, showVoting = true }: Props) {
  const fair = fairnessLabel(c);
  const tone = fair.tone === "good" ? "bg-emerald-50 text-emerald-700" : fair.tone === "ok" ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700";
  const kindLabel = c.kind === "venue" && c.category ? `${CATEGORY_EMOJI[c.category]} ${CATEGORY_LABEL[c.category]}` : c.kind === "station" ? "🚉 Station area" : "📍 Meeting area";

  return (
    <article
      className={`rounded-2xl border p-3 transition ${selected ? "border-emerald-500 bg-emerald-50/40 shadow-sm" : "border-slate-200 bg-white"}`}
      aria-current={selected ? "true" : undefined}
      data-candidate={c.id}
    >
      <button type="button" onClick={onSelect} className="flex w-full items-start gap-3 text-left">
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            selected ? "bg-emerald-600 text-white" : c.kind === "venue" ? "bg-slate-900 text-white" : "border-2 border-slate-900 bg-white text-slate-900"
          }`}
        >
          {rank}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold text-slate-900">{c.name}</span>
            {confirmed && <span className="whitespace-nowrap rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">Locked in</span>}
          </span>
          <span className="block truncate text-xs text-slate-500">
            {kindLabel}
            {c.address ? ` · ${c.address}` : ""}
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          <span className="block text-sm font-semibold text-slate-900">
            {Math.round(c.summary.minMinutes)}–{Math.round(c.summary.maxMinutes)} min
          </span>
          <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
            {Math.round(c.summary.spreadMinutes)} min spread · {fair.text}
          </span>
        </span>
      </button>

      <div className="mt-2.5 pl-11">
        <TimePills c={c} participants={participants} />
      </div>

      {showVoting && (
      <div className="mt-3 flex items-center gap-2 pl-11">
        <button
          type="button"
          onClick={onVote}
          aria-pressed={voted}
          className={`tabular inline-flex h-10 items-center gap-1 rounded-lg border px-3 text-sm font-semibold ${
            voted ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          👍 {votes > 0 ? votes : "Vote"}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`inline-flex h-10 flex-1 items-center justify-center rounded-lg px-3 text-sm font-semibold ${
            confirmed ? "border border-slate-300 bg-white text-slate-700" : "bg-slate-900 text-white hover:bg-slate-800"
          }`}
        >
          {confirmed ? "Unlock" : "Set as meeting spot"}
        </button>
      </div>
      )}

      {selected && (
        <div className="mt-3 rounded-xl bg-slate-50 p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Directions</div>
          <DirectionsButtons c={c} participants={participants} />
        </div>
      )}
    </article>
  );
}
