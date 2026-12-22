import { useEffect, useState } from "react";
import type { Mode, Participant, ParticipantLocation } from "../types/meetup";
import LocationInput from "./LocationInput";
import ModePicker from "./ModePicker";

const NAME_KEY = "meetup.myName";

export function rememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}
function rememberName(n: string) {
  try {
    if (n.trim()) localStorage.setItem(NAME_KEY, n.trim());
  } catch {
    /* ignore */
  }
}

interface Props {
  initial?: Participant;
  submitLabel: string;
  onSubmit: (v: { name?: string; location: ParticipantLocation; mode: Mode }) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}

export default function ParticipantForm({ initial, submitLabel, onSubmit, onCancel, autoFocus }: Props) {
  const [name, setName] = useState(initial?.name ?? rememberedName());
  const [location, setLocation] = useState<ParticipantLocation | null>(initial?.location ?? null);
  const [mode, setMode] = useState<Mode>(initial?.mode ?? "transit");

  useEffect(() => {
    if (initial) {
      setName(initial.name ?? "");
      setLocation(initial.location);
      setMode(initial.mode);
    }
  }, [initial]);

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!location) return;
        rememberName(name);
        onSubmit({ name: name.trim() || undefined, location, mode });
        if (!initial) {
          setLocation(null);
        }
      }}
    >
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="pf-name">
          Name <span className="font-normal">(optional)</span>
        </label>
        <input
          id="pf-name"
          type="text"
          maxLength={24}
          autoComplete="given-name"
          className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          placeholder="e.g. Kavit"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-500">Starting point</span>
        <LocationInput value={location} onChange={setLocation} autoFocus={autoFocus} />
      </div>
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-500">Getting there by</span>
        <ModePicker value={mode} onChange={setMode} />
      </div>
      <div className="flex gap-2 pt-1">
        {onCancel && (
          <button type="button" onClick={onCancel} className="h-12 flex-1 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50">
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!location}
          className="h-12 flex-[2] rounded-xl bg-indigo-600 font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
