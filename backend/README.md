# Meetup App — Backend (v1, London-first, zero-cost)

TypeScript + Node 24 + Fastify 5 + SQLite (`node:sqlite`, no native build) + zod + vitest.

## Run locally

```bash
cd /workspace/meetup-app/backend
npm install
npm run build
npm start            # http://localhost:3000  (frontend Vite dev proxy targets this port)
# or: npm run dev    # watch mode via tsx
npm test             # unit + integration tests (offline providers, in-memory SQLite)
npm run smoke:live   # live health + Photon + TfL + mixed-mode solve (skips nothing; reports errors)
```

Without Valhalla the API still works: cycling/driving/walking times use a flagged local estimate
(`source: "estimated"`, `meta.degraded: true`, warning `PROVIDER_DEGRADED`).

## Self-hosted Valhalla (optional, needs Docker — not installed on the dev box)

```bash
./scripts/setup-valhalla.sh   # downloads Geofabrik Greater London extract, docker compose up, waits for :8002
```
`docker-compose.yml` uses `ghcr.io/valhalla/valhalla-scripted` with the Greater London `.osm.pbf`.
The extract is already downloaded to `data/osm/greater-london-latest.osm.pbf`.

## Venues

- 82 curated seed venues load automatically.
- Full OSM import (already run: ~30.8k venues): `npm run import:venues -- --pbf data/osm/greater-london-latest.osm.pbf` (needs `osmium-tool`),
  or `--geojson file.geojson`, or `--overpass` (one-off; Overpass was at capacity on 22 Dec 2026).

## API

Follows `docs/routing-and-backend-architecture.md` §4.4 and `frontend/src/api/client.ts`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/sessions` | `{title?, departureTime?, objective?, participants?}`; 201 `{slug, shareUrl: "/m/<slug>", hostToken, version, session, participants[+editToken]}`. 8-char slug. |
| GET | `/api/sessions/:slug` | `{slug, version, session, participants, result, votes, tally, lockedVenueId}`; `?sinceVersion=` / `If-None-Match` → 304 |
| PATCH | `/api/sessions/:slug` | `{objective?, departureTime?, title?, status?, confirmedVenueId?}` (frontend lock-in) |
| PATCH | `/api/sessions/:slug/participants` | `{op:"add"\|"update"\|"remove", ...}` or flat `{id?, name?, lat, lon\|lng, label?, mode}` |
| DELETE | `/api/sessions/:slug/participants/:id` | optional editToken/hostToken |
| POST/GET | `/api/sessions/:slug/votes` | `{candidateId\|venueId, participantId\|voterId, vote?}` toggles by default |
| POST | `/api/sessions/:slug/lock` | `{candidateId\|venueId}` or `{unlock:true}` |
| GET | `/api/geocode?q=&limit=&lat=&lon=` | Photon proxy biased to Greater London, 7-day cache, <2 chars → `[]` |
| POST | `/api/solve` | `{participants:[{id, location:{lat, lon}, mode}], objective\|preset, departureTime?, includeVenues?, includeIsochrones?, categories?, maxResults?, maxMinutesPerPerson?}` |
| GET | `/api/venues?lat=&lon=&radius=&categories=&limit=` or `?slug=&candidateId=` | local SQLite venue index |
| GET | `/api/health` | SQLite + Valhalla + TfL readiness |

Coordinates accept `lon` or `lng`. Solve returns `SolveResult` with `fairZone` (GeoJSON, `properties.bandMinutes`, `label`, `relaxed`),
per-participant `isochrones`, ranked `candidates` (3–5 `station`/`area` first, then `venue`s with `areaId`), per-person `times`
(with `source`), `summary`, `fairnessSummary`, `directions` (Google/Apple/Citymapper), `warnings`, `meta`.

Scoring: `max + λ·spread + α·mean`; `fair` λ=0.75 α=0.2, `fastest` λ=0.15 α=0.5.

Env vars: see `.env.example`.
