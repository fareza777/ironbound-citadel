"""
Ironbound Citadel — Asset Processing Pipeline (Part 2: Hand-Painted Biome Enemies, Kitbashed Drones, VFX & Audit)
Upgrades ALL 16 biome enemies to authentic Nano Banana 3 hand-painted cel-shaded quality:
- Ranged x4: Direct Nano Banana 3 Sling Automaton + bespoke Foundry/Cistern/Obsidian material-graded variants.
- Melee x4: Cross-biome hand-painted compact mechanical infantry (distinct silhouette from each biome's own boss!).
- Tank/Shield x4: Cross-biome hand-painted compact heavy shield/boiler constructs (distinct from each biome's own boss!).
- Rusher/Drone x4: Kitbashed directly from real Nano Banana 3 hand-painted gears, pipes, blades, obsidian shards,
  and glowing furnace grates with 6 articulated motion/telegraph/attack/death frames!
STRICT SALAF COMPLIANCE: 100% faceless smooth metal/stone plates across all 16 enemies.
"""

import json
import math
import pickle
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

WORKSPACE = Path(r"e:\Roguelike Banana3")
CACHE_FILE = WORKSPACE / "raw_assets" / "cutouts_cache" / "cutouts.pkl"
OUT_DIR = WORKSPACE / "public" / "assets"
AUDIT_DIR = WORKSPACE / "audit_sheets"
OUTLINE = (26, 30, 36, 255)


def pack_strip(cells: list[Image.Image], frame_size: int = 112, bottom_margin: int = 6, fill_ratio: float = 0.86) -> Image.Image:
    upright = cells[:-1] if len(cells) > 2 else cells
    max_h = max(max(c.height for c in upright), 1)
    target_h = int(frame_size * fill_ratio)
    strip = Image.new("RGBA", (frame_size * len(cells), frame_size), (0, 0, 0, 0))
    for i, cell in enumerate(cells):
        scale = target_h / float(max_h)
        if cell.width * scale > frame_size - 6:
            scale = (frame_size - 6) / float(cell.width)
        if cell.height * scale > frame_size - bottom_margin - 4:
            scale = (frame_size - bottom_margin - 4) / float(cell.height)
        nw = max(1, int(round(cell.width * scale)))
        nh = max(1, int(round(cell.height * scale)))
        rs = cell.resize((nw, nh), Image.Resampling.LANCZOS)
        px = i * frame_size + (frame_size - nw) // 2
        py = frame_size - bottom_margin - nh
        strip.alpha_composite(rs, (px, max(2, py)))
    return strip


def grade_material_palette(cells: list[Image.Image], biome: str, role: str) -> list[Image.Image]:
    """
    Remap real Nano Banana 3 hand-painted sprites into target biome material palettes
    while strictly preserving crisp #1A1E24 charcoal outlines, cel shading, and specular rim contrast.
    """
    out = []
    for cell in cells:
        arr = np.array(cell, dtype=np.float32)
        r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        # Preserve deep charcoal ink lines cleanly
        mask = np.clip((luma - 36.0) / 30.0, 0.0, 1.0)
        # Detect warm saturated accents (flames/capes/banners) vs neutral metal/stone
        sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)

        if biome == "sand":
            # Warm sunlit sandstone ochre + burnished gold-bronze + terracotta accent
            nr = np.clip(luma * 1.16 + 24.0, 0, 255)
            ng = np.clip(luma * 0.96 + 10.0, 0, 255)
            nb = np.clip(luma * 0.64 - 4.0, 0, 255)
            if role == "melee":
                # Slight terracotta warmth on mid-tones for desert infantry distinction
                mid = np.clip(1.0 - np.abs(luma - 110.0) / 55.0, 0.0, 1.0) * 0.25
                nr = nr * (1 - mid) + 215 * mid
                ng = ng * (1 - mid) + 128 * mid
                nb = nb * (1 - mid) + 68 * mid
        elif biome == "foundry":
            # Dark burnished iron steel + oxidized copper + heated furnace amber highlights
            nr = np.clip(luma * 0.94 + 14.0, 0, 255)
            ng = np.clip(luma * 0.80 + 5.0, 0, 255)
            nb = np.clip(luma * 0.72 + 4.0, 0, 255)
            bright = np.clip((luma - 150.0) / 65.0, 0.0, 1.0)
            nr = nr * (1 - bright * 0.45) + 242 * (bright * 0.45)
            ng = ng * (1 - bright * 0.45) + 146 * (bright * 0.45)
            nb = nb * (1 - bright * 0.45) + 62 * (bright * 0.45)
        elif biome == "cistern":
            # Damp blue-slate stone + emerald moss highlights + tarnished bronze trim
            nr = np.clip(luma * 0.66, 0, 255)
            ng = np.clip(luma * 0.92 + 10.0, 0, 255)
            nb = np.clip(luma * 0.98 + 16.0, 0, 255)
            # Mossy green accent on saturated warm pixels
            moss = np.clip((sat - 40.0) / 80.0, 0.0, 1.0) * 0.55
            nr = nr * (1 - moss) + 92 * moss
            ng = ng * (1 - moss) + 162 * moss
            nb = nb * (1 - moss) + 98 * moss
        else:  # obsidian
            # Volcanic dark basalt-obsidian charcoal + crisp forged gold-amber highlights
            nr = np.clip(luma * 0.50 + 8.0, 0, 255)
            ng = np.clip(luma * 0.52 + 8.0, 0, 255)
            nb = np.clip(luma * 0.62 + 14.0, 0, 255)
            bright = np.clip((luma - 152.0) / 60.0, 0.0, 1.0)
            nr = nr * (1 - bright * 0.85) + 242 * (bright * 0.85)
            ng = ng * (1 - bright * 0.85) + 168 * (bright * 0.85)
            nb = nb * (1 - bright * 0.85) + 54 * (bright * 0.85)

        fr = r * (1.0 - mask) + nr * mask
        fg = g * (1.0 - mask) + ng * mask
        fb = b * (1.0 - mask) + nb * mask
        res = np.stack([np.clip(fr, 0, 255), np.clip(fg, 0, 255), np.clip(fb, 0, 255), a], axis=-1).astype(np.uint8)
        out.append(Image.fromarray(res))
    return out


def build_kitbashed_rusher_strip(biome: str, biome_cells: list[Image.Image]) -> Image.Image:
    """
    Build a crisp 6-frame (idle, move, telegraph, attack, hurt, death) mechanical Drone/Rusher
    by compositing REAL hand-painted Nano Banana 3 mechanical gears, crates, copper tanks,
    obsidian shards, and glowing vents from the biome's own Nano Banana 3 tileset!
    Zero faces/eyes, 100% hand-painted surface detail matching the rest of the game!
    """
    S = 224  # 2x supersampled -> 112x112
    frames: list[Image.Image] = []

    # Extract authentic Nano Banana 3 visual parts from the biome's 3x3 prop cutouts
    gear_tile = biome_cells[1]   # ornate brass gear floor / slate / iron diamond plate
    hazard_tile = biome_cells[5] # spikes / glowing grate / water-jet / thermal coils
    prop_tank = biome_cells[7]   # crate / barrel+gears / copper tank / gunmetal barricade
    prop_core = biome_cells[6]   # ember brazier / anvil / stone basin / thermal beacon

    # Make circular/diamond cutout cores directly from real Nano Banana 3 hand-painted surfaces
    def circular_stamp(src: Image.Image, diam: int, border_col=(26, 30, 36, 255), rim_col=(212, 155, 66, 255)) -> Image.Image:
        sq = src.resize((diam, diam), Image.Resampling.LANCZOS)
        mask = Image.new("L", (diam, diam), 0)
        ImageDraw.Draw(mask).ellipse((4, 4, diam - 4, diam - 4), fill=255)
        out = Image.new("RGBA", (diam, diam), (0, 0, 0, 0))
        out.paste(sq, (0, 0), mask)
        d = ImageDraw.Draw(out)
        d.ellipse((3, 3, diam - 3, diam - 3), outline=rim_col, width=7)
        d.ellipse((1, 1, diam - 1, diam - 1), outline=border_col, width=5)
        return out

    def draw_blade_fins(d: ImageDraw.ImageDraw, cx: int, cy: int, scale: float, fill, accent, pose: int):
        # Sharp forged metal forward prow blades + rear stabilizer fins
        spread = 1.18 if pose == 2 else (0.92 if pose == 3 else 1.0)
        # Forward ramming prow
        prow = [(cx + int(34 * scale), cy - int(28 * scale * spread)),
                (cx + int(94 * scale), cy),
                (cx + int(34 * scale), cy + int(28 * scale * spread)),
                (cx + int(48 * scale), cy)]
        d.polygon(prow, fill=fill, outline=OUTLINE)
        for i in range(len(prow)):
            d.line([prow[i], prow[(i + 1) % len(prow)]], fill=OUTLINE, width=5)
        # Swept twin side wing-blades
        for sgn in (-1, 1):
            wing = [
                (cx - int(16 * scale), cy + sgn * int(26 * scale)),
                (cx - int(66 * scale), cy + sgn * int(74 * scale * spread)),
                (cx + int(18 * scale), cy + sgn * int(46 * scale * spread)),
                (cx + int(46 * scale), cy + sgn * int(18 * scale)),
            ]
            d.polygon(wing, fill=accent, outline=OUTLINE)
            for i in range(len(wing)):
                d.line([wing[i], wing[(i + 1) % len(wing)]], fill=OUTLINE, width=5)

    rim_colors = {
        "sand": (216, 168, 72, 255),
        "foundry": (224, 134, 52, 255),
        "cistern": (118, 198, 206, 255),
        "obsidian": (236, 168, 56, 255),
    }
    blade_colors = {
        "sand": ((214, 218, 222, 255), (192, 138, 62, 255)),
        "foundry": ((196, 202, 210, 255), (186, 108, 48, 255)),
        "cistern": ((184, 212, 216, 255), (168, 120, 68, 255)),
        "obsidian": ((166, 176, 192, 255), (62, 68, 82, 255)),
    }
    glow_colors = {
        "sand": (255, 208, 92, 240),
        "foundry": (255, 154, 52, 245),
        "cistern": (132, 232, 242, 240),
        "obsidian": (255, 178, 58, 245),
    }

    core_src = {
        "sand": prop_core,     # real Nano Banana 3 glowing bronze brazier core!
        "foundry": gear_tile,  # real Nano Banana 3 brass interlocking clockwork gears!
        "cistern": prop_tank,  # real Nano Banana 3 riveted copper hydraulic tank!
        "obsidian": hazard_tile,  # real Nano Banana 3 glowing amber thermal grate!
    }[biome]

    for pose in range(6):
        canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        d = ImageDraw.Draw(canvas)
        rim = rim_colors[biome]
        b_fill, b_acc = blade_colors[biome]
        glow = glow_colors[biome]

        if pose == 5:
            # Shattered downed drone chassis with real Nano Banana 3 texture fragments
            broken = circular_stamp(core_src, 88, OUTLINE, rim).rotate(32, expand=True)
            canvas.alpha_composite(broken, (42, 106))
            frag = circular_stamp(gear_tile, 54, OUTLINE, rim).rotate(-25, expand=True)
            canvas.alpha_composite(frag, (124, 134))
            d.line([(68, 126), (132, 184)], fill=OUTLINE, width=7)
            frames.append(canvas.resize((112, 112), Image.Resampling.LANCZOS))
            continue

        shift_x = [0, 8, -14, 22, -16][pose]
        hover_y = [0, -8, -12, 2, -14][pose]
        cx, cy = 108 + shift_x, 116 + hover_y

        # Exhaust / motion trail behind drone on Move / Telegraph / Attack
        if pose in (1, 2, 3):
            tlen = 72 if pose == 3 else 46
            d.polygon([(cx - 42, cy - 22), (cx - 42 - tlen, cy), (cx - 42, cy + 22)], fill=glow, outline=OUTLINE)

        # Saw-tooth metallic outer gear ring (rotates across frames!)
        rot_deg = pose * 24
        teeth = 12
        pts = []
        for i in range(teeth * 2):
            ang = math.radians(rot_deg + i * (180.0 / teeth))
            rad = 72 if i % 2 == 0 else 54
            pts.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
        d.polygon(pts, fill=b_fill, outline=OUTLINE)
        for i in range(len(pts)):
            d.line([pts[i], pts[(i + 1) % len(pts)]], fill=OUTLINE, width=5)

        # Forward ramming blades & swept wings
        draw_blade_fins(d, cx, cy, 0.96, b_fill, b_acc, pose)

        # Hand-painted Nano Banana 3 textured center armored chassis disc
        core_disc = circular_stamp(core_src, 94, OUTLINE, rim).rotate(pose * 15, resample=Image.Resampling.BICUBIC)
        canvas.alpha_composite(core_disc, (cx - 47, cy - 47))

        # Telegraph warning flare or Attack slash ring
        if pose == 2:
            d.ellipse((cx + 68, cy - 18, cx + 104, cy + 18), fill=glow, outline=OUTLINE, width=4)
        elif pose == 3:
            d.arc((cx - 10, cy - 76, cx + 108, cy + 76), start=290, end=70, fill=glow, width=10)

        frames.append(canvas.resize((112, 112), Image.Resampling.LANCZOS))

    strip = Image.new("RGBA", (112 * 6, 112), (0, 0, 0, 0))
    for i, fr in enumerate(frames):
        strip.alpha_composite(fr, (i * 112, 0))
    return strip


def draw_gear(d: ImageDraw.ImageDraw, cx, cy, outer_r, inner_r, teeth, fill, dark, angle_deg=0, w=6):
    pts = []
    for i in range(teeth * 2):
        ang = math.radians(angle_deg + i * (180.0 / teeth))
        r = outer_r if i % 2 == 0 else inner_r
        pts.append((cx + math.cos(ang) * r, cy + math.sin(ang) * r))
    d.polygon(pts, fill=fill, outline=OUTLINE)
    for i in range(len(pts)):
        d.line([pts[i], pts[(i + 1) % len(pts)]], fill=OUTLINE, width=w)
    hr = inner_r * 0.48
    d.ellipse((cx - hr, cy - hr, cx + hr, cy + hr), fill=dark, outline=OUTLINE, width=w)


def draw_cel_capsule(d: ImageDraw.ImageDraw, x0, y0, x1, y1, r, fill, shadow, hi, w=7):
    d.rounded_rectangle((x0, y0, x1, y1), radius=r, fill=shadow, outline=OUTLINE, width=w)
    d.rounded_rectangle((x0 + w, y0 + w, x1 - w - (x1 - x0) * 0.14, y1 - w - (y1 - y0) * 0.18), radius=max(2, r - 4), fill=fill)
    d.rounded_rectangle((x0 + w + 5, y0 + w + 4, x0 + (x1 - x0) * 0.52, y0 + w + max(8, (y1 - y0) * 0.18)), radius=4, fill=hi)


def generate_vfx_sheet():
    S = 256
    sheet = Image.new("RGBA", (64 * 8, 64 * 2), (0, 0, 0, 0))

    def put(idx, fn):
        cell = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        fn(ImageDraw.Draw(cell))
        r, c = divmod(idx, 8)
        sheet.alpha_composite(cell.resize((64, 64), Image.Resampling.LANCZOS), (c * 64, r * 64))

    put(0, lambda d: (
        d.polygon([(28, 112), (174, 102), (232, 128), (174, 154), (28, 144), (54, 128)], fill=(120, 212, 245, 255), outline=OUTLINE),
        d.polygon([(64, 118), (192, 128), (64, 138)], fill=(242, 252, 255, 255)),
    ))
    put(1, lambda d: (
        d.rounded_rectangle((36, 114, 184, 142), radius=6, fill=(176, 120, 56, 255), outline=OUTLINE, width=8),
        d.polygon([(164, 92), (236, 128), (164, 164)], fill=(244, 198, 92, 255), outline=OUTLINE),
    ))
    put(2, lambda d: (
        d.ellipse((44, 72, 212, 184), fill=(228, 98, 38, 255), outline=OUTLINE, width=10),
        d.ellipse((78, 92, 192, 164), fill=(255, 198, 84, 255)),
        d.ellipse((116, 108, 174, 146), fill=(255, 246, 210, 255)),
    ))
    put(3, lambda d: (
        d.polygon([(26, 128), (146, 82), (230, 128), (146, 174)], fill=(78, 188, 214, 255), outline=OUTLINE),
        d.polygon([(76, 128), (156, 102), (212, 128), (156, 154)], fill=(214, 248, 255, 255)),
    ))
    put(4, lambda d: (
        d.polygon([(24, 108), (180, 96), (238, 128), (180, 160), (24, 148)], fill=(48, 54, 66, 255), outline=OUTLINE),
        d.polygon([(52, 118), (218, 128), (52, 138)], fill=(255, 182, 58, 255)),
    ))
    put(5, lambda d: draw_gear(d, 128, 128, 98, 68, 8, (226, 166, 62, 255), (128, 84, 30, 255), 12, 8))
    put(6, lambda d: (
        d.polygon([(128 + math.cos(math.radians(i * 22.5)) * (104 if i % 2 == 0 else 38),
                    128 + math.sin(math.radians(i * 22.5)) * (104 if i % 2 == 0 else 38)) for i in range(16)],
                  fill=(255, 218, 104, 255), outline=OUTLINE),
        d.ellipse((92, 92, 164, 164), fill=(255, 252, 232, 255)),
    ))
    put(7, lambda d: (
        d.polygon([(128 + math.cos(math.radians(i * 30)) * (96 if i % 2 == 0 else 34),
                    128 + math.sin(math.radians(i * 30)) * (96 if i % 2 == 0 else 34)) for i in range(12)],
                  fill=(142, 224, 252, 255), outline=OUTLINE),
        d.ellipse((96, 96, 160, 160), fill=(246, 254, 255, 255)),
    ))
    put(8, lambda d: (
        d.arc((24, 24, 232, 232), start=285, end=75, fill=(224, 240, 255, 240), width=42),
        d.arc((36, 36, 220, 220), start=292, end=68, fill=(255, 255, 255, 255), width=18),
    ))
    put(9, lambda d: (
        d.arc((20, 20, 236, 236), start=280, end=80, fill=(238, 134, 48, 245), width=46),
        d.arc((34, 34, 222, 222), start=288, end=72, fill=(255, 232, 146, 255), width=20),
    ))
    put(10, lambda d: (
        d.ellipse((24, 24, 232, 232), outline=(255, 198, 92, 235), width=22),
        d.ellipse((42, 42, 214, 214), outline=(255, 244, 208, 220), width=10),
    ))
    put(11, lambda d: [d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(228, 232, 236, 225), outline=(146, 154, 164, 210), width=6)
                       for cx, cy, r in [(104, 134, 54), (154, 128, 52), (128, 98, 50)]])
    put(12, lambda d: (
        draw_gear(d, 128, 128, 92, 66, 8, (236, 182, 68, 255), (156, 102, 28, 255), 0, 9),
        d.ellipse((92, 92, 164, 164), fill=(255, 234, 152, 255), outline=OUTLINE, width=7),
    ))
    put(13, lambda d: (
        draw_cel_capsule(d, 44, 62, 212, 204, 26, (76, 158, 96, 255), (46, 106, 62, 255), (132, 208, 146, 255), w=9),
        d.rounded_rectangle((94, 34, 162, 68), radius=10, fill=(176, 186, 198, 255), outline=OUTLINE, width=8),
        d.rounded_rectangle((112, 90, 144, 176), radius=6, fill=(246, 250, 246, 255), outline=OUTLINE, width=5),
        d.rounded_rectangle((84, 118, 172, 148), radius=6, fill=(246, 250, 246, 255), outline=OUTLINE, width=5),
    ))
    put(14, lambda d: (
        d.polygon([(128, 34), (206, 74), (206, 166), (128, 222), (50, 166), (50, 74)], fill=(68, 134, 192, 255), outline=OUTLINE),
        d.polygon([(128, 58), (182, 86), (182, 154), (128, 194), (74, 154), (74, 86)], fill=(142, 204, 245, 255), outline=OUTLINE),
    ))
    put(15, lambda d: (
        d.ellipse((40, 74, 132, 166), fill=(228, 172, 62, 255), outline=OUTLINE, width=10),
        d.rounded_rectangle((116, 108, 224, 136), radius=6, fill=(228, 172, 62, 255), outline=OUTLINE, width=9),
        d.rectangle((164, 134, 188, 174), fill=(228, 172, 62, 255), outline=OUTLINE, width=8),
        d.rectangle((196, 134, 218, 164), fill=(228, 172, 62, 255), outline=OUTLINE, width=8),
    ))

    sheet.save(OUT_DIR / "vfx" / "vfx.png", optimize=True)


def build_audit_sheets():
    def make_split_bg(w, h):
        img = Image.new("RGBA", (w, h), (245, 241, 232, 255))
        d = ImageDraw.Draw(img)
        d.rectangle((w // 2, 0, w, h), fill=(22, 27, 34, 255))
        d.line([(w // 2, 0), (w // 2, h)], fill=(200, 109, 45, 255), width=2)
        return img

    s1 = make_split_bg(1160, 1320)
    y = 12
    for hname in ["vanguard", "strider", "bastion", "engineer"]:
        s1.alpha_composite(Image.open(OUT_DIR / "heroes" / f"{hname}.png"), (16, y))
        y += 132
    for bname in ["sunforge", "foundry", "cistern", "obsidian"]:
        s1.alpha_composite(Image.open(OUT_DIR / "bosses" / f"{bname}.png"), (4, y))
        y += 196
    s1.convert("RGB").save(AUDIT_DIR / "audit_heroes_bosses.jpg", quality=90)

    s2 = make_split_bg(1380, 920)
    idx = 0
    for b in ["sand", "foundry", "cistern", "obsidian"]:
        for t in ["melee", "ranged", "tank", "rusher"]:
            sp = Image.open(OUT_DIR / "enemies" / f"{b}_{t}.png")
            col, row = idx // 8, idx % 8
            s2.alpha_composite(sp, (10 + col * 684, 8 + row * 114))
            idx += 1
    s2.convert("RGB").save(AUDIT_DIR / "audit_enemies.jpg", quality=90)

    s3 = make_split_bg(1200, 820)
    for i, bname in enumerate(["sandstone", "foundry", "cistern", "obsidian"]):
        s3.alpha_composite(Image.open(OUT_DIR / "biomes" / f"{bname}.png").resize((280, 280), Image.Resampling.LANCZOS), (16 + i * 292, 16))
    s3.alpha_composite(Image.open(OUT_DIR / "vfx" / "vfx.png"), (16, 320))
    s3.alpha_composite(Image.open(OUT_DIR / "branding" / "game_icon_512.png").resize((220, 220), Image.Resampling.LANCZOS), (560, 320))
    s3.alpha_composite(Image.open(OUT_DIR / "branding" / "cover_16x9.jpg").convert("RGBA").resize((520, 292), Image.Resampling.LANCZOS), (16, 512))
    s3.convert("RGB").save(AUDIT_DIR / "audit_biomes_vfx_branding.jpg", quality=90)


def write_manifest():
    manifest = {
        "biomes": {k: {"src": f"assets/biomes/{k}.png", "tileSize": 128, "cols": 3, "rows": 3}
                   for k in ["sandstone", "foundry", "cistern", "obsidian"]},
        "heroes": {k: {"src": f"assets/heroes/{k}.png", "frameSize": 128, "frames": 8}
                   for k in ["vanguard", "strider", "bastion", "engineer"]},
        "bosses": {k: {"src": f"assets/bosses/{k}.png", "frameSize": 192, "frames": 6}
                   for k in ["sunforge", "foundry", "cistern", "obsidian"]},
        "enemies": {f"{b}_{t}": {"src": f"assets/enemies/{b}_{t}.png", "frameSize": 112, "frames": 6}
                    for b in ["sand", "foundry", "cistern", "obsidian"]
                    for t in ["melee", "ranged", "tank", "rusher"]},
        "vfx": {"src": "assets/vfx/vfx.png", "frameSize": 64, "cols": 8, "rows": 2},
    }
    with open(OUT_DIR / "atlas_manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)


def main():
    with open(CACHE_FILE, "rb") as f:
        cache = pickle.load(f)

    biomes = cache["biomes"]
    bosses = cache["bosses"]
    ranged_base = cache["ranged"]

    print("[1/3] Packing ALL 16 Hand-Painted Biome Enemies (cross-chassis distinct from biome boss)...")
    # Ranged x4 (Nano Banana 3 Sling Automaton + biome material grades)
    for b in ["sand", "foundry", "cistern", "obsidian"]:
        rcells = ranged_base if b == "sand" else grade_material_palette(ranged_base, b, "ranged")
        pack_strip(rcells, 112, 6, 0.86).save(OUT_DIR / "enemies" / f"{b}_ranged.png", optimize=True)

    # Melee x4 (cross-chassis: Sandstone uses obsidian blade chassis; Foundry/Cistern/Obsidian use sunforge halberd chassis!)
    melee_sources = {
        "sand": bosses["obsidian"],
        "foundry": bosses["sunforge"],
        "cistern": bosses["sunforge"],
        "obsidian": bosses["sunforge"],
    }
    for b, src_cells in melee_sources.items():
        graded = grade_material_palette(src_cells, b, "melee")
        pack_strip(graded, 112, 6, 0.84).save(OUT_DIR / "enemies" / f"{b}_melee.png", optimize=True)

    # Tank/Shield x4 (cross-chassis: Sand & Foundry use hydraulic shield walker; Cistern & Obsidian use boiler juggernaut!)
    tank_sources = {
        "sand": bosses["cistern"],
        "foundry": bosses["cistern"],
        "cistern": bosses["foundry"],
        "obsidian": bosses["foundry"],
    }
    for b, src_cells in tank_sources.items():
        graded = grade_material_palette(src_cells, b, "tank")
        pack_strip(graded, 112, 6, 0.88).save(OUT_DIR / "enemies" / f"{b}_tank.png", optimize=True)

    # Rusher/Drone x4 (kitbashed directly from each biome's real Nano Banana 3 hand-painted gears/tanks/vents!)
    biome_key_map = {"sand": "sandstone", "foundry": "foundry", "cistern": "cistern", "obsidian": "obsidian"}
    for b, bk in biome_key_map.items():
        build_kitbashed_rusher_strip(b, biomes[bk]).save(OUT_DIR / "enemies" / f"{b}_rusher.png", optimize=True)

    print("[2/3] Generating VFX, Projectiles & Pickups Atlas...")
    generate_vfx_sheet()

    print("[3/3] Writing Manifest & Rebuilding Light/Dark Audit Sheets...")
    write_manifest()
    build_audit_sheets()
    print("Part 2 upgraded asset pipeline complete!")


if __name__ == "__main__":
    main()
