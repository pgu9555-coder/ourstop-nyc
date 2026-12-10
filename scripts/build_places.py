#!/usr/bin/env python3
"""Build data/places/<station id>.json: the places to eat near each stop.

The food swipe screen reads these files from our own domain, so it never
depends on a public OpenStreetMap Overpass server being up.

Source: NYC DOHMH Restaurant Inspection Results (NYC Open Data, dataset
43nn-pn8j). Only places inspected in the last ~2 years are kept, as a proxy
for "still open"; each keeps its most recent letter grade.

Usage:
    python3 scripts/build_places.py data/subway.json data/places
    python3 scripts/build_places.py --chains-only data/places

Also writes data/chains.json (next to the places folder): a sorted list of
chain_key() names found at CHAIN_MIN distinct addresses citywide. The app
moves those to the back of the deck (it keeps them: some people want Shake
Shack). --chains-only rebuilds just that file from existing places files,
which only hold places near a stop, so it undercounts a little.

Each file: {"s": "<station id>", "g": "YYYY-MM-DD",
            "p": [[camis, name, cuisine, address, grade, lat, lon, meters], ...]}
nearest first: up to PER_GROUP places of each food group within RADIUS_M.
Only the Python standard library is needed.
"""
import datetime
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_extras import previous_count, refuse_if_shrunk  # noqa: E402

DATASET = "https://data.cityofnewyork.us/resource/43nn-pn8j.json"
RADIUS_M = 600
PER_GROUP = 20          # nearest places kept per stop for each food group
SINCE_YEARS = 2
PAGE = 50000
SKIP_CUISINES = {"Bottled Beverages", "Not Listed/Not Applicable", "", "Fruits/Vegetables"}

# DOHMH cuisine -> food group shown as a filter in the app. Keep in sync with
# GROUP_OF in js/places.js (tests check both cover every cuisine in the data).
GROUPS = {
    "chinese": ["Chinese", "Chinese/Cuban"],
    "japanese": ["Japanese", "Chinese/Japanese"],
    "korean": ["Korean"],
    "sea": ["Thai", "Southeast Asian", "Filipino", "Indonesian"],
    "asianfusion": ["Asian/Asian Fusion"],
    "pizza": ["Pizza", "Italian"],
    "american": ["American", "New American", "Hamburgers", "Chicken", "Barbecue", "Steakhouse", "Soul Food",
                 "Hotdogs", "Hotdogs/Pretzels", "Californian", "Southwestern", "Cajun", "Creole", "Creole/Cajun",
                 "Sandwiches"],
    "latin": ["Mexican", "Tex-Mex", "Latin American", "Caribbean", "Peruvian", "Brazilian", "Spanish", "Chilean",
              "Chimichurri"],
    "mideast": ["Middle Eastern", "Mediterranean", "Greek", "Turkish", "Lebanese", "Moroccan", "Egyptian", "Iranian",
                "Afghan", "Armenian"],
    "indian": ["Indian", "Bangladeshi", "Pakistani"],
    "european": ["French", "New French", "Tapas", "Basque", "Irish", "German", "Eastern European", "Russian", "Polish",
                 "Czech", "Portuguese", "English", "Scandinavian", "Continental", "Haute Cuisine", "Australian"],
    "seafood": ["Seafood"],
    "healthy": ["Salads", "Vegan", "Vegetarian", "Hawaiian", "Polynesian", "Juice, Smoothies, Fruit Salads",
                "Soups/Salads/Sandwiches", "Sandwiches/Salads/Mixed Buffet", "Soups"],
    "cafe": ["Coffee/Tea", "Bagels/Pretzels", "Pancakes/Waffles"],
    "dessert": ["Bakery Products/Desserts", "Frozen Desserts", "Donuts", "Nuts/Confectionary"],
}
GROUP_OF = {c: g for g, cs in GROUPS.items() for c in cs}  # anything else -> "other"
# A few names say what a place is better than its DOHMH cuisine does
# ("Osteria Figa" filed as Seafood, a bagel shop filed as Bakery/Desserts).
# Checked first, in order. Keep in sync with NAME_RULES in js/places.js (tests compare them).
NAME_RULES = [
    (re.compile(r"\b(osteria|trattoria|ristorante|pizzeria|enoteca)\b", re.I), "pizza"),
    (re.compile(r"\bbagels?\b", re.I), "cafe"),
    (re.compile(r"\b(sushi|ramen|izakaya|omakase)\b", re.I), "japanese"),
    (re.compile(r"\btaqueria\b", re.I), "latin"),
    (re.compile(r"\bdim sum\b", re.I), "chinese"),
]


def group_of(cuisine, name=""):
    """Food group for a DOHMH row: name rules first, then the cuisine; else "other"."""
    for rx, g in NAME_RULES:
        if rx.search(name or ""):
            return g
    return GROUP_OF.get(cuisine, "other")

SKIP_NAME = re.compile(r"\b(starbucks|dunkin|mcdonald|subway|burger king|wendy'?s|popeyes|kfc|kentucky fried|"
                       r"domino'?s|papa john|pizza hut|taco bell|white castle|7-eleven|duane reade|cvs|"
                       r"theat(er|re)|cinema|stadium|regal|amc|hospital|school|university|college|"
                       r"hotel|airport|church|catering|cafeteria|employee|gym|club house)\b", re.I)
# Kitchens that are not open to the public: college dining halls and dorms,
# office / hotel banquet kitchens, commissaries. ("The Commissary at
# Metrograph" is a real restaurant, hence the lookbehind.)
NON_PUBLIC = re.compile(r"\b(dining hall|residence hall|banquet kitchen|faculty (kitchen|club)|dorm|"
                        r"student center|s(enio)?r\.? living)\b|(?<!the )\bcommissary\b", re.I)
CHAIN_MIN = 8           # distinct addresses citywide that make a name a chain
# Generic names many unrelated places share; never treated as chains.
CHAIN_EXCLUDE = {"cafe", "happy garden", "deli", "pizza", "restaurant", "diner", "bakery", "coffee shop", "grill", "kitchen", "cafeteria", "bar"}
SMALL = {"and", "of", "the", "de", "la", "del", "a", "on", "at", "in"}


def query(params):
    rows, offset = [], 0
    while True:
        p = dict(params, **{"$limit": str(PAGE), "$offset": str(offset), "$order": "camis"})
        url = DATASET + "?" + urllib.parse.urlencode(p)
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "pintu-nyc-build"})
        for attempt in range(4):  # the open data API sometimes answers 503
            try:
                with urllib.request.urlopen(req, timeout=180) as resp:
                    page = json.load(resp)
                break
            except urllib.error.HTTPError as e:
                if e.code < 500 or attempt == 3:
                    raise
                time.sleep(5 * (attempt + 1))
        rows.extend(page)
        print(f"  fetched {len(rows)} rows", file=sys.stderr)
        if len(page) < PAGE:
            return rows
        offset += PAGE


def title(s):
    """DOHMH names and streets are ALL CAPS; make them readable."""
    s = re.sub(r"\s+", " ", (s or "").strip())
    if not s:
        return s
    if s != s.upper():
        return s
    words = []
    for i, w in enumerate(s.lower().split(" ")):
        if i and w in SMALL:
            words.append(w)
        elif re.fullmatch(r"\d+(st|nd|rd|th)", w):
            words.append(w)
        else:
            words.append(w.upper() if re.fullmatch(r"(ii|iii|iv|vi|vii|nyc|bbq|usa|ktv|bk|ny)", w) else "-".join(x[:1].upper() + x[1:] for x in w.split("-")))
    out = " ".join(words)
    out = re.sub(r"'S\b", "'s", out)
    return re.sub(r"\bMc([a-z])", lambda m: "Mc" + m.group(1).upper(), out)


# DOHMH files several venues in one building as one record with a joined
# name ("Seahorse / Living Room / Devocion / Guardian Rooftop"). We show one
# venue (normally the first); the address and cuisine are the building's, so
# the row is not split. A "/" between digits ("83 1/2", "Sunswick 35/35"),
# "w/" and slashes inside (parentheses) are not joiners. build_extras.py then
# matches OpenStreetMap by the shown name, so website and photo follow it.
GENERIC_SEGMENT = {"bar", "cafe", "restaurant", "rooftop", "kitchen", "coffee bar", "lobby", "lounge", "market", "hall"}
LEGAL_SUFFIX = re.compile(r",?\s+(llc|inc|corp)\.?$", re.I)
STORE_NO = re.compile(r"\s*#\s*\d+$")
URL_NOISE = {"the", "and", "los", "las", "bar", "cafe", "restaurant", "kitchen", "brooklyn", "nyc", "new", "york"}


def _in_url(seg, url):
    """True if a venue name shows up in a URL: "Avant Garden" in
    avantgardennyc.com, "la Esquina Cantina" in esquinanyc.com/.../soho-cantina."""
    s = re.sub(r"[^a-z0-9]", "", seg.lower())
    if len(s) >= 4 and s in url:
        return True
    words = [w for w in re.findall(r"[a-z0-9]+", seg.lower()) if len(w) >= 4 and w not in URL_NOISE]
    return bool(words) and all(w in url for w in words)


def clean_name(name, url=""):
    """Display name for a DOHMH dba (already title()d): one venue of a slash-
    or pipe-joined name, minus a trailing LLC / Inc / Corp. Idempotent.
    The venue is the first one, skipping generic pieces ("Bar", "Rooftop") and
    pieces of two letters or less; but when `url` (the row's website / booking
    link, if it has one) names a later venue and not the first, that one, so the
    name agrees with the website and photo already on the row."""
    s = (name or "").strip()
    keep = "\x00"  # stands in for a "/" that is not a joiner
    masked = re.sub(r"\([^)]*\)", lambda m: m.group(0).replace("/", keep), s)
    masked = re.sub(r"(?<=\d)/(?=\d)|(?<=\bw)/|(?<=\bW)/", keep, masked)
    if "/" in masked or "|" in masked:
        segs = [x.strip() for x in re.split(r"[/|]", masked)]
        segs = [x for x in segs if len(x) > 2]
        if segs:
            pick = next((x for x in segs if x.lower() not in GENERIC_SEGMENT), segs[0])
            u = re.sub(r"[^a-z0-9/]", "", re.sub(r"^https?://(www\.)?|\?.*$", "", (url or "").lower()))
            if u and not _in_url(pick, u):
                pick = next((x for x in segs if _in_url(x, u)), pick)
            # title() lowercases a word glued to a slash ("Pokeme/gong Cha").
            masked = pick if pick is segs[0] else pick[:1].upper() + pick[1:]
    s = masked.replace(keep, "/")
    while LEGAL_SUFFIX.search(s):
        s = LEGAL_SUFFIX.sub("", s).rstrip(" ,")
    return s or (name or "").strip()


def drop_store_numbers(names):
    """{camis: name} -> the same, with a trailing store number ("#2") removed
    only when the bare name also occurs (a branch filed without a number).
    "Ankara #3" keeps its number when there is no plain "Ankara"."""
    bare = {n for n in names.values() if not STORE_NO.search(n)}
    out = {}
    for c, n in names.items():
        b = STORE_NO.sub("", n)
        out[c] = b if b != n and b in bare else n
    return out


def clean_names(rows):
    """Apply clean_name and drop_store_numbers to [camis, name, ...] rows in place."""
    names = drop_store_numbers({r[0]: clean_name(r[1]) for r in rows})
    for r in rows:
        r[1] = names[r[0]]
    return rows


def chain_key(name):
    """Name with store numbers and punctuation removed: "CHIPOTLE MEXICAN GRILL #2134"
    -> "chipotle mexican grill". Keep in sync with chainKey in js/places.js."""
    s = (name or "").lower().replace("'", "").replace("\u2019", "")
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return re.sub(r"(\s+\d+)+$", "", s)


def write_chains(rows, path):
    """rows: [camis, name, cuisine, address, ...]. Writes the sorted chain names."""
    addrs = defaultdict(set)
    for r in rows:
        k = chain_key(r[1])
        if k:
            addrs[k].add((r[3] or "").lower())
    chains = sorted(k for k, a in addrs.items() if len(a) >= CHAIN_MIN and k not in CHAIN_EXCLUDE)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(chains, f, indent=0, ensure_ascii=False)
        f.write("\n")
    print(f"chains={len(chains)} -> {path}", file=sys.stderr)
    return chains


def chains_path(out_dir):
    return os.path.join(os.path.dirname(os.path.normpath(out_dir)) or ".", "chains.json")


def chains_only(places_dir):
    by_camis = {}
    for fn in sorted(os.listdir(places_dir)):
        if fn.endswith(".json"):
            with open(os.path.join(places_dir, fn), encoding="utf-8") as f:
                for r in json.load(f)["p"]:
                    by_camis[r[0]] = r
    write_chains(by_camis.values(), chains_path(places_dir))


def haversine_m(lat1, lon1, lat2, lon2):
    r = math.pi / 180
    a = (math.sin((lat2 - lat1) * r / 2) ** 2 +
         math.cos(lat1 * r) * math.cos(lat2 * r) * math.sin((lon2 - lon1) * r / 2) ** 2)
    return 2 * 6371000 * math.asin(math.sqrt(a))


def main(argv):
    if len(argv) == 3 and argv[1] == "--chains-only":
        return chains_only(argv[2])
    if len(argv) != 3:
        sys.exit(__doc__)
    with open(argv[1], encoding="utf-8") as f:
        stations = json.load(f)["stations"]
    out_dir = argv[2]
    since = (datetime.date.today() - datetime.timedelta(days=365 * SINCE_YEARS)).isoformat()
    where = f"latitude > 40 AND longitude < -73 AND inspection_date > '{since}'"
    rows = query({
        "$select": "camis,dba,cuisine_description,building,street,latitude,longitude,max(inspection_date) as last",
        "$where": where,
        "$group": "camis,dba,cuisine_description,building,street,latitude,longitude",
    })
    grades = query({
        "$select": "camis,grade,max(grade_date) as gd",
        "$where": where + " AND grade IN ('A','B','C')",
        "$group": "camis,grade",
    })
    latest = {}
    for g in grades:
        if g["camis"] not in latest or g["gd"] > latest[g["camis"]][1]:
            latest[g["camis"]] = (g["grade"], g["gd"])

    places = {}
    for r in rows:
        try:
            lat, lon = float(r["latitude"]), float(r["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        cuisine = (r.get("cuisine_description") or "").strip()
        if not (40.4 < lat < 41.0 and -74.3 < lon < -73.6) or cuisine in SKIP_CUISINES or not r.get("dba") \
                or SKIP_NAME.search(r["dba"]) or NON_PUBLIC.search(r["dba"]):
            continue
        prev = places.get(r["camis"])
        if prev and prev["last"] >= r["last"]:
            continue
        addr = " ".join(x for x in (r.get("building", "").strip(), title(r.get("street"))) if x)
        places[r["camis"]] = {"last": r["last"], "row": [int(r["camis"]), title(r["dba"]), cuisine, addr,
                                                         latest.get(r["camis"], ("",))[0], round(lat, 5), round(lon, 5)]}
    places = [p["row"] for p in places.values()]
    if len(places) < 4000:
        sys.exit(f"Only {len(places)} places came back; the dataset or query probably changed. Not writing output.")
    clean_names(places)

    grid = defaultdict(list)
    for p in places:
        grid[(int(p[5] * 100), int(p[6] * 100))].append(p)
    today = datetime.date.today().isoformat()
    outputs = {}
    for sid, _name, lat, lon in stations:
        gi, gj = int(lat * 100), int(lon * 100)
        near = []
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for p in grid[(gi + di, gj + dj)]:
                    m = haversine_m(lat, lon, p[5], p[6])
                    if m <= RADIUS_M:
                        near.append(p + [round(m)])
        near.sort(key=lambda p: p[7])
        # Keep the nearest few of every food group, so picking a filter like
        # Korean or Dessert still gives a full deck at a busy stop.
        kept, per = [], {}
        for p in near:
            g = group_of(p[2], p[1])
            if per.get(g, 0) < (PER_GROUP if g != "other" else PER_GROUP // 2):
                per[g] = per.get(g, 0) + 1
                kept.append(p)
        outputs[sid] = kept

    # Shrink guard: compare like with like (unique places that end up in the
    # station files) with the previous run, before anything is written.
    new_unique = len({p[0] for near in outputs.values() for p in near})
    refuse_if_shrunk("places", new_unique, previous_count(out_dir, "places"))

    write_chains(places, chains_path(out_dir))
    os.makedirs(out_dir, exist_ok=True)
    sizes = []
    for sid, near in outputs.items():
        path = os.path.join(out_dir, f"{sid}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"s": sid, "g": today, "p": near}, f, separators=(",", ":"), ensure_ascii=False)
        sizes.append(len(near))
    sizes.sort()
    print(f"places={len(places)} stops={len(sizes)} median_nearby={sizes[len(sizes)//2]} -> {out_dir}")


if __name__ == "__main__":
    main(sys.argv)
