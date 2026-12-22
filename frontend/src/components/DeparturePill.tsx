import { useEffect, useRef, useState } from "react";
import { formatLondon, formatLondonCompact, isoToLondonInput, londonInputToIso } from "../lib/londonTime";

interface Props {
  /** UTC ISO instant, or null for "Leave now". */
  value: string | null;
  onChange: (iso: string | null) => void;
  compact?: boolean;
}

/** Compact "Leave now" / custom departure-time pill (design-spec v0.2). Times are Europe/London. */
export default function DeparturePill({ value, onChange, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const openPicker = () => {
    setDraft(isoToLondonInput(value ?? new Date(Date.now() + 60 * 60000).toISOString()));
    setOpen((o) => !o);
  };

  // Mobile top bar (compact): short "Wed 18:30" so the bar never clips.
  const label = value ? (compact ? formatLondonCompact(value) : formatLondon(value)) : compact ? "Now" : "Leave now";

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={openPicker}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Departure time: ${value ? formatLondon(value) + " (London time)" : "Leave now"}. Change`}
        data-testid="departure-pill"
        className={`tabular inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold ${
          value ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-700"
        } hover:bg-slate-50`}
      >
        <span aria-hidden>🕒</span>
        <span>{label}</span>
        <span aria-hidden className="text-[9px] opacity-60">▼</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Choose departure time"
          className="absolute left-0 top-10 z-40 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-xl"
        >
          <div className="mb-2 text-xs font-semibold text-slate-600">Departure time (London)</div>
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={`mb-2 h-10 w-full rounded-lg border text-sm font-semibold ${
              !value ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            Leave now
          </button>
          <input
            type="datetime-local"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 px-2 text-base text-slate-900"
            aria-label="Custom departure date and time (London)"
            data-testid="departure-input"
          />
          <button
            type="button"
            disabled={!draft}
            onClick={() => {
              const iso = londonInputToIso(draft);
              if (iso) onChange(iso);
              setOpen(false);
            }}
            className="mt-2 h-10 w-full rounded-lg bg-indigo-600 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            Set departure time
          </button>
        </div>
      )}
    </div>
  );
}
