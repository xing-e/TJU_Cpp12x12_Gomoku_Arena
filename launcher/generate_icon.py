"""Rebuild the Gomoku Arena PNG and multi-size ICO assets with Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets"
OUT.mkdir(exist_ok=True)
SCALE = 3
SIZE = 1024
W = SIZE * SCALE


def sc(value):
    return int(round(value * SCALE))


def rounded_gradient(top, bottom, box, radius):
    layer = ImageOps.colorize(
        Image.linear_gradient("L").resize((W, W)), top, bottom
    ).convert("RGBA")
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle(tuple(sc(v) for v in box), radius=sc(radius), fill=255)
    return layer, mask


canvas = Image.new("RGBA", (W, W), (0, 0, 0, 0))

# Soft exterior shadow.
shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle(
    (sc(58), sc(76), sc(966), sc(984)), radius=sc(208), fill=(3, 22, 18, 110)
)
canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(sc(22))))

green, green_mask = rounded_gradient("#24594a", "#0d2c26", (40, 40, 984, 984), 208)
canvas.paste(green, (0, 0), green_mask)
draw = ImageDraw.Draw(canvas)
draw.rounded_rectangle(
    (sc(59), sc(59), sc(965), sc(965)), radius=sc(191), outline=(212, 183, 120, 180), width=sc(5)
)

# Board and its shadow.
board_shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
ImageDraw.Draw(board_shadow).rounded_rectangle(
    (sc(112), sc(128), sc(912), sc(928)), radius=sc(154), fill=(3, 22, 18, 105)
)
canvas.alpha_composite(board_shadow.filter(ImageFilter.GaussianBlur(sc(18))))
board, board_mask = rounded_gradient("#fffaf0", "#dfcda5", (112, 112, 912, 912), 154)
canvas.paste(board, (0, 0), board_mask)
draw = ImageDraw.Draw(canvas)
draw.rounded_rectangle(
    (sc(128), sc(128), sc(896), sc(896)), radius=sc(140), outline=(255, 253, 246, 170), width=sc(4)
)

# Board grid.
grid = (49, 89, 75, 122)
for p in range(232, 793, 80):
    draw.line((sc(232), sc(p), sc(792), sc(p)), fill=grid, width=sc(5))
    draw.line((sc(p), sc(232), sc(p), sc(792)), fill=grid, width=sc(5))
for x, y in ((312, 312), (712, 312), (312, 712), (712, 712)):
    draw.ellipse((sc(x - 8), sc(y - 8), sc(x + 8), sc(y + 8)), fill=(49, 89, 75, 165))


def stone(cx, cy, black=False):
    global canvas
    layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    box = (sc(cx - 91), sc(cy - 82), sc(cx + 91), sc(cy + 108))
    d.ellipse(box, fill=(21, 39, 31, 105))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(sc(11))))
    draw = ImageDraw.Draw(canvas)
    bounds = (sc(cx - 91), sc(cy - 91), sc(cx + 91), sc(cy + 91))
    if black:
        draw.ellipse(bounds, fill=(18, 26, 23, 255), outline=(7, 17, 14, 255), width=sc(4))
        draw.ellipse(
            (sc(cx - 64), sc(cy - 67), sc(cx + 27), sc(cy + 18)),
            fill=(50, 61, 56, 255)
        )
        draw.ellipse(
            (sc(cx - 48), sc(cy - 55), sc(cx - 9), sc(cy - 22)),
            fill=(104, 115, 108, 115)
        )
    else:
        draw.ellipse(bounds, fill=(239, 236, 224, 255), outline=(170, 169, 155, 255), width=sc(4))
        draw.ellipse(
            (sc(cx - 68), sc(cy - 70), sc(cx + 35), sc(cy + 29)),
            fill=(255, 255, 250, 255)
        )
        draw.arc(bounds, start=24, end=158, fill=(187, 185, 170, 255), width=sc(4))


stone(432, 432, False)
stone(592, 432, True)
stone(432, 592, True)
stone(592, 592, False)
draw = ImageDraw.Draw(canvas)
draw.ellipse((sc(414), sc(574), sc(450), sc(610)), fill=(214, 179, 101, 255), outline=(255, 241, 189, 255), width=sc(5))

final = canvas.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
final.save(OUT / "gomoku.png", optimize=True)
final.resize((256, 256), Image.Resampling.LANCZOS).save(OUT / "gomoku-256.png", optimize=True)
final.save(
    OUT / "gomoku.ico",
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print(f"Generated icon assets in {OUT}")
