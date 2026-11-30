#!/usr/bin/env python3
"""One-off cleanup of the already built data/places and data/fun files.

Applies the same checks the builders now apply, so the data is right
without waiting for the next monthly rebuild:
- gambling spam photos (build_extras.clean_row): a spam photo or website
  drops the row's photo, website and booking link; a photo from a host
  that is neither the website's own nor a known image CDN drops the photo;
- kitchens that are not open to the public (build_places.NON_PUBLIC):
  the row is removed.

Idempotent; rewrites a file only when something changed, in the same
compact one-line format the builders write. Standard library only.

Usage:
    python3 -I scripts/clean_spam_photos.py [data_dir]     (default: data next to scripts/)
"""
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from build_extras import clean_row  # noqa: E402
from build_places import NON_PUBLIC  # noqa: E402


def main(argv):
    data = argv[1] if len(argv) > 1 else os.path.join(HERE, "..", "data")
    counts = {"files": 0, "rows_removed": 0, "sites_removed": 0, "photos_removed": 0}
    for f in sorted(glob.glob(os.path.join(data, "places", "*.json")) + glob.glob(os.path.join(data, "fun", "*.json"))):
        with open(f, encoding="utf-8") as fh:
            d = json.load(fh)
        kept, changed = [], False
        for r in d["p"]:
            if NON_PUBLIC.search(r[1] or ""):
                counts["rows_removed"] += 1
                changed = True
                continue
            what = clean_row(r)
            if what:
                counts["sites_removed" if what == "site" else "photos_removed"] += 1
                changed = True
            kept.append(r)
        if changed:
            d["p"] = kept
            with open(f, "w", encoding="utf-8") as out:
                json.dump(d, out, separators=(",", ":"), ensure_ascii=False)
            counts["files"] += 1
    print(json.dumps(counts))


if __name__ == "__main__":
    main(sys.argv)
