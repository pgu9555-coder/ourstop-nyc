#!/usr/bin/env python3
"""Write data/meta.json: when the places data was built and how big it is.

The app footer shows "Places data updated <date>" from it. The date is the
newest "g" (build date) in data/places/*.json, so rerunning this without a
fresh build_places.py does not move it. Run last in the monthly workflow.

  {"updated": "YYYY-MM-DD", "places": N, "fun": N, "photos": N}

Usage:
    python3 scripts/build_meta.py data
"""
import datetime
import glob
import json
import os
import sys


def main(argv):
    if len(argv) != 2:
        sys.exit(__doc__)
    data = argv[1].rstrip("/")
    places, fun, photos, dates = set(), set(), set(), []
    for kind, ids in (("places", places), ("fun", fun)):
        for f in glob.glob(os.path.join(data, kind, "*.json")):
            with open(f, encoding="utf-8") as fh:
                d = json.load(fh)
            if d.get("g"):
                dates.append(d["g"])
            for r in d.get("p", []):
                ids.add((kind, r[0]))
                if len(r) >= 12 and r[10]:
                    photos.add((kind, r[0]))
    if not places:
        sys.exit("No places data found; not writing meta.json.")
    meta = {"updated": max(dates) if dates else datetime.date.today().isoformat(),
            "places": len(places), "fun": len(fun), "photos": len(photos)}
    with open(os.path.join(data, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, separators=(",", ":"))
        fh.write("\n")
    print(json.dumps(meta))


if __name__ == "__main__":
    main(sys.argv)
