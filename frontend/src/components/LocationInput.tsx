import { useEffect, useId, useRef, useState } from "react";
import { geocode, reverseGeocode } from "../api/client";
import type { GeocodeResult, LatLon, ParticipantLocation } from "../types/meetup";
import { LONDON_QUICK_PICKS } from "../demo/londonData";

interface Props {
  value: ParticipantLocation | null;
  onChange: (loc: ParticipantLocation | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  showQuickPicks?: boolean;
}

const LONDON_BIAS: LatLon = { lat: 51.5074, lon: -0.1278 };

export default function LocationInput({ value, onChange, placeholder = "Search address, postcode or station", autoFocus, showQuickPicks = true }: Props) {
  const [query, setQuery] = useState(value?.label ?? "");
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const skipSearch = useRef(false);

  useEffect(() => {
    setQuery(value?.label ?? "");
    skipSearch.current = true;
  }, [value]);

  // Debounced autocomplete: ~300 ms after typing stops, min 3 chars (backend §5.2).
  useEffect(() => {
    if (skipSearch.current) {
      skipSearch.current = false;
      return;
    }
    const q = query.trim();
    if (q.length < 3) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBusy(true);
      setError(null);
      try {
        const r = await geocode(q, { limit: 6, bias: LONDON_BIAS, signal: ctrl.signal });
        if (!ctrl.signal.aborted) {
          setResults(r);
          setOpen(true);
          setActive(-1);
        }
      } catch {
        if (!ctrl.signal.aborted) setError("Search unavailable right now. Try again.");
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const pick = (r: GeocodeResult) => {
    skipSearch.current = true;
    setQuery(r.label);
    setOpen(false);
    setResults([]);
    onChange({ lat: r.lat, lon: r.lon, label: r.label });
  };

  const useMyLocation = () => {
    if (!("geolocation" in navigator)) {
      setError("Location isn't available in this browser.");
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        const label = await reverseGeocode(p);
        skipSearch.current = true;
        setQuery(label);
        onChange({ ...p, label, precision: "exact" });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setError(err.code === err.PERMISSION_DENIED ? "Location permission denied. Search instead." : "Couldn't get your location. Search instead.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || !results.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(results[Math.max(0, active)]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden>
            ⌕
          </span>
          <input
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            enterKeyHint="search"
            autoFocus={autoFocus}
            className={`h-11 w-full rounded-xl border bg-white pl-8 pr-9 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 ${value ? "border-slate-300" : "border-slate-300"}`}
            placeholder={placeholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (value) onChange(null);
            }}
            onFocus={() => results.length && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKeyDown}
            aria-label="Starting location"
          />
          {busy && <span className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" aria-label="Searching" />}
          {!busy && value && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-600" aria-label="Location set">
              ✓
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={useMyLocation}
          disabled={locating}
          className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          aria-label="Use my location"
          title="Use my location"
        >
          {locating ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" /> : <span aria-hidden>◎</span>}
          <span className="hidden sm:inline">My location</span>
        </button>
      </div>
      {open && results.length > 0 && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {results.map((r, i) => (
            <li key={`${r.lat},${r.lon},${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-indigo-50 ${i === active ? "bg-indigo-50" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
              >
                <span aria-hidden className="text-slate-400">
                  {r.type === "station" ? "🚉" : "📍"}
                </span>
                <span className="truncate">{r.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !busy && query.trim().length >= 3 && results.length === 0 && !error && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-500 shadow-lg">No places found</div>
      )}
      {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
      {showQuickPicks && !value && (
        <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
          {LONDON_QUICK_PICKS.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => pick({ ...q, label: `${q.label}, London` })}
              className="h-8 shrink-0 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
