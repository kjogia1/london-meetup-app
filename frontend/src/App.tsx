import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import BottomSheet, { snapHeights, useIsDesktop, useViewportHeight, type Snap } from "./components/BottomSheet";
import ParticipantForm from "./components/ParticipantForm";
import ParticipantList, { Avatar } from "./components/ParticipantList";
import CategoryChips, { type CategoryFilter } from "./components/CategoryChips";
import VenueCard, { DirectionsButtons } from "./components/VenueCard";
import ShareButton from "./components/ShareButton";
import DeparturePill from "./components/DeparturePill";
import { roundDecimalsInText } from "./lib/londonTime";
import { resultIsEstimated } from "./types/meetup";
import { MAX_PARTICIPANTS, useMeetup } from "./hooks/useMeetup";
import type { MeetingCandidate } from "./types/meetup";
import { LONDON_DEMO } from "./demo/londonData";

const MapView = lazy(() => import("./components/MapView"));

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<MeetupPage />} />
      <Route path="/s/:roomId" element={<MeetupPage />} />
      <Route path="/m/:roomId" element={<MeetupPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function matchesFilter(c: MeetingCandidate, f: CategoryFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "areas":
      return c.kind !== "venue";
    case "pubs":
      return c.category === "pub" || c.category === "bar";
    case "cafes":
      return c.category === "cafe";
    case "restaurants":
      return c.category === "restaurant";
    case "parks":
      return c.category === "park";
  }
}

/** P0: areas & stations only. Flip to true to re-enable the P1 venue chips, venue cards and voting/lock-in. */
const P1_VENUES_ENABLED = false;

function votesKey(room: string) {
  return `meetup.votes.${room}`;
}

function MeetupPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const m = useMeetup(roomId, navigate);
  const isDesktop = useIsDesktop();
  const vh = useViewportHeight();

  const [snap, setSnap] = useState<Snap>("half");
  const [showIso, setShowIso] = useState(true);
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null);
  // Guests opening a shared link see the "add your starting point" form straight away.
  const [adding, setAdding] = useState(!!roomId);
  const [toast, setToast] = useState<string | null>(null);
  const [votes, setVotes] = useState<Record<string, boolean>>({});
  const autoSnapDone = useRef(false);

  const n = m.participants.length;
  const room = roomId ?? "draft";

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  // votes (local, lightweight)
  useEffect(() => {
    try {
      setVotes(JSON.parse(localStorage.getItem(votesKey(room)) ?? "{}"));
    } catch {
      setVotes({});
    }
  }, [room]);
  const toggleVote = (id: string) => {
    setVotes((v) => {
      const next = { ...v, [id]: !v[id] };
      try {
        localStorage.setItem(votesKey(room), JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // After ≥2 people join, default to Half (design spec §3)
  useEffect(() => {
    if (n >= 2 && !autoSnapDone.current) {
      autoSnapDone.current = true;
      setSnap("half");
    }
  }, [n]);

  const counts = useMemo(() => {
    const c: Partial<Record<CategoryFilter, number>> = {};
    for (const f of ["areas", "pubs", "cafes", "restaurants", "parks"] as CategoryFilter[]) c[f] = m.candidates.filter((x) => matchesFilter(x, f)).length;
    return c;
  }, [m.candidates]);

  const filtered = useMemo(
    () => (P1_VENUES_ENABLED ? m.candidates.filter((c) => matchesFilter(c, filter)) : m.candidates.filter((c) => c.kind !== "venue")),
    [m.candidates, filter],
  );
  // "All" leads with the distinct meeting areas, then venues by rank (PRD: top 3–5 distinct areas).
  const visible = useMemo(() => {
    if (!P1_VENUES_ENABLED) return filtered.filter((c) => c.kind !== "venue").slice(0, 5);
    if (filter !== "all") return filtered.slice(0, 10);
    const areas = filtered.filter((c) => c.kind !== "venue").slice(0, 5);
    const venues = filtered.filter((c) => c.kind === "venue").slice(0, 10);
    return [...areas, ...venues].sort((x, y) => x.score - y.score);
  }, [filtered, filter]);

  const rankOf = useCallback((id: string) => visible.findIndex((c) => c.id === id) + 1, [visible]);

  const selectCandidate = (id: string) => {
    setSelectedId(id);
    const c = m.candidates.find((x) => x.id === id);
    if (c) setFocus({ lat: c.lat, lon: c.lon, key: Date.now() });
    if (!isDesktop) setSnap("half");
  };

  const best = m.candidates[0] ?? null;
  const warnings = m.result?.warnings ?? [];
  const noOverlap = warnings.find((w) => w.code === "NO_OVERLAP");
  const noFeasible = warnings.find((w) => w.code === "NO_FEASIBLE_POINT");
  // PROVIDER_DEGRADED is conveyed by the "Estimated" badge instead of a separate banner.
  const otherWarnings = warnings.filter(
    (w) => !["NO_OVERLAP", "DEMO_ESTIMATES", "NEED_MORE_PARTICIPANTS", "NO_FEASIBLE_POINT", "PROVIDER_DEGRADED", "CAP_EXCEEDED"].includes(w.code),
  );
  const capExceeded = !noOverlap ? warnings.find((w) => w.code === "CAP_EXCEEDED") : undefined;
  const relaxed = !!noOverlap || m.result?.fairZone?.properties?.relaxed === true;
  const estimated = !m.demo && n >= 2 && resultIsEstimated(m.result);
  const liveResults = !m.demo && !!m.result && n >= 2 && m.candidates.length > 0;
  const usesTfl = liveResults && m.participants.some((p) => p.mode === "transit");

  const fairnessPill = (() => {
    if (n === 0) return null;
    if (n === 1) return "1 person · add at least 1 more or share the link";
    if (m.solving && !best) return "Finding the fair zone…";
    if (!best) return null;
    const band = m.result?.fairZone?.properties?.bandMinutes;
    if (relaxed) {
      const lbl = m.result?.fairZone?.properties?.label;
      return lbl ? roundDecimalsInText(lbl) : `Closest fair zone · ~${Math.round(best.summary.maxMinutes)} min each`;
    }
    return `Fair zone · ${Math.round(best.summary.minMinutes)}–${Math.round(best.summary.maxMinutes)} min each${band && band > best.summary.maxMinutes ? "" : ""}`;
  })();

  const heights = snapHeights(vh);
  const padding = isDesktop
    ? { top: 90, bottom: 40, left: 440, right: 60 }
    : { top: 130, bottom: heights[snap === "full" ? "half" : snap] + 20, left: 40, right: 40 };

  const inSession = !!roomId && m.kind !== "none";
  const full = n >= MAX_PARTICIPANTS;

  const ensureShareUrl = async () => {
    if (inSession) return m.getShareUrl();
    return m.createLink();
  };

  const summaryBlock = (
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold text-slate-900">
            {n >= 2
              ? filtered.length
                ? !P1_VENUES_ENABLED
                  ? `Top ${Math.min(filtered.length, 5)} areas & stations to meet`
                  : `${filtered.length} ${filter === "areas" ? "meeting areas" : "spots"}${filter === "all" ? " in & around the fair zone" : " · filtered"}`
                : m.solving
                  ? "Finding spots…"
                  : "No spots yet"
              : n === 1
                ? "Add at least 1 more person or share the link"
                : roomId
                  ? "Add your starting point"
                  : "Where should we meet?"}
          </div>
          <div className="truncate text-xs text-slate-500">
            {n} of {MAX_PARTICIPANTS} people{best && n >= 2 ? ` · Everyone within ${Math.round(best.summary.minMinutes)}–${Math.round(best.summary.maxMinutes)} min` : ""}
          </div>
        </div>
        {!isDesktop && (m.demo ? <DemoPill /> : estimated && <EstimatedPill />)}
      </div>
  );

  const sheetHeader = (
    <div className={`px-4 ${isDesktop ? "py-3" : "pb-2"}`}>
      {isDesktop && (
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">◎</span>
            <div>
              <div className="text-base font-bold leading-tight">Meetup</div>
              <div className="text-xs text-slate-500">{m.title || "Find a fair meeting spot"}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {m.demo ? <DemoPill /> : estimated && <EstimatedPill />}
            <ShareButton variant="icon" ensureUrl={ensureShareUrl} onDone={showToast} />
          </div>
        </div>
      )}
      {isDesktop && (
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Depart</span>
          <DeparturePill value={m.departureTime} onChange={m.setDepartureTime} />
        </div>
      )}
      {!isDesktop && summaryBlock}
    </div>
  );

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-slate-100">
      <Suspense fallback={<div className="absolute inset-0 animate-pulse bg-slate-200" />}>
        <MapView
          participants={m.participants}
          result={m.result}
          candidates={n >= 2 ? visible.slice(0, 8) : []}
          showIsochrones={showIso}
          selectedId={selectedId}
          onSelectCandidate={selectCandidate}
          padding={padding}
          focus={focus}
        />
      </Suspense>

      {/* Top floating bar */}
      <div
        className="pointer-events-none absolute right-0 top-0 z-10 flex flex-col gap-2 p-3"
        style={{ left: isDesktop ? 400 : 0, paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
      >
        {!isDesktop && (
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSnap(snap === "full" ? "half" : "full")}
              className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-white pl-3 pr-3 shadow-md ring-1 ring-slate-200"
              aria-label="Show people"
            >
              {(n === 0 || m.title) && <span className="truncate text-sm font-bold text-slate-900">{m.title || "Meetup"}</span>}
              <span className="flex -space-x-2">
                {m.participants.slice(0, 5).map((p, i) => (
                  <Avatar key={p.id} p={p} index={i} size={26} />
                ))}
              </span>
              {n > 5 && <span className="text-xs text-slate-500">+{n - 5}</span>}
            </button>
            <DeparturePill compact value={m.departureTime} onChange={m.setDepartureTime} />
            <button
              type="button"
              onClick={() => setShowIso((s) => !s)}
              aria-pressed={showIso}
              className={`flex h-11 items-center gap-1 rounded-full px-3 text-xs font-semibold shadow-md ring-1 ${
                showIso ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200"
              }`}
              aria-label={showIso ? "Hide isochrones" : "Show isochrones"}
            >
              ◔ <span className="hidden xs:inline">Isochrones</span>
            </button>
            <ShareButton variant="icon" ensureUrl={ensureShareUrl} onDone={showToast} />
          </div>
        )}
        {isDesktop && (
          <div className="pointer-events-auto flex justify-end">
            <button
              type="button"
              onClick={() => setShowIso((s) => !s)}
              aria-pressed={showIso}
              className={`flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold shadow-md ring-1 ${
                showIso ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200"
              }`}
            >
              ◔ Isochrones {showIso ? "on" : "off"}
            </button>
          </div>
        )}
        {fairnessPill && (
          <div className="pointer-events-auto flex justify-center">
            <div
              className={`tabular flex max-w-full items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-semibold shadow-md ring-1 ${
                relaxed ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-white text-slate-900 ring-slate-200"
              }`}
              role="status"
              aria-live="polite"
              data-testid="fairness-pill"
            >
              {m.solving && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600" aria-hidden />}
              <span className="truncate">{fairnessPill}</span>
            </div>
          </div>
        )}
      </div>

      {/* Confirmed banner */}
      {P1_VENUES_ENABLED && m.confirmed && (
        <div
          className="absolute z-10 px-3"
          style={{ left: isDesktop ? 400 : 0, right: 0, top: isDesktop ? 150 : 112 }}
        >
          <div className="mx-auto max-w-xl rounded-2xl bg-emerald-600 p-3 text-white shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-100">Meeting spot locked in</div>
                <div className="truncate font-semibold">{m.confirmed.name}</div>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <ShareButton variant="button" label="Share" getUrl={m.getShareUrl} onDone={showToast} />
                <button type="button" onClick={() => m.confirmCandidate(null)} className="h-10 rounded-lg bg-emerald-700 px-3 text-sm font-semibold hover:bg-emerald-800">
                  Change
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BottomSheet snap={snap} onSnapChange={setSnap} header={sheetHeader} isDesktop={isDesktop} resetKey={`${n >= 2 ? 2 : n}`}>
        {isDesktop && <div className="px-4 pb-1 pt-3">{summaryBlock}</div>}

        <div className="space-y-4 px-4 pb-6 pt-1">
          {m.loadingSession && (
            <div className="space-y-2" aria-busy="true" aria-label="Loading meetup">
              <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
              <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
            </div>
          )}

          {m.notFound && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <div className="font-semibold">This meetup link couldn't be loaded</div>
              <p className="mt-1">It may have expired, or it was created before sharing was set up. You can start a new meetup below.</p>
              <button type="button" onClick={() => navigate("/")} className="mt-2 h-10 rounded-lg bg-amber-600 px-3 font-semibold text-white">
                Start a new meetup
              </button>
            </div>
          )}

          {m.kind === "stateless" && n > 0 && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
              This link carries the meetup details. If you add or edit people, share the link again so everyone sees the update.
            </p>
          )}

          {/* People */}
          {!m.loadingSession && (
            <section aria-labelledby="people-h">
              <div className="flex items-center justify-between">
                <h2 id="people-h" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  People
                </h2>
                {n > 0 && !adding && !full && (
                  <button type="button" onClick={() => setAdding(true)} className="h-9 rounded-lg px-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50">
                    + Add another person
                  </button>
                )}
              </div>
              <ParticipantList participants={m.participants} onUpdate={m.updateParticipant} onRemove={m.removeParticipant} />

              {(n === 0 || adding) && !full && (
                <div className={n > 0 ? "mt-2 rounded-xl bg-slate-50 p-3" : "mt-1"}>
                  {n > 0 && <div className="mb-2 text-sm font-semibold text-slate-800">{roomId ? "Add your starting point" : "Add a person"}</div>}
                  <ParticipantForm
                    submitLabel={n === 0 ? (roomId ? "Join" : "Add me") : roomId ? "Join" : "Add person"}
                    onCancel={n > 0 ? () => setAdding(false) : undefined}
                    onSubmit={(v) => {
                      m.addParticipant(v);
                      setAdding(false);
                    }}
                  />
                </div>
              )}
              {full && <p className="mt-2 text-xs text-slate-500">This meetup is full ({MAX_PARTICIPANTS} people max).</p>}

              {n === 0 && (
                <div className="mt-3 flex flex-col gap-2">
                  {!roomId && (
                    <button
                      type="button"
                      onClick={() => m.createLink([])}
                      className="h-11 rounded-xl border border-indigo-200 bg-indigo-50 font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Create meetup link for friends to join
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => m.loadDemo(LONDON_DEMO)}
                    className="h-11 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                    data-testid="demo-preset"
                  >
                    Try a London demo · 3 people
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Share / create */}
          {n >= 1 && (
            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
              {!inSession ? (
                <>
                  <div className="mb-2 text-sm font-semibold text-slate-800">Invite friends to add themselves</div>
                  <ShareButton variant="primary" label="Create meetup link" ensureUrl={ensureShareUrl} onDone={showToast} />
                </>
              ) : (
                <>
                  <div className="mb-2 text-sm font-semibold text-slate-800">
                    {n < 2 ? "Share this link so others can add their starting point" : "Invite more people"}
                  </div>
                  <ShareButton variant="primary" ensureUrl={ensureShareUrl} onDone={showToast} />
                </>
              )}
            </section>
          )}

          {n === 1 && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3 text-sm text-indigo-900" data-testid="single-participant">
              <div className="font-semibold">Add at least 1 more person or share the link</div>
              <p className="mt-0.5 text-indigo-800">The shaded area shows roughly 20 minutes of travel from this starting point.</p>
            </div>
          )}

          {/* Results */}
          {n >= 2 && (
            <section aria-labelledby="spots-h" className="-mx-4">
              <div className="flex items-center justify-between px-4">
                <h2 id="spots-h" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {P1_VENUES_ENABLED ? "Meeting spots" : "Best areas & stations"}
                </h2>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold" role="radiogroup" aria-label="Fairness mode">
                  {(
                    [
                      ["fair", "Fairest"],
                      ["fastest", "Fastest overall"],
                    ] as const
                  ).map(([o, label]) => (
                    <button
                      key={o}
                      type="button"
                      role="radio"
                      aria-checked={m.objective === o}
                      onClick={() => m.setObjective(o)}
                      className={`h-8 rounded-md px-2.5 ${m.objective === o ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {P1_VENUES_ENABLED && <CategoryChips value={filter} onChange={setFilter} counts={counts} />}

              <div className="space-y-2 px-4">
                {((noOverlap || relaxed) || estimated) && (
                  <div
                    className="tabular rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs leading-snug text-amber-900"
                    role="status"
                    data-testid={(noOverlap || relaxed) ? "warning-no-overlap" : "estimated-banner"}
                  >
                    {(noOverlap || relaxed) && (
                      <span>
                        <span className="font-semibold">Closest fair zone (~{best ? Math.round(best.summary.maxMinutes) : "?"} min each).</span>{" "}
                        Widened compromise shown.
                      </span>
                    )}
                    {(noOverlap || relaxed) && estimated && " "}
                    {estimated && (
                      <span>
                        Some travel times are estimates
                        {estimatedNames(m) ? ` (for ${estimatedNames(m)})` : ""}.
                      </span>
                    )}
                  </div>
                )}
                {noFeasible && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                    <div className="font-semibold">No feasible meeting point</div>
                    <p className="mt-0.5">{noFeasible.message}</p>
                  </div>
                )}
                {capExceeded && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs leading-snug text-amber-900" role="status">
                    {roundDecimalsInText(capExceeded.message)}
                  </div>
                )}
                {otherWarnings.map((w) => (
                  <div key={w.code} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                    {roundDecimalsInText(w.message)}
                  </div>
                ))}
                {m.solveError && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                    <span>{m.solveError}</span>
                    <button type="button" onClick={m.retry} className="h-9 shrink-0 rounded-lg bg-rose-600 px-3 font-semibold text-white">
                      Retry
                    </button>
                  </div>
                )}

                {m.solving && m.candidates.length === 0 && (
                  <div className="space-y-2" aria-busy="true">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-100" />
                    ))}
                  </div>
                )}

                {visible.map((c) => (
                  <VenueCard
                    key={c.id}
                    candidate={c}
                    rank={rankOf(c.id)}
                    participants={m.participants}
                    selected={selectedId === c.id}
                    showVoting={P1_VENUES_ENABLED}
                    votes={votes[c.id] ? 1 : 0}
                    voted={!!votes[c.id]}
                    confirmed={P1_VENUES_ENABLED && m.confirmedId === c.id}
                    onSelect={() => selectCandidate(c.id)}
                    onVote={() => toggleVote(c.id)}
                    onConfirm={() => m.confirmCandidate(m.confirmedId === c.id ? null : c.id)}
                  />
                ))}

                {!m.solving && m.candidates.length > 0 && visible.length === 0 && (
                  <p className="py-4 text-center text-sm text-slate-500">No spots in this category. Try “All”.</p>
                )}

                {P1_VENUES_ENABLED && m.confirmed && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-700">Directions to {m.confirmed.name}</div>
                    <DirectionsButtons c={m.confirmed} participants={m.participants} />
                  </div>
                )}

                {m.demo && m.candidates.length > 0 && (
                  <p className="pt-1 text-center text-[11px] text-slate-400">Demo mode: travel times are estimates until the routing backend is connected.</p>
                )}
              </div>
            </section>
          )}

          <footer className="pt-2 text-center text-[11px] text-slate-400">
            Map © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OpenStreetMap</a> contributors · ©{" "}
            <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer" className="underline">CARTO</a> · Search by Photon
            {usesTfl && (
              <>
                {" · "}
                <a href="https://tfl.gov.uk/info-for/open-data-users/" target="_blank" rel="noopener noreferrer" className="underline" data-testid="tfl-attribution">
                  Powered by TfL Open Data
                </a>
              </>
            )}
          </footer>
        </div>
      </BottomSheet>

      {toast && (
        <div
          className="pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-lg"
          style={{ bottom: isDesktop ? 24 : heights[snap] + 16 }}
          role="status"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

function EstimatedPill() {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-amber-800"
      title="Some travel times come from an estimate (live street routing unavailable), not live routing."
      data-testid="estimated-pill"
    >
      Estimated
    </span>
  );
}

/** Names of participants whose legs are estimated, for the banner. */
function estimatedNames(m: { participants: { id: string; name?: string }[]; result: { candidates: { times: { participantId: string; source?: string }[] }[] } | null }): string {
  const ids = new Set<string>();
  for (const c of m.result?.candidates ?? []) for (const t of c.times) if (t.source === "estimated") ids.add(t.participantId);
  return m.participants
    .map((p, i) => (ids.has(p.id) ? p.name?.trim() || `Person ${i + 1}` : null))
    .filter(Boolean)
    .join(", ");
}

function DemoPill() {
  return (
    <span
      className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
      title="The routing backend isn't reachable, so results come from a local estimate."
      data-testid="demo-pill"
    >
      Demo mode
    </span>
  );
}
