# Pintu NYC product specification

## Product promise

Pintu NYC helps a group choose a meetup station by comparing each person's estimated subway burden instead of drawing a geographic midpoint.

The primary user is a group of 2–8 people meeting for dinner, coffee, or study within New York City. A useful result must be explainable: users should see the slowest trip, the group average, the time gap, transfers, estimated walk, and each person's route lines.

## Required user journey

1. A user can set a date, time, meetup purpose, maximum estimated walk, and an optional fully accessible destination preference.
2. A user can add, rename, and remove participants from a 2–8 person plan.
3. Each starting point can be selected from a local MTA station search, an NYC address suggestion, a typed NYC address, or explicit browser location permission.
4. A sample NYC trip can populate a credible three-person plan without network geocoding.
5. The app ranks common reachable subway station complexes in three modes:
   - **Fairest:** minimize the longest trip, then the spread and total time.
   - **Fastest overall:** minimize total group travel time.
   - **Fewest transfers:** minimize the worst and total transfer burden before time.
6. Results show one selected recommendation, at least two alternatives when available, participant-level route estimates, a map, transit directions, nearby venues, and a shareable privacy-safe shortlist.
7. Users can switch ranking modes, select an alternative, and edit the original plan without reloading.
8. Empty, unavailable-data, no-common-route, geolocation-denied, map-unavailable, and nearby-search-unavailable states must remain understandable.

## Trust requirements

- The interface must say that results are MTA schedule estimates and are not live directions.
- The calculation must use a checked-in graph generated from official MTA static GTFS and station metadata.
- The product must not claim street-network walking, live delays, complete step-free routing, or coverage of buses, PATH, ferries, or commuter rail.
- Typed addresses may be sent to NYC GeoSearch; the browser-local privacy boundary must be disclosed before calculation.
- Exact origins must not appear in shared shortlist text.
- Third-party map and data attribution must remain visible.

## Secondary local tools

The decision spinner and USD group ledger remain available as browser-local utilities. The ledger supports adding/removing members, exact-cent settlement, expense add/edit/delete, and clearing the local trip. Existing `midlane_nyc_*` browser data remains readable during the Pintu migration.

## Quality bar

- Mobile-first at 390 × 844 and usable desktop layout at 1440 × 900.
- Keyboard-visible focus, meaningful labels, live status text, and semantic tabs.
- No uncaught page errors or relevant console warnings in the primary journey.
- Deterministic unit checks for the graph, routing, fairness ranking, settlement math, and hosted worker.
- Browser interaction coverage for sample trip → recommendation → ranking switch → alternative selection, plus spinner and ledger smoke tests.

## Deliberate MVP boundaries

- No accounts, rooms, invitations, cross-device state, or production monitoring.
- No claim of optimal real-time routing. Initial wait and transfer cost are conservative heuristics on top of scheduled segment medians.
- Accessibility filtering guarantees only a destination marked fully accessible in the current MTA station snapshot; it does not guarantee an end-to-end step-free path.
