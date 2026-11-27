#!/usr/bin/env python3
"""Turn camera/scanner originals into web-deliverable photographs.

Reads from _masters/photos/ (git-ignored, never published) and writes to
assets/photos/. Originals stay untouched on disk, so this is always re-runnable
and the repository only ever carries the web copies.

Three things matter here beyond resizing:

  progressive=True  A baseline JPEG paints top-down as it downloads, so a large
                    photograph on a slow connection looks like it is not filling
                    its frame. Progressive paints the whole image immediately and
                    then sharpens, which reads as "loading" rather than "broken".

  LANCZOS           Downscaling a film scan is where most of the visible quality
                    is won or lost; the default filter softens grain into mush.

  quality 84 / 4:2:0
                    Measured against a lossless downscale of the masters, this
                    holds SSIM ~0.93 on grain-heavy film at roughly 700KB-1MB per
                    photograph, which matches the density of the existing set.
                    Grain punishes SSIM harder than it punishes the eye.

Responsive copies
                    The mosaic shows each photograph in a tile a third or a
                    quarter of the screen wide, so sending the 2200px file there
                    spends roughly four times the bytes the tile can display.
                    Every published photograph also gets 800px- and 1200px-wide
                    copies in assets/photos/sized/, which the gallery offers
                    through srcset; the browser picks by tile width and pixel
                    density, and the lightbox still opens the 2200px file. They
                    are cut from the master when one exists, otherwise from the
                    2200px copy (the early numbered scans have no master).

Usage:  python3 scripts/optimize-photos.py [--force]
"""

import os
import re
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required:  python3 -m pip install Pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "_masters", "photos")
OUT = os.path.join(ROOT, "assets", "photos")
SIZED = os.path.join(OUT, "sized")
# Widths, not long edges: srcset's w descriptors describe width. A masonry tile
# is ~460 CSS px at every desktop breakpoint, so ~950 device px on a 2x screen,
# and a one-column phone at 3x wants ~1170: 1200 serves both. 800 covers 1x.
# 1400 was tried first and came to 54% of the full set: film grain barely
# compresses, so width is the only lever that really moves bytes.
WIDTHS = (800, 1200)
# Site images outside the gallery that also display far below 2200px. The
# About portrait never renders wider than 280 CSS px, so one 800w copy is
# enough even at 3x.
SITE_COPIES = [(os.path.join(ROOT, "assets", "site", "about.jpg"), 800)]

MAX_EDGE = 2200
QUALITY = 84
SUBSAMPLING = 2  # 4:2:0

def web_name(stem: str) -> str:
    """Cinestill400D030 -> cinestill400d-030, GC003 -> gc-003.

    Keeps the film-stock convention the photographs already use; just makes it
    URL-safe and consistent. Anything that does not end in digits is simply
    lowercased and hyphenated.
    """
    m = re.match(r"^(.*?)[\s_-]*(\d{2,4})$", stem)
    if m and m.group(1):
        stem = f"{m.group(1)}-{m.group(2)}"
    stem = re.sub(r"[^A-Za-z0-9]+", "-", stem)
    stem = re.sub(r"-{2,}", "-", stem).strip("-")
    return stem.lower()

def master_names():
    if not os.path.isdir(SRC):
        return []
    return sorted(f for f in os.listdir(SRC)
                  if f.lower().endswith((".jpg", ".jpeg", ".png", ".tif", ".tiff")))


def build_sized(force: bool) -> None:
    """800w and 1400w copies of every published photograph."""
    os.makedirs(SIZED, exist_ok=True)
    masters = {web_name(os.path.splitext(n)[0]): os.path.join(SRC, n)
               for n in master_names()}
    published = sorted(f for f in os.listdir(OUT) if f.lower().endswith(".jpg"))
    made = 0
    for name in published:
        stem = os.path.splitext(name)[0]
        todo = [(w, os.path.join(SIZED, f"{stem}-{w}.jpg")) for w in WIDTHS]
        todo = [(w, d) for w, d in todo if force or not os.path.exists(d)]
        if not todo:
            continue
        src = masters.get(stem, os.path.join(OUT, name))
        with Image.open(src) as im:
            im = im.convert("RGB")
            for w, dest in todo:
                if im.width <= w:
                    copy = im.copy()
                else:
                    copy = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
                copy.save(dest, "JPEG", quality=QUALITY, progressive=True,
                          optimize=True, subsampling=SUBSAMPLING)
                made += 1
                print(f"  sized  {os.path.basename(dest):30s} {os.path.getsize(dest)/1024:6.0f} KB")
    for src, w in SITE_COPIES:
        stem, ext = os.path.splitext(src)
        dest = f"{stem}-{w}{ext}"
        if os.path.exists(dest) and not force:
            continue
        with Image.open(src) as im:
            im = im.convert("RGB")
            im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
            im.save(dest, "JPEG", quality=QUALITY, progressive=True,
                    optimize=True, subsampling=SUBSAMPLING)
        made += 1
        print(f"  sized  {os.path.relpath(dest, ROOT):30s} {os.path.getsize(dest)/1024:6.0f} KB")
    if not made:
        print("  sized  all responsive copies exist (--force to redo)")


def main() -> int:
    force = "--force" in sys.argv
    os.makedirs(OUT, exist_ok=True)

    names = master_names()
    if not names:
        print(f"no originals in {os.path.relpath(SRC, ROOT)}; building responsive copies only")

    total_in = total_out = 0
    for name in names:
        src = os.path.join(SRC, name)
        dest_name = web_name(os.path.splitext(name)[0]) + ".jpg"
        dest = os.path.join(OUT, dest_name)
        if os.path.exists(dest) and not force:
            print(f"  skip   {dest_name}  (exists; --force to redo)")
            continue

        with Image.open(src) as im:
            im = im.convert("RGB")
            before = im.size
            im.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)
            im.save(dest, "JPEG", quality=QUALITY, progressive=True,
                    optimize=True, subsampling=SUBSAMPLING)

        a, b = os.path.getsize(src), os.path.getsize(dest)
        total_in += a
        total_out += b
        print(f"  ok     {dest_name:26s} {before[0]}x{before[1]} -> "
              f"{im.size[0]}x{im.size[1]}   {a/1048576:6.1f} MB -> {b/1024:6.0f} KB")

    if total_in:
        print(f"\n  {total_in/1048576:.0f} MB of originals -> "
              f"{total_out/1048576:.1f} MB published "
              f"({100 - total_out/total_in*100:.0f}% smaller)")
    build_sized(force)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
