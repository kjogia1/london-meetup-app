# Meetup App — Frontend

Mobile-first web app for finding a meeting spot that is fair **by travel time** across public transport, cycling and driving.

Stack: React 19 + TypeScript + Vite 8, Tailwind CSS 4, MapLibre GL JS 6 with the free CARTO Positron vector basemap, React Router 7. No API keys, no paid services.

## Run

```bash
cd /workspace/meetup-app/frontend
npm install
npm run dev        # http://localhost:5173  (open on a phone via the Network URL)
npm run build      # type-checks (tsc -b) then builds to dist/
npm run preview    # serve the production build locally
npx tsc --noEmit -p tsconfig.app.json   # type-check only
```

Nothing is deployed. `npm run preview` only serves locally.

Quick test: open the app and tap **"Try a London demo · 3 people"** (Brixton by transit, Camden by bike, Greenwich by car).

## What's implemented

- **Layout**: full-bleed `100dvh` map. On mobile there's a draggable bottom sheet with three snap points (Peek ~18%, Half ~48%, Full ~90%); tap the handle to cycle. At ≥768px it becomes a 400px left sidebar.
- **Participants (2–8)**: name (remembered in `localStorage`), starting point with Photon autocomplete (300 ms debounce, 3+ characters, biased to London), "Use my location" (browser geolocation + reverse geocode), London quick picks, and a Transit / Cycle / Drive mode picker. Inline edit, mode change and remove.
- **Shareable links**: routes `/` and `/m/:roomId`. "Create meetup link", then native Web Share on mobile or one-tap Copy link, with a toast.
  - If the backend is up, the link is a plain `/m/<slug>` backed by the session API.
  - If it isn't, the link is `/m/<id>#s=<base64url state>`. The fragment carries the participants, so the link works across devices before the backend DB is live. The UI notes that after edits you need to share the link again.
- **Map overlays**: colour-coded initial pins (design-spec palette), per-person isochrones (12% fill, dashed stroke), the emerald Fair Zone, numbered candidate pins (up to 8), the floating pill `Fair zone · 20–26 min each` (or `Closest fair zone (~48 min each)` when there's no overlap), and an Isochrones on/off toggle.
- **Results**: category chips (All, Areas, Pubs & Bars, Cafes, Restaurants, Parks). "All" shows the distinct meeting areas plus venues by rank. Cards show per-person time pills with mode icons, the min–max range, `±spread` and a fairness label (Very fair / Fair / Uneven), a 👍 vote toggle (stored locally), "Set as meeting spot" (confirmed banner), and per-person Google Maps / Apple Maps directions links. There's also a Fairest / Fastest overall objective toggle.
- **States**: loading skeletons, the single-person prompt ("Add at least 1 more person or share the link" plus a 20-min isochrone preview), no-overlap fallback messaging, backend error + Retry, and an unknown/expired link banner. A subtle **Demo mode** pill appears while results come from the local solver.

## API integration

`src/api/client.ts` is typed against `docs/routing-and-backend-architecture.md` §4.3–4.4, and `src/types/meetup.ts` mirrors the shared types (`Mode`, `Objective`, `Participant`, `PersonTime`, `MeetingCandidate`, `SolveResult`, session request/response shapes).

| Call | Used for |
|---|---|
| `POST /api/solve` | Stateless solve whenever participants, modes or objective change (debounced 300 ms) |
| `POST /api/sessions` | Create a shareable session |
| `GET /api/sessions/:slug` | Load `/m/:roomId` |
| `GET /api/sessions/:slug?sinceVersion=` | Poll backend sessions every 5 s for other people's edits |
| `PATCH /api/sessions/:slug/participants` | Add / update / remove (sends stored `editToken`/`hostToken`) |
| `PATCH /api/sessions/:slug` | Objective and confirmed spot |
| `GET /api/geocode` | Autocomplete; falls back to calling Photon directly |

**Fallback**: if the backend can't be reached (network error, or 502/503/504 from the proxy with no backend behind it), the client switches to **demo mode**:
- `src/demo/demoSolver.ts` returns the same `SolveResult` shape. Travel times are straight-line estimates using the backend doc's §5.4 speeds. Isochrones are organic polygons, and the Fair Zone is their geometric intersection at the smallest band (15…120 min) where all of them overlap.
- It picks 3–5 distinct London areas/stations plus real London venues nearby.
- Sessions are kept in `localStorage`, and sharing uses the `#s=` fragment.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `BACKEND_URL` | `http://localhost:3000` | Dev/preview proxy target for `/api` |
| `VITE_API_BASE` | `/api` | API base URL used by the client |
| `VITE_DEMO_FALLBACK` | `true` | Set `false` to disable the demo fallback and surface backend errors |
| `VITE_MAP_STYLE` | CARTO Positron GL style | Any MapLibre style URL |

### Assumptions / contract notes for the backend

1. **Port**: the architecture doc doesn't specify a port, so the proxy defaults to `localhost:3000`. Override it with `BACKEND_URL=http://localhost:<port>`.
2. **Isochrone shape**: `isochrones[].geojson` is accepted as a Feature, FeatureCollection, Polygon or MultiPolygon.
3. **Venues**: the contract returns venues as `MeetingCandidate`s with `kind: "venue"` and `category`. Two optional fields are rendered when present: `address` and `areaId`. `GET /api/venues` isn't called yet.
4. **Votes and confirmation**: votes are local-only for now (voting is P1 in the PRD). Confirming a spot calls `PATCH /api/sessions/:slug` with `status`/`confirmedVenueId`, which is an assumed extension. In stateless links the confirmed id is stored in the fragment.
5. **422** from `/api/solve` is shown as a "No feasible meeting point" message.
6. Production hosting needs an SPA fallback so `/m/:roomId` serves `index.html`, plus an `/api` reverse proxy to the backend.

## Attribution

Map data © OpenStreetMap contributors, © CARTO. Geocoding by Photon (komoot).
