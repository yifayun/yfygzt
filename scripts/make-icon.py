"""Generates build/icon.ico from the product mark (no external assets needed)."""

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "build" / "icon.ico"

BG_TOP = (27, 33, 42)
BG_BOTTOM = (10, 13, 17)
BORDER = (47, 57, 69)
BRAND = (52, 211, 180)
AMBER = (245, 165, 36)


def lerp(a: int, b: int, t: float) -> int:
    return round(a + (b - a) * t)


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def main() -> None:
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gradient = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 255))
    gdraw = ImageDraw.Draw(gradient)
    for y in range(SIZE):
        t = y / (SIZE - 1)
        gdraw.line(
            [(0, y), (SIZE, y)],
            fill=(lerp(BG_TOP[0], BG_BOTTOM[0], t), lerp(BG_TOP[1], BG_BOTTOM[1], t), lerp(BG_TOP[2], BG_BOTTOM[2], t), 255),
        )

    mask = rounded_mask(SIZE, 220)
    image.paste(gradient, (0, 0), mask)

    overlay = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    draw.rounded_rectangle((6, 6, SIZE - 7, SIZE - 7), radius=214, outline=BORDER, width=6)

    bars = [
        (232, 300, 410, 104, 128),
        (232, 470, 546, 104, 128),
        (232, 640, 300, 104, 128),
    ]
    for x, y, width, height, alpha in bars:
        draw.rounded_rectangle((x, y, x + width, y + height), radius=52, fill=(*BRAND, alpha))

    draw.ellipse((742, 300, 846, 404), fill=(*AMBER, 255))
    image.alpha_composite(overlay)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
    image.resize((256, 256), Image.LANCZOS).save(OUT, format="ICO", sizes=sizes)
    for size in (512, 256):
        image.resize((size, size), Image.LANCZOS).save(ROOT / "build" / f"icon-{size}.png")
    print(f"icon written: {OUT}")


if __name__ == "__main__":
    main()
