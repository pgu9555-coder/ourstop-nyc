# Pintu NYC

**Find a fair way to meet.**

Pintu NYC is a browser-local MVP for choosing a meetup point by estimated NYC subway burden, not a geographic midpoint. Add two or more starting points and Pintu ranks reachable subway station complexes by the slowest person's estimated trip, total travel time, or transfers.

The route estimate is derived from a bundled snapshot of MTA New York City Transit static GTFS schedules and station data. It includes scheduled in-vehicle time, estimated waits, transfers, and a walking estimate to the nearest station. It is not real-time service status, turn-by-turn navigation, or a guarantee that a route is operating.

## Run locally

Serve this directory over HTTP. Browser location requires a secure context or `localhost`.

```powershell
cd C:\Users\BitAltas\Documents\ChatGPT\自己\pintu-nyc
node scripts/serve.cjs
```

Open `http://localhost:8080`.

## What works in this MVP

- NYC address search through NYC Planning Labs GeoSearch.
- Transit-aware meetup candidates using the bundled MTA schedule graph.
- Three ranking modes: fairest (minimize the longest trip), fastest overall, and fewest transfers.
- Candidate details for each person's estimated minutes, transfers, walk time, and schedule caveats.
- Clickable alternatives, participant-specific external transit directions, a privacy-safe share summary, and purpose-filtered nearby places.
- Leaflet/OpenStreetMap map preview with participant origins and the selected station.
- A local decision spinner and USD group ledger as secondary tools. The ledger supports exact-cent settlement and expense editing/deletion.
- Browser persistence for the secondary tools. Current saves use `pintu_nyc_*`; legacy `midlane_nyc_*` data remains readable.

For the product requirements and engineering rationale, see [the product specification](docs/product-spec.md) and [architecture notes](docs/architecture.md).

## Transit data updates

The checked-in `data/nyc-subway-graph.json` is generated from official MTA static GTFS and MTA Subway Stations data. To refresh it, use Python 3 with network access:

```powershell
python scripts/build-transit.py --refresh
node scripts/test-transit.cjs
```

The generator records the feed version, date range, source URL, and generation date in the JSON metadata. The graph is a schedule estimate; it does not include live MTA alerts. Review the generated diff and rerun all checks before shipping an update. The raw ZIP/CSV inputs belong under ignored `data-source/`; only the generated compact graph is committed.

Sources:

- [MTA Open Data](https://www.mta.info/open-data)
- [MTA Subway Stations](https://data.ny.gov/Transportation/MTA-Subway-Stations/39hk-dx4f)
- [MTA GTFS static feed](https://data.ny.gov/Transportation/MTA-General-Transit-Feed-Specification-GTFS-Static/fgm6-ccue)
- [NYC Planning Labs GeoSearch](https://geosearch.planninglabs.nyc/)
- [OpenStreetMap](https://www.openstreetmap.org/)
- [Overpass API](https://overpass-api.de/)

Typed addresses are sent to GeoSearch for lookup. Map tiles come from OpenStreetMap, and nearby-place queries are sent to Overpass. Location is requested only after the location control is pressed. Do not enter sensitive information in this preview.

## Not included

Shared rooms, invitations, accounts, authentication, cross-device synchronization, live transit alerts, complete step-free path validation, buses, PATH, ferries, production map-provider guarantees, quotas, monitoring, or a complete privacy-policy workflow.

## Checks

Install the browser-test dependency once, then run the full suite:

```powershell
npm install
npx playwright install chromium
npm test
```

The checks cover ranking behavior, the MTA graph, settlement math, map-provider failure states, the packaged worker's GET/HEAD/404/405 behavior and CSP, plus a real Chromium journey through sample planning, ranking changes, alternative selection, the spinner, and the ledger.

## Hosted preview build

Run `node scripts/package-site.cjs` from a clean commit to build the self-contained Cloudflare Worker, add its source commit to the archive, invoke the official Sites packaging helper, and verify the resulting `site.tar.gz`. The generated directory and archive are intentionally excluded from Git.
