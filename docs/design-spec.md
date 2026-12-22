# Meetup App — UX Flows & Mobile-First Design Spec (v0.2 — P0 MVP Aligned)

**Aligned with:** `/workspace/meetup-app/PRD.md` (v0.2 — London/UK-first, Areas & Stations only, Strictly Free APIs)  
**Target Stack:** React + TypeScript + Vite + Tailwind CSS + MapLibre GL JS (OpenFreeMap / Carto Positron light vector tiles)

---

## 1. Design Principles
- **Zero-friction group entry:** No login or app install. Anyone with the `/s/:id` link drops their starting point and mode (`Public Transport`, `Cycling`, `Driving`) and sees the Fair Zone and ranked stations/areas immediately.
- **Map-first, thumb-friendly mobile UI:** Full-viewport (`100dvh`) interactive map with a 3-state draggable bottom sheet (Peek / Half / Full) so all primary controls stay in thumb reach on iOS Safari and Android Chrome.
- **Fairness at a glance:** Surface the travel-time spread (`Fair zone · 20–26 min each`) and per-person mode pills up front so mixed-mode trade-offs are obvious.
- **Resilient on mobile networks & free APIs:** Skeleton loaders during `/api/solve`, partial-result banners if one participant's routing call times out, and lightweight GeoJSON overlays.

---

## 2. Core User Flows (P0 MVP)

### Flow A: Create & Share a Meetup (Host)
1. **Landing / Quick Start**
   - Default map centered on Central London (`lat: 51.5072, lng: -0.1276, zoom: 11.5`).
   - Compact bottom card (over live map):
     - Optional meetup title (e.g., *"Friday catch-up"*)
     - Departure time pill: defaults to **Leave now** (tappable to pick a specific date/time for accurate transit timetables)
     - Host starting location: `Use my location` GPS button + autocomplete input (`"Postcode, station, or area (e.g. SW4, Shoreditch)"`)
     - Travel mode segmented control: `Transit` | `Cycle` | `Drive`
     - Optional `+ Add another person` link for solo planning
   - Primary CTA: **Create meetup link**
2. **Instant Share Sheet**
   - Navigates to `/s/:id`.
   - Mobile: invokes native `navigator.share()` with one-tap `Copy link` fallback + subtle confirmation toast (`"Link copied"`).

### Flow B: Join or Edit a Meetup (Guest via `/s/:id`)
1. Opens `/s/:id` in mobile browser -> sees live map with existing participant pins and current Fair Zone (if ≥2 participants).
2. Bottom sheet opens at **Half** with a compact **Add your starting point** form:
   - Name (optional; defaults to `"Person N"`, remembered in `localStorage`)
   - Location (`Use my location` + autocomplete)
   - Mode segmented control: `Transit` | `Cycle` | `Drive`
3. Tapping **Join meetup** plots their pin, triggers `/api/solve`, smoothly fits map bounds to participants + Fair Zone, and transitions the sheet to **Ranked Spots**.
4. Tapping the participant avatar stack in the top bar opens the **Participants** drawer/sheet to add, edit (location/mode), or remove any participant.

### Flow C: Inspect Fair Zone & Ranked Areas/Stations (P0)
1. **Map View** renders:
   - Color-coded participant pins (initials + subtle mode badge).
   - **Per-person isochrones (toggleable, ON by default):** Semi-transparent travel-time polygons from `/api/solve`.
   - **Fair Zone highlight:** Crisp polygon border + soft fill showing the optimal overlap area.
   - **Top 3–5 Ranked Area/Station Pins:** Numbered pill markers (`#1`–`#5`), with `#1` highlighted in primary accent color.
   - **Floating fairness summary pill** below top bar: e.g., `Fair zone · 20–26 min each` (or `Closest fair zone · ~48 min each` when relaxed).
2. **Bottom Sheet — Ranked Area/Station Cards (P0):**
   - Displays the top 3–5 ranked stations/neighborhoods (e.g., *Farringdon*, *King's Cross St Pancras*, *London Bridge*).
   - Each card shows:
     - **Rank badge** (`#1 Best match`, `#2`, etc.) + **Area / Station name** + transit line/zone subtitle if available (e.g., *Elizabeth, Circle, Thameslink · Zone 1*)
     - **Fairness summary:** max travel time & spread badge (e.g., `Max 24 min · ±4 min spread`)
     - **Per-person travel-time strip:** compact color-coded pills (`K 21m 🚇`, `A 24m 🚲`, `S 20m 🚗`) using tabular numerals
     - **Selected / Expanded Card Actions:**
       - Tapping a card highlights its `#N` pin, centers the map, and draws lightweight dashed preview lines (or route polylines) from each participant to that spot.
       - **One-tap Directions:** `Google Maps` and `Apple Maps` deep-link buttons pre-filled with the user's own starting location, travel mode, and the selected area/station coordinates.
       - **Share spot:** copies a short summary (`"Let's meet around Farringdon — 20–24 min each" + /s/:id`).

---

## 3. Mobile-First Layout & Breakpoints

### Mobile (`< 768px`, primary target)
- **Viewport:** `h-[100dvh] w-screen overflow-hidden relative` (prevents iOS Safari address bar clipping).
- **Top Floating Bar (`z-20`, single compact row, `52px` height):**
  - Left: Meetup title + tappable participant avatar stack (`+N`) + departure-time pill (`Now`).
  - Right: `Isochrones` layer toggle icon button + `Share` icon button.
- **Status / Fairness Pill (`z-20`, centered below top bar):**
  - Normal: `Fair zone · 20–26 min each`
  - Relaxed / No-overlap: `Closest fair zone · 42–50 min each`
  - Degraded (partial routing failure): Amber warning pill `1 route unavailable · Tap to retry`
- **Draggable Bottom Sheet (`z-30`, rounded-t-2xl, shadow-lg, touch drag handle):**
  - **Peek (`18dvh`):** Drag handle + `#1` top spot preview line (`#1 Farringdon · 20–24 min`).
  - **Half (`46dvh`, default once ≥2 participants):** Scrollable list of the top 3–5 area/station cards while keeping the map + Fair Zone visible above.
  - **Full (`86dvh`):** Expanded list or participant editor.
- **Touch & Input Accessibility:**
  - Minimum `44×44px` hit areas on all buttons/pills.
  - Input font size `≥ 16px` to prevent iOS Safari auto-zoom on focus.
  - Respect `env(safe-area-inset-bottom)` inside the bottom sheet.

### Tablet & Desktop (`≥ 768px`)
- **Split-panel layout:**
  - Left sidebar (`w-[400px] shrink-0 h-screen overflow-y-auto border-r`): Header, departure-time selector, inline participant list (`+ Add person`), and ranked top 3–5 area/station cards.
  - Right full-height MapLibre canvas with floating fairness pill, isochrone toggle, and recenter/zoom controls.

---

## 4. Visual System & Design Tokens (Tailwind-Ready)

- **Base Map:** Light muted vector style (OpenFreeMap Positron / Carto Positron) so colored overlays remain legible.
- **Surface & Text:**
  - Card / Sheet background: `#FFFFFF` (`bg-white`), subtle border `#E2E8F0` (`border-slate-200`)
  - Primary text: `#0F172A` (`text-slate-900`), Secondary text: `#475569` (`text-slate-600`)
  - Primary accent (CTAs, `#1` pin, Fair Zone): `#4F46E5` (`indigo-600`)
  - Success / Fair Zone fill accent: `#10B981` (`emerald-500`)
  - Warning / Degraded state: `#D97706` (`amber-600`) on `#FFFBEB` (`bg-amber-50`)
- **Participant Palette (up to 8 distinct, colorblind-conscious hues):**
  1. Indigo `#4F46E5`
  2. Teal `#0D9488`
  3. Amber `#D97706`
  4. Rose `#E11D48`
  5. Violet `#7C3AED`
  6. Sky `#0284C7`
  7. Emerald `#059669`
  8. Orange `#EA580C`
- **Isochrone Layer Styling (MapLibre GL):**
  - Per-participant polygon: `fill-opacity: 0.10`, dashed `line-width: 1.5`, `line-opacity: 0.65` in participant color.
  - Fair Zone intersection: `fill-color: #4F46E5`, `fill-opacity: 0.20`, solid `line-width: 2.5`, `line-color: #4F46E5`.
- **Typography:** `Inter` / system sans-serif; apply `tabular-nums` on all travel durations (`21 min`, `±3 min`).

---

## 5. Edge-Case & State Matrix (P0)

| State | Map Behavior | Sheet / Banner Behavior |
|---|---|---|
| **1 Participant** | Shows their pin + single 20-min preview isochrone | Prompt card: *"Share this link or add another person to find your Fair Zone"* |
| **Computing (`/api/solve`)** | Subtle pulse on Fair Zone / map spinner pill | 3 skeleton cards in bottom sheet |
| **No-Overlap / Far Apart** | Auto-expands isochrone band; shows snapped station/area pins | Pill reads `Closest fair zone · X–Y min` with brief helper note |
| **Partial Routing Failure** | Renders pins & Fair Zone for succeeded participants | Non-blocking amber banner naming the affected participant + `Retry` button |
| **Same Starting Postcode** | Clusters or offsets overlapping pins slightly so both initials show | Lists both participants normally in travel-time strip |
| **Invalid / Expired Session** | Default Central London view | Clean empty state with one-tap `Start a new meetup` button |

---

## 6. P1 Extension Hooks (Deferred — Keep Ready)
- **Venue Discovery Layer:** Add category filter chips (`Pubs & Bars`, `Cafes`, `Restaurants`, `Parks`) and venue cards inside a selected area/station once P1 venue search is enabled.
- **Group Voting & Lock-in:** Add a lightweight `👍` vote toggle on candidate cards and a `Set as meeting spot` confirmed header banner.
- **Walking Mode & Accessibility:** Extend the mode segmented control to include `Walk` and a `Step-free` transit toggle.
