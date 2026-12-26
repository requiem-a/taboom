"""Generate the social preview and touch icon for the TabOOM product site.

Usage (from the repository root):
    python site/scripts/make-og.py

The script draws at 2x and downsamples so the final 1200x630 PNG stays crisp.
It uses Windows system fonts; on other platforms pass --font-dir or adjust the
font names below.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "site" / "public"
LOGO = PUBLIC / "logo.png"
SCREENSHOT = ROOT / "docs" / "images" / "pages.png"

SCALE = 2
WIDTH, HEIGHT = 1200, 630

PAPER = "#FCFBF8"
SPRUCE = "#0F2620"
INK = "#111827"
INK_MUTED = "#4B5563"
LINE = "#E5E7EB"
LEAF = "#1F5144"
LEAF_SOFT = "#E8F0EC"
VERMILION = "#D95D39"
BRASS = "#B8802E"


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for candidate in candidates:
        path = Path(candidate)
        if path.exists():
            return ImageFont.truetype(str(path), size)
    raise SystemExit(f"No usable font found among: {candidates}")


def px(value: float) -> int:
    return int(round(value * SCALE))


def rounded_image(image: Image.Image, size: tuple[int, int], radius: int) -> Image.Image:
    image = image.convert("RGB").resize(size, Image.Resampling.LANCZOS)
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0], size[1]), radius=radius, fill=255)
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    out.paste(image, (0, 0), mask)
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--font-dir", default=r"C:\Windows\Fonts")
    args = parser.parse_args()
    font_dir = Path(args.font_dir)

    size = (px(WIDTH), px(HEIGHT))
    canvas = Image.new("RGB", size, PAPER)
    draw = ImageDraw.Draw(canvas)

    # Soft editorial background accent in the upper-right corner.
    glow = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse(
        (px(880), px(-180), px(1320), px(440)),
        fill=(31, 81, 68, 16),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(px(90)))
    canvas.paste(glow, (0, 0), glow)

    brand_font = load_font([str(font_dir / "georgiab.ttf"), str(font_dir / "georgia.ttf")], px(56))
    eyebrow_font = load_font([str(font_dir / "consolab.ttf"), str(font_dir / "consola.ttf")], px(17))
    headline_font = load_font([str(font_dir / "msyhbd.ttc"), str(font_dir / "simhei.ttf")], px(68))
    body_font = load_font([str(font_dir / "msyh.ttc"), str(font_dir / "simhei.ttf")], px(24))
    chip_font = load_font([str(font_dir / "msyhbd.ttc"), str(font_dir / "simhei.ttf")], px(18))
    small_font = load_font([str(font_dir / "consola.ttf"), str(font_dir / "consolab.ttf")], px(16))

    logo = Image.open(LOGO).convert("RGBA").resize((px(64), px(64)), Image.Resampling.LANCZOS)
    canvas.paste(logo, (px(64), px(52)), logo)
    draw.text((px(148), px(58)), "TabOOM", font=brand_font, fill=SPRUCE)

    draw.line((px(64), px(156), px(600), px(156)), fill=LINE, width=px(2))

    draw.text((px(64), px(184)), "LOCAL-FIRST  ·  CHROME / EDGE  ·  SQLITE", font=eyebrow_font, fill=VERMILION)

    draw.multiline_text(
        (px(64), px(220)),
        "把标签，\n归档进本机。",
        font=headline_font,
        fill=SPRUCE,
        spacing=px(12),
    )

    draw.text(
        (px(64), px(400)),
        "多 Profile 标签管理器",
        font=body_font,
        fill=INK_MUTED,
    )
    draw.text(
        (px(64), px(436)),
        "正文检索  ·  原 Profile 恢复",
        font=body_font,
        fill=INK_MUTED,
    )

    chips = [
        ("MIT 开源", LEAF_SOFT, LEAF),
        ("无需账号", LEAF_SOFT, LEAF),
        ("数据不出本机", "#F7EEE9", VERMILION),
    ]
    x = px(64)
    y = px(480)
    for label, fill, color in chips:
        text_width = draw.textlength(label, font=chip_font)
        width = int(text_width + px(30))
        draw.rounded_rectangle((x, y, x + width, y + px(40)), radius=px(20), fill=fill)
        draw.text((x + px(15), y + px(9)), label, font=chip_font, fill=color)
        x += width + px(10)

    draw.text((px(64), px(552)), "TabOOM 0.1.0  ·  MIT License  ·  github.com/requiem-a/taboom", font=small_font, fill="#6B7280")

    # Screenshot panel.
    panel_w, panel_h = px(512), px(344)
    panel_x, panel_y = px(620), px(64)
    shadow = Image.new("RGBA", (panel_w + px(80), panel_h + px(80)), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (px(40), px(40), px(40) + panel_w, px(40) + panel_h),
        radius=px(14),
        fill=(15, 38, 32, 46),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(px(12)))
    canvas.paste(shadow, (panel_x - px(40), panel_y - px(32)), shadow)

    shot = rounded_image(Image.open(SCREENSHOT), (panel_w, panel_h), px(14))
    canvas.paste(shot, (panel_x, panel_y), shot)
    draw.rounded_rectangle(
        (panel_x, panel_y, panel_x + panel_w, panel_y + panel_h),
        radius=px(14),
        outline=LINE,
        width=px(2),
    )

    badge = "persisted: true · 已落盘"
    badge_font = load_font([str(font_dir / "msyhbd.ttc"), str(font_dir / "simhei.ttf")], px(13))
    badge_w = int(draw.textlength(badge, font=badge_font) + px(26))
    badge_x, badge_y = panel_x + px(18), panel_y + panel_h - px(42)
    draw.rounded_rectangle((badge_x, badge_y, badge_x + badge_w, badge_y + px(26)), radius=px(13), fill=LEAF)
    draw.text((badge_x + px(13), badge_y + px(6)), badge, font=badge_font, fill="#FFFFFF")

    canvas = canvas.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    out = PUBLIC / "og-image.png"
    canvas.save(out, optimize=True)
    print(f"wrote {out} ({out.stat().st_size:,} bytes)")

    # 180x180 apple touch icon on a warm paper tile.
    icon = Image.new("RGBA", (180, 180), (0, 0, 0, 0))
    ImageDraw.Draw(icon).rounded_rectangle((0, 0, 180, 180), radius=40, fill=PAPER)
    mark = Image.open(LOGO).convert("RGBA").resize((132, 132), Image.Resampling.LANCZOS)
    icon.paste(mark, (24, 24), mark)
    touch = PUBLIC / "apple-touch-icon.png"
    icon.save(touch, optimize=True)
    print(f"wrote {touch} ({touch.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
