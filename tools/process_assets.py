"""
Ironbound Citadel — Asset Processing Pipeline (Part 1: Nano Banana 3 Cutout, Smart Component Slicing & Branding)
Fixes applied after Visual Audit #1:
- Global magenta/lavender spill neutralizer (eliminates pink tint on white steam/water spray).
- Smart whitespace-valley + connected-component sprite segmentation (prevents clipping wide weapon tips
  on boss_obsidian Attack, hero_vanguard Attack, and hero_engineer Attack).
- Saves high-res clean cutout cells for Part 2 hand-painted enemy kitbashing & palette grading.
"""

import json
import math
import pickle
import shutil
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageFont

WORKSPACE = Path(r"e:\Roguelike Banana3")
ARTIFACT_DIR = Path(r"C:\Users\FAJAR\.gemini\antigravity\brain\3f71011a-9384-40d0-ab66-01204607fbd9")
RAW_DIR = WORKSPACE / "raw_assets"
CACHE_DIR = RAW_DIR / "cutouts_cache"
OUT_DIR = WORKSPACE / "public" / "assets"
AUDIT_DIR = WORKSPACE / "audit_sheets"

for d in [RAW_DIR, CACHE_DIR, OUT_DIR / "biomes", OUT_DIR / "heroes", OUT_DIR / "bosses",
          OUT_DIR / "enemies", OUT_DIR / "vfx", OUT_DIR / "ui", OUT_DIR / "branding", AUDIT_DIR]:
    d.mkdir(parents=True, exist_ok=True)


def remove_magenta_chroma(img: Image.Image, soft_thresh: float = 122.0, hard_thresh: float = 76.0) -> Image.Image:
    """
    High-precision magenta (#FF00FF) chroma-key cutout with border flood-fill + global lavender/magenta despill.
    Because none of our 4 biomes or characters use purple/magenta, neutralizing magenta excess globally
    keeps white steam, water spray, and outline halos 100% pure neutral with zero pink fringe!
    """
    rgba = np.array(img.convert("RGBA"), dtype=np.float32)
    r, g, b = rgba[:, :, 0], rgba[:, :, 1], rgba[:, :, 2]
    h, w = r.shape

    dist = np.sqrt((r - 255.0) ** 2 + (g - 0.0) ** 2 + (b - 255.0) ** 2)
    magenta_excess = np.minimum(r, b) - g

    is_bg_candidate = (dist < soft_thresh) | ((magenta_excess > 70.0) & (g < 155.0) & (r > 125.0) & (b > 125.0))

    bg_mask = np.zeros((h, w), dtype=bool)
    visited = np.zeros((h, w), dtype=bool)
    q = deque()

    for x in range(w):
        for y in (0, h - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    # Seed interior pure magenta pockets (between legs, cape loops, handles)
    pure_interior_bg = (dist < hard_thresh) & (magenta_excess > 130.0)
    ys, xs = np.where(pure_interior_bg)
    for y, x in zip(ys[::2], xs[::2]):
        if not visited[y, x]:
            visited[y, x] = True
            q.append((int(y), int(x)))

    while q:
        cy, cx = q.popleft()
        bg_mask[cy, cx] = True
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx]:
                if is_bg_candidate[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))

    alpha = np.where(bg_mask, 0.0, 255.0)

    # Dilate bg_mask to clean 2px boundary fringe
    dil1 = bg_mask.copy()
    dil1[1:, :] |= bg_mask[:-1, :]
    dil1[:-1, :] |= bg_mask[1:, :]
    dil1[:, 1:] |= bg_mask[:, :-1]
    dil1[:, :-1] |= bg_mask[:, 1:]

    outer1 = dil1 & (~bg_mask)
    m_exc = np.maximum(0.0, np.minimum(r, b) - g)

    # Attenuate translucent magenta-blended steam/smoke edges gracefully
    alpha = np.where(outer1 & (m_exc > 42.0), alpha * np.clip(1.0 - (m_exc - 42.0) / 72.0, 0.0, 1.0), alpha)
    alpha = np.where(outer1 & (m_exc > 88.0), 0.0, alpha)

    # Also soften lavender steam puffs (bright G>130 with magenta excess from semi-transparent smoke on magenta)
    steam_lavender = (~bg_mask) & (g > 115.0) & (m_exc > 24.0)
    alpha = np.where(steam_lavender, np.minimum(alpha, np.clip(255.0 - (m_exc - 24.0) * 2.1, 45.0, 255.0)), alpha)

    # GLOBAL magenta despill: clamp both R and B whenever BOTH significantly exceed G (no legit purple in palette!)
    despill = (~bg_mask) & (m_exc > 8.0)
    cap = g + 8.0
    new_r = np.where(despill, np.minimum(r, cap + (r - cap) * 0.14), r)
    new_b = np.where(despill, np.minimum(b, cap + (b - cap) * 0.14), b)

    alpha = np.where(alpha < 30.0, 0.0, alpha)

    out = np.stack([
        np.clip(new_r, 0, 255),
        np.clip(g, 0, 255),
        np.clip(new_b, 0, 255),
        np.clip(alpha, 0, 255),
    ], axis=-1).astype(np.uint8)
    return Image.fromarray(out)


def crop_cell_tight(cell: Image.Image, pad: int = 2) -> Image.Image:
    bbox = cell.getbbox()
    if not bbox:
        return cell
    x0, y0, x1, y1 = bbox
    return cell.crop((max(0, x0 - pad), max(0, y0 - pad), min(cell.width, x1 + pad), min(cell.height, y1 + pad)))


def slice_smart_grid(rgba_img: Image.Image, cols: int, rows: int) -> list[Image.Image]:
    """
    Smart connected-component sprite segmentation into cols*rows grid slots!
    Instead of blindly cutting at x = c * (w / cols) (which slices protruding sword tips!),
    we find connected opaque islands, assign each island (and any small detached floating debris/spark/arrow)
    to its nearest main sprite body, and extract each cell cleanly WITHOUT EVER clipping weapons!
    """
    arr = np.array(rgba_img)
    h, w, _ = arr.shape
    solid = arr[:, :, 3] > 28

    # First find row split seams using horizontal density projection around expected row boundaries
    row_density = solid.sum(axis=1)
    row_bounds = [0]
    for r in range(1, rows):
        expected = int(round(r * h / rows))
        lo = max(0, expected - int(h * 0.09))
        hi = min(h - 1, expected + int(h * 0.09))
        seam = lo + int(np.argmin(row_density[lo:hi + 1]))
        row_bounds.append(seam)
    row_bounds.append(h)

    cells: list[Image.Image] = []
    for r in range(rows):
        ry0, ry1 = row_bounds[r], row_bounds[r + 1]
        band = arr[ry0:ry1, :, :]
        bh, bw, _ = band.shape
        bsolid = band[:, :, 3] > 28

        # Label 4-connected components inside this horizontal row band (using fast downsampled or full BFS)
        labels = np.zeros((bh, bw), dtype=np.int32)
        comp_info = []  # (label_id, area, cx, cy, x0, y0, x1, y1)
        cur_label = 0

        # Fast scan using 2x stride? No, exact pixel BFS on band (~450x1300) is super fast if vectorized/simple:
        # Even faster: find column split valleys first! If a clean zero-density valley exists near each col seam,
        # use the exact valley! Otherwise fall back to component ownership!
        col_density = bsolid.sum(axis=0)
        col_seams = [0]
        all_clean_valleys = True
        for c in range(1, cols):
            expected = int(round(c * bw / cols))
            lo = max(0, expected - int(bw * 0.14))
            hi = min(bw - 1, expected + int(bw * 0.14))
            min_val = int(col_density[lo:hi + 1].min())
            if min_val <= 2:
                # Find widest/closest zero-density seam
                zeros = np.where(col_density[lo:hi + 1] <= 2)[0] + lo
                seam = int(zeros[np.argmin(np.abs(zeros - expected))])
                col_seams.append(seam)
            else:
                all_clean_valleys = False
                seam = lo + int(np.argmin(col_density[lo:hi + 1]))
                col_seams.append(seam)
        col_seams.append(bw)

        if all_clean_valleys:
            for c in range(cols):
                cx0, cx1 = col_seams[c], col_seams[c + 1]
                sub = Image.fromarray(band[:, cx0:cx1, :])
                cells.append(crop_cell_tight(filter_tiny_noise(sub, 18), pad=2))
        else:
            # Connected components inside row band so overlapping sword tip stays attached to its owner!
            for y in range(bh):
                for x in range(bw):
                    if bsolid[y, x] and labels[y, x] == 0:
                        cur_label += 1
                        q = deque([(y, x)])
                        labels[y, x] = cur_label
                        area = 0
                        sx = sy = 0
                        minx = maxx = x
                        miny = maxy = y
                        while q:
                            cy, cx = q.popleft()
                            area += 1
                            sx += cx
                            sy += cy
                            if cx < minx: minx = cx
                            if cx > maxx: maxx = cx
                            if cy < miny: miny = cy
                            if cy > maxy: maxy = cy
                            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                                ny, nx = cy + dy, cx + dx
                                if 0 <= ny < bh and 0 <= nx < bw and bsolid[ny, nx] and labels[ny, nx] == 0:
                                    labels[ny, nx] = cur_label
                                    q.append((ny, nx))
                        if area >= 18:
                            comp_info.append((cur_label, area, sx / area, sy / area, minx, miny, maxx, maxy))

            # Assign each component to the column whose ideal center is closest to the component's center of mass
            slot_centers = [(c + 0.5) * (bw / cols) for c in range(cols)]
            slot_masks = [np.zeros((bh, bw), dtype=bool) for _ in range(cols)]
            for cid, area, cx, cy, x0, y0, x1, y1 in comp_info:
                best_c = int(np.argmin([abs(cx - sc) for sc in slot_centers]))
                slot_masks[best_c] |= (labels == cid)

            for c in range(cols):
                m = slot_masks[c]
                if not np.any(m):
                    cells.append(Image.new("RGBA", (16, 16), (0, 0, 0, 0)))
                    continue
                ys, xs = np.where(m)
                x0, x1 = int(xs.min()), int(xs.max()) + 1
                y0, y1 = int(ys.min()), int(ys.max()) + 1
                sub_arr = band[y0:y1, x0:x1, :].copy()
                sub_arr[~m[y0:y1, x0:x1], 3] = 0
                cells.append(crop_cell_tight(Image.fromarray(sub_arr), pad=2))

    return cells


def filter_tiny_noise(cell: Image.Image, min_pixels: int = 18) -> Image.Image:
    arr = np.array(cell)
    solid = arr[:, :, 3] > 24
    h, w = solid.shape
    visited = np.zeros((h, w), dtype=bool)
    keep = np.zeros((h, w), dtype=bool)
    for y in range(h):
        for x in range(w):
            if solid[y, x] and not visited[y, x]:
                comp = []
                q = deque([(y, x)])
                visited[y, x] = True
                while q:
                    cy, cx = q.popleft()
                    comp.append((cy, cx))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and solid[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            q.append((ny, nx))
                if len(comp) >= min_pixels:
                    for py, px in comp:
                        keep[py, px] = True
    arr[~keep, 3] = 0
    return Image.fromarray(arr)


def pack_normalized_strip(
    cells: list[Image.Image],
    frame_size: int,
    bottom_margin: int = 8,
    fill_ratio: float = 0.86,
) -> Image.Image:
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
        resized = cell.resize((nw, nh), Image.Resampling.LANCZOS)

        px = i * frame_size + (frame_size - nw) // 2
        py = frame_size - bottom_margin - nh
        strip.alpha_composite(resized, (px, max(2, py)))
    return strip


def fix_bastion_death_helmet(cell: Image.Image) -> Image.Image:
    arr = np.array(cell).copy()
    h, w, _ = arr.shape
    x0, x1 = int(w * 0.56), int(w * 0.72)
    y0, y1 = int(h * 0.12), int(h * 0.36)
    roi = arr[y0:y1, x0:x1]
    rh, rw, _ = roi.shape
    luma = 0.299 * roi[:, :, 0] + 0.587 * roi[:, :, 1] + 0.114 * roi[:, :, 2]
    patched = roi.copy()
    for y in range(4, rh - 4):
        for x in range(4, rw - 4):
            if roi[y, x, 3] > 200 and luma[y, x] < 58:
                above = luma[max(0, y - 5):y - 1, x]
                below = luma[y + 2:min(rh, y + 6), x]
                above_a = roi[max(0, y - 5):y - 1, x, 3]
                below_a = roi[y + 2:min(rh, y + 6), x, 3]
                if np.any((above > 85) & (above < 195) & (above_a > 220)) and np.any((below > 80) & (below < 195) & (below_a > 220)):
                    ref_above = roi[y - 3, x, :3].astype(np.float32)
                    ref_below = roi[y + 3, x, :3].astype(np.float32)
                    patched[y, x, :3] = np.clip((ref_above + ref_below) * 0.5, 95, 165).astype(np.uint8)
    arr[y0:y1, x0:x1] = patched
    return Image.fromarray(arr)


def pack_biome_sheet(cells: list[Image.Image], tile_size: int = 128) -> Image.Image:
    sheet = Image.new("RGBA", (tile_size * 3, tile_size * 3), (0, 0, 0, 0))
    for idx, cell in enumerate(cells[:9]):
        r, c = divmod(idx, 3)
        ox, oy = c * tile_size, r * tile_size
        if idx in (0, 1):
            cw, ch = cell.size
            inset = max(1, int(min(cw, ch) * 0.02))
            cropped = cell.crop((inset, inset, cw - inset, ch - inset))
            resized = cropped.resize((tile_size, tile_size), Image.Resampling.LANCZOS)
            sheet.alpha_composite(resized, (ox, oy))
        elif idx == 2:
            scale = min(tile_size / cell.width, tile_size / cell.height)
            nw, nh = int(round(cell.width * scale)), int(round(cell.height * scale))
            resized = cell.resize((nw, nh), Image.Resampling.LANCZOS)
            sheet.alpha_composite(resized, (ox + (tile_size - nw) // 2, oy + (tile_size - nh)))
        elif idx == 5:
            scale = min((tile_size * 0.94) / cell.width, (tile_size * 0.94) / cell.height)
            nw, nh = int(round(cell.width * scale)), int(round(cell.height * scale))
            resized = cell.resize((nw, nh), Image.Resampling.LANCZOS)
            sheet.alpha_composite(resized, (ox + (tile_size - nw) // 2, oy + (tile_size - nh) // 2))
        else:
            scale = min((tile_size * 0.92) / cell.width, (tile_size * 0.92) / cell.height)
            nw, nh = int(round(cell.width * scale)), int(round(cell.height * scale))
            resized = cell.resize((nw, nh), Image.Resampling.LANCZOS)
            sheet.alpha_composite(resized, (ox + (tile_size - nw) // 2, oy + tile_size - nh - 2))
    return sheet


def build_branding_art(
    hero_vanguard_cells: list[Image.Image],
    hero_strider_cells: list[Image.Image],
    boss_sunforge_cells: list[Image.Image],
    boss_obsidian_cells: list[Image.Image],
    biome_sand_cells: list[Image.Image],
    biome_obsidian_cells: list[Image.Image],
):
    # --- 1:1 GAME ICON (512x512) ---
    y_grid, x_grid = np.mgrid[0:512, 0:512].astype(np.float32)
    dist = np.sqrt((x_grid - 256) ** 2 + (y_grid - 235) ** 2) / 340.0
    t = np.clip(dist, 0.0, 1.0)
    bg_arr = np.zeros((512, 512, 4), dtype=np.uint8)
    bg_arr[:, :, 0] = np.clip(226 * (1 - t) + 34 * t, 0, 255)
    bg_arr[:, :, 1] = np.clip(162 * (1 - t) + 42 * t, 0, 255)
    bg_arr[:, :, 2] = np.clip(82 * (1 - t) + 56 * t, 0, 255)
    bg_arr[:, :, 3] = 255
    icon = Image.fromarray(bg_arr)

    gate = biome_sand_cells[3].resize((410, 410), Image.Resampling.LANCZOS)
    icon.alpha_composite(ImageEnhance.Brightness(gate).enhance(0.58), (51, 56))

    glow = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((106, 92, 406, 392), fill=(255, 198, 92, 115))
    icon.alpha_composite(glow.filter(ImageFilter.GaussianBlur(36)))

    hero = hero_vanguard_cells[0]
    hscale = min(400 / hero.width, 400 / hero.height)
    hero_big = hero.resize((int(hero.width * hscale), int(hero.height * hscale)), Image.Resampling.LANCZOS)
    shadow = Image.new("RGBA", hero_big.size, (18, 22, 28, 255))
    shadow.putalpha(hero_big.split()[3].point(lambda p: int(p * 0.55)))
    hx = (512 - hero_big.width) // 2 + 12
    hy = (512 - hero_big.height) // 2 + 22
    icon.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(8)), (hx + 6, hy + 10))
    icon.alpha_composite(hero_big, (hx, hy))

    idraw = ImageDraw.Draw(icon)
    idraw.rounded_rectangle((10, 10, 502, 502), radius=76, outline=(26, 30, 36, 255), width=20)
    idraw.rounded_rectangle((16, 16, 496, 496), radius=70, outline=(212, 155, 66, 255), width=10)
    idraw.rounded_rectangle((24, 24, 488, 488), radius=64, outline=(245, 214, 138, 200), width=3)
    for rx, ry in ((56, 56), (456, 56), (56, 456), (456, 456)):
        idraw.ellipse((rx - 10, ry - 10, rx + 10, ry + 10), fill=(212, 155, 66, 255), outline=(26, 30, 36, 255), width=3)
        idraw.ellipse((rx - 4, ry - 4, rx + 2, ry + 2), fill=(252, 232, 176, 255))

    icon.save(OUT_DIR / "branding" / "game_icon_512.png", optimize=True)
    icon.resize((192, 192), Image.Resampling.LANCZOS).save(OUT_DIR / "branding" / "game_icon_192.png", optimize=True)
    icon.resize((64, 64), Image.Resampling.LANCZOS).save(WORKSPACE / "public" / "favicon.png", optimize=True)

    # --- 16:9 CRAZYGAMES COVER THUMBNAIL (1280x720, optimized JPEG only for lean dist/) ---
    W, H = 1280, 720
    yg, xg = np.mgrid[0:H, 0:W].astype(np.float32)
    tx, ty = xg / W, yg / H
    cov = np.zeros((H, W, 4), dtype=np.uint8)
    cov[:, :, 0] = np.clip(232 * (1 - tx * 0.72) * (1 - ty * 0.25) + 38 * tx, 22, 245)
    cov[:, :, 1] = np.clip(178 * (1 - tx * 0.76) * (1 - ty * 0.30) + 42 * tx, 26, 210)
    cov[:, :, 2] = np.clip(104 * (1 - tx * 0.65) * (1 - ty * 0.25) + 56 * tx, 34, 150)
    cov[:, :, 3] = 255
    cover = Image.fromarray(cov)

    floor_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sand_tile = biome_sand_cells[0].resize((140, 140), Image.Resampling.LANCZOS)
    obs_tile = biome_obsidian_cells[0].resize((140, 140), Image.Resampling.LANCZOS)
    for row_i in range(2):
        for col_i in range(10):
            tile = sand_tile if col_i < 5 else obs_tile
            floor_layer.alpha_composite(
                ImageEnhance.Brightness(tile).enhance(0.75 if row_i == 0 else 0.55),
                (col_i * 134 - 20, 470 + row_i * 128)
            )
    fl_arr = np.array(floor_layer, dtype=np.float32)
    fl_arr[:, :, 3] *= np.clip((yg - 455.0) / 85.0, 0.0, 1.0)
    cover.alpha_composite(Image.fromarray(fl_arr.astype(np.uint8)))

    cover.alpha_composite(ImageEnhance.Brightness(biome_sand_cells[3].resize((380, 380), Image.Resampling.LANCZOS)).enhance(0.78), (70, 150))
    cover.alpha_composite(ImageEnhance.Brightness(biome_obsidian_cells[3].resize((410, 410), Image.Resampling.LANCZOS)).enhance(0.82), (815, 115))

    beam = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(beam)
    bdraw.ellipse((320, 150, 960, 620), fill=(255, 195, 92, 90))
    bdraw.polygon([(520, 0), (800, 0), (620, 720), (360, 720)], fill=(255, 224, 155, 48))
    cover.alpha_composite(beam.filter(ImageFilter.GaussianBlur(42)))

    def place_sprite(base, sp, target_h, cx, bottom_y, flip=False):
        if flip:
            sp = sp.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        sc = target_h / float(max(sp.height, 1))
        nw, nh = int(sp.width * sc), int(sp.height * sc)
        rs = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        sh = Image.new("RGBA", (nw, 36), (0, 0, 0, 0))
        ImageDraw.Draw(sh).ellipse((int(nw * 0.12), 4, int(nw * 0.88), 32), fill=(15, 18, 24, 145))
        base.alpha_composite(sh.filter(ImageFilter.GaussianBlur(6)), (cx - nw // 2, bottom_y - 20))
        base.alpha_composite(rs, (cx - nw // 2, bottom_y - nh))

    place_sprite(cover, boss_obsidian_cells[2], 470, 1085, 625, flip=True)
    place_sprite(cover, boss_sunforge_cells[3], 430, 845, 655, flip=True)
    place_sprite(cover, hero_strider_cells[5], 320, 195, 635, flip=False)
    place_sprite(cover, hero_vanguard_cells[5], 395, 420, 670, flip=False)

    fx = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    fdraw = ImageDraw.Draw(fx)
    fdraw.arc((410, 260, 740, 580), start=280, end=55, fill=(255, 232, 145, 235), width=14)
    fdraw.arc((428, 275, 722, 565), start=285, end=50, fill=(255, 255, 240, 245), width=6)
    for sx, sy, sr in [(640, 355, 12), (668, 390, 8), (620, 425, 10), (685, 340, 7), (605, 330, 6)]:
        fdraw.polygon([(sx, sy - sr), (sx + sr * 0.4, sy - sr * 0.4), (sx + sr, sy),
                       (sx + sr * 0.4, sy + sr * 0.4), (sx, sy + sr), (sx - sr * 0.4, sy + sr * 0.4),
                       (sx - sr, sy), (sx - sr * 0.4, sy - sr * 0.4)], fill=(255, 245, 195, 245))
    cover.alpha_composite(fx)

    va = np.zeros((220, W, 4), dtype=np.uint8)
    vy = np.linspace(1.0, 0.0, 220)[:, None]
    va[:, :, 0], va[:, :, 1], va[:, :, 2] = 20, 24, 32
    va[:, :, 3] = np.clip(vy * 195, 0, 255).astype(np.uint8)
    cover.alpha_composite(Image.fromarray(va), (0, 0))

    cdraw = ImageDraw.Draw(cover)
    font_title = font_sub = None
    for fname in ["seguibl.ttf", "segoeuib.ttf", "arialbd.ttf", "impact.ttf"]:
        fpath = Path(r"C:\Windows\Fonts") / fname
        if fpath.exists():
            try:
                font_title = ImageFont.truetype(str(fpath), 76)
                font_sub = ImageFont.truetype(str(fpath), 24)
                break
            except Exception:
                pass
    font_title = font_title or ImageFont.load_default()
    font_sub = font_sub or ImageFont.load_default()

    title = "IRONBOUND CITADEL"
    bbox = cdraw.textbbox((0, 0), title, font=font_title)
    tx0, ty0 = (W - (bbox[2] - bbox[0])) // 2, 32
    for ox, oy in [(-4, 0), (4, 0), (0, -4), (0, 4), (-3, -3), (3, 3), (-3, 3), (3, -3), (0, 6)]:
        cdraw.text((tx0 + ox, ty0 + oy), title, font=font_title, fill=(22, 26, 34, 255))
    cdraw.text((tx0, ty0), title, font=font_title, fill=(246, 206, 118, 255))

    sub = "2D MECHANICAL ACTION ROGUELIKE  •  F7 DEVELOPER"
    sbbox = cdraw.textbbox((0, 0), sub, font=font_sub)
    sw = sbbox[2] - sbbox[0]
    sx0, sy0 = (W - sw) // 2, ty0 + 88
    cdraw.rounded_rectangle((sx0 - 22, sy0 - 6, sx0 + sw + 22, sy0 + 34), radius=14,
                            fill=(26, 31, 40, 220), outline=(212, 155, 66, 255), width=2)
    cdraw.text((sx0, sy0), sub, font=font_sub, fill=(242, 236, 224, 255))
    cdraw.rectangle((0, 0, W - 1, H - 1), outline=(212, 155, 66, 255), width=6)

    # Remove heavy PNG duplicate if left over from first run; keep crisp optimized JPEG for portal bundle!
    old_png = OUT_DIR / "branding" / "cover_16x9.png"
    if old_png.exists():
        old_png.unlink()
    cover.convert("RGB").save(OUT_DIR / "branding" / "cover_16x9.jpg", quality=92, optimize=True)


def main():
    sources = {
        "biome_sandstone": ARTIFACT_DIR / "biome_sandstone_1798715458448.jpg",
        "biome_foundry": ARTIFACT_DIR / "biome_foundry_1798715459111.jpg",
        "biome_cistern": ARTIFACT_DIR / "biome_cistern_1798715458780.jpg",
        "biome_obsidian": ARTIFACT_DIR / "biome_obsidian_1798715458241.jpg",
        "hero_vanguard_a": ARTIFACT_DIR / "hero_vanguard_1798715460554.jpg",
        "hero_vanguard_b": ARTIFACT_DIR / "hero_vanguard_1798715511630.jpg",
        "hero_strider": ARTIFACT_DIR / "hero_strider_1798715505324.jpg",
        "hero_bastion": ARTIFACT_DIR / "hero_bastion_1798715499413.jpg",
        "hero_engineer": ARTIFACT_DIR / "hero_engineer_1798715506513.jpg",
        "boss_sunforge": ARTIFACT_DIR / "boss_sunforge_1798715507762.jpg",
        "boss_foundry": ARTIFACT_DIR / "boss_foundry_v2_1798715520563.jpg",
        "boss_cistern": ARTIFACT_DIR / "boss_cistern_1798715499835.jpg",
        "boss_obsidian": ARTIFACT_DIR / "boss_obsidian_1798715509885.jpg",
        "enemy_sand_ranged": ARTIFACT_DIR / "enemy_sand_ranged_1798715532912.jpg",
    }
    for k, src in sources.items():
        shutil.copy2(src, RAW_DIR / f"{k}.jpg")

    print("[1/4] Processing 4 Biome Tilesets (with global magenta despill)...")
    biome_cells_map = {}
    for bname in ["sandstone", "foundry", "cistern", "obsidian"]:
        cut = remove_magenta_chroma(Image.open(RAW_DIR / f"biome_{bname}.jpg"))
        cells = slice_smart_grid(cut, 3, 3)
        biome_cells_map[bname] = cells
        pack_biome_sheet(cells, tile_size=128).save(OUT_DIR / "biomes" / f"{bname}.png", optimize=True)

    print("[2/4] Processing 4 Hero Loadouts (smart component slicing)...")
    van_a = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_a.jpg")), 4, 2)
    van_b = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_b.jpg")), 4, 2)
    vanguard_cells = [van_a[0], van_a[1], van_a[2], van_a[3], van_a[4], van_b[5], van_a[6], van_a[7]]
    pack_normalized_strip(vanguard_cells, 128, 8, 0.86).save(OUT_DIR / "heroes" / "vanguard.png", optimize=True)

    strider_cells = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_strider.jpg")), 4, 2)
    pack_normalized_strip(strider_cells, 128, 8, 0.86).save(OUT_DIR / "heroes" / "strider.png", optimize=True)

    bastion_cells = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_bastion.jpg")), 4, 2)
    bastion_cells[7] = fix_bastion_death_helmet(bastion_cells[7])
    pack_normalized_strip(bastion_cells, 128, 8, 0.88).save(OUT_DIR / "heroes" / "bastion.png", optimize=True)

    engineer_cells = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_engineer.jpg")), 4, 2)
    pack_normalized_strip(engineer_cells, 128, 8, 0.86).save(OUT_DIR / "heroes" / "engineer.png", optimize=True)

    print("[3/4] Processing 4 Multi-Phase Bosses (smart component slicing, zero sword clip)...")
    boss_cells_map = {}
    for bname in ["sunforge", "foundry", "cistern", "obsidian"]:
        cut = remove_magenta_chroma(Image.open(RAW_DIR / f"boss_{bname}.jpg"))
        cells = slice_smart_grid(cut, 3, 2)
        boss_cells_map[bname] = cells
        pack_normalized_strip(cells, 192, 10, 0.88).save(OUT_DIR / "bosses" / f"{bname}.png", optimize=True)

    sand_ranged_cells = slice_smart_grid(
        remove_magenta_chroma(Image.open(RAW_DIR / "enemy_sand_ranged.jpg")), 3, 2
    )

    # Save clean cutout cache for Part 2 hand-painted enemy material-grading & mechanical drone kitbashing
    with open(CACHE_DIR / "cutouts.pkl", "wb") as f:
        pickle.dump({
            "biomes": biome_cells_map,
            "bosses": boss_cells_map,
            "ranged": sand_ranged_cells,
        }, f)

    print("[4/4] Re-composing 1:1 Game Icon & 16:9 CrazyGames Cover...")
    build_branding_art(
        vanguard_cells, strider_cells,
        boss_cells_map["sunforge"], boss_cells_map["obsidian"],
        biome_cells_map["sandstone"], biome_cells_map["obsidian"],
    )
    print("Part 1 complete!")


if __name__ == "__main__":
    main()
