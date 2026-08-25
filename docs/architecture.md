# Pintu NYC architecture

## System shape

```mermaid
flowchart LR
  input["2–8 starting points"] --> geo["Local station search / NYC GeoSearch"]
  geo --> router["Browser subway router"]
  gtfs["Bundled MTA schedule graph"] --> router
  router --> matrix["Member × candidate route matrix"]
  matrix --> fairness["Fair / fast / transfer ranking"]
  fairness --> results["Explainable shortlist"]
  results --> map["Leaflet + OpenStreetMap"]
  results --> venues["Purpose-filtered Overpass lookup"]
```

The application is intentionally static. It can run from a local HTTP server or from the generated worker bundle without a database, API key, account, or build-time JavaScript dependency.

## Modules

- `index.html` owns the semantic page structure and responsive visual system.
- `pintu-app.js` coordinates planner state, address resolution, and result rendering; `pintu-tools.js` owns the spinner, expense ledger, saved-trip view, and their browser storage/migration.
- `nyc-transit.js` loads the graph, searches stations, estimates origin walking, and runs route-aware Dijkstra searches.
- `nyc-fairness.js` scores the complete member/candidate matrix and applies stable ranking modes.
- `nyc-map-adapter.js` isolates NYC GeoSearch, Leaflet/OSM rendering, Overpass venue lookup, and external directions links.
- `nyc-core.js` contains exact-cent splitting, settlement, and spinner rotation math retained from the original Pintu prototype.
- `scripts/build-transit.py` turns official source data into the compact checked-in graph.
- `scripts/build-site.cjs` packages the exact static assets behind a strict route allowlist and security headers.

## Transit graph build

The generator collapses directional GTFS platform stops into MTA station complexes, streams trips and stop times, and records a directed edge for each adjacent station pair and route. Each edge uses the weighted median scheduled duration observed in the feed. The checked-in graph currently contains 445 station complexes and 2,082 directed route edges.

At runtime, an origin address is associated with up to three nearby stations within the user's estimated walk limit. Dijkstra state is `(station, active route)`, so boarding, remaining on a train, and changing routes have different costs. Each state keeps a compact Pareto frontier across minutes and transfers, allowing the transfer-first ranking to retain a slightly slower route when it avoids a change. A common candidate is valid only when every participant can reach it.

## Ranking model

Pintu exposes raw metrics instead of hiding them in one opaque score:

- `max`: slowest participant's estimated trip.
- `mean` / `total`: overall group burden.
- `spread`: difference between fastest and slowest trips.
- `maxTransfers` / `totalTransfers`: transfer burden.
- `maxWalk`: largest estimated origin walk.

Stable lexicographic sorting keeps trade-offs legible. “Fairest” prioritizes `max`, then `spread`; “Fastest overall” prioritizes `total`; “Fewest transfers” prioritizes transfer counts.

## Privacy and security

- Planner state is held in memory; only the secondary spinner and ledger use local storage.
- Shared shortlist text includes candidate metrics but excludes origins.
- Geolocation is requested only from the location button.
- The hosted worker rejects methods other than GET/HEAD, serves only enumerated assets, denies framing, and restricts network connections with CSP.
- User-controlled strings are escaped before HTML rendering and map popups.

## Upgrade path

The provider boundaries allow a future backend to replace heuristic waits with a time-dependent transit matrix, add MTA service alerts, persist invite rooms, or support PATH/bus/ferry service without changing the fairness engine or result model.
