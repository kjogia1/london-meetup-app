# Meetup App — Product Specification (v0.2 — MVP Scope Locked)

**Owner:** Kavit Jogia (Final Approver)  
**Product Manager:** Product Manager  
**Team:** Product Designer, Routing & Backend Engineer, Frontend Engineer, QA & Release Engineer  
**Workspace:** `/workspace/meetup-app/`

---

## 1. Locked MVP Decisions (Approved by Kavit — Dec 22, 2026)
1. **Geography:** **London / UK first** (optimized for London/UK transit and postcodes, with architecture that can expand later).
2. **Meeting spot granularity:** **Areas and stations only** for MVP (e.g., Tube/rail stations and neighborhoods). Specific venue recommendations (pubs, cafes, restaurants) are deferred to P1.
3. **Budget & APIs:** **Strictly free** — zero paid API spend. Use free/open-source APIs and free tiers only (e.g., TfL Unified API for London public transport, OpenRouteService / Valhalla / OSRM for cycling & driving, Photon/OSM for geocoding, OpenFreeMap / Carto Positron + MapLibre GL JS for maps).

---

## 2. Product Vision & Problem
Finding a fair place to meet a group of people across London/UK is tedious because geographic midpoints ignore Tube/rail lines, river crossings, LTNs, traffic, and mixed travel modes.

**Meetup App** is a lightweight, shareable web app where a group of people enter their starting locations and travel modes (**public transport**, **cycling**, **driving**) to find the most convenient meeting area or station that is **equidistant by travel time**.

---

## 3. Core User Flows (MVP)

### Flow A: Create & Share (Zero Sign-Up)
1. Host opens the mobile-first web app to a full-bleed map.
2. Host enters their starting location (GPS, postcode, address, or station autocomplete) and travel mode (`Public Transport`, `Cycling`, `Driving`), plus optional additional participants if known.
3. Host taps **Create meetup link** to get a short shareable session URL (`/m/<id>` or `/s/<id>`) via native Web Share or one-tap copy.

### Flow B: Join & Recalculate
1. Friends open the shared link on mobile or desktop, see existing pins on the map, and drop their name (optional), starting location, and travel mode in a compact bottom sheet.
2. Optimal meeting zones and top 3–5 candidate areas/stations update automatically as participants join or edit their inputs.

### Flow C: Inspect Fair Zone & Navigate
1. Map highlights the overlapping **Fair Zone** (with toggleable semi-transparent per-person isochrones) and pins for the top 3–5 candidate areas/stations.
2. Bottom sheet displays a fairness summary pill (e.g., `Fair zone · 20–26 min each`) and ranked area/station cards showing each participant's travel time and mode.
3. Tapping a spot provides one-tap deep links to Google Maps / Apple Maps for turn-by-turn directions.

---

## 4. Equidistant Solver & Edge Cases
- **Objective function:** Minimize `max(t_i) + λ * (max(t_i) - min(t_i))` (`λ ≈ 0.5–1.0`) so no single person gets stuck with an outlier commute and travel times remain tightly clustered.
- **Two-stage pipeline:** Intersect per-person isochrones (or sample major London/UK transit hubs/neighborhoods in the overlap), then compute exact travel-time matrix and rank top 3–5 distinct areas/stations.
- **Required MVP edge-case handling:**
  - **No overlap / unvisitable midpoint:** Relax max time threshold and snap to real stations/neighborhood centers (never a river or motorway).
  - **Departure time:** Support a sensible default departure time (e.g., "Now" or configurable time) so transit timetables are accurate and testable.
  - **Graceful degradation:** If one participant's routing call times out or hits a rate limit, show partial/degraded state with a clear banner instead of failing the whole map.
  - **Caching:** Cache geocoding, station pairs, and spatial tiles aggressively to protect free-tier quotas.

---

## 5. Prioritized Scope

### P0 — MVP (Build First)
- No-login, mobile-first responsive web app (`React + TypeScript + Vite + Tailwind + MapLibre GL JS`).
- Participant management (2–8 people): name (optional), location autocomplete (London/UK postcodes, addresses, stations), travel mode (`Public Transport`, `Cycling`, `Driving`).
- Strictly free routing/isochrone backend (`TfL Unified API` + free/open-source cycling/driving router + geocoder) with caching.
- Equidistant fairness solver returning the Fair Zone + top 3–5 ranked areas/stations with per-person travel times.
- Interactive map with participant pins, toggleable isochrones, Fair Zone highlight, and ranked results bottom sheet.
- Shareable session link so group members can view and add/edit their own starting point.
- Deep links to Google Maps / Apple Maps for directions.

### P1 — Fast Follow (v1.1)
- Venue discovery inside the winning area (pubs, cafes, restaurants, parks) with category filters.
- Lightweight group voting on candidate spots.
- Walking mode + step-free / accessibility preferences.
- Broader global public-transport coverage.

### Out of Scope for MVP
- User accounts / authentication, native mobile apps, in-app chat, reservations, paid APIs, or monetization.

---

## 6. Team Alignment & Next Steps
- **Product Designer:** Update `/workspace/meetup-app/docs/design-spec.md` for MVP scope (areas/stations cards instead of venue cards for P0; keep venue layer ready for P1).
- **Routing & Backend Engineer:** Finalize strictly-free London/UK routing stack & API contract (shared session endpoints + solver response schema with isochrones, Fair Zone, and top 3–5 areas/stations).
- **Frontend Engineer:** Scaffold `/workspace/meetup-app/frontend/` (`React + TypeScript + Vite + Tailwind + MapLibre GL JS`) against the locked API contract.
- **QA & Release Engineer:** Build London/UK mixed-mode benchmark suite and edge-case test fixtures (Thames crossings, outer-zone transit vs. driver, peak vs. off-peak, rate-limit fallback).
