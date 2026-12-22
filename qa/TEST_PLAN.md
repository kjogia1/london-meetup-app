# Meetup App — QA & Release Test Plan (London & Greater London)

**Owner:** QA & Release Engineer
**Date:** 22 Dec 2026 (Europe/London)
**Launch scope (Kavit):** London and Greater London (TfL Zones 1–6 and the outer London boroughs).
**Inputs reviewed:** `PRD.md` (v0.2, MVP scope locked), `docs/design-spec.md` (v1), `docs/routing-and-backend-architecture.md`, and the in-progress `frontend/` scaffold.
**Benchmark fixtures:** `qa/fixtures/london-benchmarks.json` (12 scenarios, schema v1.0).

> **Public deployment requires Kavit's explicit approval.** Passing every gate in §8 only makes a build *eligible* for release; it is not permission to publish.

---

## 1. Scope

- **Geography:** Greater London. Starts outside the GLA boundary (e.g. beyond the M25, other UK towns) must be rejected or clearly flagged, never silently routed. Tests use a Greater London bounding box of roughly lat 51.28–51.70, lon −0.52–0.34, tightened to the borough polygons when available.
- **Modes (MVP):** public transport (`transit`: Tube, Overground, Elizabeth line, DLR, London buses, tram, National Rail within London), `cycling`, `driving`. `walking` exists in the backend/type contract but is P1 and must not appear in the MVP mode picker.
- **Meeting spots (MVP):** areas and stations only (`kind: "area" | "station"`). Venues, voting and walking are P1.
- **Group size:** 2–8 participants.
- **APIs:** strictly free / open-source (TfL Unified API, self-hosted Valhalla or ORS free tier, Photon, OSM extracts, OpenFreeMap/Carto tiles). Zero paid spend.
- **Out of scope for this plan:** native apps, accounts, P1 venue discovery/voting, coverage outside Greater London.

## 2. Alignment with team specs

| Area | Spec source | What QA tests against |
|---|---|---|
| Fairness objective | PRD §4; backend §3.3 | `S(c) = max(t_i) + λ·(max(t_i) − min(t_i))`, λ ≈ 0.5–1.0. Backend adds `+ 0.1·avg` tie-break (default λ = 0.75) and a `fastest` preset (`0.25·max + 0.25·spread + 1.0·avg`). Demo solver uses the backend weights. |
| Solver pipeline | Backend §3.4 | Stage 1: street isochrone overlap + station-sampled transit field (~500–700 London rail hubs, K≈3 nearest stations). Stage 2: exact matrices, cluster top hubs into 3–5 distinct areas ≥ ~800 m apart. |
| Edge cases | PRD §4; backend §3.5, §5.4; design §5 | No-overlap → relax band (design: up to 45–60 min, label "Closest fair zone (~X min each)") and snap to real stations/areas; late-night transit gap → night bus → walk/cycle estimate + warning; provider failure → stale cache → secondary provider → flagged straight-line estimate. |
| MVP flows | PRD §3 | A: create & share (zero sign-up). B: join & recalculate. C: inspect Fair Zone & navigate (per-person times, Google/Apple Maps deep links). |
| Sharing model | Backend §4.2, §4.4; frontend `lib/shareState.ts` | Backend sessions `/m/<slug>` (8–10 char slug, `editToken`/`hostToken`, `version`/ETag polling). Frontend currently also supports **browser-local** sessions and **stateless** links `/m/<slug>#s=<base64url>` used when the backend is unreachable. |
| API contract | Backend §4.3–4.4 | `POST /api/sessions`, `GET /api/sessions/:slug`, `PATCH .../participants`, `PATCH /api/sessions/:slug`, `GET /api/geocode`, `POST /api/solve`, `GET /api/venues`. Errors: 400 (validation, <2 or >8 participants, bad mode), 422 (no feasible point), 429 (rate limited), 503 (all providers down). |
| Caching & quotas | Backend §5.1–5.3 | Geocode 30 d; street matrix/isochrone 7–30 d; TfL station pairs by time bucket (weekday peak / off-peak / evening / weekend / night) 7 d; solve results 10–60 min; per-IP and per-session limits; daily quota guards at 80 %/100 %. |

### 2.1 Spec ambiguities and gaps to clarify

1. **Geography wording.** PRD v0.2 says "London / UK first"; Kavit's latest scope is "London and Greater London". QA treats Greater London as the boundary. Confirm whether starts outside Greater London should be rejected or allowed with a warning.
2. **Architecture doc is stale.** It still lists the three MVP decisions (§6) as open and cites PRD v0.1. Needs updating to v0.2 (areas/stations only, strictly free).
3. **Design spec is stale vs MVP.** It still specifies venue cards, category chips, voting, "Set as meeting spot", and a fairness-mode pill ("Minimize max" vs "Minimize average"). PRD MVP is areas/stations, no voting, and does not mention a user-facing objective toggle. Confirm whether the `fastest` preset ships in MVP.
4. **Fairness formula variants.** PRD: `max + λ·spread`. Backend: adds `0.1·avg`. Confirm λ's default and whether the avg term is accepted. QA asserts the backend §3.3 formula and flags drift.
5. **Departure time priority.** PRD §4 lists departure time (default "Now") as a required MVP edge case; backend §3.1 marks departure/arrival time "(P1)" but the API accepts `departureTime`; design shows an optional target time. Confirm MVP status. Accuracy tests (§3) need a fixed departure time regardless.
6. **No-overlap behaviour conflict.** PRD/design/backend say relax and show a compromise; backend §4.4 also defines `422 no feasible meeting point`, and the frontend client turns a 422 into an **empty** result (`fairZone: null`, no candidates). Decide: 422 should be reserved for truly impossible cases, and even then the UI must not show a blank map.
7. **Share link path.** PRD allows `/m/<id>` or `/s/<id>`; design and backend use `/m/<slug>`; frontend uses `/m/<slug>` (+ `#s=`). Confirm `/m/`.
8. **Stateless `#s=` links vs live sessions.** Fragment links are snapshots: a friend joining via one cannot update the host's copy. PRD promises "live" updates. Confirm whether stateless links are acceptable for MVP or only a pre-backend fallback, and how the UI explains it.
9. **Silent demo fallback.** When the backend is unreachable or returns 429/5xx, the frontend falls back to a straight-line demo solver (`DEMO_ESTIMATES`, `BACKEND_ERROR`). This must always be visibly labelled as estimated; otherwise users see non-routed times as real. Also `includeVenues` defaults to `true` in the client although venues are P1.
10. **Per-person cap.** Backend §3.3 mentions an optional cap ("nobody over 45 min") but no API field exists. LON-07 assumes a test-only `maxMinutesPerPerson` input or equivalent.
11. **Time zone of `departureTime`.** Example is `2026-12-23T19:00:00Z`; unclear whether inputs are London local or UTC. Fixtures carry both.
12. **Driving realism.** Street matrix cache notes "no traffic in free OSM routing", so peak driving times will be optimistic, and Congestion Charge / ULEZ / LTN effects are not modelled. Decide whether to add fixed penalties or label driving times as typical.
13. **Coordinate naming.** Contract uses `lon`; the QA fixtures use `lng` as requested. Test harnesses must map `lng` → `lon`.
14. **Co-located weighting.** Unspecified whether 3 people at one start count as 3 (pull towards the cluster) — see LON-08.
15. **Palette.** Design lists 6 participant colours for up to 8 people; frontend extends to 8. Confirm the extra hues.
16. **Build health (snapshot, 07:39 GMT).** The frontend is being built right now (map, bottom sheet, location input, share button, participant list/form, API client with demo fallback). `tsc -b` failed at 07:37 GMT (missing `FeatureCollection` import in `geo.ts`, missing `label` in `MapView.tsx`, unused import in `api/client.ts`) but passed at 07:39 GMT. No backend (`server/`) exists yet, no test runner or E2E framework is configured, and the project is not a git repository. `VenueCard.tsx`/`CategoryChips.tsx` exist although venues are P1.

## 3. Travel-time accuracy verification protocol

### 3.1 Ground truth
- **Transit:** TfL Journey Planner web (tfl.gov.uk) and `/Journey/JourneyResults/{from}/to/{to}` with explicit `date`, `time`, `timeIs=Departing`. Use the fastest reasonable journey; record the full door-to-door duration (access walk + wait + ride + interchanges + egress walk).
- **Cycling / driving:** an independent router (e.g. Valhalla vs ORS cross-check, or Google/Apple Maps directions for manual spot checks) for the same departure window. For driving, record whether the reference includes traffic.
- Never use the app's own provider output as its own ground truth when the same provider is under test; cross-check with a second source or the consumer journey planner.

### 3.2 Reproducibility
- Every accuracy run pins `departureTime` to a fixture policy resolved to a concrete **future** date in Europe/London (TfL rejects past dates), e.g. next Wednesday 18:00. Store the resolved timestamp in the run log.
- Record provider versions/extract dates (OSM extract date, TfL timetable state) and whether live disruptions were applied. Live-disruption runs are reported separately from timetable runs.
- Cold-cache and warm-cache runs must return identical times for identical inputs.

### 3.3 Walk/wait leg inclusion
- Transit `t_i` must include walking to the first stop, initial wait, interchanges and the final walk to the candidate. Verify by comparing a participant located ~800 m from their station with one at the station: the difference should be roughly the walking time (about 8–12 min), not ~0.
- Driving must include a parking/egress allowance if the architecture adds one; the allowance must be consistent and documented.
- Cycling includes any access/parking overhead only if documented.

### 3.4 Tolerances (proposed; confirm with Routing & Backend)

| Mode | Pass | Investigate | Fail |
|---|---|---|---|
| Transit (timetable) | abs diff ≤ 3 min or ≤ 10 % | 3–6 min | > 6 min or > 20 % |
| Cycling | abs diff ≤ 3 min or ≤ 15 % | 15–25 % | > 25 % |
| Driving (no-traffic model vs no-traffic reference) | abs diff ≤ 3 min or ≤ 15 % | 15–25 % | > 25 % |
| Driving vs traffic-aware reference at peak | report only; must be labelled if optimistic | — | unlabelled claim of live traffic |

- Suite-level gate: ≥ 90 % of legs pass, 0 fails unexplained.
- Ranking stability: the top candidate's identity should not change under ±2 min perturbation of any leg; if it does, the candidates are near-ties and must be shown as such.
- Summary pill ("Everyone within X–Y min") must equal min/max of the displayed per-person times for the top candidate.

## 4. Fairness & solver unit / property tests

Use deterministic synthetic time matrices (no network) for unit tests; fixtures for integration.

1. **Objective correctness:** for random matrices, the chosen candidate minimises `max + λ·(max − min)` (+ `0.1·avg` if confirmed) over all candidates; brute-force check for small sets.
2. **λ behaviour:** increasing λ never increases the spread of the winner (monotonicity check); λ within 0.5–1.0.
3. **Symmetry / permutation invariance:** reordering participants or renaming ids yields the same candidates, scores and per-person times (mapped back by id).
4. **Relabelling modes:** swapping which participant has which mode moves results accordingly; no dependence on array position.
5. **Translation sanity (street modes only):** small movement of all starts by the same vector moves results roughly with them where the network allows.
6. **Monotonicity:** adding a participant never makes the reported max for the previous participants' optimum smaller than before in a way that contradicts the objective; removing a participant recomputes cleanly.
7. **Duplicate starts:** N participants at the same point with the same mode have identical times to every candidate.
8. **Outlier protection:** one far participant (LON-08) — the winner's max is lower than at the cluster centroid; warning emitted when best achievable time > 2× median of others.
9. **Unreachable handling:** `t_i = ∞` candidates are dropped; if all candidates unreachable for someone, return a flagged result, not a crash.
10. **No-overlap fallback:** empty isochrone intersection → band relaxed stepwise, `NO_OVERLAP` warning, 3–5 candidates returned, label "Closest fair zone (~X min each)".
11. **Snapping / visitability:** every returned candidate has `kind` `area` or `station` (MVP), lies within Greater London, is within ~150 m of a road/path accessible by the participants' modes, and is **not** inside the Thames or other water, inside a park interior without paths, on a motorway/A-road carriageway (e.g. M25, A406, A13), on rail tracks, or on private/restricted land (airports, Royal parks closed areas). Automated check: point-in-polygon against OSM water, motorway buffers and aerodrome polygons; plus "nearest routable node ≤ 150 m".
12. **Distinctness:** 3–5 candidates, pairwise ≥ ~800 m apart or different stations/neighbourhoods; scores ascending (lower is better); `summary.spreadMinutes == max − min`.
13. **Bounds:** participant count < 2 or > 8 → 400; invalid mode → 400; coordinates outside range → 400.
14. **Determinism:** identical input + same time bucket → identical output (apart from `meta.computedMs`).
15. **Frontend geometry (`lib/geo.ts`):** intersection, hull, point-in-ring on known polygons; `outerRings` handles Feature, FeatureCollection, Polygon, MultiPolygon and null.

## 5. Mixed-mode & geographic edge cases

| # | Case | Fixture | Key checks |
|---|---|---|---|
| 1 | Inner London mixed modes | LON-01 | Mode asymmetry visible; mode icon per pill; plausible central hubs. |
| 2 | Thames crossings north/south | LON-02 | River-aware routing; south-of-river hubs reachable by the southern participants; no pin in river. |
| 3 | Outer 4-corner spread (Zones 5–6) | LON-03 | Central/inner interchange hubs; times plausible for cross-London trips. |
| 4 | Outer edge/rural + Zone 1 | LON-04 | Outer participants routed via real rail/bus; result pulled towards them vs Zone 1 cluster. |
| 5 | Weekday peak 18:00 vs Sunday 10:00 | LON-05a/b | Same inputs, different bucket; Sunday ≥ weekday times for rail legs with reduced Sunday service; cache keys differ by bucket. |
| 6 | Late-night Saturday 01:00 Night Tube vs outer rail | LON-06 | Night Tube corridors used where available; night bus / warning fallback for outer rail; no daytime timetable reused. |
| 7 | Impossible / tight 25-min cap | LON-07 | Graceful fallback with explanation; never blank, crash, or motorway/river pin. |
| 8 | Co-located cluster + outlier | LON-08 | Outlier protection vs centroid pull; duplicate-start consistency. |
| 9 | Driver into Congestion Charge / West End vs Tube riders + LTN | LON-09 | Driver not advantaged unrealistically into Soho; cycling routes respect one-way/filtered streets where router supports it. |
| 10 | 8 participants, all 3 modes | LON-10 | Performance, 8 distinct colours, 9th participant rejected. |
| 11 | Input & resilience | LON-11 (sub-cases a–d input, fault injections) | Ambiguous geocode, partial group on shared link, single-participant timeout/429, stateless link. |

Additional manual checks: Elizabeth line vs Tube alternatives; DLR/cable car crossings (Greenwich–Royal Docks); river bus (should not be required); London Overground orbital routes; tram in Croydon; Blackwall/Silvertown tunnels and Rotherhithe tunnel for drivers; Hammersmith/Wandsworth/Rotherhithe bridge closures; Bank holiday timetables; clock change (late March / late October) for departure-time handling; postcodes shared by multiple locations; GPS permission denied.

## 6. E2E & mobile-web tests

Target viewports: 360×800 (Android Chrome), 390×844 (iPhone Safari), 768×1024 (tablet), 1440×900 (desktop). Use Playwright with WebKit + Chromium when added.

1. **Create & share (zero sign-up):** open `/`, enter start via postcode/station autocomplete and via GPS (mock geolocation), pick mode, create link → `/m/<slug>`; copy link shows confirmation; Web Share invoked on supported mobile; no login prompt, no cookies required beyond local storage.
2. **Join via shared link:** second browser context opens link, sees existing pins, adds name/start/mode, joins → pins and results update for the host (polling/SSE) within a few seconds for backend sessions. Stateless links: verify documented snapshot behaviour.
3. **Partial group:** link opened with 1 participant → pin + single ~20-min isochrone preview + prompt to share/add (design §5); no error.
4. **Edit/remove:** participant edits own entry; editing someone else's entry without token is rejected by backend; host can edit all.
5. **Map rendering:** base tiles load, participant pins with initials, ≤ 8 distinct colours, isochrone toggle, Fair Zone polygon, fairness pill matches card summary, candidate pins 3–5 with distinct areas.
6. **Bottom sheet:** Peek/Half/Full snap points on mobile; sidebar on ≥ 768 px; `100dvh` not clipped by browser chrome; touch targets ≥ 44×44 px; input font ≥ 16 px.
7. **Candidate cards:** per-person time pills with mode icons; Google/Apple Maps deep links contain correct destination coordinates and mode.
8. **Degraded states:** backend 429 / 500 / timeout for one participant → partial results + banner, other participants unaffected; backend down → demo fallback clearly labelled "estimated"; offline → retry banner; stale/unknown slug → clear not-found with way to start new meetup; malformed `#s=` fragment → ignored gracefully.
9. **Limits:** 9th participant blocked with message; invalid/ambiguous search shows choices; non-Greater-London result flagged.
10. **Attribution:** "© OpenStreetMap contributors" and TfL attribution visible on map.
11. **Accessibility:** keyboard navigation of inputs and cards, colour contrast of pins/labels, screen-reader labels for mode buttons.

### 6.1 Rate-limit & caching verification
- Repeat an identical solve: second call shows higher `meta.cacheHits` and fewer outbound provider calls (instrument via backend logs/counters).
- Same station pair in the same time bucket → cache hit; different bucket (peak vs Sunday vs night) → separate entries.
- Geocode: repeated query served from cache; negative results cached ~1 day; autocomplete debounced ~250–300 ms and ≥ 3 characters.
- Outbound throttle: TfL concurrency ≤ 5 and ≤ 8 req/s; FOSSGIS ≤ 1 req/s if used; identifying User-Agent sent.
- Per-IP limits (e.g. `/api/solve` 10/min) return 429 with a clear UI message; per-session solve coalescing ≤ 1 per ~1 s.
- Daily quota guard: simulate 80 % → warning logged; 100 % → provider skipped, fallback used, `warnings[]` populated.
- No provider keys in client bundle or network requests from the browser (keys server-side only).

## 7. Test layers & fixtures

- **Unit:** solver objective/properties (§4), geometry, share-state encode/decode round-trip (including unicode names, 8-participant cap, invalid modes defaulting).
- **Integration (backend, mocked providers):** contract shape of `SolveResult`, error codes, cache behaviour, fallbacks.
- **Benchmark (recorded/live providers, opt-in):** `qa/fixtures/london-benchmarks.json`. Live runs must respect free-tier quotas; default CI uses recorded responses.
- **Accuracy:** §3 protocol on a sample of legs from the fixtures.
- **E2E:** §6.

Fixture conventions: `participants[].lng` maps to API `lon`; `departure_time_policy.anchor_rule = next_occurrence_strictly_after_test_run_date`; `comparison_group` links paired scenarios. Expected values are assertions and plausible hubs/ranges, **not measured timings**.

## 8. Build & release readiness gate

All must pass before a build is proposed to Kavit:

- [ ] Clean install from lockfile (`npm ci`) succeeds for frontend (and backend when present).
- [ ] Typecheck passes (`tsc -b`) with zero errors.
- [ ] Lint passes (`oxlint`) with zero errors; warnings reviewed.
- [ ] Unit tests pass (solver, geometry, share state).
- [ ] Integration/contract tests pass against mocked providers.
- [ ] Benchmark fixtures: all `must` assertions pass (or are waived with a recorded reason); accuracy protocol meets §3.4 gate.
- [ ] E2E flows pass on mobile WebKit + Chromium viewports (§6).
- [ ] Production build succeeds (`npm run build`); preview of the built bundle smoke-tested.
- [ ] Bundle size budget (proposed): initial JS ≤ 350 KB gzip excluding map library lazy chunk; MapLibre lazy-loaded; total initial transfer ≤ 600 KB gzip. Record actual numbers.
- [ ] Mobile viewport checks: 360/390 widths, no horizontal scroll, `100dvh`, 44 px targets.
- [ ] Env/secret hygiene: no API keys, tokens or `.env` files committed or shipped in the client bundle; `.env.example` documents variables (`VITE_API_BASE`, `VITE_DEMO_FALLBACK`); production build has demo fallback disabled or clearly labelled.
- [ ] Zero-cost guardrails: only approved free providers configured; daily quota guards enabled and below free-tier limits; outbound throttles and User-Agent set; no paid provider reachable by config.
- [ ] Attribution present (OSM, TfL).
- [ ] Degraded-mode behaviour verified (429/timeout/partial failure, no blank map).
- [ ] Release notes list known limitations (e.g. straight-line demo estimates, no live traffic).
- [ ] **Public deployment requires Kavit's explicit approval. Do not deploy publicly without it.**
