"""Draws the extension's icon at every size the manifest lists.

Run `python3 tools/draw-icons.py` from the repository root. It needs Pillow and
overwrites public/icon-*.png. The extension's build and tests do not use it.

Coordinates are on a 128 unit grid. 8 units are one pixel at 16 px, so edges on
multiples of 8 stay sharp at that size.
"""
from pathlib import Path

from PIL import Image, ImageDraw

OVERSAMPLE = 8
BUBBLE, FOLD, INK = '#E8503A', '#9E2B1C', '#FFFFFF'
CLEAR = (0, 0, 0, 0)


def draw_icon(size: int, padding: int = 0) -> Image.Image:
    canvas = Image.new('RGBA', (size * OVERSAMPLE,) * 2)
    draw = ImageDraw.Draw(canvas)
    scale = (size - 2 * padding) * OVERSAMPLE / 128
    offset = padding * OVERSAMPLE

    def at(value):
        return value * scale + offset

    def box(x0, y0, x1, y1, radius, color):
        draw.rounded_rectangle((at(x0), at(y0), at(x1) - 1, at(y1) - 1), radius * scale, fill=color)

    def shape(points, color):
        draw.polygon([(at(x), at(y)) for x, y in points], fill=color)

    small = size <= 20

    # Speech bubble, with its top right corner cut away and folded over like a page.
    box(8, 8, 120, 104, 20, BUBBLE)
    shape([(84, 0), (128, 0), (128, 44)], CLEAR)
    if small:
        shape([(88, 7), (88, 40), (121, 40)], FOLD)
    else:
        shape([(86, 10), (86, 36), (92, 42), (118, 42)], FOLD)
    shape([(24, 96), (24, 126), (58, 100)], BUBBLE)

    # Lines of text and a typing cursor. The small icon has fewer, thicker marks.
    if small:
        box(24, 24, 72, 32, 0, INK)
        box(24, 48, 104, 64, 0, INK)
        box(24, 80, 72, 96, 0, INK)
        box(88, 72, 104, 96, 0, INK)
    else:
        for y, right in ((31, 68), (53, 104), (75, 70)):
            box(24, y, right, y + 10, 5, INK)
        box(80, 69, 88, 91, 3, INK)

    # Average premultiplied colors, so that the edges get no dark fringe.
    return canvas.convert('RGBa').resize((size, size), Image.BOX).convert('RGBA')


if __name__ == '__main__':
    public = Path(__file__).resolve().parent.parent / 'public'
    for size in (16, 32, 48):
        draw_icon(size).save(public / f'icon-{size}.png', optimize=True)
    # The Chrome Web Store asks for 96 px of artwork inside the 128 px icon.
    draw_icon(128, padding=16).save(public / 'icon-128.png', optimize=True)
