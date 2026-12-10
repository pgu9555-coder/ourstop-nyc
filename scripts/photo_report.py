#!/usr/bin/env python3
"""Read-only: how many photos in data/places + data/fun pass the photo-host rule.

The rule is build_extras.photo_host_ok (own registrable domain, a known image
CDN in PHOTO_CDNS, or a multi-tenant host in PHOTO_SHARED_HOSTS whose bucket /
host name matches the restaurant). Nothing is written; to actually drop the
failing photos run scripts/clean_spam_photos.py.

Usage:
    python3 -I scripts/photo_report.py [data_dir] [--list] [--json] [--selftest]
"""
import glob
import json
import os
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from build_extras import photo_host_ok, site_domain  # noqa: E402

CASES = [  # (photo, website, expected)
    ("https://images.squarespace-cdn.com/content/v1/a/b.jpg", "https://foo.com", True),
    ("https://static1.squarespace.com/static/a/b.jpg", "", True),
    ("https://img1.wsimg.com/isteam/ip/a/b.jpg", "https://foo.com", True),
    ("https://static.wixstatic.com/media/a.jpg", "https://foo.com", True),
    ("https://images.getbento.com/accounts/a/media/b.jpg", "https://foo.com", True),
    ("https://static.spotapps.co/web/foo/a.jpg", "https://foo.com", True),
    ("https://cdn.shopify.com/s/files/a.jpg", "https://foo.com", True),
    ("https://res.cloudinary.com/x/image/upload/a.jpg", "https://foo.com", True),
    ("https://foo.imgix.net/a.jpg", "https://foo.com", True),
    ("https://cdn.prod.website-files.com/a/b.jpg", "https://foo.com", True),
    ("https://upload.wikimedia.org/wikipedia/commons/a.jpg", "", True),
    ("https://lh3.googleusercontent.com/a", "https://foo.com", True),
    ("https://www.foo.com/img/a.jpg", "https://foo.com/menu", True),            # own domain
    ("https://cdn.foo.co.uk/a.jpg", "https://www.foo.co.uk", True),             # own domain, co.uk
    ("https://popmenucloud.com/cdn-cgi/image/a/b.jpg", "https://foo.com", True),
    ("https://s3.amazonaws.com/joes-pizza-nyc/a.jpg", "https://joespizzanyc.com", True),   # bucket named for site
    ("https://joespizzanyc.s3.amazonaws.com/a.jpg", "https://www.joespizzanyc.com", True),
    ("https://s3.amazonaws.com/other-bucket/a.jpg", "https://joespizzanyc.com", False),
    ("https://d111.cloudfront.net/a.jpg", "https://joespizzanyc.com", False),
    ("https://evil-casino.xyz/a.jpg", "https://foo.com", False),                 # stranger host
    ("https://evil.com/a.jpg", "", False),                                       # no website, not a CDN
    ("https://foo.com.evil.com/a.jpg", "https://foo.com", False),                # look-alike suffix
    ("https://evilsquarespace.com/a.jpg", "https://foo.com", False),             # not a real subdomain
    ("", "https://foo.com", False),
]


def selftest():
    bad = [(p, w, e) for p, w, e in CASES if photo_host_ok(p, w) != e]
    for b in bad:
        print("FAIL", b)
    print(f"selftest: {len(CASES) - len(bad)}/{len(CASES)} ok")
    return 1 if bad else 0


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    if "--selftest" in argv:
        sys.exit(selftest())
    data = args[0] if args else os.path.join(HERE, "..", "data")
    before = kept = 0
    dropped = []
    hosts = Counter()
    for f in sorted(glob.glob(os.path.join(data, "places", "*.json")) + glob.glob(os.path.join(data, "fun", "*.json"))):
        for r in json.load(open(f, encoding="utf-8"))["p"]:
            if len(r) < 11 or not r[10]:
                continue
            before += 1
            if r[10].startswith("img/p/"):    # already mirrored by mirror_photos.py
                kept += 1
            elif photo_host_ok(r[10], r[9] if len(r) > 9 else ""):
                kept += 1
            else:
                dropped.append((os.path.basename(os.path.dirname(f)) + "/" + os.path.basename(f), r[1], r[9], r[10]))
                hosts[site_domain(r[10])] += 1
    out = {"photos_before": before, "photos_after": kept, "would_drop": before - kept,
           "dropped_hosts": hosts.most_common(15)}
    print(json.dumps(out))
    if "--list" in argv:
        for d in dropped:
            print("  drop", *d)


if __name__ == "__main__":
    main(sys.argv)
