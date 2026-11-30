#!/usr/bin/env python3
"""One-off cleanup of place names in the already built data/places files.

Applies build_places.clean_names (which the monthly rebuild now applies) so
the data is right without waiting for it:
- "Seahorse / Living Room / Devocion / Guardian Rooftop" -> "Seahorse"
  (first venue of a slash- or pipe-joined DOHMH name; generic pieces such as
  "Bar" or "Rooftop" are skipped; if the row's website / booking link names a
  later venue and not the first, that venue, so the name matches the website
  and photo the row already has: "Amor Y Amargo / Avant Garden" with
  avantgardennyc.com -> "Avant Garden");
- trailing "LLC" / "Inc" / "Corp" dropped;
- "Panera Bread #6283" -> "Panera Bread" when a plain "Panera Bread" exists.
Rows keep their address, cuisine, website and photo.

Idempotent; rewrites a file only when something changed, in the same compact
one-line format the builder writes. Standard library only.

Usage:
    python3 -I scripts/clean_names.py [data_dir]     (default: data next to scripts/)
"""
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from build_places import clean_name, drop_store_numbers  # noqa: E402


def main(argv):
    data = argv[1] if len(argv) > 1 else os.path.join(HERE, "..", "data")
    files = sorted(glob.glob(os.path.join(data, "places", "*.json")))
    docs = {}
    names = {}
    urls = {}
    for f in files:
        with open(f, encoding="utf-8") as fh:
            docs[f] = json.load(fh)
        for r in docs[f]["p"]:
            names[r[0]] = r[1]
            urls[r[0]] = " ".join(u for u in (r[9], r[11]) if u) if len(r) > 11 else ""
    # Store numbers are judged across every stop, like the builder does citywide.
    new = drop_store_numbers({c: clean_name(n, urls[c]) for c, n in names.items()})
    renamed = {c for c in names if new[c] != names[c]}
    changed_files = 0
    for f, d in docs.items():
        changed = False
        for r in d["p"]:
            if r[1] != new[r[0]]:
                r[1] = new[r[0]]
                changed = True
        if changed:
            with open(f, "w", encoding="utf-8") as out:
                json.dump(d, out, separators=(",", ":"), ensure_ascii=False)
            changed_files += 1
    for c in sorted(renamed, key=lambda c: names[c]):
        print(f"  {names[c]!r} -> {new[c]!r}", file=sys.stderr)
    print(json.dumps({"files": changed_files, "places_renamed": len(renamed)}))


if __name__ == "__main__":
    main(sys.argv)
