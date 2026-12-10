#!/usr/bin/env python3
"""Add opening hours, websites, booking links and photos to data/places.

Run after build_places.py. Needs open internet access (it reads
OpenStreetMap and restaurant websites), so it normally runs in GitHub
Actions (.github/workflows/places-data.yml), not on a laptop.

1. Download every named restaurant / bar / cafe in NYC from OpenStreetMap
   (Overpass) with its opening_hours, website and reservation tags.
2. Match each DOHMH place to an OSM place: within 80 m and a similar name.
3. Photo, first found wins: the OSM place's own image / wikimedia_commons
   tag, its Wikidata item's image (P18), then its website: the share image
   (og:image / twitter:image), JSON-LD images and the page's large <img>s,
   trying up to PHOTO_TRIES of them. A photo is kept only if it is real:
   https, at least 500x300, not a logo or icon, loadable from our site.

Rows in data/places/<stop>.json grow from 8 to 12 fields:
  [camis, name, cuisine, address, grade, lat, lon, meters,
   hours, website, image, bookUrl]
Empty string = unknown. Only the Python standard library is needed.

If OpenStreetMap (Overpass) is down, the extras of the last committed data
are reused (from --previous DIR, else the rows already in the files, else
git HEAD), a WARNING is logged and the script still exits 0, with
"stale": true in its stats. It exits 1 if there are no places files or the
output would carry no extras at all. --offline (or PINTU_OFFLINE=1) skips
every network call, to test that fallback.

Usage:
    python3 scripts/build_extras.py [--offline] [--previous DIR] data/places
"""
import concurrent.futures as cf
import difflib
import glob
import html
import json
import math
import os
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

OVERPASS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
NYC_BBOX = "40.477,-74.259,40.917,-73.700"
MATCH_M = 80
PHOTO_TRIES = 5          # candidate images checked per website
PNG_MIN_BPP = 0.7        # bytes per pixel below which a PNG is a flat graphic, not a photo
UA = "Mozilla/5.0 (compatible; PintuNYC/1.0; +https://pintu-nyc.vercel.app)"
BOOKING = re.compile(r"(resy\.com|opentable\.com|exploretock\.com|tock\.com|sevenrooms\.com|yelp\.com/reservations)", re.I)
BAD_IMAGE = re.compile(r"(logos?|favicon|icon|placeholder|default|blank|spacer|sprite|preview-background|\.svg|\.gif|\.ico)(\b|_|-|\.)", re.I)
# Platform graphics that sit on many restaurant sites but show no restaurant.
BAD_IMAGE_ANY = re.compile(r"(logo|coming-?soon|gift|certificate|doordash|grubhub|ubereats|seamless|bento_frontend|/badges?/|app-?store|google-?play|qr-?code)", re.I)
# ---------------------------------------------------------------- spam guard
# Hijacked restaurant websites serve gambling ads ("slot gacor", "togel")
# as their share image. Bare "casino" and "toto" are not on the list: real
# places are named Casino, Bar Toto, Zio Toto and Totonno's.
SPAM_URL = re.compile(r"(gacor|togel|kratonbet|maxwin|sbobet|situs|judi(?:online|bola|slot)?(?![a-z])|"
                      r"(?<![a-z])slot|slot\d|online-?casinos?|casino-?online|toto(?:macau|4d|bet|slot|gelap|\d)|"
                      r"bet365|bet(?:88|77|99|303)|(?:1x|kraton|mami|bola|hoki|sultan|gacor|qq)bet|"
                      r"(?<![a-z0-9])[a-z]{0,12}qq[a-z]{0,12}(?![a-z0-9])|mahjong-?ways|rtp-?(?:live|slot))", re.I)
SPAM_HTML = re.compile(r"\b(gacor|togel|maxwin|sbobet|kratonbet|judi\s*(?:online|bola|slot)|situs\s+(?:slot|toto|judi|togel)|"
                       r"slot\s*(?:gacor|online|88|777|demo|thailand)|online\s+casinos?|casino\s+online|toto\s*macau|"
                       r"rtp\s+(?:live|slot))\b", re.I)
# Image hosts that real restaurant sites (and our OSM / Wikidata sources)
# use. A photo on any other host than the website's own is dropped.
PHOTO_CDNS = (
    "squarespace.com", "squarespace-cdn.com", "wixstatic.com", "shopify.com", "myshopify.com", "cloudinary.com",
    "imgix.net", "wp.com", "googleusercontent.com",
    "toasttab.com", "popmenu.com", "popmenucloud.com", "getbento.com",
    "bentobox.com", "spotapps.co", "wsimg.com", "website-files.com", "webflow.com", "menusifu.com", "wikimedia.org",
    "wikipedia.org", "ctfassets.net", "sanity.io", "mktgcdn.com", "framerusercontent.com", "chowlyinc.com",
    "cdn-website.com", "website-editor.net", "hibuwebsites.com", "cargo.site", "nitrocdn.com", "vimeocdn.com",
    "bigcommerce.com", "imagedelivery.net", "arryved.com", "fbgcdn.com", "ezordernow.com", "datocms-assets.com",
    "prismic.io", "pleinaircdn.com", "storyblok.com", "filesafe.space",
    "leadconnectorhq.com", "clvaw-cdnwnd.com", "rmcdn.net", "nicepagecdn.com", "secure.website",
    "s4shops.com", "slicelife.com", "hungerrush.com", "clover.com", "yzcdn.cn", "capacms.com",
    "applova.io", "eatermenu.com", "evbuc.com", "cfacdn.com", "barcadeapp.com", "getsauce.cloud",
    "menubero.com", "foodhub.com", "tambourine.com", "zoyaf.com", "cntrl.site", "readdy.ai", "base44.com",
    "derbyflow.us", "ww-api.com",
)

# Multi-tenant storage / CDN hosts: anyone can put a file on them, so a photo
# there is kept only when the bucket or host name (or, for S3 path-style
# URLs, the first path segment) matches the restaurant's own website name,
# e.g. https://foo-nyc.s3.amazonaws.com/x.jpg for foo-nyc.com.
# Together with PHOTO_CDNS above this is the whole photo allowlist
# (photo_host_ok); the website's own registrable domain is always allowed.
PHOTO_SHARED_HOSTS = (
    "amazonaws.com",
    "cloudfront.net",
    "windows.net",
    "googleapis.com",
    "b-cdn.net",
    "fbcdn.net",
    "cdninstagram.com",
    "instagram.com",
    "wpengine.com",
    "wpenginepowered.com",
    "nccdn.net",
    "jimcdn.com",
)


SPAM_SITES = set()    # websites whose HTML turned out to be gambling spam (filled by site_info)


def is_spam_url(url):
    """True if a URL names gambling spam (slot, gacor, togel, ...)."""
    return bool(url) and bool(SPAM_URL.search(urllib.parse.unquote(url).replace("_", "-")))


def is_spam_html(text):
    """True if a web page carries gambling spam: a hijacked restaurant site."""
    return len(SPAM_HTML.findall(text or "")) >= 2


def site_domain(url):
    """'https://img.foo.co.uk/x' -> 'foo.co.uk'; '' when there is no host."""
    host = (urllib.parse.urlparse(url or "").hostname or "").lower()
    parts = host.split(".")
    n = 3 if len(parts) >= 3 and len(parts[-1]) == 2 and parts[-2] in ("co", "com", "net", "org") else 2
    return ".".join(parts[-n:])


def host_name(url):
    """'https://lp-halalguys.pages.dev/x' -> 'lphalalguyspages': the host's
    letters without www and the top-level domain, for comparing names."""
    host = (urllib.parse.urlparse(url or "").hostname or "").lower()
    return re.sub(r"[^a-z0-9]", "", re.sub(r"^www\.", "", host).rpartition(".")[0])


def shared_host_matches(photo, website):
    """Does a photo on a multi-tenant host (S3, CloudFront, ...) carry the
    restaurant's name in its host or first path segment?"""
    u = urllib.parse.urlparse(photo or "")
    first = (u.path.strip("/").split("/") or [""])[0]
    w = host_name(website)
    for cand in ((u.hostname or "").lower(), first.lower()):
        a = re.sub(r"[^a-z0-9]", "", cand)
        if a and w:
            m = difflib.SequenceMatcher(None, a, w).find_longest_match(0, len(a), 0, len(w))
            if m.size >= max(6, min(len(w), 8)) or (w in a and len(w) >= 4):
                return True
    return False


def photo_host_ok(photo, website):
    """A photo may come from the website's own domain (or a sister domain of
    the same name, e.g. lasirenenyc.com / lasirene.nyc) or a known image CDN."""
    pd = site_domain(photo)
    if not pd:
        return False
    if any(pd == c or pd.endswith("." + c) for c in PHOTO_CDNS):
        return True
    wd = site_domain(website)
    if any(pd == c or pd.endswith("." + c) for c in PHOTO_SHARED_HOSTS):
        return bool(wd) and shared_host_matches(photo, website)
    if not wd:
        return False
    if pd == wd:
        return True
    a, b = host_name(photo), host_name(website)
    m = difflib.SequenceMatcher(None, a, b).find_longest_match(0, len(a), 0, len(b))
    return m.size >= 6


def clean_row(r, spam_sites=()):
    """Scrub one 12-field row in place: [.., website(9), photo(10), book(11)].

    A gambling photo or a spam website means the site is hijacked: drop its
    photo, website and booking link. A photo from a stranger's host is
    dropped alone. Returns 'site', 'photo' or '' for what was removed."""
    if len(r) < 12:
        return ""
    site, img = r[9], r[10]
    if (site and (site in spam_sites or is_spam_url(site))) or is_spam_url(img):
        r[9] = r[10] = r[11] = ""
        return "site"
    if img and not img.startswith("img/p/") and not photo_host_ok(img, site):   # img/p/: our own mirrored copy
        r[10] = ""
        return "photo"
    return ""


SHRINK_MIN_RATIO = 0.7   # refuse to write when the new run has < 70% of the previous run's places


def previous_count(out_dir, meta_key):
    """Unique place ids in the existing station files of out_dir (the previous run);
    falls back to data/meta.json[meta_key]; 0 when there is nothing to compare with."""
    ids = set()
    for f in glob.glob(os.path.join(out_dir, "*.json")):
        try:
            with open(f, encoding="utf-8") as fh:
                ids.update(r[0] for r in json.load(fh).get("p", []))
        except (OSError, ValueError, AttributeError, IndexError):
            pass
    if ids:
        return len(ids)
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(out_dir)), "meta.json"), encoding="utf-8") as fh:
            return int(json.load(fh).get(meta_key) or 0)
    except (OSError, ValueError, TypeError):
        return 0


def refuse_if_shrunk(label, new_count, prev_count, ratio=SHRINK_MIN_RATIO):
    """Exit (without writing anything) when the new data is far smaller than the last run's."""
    if prev_count and new_count < ratio * prev_count:
        sys.exit(f"Refusing to write: only {new_count} {label} this run vs {prev_count} last time "
                 f"({new_count / prev_count:.0%}, minimum {ratio:.0%}). The source data or the query is probably "
                 f"broken. Previous files are untouched; if the drop is real, delete data/meta.json and the old "
                 f"files, or lower SHRINK_MIN_RATIO, and run again.")


STOP = {"the", "and", "restaurant", "restaurants", "nyc", "ny", "new", "york", "inc", "llc", "corp", "cafe", "bar",
        "grill", "kitchen", "of", "at", "co", "company", "house", "shop"}
# Words too common to identify a place on their own ("Pizza" vs "Joe's Pizza").
GENERIC = {"pizza", "pizzeria", "sushi", "deli", "thai", "chinese", "ramen", "taco", "tacos", "burger", "burgers",
           "bagel", "bagels", "diner", "coffee", "halal", "food", "foods", "express", "bakery", "noodle", "noodles",
           "chicken", "wine", "lounge", "garden", "palace", "golden", "great", "best", "famous", "original", "pho",
           "dumpling", "dumplings", "korean", "japanese", "italian", "mexican", "indian", "street", "avenue"}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def warn(msg):
    """A WARNING on stderr; also a GitHub Actions annotation when run there."""
    log(("::warning::" if os.environ.get("GITHUB_ACTIONS") else "WARNING: ") + msg)


class OverpassDown(Exception):
    """Every Overpass mirror failed (or --offline)."""


def offline():
    return os.environ.get("PINTU_OFFLINE", "") not in ("", "0")


def take_flags(argv):
    """Strip --offline / --previous DIR from argv; return (argv, previous dir or None)."""
    out, prev, i = [], None, 0
    while i < len(argv):
        if argv[i] == "--offline":
            os.environ["PINTU_OFFLINE"] = "1"
        elif argv[i] == "--previous" and i + 1 < len(argv):
            prev = argv[i + 1]
            i += 1
        else:
            out.append(argv[i])
        i += 1
    return out, prev


def git_head_docs(paths):
    """{path: parsed JSON} for files as committed at git HEAD (one git process)."""
    out = {}
    if not paths:
        return out
    d = os.path.dirname(os.path.abspath(paths[0]))
    try:
        top = subprocess.run(["git", "-C", d, "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                             check=True).stdout.strip()
        rels = [os.path.relpath(os.path.abspath(p), top).replace(os.sep, "/") for p in paths]
        req = "".join(f"HEAD:{r}\n" for r in rels).encode()
        res = subprocess.run(["git", "-C", top, "cat-file", "--batch"], input=req, capture_output=True,
                             check=True).stdout
        i = 0
        for p in paths:
            nl = res.index(b"\n", i)
            head = res[i:nl].split()
            i = nl + 1
            if len(head) == 3 and head[1] == b"blob":
                size = int(head[2])
                out[p] = json.loads(res[i:i + size].decode("utf-8"))
                i += size + 1
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        warn(f"could not read previous data from git: {e}")
    return out


def previous_rows(files, prev_dir=None):
    """{row id: 12-field row} from the last committed data.

    build_places.py rewrites the files with 8-field rows before this runs, so
    the extras come from prev_dir if given, else the files themselves if they
    still have them, else git HEAD."""
    out = {}

    def add(doc):
        for r in (doc or {}).get("p", []):
            if len(r) >= 12:
                out.setdefault(r[0], r)

    if prev_dir:
        for f in files:
            try:
                add(json.load(open(os.path.join(prev_dir, os.path.basename(f)), encoding="utf-8")))
            except (OSError, ValueError):
                pass
        return out
    for f in files:
        try:
            add(json.load(open(f, encoding="utf-8")))
        except (OSError, ValueError):
            pass
    if not out:
        for doc in git_head_docs(files).values():
            add(doc)
    return out


def overpass_places():
    q = (f'[out:json][timeout:300];nwr["amenity"~"^(restaurant|fast_food|cafe|bar|pub|food_court)$"]["name"]'
         f'({NYC_BBOX});out center tags;')
    return overpass_query(q, 5000)


def overpass_query(q, min_elements):
    """Elements from the first Overpass mirror that answers with enough of
    them; raises OverpassDown when none does (or in --offline mode)."""
    if offline():
        raise OverpassDown("offline mode: Overpass not queried")
    body = urllib.parse.urlencode({"data": q}).encode()
    last = None
    for attempt in range(3):
        for url in OVERPASS:
            try:
                req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=360) as r:
                    els = json.load(r)["elements"]
                if len(els) > min_elements:
                    log(f"overpass: {len(els)} elements from {url}")
                    return els
                last = f"only {len(els)} elements"
            except Exception as e:  # noqa: BLE001 - try the next mirror
                last = e
                log(f"overpass {url} failed: {e}")
        if attempt < 2:
            time.sleep(30)
    raise OverpassDown(f"Overpass unavailable: {last}")


def norm(name):
    s = html.unescape(name or "").lower().replace("&", " and ")
    s = re.sub(r"['’]s\b", "", s)
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return [w for w in s.split() if w not in STOP]


def similar(a, b):
    ta, tb = norm(a), norm(b)
    if not ta or not tb:
        return False
    ja, jb = " ".join(ta), " ".join(tb)
    if ja == jb or difflib.SequenceMatcher(None, ja, jb).ratio() >= 0.8:
        return True
    sa, sb = set(ta), set(tb)
    small, big = (sa, sb) if len(sa) <= len(sb) else (sb, sa)
    return small <= big and any(len(w) >= 3 and w not in GENERIC for w in small)


def norm_key(name):
    return " ".join(norm(name))


def haversine_m(lat1, lon1, lat2, lon2):
    r = math.pi / 180
    a = (math.sin((lat2 - lat1) * r / 2) ** 2 +
         math.cos(lat1 * r) * math.cos(lat2 * r) * math.sin((lon2 - lon1) * r / 2) ** 2)
    return 2 * 6371000 * math.asin(math.sqrt(a))


def clean_url(u):
    u = (u or "").strip().split(";")[0].strip()
    if not u:
        return ""
    if not re.match(r"^https?://", u, re.I):
        u = "https://" + u.lstrip("/")
    p = urllib.parse.urlparse(u)
    return u if p.netloc and "." in p.netloc else ""


def osm_index(els):
    grid = {}
    for e in els:
        t = e.get("tags", {})
        lat = e.get("lat") or (e.get("center") or {}).get("lat")
        lon = e.get("lon") or (e.get("center") or {}).get("lon")
        if lat is None or not t.get("name"):
            continue
        site = clean_url(t.get("website") or t.get("contact:website") or t.get("url"))
        book = clean_url(t.get("reservation:url") or t.get("contact:reservation") or "")
        if not book and BOOKING.search(site):
            book = site
        rec = (lat, lon, t["name"], (t.get("opening_hours") or "").strip()[:200], site, book, tag_photo(t))
        grid.setdefault((int(lat * 200), int(lon * 200)), []).append(rec)
    return grid


def commons_url(name):
    """A Wikimedia Commons file name -> an 800 px wide image URL ('' if not a file)."""
    name = re.sub(r"^(File|Image):", "", (name or "").strip(), flags=re.I).replace(" ", "_")
    if not name or "/" in name or not re.search(r"\.(jpe?g|png|webp)$", name, re.I):
        return ""
    return "https://commons.wikimedia.org/wiki/Special:FilePath/" + urllib.parse.quote(name) + "?width=800"


def tag_photo(t):
    """A photo named in the OSM tags: 'https://…', or 'wd:Q123' to look up on Wikidata."""
    img = (t.get("image") or "").split(";")[0].strip()
    if img.startswith("File:"):
        return commons_url(img)
    if img.startswith("https://"):
        return img
    if t.get("wikimedia_commons", "").startswith("File:"):
        return commons_url(t["wikimedia_commons"])
    wd = (t.get("wikidata") or "").strip()
    return "wd:" + wd if re.fullmatch(r"Q\d+", wd) else ""


def wikidata_images(qids):
    """{Qid: Commons image URL} for the items that have an image (P18)."""
    out, qids = {}, sorted(set(qids))
    for i in range(0, len(qids), 50):
        url = ("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids="
               + "|".join(qids[i:i + 50]))
        try:
            _, _, body = get(url, 5_000_000)
            for q, ent in json.loads(body).get("entities", {}).items():
                for c in ent.get("claims", {}).get("P18", [])[:1]:
                    u = commons_url((c.get("mainsnak", {}).get("datavalue") or {}).get("value", ""))
                    if u:
                        out[q] = u
        except Exception as e:  # noqa: BLE001 - Wikidata photos are a bonus
            log(f"wikidata batch failed: {e}")
    return out


def match(grid, name, lat, lon):
    gi, gj = int(lat * 200), int(lon * 200)
    best = None
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            for rec in grid.get((gi + di, gj + dj), []):
                d = haversine_m(lat, lon, rec[0], rec[1])
                if d <= MATCH_M and similar(name, rec[2]) and (best is None or d < best[0]):
                    best = (d, rec)
    return best and best[1]


# ---------------------------------------------------------------- share images
META = re.compile(r"<meta\b[^>]*>", re.I)


IMG_TAG = re.compile(r"<img\b[^>]*>", re.I)
IMG_ATTR = re.compile(r'\b(src|data-src|data-lazy-src|data-original|srcset|data-srcset)\s*=\s*["\']([^"\']+)["\']', re.I)


def find_share_image(page_url, text):
    found = {}
    for tag in META.findall(text):
        prop = re.search(r'(?:property|name)\s*=\s*["\']([^"\']+)["\']', tag, re.I)
        cont = re.search(r'content\s*=\s*["\']([^"\']+)["\']', tag, re.I)
        if prop and cont:
            found.setdefault(prop.group(1).lower(), html.unescape(cont.group(1)).strip())
    for key in ("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"):
        if found.get(key):
            return urllib.parse.urljoin(page_url, found[key])
    return ""


def largest_src(attrs):
    """The best URL in an <img>'s attributes: the widest srcset entry, else src."""
    best, best_w = "", -1
    for name, val in attrs:
        val = html.unescape(val).strip()
        if "srcset" in name.lower():
            for part in val.split(","):
                bits = part.strip().split()
                if not bits:
                    continue
                w = int(bits[1][:-1]) if len(bits) > 1 and bits[1].endswith("w") and bits[1][:-1].isdigit() else 0
                if w > best_w:
                    best, best_w = bits[0], w
        elif best_w < 0 and not val.startswith("data:"):
            best, best_w = val, 0
    return best


def photo_candidates(page_url, text):
    """Images worth checking on a homepage, best first, without duplicates."""
    out = []
    share = find_share_image(page_url, text)
    if share:
        out.append(share)
    out += [m.replace("\\/", "/") for m in LD_IMAGE.findall(text)[:3]]
    for tag in IMG_TAG.findall(text)[:40]:
        if re.search(r'(width|height)\s*=\s*["\']?\d{1,2}["\'\s>]', tag, re.I):
            continue            # explicitly tiny: icons, badges
        src = largest_src(IMG_ATTR.findall(tag))
        if src:
            out.append(urllib.parse.urljoin(page_url, src))
    seen, uniq = set(), []
    for u in out:
        u = u.replace("http://", "https://", 1) if u.startswith("http://") else u
        path = urllib.parse.urlparse(u).path
        if u not in seen and not BAD_IMAGE.search(path) and not BAD_IMAGE_ANY.search(u):
            seen.add(u)
            uniq.append(u)
    return uniq


def image_size(head):
    """(width, height) from the first bytes of a JPEG, PNG or WebP, else None."""
    if head[:8] == b"\x89PNG\r\n\x1a\n" and len(head) >= 24:
        return struct.unpack(">II", head[16:24])
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        if head[12:16] == b"VP8X" and len(head) >= 30:
            return (1 + int.from_bytes(head[24:27], "little"), 1 + int.from_bytes(head[27:30], "little"))
        if head[12:16] == b"VP8 " and len(head) >= 30:
            w, h = struct.unpack("<HH", head[26:30])
            return (w & 0x3FFF, h & 0x3FFF)
        if head[12:16] == b"VP8L" and len(head) >= 25:
            b = head[21:25]
            return (1 + (((b[1] & 0x3F) << 8) | b[0]), 1 + (((b[3] & 0xF) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6)))
    if head[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(head):
            if head[i] != 0xFF:
                i += 1
                continue
            marker = head[i + 1]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                h, w = struct.unpack(">HH", head[i + 5:i + 9])
                return (w, h)
            seg = struct.unpack(">H", head[i + 2:i + 4])[0]
            i += 2 + seg
    return None


def get(url, limit, extra=None, with_size=False):
    headers = {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.8"}
    headers.update(extra or {})
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=8) as r:
        out = (r.geturl(), r.headers.get("Content-Type", ""), r.read(limit))
        if not with_size:
            return out
        # Whole file size: from Content-Range ("bytes 0-99/12345") or Content-Length.
        total = (r.headers.get("Content-Range") or "").rpartition("/")[2]
        total = total if total.isdigit() else r.headers.get("Content-Length") or ""
        return out + (int(total) if str(total).isdigit() else 0,)


BOOK_LINK = re.compile(r'href\s*=\s*["\'](https://(?:www\.)?(?:resy\.com/cities/[^"\'\s]+|opentable\.com/(?:r/|restref/|restaurant/)[^"\'\s]+|'
                       r'exploretock\.com/[^"\'\s/]+[^"\'\s]*|tables\.sevenrooms\.com/[^"\'\s]+|sevenrooms\.com/reservations/[^"\'\s]+))', re.I)
LD_IMAGE = re.compile(r'"image"\s*:\s*(?:\[\s*)?(?:\{[^}]*?"url"\s*:\s*)?"(https://[^"]+\.(?:jpe?g|png|webp)[^"]*)"', re.I)


def site_info(site):
    """(photo, booking link) found on a restaurant's homepage; '' when none."""
    try:
        final, ctype, body = get(site, 600_000)
        if "html" not in ctype.lower():
            return "", ""
        text = body.decode("utf-8", "replace")
        if is_spam_html(text):
            SPAM_SITES.add(site)    # hijacked: clean_row drops its website and booking link too
            return "", ""
        m = BOOK_LINK.search(text)
        book = html.unescape(m.group(1)) if m else ""
        cands = [c for c in photo_candidates(final, text)
                 if photo_host_ok(c, final) or photo_host_ok(c, site)]
        for img in cands[:PHOTO_TRIES]:
            if check_photo(img):
                return img, book
        return "", book
    except Exception:  # noqa: BLE001 - any failure just means "nothing found"
        return "", ""


def check_photo(img):
    try:
        if (not img.startswith("https://") or BAD_IMAGE.search(urllib.parse.urlparse(img).path)
                or BAD_IMAGE_ANY.search(img) or is_spam_url(img)):
            return ""
        # Fetch the image the way a browser on our site would (Referer set), so
        # hotlink-protected images are rejected here rather than shown broken.
        _, itype, head, total = get(img, 262_144, {"Referer": "https://pintu-nyc.vercel.app/", "Range": "bytes=0-262143"},
                                    with_size=True)
        if not itype.lower().startswith("image/") or "svg" in itype.lower():
            return ""
        size = image_size(head)
        if not size:
            return ""
        w, h = size
        if w < 500 or h < 300 or not (0.8 <= w / h <= 2.6):   # cards are wide: no tall images
            return ""
        # Logos, menus and wordmarks saved as PNG are flat colour and compress
        # to a fraction of a byte per pixel; a photo saved as PNG does not.
        if head[:4] == b"\x89PNG" and (total or len(head)) / (w * h) < PNG_MIN_BPP:
            return ""
        return img
    except Exception:  # noqa: BLE001 - any failure just means "no photo"
        return ""


def stats_of(places, extra):
    return {"places": len(places), "hours": sum(1 for e in extra.values() if e[0]),
            "website": sum(1 for e in extra.values() if e[1]), "photo": sum(1 for e in extra.values() if e[2]),
            "book": sum(1 for e in extra.values() if e[3])}


def write_out(docs, extra, stats):
    if not any(stats[k] for k in ("hours", "website", "photo", "book")):
        sys.exit("No place has any hours, website, photo or booking link; not writing output.")
    for f, d in docs.items():
        d["p"] = [r[:8] + extra[r[0]] for r in d["p"]]
        with open(f, "w", encoding="utf-8") as out:
            json.dump(d, out, separators=(",", ":"), ensure_ascii=False)
    print(json.dumps(stats))


def reuse_previous(files, places, prev_dir, why):
    """Overpass is down: {camis: extras} kept from the last committed data."""
    prev = previous_rows(files, prev_dir)
    extra = {camis: list(prev[camis][8:12]) if camis in prev else ["", "", "", ""] for camis in places}
    kept = sum(1 for c in places if c in prev)
    s = stats_of(places, extra)
    warn(f"{why}. Reusing previous hours/website/photo/booking for {kept} of {len(places)} places "
         f"({len(places) - kept} new places get none): hours={s['hours']} website={s['website']} "
         f"photo={s['photo']} book={s['book']}")
    return extra


def main(argv):
    argv, prev_dir = take_flags(argv)
    if len(argv) != 2:
        sys.exit(__doc__)
    files = sorted(glob.glob(argv[1].rstrip("/") + "/*.json"))
    if not files:
        sys.exit("No places files found; run build_places.py first.")
    docs = {f: json.load(open(f, encoding="utf-8")) for f in files}
    places = {}
    for d in docs.values():
        for r in d["p"]:
            places.setdefault(r[0], r[:8])
    log(f"{len(places)} unique DOHMH places in {len(files)} stop files")
    if not places:
        sys.exit("Places files have no rows; build_places.py probably failed.")
    try:
        grid = osm_index(overpass_places())
    except OverpassDown as e:
        extra = reuse_previous(files, places, prev_dir, str(e))
        write_out(docs, extra, dict(stats_of(places, extra), stale=True))
        return

    extra = {}
    for camis, r in places.items():
        m = match(grid, r[1], r[5], r[6])
        extra[camis] = [m[3], m[4], m[6], m[5]] if m else ["", "", "", ""]
    matched = sum(1 for e in extra.values() if e[0] or e[1] or e[3])
    log(f"matched to OSM: {matched}; with hours: {sum(1 for e in extra.values() if e[0])}; "
        f"with website: {sum(1 for e in extra.values() if e[1])}")

    wd = wikidata_images(e[2][3:] for e in extra.values() if e[2].startswith("wd:"))
    for e in extra.values():
        if e[2].startswith("wd:"):
            e[2] = wd.get(e[2][3:], "")
        if e[2] and not check_photo(e[2]):
            e[2] = ""
    tagged = {camis for camis, e in extra.items() if e[2]}
    log(f"photos from OSM / Wikidata tags: {len(tagged)}")

    sites = sorted({e[1] for camis, e in extra.items() if e[1] and camis not in tagged})
    info = {}
    with cf.ThreadPoolExecutor(max_workers=32) as pool:
        for n, (site, got) in enumerate(zip(sites, pool.map(site_info, sites)), 1):
            info[site] = got
            if n % 500 == 0:
                log(f"  checked {n}/{len(sites)} websites, photos so far: {sum(1 for v in info.values() if v[0])}")
    # A picture shared by several differently named places is a template or a
    # chain's generic graphic, not a photo of this place.
    owners = {}
    for camis, e in extra.items():
        img = "" if camis in tagged else info.get(e[1], ("", ""))[0]
        if img:
            owners.setdefault(img.split("?")[0], set()).add(norm_key(places[camis][1]))
    for camis, e in extra.items():
        img, book = info.get(e[1], ("", ""))
        if camis not in tagged:
            e[2] = img if img and len(owners.get(img.split("?")[0], ())) < 3 else ""
        if not e[3] and book:
            e[3] = book
    for e in extra.values():
        row = [None] * 8 + e
        clean_row(row, SPAM_SITES)
        e[:] = row[8:]
    log(f"spam websites dropped: {len(SPAM_SITES)}")
    log(f"places with a photo: {sum(1 for e in extra.values() if e[2])}")

    write_out(docs, extra, stats_of(places, extra))


if __name__ == "__main__":
    main(sys.argv)
