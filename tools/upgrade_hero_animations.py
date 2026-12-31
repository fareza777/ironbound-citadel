"""
Ironbound Citadel — Seamless 12-Frame Alternating Hero Run-Cycle Synthesizer (v2 Zero-Seam)
Combines:
1. Progressive row-by-row lower-body scissor warp below the waist belt (t=0 at belt -> t=1 at soles)
   so Passing frames ([3], [6]) smoothly draw both boots directly beneath the hips with ZERO cut seams!
2. Clean waist-belt opposite-stride mirror for Contact-B ([5]) so left & right legs genuinely alternate
   for ALL 4 heroes (Vanguard, Strider, Bastion, Engineer) with ZERO weapon/shield ghosting!
"""

import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import sys

sys.path.insert(0, str(Path(__file__).parent))
from process_assets import remove_magenta_chroma, slice_smart_grid, fix_bastion_death_helmet

WORKSPACE = Path(r"e:\Roguelike Banana3")
RAW_DIR = WORKSPACE / "raw_assets"
OUT_DIR = WORKSPACE / "public" / "assets"
AUDIT_DIR = WORKSPACE / "audit_sheets"


def get_hip_cx(im: Image.Image, split_y: int) -> float:
    arr = np.array(im.crop((0, max(0, split_y - 10), im.width, min(im.height, split_y + 10))))
    xs = np.where(arr[:, :, 3] > 60)[1]
    return float(xs.mean()) if len(xs) > 0 else im.width * 0.5


def scissor_legs_passing(src: Image.Image, split_ratio: float, compress: float = 0.54, shear_x: float = 0.0, rot_deg: float = 0.0) -> Image.Image:
    """
    Smooth row-by-row affine compression below split_y so both legs smoothly scissor inward
    directly beneath the hips (Passing stance) with 0.0% hard cut seam at the belt!
    """
    arr = np.array(src)
    h, w, _ = arr.shape
    split_y = int(round(h * split_ratio))
    cx = get_hip_cx(src, split_y)

    out = arr.copy()
    # Vectorized inverse-mapping per row below split_y using bilinear sampling
    for y in range(split_y, h):
        t = (y - split_y) / float(max(1, h - split_y))
        # Smooth ease-in-out curve so belt has zero kink
        ease = t * t * (3.0 - 2.0 * t)
        scale = 1.0 - compress * ease
        dx = shear_x * ease

        xs = np.arange(w, dtype=np.float32)
        src_x = cx + (xs - cx - dx) / max(0.25, scale)
        valid = (src_x >= 0) & (src_x < w - 1)
        x0 = np.clip(np.floor(src_x).astype(np.int32), 0, w - 2)
        fx = (src_x - x0)[:, None]
        interp = arr[y, x0] * (1.0 - fx) + arr[y, x0 + 1] * fx
        interp[~valid] = 0
        out[y] = np.clip(interp, 0, 255).astype(np.uint8)

    im = Image.fromarray(out)
    if abs(rot_deg) > 0.05:
        im = im.rotate(rot_deg, resample=Image.Resampling.BICUBIC, expand=True)
    bbox = im.getbbox()
    return im.crop(bbox) if bbox else src


def flip_lower_stride(
    src: Image.Image,
    split_ratio: float,
    protect_right_x: float = 1.0,
    protect_left_x: float = 0.0,
    lower_shift_x: float = 0.0,
) -> Image.Image:
    """
    Creates the genuine opposite-leg stride (Left forward / Right back) by cleanly mirroring
    the leg region below split_y around the hip centerline, while keeping the upper body,
    helmet, weapon, cape, and optional low shield corner 100% unmirrored!
    """
    arr = np.array(src)
    h, w, _ = arr.shape
    split_y = int(round(h * split_ratio))
    cx = get_hip_cx(src, split_y)
    overlap = max(6, int(h * 0.04))

    px_lo = int(w * protect_left_x)
    px_hi = int(w * protect_right_x)

    # Extract pure leg pixels below split_y - overlap (excluding protected weapon/shield margins)
    leg_arr = np.zeros_like(arr)
    leg_arr[split_y - overlap:, px_lo:px_hi] = arr[split_y - overlap:, px_lo:px_hi]

    # Mirror leg pixels strictly around hip centerline cx!
    flipped_legs = np.zeros_like(arr)
    xs = np.arange(w, dtype=np.float32)
    src_x = np.round(2.0 * cx - xs - lower_shift_x).astype(np.int32)
    valid = (src_x >= 0) & (src_x < w)
    flipped_legs[split_y - overlap:, valid] = leg_arr[split_y - overlap:, src_x[valid]]

    # Build upper body keeping everything above split_y AND protected shield/axe corners below split_y
    upper_arr = arr.copy()
    for y in range(split_y - 2, h):
        if y >= split_y + overlap:
            upper_arr[y, px_lo:px_hi, 3] = 0
        else:
            fade = 1.0 - (y - (split_y - 2)) / float(max(1, overlap + 2))
            upper_arr[y, px_lo:px_hi, 3] = (upper_arr[y, px_lo:px_hi, 3].astype(np.float32) * fade).astype(np.uint8)

    # Composite flipped legs cleanly underneath upper torso & belt!
    canvas = Image.fromarray(flipped_legs)
    canvas.alpha_composite(Image.fromarray(upper_arr))
    bbox = canvas.getbbox()
    return canvas.crop(bbox) if bbox else src


def lift_pose(src: Image.Image, rot_deg: float = -2.5) -> Image.Image:
    nw = max(1, int(round(src.width * 0.97)))
    nh = max(1, int(round(src.height * 1.03)))
    rs = src.resize((nw, nh), Image.Resampling.LANCZOS).rotate(rot_deg, resample=Image.Resampling.BICUBIC, expand=True)
    bbox = rs.getbbox()
    return rs.crop(bbox) if bbox else src


def build_hero_12(
    idle1: Image.Image,
    idle2: Image.Image,
    run_a: Image.Image,
    run_b: Image.Image,
    dash: Image.Image,
    attack: Image.Image,
    hurt: Image.Image,
    death: Image.Image,
    split_ratio: float,
    already_alternating: bool = False,
    protect_left_x: float = 0.0,
    protect_right_x: float = 1.0,
) -> list[Image.Image]:
    f_contact_a = run_a
    f_passing_a = scissor_legs_passing(run_a, split_ratio=split_ratio, compress=0.56, shear_x=2.0, rot_deg=-2.0)
    f_lift_a = lift_pose(run_a, rot_deg=-2.8)

    if already_alternating:
        f_contact_b = run_b
    else:
        f_contact_b = flip_lower_stride(
            run_b, split_ratio=split_ratio,
            protect_left_x=protect_left_x, protect_right_x=protect_right_x, lower_shift_x=2.0,
        )

    f_passing_b = scissor_legs_passing(f_contact_b, split_ratio=split_ratio, compress=0.56, shear_x=-2.0, rot_deg=1.8)
    f_lift_b = lift_pose(f_contact_b, rot_deg=2.4)

    return [
        idle1, idle2,
        f_contact_a, f_passing_a, f_lift_a,
        f_contact_b, f_passing_b, f_lift_b,
        dash, attack, hurt, death,
    ]


def pack_12_strip(cells: list[Image.Image], frame_size: int = 128, bottom_margin: int = 8) -> Image.Image:
    upright = [cells[0], cells[1], cells[2], cells[5], cells[8], cells[9], cells[10]]
    max_h = max(max(c.height for c in upright), 1)
    target_h = int(frame_size * 0.84)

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

        lift_y = 5 if i in (4, 7) else (-2 if i in (3, 6) else 0)
        px = i * frame_size + (frame_size - nw) // 2
        py = frame_size - bottom_margin - nh - lift_y
        strip.alpha_composite(rs, (px, max(1, py)))
    return strip


def main():
    print("[1/2] Synthesizing zero-seam 12-frame alternating run cycles...")
    van_a = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_a.jpg")), 4, 2)
    van_b = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_b.jpg")), 4, 2)
    pack_12_strip(build_hero_12(
        van_a[0], van_a[1], van_a[2], van_a[3], van_a[4], van_b[5], van_a[6], van_a[7],
        split_ratio=0.72, already_alternating=False, protect_left_x=0.0, protect_right_x=1.0,
    )).save(OUT_DIR / "heroes" / "vanguard.png", optimize=True)

    strider_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_strider.jpg")), 4, 2)
    pack_12_strip(build_hero_12(
        strider_raw[0], strider_raw[1], strider_raw[2], strider_raw[3],
        strider_raw[4], strider_raw[5], strider_raw[6], strider_raw[7],
        split_ratio=0.68, already_alternating=True,
    )).save(OUT_DIR / "heroes" / "strider.png", optimize=True)

    bastion_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_bastion.jpg")), 4, 2)
    bastion_raw[7] = fix_bastion_death_helmet(bastion_raw[7])
    pack_12_strip(build_hero_12(
        bastion_raw[0], bastion_raw[1], bastion_raw[2], bastion_raw[3],
        bastion_raw[4], bastion_raw[5], bastion_raw[6], bastion_raw[7],
        split_ratio=0.76, already_alternating=False, protect_left_x=0.18, protect_right_x=0.76,
    )).save(OUT_DIR / "heroes" / "bastion.png", optimize=True)

    eng_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_engineer.jpg")), 4, 2)
    pack_12_strip(build_hero_12(
        eng_raw[0], eng_raw[1], eng_raw[2], eng_raw[3],
        eng_raw[4], eng_raw[5], eng_raw[6], eng_raw[7],
        split_ratio=0.68, already_alternating=False, protect_left_x=0.0, protect_right_x=1.0,
    )).save(OUT_DIR / "heroes" / "engineer.png", optimize=True)

    mpath = OUT_DIR / "atlas_manifest.json"
    with open(mpath, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    for k in manifest["heroes"]:
        manifest["heroes"][k]["frames"] = 12
    with open(mpath, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print("[2/2] Rendering Run-Cycle Audit Sheet...")
    audit = Image.new("RGBA", (128 * 6 + 32, 134 * 4 + 24), (245, 240, 228, 255))
    d = ImageDraw.Draw(audit)
    d.rectangle((audit.width // 2, 0, audit.width, audit.height), fill=(22, 27, 35, 255))
    for row_i, hname in enumerate(["vanguard", "strider", "bastion", "engineer"]):
        strip = Image.open(OUT_DIR / "heroes" / f"{hname}.png")
        run_6 = strip.crop((128 * 2, 0, 128 * 8, 128))
        audit.alpha_composite(run_6, (16, 12 + row_i * 134))
    audit.convert("RGB").save(AUDIT_DIR / "audit_hero_runcycles.jpg", quality=92)
    print("  [OK] Zero-seam 12-frame run cycles complete!")


if __name__ == "__main__":
    main()
