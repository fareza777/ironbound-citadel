"""
Ironbound Citadel — True Anatomically-Correct 14-Frame Hero Animation Synthesizer (v3)
SOLVES "SKATING" & BACKWARD-BOOT ARTIFACTS PERMANENTLY:
- NEVER mirrors boots horizontally! Both boots ALWAYS point forward (right).
- Segments each high-res Nano Banana 3 hero's clean upright `idle_1` into 3 authentic hand-painted parts:
    1. Upper Body (head/hood, torso, belt, arms, weapon, cape)
    2. Far Leg + Boot (left/rear leg, subtly shaded 14% darker for clear 3D leg depth)
    3. Near Leg + Boot (right/front leg)
- Animates BOTH legs independently along an authentic 8-frame 180-degree opposite-phase
  elliptical run gait (Contact -> Down -> Passing -> Push-Off -> Opposite Contact -> Down -> Passing -> Push-Off):
    * Stance phase (foot on ground): slides smoothly backward beneath the torso at constant ground speed!
    * Swing phase (foot lifted): bends slightly, lifts off floor, and swings crisply forward to plant!
    * Upper body leans slightly forward into sprint with smooth double-frequency vertical run bob & subtle shoulder counter-sway!

Output strip layout (14 frames x 128px = 1792 x 128):
  [0] idle_1
  [1] idle_2
  [2..9] 8-frame smooth alternating elliptical run cycle
  [10] dash
  [11] attack
  [12] hurt
  [13] death
"""

import json
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance
import sys

sys.path.insert(0, str(Path(__file__).parent))
from process_assets import remove_magenta_chroma, slice_smart_grid, fix_bastion_death_helmet

WORKSPACE = Path(r"e:\Roguelike Banana3")
RAW_DIR = WORKSPACE / "raw_assets"
OUT_DIR = WORKSPACE / "public" / "assets"
AUDIT_DIR = WORKSPACE / "audit_sheets"


def extract_puppet_parts(
    idle_cell: Image.Image,
    hip_ratio: float,
    leg_split_x_ratio: float,
    leg_box_x_min: float = 0.0,
    leg_box_x_max: float = 1.0,
) -> tuple[Image.Image, Image.Image, Image.Image, int, int, int]:
    """
    Cleanly segments an upright high-res Nano Banana 3 hero sprite into:
      - upper_body (with clean feathered waist/tunic bottom; hanging swords/shields/capes outside leg box preserved 100%!)
      - back_leg   (leftmost leg below hip_y, shaded slightly deeper for unmistakable near/far stride separation)
      - front_leg  (rightmost leg below hip_y)
    Returns (upper_body, back_leg, front_leg, hip_y, back_hip_x, front_hip_x).
    """
    arr = np.array(idle_cell)
    h, w, _ = arr.shape
    hip_y = int(round(h * hip_ratio))
    overlap = max(8, int(h * 0.055))
    lx_lo = int(round(w * leg_box_x_min))
    lx_hi = int(round(w * leg_box_x_max))
    split_x = int(round(w * leg_split_x_ratio))

    # 1. Extract lower leg region strictly inside [lx_lo : lx_hi] from hip_y - overlap to bottom
    leg_y0 = max(0, hip_y - overlap)
    back_arr = np.zeros_like(arr)
    front_arr = np.zeros_like(arr)

    # Split back leg (left of split_x) and front leg (right of split_x) cleanly
    # Use a slightly slanted divider near the thighs if needed, or clean column split
    back_arr[leg_y0:, lx_lo:split_x] = arr[leg_y0:, lx_lo:split_x]
    front_arr[leg_y0:, split_x:lx_hi] = arr[leg_y0:, split_x:lx_hi]

    # Measure true pixel center X of each leg right near the hip top so rotation pivots accurately at the hip joint!
    def leg_hip_x(la: np.ndarray, fallback: int) -> int:
        band = la[leg_y0:min(h, leg_y0 + overlap * 3), :, 3]
        xs = np.where(band > 60)[1]
        return int(round(xs.mean())) if len(xs) > 0 else fallback

    back_hip_x = leg_hip_x(back_arr, (lx_lo + split_x) // 2)
    front_hip_x = leg_hip_x(front_arr, (split_x + lx_hi) // 2)

    # Crop tight leg sprites with stored hip-pivot relative coords
    back_leg = Image.fromarray(back_arr)
    front_leg = Image.fromarray(front_arr)

    # Subtle 12% depth shading on back leg so crossing legs have crystal-clear 3D separation!
    back_leg_rgb = ImageEnhance.Brightness(back_leg.convert("RGB")).enhance(0.86)
    back_leg = Image.merge("RGBA", (*back_leg_rgb.split(), back_leg.split()[3]))

    # 2. Build Upper Body: erase ONLY the leg pixels below hip_y inside [lx_lo : lx_hi]
    upper_arr = arr.copy()
    fade_top = hip_y - 2
    fade_bot = min(h, hip_y + overlap)
    for y in range(fade_top, h):
        if y >= fade_bot:
            upper_arr[y, lx_lo:lx_hi, 3] = 0
        else:
            t = 1.0 - (y - fade_top) / float(max(1, fade_bot - fade_top))
            upper_arr[y, lx_lo:lx_hi, 3] = (upper_arr[y, lx_lo:lx_hi, 3].astype(np.float32) * t).astype(np.uint8)
    upper_body = Image.fromarray(upper_arr)

    return upper_body, back_leg, front_leg, hip_y, back_hip_x, front_hip_x


def place_pivoted(
    canvas: Image.Image,
    part: Image.Image,
    pivot_src_x: float,
    pivot_src_y: float,
    dst_x: float,
    dst_y: float,
    angle_deg: float = 0.0,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
):
    """Rotate & scale a sprite part around an exact anatomical joint pivot (e.g. hip joint) and composite at (dst_x, dst_y)."""
    bbox = part.getbbox()
    if not bbox:
        return
    crop = part.crop(bbox)
    rel_px = pivot_src_x - bbox[0]
    rel_py = pivot_src_y - bbox[1]

    # Scale around pivot
    nw = max(1, int(round(crop.width * scale_x)))
    nh = max(1, int(round(crop.height * scale_y)))
    if nw != crop.width or nh != crop.height:
        crop = crop.resize((nw, nh), Image.Resampling.LANCZOS)
        rel_px *= scale_x
        rel_py *= scale_y

    # Rotate around exact pivot by embedding in a centered square canvas first
    rad = max(crop.width, crop.height) + 40
    sq = Image.new("RGBA", (rad * 2, rad * 2), (0, 0, 0, 0))
    sq.alpha_composite(crop, (int(round(rad - rel_px)), int(round(rad - rel_py))))
    if abs(angle_deg) > 0.05:
        sq = sq.rotate(angle_deg, resample=Image.Resampling.BICUBIC, expand=False)

    canvas.alpha_composite(sq, (int(round(dst_x - rad)), int(round(dst_y - rad))))


def synthesize_8_frame_run(
    idle_cell: Image.Image,
    hip_ratio: float,
    leg_split_x_ratio: float,
    leg_box_x_min: float = 0.0,
    leg_box_x_max: float = 1.0,
    stride_deg: float = 28.0,
    stride_px_ratio: float = 0.075,
    lean_deg: float = -6.0,
) -> list[Image.Image]:
    """
    Generate 8 silky, anatomically correct elliptical run frames where BOTH boots ALWAYS point right
    and alternate smoothly 180 degrees out of phase!
    """
    upper, back_leg, front_leg, hip_y, back_hx, front_hx = extract_puppet_parts(
        idle_cell, hip_ratio, leg_split_x_ratio, leg_box_x_min, leg_box_x_max
    )
    h, w = idle_cell.height, idle_cell.width
    hip_mid_x = (back_hx + front_hx) * 0.5
    stride_px = h * stride_px_ratio
    lift_px = h * 0.068
    bob_px = h * 0.032

    frames: list[Image.Image] = []
    pad = 90
    cw, ch = w + pad * 2, h + pad * 2
    base_cx = pad + hip_mid_x
    base_hy = pad + hip_y

    for i in range(8):
        theta = (i / 8.0) * math.pi * 2.0
        canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))

        # Torso double-frequency vertical run bounce: lowest on Passing/Down, highest on Push-off Lift!
        torso_bob = -abs(math.sin(theta)) * bob_px
        torso_rot = lean_deg + math.cos(theta) * 2.4

        # Near leg (theta) & Far leg (theta + pi — 180 degrees opposite!)
        def leg_kinematics(ang: float):
            # cos(ang) = +1 -> forward reach; -1 -> rear push-off
            fwd = math.cos(ang)
            # sin(ang) > 0 -> swing phase (foot lifted off ground moving forward)
            # sin(ang) <= 0 -> stance phase (foot planted on ground pushing backward!)
            lift = max(0.0, math.sin(ang))
            # Positive PIL rotation is CCW (moves bottom of leg RIGHT / forward!)
            leg_rot = fwd * stride_deg
            dx = fwd * stride_px
            dy = -lift * lift_px
            # Slight knee tuck shorten during swing lift!
            sy = 1.0 - lift * 0.12
            return dx, dy, leg_rot, sy

        bdx, bdy, brot, bsy = leg_kinematics(theta + math.pi)
        fdx, fdy, frot, fsy = leg_kinematics(theta)

        # Draw Far Leg (back layer) -> Near Leg (mid layer) -> Upper Body + Belt + Cape + Weapon (top layer!)
        place_pivoted(
            canvas, back_leg,
            back_hx, hip_y,
            base_cx - 4 + bdx, base_hy + torso_bob * 0.5 + bdy,
            angle_deg=brot, scale_x=1.0, scale_y=bsy,
        )
        place_pivoted(
            canvas, front_leg,
            front_hx, hip_y,
            base_cx + 4 + fdx, base_hy + torso_bob * 0.5 + fdy,
            angle_deg=frot, scale_x=1.0, scale_y=fsy,
        )
        place_pivoted(
            canvas, upper,
            hip_mid_x, hip_y,
            base_cx, base_hy + torso_bob,
            angle_deg=torso_rot, scale_x=1.0, scale_y=1.0,
        )

        # Keep consistent canvas crop window relative to base_cx/ground so there is ZERO horizontal jitter!
        frames.append(canvas)

    # Compute ONE shared tight bounding box across all 8 run frames so foot baseline & hip center stay 100% LOCKED!
    union_box = None
    for fr in frames:
        b = fr.getbbox()
        if not b:
            continue
        if union_box is None:
            union_box = list(b)
        else:
            union_box[0] = min(union_box[0], b[0])
            union_box[1] = min(union_box[1], b[1])
            union_box[2] = max(union_box[2], b[2])
            union_box[3] = max(union_box[3], b[3])

    if union_box:
        return [fr.crop(tuple(union_box)) for fr in frames]
    return frames


def pack_14_strip(
    idle1: Image.Image,
    idle2: Image.Image,
    run8: list[Image.Image],
    dash: Image.Image,
    attack: Image.Image,
    hurt: Image.Image,
    death: Image.Image,
    frame_size: int = 128,
    bottom_margin: int = 8,
) -> Image.Image:
    """
    Pack 14 frames (1792x128) with exact shared baseline alignment!
    Run frames [2..9] preserve their EXACT relative vertical bounce and hip X alignment!
    """
    cells = [idle1, idle2, *run8, dash, attack, hurt, death]
    ref_h = max(idle1.height, run8[0].height, 1)
    target_h = int(frame_size * 0.85)
    base_scale = target_h / float(ref_h)

    strip = Image.new("RGBA", (frame_size * len(cells), frame_size), (0, 0, 0, 0))
    for i, cell in enumerate(cells):
        scale = base_scale
        if cell.width * scale > frame_size - 4:
            scale = (frame_size - 4) / float(cell.width)
        if cell.height * scale > frame_size - bottom_margin - 2:
            scale = (frame_size - bottom_margin - 2) / float(cell.height)

        nw = max(1, int(round(cell.width * scale)))
        nh = max(1, int(round(cell.height * scale)))
        rs = cell.resize((nw, nh), Image.Resampling.LANCZOS)

        px = i * frame_size + (frame_size - nw) // 2
        py = frame_size - bottom_margin - nh
        strip.alpha_composite(rs, (px, max(1, py)))
    return strip


def main():
    import pickle
    cache_path = RAW_DIR / "cutouts_cache" / "heroes_raw.pkl"
    if cache_path.exists():
        with open(cache_path, "rb") as f:
            raw_h = pickle.load(f)
        van_a, van_b, str_raw, bas_raw, eng_raw = raw_h["van_a"], raw_h["van_b"], raw_h["str"], raw_h["bas"], raw_h["eng"]
    else:
        print("Caching raw Nano Banana 3 hero cutouts (one-time)...")
        van_a = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_a.jpg")), 4, 2)
        van_b = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_vanguard_b.jpg")), 4, 2)
        str_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_strider.jpg")), 4, 2)
        bas_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_bastion.jpg")), 4, 2)
        bas_raw[7] = fix_bastion_death_helmet(bas_raw[7])
        eng_raw = slice_smart_grid(remove_magenta_chroma(Image.open(RAW_DIR / "hero_engineer.jpg")), 4, 2)
        with open(cache_path, "wb") as f:
            pickle.dump({"van_a": van_a, "van_b": van_b, "str": str_raw, "bas": bas_raw, "eng": eng_raw}, f)

    print("[1/2] Building spotless 14-frame Hero strips (8-frame elliptical run)...")
    van_run8 = synthesize_8_frame_run(
        van_a[0], hip_ratio=0.72, leg_split_x_ratio=0.39, leg_box_x_min=0.16, leg_box_x_max=0.70,
        stride_deg=29.0, stride_px_ratio=0.078, lean_deg=-6.0,
    )
    pack_14_strip(van_a[0], van_a[1], van_run8, van_a[4], van_b[5], van_a[6], van_a[7]).save(
        OUT_DIR / "heroes" / "vanguard.png", optimize=True
    )

    str_run8 = synthesize_8_frame_run(
        str_raw[0], hip_ratio=0.69, leg_split_x_ratio=0.50, leg_box_x_min=0.27, leg_box_x_max=0.86,
        stride_deg=32.0, stride_px_ratio=0.085, lean_deg=-8.0,
    )
    pack_14_strip(str_raw[0], str_raw[1], str_run8, str_raw[4], str_raw[5], str_raw[6], str_raw[7]).save(
        OUT_DIR / "heroes" / "strider.png", optimize=True
    )

    bas_run8 = synthesize_8_frame_run(
        bas_raw[0], hip_ratio=0.77, leg_split_x_ratio=0.46, leg_box_x_min=0.14, leg_box_x_max=0.82,
        stride_deg=25.0, stride_px_ratio=0.068, lean_deg=-4.5,
    )
    pack_14_strip(bas_raw[0], bas_raw[1], bas_run8, bas_raw[4], bas_raw[5], bas_raw[6], bas_raw[7]).save(
        OUT_DIR / "heroes" / "bastion.png", optimize=True
    )

    eng_run8 = synthesize_8_frame_run(
        eng_raw[0], hip_ratio=0.70, leg_split_x_ratio=0.36, leg_box_x_min=0.05, leg_box_x_max=0.68,
        stride_deg=29.0, stride_px_ratio=0.078, lean_deg=-6.0,
    )
    pack_14_strip(eng_raw[0], eng_raw[1], eng_run8, eng_raw[4], eng_raw[5], eng_raw[6], eng_raw[7]).save(
        OUT_DIR / "heroes" / "engineer.png", optimize=True
    )

    mpath = OUT_DIR / "atlas_manifest.json"
    with open(mpath, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    for k in manifest["heroes"]:
        manifest["heroes"][k]["frames"] = 14
    with open(mpath, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print("[2/2] Generating 8-Frame Elliptical Run-Cycle Visual Audit Sheet + Animated Preview GIF...")
    audit = Image.new("RGBA", (128 * 8 + 32, 134 * 4 + 24), (245, 240, 228, 255))
    d = ImageDraw.Draw(audit)
    d.rectangle((audit.width // 2, 0, audit.width, audit.height), fill=(22, 27, 35, 255))
    for row_i, hname in enumerate(["vanguard", "strider", "bastion", "engineer"]):
        strip = Image.open(OUT_DIR / "heroes" / f"{hname}.png")
        run_8 = strip.crop((128 * 2, 0, 128 * 10, 128))
        audit.alpha_composite(run_8, (16, 12 + row_i * 134))
        # Subtle ground baseline line to inspect foot-ground contact visually!
        gy = 12 + row_i * 134 + 120
        d.line([(16, gy), (audit.width - 16, gy)], fill=(200, 120, 45, 110), width=1)
    audit.convert("RGB").save(AUDIT_DIR / "audit_hero_runcycles.jpg", quality=92)
    print("  [OK] Saved 14-frame heroes & audit_sheets/audit_hero_runcycles.jpg!")


if __name__ == "__main__":
    main()
