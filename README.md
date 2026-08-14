# Midlane NYC

**Find the middle. Split the rest.**

Midlane NYC is a small, English-language planning preview for New York City. It includes a midpoint finder, a decision spinner, and a USD group ledger. It is intentionally a browser-local prototype: it does not create rooms, identify users, or synchronize data between devices.

## Run locally

Serve this directory over HTTP. Browser location requires either a secure context or `localhost`.

```powershell
cd C:\Users\BitAltas\Documents\Codex\2026-07-15\si-ka\pintu-nyc
node scripts/serve.cjs
```

Open `http://localhost:8080`.

## What works in this preview

- Midpoint search for NYC addresses, using NYC Planning Labs GeoSearch.
- Optional browser location only after the user presses the location button.
- A local decision spinner with no prefilled names.
- A local USD ledger with exact-cent settlement, expense editing, and clearing.
- Browser persistence under `midlane_nyc_*` keys. Existing `pintu_nyc_*` data is read once for a gentle local migration; every new save uses the Midlane keys.

## Data and third-party services

Midlane stores the spinner and ledger only in the current browser's local storage. Typed starting points are sent to NYC Planning Labs GeoSearch for address lookup. Map tiles are provided by OpenStreetMap, and nearby-place queries are sent to the public Overpass API. Location is requested only after the location control is pressed. Do not enter sensitive information in this preview.

## Not included

- Shared rooms, invitations, accounts, authentication, or cross-device synchronization.
- Production map-provider guarantees, quotas, monitoring, terms, or a privacy-policy workflow.

## Before a production launch

Use a production backend and authenticated sharing; contract production-grade mapping/search providers; complete privacy, retention/deletion, accessibility, security, and monitoring reviews; and verify all third-party attribution and terms.

## Checks

Run `node scripts/test-nyc.cjs`. The check covers branding, storage namespacing/migration, core settlement math, adapter behavior, required UI markers, and JavaScript syntax.

## Hosted preview build

Run `node scripts/package-site.cjs` from a clean commit to build the self-contained Cloudflare Worker, add its source commit to the archive, invoke the official Sites packaging helper, and verify the resulting `site.tar.gz`. The generated directory and archive are intentionally excluded from Git.
