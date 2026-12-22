export type CategoryFilter = "all" | "areas" | "pubs" | "cafes" | "restaurants" | "parks";

export const CATEGORY_CHIPS: Array<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "areas", label: "Areas" },
  { id: "pubs", label: "Pubs & Bars" },
  { id: "cafes", label: "Cafes" },
  { id: "restaurants", label: "Restaurants" },
  { id: "parks", label: "Parks" },
];

export default function CategoryChips({ value, onChange, counts }: { value: CategoryFilter; onChange: (c: CategoryFilter) => void; counts?: Partial<Record<CategoryFilter, number>> }) {
  return (
    <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-2" role="tablist" aria-label="Filter meeting spots">
      {CATEGORY_CHIPS.map((c) => {
        const sel = c.id === value;
        const n = counts?.[c.id];
        if (c.id !== "all" && n === 0) return null;
        return (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={sel}
            onClick={() => onChange(c.id)}
            className={`h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium ${
              sel ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {c.label}
            {typeof n === "number" && n > 0 && <span className={`tabular ml-1.5 text-xs ${sel ? "text-slate-300" : "text-slate-400"}`}>{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
