import { MVP_MODES, type Mode } from "../types/meetup";
import { MODE_EMOJI, MODE_LABEL } from "../lib/palette";

export default function ModePicker({ value, onChange, compact }: { value: Mode; onChange: (m: Mode) => void; compact?: boolean }) {
  return (
    <div className={`inline-flex w-full rounded-xl bg-slate-100 p-1`} role="radiogroup" aria-label="Travel mode">
      {MVP_MODES.map((m) => {
        const selected = m === value;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(m)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-lg font-medium transition ${compact ? "h-9 text-xs" : "h-10 text-sm"} ${
              selected ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span aria-hidden>{MODE_EMOJI[m]}</span>
            {MODE_LABEL[m]}
          </button>
        );
      })}
    </div>
  );
}
