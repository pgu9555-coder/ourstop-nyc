#!/usr/bin/env python3
"""Self-test for mirror_photos.py with local fixtures (no network). Run: python3 -I scripts/test_mirror_photos.py
Uses the real NudeNet model when installed (set MIRROR_TEST_STUB=1 to force the stub)."""
import io
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mirror_photos as mp  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402


def jpeg(w, h, color=(180, 90, 40)):
    im = Image.new("RGB", (w, h), color)
    d = ImageDraw.Draw(im)
    if color != (255, 0, 255):
        for i in range(0, w, 40):
            d.rectangle([i, 0, i + 20, h], fill=(20, 120, 60))
    b = io.BytesIO()
    im.save(b, "JPEG")
    return b.getvalue()


class Stub:
    def __init__(self, bad=()):
        self.bad = bad

    def score(self, img):
        r, g, b = img.getpixel((img.width // 2, img.height // 2))
        return 0.99 if r > 230 and g < 40 and b > 230 else 0.0


def gif():
    frames = [Image.effect_noise((400, 300), 60), Image.effect_noise((400, 300), 90)]
    b = io.BytesIO()
    frames[0].save(b, "GIF", save_all=True, append_images=frames[1:])
    return b.getvalue()


def main():
    assert mp.url_to_file("https://a.com/x.jpg") == mp.url_to_file("https://a.com/x.jpg")
    assert len(mp.url_to_file("u")) == 16 + 5 and mp.url_to_file("u").endswith(".webp")
    import hashlib
    assert mp.url_to_file("https://a.com/x.jpg")[:16] == hashlib.sha1(b"https://a.com/x.jpg").hexdigest()[:16]

    blobs = {
        "https://ok.com/big.jpg": jpeg(1200, 800),
        "https://ok.com/tall.jpg": jpeg(600, 1800),
        "https://ok.com/tiny.jpg": jpeg(200, 200),
        "https://ok.com/junk.jpg": b"<html>not an image</html>",
        "https://ok.com/anim.gif": gif(),
        "https://ok.com/nsfw.jpg": jpeg(900, 500, (255, 0, 255)),
        "https://spam.com/slot-gacor.jpg": jpeg(800, 600),
    }
    missing = {"https://down.com/a.jpg"}

    def fetch(u):
        if u in missing:
            raise OSError("boom")
        return blobs[u]

    real = None
    if not os.environ.get("MIRROR_TEST_STUB"):
        try:
            real = mp.NudeNetModerator()
        except SystemExit as e:
            print("nudenet unavailable, stub only:", e)
    mod = Stub()

    tmp = tempfile.mkdtemp()
    try:
        data = os.path.join(tmp, "data")
        for sub in ("places", "fun"):
            os.makedirs(os.path.join(data, sub))
        urls = list(blobs)
        rows = [[i, "n%d" % i, "x", "a", "A", 40.7, -73.9, 100, "", "", u, ""] for i, u in enumerate(urls)]
        rows.append([90, "local", "x", "a", "A", 40.7, -73.9, 100, "", "", "img/p/0123456789abcdef.webp", ""])
        rows.append([91, "nophoto", "x", "a", "A", 40.7, -73.9, 100, "", "", "", ""])
        json.dump({"s": "1", "g": 1, "p": rows}, open(os.path.join(data, "places", "1.json"), "w"))
        json.dump({"s": "1", "g": 1, "p": [rows[0][:], rows[2][:]]}, open(os.path.join(data, "fun", "1.json"), "w"))
        out, man = os.path.join(tmp, "p"), os.path.join(data, "photo-manifest.json")
        open(os.path.join(tmp, "x"), "w").close()
        os.makedirs(out)
        open(os.path.join(out, "stale.webp"), "w").write("x")   # unreferenced -> pruned
        open(os.path.join(out, "0123456789abcdef.webp"), "w").write("x")   # referenced by a local row -> kept

        # 1. network trouble guard: every download fails -> exit, nothing rewritten
        before = open(os.path.join(data, "places", "1.json")).read()
        many = {"https://down.com/%d.jpg" % i: None for i in range(30)}
        rows2 = [[i, "n", "x", "a", "A", 1, 1, 1, "", "", u, ""] for i, u in enumerate(many)]
        gd = os.path.join(tmp, "guard")
        os.makedirs(os.path.join(gd, "places"))
        json.dump({"p": rows2}, open(os.path.join(gd, "places", "1.json"), "w"))
        gb = open(os.path.join(gd, "places", "1.json")).read()
        try:
            mp.run(gd, os.path.join(tmp, "gp"), os.path.join(gd, "m.json"), mod, fetch=lambda u: (_ for _ in ()).throw(OSError("x")), log=lambda *a: None)
            raise AssertionError("guard did not trigger")
        except SystemExit as e:
            assert "failed" in str(e)
        assert open(os.path.join(gd, "places", "1.json")).read() == gb and not os.path.exists(os.path.join(gd, "m.json"))
        assert before == open(os.path.join(data, "places", "1.json")).read()

        # 2. real run
        blobs_fetch = fetch
        rows[0][10] = rows[0][10]
        st = mp.run(data, out, man, mod, fetch=blobs_fetch, log=lambda *a: None)
        print(json.dumps(st))
        assert st["total_urls"] == 7 and st["mirrored"] == 2, st            # big + tall
        assert st["dropped_nsfw"] == 1 and st["rejected"] == 4 and st["failed"] == 0, st   # tiny junk anim spam
        doc = json.load(open(os.path.join(data, "places", "1.json")))["p"]
        f_big = mp.url_to_file("https://ok.com/big.jpg")
        assert doc[0][10] == "img/p/" + f_big and os.path.exists(os.path.join(out, f_big))
        for i in (2, 3, 4, 5, 6):
            assert doc[i][10] == "", doc[i]
        assert doc[7][10] == "img/p/0123456789abcdef.webp" and doc[8][10] == ""
        fun = json.load(open(os.path.join(data, "fun", "1.json")))["p"]
        assert fun[0][10] == "img/p/" + f_big
        im = Image.open(os.path.join(out, f_big))
        assert im.format == "WEBP" and im.width == 480 and im.height == 320, im.size
        tall = Image.open(os.path.join(out, mp.url_to_file("https://ok.com/tall.jpg")))
        assert tall.height <= 480 and tall.width <= 480
        assert not os.path.exists(os.path.join(out, "stale.webp"))
        assert os.path.exists(os.path.join(out, "0123456789abcdef.webp"))
        m = json.load(open(man))
        assert m["https://ok.com/big.jpg"]["file"] == f_big and m["https://ok.com/big.jpg"]["w"] == 480

        # 3. second run on fresh data (urls again) must reuse, no downloads
        for sub, fn in (("places", "1.json"),):
            json.dump({"s": "1", "g": 1, "p": [[0, "n", "x", "a", "A", 1, 1, 1, "", "", "https://ok.com/big.jpg", ""],
                                              [1, "n", "x", "a", "A", 1, 1, 1, "", "", "https://ok.com/tiny.jpg", ""]]},
                      open(os.path.join(data, sub, fn), "w"))
        os.remove(os.path.join(data, "fun", "1.json"))
        def nofetch(u):
            raise AssertionError("should not download " + u)
        st = mp.run(data, out, man, mod, fetch=nofetch, log=lambda *a: None)
        assert st["reused"] == 1 and st["mirrored"] == 0 and st["rejected"] == 1, st

        # 4. real NudeNet on a harmless fixture must not flag it
        if real:
            assert real.score(Image.open(os.path.join(out, f_big)).convert("RGB")) < mp.NSFW_THRESHOLD
            print("nudenet: fixture scored below threshold")
    finally:
        shutil.rmtree(tmp)
    print("mirror_photos selftest ok")


if __name__ == "__main__":
    main()
