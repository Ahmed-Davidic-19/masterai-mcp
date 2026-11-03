#!/usr/bin/env python3
"""
MasterAI Now - brand asset generator.

Creates the PNG assets under plugin/assets/ used by the OpenAI plugin
submission package:

    icon.png        1024x1024   app icon (square, required as interface.logo)
    icon-dark.png   1024x1024   transparent app icon for dark surfaces
    logo.png        1200x400    primary horizontal lockup (navy background)
    logo-dark.png   1200x400    transparent lockup for dark surfaces
    logo-light.png  1200x400    transparent lockup for light surfaces

Original geometric symbol: a hexagonal "architecture ring" with node vertices
framing an open book. Deep navy, electric blue, cyan and white only. No
OpenAI/ChatGPT visual language is imitated.

Everything is drawn at 4x and downsampled with LANCZOS so the same file is
legible at 48px and crisp at 1024px.

Run:      python3 scripts/generate_assets.py
Requires: Pillow (pip install pillow)
"""

from __future__ import annotations

import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

# --------------------------------------------------------------------------- #
# Brand palette
# --------------------------------------------------------------------------- #

NAVY = (16, 24, 40)        # #101828
NAVY_DEEP = (11, 18, 32)   # #0B1220
BLUE = (99, 102, 241)      # #6366F1
CYAN = (34, 211, 238)      # #22D3EE
WHITE = (255, 255, 255)    # #FFFFFF
SLATE = (148, 163, 184)    # #94A3B8  muted supporting text
INK = (15, 23, 42)         # #0F172A  rule ink on white pages

SS = 4  # supersampling factor

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(HERE, "..", "plugin", "assets"))


# --------------------------------------------------------------------------- #
# Primitives
# --------------------------------------------------------------------------- #


def vertical_gradient(
    size: tuple[int, int],
    top: tuple[int, int, int],
    bottom: tuple[int, int, int],
) -> Image.Image:
    """Opaque vertical gradient."""
    w, h = size
    img = Image.new("RGBA", size)
    draw = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(h - 1, 1)
        draw.line(
            [(0, y), (w, y)],
            fill=(
                round(top[0] + (bottom[0] - top[0]) * t),
                round(top[1] + (bottom[1] - top[1]) * t),
                round(top[2] + (bottom[2] - top[2]) * t),
                255,
            ),
        )
    return img


def diagonal_gradient(
    size: tuple[int, int],
    start: tuple[int, int, int],
    end: tuple[int, int, int],
) -> Image.Image:
    """Gradient along the bottom-left -> top-right diagonal (for gradient strokes)."""
    w, h = size
    ramp = Image.new("RGBA", (w + h, 1))
    px = ramp.load()
    for x in range(w + h):
        t = x / max(w + h - 1, 1)
        px[x, 0] = (
            round(start[0] + (end[0] - start[0]) * t),
            round(start[1] + (end[1] - start[1]) * t),
            round(start[2] + (end[2] - start[2]) * t),
            255,
        )
    ramp = ramp.resize((w + h, w + h), Image.NEAREST).rotate(-45, resample=Image.BICUBIC)
    left = (ramp.width - w) // 2
    top = (ramp.height - h) // 2
    return ramp.crop((left, top, left + w, top + h))


def radial_glow(
    size: int,
    center: tuple[float, float],
    radius: float,
    color: tuple[int, int, int],
    alpha: int,
) -> Image.Image:
    """Soft radial light placed behind the mark."""
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    steps = 48
    for i in range(steps, 0, -1):
        t = i / steps
        r = radius * t
        d.ellipse(
            [center[0] - r, center[1] - r, center[0] + r, center[1] + r],
            fill=round(alpha * (1 - t) ** 1.8),
        )
    layer = Image.new("RGBA", (size, size), color + (0,))
    layer.putalpha(mask)
    return layer


def hexagon_points(cx: float, cy: float, radius: float) -> list[tuple[float, float]]:
    """Flat-top, pointy-left/right hexagon (an architecture ring)."""
    return [
        (
            cx + radius * math.cos(math.radians(60 * i)),
            cy + radius * math.sin(math.radians(60 * i)),
        )
        for i in range(6)
    ]


# --------------------------------------------------------------------------- #
# The mark: hexagonal architecture ring + neural open book
# --------------------------------------------------------------------------- #


def draw_mark(
    canvas: Image.Image,
    cx: float,
    cy: float,
    span: float,
    page_color: tuple[int, int, int] = WHITE,
    node_color: tuple[int, int, int] = CYAN,
) -> None:
    """Draw the MasterAI Now symbol into `canvas` (RGBA), centred on (cx, cy)."""
    radius = span / 2.0
    ring_width = max(2, round(span * 0.070))

    # --- hexagonal ring, gradient stroked -------------------------------- #
    ring_mask = Image.new("L", canvas.size, 0)
    ring_pts = hexagon_points(cx, cy, radius - ring_width / 2.0)
    ImageDraw.Draw(ring_mask).line(
        ring_pts + [ring_pts[0]],
        fill=255,
        width=ring_width,
        joint="curve",
    )
    for pt in ring_pts:  # round off the six corners
        ImageDraw.Draw(ring_mask).ellipse(
            [pt[0] - ring_width / 2, pt[1] - ring_width / 2,
             pt[0] + ring_width / 2, pt[1] + ring_width / 2],
            fill=255,
        )
    ring_mask = ring_mask.filter(ImageFilter.GaussianBlur(max(1.0, span * 0.0015)))
    canvas.paste(diagonal_gradient(canvas.size, BLUE, CYAN), (0, 0), ring_mask)

    # --- node vertices on the ring --------------------------------------- #
    node_r = span * 0.058
    for x, y in hexagon_points(cx, cy, radius - ring_width / 2.0):
        pad = node_r * 0.75
        ImageDraw.Draw(canvas).ellipse(
            [x - node_r - pad, y - node_r - pad, x + node_r + pad, y + node_r + pad],
            fill=(0, 0, 0, 0),
        )
        ImageDraw.Draw(canvas).ellipse(
            [x - node_r, y - node_r, x + node_r, y + node_r],
            fill=node_color + (255,),
        )

    # --- open book ------------------------------------------------------- #
    spine_top = (cx, cy - 0.13 * radius)
    spine_bot = (cx, cy + 0.30 * radius)
    outer_top_l = (cx - 0.56 * radius, cy - 0.26 * radius)
    outer_bot_l = (cx - 0.50 * radius, cy + 0.15 * radius)

    page = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    pd = ImageDraw.Draw(page)
    pd.polygon([spine_top, outer_top_l, outer_bot_l, spine_bot], fill=page_color + (255,))
    pd.polygon(
        [
            (2 * cx - outer_top_l[0], outer_top_l[1]),
            (2 * cx - spine_top[0], spine_top[1]),
            (2 * cx - spine_bot[0], spine_bot[1]),
            (2 * cx - outer_bot_l[0], outer_bot_l[1]),
        ],
        fill=page_color + (232,),
    )
    canvas.alpha_composite(page)

    # --- spine gutter ---------------------------------------------------- #
    ImageDraw.Draw(canvas).line(
        [spine_top, spine_bot],
        fill=(11, 18, 32, 200),
        width=max(2, round(span * 0.016)),
    )

    # --- text rules on each page ----------------------------------------- #
    rule_w = max(2, round(span * 0.030))
    for f in (0.30, 0.55):
        y = spine_top[1] + f * (spine_bot[1] - spine_top[1])
        for sign in (-1, 1):
            ImageDraw.Draw(canvas).line(
                [
                    (cx + sign * 0.17 * radius, y),
                    (cx + sign * 0.47 * radius, y - 0.05 * radius),
                ],
                fill=INK + (110,),
                width=rule_w,
            )


# --------------------------------------------------------------------------- #
# Icon
# --------------------------------------------------------------------------- #


def build_icon(size: int = 1024, transparent: bool = False) -> Image.Image:
    s = size * SS
    canvas = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    mark_span = s * 0.80
    glow = radial_glow(s, (s * 0.5, s * 0.46), s * 0.62, BLUE, 60 if transparent else 42)

    if transparent:
        canvas.alpha_composite(glow)
        draw_mark(canvas, s / 2, s / 2, mark_span)
    else:
        tile_mask = Image.new("L", (s, s), 0)
        ImageDraw.Draw(tile_mask).rounded_rectangle(
            [0, 0, s - 1, s - 1], radius=round(s * 0.225), fill=255
        )
        tile = vertical_gradient((s, s), NAVY, NAVY_DEEP)
        tile.alpha_composite(glow)
        canvas.paste(tile, (0, 0), tile_mask)

        edge = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        ImageDraw.Draw(edge).rounded_rectangle(
            [s * 0.012, s * 0.012, s * 0.988, s * 0.988],
            radius=round(s * 0.216),
            outline=(255, 255, 255, 26),
            width=max(1, round(s * 0.0035)),
        )
        canvas.alpha_composite(edge)
        draw_mark(canvas, s / 2, s / 2, mark_span)

    return canvas.resize((size, size), Image.LANCZOS)


# --------------------------------------------------------------------------- #
# Wordmark
# --------------------------------------------------------------------------- #

FONT_CANDIDATES = [
    "/System/Library/Fonts/Avenir Next.ttc",
    "/System/Library/Fonts/Supplemental/Avenir Next.ttc",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
]

PREFERRED_BOLD = ("bold", "demi", "heavy", "semibold", "medium")


def load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    """Pick the best available face from the candidate list."""
    fallback = None
    for path in FONT_CANDIDATES:
        if not os.path.exists(path):
            continue
        for index in range(0, 16):
            try:
                face = ImageFont.truetype(path, size, index=index)
                _family, style = face.getname()
            except Exception:
                break
            style_l = (style or "").lower()
            if bold:
                if any(key in style_l for key in PREFERRED_BOLD):
                    return face
            else:
                if "regular" in style_l or style_l in ("", "book"):
                    return face
            if fallback is None:
                fallback = face
        if fallback is not None:
            return fallback
    raise SystemExit("No usable TrueType font found. Checked: " + ", ".join(FONT_CANDIDATES))


def build_wordmark(width: int = 1200, height: int = 400, variant: str = "primary") -> Image.Image:
    s = SS
    w, h = width * s, height * s

    # Content is drawn on a transparent layer first so the lockup can be
    # optically centred inside the final canvas regardless of text length.
    content = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    if variant == "primary":
        text_main, text_accent, text_muted = WHITE, CYAN, SLATE
    elif variant == "dark":
        text_main, text_accent, text_muted = WHITE, CYAN, SLATE
    elif variant == "light":
        text_main, text_accent, text_muted = NAVY, BLUE, (100, 116, 139)
    else:
        raise ValueError(variant)

    # --- symbol on the left ---------------------------------------------- #
    mark_span = h * 0.56
    mark_cx, mark_cy = h * 0.44, h * 0.50
    draw_mark(content, mark_cx, mark_cy, mark_span)

    # --- wordmark -------------------------------------------------------- #
    title_font = load_font(round(h * 0.255), bold=True)
    d = ImageDraw.Draw(content)
    text_x, baseline = h * 0.86, h * 0.475
    d.text((text_x, baseline), "MasterAI", font=title_font, fill=text_main + (255,), anchor="ls")
    d.text(
        (text_x + d.textlength("MasterAI", font=title_font), baseline),
        " Now",
        font=title_font,
        fill=text_accent + (255,),
        anchor="ls",
    )

    # --- tagline + accent rule ------------------------------------------- #
    tag_size = round(h * 0.068)
    tag_font = load_font(tag_size, bold=False)
    d.text(
        (text_x + tag_size * 0.06, h * 0.680),
        "Learn how AI actually works \u2014 by touching it.",
        font=tag_font,
        fill=text_muted + (255,),
        anchor="ls",
    )
    rule_y = h * 0.745
    d.rounded_rectangle(
        [text_x + tag_size * 0.06, rule_y, text_x + h * 0.30, rule_y + max(3, h * 0.010)],
        radius=h * 0.005,
        fill=text_accent + (255,),
    )

    # --- centre the lockup ------------------------------------------------ #
    bbox = content.getchannel("A").getbbox()
    if bbox is None:
        raise RuntimeError("wordmark rendered empty")
    content = content.crop(bbox)
    cw, ch = content.size

    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    if variant == "primary":
        canvas.alpha_composite(vertical_gradient((w, h), NAVY, NAVY_DEEP))
        canvas.alpha_composite(radial_glow(w, (w * 0.18, h * 0.42), h * 1.05, BLUE, 46))
        canvas.alpha_composite(radial_glow(w, (w * 0.86, h * 0.10), h * 0.65, CYAN, 16))

    canvas.alpha_composite(content, ((w - cw) // 2, (h - ch) // 2))
    return canvas.resize((width, height), Image.LANCZOS)


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #


def main() -> None:
    os.makedirs(ASSETS, exist_ok=True)
    outputs = {
        "icon.png": build_icon(1024, transparent=False),
        "icon-dark.png": build_icon(1024, transparent=True),
        "logo.png": build_wordmark(1200, 400, "primary"),
        "logo-dark.png": build_wordmark(1200, 400, "dark"),
        "logo-light.png": build_wordmark(1200, 400, "light"),
    }
    for name, img in outputs.items():
        path = os.path.join(ASSETS, name)
        img.save(path, "PNG", optimize=True)
        print(f"wrote {path}  {img.size[0]}x{img.size[1]}  mode={img.mode}")


if __name__ == "__main__":
    main()
