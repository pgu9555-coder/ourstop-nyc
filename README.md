<p align="center">
  <img src="docs/readme/banner.png" alt="OurStop: the fair place to meet in NYC" width="100%">
</p>

<p align="center">
  <a href="https://pintu-nyc.vercel.app"><b>Try it live →</b></a> &nbsp;·&nbsp;
  <a href="https://pintu-nyc.vercel.app/#/demo">Demo room (no friends needed)</a> &nbsp;·&nbsp;
  <a href="#for-developers">For developers</a>
</p>

<p align="center">
  <img alt="Free" src="https://img.shields.io/badge/price-free-0F3D36">
  <img alt="No sign-up" src="https://img.shields.io/badge/accounts-none-0F3D36">
  <img alt="Vanilla JS" src="https://img.shields.io/badge/stack-vanilla%20JS-C2603E">
  <img alt="MIT" src="https://img.shields.io/badge/license-MIT-B8892B">
</p>

# OurStop

**Picking where to meet in New York always ends with someone riding the train for an hour.**
OurStop fixes that. Send your friends one link, everyone adds where they're coming
from, and OurStop uses real MTA subway schedules to find the stop where *nobody's*
trip is long. Then the group swipes on restaurants and night-out spots near that
stop, and when everyone likes the same place it's a match. After dinner, a shared
ledger splits the bill with NYC sales tax, tip and Venmo links.

No app to install, no accounts, no ads, no tracking.

<p align="center">
  <img src="docs/readme/screens.png" alt="Four steps: share one link, get the fair stop, swipe till it's a match, lock the plan" width="100%">
</p>

<table>
<tr>
<td width="62%" valign="top">

### What it does

- 🚇 **Fair stop, not just the midpoint.** Ranks stations by the *longest* trip in
  the group, using MTA timetables for weekday, weekend, evening and late night.
- 🍜 **Swipe together.** 17,000+ NYC restaurants (from city health-inspection data)
  plus 1,700+ bars, karaoke spots and shows. "Open then" filters by when you're actually going.
- 💘 **It's a match.** When everyone who voted likes a place, the plan locks for the
  whole group, with each person's route and time.
- 🧾 **Split the bill.** Trip ledger with NYC 8.875% tax, tip and one-tap Venmo.
- 🔗 **One link, live.** Changes show up on everyone's phone in about a second.
- 🔒 **Private by design.** No sign-in, no cookies, no analytics. Rooms are only
  reachable with their code.

</td>
<td width="38%" valign="top" align="center">

<img src="docs/readme/demo.gif" alt="OurStop demo: from starting points to a locked plan" width="240">

<sub>The whole night, decided in one link</sub>

</td>
</tr>
</table>

### Built with

Plain HTML, CSS and JavaScript (no framework, no bundler) · Supabase (Postgres +
Realtime, locked down to room-code functions) · Leaflet + OpenStreetMap · MTA GTFS ·
NYC Open Data · GitHub Actions for a monthly data refresh · Vercel.

<a id="for-developers"></a>

## For developers

The rest of this page is the technical guide: screens, the fair-stop algorithm,
the data pipeline and how to run it yourself.

### Screens


Each screen is a hash route in `js/app.js` (see the route table at the top of
that file). The approved 390px mockups the UI follows are in `design/v1/`.

| Route | Screen |
|---|---|
| `#/` | Home: start a meetup or demo, join a room by link or code, pointer to Tools in Trips |
| `#/meet` | Create a meetup room or join one by code |
| `#/r/CODE` | Where everyone's coming from: start points (search or Locate), leaving now or a set time |
| `#/r/CODE/spots` | Meetup spots: map plus the three fairest stops |
| `#/r/CODE/food` | Pick a spot: swipe on places near the chosen stop (food groups, "Open then", Night out) |
| `#/r/CODE/room` | Room code, invite link, who has joined, the match banner |
| `#/ledger` | Start a trip ledger |
| `#/r/CODE/ledger` | Trip ledger: people, expenses, NYC tax + tip, settle up, Venmo links |
| `#/spin` | Who pays: a spinner, kept on this phone |
| `#/trips` | My trips: rooms this browser has opened, plus Tools (trip ledger, spinner) and Backup & restore |
| `#/privacy`, `#/terms`, `#/contact` | Privacy, Terms and Contact |

### How the fair stop is computed

`js/subway.js` loads `data/subway.json`, a compact station graph built from the
MTA subway GTFS feed, with separate service for weekday, weekend, evening and
late-night periods. For each person it finds the fastest door-to-door trip to
every station:

- **walk** to a nearby station (straight-line distance x 1.3 for the street
  grid, at about 80 m a minute);
- **wait** for the train: half the line's headway in that period, plus a minute;
- **ride**: the median scheduled time of each hop;
- **transfer**: MTA's transfer walking time plus the wait for the next line.

Short trips may simply be walked. Then:

1. Find the fairest stop: the one that **minimises the longest trip** in the group.
2. Keep stops whose longest trip is within 5 minutes of that (widening to 10,
   15 or 25 if needed) **and** that have at least 40 places to eat nearby.
3. Rank those by liveliness (more places is better, up to 150) minus about one
   step per 7 extra minutes on the longest trip.
4. Return the top three, at least 900 m apart, so they are different neighbourhoods.

Times are schedule-based estimates, not live service. Without place counts the
app falls back to ranking by time alone.

### Code layout

| Path | What it is |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | The app shell and every screen |
| `js/subway.js` | Travel-time engine and fair-stop ranking |
| `js/split.js` | Bill math in integer cents (`compute`, and `settle()` for who pays whom) |
| `js/places.js` | Place data loading, food groups, address search (Nominatim) and a fallback Overpass lookup |
| `js/hours.js` | Opening-hours parsing ("open then") |
| `js/store.js` | Supabase real-time rooms, or local mode when no keys are set |
| `js/art.js` | Line drawings for place cards that have no photo |
| `js/config.js` | Supabase URL and anon key, `CONTACT_EMAIL`, `GOOGLE_PHOTOS` switch |
| `api/photo.js` | Optional serverless Google Places photo lookup (off; see below) |
| `data/subway.json` | Station graph from MTA GTFS |
| `data/venues.json` | Places-to-eat counts per station (used by the ranking) |
| `data/places/<stop>.json` | Restaurants near each stop |
| `data/fun/<stop>.json` | Night out: bars, karaoke, games, shows, clubs near each stop |
| `data/chains.json` | Chain names, moved to the back of the deck |
| `data/meta.json` | Build date and counts shown in the footer |
| `scripts/` | Data builders (Python, standard library only) and `build-dist.cjs` |
| `supabase/schema.sql` | Tables (then run `migration_002a_rpcs.sql` and `migration_002b_lockdown.sql`; see `supabase/LOCKDOWN_STEPS.md`) |
| `tests/run.js` | Tests for travel times, ranking, bill split, hours and data shape |
| `vendor/` | Leaflet 1.9.4 and supabase-js 2.45.4, served locally (no CDN) |

### Data pipeline

Places are refreshed monthly by `.github/workflows/places-data.yml` (GitHub
Actions, on the 3rd of each month and whenever a builder script changes). It runs:

```bash
python3 scripts/build_places.py data/subway.json data/places   # NYC DOHMH places + data/chains.json
python3 scripts/build_extras.py data/places                    # hours, websites, booking links, photos (OSM, Wikidata, sites)
python3 scripts/build_fun.py data/subway.json data/fun         # Night out from OpenStreetMap
python3 scripts/build_meta.py data                             # data/meta.json
node tests/run.js
```

and commits the changed data as `pintu-data-bot`. If OpenStreetMap's Overpass
service is down, the previous hours, photos and websites are kept (marked
"stale") and the workflow opens a "Monthly data refresh failed" issue.
`build_extras.py` and `build_fun.py` take `--offline` to test that fallback.

Photos come, first found wins, from the OpenStreetMap place's `image` /
`wikimedia_commons` tag, its Wikidata image, then the place's own website
(share image and large images). Logos, menus and flat graphics are dropped.

#### Photo mirroring and moderation

`scripts/mirror_photos.py` runs in the monthly job after `build_fun.py`. Cards
never hotlink restaurant sites: each unique photo URL is downloaded once
(10 s timeout, 8 MB cap), rejected if it is not an image, animated or under
300 px wide, screened with the open-source **NudeNet 3.4.2** detector (ONNX,
CPU, MIT; the model ships inside the pip package, no API or cost), resized to
at most 480x480 and saved as WebP q72 at `img/p/<sha1(url)[:16]>.webp`. Photos
with an *exposed* genital / anus / buttocks / female-breast detection scoring
>= 0.30 (deliberately low) are dropped and logged; the gambling-spam URL rule
from `build_extras.py` also applies. If the model cannot load, the script
fails rather than skipping moderation. `data/photo-manifest.json` maps
url -> `{file, w, h, mirrored_at, nsfw}` so later runs only handle new URLs
(rejected photos are re-checked after 90 days); unreferenced thumbnails are
pruned. Field 10 of every row becomes `img/p/<file>.webp`, or `''` when the
photo failed or was rejected (the card shows its drawing). If more than 40% of
new downloads fail, it exits non-zero and rewrites nothing. Expect roughly
3,000 photos x ~25 KB = ~75 MB in the repo.

To mirror only (no rebuild): Actions -> Refresh places data -> Run workflow ->
`mirror_only: true`. Locally: `pip install pillow nudenet==3.4.2` then
`python3 scripts/mirror_photos.py data img/p`; self-test:
`python3 -I scripts/test_mirror_photos.py`.

The subway graph and the per-station counts change rarely and are rebuilt by hand:

```bash
curl -O https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip
unzip gtfs_subway.zip -d gtfs
python3 scripts/build_subway.py gtfs data/subway.json
python3 scripts/build_venues.py data/subway.json data/venues.json
```

### Data sources and licences

- **Restaurants:** NYC DOHMH Restaurant Inspection Results, via NYC Open Data
  (dataset `43nn-pn8j`), published under the NYC Open Data terms of use.
- **Hours, websites, Night out places, address search, map tiles:**
  © OpenStreetMap contributors, available under the
  [Open Database License (ODbL)](https://www.openstreetmap.org/copyright).
  Address search uses Nominatim; backup map tiles are © Esri.
- **Some photos:** Wikidata (CC0 data) and Wikimedia Commons (each file under
  its own licence, as shown on Commons). Other photos are loaded from each
  place's own website and belong to their owners.
- **Subway schedules:** MTA GTFS static feed, under the MTA's developer terms.

OurStop is not affiliated with the MTA, the City of New York, OpenStreetMap,
OpenTable, Resy or Venmo.

### Privacy

No accounts, no sign-in, no ads, no analytics, no tracking scripts and no
cookies. Location is read only when you tap Locate. A room holds what the group
types into it (names, starting points, optional Venmo handles, votes and
expenses); My trips and your name stay in this browser's local storage. The
full, plain-English policy is the in-app Privacy page (`#/privacy`), and it is
kept in step with what the code actually does.

### Run it locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

No build step is needed to develop. `npm run vercel-build` only copies the site
into `dist/` for Vercel (`scripts/build-dist.cjs`).

`js/config.js` holds the Supabase project URL and **anon** key (safe to ship in
a browser; never put a service-role key there). Empty both values to run in
**local mode**: rooms live only in that browser, and its tabs sync live, which
is enough to try everything.

Run the tests:

```bash
node tests/run.js
```

### Real-time rooms (Supabase)

1. Create a Supabase project.
2. SQL Editor: run `supabase/schema.sql` (tables `meet_rooms`, `meet_people`,
   `meet_votes`), then `supabase/migration_002a_rpcs.sql` (room-code RPCs and
   the realtime "changed" signal), then `supabase/migration_002b_lockdown.sql`
   (removes direct table access). On a fresh project you can run all three
   back to back; on a live one follow the zero-downtime order in
   `supabase/LOCKDOWN_STEPS.md`.
3. Put the Project URL and anon public key in `js/config.js`.

Rooms work like a shared link: anyone with the room code (9 characters; rooms made before migration 003 use 6; see supabase/MIGRATION_003.md) can read and
edit that room, without signing in. Once 002b has run, the tables are not
readable with the public key; the app goes through database functions that
need the room code, and live sync is an empty "changed" broadcast on
`room:<code>`. Creating rooms is capped at about 120 per minute across the
whole site (a coarse abuse brake, not per-user rate limiting).

### Optional: Google Maps photos

`api/photo.js` can look up a Google Places photo for cards without one. It is
off (`GOOGLE_PHOTOS: false` in `js/config.js`). Turning it on needs a
`GOOGLE_PLACES_KEY` environment variable in Vercel (Google bills each photo
shown) and an update to the Privacy page.

### Deploy

Pushing to `main` deploys to Vercel (`vercel.json`: build command
`npm run vercel-build`, output `dist/`). `vercel.json` sets a strict Content
Security Policy, so any new outside domain must be added there too.

### Contributing

Issues and pull requests are welcome.

- `node tests/run.js` must pass.
- Keep the UI matching `design/v1/`, and keep the Privacy and Terms pages true
  to what the code does.
- Don't hand-edit `data/places`, `data/fun`, `data/chains.json` or
  `data/meta.json`: data changes come from the monthly bot. To change the data,
  change the builder in `scripts/`.
- Never commit secrets; the browser only ever gets the Supabase anon key.

### Licence

[MIT](LICENSE) © 2026 Pintu NYC contributors. Data keeps its own licences (above).
