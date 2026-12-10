#!/usr/bin/env python3
"""Mirror and moderate place photos (runs in the monthly GitHub Actions job).

Place cards used to hotlink photos from restaurants' own sites. A hijacked or
expired domain could later serve anything. This script downloads each photo
once, checks it, stores a small WebP thumbnail in this repo and rewrites row
field 10 of data/places/*.json and data/fun/*.json to the local copy, so the
site never loads third-party restaurant images.

Usage:
    python3 scripts/mirror_photos.py [data_dir=data] [out_dir=img/p] [--manifest FILE]

Per unique https URL not yet in data/photo-manifest.json:
  download (10 s timeout, 8 MB cap, browser User-Agent, redirects) -> Pillow
  -> reject non-images, animated images, < 300 px wide -> RGB, max 480x480
  -> NSFW check (NudeNet, below) -> WebP q72 at out_dir/<sha1(url)[:16]>.webp.
Rows become 'img/p/<file>.webp', or '' when the photo failed / was rejected
(the card then shows its drawing). Rows already 'img/p/...' are left alone.
The existing gambling-spam URL rule from build_extras.py is applied as well.

Moderation: NudeNet 3.4.2 (pip, ONNX, CPU, model bundled in the wheel, MIT).
A photo is dropped when any *exposed* genitalia / anus / buttocks / female
breast detection scores >= NSFW_THRESHOLD (0.30, deliberately low). If the
model cannot be imported or loaded the script FAILS; it never skips moderation.

Safety: if more than 40% of the URLs it tried to download fail (network
trouble), it exits 1 without writing anything. Prints a stats JSON line.
"""
import concurrent.futures as cf
import datetime
import glob
import hashlib
import io
import json
import os
import sys
import threading
import time
import urllib.parse
import urllib.request
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_extras import is_spam_url  # noqa: E402  (the one spam/gambling URL rule)

NUDENET_VERSION = "3.4.2"
NSFW_THRESHOLD = 0.30
NSFW_CLASSES = ("FEMALE_GENITALIA_EXPOSED", "MALE_GENITALIA_EXPOSED", "ANUS_EXPOSED",
                "BUTTOCKS_EXPOSED", "FEMALE_BREAST_EXPOSED")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/124.0 Safari/537.36")
TIMEOUT = 10
MAX_BYTES = 8 * 1024 * 1024
MIN_WIDTH = 300
MAX_W = MAX_H = 480
WEBP_QUALITY = 72
WORKERS = 16
PER_HOST = 2
FAIL_LIMIT = 0.40
MIN_ATTEMPTS_FOR_GUARD = 20
RETRY_REJECTED_DAYS = 90      # re-check a rejected photo this long after the verdict
LOCAL_PREFIX = "img/p/"


class Reject(Exception):
    """The photo is not acceptable (not an image, too small, NSFW...)."""


def url_to_file(url):
    """Content-addressed name: sha1 of the URL, 16 hex, '.webp'."""
    return hashlib.sha1(url.encode("utf-8")).hexdigest()[:16] + ".webp"


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- moderation
class NudeNetModerator:
    """score(img) -> highest score of an exposed-body-part detection (0..1)."""

    def __init__(self):
        try:
            from nudenet import NudeDetector
            self.det = NudeDetector()
        except Exception as e:  # noqa: BLE001
            raise SystemExit(f"NSFW model (nudenet=={NUDENET_VERSION}) cannot be loaded: {e!r}; refusing to run without moderation")
        self.lock = threading.Lock()   # one onnx session; keep it simple and safe

    def score(self, img):
        import numpy as np
        arr = np.array(img.convert("RGBA"))   # nudenet converts RGBA -> BGR itself
        with self.lock:
            dets = self.det.detect(arr)
        return max([d["score"] for d in dets if d["class"] in NSFW_CLASSES] or [0.0])


# ---------------------------------------------------------------- download
_host_sems = defaultdict(lambda: threading.Semaphore(PER_HOST))
_host_lock = threading.Lock()


def host_sem(url):
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    with _host_lock:
        return _host_sems[host]


def download(url):
    """Bytes of the response body (<= MAX_BYTES). Raises on network/HTTP errors."""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"})
    with host_sem(url):
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            if int(r.headers.get("Content-Length") or 0) > MAX_BYTES:
                raise Reject("too big")
            body = r.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise Reject("too big")
    return body


def make_thumb(body):
    """Bytes -> RGB PIL image max 480x480; raises Reject for junk."""
    from PIL import Image
    try:
        img = Image.open(io.BytesIO(body))
        img.load()
    except Exception as e:  # noqa: BLE001
        raise Reject("not an image") from e
    if getattr(img, "is_animated", False) and getattr(img, "n_frames", 1) > 1:
        raise Reject("animated")
    if img.width < MIN_WIDTH:
        raise Reject("too small")
    if img.mode in ("RGBA", "LA", "P"):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        img = bg
    else:
        img = img.convert("RGB")
    img.thumbnail((MAX_W, MAX_H), Image.LANCZOS)
    return img


def encode_webp(img):
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=WEBP_QUALITY, method=6)
    return buf.getvalue()


def process(url, out_dir, moderator, fetch=None):
    """Mirror one URL. Returns a manifest entry; raises OSError-ish on download failure
    (retryable), Reject for a permanent no."""
    if not url.startswith(("http://", "https://")) or is_spam_url(url):
        raise Reject("spam url")
    img = make_thumb((fetch or download)(url))
    score = moderator.score(img)
    if score >= NSFW_THRESHOLD:
        e = Reject("nsfw")
        e.score = score
        raise e
    data = encode_webp(img)
    name = url_to_file(url)
    tmp = os.path.join(out_dir, name + ".tmp")
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, os.path.join(out_dir, name))
    return {"file": name, "w": img.width, "h": img.height, "mirrored_at": now(),
            "nsfw": round(score, 3), "bytes": len(data)}


# ---------------------------------------------------------------- data files
def data_files(data_dir):
    return sorted(glob.glob(os.path.join(data_dir, "places", "*.json")) + glob.glob(os.path.join(data_dir, "fun", "*.json")))


def load_docs(data_dir):
    docs = {}
    for f in data_files(data_dir):
        with open(f, encoding="utf-8") as fh:
            docs[f] = json.load(fh)
    return docs


def collect(docs):
    """(remote urls, local files already referenced)."""
    urls, local = set(), set()
    for d in docs.values():
        for r in d["p"]:
            if len(r) > 10 and r[10]:
                if r[10].startswith(LOCAL_PREFIX):
                    local.add(r[10][len(LOCAL_PREFIX):])
                elif r[10].startswith(("http://", "https://")):
                    urls.add(r[10])
    return urls, local


def rewrite(docs, mapping):
    """Field 10: mapped url -> local path, other remote urls -> ''."""
    changed = 0
    for d in docs.values():
        for r in d["p"]:
            if len(r) > 10 and r[10] and not r[10].startswith(LOCAL_PREFIX):
                r[10] = mapping.get(r[10], "")
                changed += 1
    return changed


def write_docs(docs):
    for f, d in docs.items():
        with open(f, "w", encoding="utf-8") as out:
            json.dump(d, out, separators=(",", ":"), ensure_ascii=False)


def stale_rejection(entry):
    try:
        t = datetime.datetime.strptime(entry["checked_at"], "%Y-%m-%dT%H:%M:%SZ")
    except Exception:  # noqa: BLE001
        return True
    return (datetime.datetime.utcnow() - t).days >= RETRY_REJECTED_DAYS


def run(data_dir, out_dir, manifest_path, moderator, fetch=None, log=print):
    docs = load_docs(data_dir)
    urls, local = collect(docs)
    os.makedirs(out_dir, exist_ok=True)
    try:
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
    except FileNotFoundError:
        manifest = {}
    stats = {"total_urls": len(urls), "mirrored": 0, "reused": 0, "dropped_nsfw": 0, "rejected": 0,
             "failed": 0, "bytes": 0}
    mapping, todo = {}, []
    for u in sorted(urls):
        m = manifest.get(u)
        if m and m.get("file") and os.path.exists(os.path.join(out_dir, m["file"])):
            mapping[u] = LOCAL_PREFIX + m["file"]
            stats["reused"] += 1
        elif m and m.get("rejected") and not stale_rejection(m):
            if m["rejected"] == "nsfw":
                stats["dropped_nsfw"] += 1
            else:
                stats["rejected"] += 1
        else:
            todo.append(u)

    def work(u):
        try:
            return u, process(u, out_dir, moderator, fetch), None
        except Reject as e:
            return u, None, e
        except Exception as e:  # noqa: BLE001 - network / HTTP / timeout
            return u, None, e

    new_entries = {}
    with cf.ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for n, (u, entry, err) in enumerate(pool.map(work, todo), 1):
            if entry:
                new_entries[u] = entry
                mapping[u] = LOCAL_PREFIX + entry["file"]
                stats["mirrored"] += 1
                stats["bytes"] += entry["bytes"]
            elif isinstance(err, Reject):
                reason = str(err)
                rec = {"file": "", "rejected": reason, "checked_at": now()}
                if reason == "nsfw":
                    rec["nsfw"] = round(getattr(err, "score", 1.0), 3)
                    stats["dropped_nsfw"] += 1
                    log(f"dropped nsfw ({rec['nsfw']}): {u}")
                else:
                    stats["rejected"] += 1
                new_entries[u] = rec
            else:
                stats["failed"] += 1
                log(f"download failed: {u} ({err!r})")
            if n % 200 == 0:
                log(f"  mirrored {n}/{len(todo)}")

    if len(todo) >= MIN_ATTEMPTS_FOR_GUARD and stats["failed"] / len(todo) > FAIL_LIMIT:
        log(json.dumps(stats))
        raise SystemExit(f"{stats['failed']} of {len(todo)} downloads failed (> {FAIL_LIMIT:.0%}): network trouble? "
                         "Nothing was rewritten.")

    manifest.update(new_entries)
    rewrite(docs, mapping)
    # Prune: keep files still referenced by data (now or via a manifest url that is still in use).
    _, local_now = collect(docs)
    keep = set(local_now)
    manifest = {u: m for u, m in manifest.items()
                if (m.get("file") and m["file"] in keep) or (u in urls and m.get("rejected"))}
    removed = 0
    for f in os.listdir(out_dir):
        if f.endswith(".tmp") or (f.endswith(".webp") and f not in keep):
            os.remove(os.path.join(out_dir, f))
            removed += 1
    stats["pruned_files"] = removed
    write_docs(docs)
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=0, sort_keys=True, ensure_ascii=False)
        f.write("\n")
    return stats


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    manifest = "data/photo-manifest.json"
    if "--manifest" in argv:
        i = argv.index("--manifest")
        manifest = argv[i + 1]
        args = [a for a in args if a != manifest]
    data_dir = args[0] if args else "data"
    out_dir = args[1] if len(args) > 1 else "img/p"
    moderator = NudeNetModerator()   # fails the run when the model is unavailable
    t = time.time()
    stats = run(data_dir, out_dir, manifest, moderator, log=lambda *a: print(*a, file=sys.stderr))
    stats["seconds"] = round(time.time() - t)
    print(json.dumps(stats))


if __name__ == "__main__":
    main(sys.argv)
