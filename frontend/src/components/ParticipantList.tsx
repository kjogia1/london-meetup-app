import { useState } from "react";
import type { Mode, Participant } from "../types/meetup";
import { displayName, initials, MODE_EMOJI, participantColor } from "../lib/palette";
import ModePicker from "./ModePicker";
import ParticipantForm from "./ParticipantForm";

interface Props {
  participants: Participant[];
  onUpdate: (id: string, patch: Partial<Pick<Participant, "name" | "location" | "mode">>) => void;
  onRemove: (id: string) => void;
}

export function Avatar({ p, index, size = 32 }: { p: Participant; index: number; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white font-bold text-white shadow-sm"
      style={{ background: participantColor(index), width: size, height: size, fontSize: size * 0.4 }}
      aria-hidden
    >
      {initials(p.name, index)}
    </span>
  );
}

export default function ParticipantList({ participants, onUpdate, onRemove }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [modeFor, setModeFor] = useState<string | null>(null);

  if (!participants.length) return null;
  return (
    <ul className="divide-y divide-slate-100">
      {participants.map((p, i) => (
        <li key={p.id} className="py-2">
          {editing === p.id ? (
            <div className="rounded-xl bg-slate-50 p-3">
              <ParticipantForm
                initial={p}
                submitLabel="Save"
                onCancel={() => setEditing(null)}
                onSubmit={(v) => {
                  onUpdate(p.id, { name: v.name ?? "", location: v.location, mode: v.mode });
                  setEditing(null);
                }}
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <Avatar p={p} index={i} />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(p.id)} aria-label={`Edit ${displayName(p.name, i)}`}>
                  <div className="truncate text-sm font-semibold text-slate-900">{displayName(p.name, i)}</div>
                  <div className="truncate text-xs text-slate-500">{p.location.label}</div>
                </button>
                <button
                  type="button"
                  onClick={() => setModeFor(modeFor === p.id ? null : p.id)}
                  className="flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-2 text-sm text-slate-700 hover:bg-slate-100"
                  aria-label={`Change travel mode for ${displayName(p.name, i)}`}
                  aria-expanded={modeFor === p.id}
                >
                  <span aria-hidden>{MODE_EMOJI[p.mode]}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(p.id)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                  aria-label={`Edit ${displayName(p.name, i)}`}
                >
                  ✎
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(p.id)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label={`Remove ${displayName(p.name, i)}`}
                >
                  ✕
                </button>
              </div>
              {modeFor === p.id && (
                <div className="mt-2 pl-11">
                  <ModePicker
                    compact
                    value={p.mode}
                    onChange={(m: Mode) => {
                      onUpdate(p.id, { mode: m });
                      setModeFor(null);
                    }}
                  />
                </div>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
