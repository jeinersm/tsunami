#!/usr/bin/env python3
"""Draws what an iPhone shows while Tsunami opens from the Home Screen: the wave T on the header's teal.

iOS needs a picture of exactly the phone's size, so there is one for each screen Apple has sold since the iPhone 8. A new
size goes in SCREENS; then run this and paste what it prints into site/index.html (the browser suite checks they match).
A phone with no picture shows a blank screen for a moment. Android draws its own from the manifest.
Needs Pillow. Run: python3 scripts/startup_images.py
"""

from pathlib import Path

from PIL import Image

ICONS = Path(__file__).resolve().parents[1] / "site" / "icons"
TEAL, WAVE, STEM = (0x43, 0x6E, 0x5B), (255, 255, 255), (0xA3, 0xCD, 0xBD)
# Width and height in points, and pixels per point.
SCREENS = [
    (669, 951, 3), (466, 678, 3),  # iPhone Duo, open and closed
    (440, 956, 3), (430, 932, 3), (428, 926, 3), (420, 912, 3), (414, 896, 3), (414, 896, 2), (414, 736, 3),
    (402, 874, 3), (393, 852, 3), (390, 844, 3), (375, 812, 3), (375, 667, 2),
]


def logo():
    """The icon's T, recoloured for teal: its dark wave (the top half) in white, its light stem in pale teal."""
    icon = Image.open(ICONS / "icon-512.png").convert("RGB")
    ink = icon.getchannel("R").point(lambda red: min(255, max(0, round((255 - red) * 255 / (255 - 106)))))
    box = ink.point(lambda a: 255 if a > 40 else 0).getbbox()
    rows = [y for y in range(box[1], box[3]) if ink.crop((box[0], y, box[2], y + 1)).getextrema()[1] < 40]
    middle = rows[len(rows) // 2] if rows else (box[1] + box[3]) // 2
    colour = Image.new("RGB", icon.size, STEM)
    colour.paste(WAVE, (0, 0, icon.width, middle))
    out = Image.new("RGB", icon.size, TEAL)
    out.paste(colour, mask=ink)
    return out.crop(box)


def main():
    mark = logo()
    for width, height, scale in SCREENS:
        page = Image.new("RGB", (width * scale, height * scale), TEAL)
        wide = 120 * scale
        art = mark.resize((wide, round(mark.height * wide / mark.width)), Image.LANCZOS)
        page.paste(art, ((page.width - art.width) // 2, (page.height - art.height) // 2))
        name = f"{page.width}x{page.height}.png"
        page.quantize(32, dither=Image.Dither.NONE).save(ICONS / "startup" / name, optimize=True)
        print(f'<link rel="apple-touch-startup-image" href="icons/startup/{name}" media="(device-width: {width}px) and '
              f'(device-height: {height}px) and (-webkit-device-pixel-ratio: {scale})">')


if __name__ == "__main__":
    main()
