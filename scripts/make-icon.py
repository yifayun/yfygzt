"""Builds the Windows icon and the in-app brand mark from build/icon-source.png.

Run `npm run icon` after replacing the source image. The source can be the full
logo (mark + wordmark); this script crops the blue circular mark, removes the
white background and writes transparent PNG/ICO files.
"""

from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "build" / "icon-source.png"
BUILD = ROOT / "build"
WEB_ASSETS = ROOT / "src" / "web" / "assets"
DOCS = ROOT / "docs"

MARK_SIZE = 1024
ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def extract_mark(source: Path) -> Image.Image:
    image = Image.open(source).convert("RGBA")
    pixels = np.array(image).astype(np.int16)
    red, green, blue = pixels[..., 0], pixels[..., 1], pixels[..., 2]
    # The mark is the saturated blue part of the logo; the wordmark is black.
    blue_mask = (blue > 140) & (blue - red > 50) & (blue >= green - 10)
    ys, xs = np.where(blue_mask)
    if len(xs) == 0:
        raise SystemExit(f"no blue mark found in {source}")
    left, right = int(xs.min()), int(xs.max())
    top, bottom = int(ys.min()), int(ys.max())
    center_x = (left + right) / 2
    center_y = (top + bottom) / 2
    radius = max(right - left, bottom - top) / 2 - 1.0

    side = int(round(radius * 2))
    box = (
        int(round(center_x - radius)),
        int(round(center_y - radius)),
        int(round(center_x - radius)) + side,
        int(round(center_y - radius)) + side,
    )
    canvas = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    canvas.paste(image.crop((max(0, box[0]), max(0, box[1]), min(image.width, box[2]), min(image.height, box[3]))), (0, 0))

    # Fade out everything outside the circular mark so the white background and
    # the area around the circle become transparent.
    yy, xx = np.mgrid[0:side, 0:side]
    distance = np.sqrt((xx - (center_x - box[0])) ** 2 + (yy - (center_y - box[1])) ** 2)
    alpha = np.clip((radius - distance) / 2.5, 0, 1) * 255
    data = np.array(canvas)
    data[..., 3] = np.minimum(data[..., 3], alpha).astype(np.uint8)
    return Image.fromarray(data, "RGBA").resize((MARK_SIZE, MARK_SIZE), Image.LANCZOS)


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"missing source image: {SOURCE}")
    mark = extract_mark(SOURCE)
    BUILD.mkdir(exist_ok=True)
    WEB_ASSETS.mkdir(parents=True, exist_ok=True)
    DOCS.mkdir(exist_ok=True)

    mark.save(BUILD / "icon.png")
    mark.resize((512, 512), Image.LANCZOS).save(BUILD / "icon-512.png")
    mark.resize((256, 256), Image.LANCZOS).save(BUILD / "icon-256.png")
    mark.resize((256, 256), Image.LANCZOS).save(WEB_ASSETS / "logo-mark.png")
    mark.save(BUILD / "icon.ico", format="ICO", sizes=ICO_SIZES)

    # Keep the full logo (mark + wordmark) around for README/docs use.
    Image.open(SOURCE).convert("RGB").save(DOCS / "logo.png", optimize=True)
    print("wrote build/icon.ico, build/icon.png, src/web/assets/logo-mark.png, docs/logo.png")


if __name__ == "__main__":
    main()
