# Meetup App — Routing & Backend Architecture

**Author:** Routing & Backend Engineer
**Date:** 22 Dec 2026 (Europe/London)
**Status:** Design proposal for Kavit's review. No accounts created, no paid APIs signed up for, nothing spent.
**Inputs:** \`PRD.md\` (v0.1), \`docs/design-spec.md\` (v1)

Figures below were checked against each provider's own pages on 22 Dec 2026 unless marked otherwise. Anything I could not confirm is marked **UNVERIFIED**.

---

## 0. TL;DR

- **Recommended zero-cost MVP (London-first):**
  - **Transit:** TfL Unified API Journey Planner (\`/Journey/JourneyResults\`). It is free; the standard product allows **500 requests/min**. Exact, timetable-aware times, and it answered without a key when I tested it.
  - **Cycling, driving, walking:** self-hosted **Valhalla** on a Greater London OSM extract (Docker). This gives route, matrix (\`sources_to_targets\`) and isochrone with no quotas. If we don't want to self-host, use the **OpenRouteService** free Standard plan: Matrix 500/day, Isochrones 500/day, Directions 2,000/day.
  - **Geocoding / autocomplete:** **Photon** (OSM, typeahead). ORS Geocoding (3,000/day) is the fallback.
  - **Venues:** a pre-loaded **OSM extract** (Geofabrik Greater London) imported into SQLite, queried locally. This costs nothing at runtime and depends on no Overpass policy.
- **Global zero-cost option:** self-hosted **MOTIS** with GB/EU GTFS + OSM for transit (one-to-all and one-to-many), plus Valhalla for cycling/driving. **Transitous** (the public MOTIS instance) is fine for prototype testing only. Its policy requires an open-source, non-commercial project and treats more than 720 \`/plan\`/\`one-to-many\`/\`one-to-all\` requests per 24h as heavy use.
- **Optional paid upgrade:** TravelTime (multimodal transit + matrix + isochrones; production pricing is custom), Google Routes + Places, Mapbox, or Geoapify.
- **Key findings that shape the design:**
  - **ORS does not offer public transport on its public API.** Its backend has experimental PT support, but it is not deployed on the public service.
  - **The TravelTime free Basic key is "not for commercial use".** It is fine for dev/testing but not for a live product.
  - **Google Routes requires billing to be enabled**, even though each SKU has a monthly free cap.
  - **HERE Base Plan requires a payment method.**

---

## 1. Provider research — verified capabilities and free tiers

### 1.1 Transit routing & isochrones

| Provider | Transit routing | Transit matrix | Transit isochrones | Verified free tier / limits | Coverage | Notes / tradeoffs | Source |
|---|---|---|---|---|---|---|---|
| **TfL Unified API** | Yes: \`/Journey/JourneyResults/{from}/to/{to}\` with \`date\`, \`time\`, \`timeIs\`, \`mode\`, \`journeyPreference\`. Tested live on 22 Dec 2026: HTTP 200, returned journeys with duration in minutes. | No matrix endpoint, so we call it once per origin→destination pair | No | Standard product **"500 Requests per min"**. A subscription key needs a free portal account, and requests with a key "benefit from a more generous rate limit". The unauthenticated limit is **UNVERIFIED**. | London / TfL modes + National Rail in the London area | Free. Best London transit accuracy. Many small calls, so caching is essential. | api-portal.tfl.gov.uk/faq; techforum.tfl.gov.uk/t/application-id-and-key/3595 |
| **TravelTime API** | Yes | Yes | Yes (Time Map) | **Basic (free): 120 hits per minute**, where a hit is 1 isochrone, 1 route or 1 matrix search. Geocoding is not counted, but geocoding/tiles/POIs are capped at **up to 10,000 requests**. **"Free forever for research, development and evaluation — not for commercial use."** Basic isochrone max travel time 4 h; level of detail Medium (0). **Production: custom pricing** agreed with their team. | Global transit, traffic-aware driving, cycling, walking | Best single multimodal API, but the free tier is dev-only. | docs.traveltime.com/api/overview/usage-limits; traveltime.com/pricing |
| **Google Routes API** | Yes (\`travelMode: TRANSIT\`) | Yes (\`computeRouteMatrix\`); **TRANSIT requests max 100 elements** | No public isochrone API found | **Billing must be enabled.** Monthly no-cost caps: **Essentials 10,000**, **Pro 5,000**, **Enterprise 1,000** events. Matrix is billed **per element** (origins × destinations). Traffic-aware routing is Pro. A Demo Key exists for prototyping without billing, with daily limits (**amounts UNVERIFIED**). | Global | Accurate and includes transit, but it is not truly zero-setup: it needs a billing account. Which SKU a TRANSIT request bills under is **UNVERIFIED**. | developers.google.com/maps/billing-and-pricing/pricing; .../routes/usage-and-billing |
| **HERE Public Transit API v8** | Yes (routes, departures, station search) | No dedicated matrix found (**UNVERIFIED**) | **UNVERIFIED** | The Base Plan **requires a payment method**. A third-party tracker (freetier.wiki, checked 21 Dec 2026) reports 30,000 geocode and 30,000 vector-tile transactions/month and says the no-card Limited Plan retired on 31 Aug 2025. The **transit free quota is UNVERIFIED**, and HERE's own pricing page did not render for me. | Global | Card required, so it doesn't fit a zero-cost MVP. | docs.here.com/transit/docs/readme-public-transit-api-v8; freetier.wiki/services/here |
| **MOTIS (self-hosted)** | Yes | Yes (\`/api/v1/one-to-many\`, intermodal variant) | Yes (\`/api/v*/one-to-all\` reachability) | Open source. Cost is only our hosting. | Wherever we load GTFS + OSM | Best free global transit engine for matrix and isochrones. Needs ops work and timetable refreshes. | github.com/motis-project/motis; deepwiki MOTIS reachability page |
| **Transitous (public MOTIS)** | Yes | Yes | Yes (tested \`one-to-all\` from central London: HTTP 200, ~3,363 reachable stops) | Free, best effort. Allowed only if the project is **open-source, non-commercial, light on resources**, with an identifying User-Agent and attribution. **More than 720 requests/24h** of \`/plan\`, \`/one-to-many\` or \`/one-to-all\` counts as high resource usage and should be coordinated with them. | International (includes GB feeds: BODS buses, National Rail) | Prototype only. Not suitable as the production backend of a closed or commercial app. | transitous.org/api |
| **OpenTripPlanner 2 (self-hosted)** | Yes | Via travel-time surface | Yes: sandbox \`/otp/traveltime/isochrone\` and \`/surface\` (GeoTIFF travel-time raster), must be enabled with \`SandboxAPITravelTime\` | Open source, self-hosted | Wherever we load GTFS + OSM | Alternative to MOTIS. The travel-time surface is handy for grid scoring. | opentripplanner.readthedocs.io (sandbox TravelTime) |
| **OpenRouteService** | **No on the public API.** A maintainer confirmed (Apr 2025) that the backend's PT support is experimental and "not deployed on the public service". | No | No | See §1.2 | Global (street modes) | **ORS cannot cover transit for us.** | ask.openrouteservice.org/t/public-transport-profile-in-direction/7265 |
| **Geoapify** | Routing lists \`transit\` / \`approximated_transit\` modes | **UNVERIFIED** for matrix | Yes: Isoline lists \`transit\` and \`approximated_transit\` (time-based only). The approximated mode is built from OSM + GTFS extracts. | Free **3,000 credits/day**, up to 5 req/s, **isochrones up to 15 min** on Free. Commercial use allowed with attribution. | Global, approximate transit | Needs a free account/key. The 15-min isochrone cap on Free limits fair-zone drawing. | apidocs.geoapify.com/docs/isolines; geoapify.com/pricing |

### 1.2 Cycling & driving routing / matrix / isochrones

| Provider | Route | Matrix | Isochrones | Verified free tier / limits | Notes | Source |
|---|---|---|---|---|---|---|
| **OpenRouteService (hosted)** | Yes | Yes | Yes | **Standard (free), daily / per minute:** Directions 2,000 / 40; **Isochrones 500 / 20**; **Matrix 500 / 40**; Geocoding 3,000 / 100; POIs 500 / 60; Snap 2,000 / 100. Self-hosted on-premise is unlimited. | Needs a free HeiGIT account/key. No transit. The daily isochrone/matrix caps are tight, so caching matters. | account.heigit.org/info/plans |
| **Valhalla (self-hosted or FOSSGIS public)** | Yes | Yes (\`sources_to_targets\`); "multimodal costing is not supported for the time-distance matrix" | Yes | Self-hosted: unlimited. The FOSSGIS public server \`valhalla1.openstreetmap.de\` allows **max 1 request/second** for routing servers, and commercial use only if it is not a substantial part of the offering. High-traffic sites may not use it. | Tested: status lists isochrone, sources_to_targets and transit_available; a 15-min bicycle isochrone returned 200. Valhalla can build transit tiles from GTFS, but transit matrices aren't supported. **Recommended self-hosted engine for cycle/drive.** | valhalla.github.io; fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen |
| **OSRM** | Yes | Yes (\`table\`) | No native isochrone | The public demo \`routing.openstreetmap.de\` falls under the FOSSGIS terms (**max 1 req/s**, limited commercial use). | Very fast matrices, but no isochrones and no transit. | github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy |
| **Geoapify** | Yes | Yes (max 1,000 elements; credits = max(S,T) × min(S,T,10)) | Yes (1 credit per 5 min of range) | Free **3,000 credits/day**, 5 req/s, isochrones ≤15 min | Free account/key required | geoapify.com/pricing; geoapify.com/pricing-details |
| **Mapbox** | Yes (Directions) | Yes | Yes (driving, cycling, walking; up to 60 min) | **Matrix: up to 100,000 elements/month free.** **Isochrone: up to 100,000 requests/month free.** Temporary Geocoding: 100,000/month free, but results may not be stored. Search Box sessions: up to 500/month free (preview pricing). | No transit. Generous free tier but needs an account and a card on file (**card requirement UNVERIFIED**). | mapbox.com/pricing; docs.mapbox.com/api/navigation/isochrone |

### 1.3 Geocoding & venue search

| Provider | Autocomplete | Verified limits / policy | Notes |
|---|---|---|---|
| **Photon (komoot)** | Yes, typeahead | "Please be fair – extensive usage will be throttled." No numeric limit published. Self-hostable. | Tested "brixton": 200. Good default for OSM-based autocomplete, proxied and cached by our backend. |
| **Nominatim (OSMF)** | **No. Autocomplete is explicitly forbidden.** | **Absolute max 1 request/second** across the whole app; identifying User-Agent required; caching encouraged. | Use only for occasional full-text lookups, never typeahead. |
| **Overpass API** | n/a (POI queries) | overpass-api.de (FOSSGIS) is "for use by the OSM community only"; use in consumer websites/apps is strongly discouraged. private.coffee and VK Maps instances state no rate limit. | Don't call Overpass at runtime. Import an OSM extract once instead. |
| **ORS Geocoding / POIs** | Yes | Geocoding 3,000/day, 100/min; POIs 500/day, 60/min | Good hosted fallback |
| **Geoapify Places / Geocoding / Autocomplete** | Yes | Free 3,000 credits/day shared. Geocoding, reverse and autocomplete cost 1 credit each; Places costs 1 credit per ≤20 places. | Free account/key |
| **Foursquare Places API** | Yes | **Pro endpoints: 0–500 calls at $0.00 CPM, then $15.00 CPM** (rates in effect from 1 Jun 2026). Premium endpoints are paid from the first call. | Only 500 free calls, which is too small for an MVP |
| **Google Places API (New)** | Yes | Monthly free caps: Autocomplete 10,000; Place Details Essentials 10,000; **Nearby Search Pro 5,000**; Text Search Pro 5,000. Billing account required. | Richest venue data (ratings, hours), paid upgrade |
| **TfL StopPoint Search** | Station search | Same TfL limits | Handy for "type a station name" in London |

**Open UK transit data for self-hosting:** Bus Open Data Service (BODS) publishes GB bus timetables as GTFS/TransXChange under OGL v3.0. The community "GB transit" project publishes nightly GTFS for GB rail, but its \`gtfs-rail-and-tfl\` variant is "Not published yet". TfL Journey Planner Timetables are the tube/DLR/tram source.

---

## 2. Recommended zero-cost MVP stack

### 2.1 Option A — London-first (recommended default)

| Layer | Choice | Why | Limits to respect |
|---|---|---|---|
| Transit times | TfL Journey Planner (point-to-point), with travel time taken from the participant's nearest stations to candidate hubs (see §3.4) | Free, timetable-aware, London-accurate, no self-hosting | 500 req/min with key. Cache station pairs aggressively. |
| Cycle / drive / walk | **Self-hosted Valhalla** (Greater London extract) | Matrix + isochrones + routes, no quotas, no key | Hosting only |
| Cycle / drive fallback | ORS hosted (free key) or FOSSGIS Valhalla (prototype) | If we don't want to run Valhalla yet | ORS Matrix 500/day, Isochrones 500/day; FOSSGIS 1 req/s |
| Geocoding | Photon via backend proxy + cache | Typeahead on OSM | Fair-use throttling, so debounce and cache |
| Venues | OSM Greater London extract → SQLite (amenity=pub/bar/cafe/restaurant, leisure=park) | Zero runtime cost, no policy risk | Periodic refresh (e.g. weekly) |
| Sessions | SQLite (better-sqlite3) | Simple, persistent share links | — |

### 2.2 Option B — UK / global zero-cost

| Layer | Choice | Notes |
|---|---|---|
| Transit | **Self-hosted MOTIS** with GB GTFS (BODS + GB transit) + OSM, or OTP2 | \`one-to-all\` gives per-participant transit travel-time fields (isochrones); \`one-to-many\` gives matrices to candidate hubs. Transitous only for early prototype tests, under its policy. |
| Cycle / drive | Self-hosted Valhalla (or MOTIS street routing) | Same as Option A |
| Geocoding / venues | Photon (self-hosted if usage grows) / OSM extracts per region | — |

### 2.3 Optional paid upgrade path (later, only with Kavit's approval)

1. **TravelTime Production**: one API for transit, driving, cycling and walking with matrices and isochrones. Pricing is custom and agreed with sales.
2. **Google Routes + Places (New)**: transit matrix and rich venue data. Monthly free caps apply (Essentials 10,000 / Pro 5,000), billing must be enabled, so set hard daily quota caps.
3. **Mapbox** Matrix/Isochrone: 100,000 free per month each, no transit.
4. **Geoapify**: 3,000 credits/day free, including transit isolines, but isochrones are capped at 15 min on Free.

The backend will sit behind provider interfaces (\`TransitProvider\`, \`StreetProvider\`, \`Geocoder\`, \`VenueSource\`), so switching providers is a config change.

---

## 3. Equidistant fairness & midpoint solver design

### 3.1 Inputs
- Participants \(p_1..p_n\), \(2 \le n \le 8\). Each has a location \((\text{lat},\text{lon})\) and a mode \(m_i \in \{\text{transit}, \text{cycling}, \text{driving}, \text{walking}\}\).
- Optional departure/arrival time (P1). Default is "now".
- Objective preset: \`fair\` (default) or \`fastest\`.

### 3.2 Mixed modes
Each participant is routed with their own mode. Travel time \(t_i(c)\) is the time from participant \(i\) to candidate \(c\) using mode \(m_i\):
- transit → TfL Journey Planner (London) or MOTIS
- cycling / driving / walking → Valhalla matrix with the matching costing (\`bicycle\`, \`auto\`, \`pedestrian\`)

Walking from parking or a station to the venue is included: TfL already includes access/egress walking, and for driving we add a small fixed allowance or walking leg to the venue.

### 3.3 Fairness objective
For candidate \(c\), with times \(t_1..t_n\) in minutes:

\[
S(c) = w_{max}\cdot \max_i t_i \;+\; w_{spread}\cdot (\max_i t_i - \min_i t_i) \;+\; w_{avg}\cdot \overline{t}
\]

| Preset | \(w_{max}\) | \(w_{spread}\) | \(w_{avg}\) | Behaviour |
|---|---|---|---|---|
| \`fair\` (default, "most fair") | 1.0 | λ = 0.5–1.0 (default 0.75) | 0.1 | Minimises the longest trip and the gap between people (PRD formula), with a small tie-break towards shorter trips |
| \`fastest\` ("fastest overall") | 0.25 | 0.25 | 1.0 | Minimises average travel time; matches the design spec's "Minimize average travel time" pill |

- An optional per-person cap (e.g. "nobody over 45 min") adds a large penalty when exceeded.
- Unreachable candidates get \(t_i = \infty\) and are dropped, or flagged if every candidate is unreachable for someone.
- Outliers: if one participant's best achievable time is more than 2× the median of the others, return a warning ("X is much further away; results favour reducing their trip") and keep minimax.
- Results show "Everyone within 22–28 min" (min–max) and the spread.

### 3.4 Two-stage pipeline

**Stage 1: candidate zone generation**
- *Street modes:* Valhalla isochrones per participant at a few bands (e.g. 15/25/35/45 min). Their overlap is the fair zone.
- *Transit:* TfL has no isochrone endpoint, so build a **station-sampled travel-time field**. Pre-load all London rail stations (tube, Overground, Elizabeth line, DLR, National Rail; roughly 500–700) as hubs.
  1. For each transit participant, find the K nearest stations (K≈3) and query TfL from the participant to each hub station. With the cache warm this is mostly free, and it is bounded to ≤ K×(hubs) calls on a cold cache.
  2. Hub time = access leg + station→station time. Add a short walk from the hub to nearby points.
  3. (Upgrade) with self-hosted MOTIS, \`one-to-all\` gives this field in one call per participant.
- Combine per participant: each candidate hub gets a vector \((t_1..t_n)\). Keep hubs where everyone can reach within a reasonable band, score them with \(S\), and take the best ~30 hubs as the candidate set.
- If nobody uses transit, candidates are grid points (e.g. H3 resolution 9, ~170 m) inside the overlapping street isochrones, plus station hubs.

**Stage 2: exact evaluation and venue ranking**
- Compute exact matrices from each participant to the candidate hubs:
  - Valhalla \`sources_to_targets\` per street mode
  - TfL Journey Planner for each transit participant (cached station pairs)
- Cluster the top hubs into **3–5 distinct meeting areas** (at least ~800 m apart, or different stations/neighbourhoods) so results aren't all on one street.
- **Venues** (P1, or MVP if Kavit chooses venues): query local OSM venues within ~500 m of each top area, filtered by category (pub, bar, cafe, restaurant, park).
  - Re-evaluate travel times to the venue itself when it is more than ~150 m from the hub. Otherwise reuse the hub time plus a walking estimate.
  - Venue score: \(V = S(c) - \alpha \cdot \text{relevance}\). Relevance covers category match, name/brand presence, OSM tags (\`opening_hours\`, \`outdoor_seating\`, etc.), and later ratings or votes.
  - "Open now" uses OSM \`opening_hours\` where present; otherwise it is shown as unknown.
- Return the fair-zone GeoJSON for the map overlay, per-participant isochrone polygons (street modes; transit as reachable-hub points or a hull), and ranked areas/venues with per-person times.

### 3.5 Edge cases
- **Late-night transit gaps:** if TfL returns no journey, fall back to a night-bus search, then to walking/cycling estimates, and explain this in the response (\`warnings\`).
- **Disambiguation:** if a TfL location is ambiguous, use the first geocoder match and record it.
- **Provider down or quota hit:** see §5.4.

---

## 4. Backend API contract & shareable session model

### 4.1 Stack
- **TypeScript on Node 24** (available on the box), with **Fastify** (or Hono) and **better-sqlite3**.
- Why: one language across frontend and backend, a small footprint, and SQLite gives persistent short-slug sessions with no DB server.
- Live updates use polling with ETag/\`version\`, or Server-Sent Events \`GET /api/sessions/:slug/events\`. WebSockets are not needed for MVP.
- Python/FastAPI + SQLite is a viable alternative if the team prefers it.
- Suggested layout: \`server/src/{routes,providers,solver,cache,db}\`.

### 4.2 Session model
- \`slug\`: 8–10 char URL-safe random ID (e.g. \`k3f9qa2p\`), used in the share URL \`/m/<slug>\` as in the design spec.
- Anyone with the link can view and add or edit participants (no auth, per PRD). To limit abuse, each participant gets an \`editToken\` stored in the creator's browser. The host gets a \`hostToken\`.
- Tables:
  - \`sessions(slug, title, departure_time, objective, status, confirmed_venue_id, version, created_at, updated_at, expires_at)\`
  - \`participants(id, slug, name, label, lat, lon, mode, edit_token_hash, created_at)\`
  - \`results_cache(slug, input_hash, result_json, created_at)\`
  - \`votes(slug, venue_id, participant_id)\` (P1)
- Sessions expire after e.g. 90 days of inactivity.

### 4.3 Shared types
\`\`\`ts
type Mode = "transit" | "cycling" | "driving" | "walking";
type Objective = "fair" | "fastest";

interface Participant {
  id: string;
  name?: string;            // display label
  location: { lat: number; lon: number; label: string; precision?: "exact" | "postcode" | "neighbourhood" };
  mode: Mode;
}

interface PersonTime { participantId: string; mode: Mode; minutes: number | null; reachable: boolean; note?: string }

interface MeetingCandidate {
  id: string;
  kind: "area" | "station" | "venue";
  name: string;             // e.g. "King's Cross", "Borough Market"
  lat: number; lon: number;
  category?: "pub" | "bar" | "cafe" | "restaurant" | "park" | "other";
  score: number;            // lower is better
  times: PersonTime[];
  summary: { minMinutes: number; maxMinutes: number; spreadMinutes: number; avgMinutes: number };
  directions: { participantId: string; google: string; apple: string; citymapper?: string }[];
}
\`\`\`

### 4.4 Endpoints

**\`POST /api/sessions\`**: create a meetup
\`\`\`json
// request
{ "title": "Friday drinks", "departureTime": null, "objective": "fair",
  "participants": [{ "name": "Kavit", "location": { "lat": 51.4613, "lon": -0.1156, "label": "Brixton" }, "mode": "transit" }] }
// 201 response
{ "slug": "k3f9qa2p", "shareUrl": "/m/k3f9qa2p", "hostToken": "…", "version": 1,
  "session": { "title": "Friday drinks", "objective": "fair", "departureTime": null, "status": "planning" },
  "participants": [{ "id": "p_1", "editToken": "…", "...": "..." }] }
\`\`\`

**\`GET /api/sessions/:slug\`**: fetch the session. If there are ≥2 participants, include the latest cached result or compute it.
\`\`\`json
{ "slug": "k3f9qa2p", "version": 3, "session": { "title": "Friday drinks", "objective": "fair", "status": "planning" },
  "participants": [ /* Participant[] without tokens */ ],
  "result": { /* SolveResult or null */ } }
\`\`\`
Supports \`If-None-Match\` / \`?sinceVersion=\` for cheap polling.

**\`PATCH /api/sessions/:slug/participants\`**: add, update or remove a participant
\`\`\`json
// add
{ "op": "add", "participant": { "name": "Alex", "location": { "lat": 51.52, "lon": -0.10, "label": "Old Street" }, "mode": "cycling" } }
// update / remove (editToken or hostToken required for others' entries)
{ "op": "update", "id": "p_2", "editToken": "…", "patch": { "mode": "driving" } }
{ "op": "remove", "id": "p_2", "editToken": "…" }
// 200 response
{ "version": 4, "participants": [ /* ... */ ], "result": { /* recomputed SolveResult */ },
  "issued": { "participantId": "p_3", "editToken": "…" } }
\`\`\`
Also accepts session-level changes via \`PATCH /api/sessions/:slug\`: \`objective\`, \`departureTime\`, \`title\`.

**\`GET /api/geocode?q=brixton&limit=5&lat=51.5&lon=-0.12\`**: autocomplete proxy (Photon), cached
\`\`\`json
{ "results": [ { "label": "Brixton, London, SW9", "lat": 51.4613, "lon": -0.1156, "type": "district", "source": "photon" },
               { "label": "Brixton Underground Station", "lat": 51.4627, "lon": -0.1145, "type": "station", "source": "tfl" } ] }
\`\`\`

**\`POST /api/solve\`**: stateless solve, used for quick search and previews
\`\`\`json
// request
{ "participants": [ { "id": "a", "location": { "lat": 51.4613, "lon": -0.1156 }, "mode": "transit" },
                    { "id": "b", "location": { "lat": 51.52, "lon": -0.10 }, "mode": "cycling" } ],
  "objective": "fair", "departureTime": "2026-12-23T19:00:00Z", "includeVenues": true,
  "categories": ["pub", "cafe"], "maxResults": 5 }
// 200 response: SolveResult
{ "objective": "fair",
  "fairZone": { "type": "Feature", "geometry": { "type": "Polygon", "coordinates": [] }, "properties": { "bandMinutes": 28 } },
  "isochrones": [ { "participantId": "b", "minutes": 28, "geojson": {} } ],
  "candidates": [ /* MeetingCandidate[3..5], ranked */ ],
  "warnings": [ { "code": "PROVIDER_DEGRADED", "message": "Transit times estimated from cached data" } ],
  "meta": { "computedMs": 840, "cacheHits": 12, "providers": { "transit": "tfl", "street": "valhalla" } } }
\`\`\`
Errors: \`400\` validation (fewer than 2 or more than 8 participants, bad mode), \`422\` no feasible meeting point, \`429\` rate limited, \`503\` all routing providers unavailable.

**\`GET /api/venues?lat=..&lon=..&radius=500&categories=pub,cafe&openNow=true&limit=20\`**, or \`?slug=..&candidateId=..\`: venues around a point or candidate (local OSM index)
\`\`\`json
{ "venues": [ { "id": "osm:n123", "name": "The Example Arms", "category": "pub",
               "lat": 51.52, "lon": -0.09, "openingHours": "Mo-Su 12:00-23:00", "openNow": true,
               "tags": { "outdoor_seating": "yes" } } ],
  "attribution": "© OpenStreetMap contributors" }
\`\`\`

---

## 5. API cost & rate-limit hygiene

### 5.1 Caching
| Cache | Key | TTL | Notes |
|---|---|---|---|
| Geocode | normalised query + bias cell (~5 km) | 30 days | Also cache negative results for 1 day |
| Street matrix (cycle/drive/walk) | mode + snapped origin cell + snapped dest cell (grid ~100–150 m) | 30 days (no traffic in free OSM routing) | Symmetric reuse where valid |
| Street isochrone | mode + snapped origin + minute bands | 7–30 days | Used for the fair-zone overlay |
| Transit station pair (TfL) | from-station + to-station + mode set + time bucket (weekday peak / off-peak / evening / weekend / night) | 7 days for timetable buckets; 2–5 min if live disruptions are applied | The biggest saver, since TfL is one call per pair |
| Transit participant→hub | participant snapped cell + mode + bucket | same as above | |
| Venue tiles | tile id (e.g. z14 slippy tile or H3 res 8) + categories | until the next OSM extract refresh | Local DB, so effectively free |
| Solve results | hash of participants (snapped) + modes + objective + time bucket | 10–60 min | Makes live recalculation on join cheap |

Storage: SQLite tables with \`expires_at\`, plus an in-process LRU for hot keys.

### 5.2 Rate limiting and debouncing
- **Per IP:** token bucket, e.g. 60 requests/min overall; \`/api/solve\` 10/min; \`/api/geocode\` 30/min.
- **Per session:** e.g. 30 solves per 10 min, and at most 8 participants.
- **Client debounce:** geocode autocomplete waits ~250–300 ms after typing stops, with a minimum of 3 characters. Participant edits are coalesced, and the server recomputes at most once per ~1 s per session.
- **Outbound throttles** per provider: TfL stays well below 500 req/min (e.g. a concurrency cap of 5 and ≤ 8 req/s). Photon is serialised to a modest rate. FOSSGIS public servers get ≤ 1 req/s if used at all. Every outbound call sends an identifying User-Agent.

### 5.3 Hard daily quota guards
- Per-provider daily counters in SQLite (\`provider_usage(provider, endpoint, day, count)\`), with the budget set below the verified free tier. For example, if ORS is used: Matrix ≤ 450/day, Isochrones ≤ 450/day, Geocoding ≤ 2,500/day. Geoapify ≤ 2,700 credits/day.
- At 80% the service logs a warning. At 100% it stops calling that provider until reset and switches to fallback.
- For any paid provider later, set provider-side daily quotas too (e.g. Google Cloud quota caps).

### 5.4 Graceful fallback
1. Serve stale cached values if available, marked as estimated.
2. Switch to the secondary provider (e.g. self-hosted Valhalla ↔ ORS ↔ FOSSGIS Valhalla).
3. Last resort for street modes: straight-line distance × mode speed (cycle ~15 km/h, drive ~25 km/h urban, walk ~4.8 km/h), flagged \`estimated\`. Last resort for transit: MOTIS self-hosted, or the cached station-pair matrix.
4. The response always includes \`warnings[]\` so the UI can say results are approximate.

### 5.5 Attribution and policy compliance
Show "© OpenStreetMap contributors" wherever OSM data appears, plus TfL attribution and, if used, Transitous/Geoapify attribution. Keep third-party keys server-side only.

---

## 6. Decisions needed from Kavit before scaffolding
1. **Target geography:** London-first (TfL + Valhalla, simplest zero-cost path) or UK/global from day one (needs self-hosted MOTIS + GTFS data)?
2. **Zero-cost approach:** stay 100% free with no-signup or self-hosted OSM services, or use free-tier keys that need an account (ORS, Geoapify), or an existing key Kavit already has (Google, Mapbox, TravelTime)? Also: is self-hosting Valhalla/MOTIS on a small server acceptable?
3. (From the PRD) Should the MVP stop at neighbourhoods/stations, or include specific venues?

## 7. Sources checked (22 Dec 2026)
- TfL: https://api-portal.tfl.gov.uk/faq ; https://techforum.tfl.gov.uk/t/application-id-and-key/3595 ; live test of api.tfl.gov.uk/Journey/JourneyResults
- TravelTime: https://docs.traveltime.com/api/overview/usage-limits ; https://traveltime.com/pricing
- ORS / HeiGIT: https://account.heigit.org/info/plans ; https://ask.openrouteservice.org/t/public-transport-profile-in-direction/7265
- Google: https://developers.google.com/maps/billing-and-pricing/pricing ; https://developers.google.com/maps/documentation/routes/usage-and-billing ; https://developers.google.com/maps/billing-and-pricing/sku-details/routes
- HERE: https://docs.here.com/transit/docs/readme-public-transit-api-v8 ; https://freetier.wiki/services/here/ (third-party)
- Transitous / MOTIS: https://transitous.org/api/ ; https://github.com/motis-project/motis
- OTP2: https://opentripplanner.readthedocs.io/en/latest/sandbox/TravelTime/
- Valhalla / FOSSGIS / OSRM: https://valhalla.github.io/valhalla/api/matrix/ ; https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ ; https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy
- Geoapify: https://www.geoapify.com/pricing/ ; https://www.geoapify.com/pricing-details/ ; https://apidocs.geoapify.com/docs/isolines/
- Mapbox: https://www.mapbox.com/pricing ; https://docs.mapbox.com/api/navigation/isochrone/
- Geocoding / POIs: https://photon.komoot.io/ ; https://operations.osmfoundation.org/policies/nominatim/ ; https://wiki.openstreetmap.org/wiki/Overpass_API ; https://foursquare.com/pricing/ ; https://docs.foursquare.com/developer/reference/upcoming-changes
- UK data: https://data.bus-data.dft.gov.uk/downloads/ ; https://planarnetwork.github.io/gb-transit/feeds/
