# Midlane NYC

**Find the middle. Split the rest.**

Midlane NYC is the English-language New York version of Pintu. The page keeps
the same core flows—meet in the middle, decision spinner, food picks, shared
rooms, and group ledger—while using NYC address search, USD formatting, and
NYC-oriented route information.

## Run locally

Serve this directory over HTTP. Browser location requires either a secure
context or `localhost`.

```powershell
cd C:\Users\BitAltas\Documents\Codex\2026-07-15\si-ka\pintu-nyc
node scripts/serve.cjs
```

Open `http://localhost:8080`.

## Current product behavior

- Address autocomplete and geocoding use NYC Planning Labs GeoSearch.
- The midpoint flow accepts each person's starting point, shows nearby places,
  and ranks candidate meeting points by a fairness score.
- Each candidate can be compared in three modes: Balanced, Subway, or Taxi.
  Subway results include estimated duration, transfers, and available line
  names. Taxi results include estimated duration and a clearly labelled NYC
  planning price range; they are not Uber/Lyft quotes.
- A shared midpoint room or shared ledger can be created with a room code.
  Other devices can join with that code, and the shared room state is refreshed
  periodically through the Supabase-backed room gateway.
- Trips loads every active cloud room for the current Supabase identity. Guests
  can use **Save with Google** to link Google without changing their room UID;
  **Sign in to existing Google** is explicit and warns that guest rooms do not
  merge. A linked account restores its active rooms on any device. The account
  card shows the verified name/email and supports local sign-out.
- The Share action creates an invitation URL. If the receiving browser already
  has a saved display name, it attempts to join automatically; otherwise the
  room code is prefilled on the home screen for the user to confirm.
- The decision spinner starts empty. Food cards are built from the latest
  nearby-place search and can be passed or saved. Ledger amounts are stored as
  integer cents. Each expense has a stable id, an explicit payer, and an
  explicit set of people sharing it. Concurrent room edits are merged per
  member and per expense; deletion tombstones prevent stale browsers from
  bringing removed records back. Settlement is calculated locally from the
  merged shared ledger.

## Route configuration

`POST /api/routes/compare` is a server-side boundary around Google Routes API.
The browser never receives the provider key. Set the hosted runtime value
`GOOGLE_MAPS_API_KEY` before deploying to enable live route comparison.

The endpoint intentionally rejects oversized requests, more than eight origins
or four candidate destinations, and coordinates outside a broad New York
metropolitan-area boundary. These limits prevent an accidental or abusive
request from multiplying Google Routes billing. If the key is not configured,
the UI still shows the geometric midpoint and nearby places but reports that
live subway/taxi data is unavailable; it never invents travel times or prices.

Google Routes usage may incur charges and requires the appropriate Google Cloud
project, API enablement, billing account, and usage limits. Starting-point
coordinates are sent to the route provider when the user presses Calculate.

## Data and third-party services

Room and ledger data are stored through the Supabase-backed room gateway so the
room code works across devices. New visitors receive an anonymous Supabase
identity; linking Google preserves that identity and its memberships. Spinner
names, food-card state, and the local fallback ledger are kept
under `midlane_nyc_*` local-storage keys. Existing `pintu_nyc_*` values are read
for a gentle one-time migration, while new saves use the Midlane namespace.

Typed addresses go to NYC Planning Labs GeoSearch, map tiles come from
OpenStreetMap, and nearby-place queries use the public Overpass API. Browser
location is requested only after the user presses the location control. Do not
enter sensitive information into the demo.

## Before a production launch

Configure Supabase Auth with anonymous sign-ins and Google OAuth, enable manual
identity linking, and allow the exact production and preview redirect URLs.
Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and
`ALLOWED_ORIGIN` in the hosted runtime. The publishable key may be returned to
the browser; service-role/secret keys and Google OAuth client secrets must stay
in Supabase/Vercel server settings. Configure and monitor Google Routes, confirm
provider quotas and terms, publish a privacy/retention/deletion policy, review
room-code access and anonymous membership behavior, and complete accessibility,
security, and observability checks.

## Checks

Run:

```powershell
node scripts/test-nyc.cjs
node scripts/test-auth-ui.cjs
node scripts/test-ledger-ui.cjs
```

The check covers asset packaging, branding and storage namespacing, shared-room
create/join/list payloads, invitation auto-join wiring, multi-point meetup
state, concurrent ledger merge and tombstones, selected-member expense splits,
multi-room Trips wiring, spinner guards, taxi/subway scoring, route-adapter
behavior, request limits, the unconfigured route response, static-worker
routes, and JavaScript syntax.

The ledger UI check runs the real page in a local browser against an in-memory
room service. It verifies automatic creator membership, selected-member
splitting, two separately recoverable ledger rooms, and exact room restoration.

`node scripts/test-live-all.cjs` is the production two-browser exercise. It
creates and joins both room types, performs simultaneous ledger writes from two
sessions, verifies selected split members and deletion propagation, creates a
second ledger, restores the first from Trips, and then cleans up its test rooms.

## Hosted preview build

Run `node scripts/package-site.cjs` to build the self-contained Cloudflare
Worker, include the source commit in the archive, invoke the official Sites
packaging helper, and verify `site.tar.gz`. Generated output is intentionally
excluded from Git.

## Vercel deployment

The repository is also Vercel-compatible: `index.html` and the JavaScript
adapters are served as static assets, while `api/routes/compare.js` is a Node
Serverless Function. Import the repository into Vercel with the project root
set to this directory; `vercel.json` runs `npm run vercel-build` and publishes
the generated `dist` directory. Keep the framework preset as **Other**, and add the
server-only environment variable `GOOGLE_MAPS_API_KEY`. No key is bundled into
the browser assets. The function preserves the same request-size, origin and
candidate limits as the Cloudflare Worker route.
