# Pintu NYC

The fair place to meet in New York. Everyone adds where they're coming from;
Pintu finds the subway stop where nobody's trip is long, the group swipes on
places nearby, and the bill gets split with NYC tax, tip and Venmo links.

Plain HTML/CSS/JS — no build step. Open it from any static web server.

## What's here

| Path | What it is |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | The app (screens and routes below) |
| `design/v1/*.html` | Approved screen mockups (390px) the app is built to match; see `design/v1/README.md` |
| `js/subway.js` | Travel-time engine: walk + wait + ride + transfers, fairest-stop ranking |
| `js/split.js` | Bill math in integer cents: the per-stop split (`compute`) and the trip ledger's `settle()` (who pays whom, always adds up exactly) |
| `js/places.js` | Free address search (Nominatim) and nearby places (Overpass), both OpenStreetMap |
| `js/store.js` | Supabase real-time rooms, or local mode when no keys are set |
| `js/config.js` | Your Supabase URL and anon key, `CONTACT_EMAIL` for the Contact page, and `GOOGLE_PHOTOS` (off; see below) |
| `js/art.js` | Drawn pictures for place cards without a photo: one per food group and per Night out type |
| `data/subway.json` | Station graph built from MTA schedules (57 KB) |
| `data/venues.json` | Places to eat within ~10 min of each station (NYC DOHMH data) |
| `scripts/build_venues.py` | Rebuilds `data/venues.json` from NYC Open Data |
| `tests/run.js` | Travel-time, ranking and bill-split tests: `node nyc/tests/run.js` |
| `scripts/build_subway.py` | Rebuilds `data/subway.json` from the MTA GTFS feed |
| `supabase/schema.sql` | Tables (run `migration_002_lockdown.sql` after it for access rules, RPCs and realtime) |
| `vendor/` | Leaflet 1.9.4 and supabase-js 2.45.4 (so nothing loads from a CDN) |
| `img/`, `manifest.webmanifest` | App icon, favicon, iPhone home-screen icon and the 1200×630 link-preview image (`img/share.png`) |

## Screens

Each screen is a hash route in `js/app.js`. Back chevrons go to the parent route.

| Route | Screen | What it does |
|---|---|---|
| `#/` | Home | Join a room by code (saves your name), quick tools, Privacy / Terms / Contact links, Backup & restore |
| `#/meet` | Find the middle | Create a meetup room, or join one by code |
| `#/r/CODE` | Where everyone's coming from | Leaving now or a date and time; each person's starting point (search or Locate); add a friend |
| `#/r/CODE/spots` | Meetup spots | Map and the top three stops ranked by the longest trip; Meet here, then Pick food |
| `#/r/CODE/food` | Food blind box | Swipe or tap on nearby places (pass, random pick, like); filters for open-then and top cuisines; group picks |
| `#/r/CODE/room` | Room code | Copy invite link or Share; who has given a starting point; a match banner when everyone likes a place |
| `#/ledger` | Start a trip ledger | Trip name and your name, then a new room |
| `#/r/CODE/ledger` | Trip ledger | People (names, Venmo handles), Expenses (add or edit, split among, optional NYC tax + tip), Settle up (balances, copy summary); Venmo links and Paid toggles |
| `#/spin` | Who pays · Spinner | A wheel with one slice per person; local only, remembers its people |
| `#/trips` | My trips | Rooms this browser has opened, This week / Earlier, Meetups and Ledgers filters, Live pill, and what you get or owe on each ledger |
| `#/privacy` | Privacy | Plain-English: what a room stores and where, what stays on the phone, location, outside services, deleting data. Dated "Last updated" |
| `#/terms` | Terms | Short terms: free as-is service, estimates not live service, restaurant data may be wrong, money is settled by people (Pintu never handles it), not affiliated with the MTA, NYC, OpenStreetMap, OpenTable, Resy or Venmo, data credits |
| `#/contact` | Contact | "Email us" (`mailto:`, subject "Pintu NYC feedback") when `CONTACT_EMAIL` is set, otherwise "Contact details coming soon"; what to include; links to Privacy and Terms |

Trips are saved on this phone (`localStorage`, key `pintu_trips_v1`). Backup & restore
downloads that list as JSON and restores it, merging by room code. The rooms themselves
live in Supabase when it is configured, or only in this browser in local mode.

Ledger data lives in each room's `bill` column as
`{kind: 'ledger', expenses: [{id, title, cents, payerId, among, taxTip, tipPct}], paid: {'fromId>toId': true}}`,
so no tables or columns were added.

## Run it locally

```bash
cd nyc
python3 -m http.server 8000
# open http://localhost:8000
```

With `js/config.js` empty it runs in **local mode**: rooms live in that one
browser, and tabs of it sync live — fine for a demo.

The Privacy and Terms pages hold the copy shown to users; keep them in step with
what the code does (they are checked against it, not against the mockups). Set
`CONTACT_EMAIL` in `js/config.js` to turn on the Contact page's email button.

## Turn on real-time rooms (Supabase)

1. Create a free project at supabase.com.
2. SQL Editor → New query → paste `supabase/schema.sql` → Run.
3. New query → paste `supabase/migration_002_lockdown.sql` → Run (required;
   see `supabase/LOCKDOWN_STEPS.md` for checks and rollback).
4. Project Settings → API → copy the **Project URL** and the **anon public** key
   into `js/config.js`.

Rooms work like a shared link: anyone with the 6-character code can read and
edit that room, without signing in. The tables themselves are not readable with
the public key; the app goes through database functions that need the room
code, and live sync is an empty "changed" broadcast on `room:<code>`.

## Deploy

Any static host works. Fastest: drag the `nyc` folder onto
https://app.netlify.com/drop. Vercel, Cloudflare Pages and GitHub Pages also work.

## Refresh the subway data

MTA publishes new schedules a few times a year (current data is valid through
the date shown in the app footer).

```bash
curl -O https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip
unzip gtfs_subway.zip -d gtfs
python3 nyc/scripts/build_subway.py gtfs nyc/data/subway.json
```

## How "fair" is calculated

For each person, Pintu finds the fastest trip to every station: walk to a
nearby station, wait (half the line's midday headway plus a minute), ride,
and transfer (MTA transfer walking time plus the next line's wait). Short
trips may be walked instead.

Then Pintu looks for stops that are fair **and** worth going to:

1. Find the fairest possible stop (shortest longest-trip in the group).
2. Keep stops whose longest trip is within 5 minutes of that (widening to
   10, 15, 25 if needed) and that have at least 40 places to eat nearby.
3. Rank those by liveliness — more places is better, but past 150 a stop
   is "lively enough" — minus about one step per 7 extra minutes.
4. Keep the top three at least 900 m apart so they're different neighborhoods.

So two friends in LIC and Forest Hills get Jackson Heights, not a quiet
stop that happens to be a minute fairer, and not Midtown. Without
`data/venues.json` the app falls back to time-only ranking. Times are
schedule-based estimates, not live service.

## Refresh the restaurant counts

```bash
python3 nyc/scripts/build_venues.py nyc/data/subway.json nyc/data/venues.json
```

Needs network access to data.cityofnewyork.us.

## Data and credits

- Subway schedules: MTA GTFS (public).
- Restaurant counts: NYC DOHMH Restaurant Inspection Results (NYC Open Data).
- Map tiles: © OpenStreetMap contributors (tile.openstreetmap.org).
- Addresses and places: OpenStreetMap via Nominatim and Overpass. Both are
  free, rate-limited public services; switch to a paid provider (or your own
  instance) before heavy traffic.

## Place photos

`scripts/build_extras.py` finds a photo for each place, first found wins: the
OpenStreetMap place's `image` / `wikimedia_commons` tag, its Wikidata image,
then its own website (share image, JSON-LD images, large `<img>`s). It keeps a
picture only if it is a real, wide photo our site may load: logos, menus,
"coming soon" graphics and flat PNGs are dropped. Cards without one show a
drawing for their cuisine (`js/art.js`).

Google Maps photos for the rest are switched off (`GOOGLE_PHOTOS: false`). To
turn them on: restore `api/photo.js` (removed in 94c02c8 because it broke the
Vercel build: check that build's log first), set `GOOGLE_PLACES_KEY` in Vercel,
then set `GOOGLE_PHOTOS: true`. Google bills each photo shown.
