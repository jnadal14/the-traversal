#!/usr/bin/env python3
"""Build the link-preview image (Open Graph / Twitter card) for the site.

When someone pastes www.thetraversal.ca into iMessage, Slack, Instagram or a
search result, the card shows assets/site/og-image.jpg. Every one of those
platforms crops toward 1.91:1, so the file is made at exactly 1200x630 rather
than letting each of them guess at a portrait photograph.

The source is Takakkaw Falls. It is a portrait frame, so a 1.91:1 band through
it has to choose what to keep: FOCUS_Y is where the centre of that band sits,
as a fraction of the height. 0.70 holds the whole drop of the falls, which is
the subject; the middle of the frame (0.5) is mostly cliff face.

No text is set on it. The card already prints the title and description
beneath the picture, and a clean photograph reads as the work itself.

Usage:  python3 scripts/make-og-image.py
"""

import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required:  python3 -m pip install Pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The numbered scans predate _masters/, so the web copy is the best source
# that exists for this one. Prefer a master if one is ever added.
CANDIDATES = [
    os.path.join(ROOT, "_masters", "photos", "01.jpg"),
    os.path.join(ROOT, "assets", "photos", "01.jpg"),
]
OUT = os.path.join(ROOT, "assets", "site", "og-image.jpg")

W, H = 1200, 630
FOCUS_Y = 0.70
QUALITY = 82


def main() -> int:
    src = next((p for p in CANDIDATES if os.path.exists(p)), None)
    if not src:
        sys.exit("no source for the preview image (expected assets/photos/01.jpg)")

    with Image.open(src) as im:
        im = im.convert("RGB")
        target = W / H
        sw, sh = im.size
        if sw / sh > target:
            # Wider than 1.91:1: trim the sides, centred.
            cw, ch = round(sh * target), sh
            left, top = (sw - cw) // 2, 0
        else:
            # Taller: take a full-width band centred on FOCUS_Y, kept in frame.
            cw, ch = sw, round(sw / target)
            top = round(sh * FOCUS_Y - ch / 2)
            top = max(0, min(sh - ch, top))
            left = 0
        im = im.crop((left, top, left + cw, top + ch)).resize((W, H), Image.LANCZOS)
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        im.save(OUT, "JPEG", quality=QUALITY, progressive=True, optimize=True)

    kb = os.path.getsize(OUT) / 1024
    print(f"wrote {os.path.relpath(OUT, ROOT)}  {W}x{H}  {kb:.0f} KB  (from {os.path.relpath(src, ROOT)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
