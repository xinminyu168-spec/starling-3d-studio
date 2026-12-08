"""
Blender 5.3.0 procedural studio builder for `three-snowy-river` (Solitary Angler on Snowy River).
Generates:
  1. 5 tileable 512px WebP PBR texture sets (`color.webp`, `normal.webp`, `arm.webp`) under
     `public/assets/three-snowy-river/textures/`
  2. Draco-compressed `public/assets/three-snowy-river/scene.glb` with sculpted organic geometry,
     clean UVs, baked hemisphere Ambient Occlusion + cavity curvature vertex colors (`COLOR_0`),
     and exact named animation/interaction pivots (`SpruceTree_0..6`, `SpruceTree_0..6_Upper`,
     `CottageGroup`, `JettyGroup`, `StoneLanternGroup`, `SkiffGroup`, `Skiff_LanternPivot`,
     `UndercutCliffBoulders`, `DanglingCutawayRoots`, `SubmergedRiverbedStones`).

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python studio/three-snowy-river/build.py
"""

from __future__ import annotations

import math
import os
import subprocess
import sys
import tempfile

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
STUDIO_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if STUDIO_DIR not in sys.path:
    sys.path.insert(0, STUDIO_DIR)

from _shared_botanicals import (
    generate_lacy_fern_atlas,
    generate_pine_bough_atlas,
)

OUT_ASSETS_DIR = os.path.join(REPO_ROOT, "public", "assets", "three-snowy-river")
OUT_TEX_DIR = os.path.join(OUT_ASSETS_DIR, "textures")
OUT_GLB = os.path.join(OUT_ASSETS_DIR, "scene.glb")

# Exact mirror of src/scenes/three-snowy-river/geometry.ts constants
WATER_Y = 0.0
SLAB_HALF_X = 6.3
SLAB_HALF_Z = 6.1
SLAB_CENTER_Z = 1.7
SLAB_CORNER_R = 0.06
SLAB_BOTTOM_Y = -2.55


# ---------------------------------------------------------------------------
# Deterministic Terrain / Shoreline Functions (matching TypeScript 1:1)
# ---------------------------------------------------------------------------
def hash3(x: float, y: float, z: float) -> float:
    s = math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123
    return s - math.floor(s)


def noise2d(x: float, z: float) -> float:
    ix = math.floor(x)
    iz = math.floor(z)
    fx = x - ix
    fz = z - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uz = fz * fz * (3.0 - 2.0 * fz)
    a = hash3(ix, 0.0, iz)
    b = hash3(ix + 1.0, 0.0, iz)
    c = hash3(ix, 0.0, iz + 1.0)
    d = hash3(ix + 1.0, 0.0, iz + 1.0)
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz


def fbm2d(x: float, z: float, octaves: int = 4) -> float:
    total = 0.0
    amp = 0.5
    freq = 1.0
    norm = 0.0
    for _ in range(octaves):
        total += noise2d(x * freq, z * freq) * amp
        norm += amp
        freq *= 2.04
        amp *= 0.49
    return total / norm


def noise3d(x: float, y: float, z: float) -> float:
    ix, iy, iz = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - ix, y - iy, z - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    uz = fz * fz * (3.0 - 2.0 * fz)
    n000 = hash3(ix, iy, iz)
    n100 = hash3(ix + 1, iy, iz)
    n010 = hash3(ix, iy + 1, iz)
    n110 = hash3(ix + 1, iy + 1, iz)
    n001 = hash3(ix, iy, iz + 1)
    n101 = hash3(ix + 1, iy, iz + 1)
    n011 = hash3(ix, iy + 1, iz + 1)
    n111 = hash3(ix + 1, iy + 1, iz + 1)
    nx00 = n000 + (n100 - n000) * ux
    nx10 = n010 + (n110 - n010) * ux
    nx01 = n001 + (n101 - n001) * ux
    nx11 = n011 + (n111 - n011) * ux
    nxy0 = nx00 + (nx10 - nx00) * uy
    nxy1 = nx01 + (nx11 - nx01) * uy
    return nxy0 + (nxy1 - nxy0) * uz


def fbm3d(x: float, y: float, z: float, octaves: int = 4) -> float:
    total = 0.0
    amp = 0.5
    freq = 1.0
    norm = 0.0
    for _ in range(octaves):
        total += noise3d(x * freq, y * freq, z * freq) * amp
        norm += amp
        freq *= 2.03
        amp *= 0.49
    return total / norm


def ridged3d(x: float, y: float, z: float, octaves: int = 4) -> float:
    total = 0.0
    amp = 0.5
    freq = 1.0
    norm = 0.0
    for _ in range(octaves):
        n = 1.0 - abs(noise3d(x * freq, y * freq, z * freq) * 2.0 - 1.0)
        total += n * n * amp
        norm += amp
        freq *= 2.08
        amp *= 0.48
    return total / norm


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def slab_signed_distance(x: float, z: float) -> float:
    cz = z - SLAB_CENTER_Z
    qx = abs(x) - (SLAB_HALF_X - SLAB_CORNER_R)
    qz = abs(cz) - (SLAB_HALF_Z - SLAB_CORNER_R)
    out_d = math.hypot(max(qx, 0.0), max(qz, 0.0))
    in_d = min(max(qx, qz), 0.0)
    return out_d + in_d - SLAB_CORNER_R


def cove_shoreline_z(x: float) -> float:
    left_prom = 2.05 * smoothstep(0.4, -3.6, x)
    right_cove = -1.25 * smoothstep(-1.5, 4.2, x)
    bend = math.sin(x * 0.58 + 0.4) * 0.34 + math.cos(x * 1.15) * 0.14
    return left_prom + right_cove + bend


def sample_terrain_height(x: float, z: float) -> float:
    shore_z = cove_shoreline_z(x)
    dist_inland = shore_z - z
    # Deepened 2.10m crystal-clear optical quarry-cove basin for dramatic glass cutaway water walls!
    deep_basin = smoothstep(-0.18, -2.65, dist_inland) * 1.68
    bank_blend = smoothstep(-0.78, 0.68, dist_inland)
    base_elev = -0.40 - deep_basin + bank_blend * (0.72 + deep_basin)
    rear_ridge = smoothstep(0.7, 4.1, dist_inland) * 0.96
    left_knoll = smoothstep(2.4, 5.8, -x) * smoothstep(-1.5, 2.5, dist_inland) * 0.42
    drift = (fbm2d(x * 0.42 + 3.1, z * 0.42 - 1.7, 4) - 0.5) * 0.24 * bank_blend
    micro = (fbm2d(x * 1.45 - 2.3, z * 1.45 + 4.1, 3) - 0.5) * 0.055 * bank_blend
    # Subtle natural underwater rockbed terraces so caustics dance over contoured topography!
    bed_relief = (fbm2d(x * 0.72 - 1.4, z * 0.72 + 2.6, 3) - 0.5) * 0.28 * (1.0 - bank_blend)
    shelter_flat = 1.0 - smoothstep(0.4, 1.5, math.hypot(x + 3.85, z + 1.85)) * 0.45
    landing_flat = 1.0 - smoothstep(0.4, 1.3, math.hypot(x + 1.9, z - 0.05)) * 0.35
    return base_elev + (rear_ridge + left_knoll + drift) * shelter_flat * landing_flat + micro + bed_relief


def sample_slab_perimeter(segments: int = 180, inset: float = 0.0) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(segments):
        theta = (i / segments) * math.pi * 2.0
        dx, dz = math.cos(theta), math.sin(theta)
        lo, hi = 1.0, 11.5
        for _ in range(18):
            mid = (lo + hi) * 0.5
            if slab_signed_distance(dx * mid, SLAB_CENTER_Z + dz * mid) < -inset:
                lo = mid
            else:
                hi = mid
        r = (lo + hi) * 0.5
        pts.append((dx * r, SLAB_CENTER_Z + dz * r))
    return pts


# Coordinate bridge: Three.js (x, y_up, z_front) -> Blender (x, -z_front, y_up)
# Blender's glTF exporter with export_yup=True maps Blender (x, y, z) -> Three.js (x, z, -y),
# so to_bl(tx, ty, tz) lands at EXACTLY (tx, ty, tz) in Three.js!
def to_bl(tx: float, ty: float, tz: float) -> Vector:
    return Vector((tx, -tz, ty))


def mat_three_to_bl(tx: float, ty: float, tz: float, ry: float = 0.0, rx: float = 0.0, rz: float = 0.0) -> Matrix:
    """Build Blender world transform matching Three.js position (tx,ty,tz) and Euler XYZ(rx,ry,rz)."""
    # Three.js +Y rotation == Blender +Z rotation; Three.js +X == Blender +X; Three.js +Z == Blender -Y
    loc = Matrix.Translation(to_bl(tx, ty, tz))
    rot = Euler((rx, -rz, ry), "XYZ").to_matrix().to_4x4()
    return loc @ rot


# ---------------------------------------------------------------------------
# Phase 1A: Crisp 512px Tileable WebP PBR Texture Sets (NumPy + cwebp)
# ---------------------------------------------------------------------------
def _tile_noise_2d(u: np.ndarray, v: np.ndarray, px: int, py: int, seed: float) -> np.ndarray:
    x = u * px
    y = v * py
    ix = np.floor(x).astype(np.int32)
    iy = np.floor(y).astype(np.int32)
    fx = x - ix
    fy = y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)

    x0 = np.mod(ix, px)
    x1 = np.mod(x0 + 1, px)
    y0 = np.mod(iy, py)
    y1 = np.mod(y0 + 1, py)

    def h2(a: np.ndarray, b: np.ndarray) -> np.ndarray:
        s = np.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453123
        return s - np.floor(s)

    a = h2(x0, y0)
    b = h2(x1, y0)
    c = h2(x0, y1)
    d = h2(x1, y1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def _tile_fbm(u: np.ndarray, v: np.ndarray, px: int, py: int, octaves: int = 4, seed: float = 1.0) -> np.ndarray:
    acc = np.zeros_like(u)
    amp = 0.5
    norm = 0.0
    for i in range(octaves):
        acc += _tile_noise_2d(u, v, px * (2**i), py * (2**i), seed + i * 13.7) * amp
        norm += amp
        amp *= 0.5
    return acc / norm


def _save_rgb_webp(rgb_f: np.ndarray, out_path: str, quality: int = 84) -> None:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    h, w, _ = rgb_f.shape
    img = bpy.data.images.new("_tmp_pbr", width=w, height=h, alpha=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(rgb_f, 0.0, 1.0)
    # Blender image pixels are bottom-up
    img.pixels.foreach_set(rgba[::-1].ravel())
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_png = tf.name
    try:
        img.filepath_raw = tmp_png
        img.file_format = "PNG"
        img.save()
        subprocess.run(
            ["cwebp", "-quiet", "-q", str(quality), tmp_png, "-o", out_path],
            check=True,
        )
    finally:
        bpy.data.images.remove(img)
        if os.path.exists(tmp_png):
            os.remove(tmp_png)


def _height_to_normal(height: np.ndarray, strength: float) -> np.ndarray:
    tl = np.roll(np.roll(height, 1, axis=0), 1, axis=1)
    t = np.roll(height, 1, axis=0)
    tr = np.roll(np.roll(height, 1, axis=0), -1, axis=1)
    l = np.roll(height, 1, axis=1)
    r = np.roll(height, -1, axis=1)
    bl = np.roll(np.roll(height, -1, axis=0), 1, axis=1)
    b = np.roll(height, -1, axis=0)
    br = np.roll(np.roll(height, -1, axis=0), -1, axis=1)

    dx = (tr + 2.0 * r + br - (tl + 2.0 * l + bl)) * strength
    dy = (bl + 2.0 * b + br - (tl + 2.0 * t + tr)) * strength
    dz = np.ones_like(dx)
    inv = 1.0 / np.sqrt(dx * dx + dy * dy + dz * dz)
    nx = (-dx * inv) * 0.5 + 0.5
    ny = (-dy * inv) * 0.5 + 0.5
    nz = (dz * inv) * 0.5 + 0.5
    return np.stack([nx, ny, nz], axis=-1)


def _save_rgba_webp(rgba_f: np.ndarray, out_path: str, quality: int = 88) -> None:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    h, w, _ = rgba_f.shape
    img = bpy.data.images.new("_tmp_rgba", width=w, height=h, alpha=True)
    rgba = np.clip(rgba_f, 0.0, 1.0).astype(np.float32)
    img.pixels.foreach_set(rgba[::-1].ravel())
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_png = tf.name
    try:
        img.filepath_raw = tmp_png
        img.file_format = "PNG"
        img.save()
        subprocess.run(
            ["cwebp", "-quiet", "-q", str(quality), "-alpha_q", "95", tmp_png, "-o", out_path],
            check=True,
        )
    finally:
        bpy.data.images.remove(img)
        if os.path.exists(tmp_png):
            os.remove(tmp_png)


def _draw_segment_mask(
    xx: np.ndarray,
    yy: np.ndarray,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    r0: float,
    r1: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Vectorized capsule distance mask + axial t in [0, 1] for crisp botanical needles & fern pinnae."""
    vx = x1 - x0
    vy = y1 - y0
    l2 = max(1e-8, vx * vx + vy * vy)
    t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / l2, 0.0, 1.0)
    px = x0 + vx * t
    py = y0 + vy * t
    dist = np.hypot(xx - px, yy - py)
    rad = r0 + (r1 - r0) * t
    cov = np.clip((rad - dist) / np.maximum(0.0022, rad * 0.35), 0.0, 1.0)
    return cov, t


def _draw_leaf_lobe_mask(
    xx: np.ndarray,
    yy: np.ndarray,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    max_width: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Vectorized botanical teardrop/lanceolate leaflet blade mask for lush fern pinnules."""
    vx = x1 - x0
    vy = y1 - y0
    l2 = max(1e-8, vx * vx + vy * vy)
    t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / l2, 0.0, 1.0)
    px = x0 + vx * t
    py = y0 + vy * t
    dist = np.hypot(xx - px, yy - py)
    # Organic leaflet width profile: swells smoothly near base, tapers sharply to pointed tip
    profile = np.sin(np.power(np.clip(t, 0.0, 1.0), 0.72) * math.pi)
    rad = max_width * (0.14 + 0.86 * profile)
    cov = np.clip((rad - dist) / np.maximum(0.0028, rad * 0.25), 0.0, 1.0)
    return cov, t


def generate_botanical_alpha_atlases() -> None:
    """Generates plush, photographic 512px RGBA alpha-cutout pine bough & lacy woodland fern sprites!"""
    print("[textures] Generating lush photographic RGBA pine bough & lacy fern atlases...")
    generate_pine_bough_atlas(OUT_TEX_DIR, 512)
    generate_lacy_fern_atlas(OUT_TEX_DIR, 512)


def generate_webp_pbr_textures() -> None:
    print("[textures] Generating 5 crisp 1024px WebP PBR texture sets...")
    size = 1024
    lin = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)
    u, v = np.meshgrid(lin, lin)

    # 1. Fractured Snow-Granite Boulders & Carved Stone Lantern
    n_macro = _tile_fbm(u, v, 6, 6, 4, 1.7)
    n_fine = _tile_fbm(u, v, 24, 24, 3, 7.3)
    n_speck = _tile_noise_2d(u, v, 96, 96, 19.1)
    crack = np.clip(1.0 - np.abs(_tile_fbm(u, v, 8, 8, 3, 31.4) * 2.0 - 1.0) * 6.5, 0.0, 1.0)
    moss = np.clip((_tile_fbm(u, v, 10, 10, 3, 55.2) - 0.58) * 3.8, 0.0, 1.0) * crack
    lum = (0.32 + n_macro * 0.24 + n_fine * 0.12 + (n_speck - 0.5) * 0.1) * (1.0 - crack * 0.34)
    col = np.stack([lum * 0.96, lum * 0.99, lum * 1.05], axis=-1)
    col[:, :, 0] = col[:, :, 0] * (1.0 - moss * 0.55) + moss * 0.08
    col[:, :, 1] = col[:, :, 1] * (1.0 - moss * 0.3) + moss * 0.18
    col[:, :, 2] = col[:, :, 2] * (1.0 - moss * 0.55) + moss * 0.09
    h = np.clip(0.5 + (n_macro - 0.5) * 0.45 + (n_fine - 0.5) * 0.28 - crack * 0.35, 0.0, 1.0)
    arm = np.stack([np.clip(1.0 - crack * 0.55, 0.25, 1.0), np.clip(0.84 - n_speck * 0.14 + crack * 0.1, 0.45, 0.98), np.full_like(u, 0.04)], axis=-1)
    _save_rgb_webp(col, os.path.join(OUT_TEX_DIR, "granite", "color.webp"), 84)
    _save_rgb_webp(_height_to_normal(h, 4.6), os.path.join(OUT_TEX_DIR, "granite", "normal.webp"), 86)
    _save_rgb_webp(arm, os.path.join(OUT_TEX_DIR, "granite", "arm.webp"), 82)

    # 2. Aged Dark Jiangnan Cedar Cottage & Clinker Skiff Planks
    plank_idx = np.floor(v * 8.0)
    plank_v = np.mod(v * 8.0, 1.0)
    seam = np.clip(1.0 - np.minimum(plank_v, 1.0 - plank_v) / 0.045, 0.0, 1.0)
    plank_var = np.sin(plank_idx * 17.3 + 2.1) * 0.5 + 0.5
    grain = _tile_fbm(u, v + plank_var * 0.25, 6, 48, 4, 11.2)
    rings = np.sin((v * 26.0 + grain * 5.2) * math.pi) * 0.5 + 0.5
    weather = _tile_fbm(u, v, 8, 8, 3, 27.5)
    base = (0.58 + plank_var * 0.24 + rings * 0.16 + grain * 0.18) * (1.0 - seam * 0.72) * (0.84 + weather * 0.26)
    col = np.stack([base * 0.44, base * 0.29, base * 0.18], axis=-1)
    h = np.clip(0.55 + rings * 0.14 + grain * 0.18 - seam * 0.55, 0.0, 1.0)
    arm = np.stack([np.clip(1.0 - seam * 0.75, 0.18, 1.0), np.clip(0.76 - rings * 0.12 + seam * 0.18, 0.35, 0.96), np.full_like(u, 0.03)], axis=-1)
    _save_rgb_webp(col, os.path.join(OUT_TEX_DIR, "cedar", "color.webp"), 84)
    _save_rgb_webp(_height_to_normal(h, 4.2), os.path.join(OUT_TEX_DIR, "cedar", "normal.webp"), 86)
    _save_rgb_webp(arm, os.path.join(OUT_TEX_DIR, "cedar", "arm.webp"), 82)

    # 3. Jiangnan Dark Clay Roof Tiles (黛瓦)
    col_p = np.mod(u * 12.0, 1.0)
    arch = np.sin(col_p * math.pi)
    trough = np.where((col_p < 0.07) | (col_p > 0.93), 0.15, 1.0)
    row_p = np.mod(v * 8.0, 1.0)
    lap = np.minimum(1.0, row_p / 0.09)
    w_tile = _tile_fbm(u, v, 10, 10, 3, 41.8)
    lum = (0.28 + arch * 0.22 + w_tile * 0.15) * (0.45 + 0.55 * lap) * (0.58 + 0.42 * trough)
    col = np.stack([lum * 0.42, lum * 0.47, lum * 0.55], axis=-1)
    h = np.clip(arch * 0.56 * trough + lap * 0.28 + w_tile * 0.12, 0.0, 1.0)
    arm = np.stack([np.clip(0.45 + trough * 0.35 + lap * 0.2, 0.2, 1.0), np.clip(0.84 - arch * 0.12, 0.55, 0.96), np.full_like(u, 0.04)], axis=-1)
    _save_rgb_webp(col, os.path.join(OUT_TEX_DIR, "clay-tile", "color.webp"), 84)
    _save_rgb_webp(_height_to_normal(h, 4.8), os.path.join(OUT_TEX_DIR, "clay-tile", "normal.webp"), 86)
    _save_rgb_webp(arm, os.path.join(OUT_TEX_DIR, "clay-tile", "arm.webp"), 82)

    # 4. Riverbank Organic Soil / Humus / Clay-Loam Strata
    warp = (_tile_fbm(u, v, 4, 4, 3, 63.1) - 0.5) * 0.14
    strata = np.sin((v + warp) * math.pi * 10.0) * 0.5 + 0.5
    crumb = _tile_fbm(u, v, 28, 28, 4, 71.4)
    grit = _tile_noise_2d(u, v, 88, 88, 83.2)
    pebble = np.clip((_tile_noise_2d(u, v, 18, 14, 91.5) - 0.76) * 4.5, 0.0, 1.0)
    shade = 0.68 + strata * 0.24 + (crumb - 0.5) * 0.32 + (grit - 0.5) * 0.12
    col = np.stack([
        shade * 0.42 * (1.0 - pebble * 0.2) + pebble * 0.46,
        shade * 0.31 * (1.0 - pebble * 0.12) + pebble * 0.43,
        shade * 0.23 * (1.0 - pebble * 0.04) + pebble * 0.40,
    ], axis=-1)
    h = np.clip(0.42 + crumb * 0.28 + strata * 0.12 + pebble * 0.26, 0.0, 1.0)
    arm = np.stack([np.clip(0.55 + crumb * 0.4, 0.25, 1.0), np.clip(0.94 - pebble * 0.32, 0.5, 0.98), np.full_like(u, 0.02)], axis=-1)
    _save_rgb_webp(col, os.path.join(OUT_TEX_DIR, "soil", "color.webp"), 82)
    _save_rgb_webp(_height_to_normal(h, 5.2), os.path.join(OUT_TEX_DIR, "soil", "normal.webp"), 84)
    _save_rgb_webp(arm, os.path.join(OUT_TEX_DIR, "soil", "arm.webp"), 80)

    # 5. Mossy Submerged Riverbed Stones & Dark Silt
    n_silt = _tile_fbm(u, v, 8, 8, 4, 102.3)
    n_peb = _tile_fbm(u, v, 22, 22, 3, 114.9)
    n_moss = np.clip((_tile_fbm(u, v, 12, 12, 3, 127.6) - 0.46) * 2.8, 0.0, 1.0)
    base = 0.22 + n_silt * 0.2 + n_peb * 0.16
    col = np.stack([
        base * 0.72 * (1.0 - n_moss * 0.45) + n_moss * 0.08,
        base * 0.94 * (1.0 - n_moss * 0.12) + n_moss * 0.22,
        base * 0.96 * (1.0 - n_moss * 0.48) + n_moss * 0.10,
    ], axis=-1)
    h = np.clip(0.4 + n_silt * 0.3 + n_peb * 0.3, 0.0, 1.0)
    arm = np.stack([np.clip(0.5 + n_peb * 0.45, 0.2, 1.0), np.clip(0.42 + n_moss * 0.36, 0.16, 0.88), np.full_like(u, 0.04)], axis=-1)
    _save_rgb_webp(col, os.path.join(OUT_TEX_DIR, "riverbed", "color.webp"), 82)
    _save_rgb_webp(_height_to_normal(h, 4.4), os.path.join(OUT_TEX_DIR, "riverbed", "normal.webp"), 84)
    _save_rgb_webp(arm, os.path.join(OUT_TEX_DIR, "riverbed", "arm.webp"), 80)


# ---------------------------------------------------------------------------
# Phase 1B: Blender Sculpted Mesh Utilities + Multi-Ray Vertex AO Baker
# ---------------------------------------------------------------------------
def get_or_create_material(name: str, base_color: tuple[float, float, float], roughness: float = 0.8, metallic: float = 0.0) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
            bsdf.inputs["Roughness"].default_value = roughness
            bsdf.inputs["Metallic"].default_value = metallic
    return mat


def bake_vertex_ao_and_cavity(bm: bmesh.types.BMesh, rays: int = 16, max_dist: float = 0.65, bias: float = 0.004) -> None:
    """Fast multi-ray hemisphere Ambient Occlusion + convex edge highlight baked into a single linear float_color layer."""
    bm.normal_update()
    bvh = BVHTree.FromBMesh(bm)
    # Remove any pre-existing byte color layers so ONLY one linear float_color attribute is exported as COLOR_0
    for stale in list(bm.loops.layers.color):
        bm.loops.layers.color.remove(stale)
    color_layer = bm.loops.layers.float_color.get("AO") or bm.loops.layers.float_color.new("AO")

    # Fibonacci hemisphere sample directions in local tangent frame
    dirs: list[tuple[float, float, float]] = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(rays):
        y = 0.14 + (i + 0.5) / rays * 0.84
        r = math.sqrt(max(0.0, 1.0 - y * y))
        phi = i * golden
        dirs.append((math.cos(phi) * r, math.sin(phi) * r, y))

    vert_ao: dict[int, float] = {}
    for v in bm.verts:
        n = v.normal
        if n.length < 1e-6:
            vert_ao[v.index] = 0.85
            continue
        n = n.normalized()
        up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        tx = up.cross(n).normalized()
        ty = n.cross(tx)

        origin = v.co + n * bias
        occluded = 0.0
        for dx, dy, dz in dirs:
            ray_dir = (tx * dx + ty * dy + n * dz).normalized()
            hit, _, _, dist = bvh.ray_cast(origin, ray_dir, max_dist)
            if hit is not None and dist < max_dist:
                occluded += 1.0 - (dist / max_dist) * 0.55

        ao = max(0.32, min(1.0, 1.0 - (occluded / rays) * 0.72))
        # Subtle curvature edge-brightening / crevice-darkening
        if v.link_edges:
            avg_dot = 0.0
            for e in v.link_edges:
                other = e.other_vert(v)
                delta = other.co - v.co
                if delta.length > 1e-6:
                    avg_dot += delta.normalized().dot(n)
            curv = avg_dot / len(v.link_edges)  # < 0 convex edge, > 0 concave crevice
            ao = max(0.28, min(1.06, ao - curv * 0.24))
        vert_ao[v.index] = ao

    for face in bm.faces:
        for loop in face.loops:
            c = min(1.0, vert_ao.get(loop.vert.index, 0.88))
            loop[color_layer] = (c, c, c, 1.0)


def assign_box_uv(bm: bmesh.types.BMesh, scale: float = 1.0) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            p = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (p.x * scale, p.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (p.y * scale, p.z * scale)
            else:
                loop[uv_layer].uv = (p.x * scale, p.z * scale)


def create_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    bake_ao: bool = True,
    ao_rays: int = 14,
    ao_dist: float = 0.6,
    auto_uv_scale: float | None = 1.0,
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if auto_uv_scale is not None:
        assign_box_uv(bm, auto_uv_scale)
    if bake_ao and len(bm.verts) > 0:
        bm.verts.index_update()
        bake_vertex_ao_and_cavity(bm, rays=ao_rays, max_dist=ao_dist)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    # Guarantee at most ONE vertex color attribute (`AO` -> COLOR_0) so glTF never emits duplicate COLOR_1!
    if bake_ao and len(mesh.color_attributes) > 0:
        keep_name = "AO" if "AO" in mesh.color_attributes else mesh.color_attributes[0].name
        for attr in list(mesh.color_attributes):
            if attr.name != keep_name:
                mesh.color_attributes.remove(attr)
        ao_attr = mesh.color_attributes[keep_name]
        mesh.color_attributes.active_color = ao_attr
        mesh.color_attributes.render_color_index = 0
    else:
        for attr in list(mesh.color_attributes):
            mesh.color_attributes.remove(attr)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def create_empty(name: str, matrix_world: Matrix | None = None, parent: bpy.types.Object | None = None) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    if matrix_world is not None:
        obj.matrix_local = matrix_world
    return obj


def add_tapered_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    r_start: float,
    r_end: float,
    sides: int = 7,
    knurl: float = 0.0,
    seed: float = 1.0,
    cap_end: bool = True,
    uv_v_scale: float = 1.0,
) -> None:
    if len(pts) < 2:
        return
    uv_layer = bm.loops.layers.uv.verify()
    rings: list[list[bmesh.types.BMVert]] = []
    n_pts = len(pts)
    prev_up = Vector((0.0, 0.0, 1.0))

    for i, p in enumerate(pts):
        t = i / (n_pts - 1)
        if i == 0:
            tang = (pts[1] - pts[0]).normalized()
        elif i == n_pts - 1:
            tang = (pts[-1] - pts[-2]).normalized()
        else:
            tang = (pts[i + 1] - pts[i - 1]).normalized()
        if tang.length < 1e-6:
            tang = Vector((0.0, 0.0, 1.0))

        side = tang.cross(prev_up)
        if side.length < 1e-5:
            alt = Vector((1.0, 0.0, 0.0)) if abs(tang.x) < 0.8 else Vector((0.0, 1.0, 0.0))
            side = tang.cross(alt)
        side.normalize()
        up = side.cross(tang).normalized()
        prev_up = up

        rad = r_start + (r_end - r_start) * (t**0.85)
        ring: list[bmesh.types.BMVert] = []
        for s in range(sides):
            ang = (s / sides) * math.pi * 2.0
            k = 1.0 + knurl * math.sin(ang * 3.0 + t * 9.0 + seed)
            offset = (side * math.cos(ang) + up * math.sin(ang)) * (rad * k)
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(n_pts - 1):
        v0 = (i / (n_pts - 1)) * uv_v_scale
        v1 = ((i + 1) / (n_pts - 1)) * uv_v_scale
        r0, r1 = rings[i], rings[i + 1]
        for s in range(sides):
            ns = (s + 1) % sides
            try:
                f = bm.faces.new((r0[s], r0[ns], r1[ns], r1[s]))
                u0, u1 = s / sides, (s + 1) / sides
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1, v0)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0, v1)
            except ValueError:
                pass
    if cap_end and len(rings[-1]) >= 3:
        try:
            bm.faces.new(rings[-1])
        except ValueError:
            pass


def add_sculpted_boulder(
    bm: bmesh.types.BMesh,
    center_three: tuple[float, float, float],
    rx: float,
    ry: float,
    rz: float,
    seed: float,
    subdiv: int = 3,
    undercut: float = 0.0,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=subdiv, radius=1.0)
    cut_yaw = hash3(seed, 9.1, 4.7) * math.pi * 2.0
    c1, s1 = math.cos(cut_yaw), math.sin(cut_yaw)
    c2, s2 = math.cos(cut_yaw + 1.18), math.sin(cut_yaw + 1.18)
    cx, cy, cz = center_three

    for v in tmp.verts:
        ux, uy, uz = v.co.x, v.co.z, -v.co.y  # Three.js local direction
        rot_x = ux * c1 - uz * s1
        rot_z = ux * s1 + uz * c1
        rot_x2 = ux * c2 - uz * s2

        # Sharp angular granite cleavage cuts + stepped horizontal mineral ledges
        cut1 = max(0.0, rot_x * 0.86 + uy * 0.42 - 0.22)
        cut2 = max(0.0, -rot_z * 0.82 + uy * 0.4 - 0.22)
        cut3 = max(0.0, -rot_x2 * 0.78 + uy * 0.34 - 0.25)
        flat_top = max(0.0, uy - 0.48) * 0.62
        # Optional undercut overhang near lower water edge
        under = max(0.0, -uy - 0.15) * undercut * (0.4 + 0.6 * max(0.0, uz))

        tx = (ux - cut1 * 0.56 * c1 + cut3 * 0.4 * c2) * rx * (1.0 - under * 0.45)
        ty = (uy - flat_top) * ry
        tz = (uz - cut2 * 0.54 * c1) * rz * (1.0 - under * 0.5)

        ridge = ridged3d(ux * 2.8 + seed, uy * 2.2 + seed * 0.4, uz * 2.8 - seed, 4) ** 1.6
        strata = fbm3d(ux * 1.6 - seed, uy * 3.6 + seed, uz * 1.6 + seed, 3)
        terrace = (math.floor(strata * 4.5) / 4.5) * 0.45 + strata * 0.55
        chip = ridged3d(ux * 6.0 + seed, uy * 6.0, uz * 6.0 - seed, 2) - 0.5

        sc = 0.68 + ridge * 0.44 + (terrace - 0.5) * 0.28 + chip * 0.13
        tx *= sc
        tz *= sc
        ty += (terrace - 0.5) * 0.18 + chip * 0.06
        if ty < -ry * 0.72:
            ty = -ry * 0.72

        v.co = to_bl(cx + tx, cy + ty, cz + tz)

    # Merge into target bmesh
    vert_map = [bm.verts.new(v.co) for v in tmp.verts]
    tmp.verts.index_update()
    for f in tmp.faces:
        try:
            bm.faces.new([vert_map[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()


def add_chiseled_cliff_block(
    bm: bmesh.types.BMesh,
    center_three: tuple[float, float, float],
    sx: float,
    sy: float,
    sz: float,
    yaw: float,
    seed: float,
) -> None:
    """Sculpts a chiseled stratified limestone/granite quarry cliff block with chipped beveled edges."""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.subdivide_edges(tmp, edges=list(tmp.edges), cuts=2, use_grid_fill=True)
    cx, cy, cz = center_three
    m_rot = mat_three_to_bl(cx, cy, cz, ry=yaw)

    for v in tmp.verts:
        lx, ly, lz = v.co.x * sx, v.co.z * sy, -v.co.y * sz
        # Angular mineral cleavage + horizontal sedimentary shelf steps
        n_coarse = fbm3d(lx * 1.8 + seed, ly * 2.6 - seed, lz * 1.8 + seed * 0.5, 3) - 0.5
        n_ridge = ridged3d(lx * 3.4 - seed, ly * 4.2 + seed, lz * 3.4, 2) - 0.5
        edge_chamfer = max(0.0, abs(v.co.x) + abs(v.co.y) + abs(v.co.z) - 1.15) * 0.14
        dx = n_coarse * sx * 0.22 + n_ridge * sx * 0.08 - math.copysign(edge_chamfer * sx, v.co.x)
        dy = n_coarse * sy * 0.16 + n_ridge * sy * 0.06
        dz = n_coarse * sz * 0.22 + n_ridge * sz * 0.08 - math.copysign(edge_chamfer * sz, -v.co.y)
        v.co = m_rot @ to_bl(lx + dx, ly + dy, lz + dz)

    vmap = [bm.verts.new(v.co) for v in tmp.verts]
    tmp.verts.index_update()
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()


def add_curved_frond_card(
    bm: bmesh.types.BMesh,
    origin_three: tuple[float, float, float],
    yaw: float,
    pitch: float,
    length: float,
    width: float,
    droop: float,
    roll: float = 0.0,
    segs: int = 5,
) -> None:
    """Adds a smoothly arched, V-creased botanical alpha-cutout frond card with clean UV (0..1, 0..1)."""
    uv_layer = bm.loops.layers.uv.verify()
    ox, oy, oz = origin_three
    cy_w, sy_w = math.cos(yaw), math.sin(yaw)
    dx, dz = sy_w, cy_w
    sx, sz = cy_w, -sy_w
    cr, sr = math.cos(roll), math.sin(roll)

    rows: list[tuple[bmesh.types.BMVert, bmesh.types.BMVert, bmesh.types.BMVert]] = []
    for s in range(segs + 1):
        t = s / segs
        d = t * length
        # Smooth upward arch then natural gravity droop toward tip
        y_arch = math.sin(pitch) * d + math.sin(t * math.pi) * length * 0.10 - droop * length * (t * t)
        cx = ox + dx * d
        cy = oy + y_arch
        cz = oz + dz * d
        half_w = width * 0.5
        v_crease = width * 0.055 * (1.0 - t * 0.5)
        # Apply roll around local frond spine
        off_l_h = -half_w * cr
        off_l_v = -half_w * sr - v_crease
        off_r_h = half_w * cr
        off_r_v = half_w * sr - v_crease

        vl = bm.verts.new(to_bl(cx + sx * off_l_h, cy + off_l_v, cz + sz * off_l_h))
        vm = bm.verts.new(to_bl(cx, cy + v_crease * 0.5, cz))
        vr = bm.verts.new(to_bl(cx + sx * off_r_h, cy + off_r_v, cz + sz * off_r_h))
        rows.append((vl, vm, vr))

    for s in range(segs):
        t0, t1 = s / segs, (s + 1) / segs
        l0, m0, r0 = rows[s]
        l1, m1, r1 = rows[s + 1]
        for quad, u0, u1 in (((l0, m0, m1, l1), 0.0, 0.5), ((m0, r0, r1, m1), 0.5, 1.0)):
            try:
                f = bm.faces.new(quad)
                f.loops[0][uv_layer].uv = (u0, t0)
                f.loops[1][uv_layer].uv = (u1, t0)
                f.loops[2][uv_layer].uv = (u1, t1)
                f.loops[3][uv_layer].uv = (u0, t1)
            except ValueError:
                pass


# ---------------------------------------------------------------------------
# 1. Geological Cove: Stratified Quarry Cliff Blocks, Boulders, Moss, Ferns,
#    260 Dangling Roots, Deep Submerged Riverbed Stones & Underwater Ferns!
# ---------------------------------------------------------------------------
def build_geological_cove(mats: dict[str, bpy.types.Material]) -> None:
    print("[geo] Sculpting stratified quarry cliff terraces, boulders, moss, ferns, 260 dangling roots & deep underwater world...")
    # 1a. Sculpted Shoreline Boulders + ~115 Chiseled Stratified Cliff Terrace Blocks (Quarry Pool fidelity!)
    bm_boulders = bmesh.new()
    boulder_specs = [
        (-4.35, 0.95, 0.78, 0.48, 0.68, 3.1, 0.48),
        (-3.45, 1.55, 0.70, 0.40, 0.58, 7.4, 0.52),
        (-2.25, 1.28, 0.52, 0.34, 0.46, 11.8, 0.42),
        (-4.85, -0.25, 0.88, 0.54, 0.74, 15.2, 0.38),
        (0.72, -1.35, 0.74, 0.42, 0.62, 19.6, 0.50),
        (3.35, -1.48, 0.80, 0.46, 0.64, 24.3, 0.46),
        (4.45, -1.18, 0.58, 0.36, 0.52, 28.7, 0.42),
        (-0.18, -0.88, 0.44, 0.28, 0.38, 33.1, 0.35),
        (-5.65, 2.15, 0.78, 0.58, 0.72, 37.5, 0.45),
        (5.45, -1.75, 0.72, 0.46, 0.62, 41.2, 0.44),
    ]
    for bx, bz, rx, ry, rz, seed, under in boulder_specs:
        by = sample_terrain_height(bx, bz) + ry * 0.16
        add_sculpted_boulder(bm_boulders, (bx, by, bz), rx, ry, rz, seed, subdiv=2, undercut=under)

    # Organic fractured shoreline rock ledges & stepped underwater shale shelves hugging the cove bank (ZERO blocky cubes!)
    for i in range(36):
        frac = i / 35.0
        tx = -5.92 + frac * 11.84
        sz_shore = cove_shoreline_z(tx)
        # Skip narrow corridor right at the jetty head so pier seats cleanly
        if -2.35 < tx < -1.15:
            continue
        h1 = hash3(i * 4.3, 1.7, 8.1)
        h2 = hash3(i * 7.9, 3.1, 2.5)
        h3 = hash3(i * 2.7, 6.5, 9.3)
        # Skip a few random spots so smooth snowy gravel beaches & mossy mud pockets breathe naturally
        if h1 < 0.16:
            continue
        # Upper organic eroded shoreline boulder/ledge
        z_up = sz_shore - 0.16 + (h1 - 0.5) * 0.52
        if slab_signed_distance(tx, z_up) < -0.20:
            y_up = sample_terrain_height(tx, z_up) - 0.05
            add_sculpted_boulder(
                bm_boulders,
                (tx, y_up, z_up),
                0.30 + h2 * 0.44,
                0.18 + h3 * 0.24,
                0.26 + h1 * 0.36,
                100.0 + i * 3.7,
                subdiv=2,
                undercut=0.35 + h2 * 0.25,
            )
        # Submerged organic stepped shelf boulder descending irregularly into deep basin (keep skiff mooring pocket open!)
        z_sub = sz_shore + 0.48 + h2 * 0.72
        if h3 > 0.28 and slab_signed_distance(tx, z_sub) < -0.24 and not (0.3 < tx < 3.5 and 0.3 < z_sub < 3.3):
            y_sub = sample_terrain_height(tx, z_sub) + 0.02
            add_sculpted_boulder(
                bm_boulders,
                (tx, y_sub, z_sub),
                0.34 + h3 * 0.48,
                0.22 + h1 * 0.30,
                0.30 + h2 * 0.40,
                200.0 + i * 5.1,
                subdiv=2,
                undercut=0.28,
            )

    # Left-side & rear organic rocky cliff outcrops framing the cottage & spruces (varied craggy boulders, not boxes!)
    cliff_outcrops = [
        (-5.78, -3.45, 0.88, 0.78, 0.82),
        (-5.82, -2.15, 0.82, 0.68, 0.86),
        (-5.75, -0.75, 0.76, 0.62, 0.78),
        (-5.78, 0.65, 0.74, 0.56, 0.82),
        (-5.72, 1.95, 0.78, 0.48, 0.76),
        (-4.95, 2.22, 0.66, 0.36, 0.62),
        (-4.72, -3.72, 0.92, 0.72, 0.78),
        (-2.85, -3.96, 1.04, 0.76, 0.76),
        (-0.85, -3.98, 1.02, 0.74, 0.78),
        (1.35, -3.92, 0.96, 0.68, 0.74),
        (3.45, -3.78, 0.92, 0.62, 0.78),
        (5.22, -3.35, 0.86, 0.58, 0.80),
        (5.72, -2.15, 0.72, 0.48, 0.76),
    ]
    for ci, (cx, cz, rx, ry, rz) in enumerate(cliff_outcrops):
        cy = sample_terrain_height(cx, cz) - ry * 0.22
        add_sculpted_boulder(bm_boulders, (cx, cy, cz), rx, ry, rz, 320.0 + ci * 6.3, subdiv=2, undercut=0.22)

    create_mesh_object("UndercutCliffBoulders", bm_boulders, mats["granite"], bake_ao=True, ao_rays=12, ao_dist=0.95, auto_uv_scale=0.85)

    # 1b. 300 Dense Organic Branching & Curling Dangling Fibrous Root Tendrils (Forest Piano close-up density!)
    bm_roots = bmesh.new()
    ring = sample_slab_perimeter(240, -0.01)
    land_pts = [(x, z, sample_terrain_height(x, z)) for (x, z) in ring if sample_terrain_height(x, z) > WATER_Y + 0.04]
    if land_pts:
        for i in range(300):
            idx = int(hash3(i * 5.7, 2.3, 9.1) * len(land_pts)) % len(land_pts)
            x, z, top_y = land_pts[idx]
            # Outward normal from nearest square face
            if abs(x) / SLAB_HALF_X > abs(z - SLAB_CENTER_Z) / SLAB_HALF_Z:
                nx, nz = (1.0 if x > 0 else -1.0), 0.0
            else:
                nx, nz = 0.0, (1.0 if z > SLAB_CENTER_Z else -1.0)
            tx_dir, tz_dir = -nz, nx

            h1 = hash3(i * 7.3, 1.9, 4.1)
            h2 = hash3(i * 3.1, 8.7, 6.5)
            h3 = hash3(i * 11.1, 4.3, 2.9)
            h4 = hash3(i * 13.7, 6.1, 1.3)

            # Hang dense curtains BOTH from upper torn humus rim AND lower undercut soil lip!
            from_bottom = (i % 3 != 0)
            y0 = (SLAB_BOTTOM_Y + 0.16 + h1 * 0.42) if from_bottom else (top_y - 0.14 - h1 * 0.55)
            hang_len = (0.58 + h2 * 1.25) if from_bottom else (0.42 + h2 * 0.92)
            out_reach = 0.09 + h3 * 0.24
            pts: list[Vector] = []
            segs = 6
            for s in range(segs):
                f = s / (segs - 1)
                out = -0.02 + math.sin(f * math.pi * 0.85) * out_reach + f * 0.06
                sway = math.sin(f * 6.8 + h1 * 6.28) * (0.07 + h4 * 0.08) * f
                py = y0 - hang_len * (f**1.08)
                pts.append(to_bl(x + nx * out + tx_dir * sway, py, z + nz * out + tz_dir * sway))
            r_base = 0.013 + h2 * 0.016
            add_tapered_tube(bm_roots, pts, r_base, 0.0024, sides=4, knurl=0.15, seed=i * 2.1, cap_end=False)

            # Fine forked rootlet hairs branching off 65% of tendrils!
            if h3 > 0.35:
                mid = pts[2]
                fork_pts = [
                    mid,
                    mid + Vector((nx * 0.05 + tx_dir * (h4 - 0.5) * 0.16, -(nz * 0.05 + tz_dir * (h4 - 0.5) * 0.16), -0.12)),
                    mid + Vector((nx * 0.09 + tx_dir * (h4 - 0.5) * 0.24, -(nz * 0.09 + tz_dir * (h4 - 0.5) * 0.24), -0.28 - h1 * 0.24)),
                ]
                add_tapered_tube(bm_roots, fork_pts, r_base * 0.56, 0.0018, sides=4, cap_end=False)

    create_mesh_object("DanglingCutawayRoots", bm_roots, mats["root"], bake_ao=False, auto_uv_scale=2.0)

    # 1c. Natural Seabed Chaos: Irregular Worn Stone Steps + Organic River Boulder Clusters + Cobble/Pebble Shoals + Sunken Driftwood!
    #     (ZERO tiled rectangular cushion blocks — authentic alpine mountain riverbed!)
    bm_bed = bmesh.new()
    # 5 irregular river-worn mossy stepping slabs descending naturally into the shallow eddy
    step_coords = [
        (-0.58, -0.46, 0.36, 0.24, 0.18),
        (-0.41, -0.08, 0.38, 0.26, -0.11),
        (-0.26, 0.34, 0.42, 0.27, 0.24),
        (-0.04, 0.78, 0.40, 0.28, -0.08),
        (0.22, 1.24, 0.44, 0.26, 0.16),
    ]
    for si, (sx, sz, sw, sd, _rot_y) in enumerate(step_coords):
        sy = sample_terrain_height(sx, sz) + 0.02
        add_sculpted_boulder(bm_bed, (sx, sy, sz), sw * 0.72, 0.11, sd * 0.78, 410.0 + si * 7.3, subdiv=2)

    # 14 Large Hero Underwater River Boulders (wildly varied scales, organic asymmetry, clustered in natural eddies!)
    hero_bed_boulders = [
        (-4.55, 3.35, 0.72, 0.42, 0.58, 501.2),
        (-3.65, 4.15, 0.54, 0.32, 0.46, 507.8),
        (-2.45, 5.45, 0.78, 0.38, 0.62, 513.4),
        (-1.15, 3.85, 0.62, 0.36, 0.48, 519.1),
        (0.45, 5.85, 0.68, 0.34, 0.56, 525.7),
        (2.35, 6.15, 0.84, 0.44, 0.64, 531.3),
        (4.15, 4.95, 0.74, 0.40, 0.58, 537.9),
        (4.85, 2.35, 0.82, 0.48, 0.68, 543.5),
        (3.85, 0.45, 0.64, 0.36, 0.52, 549.1),
        (-0.35, 2.35, 0.48, 0.28, 0.40, 555.6),
        (1.65, 3.95, 0.56, 0.30, 0.48, 561.2),
        (-3.85, 6.25, 0.66, 0.36, 0.54, 567.8),
        (5.05, 6.10, 0.60, 0.34, 0.50, 573.4),
        (-4.95, 5.15, 0.52, 0.28, 0.44, 579.0),
    ]
    for bx, bz, rx, ry, rz, bseed in hero_bed_boulders:
        if slab_signed_distance(bx, bz) > -0.32:
            continue
        by = sample_terrain_height(bx, bz)
        if by > WATER_Y - 0.18:
            continue
        # Embed river boulders deeper & slightly flatter so they read as grounded water-worn granite rather than protruding dark bubbles
        add_sculpted_boulder(bm_bed, (bx, by + ry * 0.12, bz), rx * 0.92, ry * 0.72, rz * 0.90, bseed, subdiv=2, undercut=0.14)
        # Cluster 3–4 smaller companion cobbles naturally tucked around each anchor boulder!
        for k in range(3):
            ang = hash3(bseed, k * 4.7, 2.1) * math.tau
            dist = max(rx, rz) * (0.72 + hash3(bseed, k * 2.3, 8.5) * 0.68)
            cx_s = bx + math.cos(ang) * dist
            cz_s = bz + math.sin(ang) * dist
            if slab_signed_distance(cx_s, cz_s) > -0.26:
                continue
            cy_s = sample_terrain_height(cx_s, cz_s)
            if cy_s > WATER_Y - 0.10:
                continue
            sc = 0.12 + hash3(bseed + k, 6.1, 1.9) * 0.18
            add_sculpted_boulder(bm_bed, (cx_s, cy_s + sc * 0.14, cz_s), sc * 1.2, sc * 0.54, sc * 0.92, bseed + 20.0 + k * 5.3, subdiv=2)

    # 110 Organic River Cobbles & Smooth Water-Worn Pebble Shoals (clustered along current channels & sandbar edges!)
    for i in range(110):
        # Natural power-law size distribution: mostly small river pebbles, occasional medium cobbles
        h1 = hash3(i * 4.7, 1.3, 8.9)
        h2 = hash3(i * 7.1, 5.9, 2.3)
        h3 = hash3(i * 9.3, 2.7, 5.1)
        h4 = hash3(i * 3.9, 6.1, 7.7)
        rx_p = -5.65 + h1 * 11.3
        rz_p = -0.75 + h2 * 8.2
        # Organic clustering warp so open silty sandbars stay clean between pebble bars!
        shoal_mask = fbm2d(rx_p * 0.55 + 2.1, rz_p * 0.55 - 1.4, 3)
        if shoal_mask < 0.40 and h3 > 0.25:
            continue
        if slab_signed_distance(rx_p, rz_p) > -0.28:
            continue
        by = sample_terrain_height(rx_p, rz_p)
        if by > WATER_Y - 0.10:
            continue
        size_pow = h3 * h3  # biases strongly toward realistic fine river cobbles & pebbles!
        rad_x = 0.085 + size_pow * 0.34
        rad_y = 0.048 + size_pow * 0.16
        rad_z = 0.075 + (h4 * h4) * 0.30
        add_sculpted_boulder(bm_bed, (rx_p, by + rad_y * 0.24, rz_p), rad_x, rad_y, rad_z, 620.0 + i * 3.7, subdiv=2)

    # Sunken Gnarled Mossy Driftwood Logs + Branching Snags resting naturally across the riverbed!
    log_pts = [
        to_bl(-1.35, sample_terrain_height(-1.35, 4.85) + 0.12, 4.85),
        to_bl(-0.15, sample_terrain_height(-0.15, 5.25) + 0.14, 5.25),
        to_bl(1.15, sample_terrain_height(1.15, 5.58) + 0.12, 5.58),
        to_bl(2.25, sample_terrain_height(2.25, 5.22) + 0.09, 5.22),
        to_bl(3.05, sample_terrain_height(3.05, 4.95) + 0.07, 4.95),
    ]
    add_tapered_tube(bm_bed, log_pts, 0.15, 0.048, sides=8, knurl=0.18, seed=88.1)
    # Broken sunken branch forks rising gracefully into the water column
    add_tapered_tube(
        bm_bed,
        [log_pts[1], log_pts[1] + Vector((0.22, -0.16, 0.42)), log_pts[1] + Vector((0.38, -0.26, 0.78))],
        0.056,
        0.014,
        sides=6,
        knurl=0.14,
        seed=91.4,
    )
    add_tapered_tube(
        bm_bed,
        [log_pts[2], log_pts[2] + Vector((-0.18, 0.24, 0.34)), log_pts[2] + Vector((-0.28, 0.42, 0.56))],
        0.042,
        0.012,
        sides=6,
        knurl=0.14,
        seed=95.7,
    )
    # Second smaller sunken branch tucked near left promontory drop-off
    log2_pts = [
        to_bl(-4.25, sample_terrain_height(-4.25, 2.85) + 0.10, 2.85),
        to_bl(-3.45, sample_terrain_height(-3.45, 3.65) + 0.09, 3.65),
        to_bl(-2.75, sample_terrain_height(-2.75, 4.35) + 0.07, 4.35),
    ]
    add_tapered_tube(bm_bed, log2_pts, 0.095, 0.032, sides=7, knurl=0.16, seed=103.2)
    create_mesh_object("SubmergedRiverbedStones", bm_bed, mats["riverbed"], bake_ao=True, ao_rays=12, ao_dist=0.85, auto_uv_scale=1.15)

    # 1f. 56 Sheltered Slender Lacy Woodland Ferns tucked STRICTLY into mossy boulder overhangs, pine roots & cutaway soil lip (ZERO open-snow starfish!)
    bm_ferns = bmesh.new()
    fern_anchors: list[tuple[float, float, float]] = []
    # Tuck tightly beside shoreline boulder crevices
    for bx, bz, rx, _, rz, bseed, _ in boulder_specs:
        for k in range(2):
            ang = hash3(bx, bz, k * 4.3 + bseed) * math.tau
            fx = bx + math.cos(ang) * (rx * 0.88)
            fz = bz + math.sin(ang) * (rz * 0.88)
            fy = sample_terrain_height(fx, fz) - 0.02
            if fy > WATER_Y + 0.05 and slab_signed_distance(fx, fz) < -0.18:
                fern_anchors.append((fx, fy, fz))
    # Tuck along rocky cliff ledges & spruce base crevices
    for ci, (cx, cz, rx, _, rz) in enumerate(cliff_outcrops):
        fx = cx + (hash3(ci, 1.7, 3.1) - 0.5) * rx * 0.75
        fz = cz + (hash3(ci, 5.3, 7.1) - 0.5) * rz * 0.75
        fy = sample_terrain_height(fx, fz) - 0.02
        if fy > WATER_Y + 0.08 and slab_signed_distance(fx, fz) < -0.16:
            fern_anchors.append((fx, fy, fz))
    # Cascading lacy ferns along the torn cutaway humus lip
    if land_pts:
        for c in range(24):
            idx = int(hash3(c * 9.1, 4.7, 2.3) * len(land_pts)) % len(land_pts)
            fx, fz, _ = land_pts[idx]
            fx *= 0.965
            fz = SLAB_CENTER_Z + (fz - SLAB_CENTER_Z) * 0.965
            fy = sample_terrain_height(fx, fz) - 0.03
            if fy > WATER_Y + 0.08:
                fern_anchors.append((fx, fy, fz))

    for c, (fx, fy, fz) in enumerate(fern_anchors):
        n_blades = 5 + (c % 2)
        for b in range(n_blades):
            seed = c * 23.0 + b * 4.1
            yaw = (b / n_blades) * math.tau + hash3(seed, 1.3, 2.7) * 0.6
            f_len = 0.24 + hash3(seed, 4.1, 5.9) * 0.24
            f_wid = f_len * (0.34 + hash3(seed, 7.3, 1.1) * 0.12)
            pitch = 0.34 + hash3(seed, 2.9, 6.1) * 0.42
            droop = 0.36 + hash3(seed, 8.3, 3.7) * 0.24
            add_curved_frond_card(bm_ferns, (fx, fy, fz), yaw, pitch, f_len, f_wid, droop=droop, roll=(hash3(seed, 5.5, 2.2) - 0.5) * 0.38, segs=4)
    create_mesh_object("ShorelineFerns", bm_ferns, mats["fern"], bake_ao=False, auto_uv_scale=None)


# ---------------------------------------------------------------------------
# 2. True Multi-Level Alpha-Cutout Needle-Twig Branching Spruce Forest & Weeping Bamboo
# ---------------------------------------------------------------------------
def add_frond_spray(
    bm_wood: bmesh.types.BMesh,
    bm_needles: bmesh.types.BMesh,
    bm_snow: bmesh.types.BMesh,
    origin_three: Vector,
    yaw: float,
    pitch: float,
    length: float,
    width: float,
    seed: float,
    add_snow: bool = True,
) -> None:
    """Builds a real curved wooden spruce limb + 7 crossing alpha-cutout needle-twig cards + compact natural snow tufts!"""
    cos_y, sin_y = math.cos(yaw), math.sin(yaw)
    dir_x, dir_z = sin_y, cos_y
    side_x, side_z = cos_y, -sin_y
    uv_s = bm_snow.loops.layers.uv.verify()

    # 1. Curved drooping woody primary branch limb
    b_pts: list[Vector] = []
    for k in range(4):
        t = k / 3.0
        dist = t * length * 0.85
        dy = -math.sin(pitch) * dist - 0.15 * length * t * t + math.sin(t * math.pi) * 0.04 * length
        b_pts.append(to_bl(origin_three.x + dir_x * dist, origin_three.y + dy, origin_three.z + dir_z * dist))
    add_tapered_tube(bm_wood, b_pts, max(0.013, length * 0.030), 0.005, sides=4, cap_end=False)

    # 2. 3 Fuller Crossing Alpha-Cutout Pine Needle Bough Cards (lush 360° needles with 55% less close-up overdraw!)
    cards = [
        (0.04, 0.00, 1.12, 1.56, 0.01, 0.08),
        (0.10, 0.04, 1.02, 1.42, -0.02, -0.62),   # Cross-angled vertical volume card so 360° orbits look plush!
        (0.36, 0.00, 0.80, 1.24, 0.012, 0.34),
    ]
    for ci, (start_f, yaw_off, len_m, wid_m, y_off, roll_a) in enumerate(cards):
        h_j = hash3(seed + ci * 3.7, yaw, length)
        ox = origin_three.x + dir_x * (start_f * length * 0.76)
        oz = origin_three.z + dir_z * (start_f * length * 0.76)
        oy = origin_three.y - math.sin(pitch) * (start_f * length * 0.76) - 0.13 * length * start_f * start_f + y_off
        add_curved_frond_card(
            bm_needles,
            (ox, oy, oz),
            yaw + yaw_off + (h_j - 0.5) * 0.14,
            -pitch * 0.55 + 0.16,
            length * len_m,
            width * wid_m,
            droop=0.22 + (1.0 - start_f) * 0.10,
            roll=roll_a + (h_j - 0.5) * 0.18,
            segs=2,
        )

    # 3. Thick, heavy contoured winter snow drift clinging flush along the drooping spruce bough (feathery dark needle tips peeking cleanly beneath!)
    if add_snow and hash3(seed, length * 4.1, yaw) > 0.08:
        len_s, acr_s = 4, 4
        grid: list[list[bmesh.types.BMVert]] = []
        snow_len = length * 0.86
        snow_wid = width * 0.88
        for il in range(len_s + 1):
            t = il / len_s
            d = (0.02 + t * 0.94) * snow_len
            # Match the exact droop trajectory of the primary needle bough so snow hugs foliage tightly with ZERO floating pillows!
            base_y = origin_three.y + 0.008 - math.sin(pitch) * d * 0.72 - 0.17 * snow_len * t * t
            # Broad pillowy drift over mid-bough tapering smoothly to feathered tips
            half_w = snow_wid * (math.sin(t * math.pi) ** 0.56) * (1.06 - 0.22 * t)
            dome_h = (0.068 + snow_wid * 0.34) * (math.sin(t * math.pi) ** 0.52)
            row: list[bmesh.types.BMVert] = []
            for ia in range(acr_s + 1):
                u_f = ia / acr_s
                ang_a = (u_f - 0.5) * math.pi * 1.12
                s_f = math.sin(ang_a)
                arch = math.cos(ang_a)
                # Natural wind-carved snow-drift ripples across the bough
                puff = math.sin(t * 7.2 + s_f * 2.4 + seed) * 0.015 + math.cos(t * 4.1 + seed * 1.7) * 0.010
                px = origin_three.x + dir_x * d + side_x * (s_f * half_w)
                pz = origin_three.z + dir_z * d + side_z * (s_f * half_w)
                py = base_y + arch * dome_h + puff
                row.append(bm_snow.verts.new(to_bl(px, py, pz)))
            grid.append(row)
        for il in range(len_s):
            for ia in range(acr_s):
                try:
                    f = bm_snow.faces.new((grid[il][ia], grid[il][ia + 1], grid[il + 1][ia + 1], grid[il + 1][ia]))
                    f.loops[0][uv_s].uv = (ia / acr_s, il / len_s)
                    f.loops[1][uv_s].uv = ((ia + 1) / acr_s, il / len_s)
                    f.loops[2][uv_s].uv = ((ia + 1) / acr_s, (il + 1) / len_s)
                    f.loops[3][uv_s].uv = (ia / acr_s, (il + 1) / len_s)
                except ValueError:
                    pass


def build_spruce_forest_and_bamboo(mats: dict[str, bpy.types.Material]) -> None:
    print("[flora] Sculpting 7 asymmetric gnarled snow-laden alpine winter pines (SpruceTree_0..6 + Upper pivots) & weeping bamboo...")
    # (x, z, height, base_r, tiers, seed, lean_x, lean_z, style)
    # Mix tall wind-sculpted subalpine pines with wider gnarled Japanese mountain pines so ZERO stacked-cone clones exist!
    spruce_specs = [
        (-5.42, -2.72, 3.95, 1.18, 9, 1.3, 0.24, 0.16, "gnarled"),
        (-3.95, -3.62, 5.25, 1.24, 11, 4.7, -0.14, 0.12, "tall"),
        (-2.18, -3.28, 4.45, 1.28, 10, 8.2, 0.18, 0.20, "gnarled"),
        (-0.62, -3.35, 5.55, 1.34, 12, 12.6, -0.10, 0.14, "tall"),
        (1.05, -3.12, 4.15, 1.22, 9, 16.9, 0.22, 0.18, "gnarled"),
        (2.95, -2.88, 4.55, 1.14, 10, 21.4, -0.18, 0.15, "tall"),
        (4.72, -2.35, 3.25, 1.08, 8, 26.8, -0.26, 0.22, "gnarled"),
    ]

    for idx, (sx, sz, height, base_r, tiers, seed, lean_x, lean_z, style) in enumerate(spruce_specs):
        ground_y = sample_terrain_height(sx, sz)
        split_y = height * 0.45
        root_empty = create_empty(f"SpruceTree_{idx}", mat_three_to_bl(sx, ground_y, sz))
        upper_empty = create_empty(f"SpruceTree_{idx}_Upper", mat_three_to_bl(0.0, split_y, 0.0), parent=root_empty)

        bm_low_wood, bm_low_needles, bm_low_snow = bmesh.new(), bmesh.new(), bmesh.new()
        bm_up_wood, bm_up_needles, bm_up_snow = bmesh.new(), bmesh.new(), bmesh.new()

        trunk_r = 0.105 + height * 0.017
        # Organic S-curve trunk centerline helper (relative to tree root)
        def trunk_offset_at(y_val: float) -> tuple[float, float]:
            tf = max(0.0, min(1.0, y_val / max(0.1, height)))
            sway_s = math.sin(tf * math.pi * 1.45 + seed * 0.6) * (0.14 if style == "gnarled" else 0.08)
            ox_t = lean_x * (tf**1.35) + sway_s * math.cos(seed)
            oz_t = lean_z * (tf**1.35) + sway_s * math.sin(seed)
            return ox_t, oz_t

        # Gnarled S-curved lower trunk + 5 gripping buttress roots anchoring into snow & granite!
        low_trunk_pts = [
            to_bl(0.0, -0.22, 0.0),
            to_bl(*trunk_offset_at(split_y * 0.28)[0:1], split_y * 0.28, trunk_offset_at(split_y * 0.28)[1]),
            to_bl(*trunk_offset_at(split_y * 0.65)[0:1], split_y * 0.65, trunk_offset_at(split_y * 0.65)[1]),
            to_bl(*trunk_offset_at(split_y + 0.06)[0:1], split_y + 0.06, trunk_offset_at(split_y + 0.06)[1]),
        ]
        add_tapered_tube(bm_low_wood, low_trunk_pts, trunk_r * 1.42, trunk_r * 0.62, sides=8, knurl=0.14, seed=seed, uv_v_scale=3.2)

        for rf in range(5):
            ra = (rf / 5.0) * math.tau + seed + hash3(seed, rf, 3.1) * 0.45
            rdx, rdz = math.cos(ra), math.sin(ra)
            reach = trunk_r * (2.4 + hash3(seed, rf, 7.2) * 1.4)
            add_tapered_tube(
                bm_low_wood,
                [
                    to_bl(rdx * trunk_r * 0.45, 0.30, rdz * trunk_r * 0.45),
                    to_bl(rdx * reach * 0.58, 0.08, rdz * reach * 0.58),
                    to_bl(rdx * reach, -0.16, rdz * reach),
                ],
                trunk_r * 0.44,
                trunk_r * 0.13,
                sides=5,
                knurl=0.12,
                seed=seed + rf,
                cap_end=False,
            )

        # Exposed bare weathered lower deadwood snags (breaks up the toy skirt base!)
        for ds in range(3):
            da = seed * 1.7 + ds * 2.15
            dy_s = height * (0.10 + ds * 0.06)
            ox_s, oz_s = trunk_offset_at(dy_s)
            dlen = base_r * (0.28 + hash3(seed, ds, 9.1) * 0.22)
            add_tapered_tube(
                bm_low_wood,
                [
                    to_bl(ox_s, dy_s, oz_s),
                    to_bl(ox_s + math.sin(da) * dlen * 0.55, dy_s - 0.06, oz_s + math.cos(da) * dlen * 0.55),
                    to_bl(ox_s + math.sin(da) * dlen, dy_s - 0.14, oz_s + math.cos(da) * dlen),
                ],
                0.022,
                0.006,
                sides=4,
                knurl=0.14,
                seed=seed + ds,
                cap_end=False,
            )

        # Gnarled curved upper trunk inside elastic upper pivot
        up_trunk_pts = []
        for k in range(5):
            uf = k / 4.0
            wy = split_y + uf * (height * 0.96 - split_y)
            ox_u, oz_u = trunk_offset_at(wy)
            up_trunk_pts.append(to_bl(ox_u, wy - split_y, oz_u))
        add_tapered_tube(bm_up_wood, up_trunk_pts, trunk_r * 0.64, 0.015, sides=7, knurl=0.11, seed=seed + 5.0, uv_v_scale=3.2)

        # Asymmetric irregular gnarled bough clusters (dense overlapping snow-draped alpine spires — ZERO bare totem-pole upper trunk gaps!)
        total_tiers = tiers
        for tier in range(total_tiers):
            frac = tier / max(1, total_tiers - 1)
            # Start foliage slightly higher on gnarled pines so dark trunk & snow rocks peek naturally underneath!
            start_f = 0.20 if style == "gnarled" else 0.16
            local_y = height * (start_f + frac * (0.94 - start_f))
            is_upper = local_y >= split_y
            rel_y = local_y - split_y if is_upper else local_y
            # Full pyramidal alpine spruce crown envelope tapering naturally all the way to the snow-laden spire!
            env = (1.0 - (frac**1.05) * 0.72) * (0.88 + 0.24 * math.sin(frac * math.pi * 1.1 + 0.25))
            tier_r = base_r * env
            count = max(4, round((6.6 if style == "gnarled" else 7.2) - frac * 2.4))
            golden = tier * 2.39996 + seed * 1.37

            for b in range(count):
                h1 = hash3(seed + tier * 13, b * 17, 1.1)
                h2 = hash3(seed + tier * 29, b * 23, 5.7)
                h3 = hash3(seed + tier * 41, b * 31, 9.3)
                # Subtle organic gaps only on lower/mid tiers; keep upper spire lush & cohesive!
                if frac < 0.62 and h3 < 0.14:
                    continue
                yaw = golden + (b / count) * math.tau + (h1 - 0.5) * 0.58
                # Wind-swept leeward elongation: boughs facing cove (+Z / +X) reach further out, windward boughs are shorter!
                wind_dot = math.cos(yaw) * 0.20 + math.sin(yaw) * (0.14 if lean_x >= 0 else -0.14)
                asym_scale = max(0.64, 0.82 + h2 * 0.48 + wind_dot)
                b_len = tier_r * asym_scale
                b_wid = tier_r * (0.34 + h1 * 0.15)
                # Heavy snow-weighted drooping boughs all the way up into the crown (no abrupt upward saucer flip!)
                pitch = 0.22 + (1.0 - frac) * 0.26 + (h1 - 0.5) * 0.14
                ox, oz = trunk_offset_at(local_y)
                origin = Vector((ox, rel_y + (h2 - 0.5) * 0.10, oz))

                target_w = bm_up_wood if is_upper else bm_low_wood
                target_n = bm_up_needles if is_upper else bm_low_needles
                target_s = bm_up_snow if is_upper else bm_low_snow
                add_frond_spray(target_w, target_n, target_s, origin, yaw, pitch, b_len, b_wid, seed + tier * 3.1 + b * 1.7, add_snow=(h2 > 0.05))

                # Add secondary sub-bough fork on big lower/mid gnarled limbs for authentic multi-tiered pine pads!
                if frac < 0.68 and b_len > 0.74 and h3 > 0.42:
                    sub_side = 1.0 if h1 > 0.5 else -1.0
                    sub_yaw = yaw + sub_side * (0.46 + h2 * 0.22)
                    sub_d = b_len * 0.44
                    sub_origin = Vector((
                        ox + math.sin(yaw) * sub_d,
                        origin.y - math.sin(pitch) * sub_d - 0.05,
                        oz + math.cos(yaw) * sub_d,
                    ))
                    add_frond_spray(target_w, target_n, target_s, sub_origin, sub_yaw, pitch * 0.88, b_len * 0.58, b_wid * 0.88, seed + tier * 7.3 + b * 4.1, add_snow=(h1 > 0.10))

        # Lush tapered snow-cloaked alpine spire crown (dense overlapping upper leader fronds + compact snow tuft perch!)
        top_ox, top_oz = trunk_offset_at(height * 0.95)
        crown_rel_y = height * 0.93 - split_y
        for ti_a in range(6):
            ta = seed + ti_a * (math.tau / 6.0) + 0.25
            add_frond_spray(
                bm_up_wood,
                bm_up_needles,
                bm_up_snow,
                Vector((top_ox, crown_rel_y - 0.07 + (ti_a % 2) * 0.04, top_oz)),
                ta,
                0.16 + (ti_a % 2) * 0.08,
                0.42 + (ti_a % 2) * 0.10,
                0.20,
                seed + 99.0 + ti_a * 4.3,
                add_snow=True,
            )
        # Compact tapered snow crown tuft nestled right inside the leader boughs (solid natural perch for Night Heron!)
        cap_rx = 0.135
        cap_ry = 0.072
        cap_rz = 0.125
        cap_center_y = crown_rel_y + 0.048
        add_sculpted_boulder(
            bm_up_snow,
            (top_ox, cap_center_y, top_oz),
            cap_rx,
            cap_ry,
            cap_rz,
            seed + 310.0,
            subdiv=2,
        )
        # Export exact CrownPerch empty sitting cleanly atop the tapered treetop snow crown!
        create_empty(
            f"SpruceTree_{idx}_CrownPerch",
            mat_three_to_bl(top_ox, cap_center_y + cap_ry * 0.88, top_oz),
            parent=upper_empty,
        )

        create_mesh_object(f"SpruceTree_{idx}_Bark", bm_low_wood, mats["bark"], parent=root_empty, bake_ao=False, auto_uv_scale=None)
        create_mesh_object(f"SpruceTree_{idx}_Needles", bm_low_needles, mats["spruce"], parent=root_empty, bake_ao=False, auto_uv_scale=None)
        create_mesh_object(f"SpruceTree_{idx}_Snow", bm_low_snow, mats["snow"], parent=root_empty, bake_ao=True, ao_rays=8, ao_dist=0.45, auto_uv_scale=None)

        create_mesh_object(f"SpruceTree_{idx}_Upper_Bark", bm_up_wood, mats["bark"], parent=upper_empty, bake_ao=False, auto_uv_scale=None)
        create_mesh_object(f"SpruceTree_{idx}_Upper_Needles", bm_up_needles, mats["spruce"], parent=upper_empty, bake_ao=False, auto_uv_scale=None)
        create_mesh_object(f"SpruceTree_{idx}_Upper_Snow", bm_up_snow, mats["snow"], parent=upper_empty, bake_ao=True, ao_rays=8, ao_dist=0.45, auto_uv_scale=None)

    # Weeping Bamboo Grove (arched multi-node culms + clustered slender snow-frosted leaf blades)
    bm_culms = bmesh.new()
    bm_leaves = bmesh.new()
    uv_l = bm_leaves.loops.layers.uv.verify()
    bamboo_specs = [
        (3.65, -1.65, 2.55, 0.021, 0.34, 0.42, 1.4),
        (3.88, -1.82, 2.85, 0.023, 0.28, 0.36, 3.9),
        (4.08, -1.52, 2.25, 0.019, 0.42, 0.46, 6.2),
        (-4.55, 0.65, 2.60, 0.021, 0.42, 0.30, 9.5),
        (-4.72, 0.92, 2.30, 0.019, 0.48, 0.34, 12.1),
    ]
    for bx, bz, bh, brad, lx, lz, seed in bamboo_specs:
        gy = sample_terrain_height(bx, bz) - 0.06
        pts = [
            to_bl(bx + lx * (t**1.8), gy + bh * t, bz + lz * (t**1.8))
            for t in [i / 7.0 for i in range(8)]
        ]
        add_tapered_tube(bm_culms, pts, brad, brad * 0.42, sides=6, uv_v_scale=6.0)
        # Delicate arched weeping leaf clusters along upper half
        for k in range(4, 8):
            t = k / 7.0
            cx = bx + lx * (t**1.8)
            cy = gy + bh * t
            cz = bz + lz * (t**1.8)
            for l_i in range(6):
                la = seed + k * 2.1 + (l_i / 6.0) * math.pi * 2.0
                llen = 0.24 + hash3(seed, k, l_i) * 0.14
                ldx, ldz = math.cos(la), math.sin(la)
                lsx, lsz = -ldz, ldx
                v0 = bm_leaves.verts.new(to_bl(cx, cy, cz))
                v1 = bm_leaves.verts.new(to_bl(cx + ldx * llen * 0.45 - lsx * 0.024, cy + 0.01 - 0.02, cz + ldz * llen * 0.45 - lsz * 0.024))
                v2 = bm_leaves.verts.new(to_bl(cx + ldx * llen, cy - 0.085, cz + ldz * llen))
                v3 = bm_leaves.verts.new(to_bl(cx + ldx * llen * 0.45 + lsx * 0.024, cy + 0.01 - 0.02, cz + ldz * llen * 0.45 + lsz * 0.024))
                try:
                    f = bm_leaves.faces.new((v0, v1, v2, v3))
                    f.loops[0][uv_l].uv = (0.5, 0.0)
                    f.loops[1][uv_l].uv = (0.0, 0.5)
                    f.loops[2][uv_l].uv = (0.5, 1.0)
                    f.loops[3][uv_l].uv = (1.0, 0.5)
                except ValueError:
                    pass
    bamboo_root = create_empty("WeepingBambooGrove")
    create_mesh_object("Bamboo_Culms", bm_culms, mats["bamboo"], parent=bamboo_root, bake_ao=False, auto_uv_scale=None)
    create_mesh_object("Bamboo_Leaves", bm_leaves, mats["bamboo_leaf"], parent=bamboo_root, bake_ao=False, auto_uv_scale=None)


# ---------------------------------------------------------------------------
# 3. Museum-Grade Jiangnan Cottage (CottageGroup), Carved Stone Lantern & Timber Jetty
# ---------------------------------------------------------------------------
def _add_beveled_box(bm: bmesh.types.BMesh, center_three: tuple[float, float, float], size_three: tuple[float, float, float], rot_three: tuple[float, float, float] = (0.0, 0.0, 0.0), bevel: float = 0.0) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    sx, sy, sz = size_three
    for v in tmp.verts:
        v.co = Vector((v.co.x * sx, v.co.y * sz, v.co.z * sy))
    if bevel > 0.0:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1, affect="EDGES")
    m = mat_three_to_bl(*center_three, rx=rot_three[0], ry=rot_three[1], rz=rot_three[2])
    vmap = [bm.verts.new(m @ v.co) for v in tmp.verts]
    tmp.verts.index_update()
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()


def build_cottage_lantern_jetty(mats: dict[str, bpy.types.Material]) -> None:
    print("[arch] Sculpting Jiangnan snowy cottage (individual clay tiles, stone plinth, lattice), stone lantern & timber jetty...")
    cot_x, cot_z = -3.92, -1.94
    cot_y = sample_terrain_height(cot_x, cot_z) - 0.02
    cottage_root = create_empty("CottageGroup", mat_three_to_bl(cot_x, cot_y, cot_z, ry=0.44))

    body_w, body_d = 2.08, 1.48
    plinth_h, wall_h = 0.28, 1.12
    eave_y = plinth_h + wall_h  # 1.40
    ridge_y = eave_y + 0.64  # 2.04

    # 3a. Stone Foundation Plinth (individually beveled fieldstone blocks with mortar crevices!) + Grounded 3-Step Stoop
    bm_stone = bmesh.new()
    # Core dark mortar foundation block (extends -0.26 below local y=0 so zero floating on slope)
    _add_beveled_box(bm_stone, (0.0, (plinth_h - 0.26) * 0.5, 0.0), (body_w + 0.06, plinth_h + 0.26, body_d + 0.06))
    # Individual dressed fieldstone ashlar courses wrapping all 4 walls!
    for course in range(2):
        cy = 0.02 + course * 0.145
        # Front & back courses
        for z_sign in (-1.0, 1.0):
            n_blk = 7
            for b in range(n_blk):
                shift = 0.09 if course % 2 == 1 else 0.0
                bx = -body_w * 0.48 + ((b + 0.5) / n_blk) * body_w * 0.96 + (shift if b < n_blk - 1 else -shift * 0.5)
                bw = (body_w / n_blk) * (0.86 + hash3(b, course, z_sign) * 0.1)
                bh = 0.125 + hash3(b + 3, course, 1.0) * 0.015
                _add_beveled_box(bm_stone, (bx, cy, z_sign * (body_d * 0.5 + 0.055)), (bw, bh, 0.09), bevel=0.012)
        # Left & right side courses
        for x_sign in (-1.0, 1.0):
            n_blk = 5
            for b in range(n_blk):
                bz = -body_d * 0.45 + ((b + 0.5) / n_blk) * body_d * 0.90
                bd = (body_d / n_blk) * 0.88
                _add_beveled_box(bm_stone, (x_sign * (body_w * 0.5 + 0.055), cy, bz), (0.09, 0.125, bd), bevel=0.012)

    # Rustic Fieldstone Chimney rising cleanly through left-rear roof slope + dressed flue crown collar!
    chim_x, chim_z = -0.66, -0.28
    _add_beveled_box(bm_stone, (chim_x, ridge_y - 0.06, chim_z), (0.32, 0.90, 0.32), bevel=0.018)
    _add_beveled_box(bm_stone, (chim_x, ridge_y + 0.38, chim_z), (0.40, 0.08, 0.40), bevel=0.016)
    # 4-sided raised stone chimney flue lip around the smoke opening
    for fx, fz, fsx, fsz in (
        (0.0, -0.13, 0.32, 0.06),
        (0.0, 0.13, 0.32, 0.06),
        (-0.13, 0.0, 0.06, 0.22),
        (0.13, 0.0, 0.06, 0.22),
    ):
        _add_beveled_box(bm_stone, (chim_x + fx, ridge_y + 0.445, chim_z + fz), (fsx, 0.055, fsz), bevel=0.008)
    # Stone chimney corner quoin blocks
    for q in range(5):
        qy = ridge_y - 0.34 + q * 0.165
        _add_beveled_box(bm_stone, (chim_x, qy, chim_z), (0.345 + (q % 2) * 0.02, 0.13, 0.345 + ((q + 1) % 2) * 0.02), bevel=0.012)

    # Solid 4-Tier Uniform Architectural Stepped Stone Risers (~17.5cm uniform riser height!)
    # extending cleanly down to meet the sloped snowy path (~17cm final step onto snow, zero cliff ledge!)
    door_x = -0.34
    step_specs = [
        # (top_stone_y, z_center, stone_w, stone_d, tread_w, tread_d)
        (0.055, body_d * 0.5 + 0.16, 0.96, 0.34, 0.94, 0.35),
        (-0.120, body_d * 0.5 + 0.44, 1.00, 0.30, 0.98, 0.31),
        (-0.295, body_d * 0.5 + 0.72, 1.04, 0.30, 1.02, 0.31),
        (-0.470, body_d * 0.5 + 1.00, 1.08, 0.30, 1.06, 0.31),
    ]
    for top_y, sc_z, sw, sd, _, _ in step_specs:
        base_bot = -0.78
        sh = top_y - base_bot
        _add_beveled_box(bm_stone, (door_x, base_bot + sh * 0.5, sc_z), (sw, sh, sd), bevel=0.012)
    create_mesh_object("Cottage_StonePlinth", bm_stone, mats["granite"], parent=cottage_root, bake_ao=True, ao_rays=14, ao_dist=0.55, auto_uv_scale=1.3)

    # 3b. Weathered Cedar Walls, Mortised Timber Beams, Rafters, Door, 3-Step Treads & 3D Lattice Shoji Frames!
    bm_wood = bmesh.new()
    bm_trim = bmesh.new()
    bm_panes = bmesh.new()

    # Main wall box + gable end walls
    _add_beveled_box(bm_wood, (0.0, plinth_h + wall_h * 0.5, 0.0), (body_w, wall_h, body_d), bevel=0.008)
    # Gable triangles extruded across body_w
    gv_f = [
        bm_wood.verts.new(to_bl(-body_w * 0.495, eave_y - 0.01, -body_d * 0.5)),
        bm_wood.verts.new(to_bl(-body_w * 0.495, eave_y - 0.01, body_d * 0.5)),
        bm_wood.verts.new(to_bl(-body_w * 0.495, ridge_y, 0.0)),
    ]
    gv_r = [
        bm_wood.verts.new(to_bl(body_w * 0.495, eave_y - 0.01, -body_d * 0.5)),
        bm_wood.verts.new(to_bl(body_w * 0.495, eave_y - 0.01, body_d * 0.5)),
        bm_wood.verts.new(to_bl(body_w * 0.495, ridge_y, 0.0)),
    ]
    bm_wood.faces.new((gv_f[0], gv_f[1], gv_f[2]))
    bm_wood.faces.new((gv_r[2], gv_r[1], gv_r[0]))
    for a, b in ((0, 2), (2, 1), (1, 0)):
        bm_wood.faces.new((gv_f[a], gv_r[a], gv_r[b], gv_f[b]))

    # 6 Structural Corner & Mid-Bay Posts + Horizontal Mortised Tie-Beams + Carved Eave Brackets!
    for px in (-body_w * 0.5, 0.02, body_w * 0.5):
        for pz in (-body_d * 0.5, body_d * 0.5):
            _add_beveled_box(bm_trim, (px, plinth_h + wall_h * 0.5, pz), (0.088, wall_h + 0.08, 0.088), bevel=0.008)
            # Carved overhanging eave bracket corbel (雀替)
            _add_beveled_box(bm_trim, (px, eave_y - 0.08, pz + (0.14 if pz > 0 else -0.14)), (0.06, 0.08, 0.24), bevel=0.006)
    for pz in (-body_d * 0.5, body_d * 0.5):
        for by in (plinth_h + 0.03, eave_y - 0.03):
            _add_beveled_box(bm_trim, (0.0, by, pz), (body_w + 0.16, 0.075, 0.08), bevel=0.006)
    for px in (-body_w * 0.5, body_w * 0.5):
        _add_beveled_box(bm_trim, (px, eave_y - 0.03, 0.0), (0.08, 0.075, body_d + 0.16), bevel=0.006)

    # Exposed wooden roof rafters under both overhanging eaves
    roof_len = body_w + 0.58
    slope_run = body_d * 0.5 + 0.44
    slope_rise = ridge_y - eave_y + 0.06
    roof_pitch = math.atan2(slope_rise, slope_run)
    for i in range(11):
        rx = -roof_len * 0.46 + (i / 10.0) * roof_len * 0.92
        for z_sign in (1.0, -1.0):
            _add_beveled_box(
                bm_trim,
                (rx, eave_y + slope_rise * 0.44, z_sign * slope_run * 0.5),
                (0.042, 0.054, slope_run + 0.12),
                rot_three=(z_sign * roof_pitch, 0.0, 0.0),
                bevel=0.004,
            )

    # Paneled double cedar door + transom glow + 3 grounded wooden stoop treads!
    door_w, door_h = 0.62, 0.96
    _add_beveled_box(bm_trim, (door_x, plinth_h + door_h * 0.5, body_d * 0.5 + 0.018), (door_w + 0.10, door_h + 0.06, 0.065), bevel=0.006)
    for side in (-1.0, 1.0):
        _add_beveled_box(bm_wood, (door_x + side * door_w * 0.245, plinth_h + door_h * 0.5, body_d * 0.5 + 0.034), (door_w * 0.47, door_h - 0.02, 0.035), bevel=0.004)
    # 3 Flush-Seated Porch Stoop Cedar Treads resting 100% solidly atop their matching stone risers (ZERO overhang!)
    tread_h = 0.056
    for top_y, sc_z, _, _, tw, td in step_specs:
        _add_beveled_box(bm_wood, (door_x, top_y + tread_h * 0.5 - 0.004, sc_z + 0.005), (tw, tread_h, td), bevel=0.007)

    # Door transom pane + 2 Carved Chinese Lattice Shoji Windows (front +Z & right +X)!
    def add_lattice_window(wx: float, wy: float, wz: float, w: float, h: float, yaw: float) -> None:
        m = mat_three_to_bl(wx, wy, wz, ry=yaw)
        # Glowing shoji pane quad
        uv_p = bm_panes.loops.layers.uv.verify()
        hw, hh = (w - 0.03) * 0.5, (h - 0.03) * 0.5
        pverts = [
            bm_panes.verts.new(m @ to_bl(-hw, -hh, 0.008)),
            bm_panes.verts.new(m @ to_bl(hw, -hh, 0.008)),
            bm_panes.verts.new(m @ to_bl(hw, hh, 0.008)),
            bm_panes.verts.new(m @ to_bl(-hw, hh, 0.008)),
        ]
        f = bm_panes.faces.new(pverts)
        for lp, uvc in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            lp[uv_p].uv = uvc

        # Outer surround & sill & geometric Chinese 井/田 lattice muntins
        bars = [
            (0.0, hh, 0.018, w + 0.04, 0.034, 0.042),
            (0.0, -hh, 0.018, w + 0.04, 0.034, 0.042),
            (-hw, 0.0, 0.018, 0.034, h, 0.042),
            (hw, 0.0, 0.018, 0.034, h, 0.042),
            (0.0, -hh - 0.025, 0.032, w + 0.10, 0.038, 0.085),
        ]
        cols = 4 if w > 0.62 else 3
        for c in range(1, cols):
            bars.append((-w * 0.5 + (c / cols) * w, 0.0, 0.018, 0.015, h - 0.02, 0.024))
        for r in range(1, 3):
            bars.append((0.0, -h * 0.5 + (r / 3.0) * h, 0.018, w - 0.02, 0.015, 0.024))
        for bx, by, bz, bsx, bsy, bsz in bars:
            tmp = bmesh.new()
            bmesh.ops.create_cube(tmp, size=1.0)
            for v in tmp.verts:
                v.co = m @ to_bl(bx + v.co.x * bsx, by + v.co.z * bsy, bz - v.co.y * bsz)
            vmap = [bm_trim.verts.new(v.co) for v in tmp.verts]
            tmp.verts.index_update()
            for face in tmp.faces:
                try:
                    bm_trim.faces.new([vmap[v.index] for v in face.verts])
                except ValueError:
                    pass
            tmp.free()

    add_lattice_window(0.52, plinth_h + 0.62, body_d * 0.5 + 0.012, 0.66, 0.56, 0.0)
    add_lattice_window(body_w * 0.5 + 0.012, plinth_h + 0.62, 0.04, 0.72, 0.54, math.pi * 0.5)
    # Transom above door
    add_lattice_window(door_x, plinth_h + door_h - 0.11, body_d * 0.5 + 0.045, door_w - 0.08, 0.14, 0.0)

    # Cottage doorway hanging eave lantern (`Cottage_EaveLanternPivot`)
    eave_lan_piv = create_empty(
        "Cottage_EaveLanternPivot",
        mat_three_to_bl(door_x + 0.42, eave_y - 0.06, body_d * 0.5 + 0.28),
        parent=cottage_root,
    )
    bm_el_trim = bmesh.new()
    bm_el_core = bmesh.new()
    add_tapered_tube(bm_el_trim, [to_bl(0.0, 0.0, 0.0), to_bl(0.0, -0.12, 0.0)], 0.004, 0.004, sides=5)
    add_tapered_tube(bm_el_trim, [to_bl(0.0, -0.115, 0.0), to_bl(0.0, -0.14, 0.0)], 0.056, 0.074, sides=6)
    add_tapered_tube(bm_el_trim, [to_bl(0.0, -0.275, 0.0), to_bl(0.0, -0.30, 0.0)], 0.066, 0.048, sides=6)
    add_tapered_tube(bm_el_core, [to_bl(0.0, -0.135, 0.0), to_bl(0.0, -0.28, 0.0)], 0.058, 0.054, sides=6)
    create_mesh_object("Cottage_EaveLanternCage", bm_el_trim, mats["dark_trim"], parent=eave_lan_piv, bake_ao=False, auto_uv_scale=3.0)
    create_mesh_object("Cottage_EaveLanternCore", bm_el_core, mats["window_glow"], parent=eave_lan_piv, bake_ao=False, auto_uv_scale=None)

    create_mesh_object("Cottage_TimberWalls", bm_wood, mats["cedar"], parent=cottage_root, bake_ao=True, ao_rays=12, ao_dist=0.5, auto_uv_scale=0.85)
    create_mesh_object("Cottage_TimberTrim", bm_trim, mats["dark_trim"], parent=cottage_root, bake_ao=True, ao_rays=10, ao_dist=0.4, auto_uv_scale=1.2)
    create_mesh_object("Cottage_WindowPanes", bm_panes, mats["window_glow"], parent=cottage_root, bake_ao=False, auto_uv_scale=None, smooth=False)

    # 3c. Individually Laid Curved Jiangnan Ceramic Roof Tiles (黛瓦) + Sculpted Snow Blanket in Valleys!
    bm_tiles = bmesh.new()
    bm_roof_snow = bmesh.new()

    def roof_surface_y(ux: float, s: float) -> float:
        edge_t = abs(ux * 2.0 - 1.0)
        corner_lift = (edge_t**3) * 0.085
        curve_dip = math.sin(s * math.pi) * 0.068
        return ridge_y - s * slope_rise - curve_dip + corner_lift * s

    # Base swept roof deck + individual half-cylinder ceramic tile courses along BOTH slopes!
    n_tile_cols = 20
    n_tile_rows = 8
    for z_sign in (1.0, -1.0):
        # Continuous curved under-tile deck so zero light leaks between courses
        grid_deck: list[list[bmesh.types.BMVert]] = []
        for ix in range(17):
            ux = ix / 16.0
            x = (ux - 0.5) * roof_len
            row: list[bmesh.types.BMVert] = []
            for is_ in range(9):
                s = is_ / 8.0
                y = roof_surface_y(ux, s) - 0.015
                row.append(bm_tiles.verts.new(to_bl(x, y, z_sign * s * slope_run)))
            grid_deck.append(row)
        for ix in range(16):
            for is_ in range(8):
                a, b, c, d = grid_deck[ix][is_], grid_deck[ix + 1][is_], grid_deck[ix + 1][is_ + 1], grid_deck[ix][is_ + 1]
                bm_tiles.faces.new((a, d, c, b) if z_sign > 0 else (a, b, c, d))

        # Individual curved arched ceramic pantile ribs (筒瓦) running ridge -> eave!
        for col in range(n_tile_cols):
            ux = (col + 0.5) / n_tile_cols
            x = (ux - 0.5) * (roof_len - 0.06)
            tile_r = (roof_len / n_tile_cols) * 0.34
            pts_rib = []
            for r_step in range(n_tile_rows + 1):
                s = r_step / n_tile_rows
                # Subtle overlapped course step bump
                lap = (r_step % 2) * 0.006
                y = roof_surface_y(ux, s) + 0.018 + lap
                pts_rib.append(to_bl(x, y, z_sign * (s * slope_run + 0.01)))
            add_tapered_tube(bm_tiles, pts_rib, tile_r, tile_r * 1.05, sides=5, cap_end=True, uv_v_scale=4.0)

        # Sculpted Thick Organic Snow Blanket cleanly resting ABOVE ceramic pantile ribs (zero black stripe poke-through!)
        seg_x, seg_s = 22, 10
        snow_grid: list[list[bmesh.types.BMVert]] = []
        for ix in range(seg_x + 1):
            ux = ix / seg_x
            x = (ux - 0.5) * (roof_len - 0.04)
            row = []
            for is_ in range(seg_s + 1):
                s = is_ / seg_s
                z = z_sign * s * (slope_run - 0.05)
                # Leave bottom ~16% curved dark ceramic drip-tiles cleanly exposed along overhanging eave!
                eave_fade = smoothstep(0.96, 0.72, s)
                edge_fade = smoothstep(0.0, 0.09, ux) * smoothstep(1.0, 0.91, ux)
                valley_ripple = math.cos(ux * n_tile_cols * math.pi * 2.0) * 0.006 * (1.0 - eave_fade * 0.55)
                drift = (fbm2d(x * 2.1 + 1.3, z * 2.1 - 0.7, 3) - 0.5) * 0.036
                thick = (0.076 + drift) * (0.24 + 0.76 * eave_fade) * (0.50 + 0.50 * edge_fade) + valley_ripple
                y = roof_surface_y(ux, s) + 0.088 * eave_fade + max(0.022, thick)
                row.append(bm_roof_snow.verts.new(to_bl(x, y, z)))
            snow_grid.append(row)
        for ix in range(seg_x):
            for is_ in range(seg_s):
                a, b, c, d = snow_grid[ix][is_], snow_grid[ix + 1][is_], snow_grid[ix + 1][is_ + 1], snow_grid[ix][is_ + 1]
                bm_roof_snow.faces.new((a, d, c, b) if z_sign > 0 else (a, b, c, d))

    # Carved Jiangnan Ridge Beam + Upturned Swallowtail Corner Finials (正脊翘角)
    _add_beveled_box(bm_tiles, (0.0, ridge_y + 0.055, 0.0), (roof_len + 0.08, 0.11, 0.12), bevel=0.015)
    for sx in (-1.0, 1.0):
        _add_beveled_box(bm_tiles, (sx * (roof_len * 0.5 + 0.03), ridge_y + 0.12, 0.0), (0.08, 0.15, 0.09), rot_three=(0.0, 0.0, -sx * 0.32), bevel=0.01)
    # Soft snow ridge pillow atop ridge beam
    add_tapered_tube(
        bm_roof_snow,
        [to_bl(-roof_len * 0.47, ridge_y + 0.125, 0.0), to_bl(0.0, ridge_y + 0.14, 0.0), to_bl(roof_len * 0.47, ridge_y + 0.125, 0.0)],
        0.058,
        0.058,
        sides=7,
        knurl=0.12,
        seed=5.1,
    )

    create_mesh_object("Cottage_RoofTiles", bm_tiles, mats["clay_tile"], parent=cottage_root, bake_ao=True, ao_rays=12, ao_dist=0.45, auto_uv_scale=1.6)
    create_mesh_object("Cottage_RoofSnow", bm_roof_snow, mats["snow"], parent=cottage_root, bake_ao=True, ao_rays=10, ao_dist=0.5, auto_uv_scale=0.8)

    # 3d. Stacked Split Firewood + Grounded Chopping Stump + Forged Steel Hatchet under Side Eave!
    bm_firewood = bmesh.new()
    # Low grounded timber sleepers under firewood stack so zero logs hover above the downhill snow!
    for sz_r in (-0.42, 0.16):
        _add_beveled_box(bm_firewood, (body_w * 0.5 + 0.22, -0.14, sz_r), (0.44, 0.38, 0.065), bevel=0.005)
    for row in range(3):
        cols = 5 - (row % 2)
        for col in range(cols):
            h1 = hash3(row * 7, col * 11, 2.3)
            lx = body_w * 0.5 + 0.22 + (h1 - 0.5) * 0.04
            ly = 0.08 + row * 0.095
            lz = -0.42 + (col + (row % 2) * 0.45) * 0.145 + (h1 - 0.5) * 0.02
            add_tapered_tube(bm_firewood, [to_bl(lx - 0.23, ly, lz), to_bl(lx + 0.23, ly, lz)], 0.052, 0.048, sides=6, knurl=0.12, seed=h1 * 10.0)
    # Chopping stump grounded cleanly into downhill snowbank (natural ~28cm height above snow!) & steel hatchet handle
    stump_x, stump_z = body_w * 0.5 + 0.36, body_d * 0.5 + 0.12
    add_tapered_tube(bm_firewood, [to_bl(stump_x, -0.44, stump_z), to_bl(stump_x, -0.04, stump_z)], 0.18, 0.145, sides=10, knurl=0.09, seed=4.2)
    add_tapered_tube(bm_firewood, [to_bl(stump_x - 0.02, -0.03, stump_z), to_bl(stump_x + 0.16, 0.30, stump_z + 0.06)], 0.017, 0.014, sides=6)
    create_mesh_object("Cottage_Firewood", bm_firewood, mats["split_wood"], parent=cottage_root, bake_ao=True, ao_rays=10, ao_dist=0.35, auto_uv_scale=2.0)

    # Natural winter snow accumulation on chopping stump top & outer firewood stack top
    bm_prop_snow = bmesh.new()
    add_sculpted_boulder(bm_prop_snow, (stump_x + 0.04, -0.028, stump_z - 0.02), 0.115, 0.036, 0.105, seed=71.2, subdiv=2)
    add_sculpted_boulder(bm_prop_snow, (body_w * 0.5 + 0.25, 0.325, -0.14), 0.18, 0.042, 0.28, seed=74.8, subdiv=2)
    create_mesh_object("Cottage_PropSnow", bm_prop_snow, mats["snow"], parent=cottage_root, bake_ao=True, ao_rays=8, ao_dist=0.3, auto_uv_scale=1.5)

    bm_axe = bmesh.new()
    _add_beveled_box(bm_axe, (stump_x - 0.02, 0.00, stump_z), (0.14, 0.085, 0.024), rot_three=(0.15, 0.45, -0.50), bevel=0.004)
    create_mesh_object("Cottage_Hatchet", bm_axe, mats["iron"], parent=cottage_root, bake_ao=False, auto_uv_scale=2.0)

    # 3e. Carved Hexagonal Granite Stone Lantern (StoneLanternGroup) at pier head!
    lan_x, lan_z = -1.18, 0.72
    lan_y = max(WATER_Y + 0.04, sample_terrain_height(lan_x, lan_z)) - 0.03
    lan_root = create_empty("StoneLanternGroup", mat_three_to_bl(lan_x, lan_y, lan_z, ry=0.42))
    bm_lan = bmesh.new()
    bm_lan_snow = bmesh.new()

    def add_lathe_hex(bm: bmesh.types.BMesh, profile: list[tuple[float, float]], segs: int = 6, y_off: float = 0.0) -> None:
        rings = []
        for r, y in profile:
            ring = []
            for s in range(segs):
                a = (s / segs) * math.pi * 2.0
                ring.append(bm.verts.new(to_bl(math.cos(a) * r, y + y_off, math.sin(a) * r)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for s in range(segs):
                ns = (s + 1) % segs
                try:
                    bm.faces.new((r0[s], r0[ns], r1[ns], r1[s]))
                except ValueError:
                    pass
        try:
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        except ValueError:
            pass

    add_lathe_hex(bm_lan, [(0.34, 0.0), (0.29, 0.10), (0.25, 0.11), (0.21, 0.18), (0.13, 0.20), (0.092, 0.46), (0.115, 0.49), (0.090, 0.52), (0.10, 0.72), (0.15, 0.78), (0.24, 0.87), (0.22, 0.90)], segs=6)
    # 6 carved firebox corner mullions
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0
        add_tapered_tube(bm_lan, [to_bl(math.cos(a) * 0.155, 0.89, math.sin(a) * 0.155), to_bl(math.cos(a) * 0.155, 1.15, math.sin(a) * 0.155)], 0.022, 0.019, sides=6)
    # Thick carved hexagonal pagoda roof + lotus finial (宝珠)
    add_lathe_hex(bm_lan, [(0.18, 1.14), (0.42, 1.14), (0.41, 1.19), (0.25, 1.29), (0.12, 1.37), (0.055, 1.42), (0.048, 1.47), (0.016, 1.53), (0.002, 1.56)], segs=6)
    # Snow cap on stone lantern pagoda roof
    add_lathe_hex(bm_lan_snow, [(0.38, 1.195), (0.365, 1.225), (0.245, 1.315), (0.12, 1.395), (0.035, 1.435)], segs=6)
    create_mesh_object("StoneLantern_Body", bm_lan, mats["stone_lantern"], parent=lan_root, bake_ao=True, ao_rays=14, ao_dist=0.45, auto_uv_scale=2.0)
    create_mesh_object("StoneLantern_Snow", bm_lan_snow, mats["snow"], parent=lan_root, bake_ao=True, ao_rays=8, ao_dist=0.35, auto_uv_scale=1.5)

    # 3f. Weathered 16-Plank Timber Jetty (JettyGroup) with 64 Iron Bolt Heads, Deep Pilings, Bollard & Dock Props!
    jetty_root = create_empty("JettyGroup", mat_three_to_bl(-1.85, 0.0, 0.22, ry=-0.28))
    bm_jplank = bmesh.new()
    bm_jpiling = bmesh.new()
    bm_jiron = bmesh.new()
    bm_jrope = bmesh.new()
    deck_y = 0.34

    # 16 individually beveled & subtly weathered cedar deck planks + 64 forged iron bolt heads!
    for i in range(16):
        h1 = hash3(i * 3.1, 2.7, 5.1)
        h2 = hash3(i * 6.7, 1.3, 8.9)
        px = 0.08 + i * 0.172
        pw = 0.148 + (h1 - 0.5) * 0.012
        pl = 1.42 + (h2 - 0.5) * 0.06
        py = deck_y + (h1 - 0.5) * 0.008
        _add_beveled_box(bm_jplank, (px, py, (h2 - 0.5) * 0.02), (pw, 0.044, pl), rot_three=((h1 - 0.5) * 0.015, 0.0, (h2 - 0.5) * 0.018), bevel=0.007)
        for z_bolt in (-0.54, -0.44, 0.44, 0.54):
            _add_beveled_box(bm_jiron, (px, py + 0.025, z_bolt), (0.016, 0.010, 0.016))

    # Longitudinal stringer beams under deck
    for z_str in (-0.50, 0.0, 0.50):
        _add_beveled_box(bm_jplank, (1.38, deck_y - 0.08, z_str), (2.78, 0.10, 0.095), bevel=0.008)

    # 8 Mossy Wet Pilings extending ALL THE WAY DOWN (-2.42m) into the deep crystal-clear underwater riverbed!
    for x_p in (0.28, 1.02, 1.80, 2.54):
        for z_p in (-0.54, 0.54):
            top_h = deck_y + 0.32 if (x_p > 2.4 and z_p > 0) else deck_y + 0.08
            add_tapered_tube(bm_jpiling, [to_bl(x_p, -2.42, z_p), to_bl(x_p, top_h, z_p)], 0.074, 0.064, sides=10, knurl=0.06, seed=x_p * 3.1 + z_p)

    # Mooring bollard wrapped hemp rope + coiled spare rope on jetty deck!
    for turn in range(4):
        ry_t = deck_y + 0.14 + turn * 0.026
        pts_t = [to_bl(2.54 + math.cos(a) * 0.076, ry_t, 0.54 + math.sin(a) * 0.076) for a in [k / 14.0 * math.pi * 2.0 for k in range(15)]]
        add_tapered_tube(bm_jrope, pts_t, 0.013, 0.013, sides=6, cap_end=False)
    # Coiled spare rope spiral on deck
    coil_pts = []
    for k in range(42):
        ang = (k / 41.0) * math.pi * 7.5
        rad = 0.05 + (k / 41.0) * 0.16
        coil_pts.append(to_bl(1.96 + math.cos(ang) * rad, deck_y + 0.036, -0.22 + math.sin(ang) * rad))
    add_tapered_tube(bm_jrope, coil_pts, 0.014, 0.014, sides=6, cap_end=True)

    # Iron-hooped wooden bucket + wooden supply crate on jetty deck
    add_tapered_tube(bm_jplank, [to_bl(0.88, deck_y + 0.022, -0.30), to_bl(0.88, deck_y + 0.28, -0.30)], 0.10, 0.125, sides=12)
    _add_beveled_box(bm_jplank, (0.58, deck_y + 0.15, -0.36), (0.34, 0.26, 0.28), rot_three=(0.0, 0.18, 0.0), bevel=0.01)

    # Sculpted Winter Snow Accumulation Caps on jetty crate, bucket rim, piling tops & outer deck corners!
    bm_jsnow = bmesh.new()
    # Soft pillowy snow cap on supply crate top
    add_sculpted_boulder(bm_jsnow, (0.58, deck_y + 0.285, -0.36), 0.165, 0.036, 0.135, seed=81.4, subdiv=2)
    # Rounded snow mound inside/atop wooden bucket rim
    add_sculpted_boulder(bm_jsnow, (0.88, deck_y + 0.282, -0.30), 0.118, 0.034, 0.118, seed=85.7, subdiv=2)
    # Crisp little snow caps perched atop the 8 timber piling posts & mooring bollard
    for x_p in (0.28, 1.02, 1.80, 2.54):
        for z_p in (-0.54, 0.54):
            top_h = deck_y + 0.32 if (x_p > 2.4 and z_p > 0) else deck_y + 0.08
            add_sculpted_boulder(bm_jsnow, (x_p, top_h + 0.018, z_p), 0.064, 0.026, 0.064, seed=90.0 + x_p * 7.0 + z_p * 3.0, subdiv=2)
    # Wind-drifted snow banks tucked naturally along jetty plank edges (leaving warm central footpath open!)
    for sx_j, sz_j, rx_j, ry_j, rz_j, sd_j in (
        (0.24, 0.56, 0.26, 0.028, 0.14, 101.2),
        (0.32, -0.56, 0.28, 0.030, 0.15, 104.5),
        (1.28, -0.58, 0.34, 0.024, 0.12, 108.9),
        (1.52, 0.59, 0.28, 0.022, 0.11, 112.3),
        (2.34, -0.56, 0.25, 0.025, 0.13, 116.7),
        (2.62, 0.18, 0.16, 0.022, 0.24, 121.4),
    ):
        add_sculpted_boulder(bm_jsnow, (sx_j, deck_y + 0.028, sz_j), rx_j, ry_j, rz_j, seed=sd_j, subdiv=2)

    create_mesh_object("Jetty_Planks", bm_jplank, mats["cedar"], parent=jetty_root, bake_ao=True, ao_rays=12, ao_dist=0.5, auto_uv_scale=1.0)
    create_mesh_object("Jetty_Pilings", bm_jpiling, mats["piling"], parent=jetty_root, bake_ao=True, ao_rays=10, ao_dist=0.45, auto_uv_scale=1.2)
    create_mesh_object("Jetty_Bolts", bm_jiron, mats["iron"], parent=jetty_root, bake_ao=False, auto_uv_scale=2.0)
    create_mesh_object("Jetty_Ropes", bm_jrope, mats["rope"], parent=jetty_root, bake_ao=True, ao_rays=8, ao_dist=0.25, auto_uv_scale=4.0)
    create_mesh_object("Jetty_Snow", bm_jsnow, mats["snow"], parent=jetty_root, bake_ao=True, ao_rays=8, ao_dist=0.35, auto_uv_scale=1.4)


# ---------------------------------------------------------------------------
# 4. Museum-Grade Lapstrake Clinker Cedar Skiff (`SkiffGroup` + `Skiff_LanternPivot`)
# ---------------------------------------------------------------------------
def build_clinker_skiff(mats: dict[str, bpy.types.Material]) -> None:
    print("[skiff] Sculpting lapstrake clinker cedar skiff, curved ribs, woven bamboo canopy, stove & brass lantern...")
    skiff_root = create_empty("SkiffGroup")
    bm_hull = bmesh.new()
    bm_trim = bmesh.new()
    bm_awning = bmesh.new()
    bm_curtain = bmesh.new()
    bm_iron = bmesh.new()
    bm_brass = bmesh.new()
    bm_clay = bmesh.new()
    bm_celadon = bmesh.new()
    bm_crimson = bmesh.new()

    # 1. True Lapstrake Clinker Cedar Hull (stepped plank strakes, curved sheer & keel lift!)
    len_s, wid_s = 36, 18
    uv_h = bm_hull.loops.layers.uv.verify()
    grid: list[list[bmesh.types.BMVert]] = []
    for ix in range(len_s + 1):
        u = ix / len_s
        t = u * 2.0 - 1.0
        x = t * 1.37
        half_beam = 0.47 * max(0.22, math.sin(u * math.pi) ** 0.54)
        keel_lift = 0.16 * t * t
        sheer = 0.19 * t * t + (0.11 * t * t * t if t > 0 else 0.055 * t * t)
        row: list[bmesh.types.BMVert] = []
        for iz in range(wid_s + 1):
            v = iz / wid_s
            s = v * 2.0 - 1.0
            abs_s = abs(s)
            z = s * half_beam * (0.48 + 0.52 * (abs_s**0.55))
            # True stepped lapstrake clinker strake ridges!
            strake_step = ((abs_s * 5.0) % 1.0) * 0.012 if abs_s > 0.25 else 0.0
            y = -0.04 + keel_lift + (0.265 + sheer - keel_lift) * (abs_s**1.75) + strake_step
            row.append(bm_hull.verts.new(to_bl(x, y, z)))
        grid.append(row)
    for ix in range(len_s):
        for iz in range(wid_s):
            a, b, c, d = grid[ix][iz], grid[ix + 1][iz], grid[ix + 1][iz + 1], grid[ix][iz + 1]
            f = bm_hull.faces.new((a, d, c, b))
            for lp, uv_c in zip(f.loops, ((ix / len_s * 2.4, iz / wid_s * 2.0), (ix / len_s * 2.4, (iz + 1) / wid_s * 2.0), ((ix + 1) / len_s * 2.4, (iz + 1) / wid_s * 2.0), ((ix + 1) / len_s * 2.4, iz / wid_s * 2.0))):
                lp[uv_h].uv = uv_c

    # Slatted Cedar Floorboards + Thwarts + Bow Deck
    for s in range(-4, 5):
        _add_beveled_box(bm_hull, (0.0, 0.058, s * 0.048), (1.66, 0.022, 0.040), bevel=0.003)
    _add_beveled_box(bm_hull, (-0.76, 0.23, 0.0), (0.22, 0.038, 0.66), bevel=0.005)
    _add_beveled_box(bm_hull, (0.76, 0.23, 0.0), (0.22, 0.038, 0.66), bevel=0.005)
    _add_beveled_box(bm_hull, (1.08, 0.32, 0.0), (0.38, 0.034, 0.36), rot_three=(0.0, 0.0, 0.16), bevel=0.005)

    # Port & Starboard curved gunwale rubbing strakes + 13 curved interior structural ribs + transoms
    for side in (-1.0, 1.0):
        g_pts = []
        for i in range(21):
            u = i / 20.0
            t = u * 2.0 - 1.0
            x = t * 1.37
            hb = 0.47 * max(0.22, math.sin(u * math.pi) ** 0.54)
            sh = 0.19 * t * t + (0.11 * t * t * t if t > 0 else 0.055 * t * t)
            g_pts.append(to_bl(x, 0.235 + sh, side * hb * 1.01))
        add_tapered_tube(bm_trim, g_pts, 0.024, 0.022, sides=6)

    for r in range(13):
        u = 0.12 + (r / 12.0) * 0.76
        t = u * 2.0 - 1.0
        x = t * 1.37
        hb = 0.44 * max(0.24, math.sin(u * math.pi) ** 0.54)
        kl = 0.16 * t * t
        sh = 0.19 * t * t + (0.11 * t * t * t if t > 0 else 0.055 * t * t)
        rib_pts = [
            to_bl(x, 0.22 + sh, -hb * 0.94),
            to_bl(x, 0.045 + kl * 0.8, -hb * 0.46),
            to_bl(x, -0.015 + kl, 0.0),
            to_bl(x, 0.045 + kl * 0.8, hb * 0.46),
            to_bl(x, 0.22 + sh, hb * 0.94),
        ]
        add_tapered_tube(bm_trim, rib_pts, 0.012, 0.012, sides=5, cap_end=False)
    _add_beveled_box(bm_trim, (1.34, 0.36, 0.0), (0.048, 0.25, 0.25), rot_three=(0.0, 0.0, -0.36), bevel=0.005)
    _add_beveled_box(bm_trim, (-1.34, 0.30, 0.0), (0.048, 0.25, 0.25), rot_three=(0.0, 0.0, 0.34), bevel=0.005)

    # 2. Arched Woven Bamboo Canopy (乌篷) shifted mid-aft (-0.28) + 6 Curved Hoops + Rolled Indigo Curtains!
    aw_off_x = -0.28
    uv_a = bm_awning.loops.layers.uv.verify()
    ag: list[list[bmesh.types.BMVert]] = []
    for ix in range(21):
        u = ix / 20.0
        x = aw_off_x - 0.51 + u * 0.98
        crown = math.sin(u * math.pi) * 0.018
        row = []
        for ia in range(25):
            v = ia / 24.0
            ang = (v - 0.5) * math.pi * 1.07
            z = math.sin(ang) * 0.43
            y = 0.225 + math.cos(ang) * (0.46 + crown)
            row.append(bm_awning.verts.new(to_bl(x, y, z)))
        ag.append(row)
    for ix in range(20):
        for ia in range(24):
            a, b, c, d = ag[ix][ia], ag[ix + 1][ia], ag[ix + 1][ia + 1], ag[ix][ia + 1]
            f = bm_awning.faces.new((a, b, c, d))
            for lp, uv_c in zip(f.loops, ((ix / 20.0 * 1.8, ia / 24.0 * 2.0), ((ix + 1) / 20.0 * 1.8, ia / 24.0 * 2.0), ((ix + 1) / 20.0 * 1.8, (ia + 1) / 24.0 * 2.0), (ix / 20.0 * 1.8, (ia + 1) / 24.0 * 2.0))):
                lp[uv_a].uv = uv_c

    for xp in (-0.50, -0.31, -0.11, 0.09, 0.28, 0.46):
        hp = [to_bl(aw_off_x + xp, 0.225 + math.cos((ia / 14.0 - 0.5) * math.pi * 1.07) * 0.474, math.sin((ia / 14.0 - 0.5) * math.pi * 1.07) * 0.44) for ia in range(15)]
        add_tapered_tube(bm_trim, hp, 0.015, 0.015, sides=6)
    for side in (-1.0, 1.0):
        add_tapered_tube(bm_curtain, [to_bl(aw_off_x - 0.49, 0.255, side * 0.448), to_bl(aw_off_x + 0.45, 0.255, side * 0.448)], 0.036, 0.038, sides=9, knurl=0.08, seed=side + 2.0)

    # 3. Interior Red-Clay Charcoal Brazier + Glazed Celadon Teapot + 2 Cups + Lacquer Tray + Bow Iron Crane!
    _add_beveled_box(bm_trim, (-0.04, 0.078, 0.12), (0.32, 0.018, 0.24), rot_three=(0.0, -0.18, 0.0), bevel=0.004)
    # Clay brazier body
    add_tapered_tube(bm_clay, [to_bl(-0.28, 0.07, 0.16), to_bl(-0.28, 0.13, 0.16), to_bl(-0.28, 0.20, 0.16)], 0.068, 0.080, sides=14)
    # Celadon wine kettle + curved spout + handle + 2 tiny cups on tray
    add_tapered_tube(bm_celadon, [to_bl(-0.28, 0.195, 0.16), to_bl(-0.28, 0.24, 0.16), to_bl(-0.28, 0.30, 0.16), to_bl(-0.28, 0.33, 0.16)], 0.042, 0.024, sides=14)
    add_tapered_tube(bm_celadon, [to_bl(-0.24, 0.24, 0.16), to_bl(-0.20, 0.29, 0.16)], 0.012, 0.007, sides=6)
    for cx, cz in ((-0.08, 0.09), (0.02, 0.14)):
        add_tapered_tube(bm_celadon, [to_bl(cx, 0.088, cz), to_bl(cx, 0.122, cz)], 0.016, 0.022, sides=10)

    # Forged iron bow lantern crane mounted on port-bow gunwale
    add_tapered_tube(
        bm_iron,
        [to_bl(0.96, 0.26, -0.26), to_bl(1.05, 0.78, -0.32), to_bl(1.22, 1.08, -0.36), to_bl(1.38, 1.04, -0.38)],
        0.019,
        0.011,
        sides=7,
    )

    create_mesh_object("Skiff_Hull", bm_hull, mats["cedar"], parent=skiff_root, bake_ao=True, ao_rays=12, ao_dist=0.5, auto_uv_scale=None)
    create_mesh_object("Skiff_Trim", bm_trim, mats["dark_trim"], parent=skiff_root, bake_ao=True, ao_rays=10, ao_dist=0.35, auto_uv_scale=1.5)
    create_mesh_object("Skiff_Awning", bm_awning, mats["awning"], parent=skiff_root, bake_ao=True, ao_rays=10, ao_dist=0.4, auto_uv_scale=None)
    create_mesh_object("Skiff_Curtains", bm_curtain, mats["indigo"], parent=skiff_root, bake_ao=True, ao_rays=8, ao_dist=0.3, auto_uv_scale=2.0)
    create_mesh_object("Skiff_IronCrane", bm_iron, mats["iron"], parent=skiff_root, bake_ao=False, auto_uv_scale=2.0)
    create_mesh_object("Skiff_Brazier", bm_clay, mats["clay"], parent=skiff_root, bake_ao=True, ao_rays=8, ao_dist=0.25, auto_uv_scale=3.0)
    create_mesh_object("Skiff_Celadon", bm_celadon, mats["celadon"], parent=skiff_root, bake_ao=False, auto_uv_scale=3.0)

    # 4. Swinging Ornate Hexagonal Bow Lantern (`Skiff_LanternPivot`)
    lan_piv = create_empty("Skiff_LanternPivot", mat_three_to_bl(1.38, 1.03, -0.38), parent=skiff_root)
    bm_lframe = bmesh.new()
    add_tapered_tube(bm_lframe, [to_bl(0.0, 0.0, 0.0), to_bl(0.0, -0.13, 0.0)], 0.004, 0.004, sides=5)
    add_tapered_tube(bm_lframe, [to_bl(0.0, -0.125, 0.0), to_bl(0.0, -0.16, 0.0)], 0.095, 0.128, sides=6)
    add_tapered_tube(bm_lframe, [to_bl(0.0, -0.37, 0.0), to_bl(0.0, -0.405, 0.0)], 0.122, 0.090, sides=6)
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0 + math.pi / 6.0
        add_tapered_tube(bm_lframe, [to_bl(math.cos(a) * 0.106, -0.15, math.sin(a) * 0.106), to_bl(math.cos(a) * 0.106, -0.38, math.sin(a) * 0.106)], 0.006, 0.006, sides=5)
        bmesh.ops.create_icosphere(bm_brass, subdivisions=1, radius=0.011, matrix=Matrix.Translation(to_bl(math.cos(a) * 0.122, -0.154, math.sin(a) * 0.122)))
        bmesh.ops.create_icosphere(bm_brass, subdivisions=1, radius=0.010, matrix=Matrix.Translation(to_bl(math.cos(a) * 0.118, -0.376, math.sin(a) * 0.118)))
    bmesh.ops.create_icosphere(bm_brass, subdivisions=2, radius=0.020, matrix=Matrix.Translation(to_bl(0.0, -0.112, 0.0)))
    bmesh.ops.create_icosphere(bm_brass, subdivisions=1, radius=0.014, matrix=Matrix.Translation(to_bl(0.0, -0.416, 0.0)))
    for s in range(5):
        sa = (s / 5.0) * math.pi * 2.0
        add_tapered_tube(bm_crimson, [to_bl(math.cos(sa) * 0.006, -0.432, math.sin(sa) * 0.006), to_bl(math.cos(sa) * 0.015, -0.53, math.sin(sa) * 0.015)], 0.0035, 0.002, sides=4)

    bm_lcore = bmesh.new()
    add_tapered_tube(bm_lcore, [to_bl(0.0, -0.155, 0.0), to_bl(0.0, -0.375, 0.0)], 0.098, 0.092, sides=6, uv_v_scale=1.0)
    create_mesh_object("Skiff_LanternCore", bm_lcore, mats["window_glow"], parent=lan_piv, bake_ao=False, auto_uv_scale=None)
    create_mesh_object("Skiff_LanternCage", bm_lframe, mats["dark_trim"], parent=lan_piv, bake_ao=False, auto_uv_scale=3.0)
    create_mesh_object("Skiff_LanternBrass", bm_brass, mats["brass"], parent=lan_piv, bake_ao=False, auto_uv_scale=3.0)
    create_mesh_object("Skiff_LanternTassel", bm_crimson, mats["crimson"], parent=lan_piv, bake_ao=False, auto_uv_scale=3.0)


# ---------------------------------------------------------------------------
# Main Build & Draco GLB Export
# ---------------------------------------------------------------------------
def main() -> None:
    os.makedirs(OUT_ASSETS_DIR, exist_ok=True)
    os.makedirs(OUT_TEX_DIR, exist_ok=True)

    # Clear default Blender scene
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # 1. Generate crisp WebP PBR texture sets + photoreal RGBA alpha-cutout botanical atlases
    generate_webp_pbr_textures()
    generate_botanical_alpha_atlases()

    # 2. Create named placeholder PBR materials (scene.ts upgrades them with full TSL shaders + WebP PBR maps!)
    mats = {
        "granite": get_or_create_material("Mat_Granite", (0.36, 0.37, 0.40), 0.78, 0.04),
        "stone_lantern": get_or_create_material("Mat_StoneLantern", (0.24, 0.25, 0.27), 0.90, 0.02),
        "root": get_or_create_material("Mat_CutawayRoot", (0.46, 0.35, 0.22), 0.90, 0.0),
        "riverbed": get_or_create_material("Mat_Riverbed", (0.22, 0.30, 0.29), 0.52, 0.04),
        "fern": get_or_create_material("Mat_WoodlandFern", (0.16, 0.34, 0.11), 0.72, 0.0),
        "bark": get_or_create_material("Mat_PineBark", (0.24, 0.17, 0.12), 0.88, 0.0),
        "spruce": get_or_create_material("Mat_SpruceNeedle", (0.06, 0.14, 0.10), 0.84, 0.02),
        "snow": get_or_create_material("Mat_SnowPillow", (0.86, 0.90, 0.95), 0.84, 0.0),
        "bamboo": get_or_create_material("Mat_BambooCulm", (0.22, 0.34, 0.18), 0.48, 0.04),
        "bamboo_leaf": get_or_create_material("Mat_BambooLeaf", (0.11, 0.22, 0.10), 0.60, 0.0),
        "cedar": get_or_create_material("Mat_CedarTimber", (0.34, 0.22, 0.14), 0.72, 0.03),
        "piling": get_or_create_material("Mat_WetPiling", (0.22, 0.16, 0.11), 0.52, 0.04),
        "dark_trim": get_or_create_material("Mat_DarkTrim", (0.12, 0.08, 0.06), 0.88, 0.0),
        "clay_tile": get_or_create_material("Mat_ClayTile", (0.20, 0.22, 0.26), 0.84, 0.04),
        "window_glow": get_or_create_material("Mat_WindowGlow", (1.0, 0.76, 0.38), 0.35, 0.0),
        "split_wood": get_or_create_material("Mat_SplitWood", (0.58, 0.44, 0.28), 0.82, 0.0),
        "iron": get_or_create_material("Mat_ForgedIron", (0.15, 0.17, 0.20), 0.36, 0.86),
        "rope": get_or_create_material("Mat_HempRope", (0.58, 0.48, 0.32), 0.88, 0.0),
        "awning": get_or_create_material("Mat_BambooAwning", (0.16, 0.13, 0.10), 0.96, 0.0),
        "indigo": get_or_create_material("Mat_IndigoCurtain", (0.11, 0.17, 0.24), 0.88, 0.02),
        "clay": get_or_create_material("Mat_ClayBrazier", (0.38, 0.20, 0.15), 0.90, 0.0),
        "celadon": get_or_create_material("Mat_Celadon", (0.48, 0.62, 0.58), 0.14, 0.06),
        "brass": get_or_create_material("Mat_AntiqueBrass", (0.76, 0.61, 0.33), 0.28, 0.88),
        "crimson": get_or_create_material("Mat_CrimsonSilk", (0.58, 0.11, 0.09), 0.62, 0.0),
    }

    # 3. Sculpt all hero & organic assemblies
    build_geological_cove(mats)
    build_spruce_forest_and_bamboo(mats)
    build_cottage_lantern_jetty(mats)
    build_clinker_skiff(mats)

    # Report total polygon count
    total_tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[build] Total Blender sculpted geometry: {len(bpy.data.objects)} objects, {total_tris:,} triangles")

    # Save optional .blend inside studio/ (gitignored) for rapid local visual inspection
    blend_path = os.path.join(os.path.dirname(__file__), "snowy_river.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # 4. Export Draco-compressed GLB with SINGLE active linear AO vertex color (`COLOR_0`), UVs, and normals!
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_attributes=False,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=12,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=10,
        export_draco_color_quantization=8,
    )

    # Report final total asset footprint against <= 3.0 MB budget!
    total_bytes = 0
    for root, _, files in os.walk(OUT_ASSETS_DIR):
        for fn in sorted(files):
            fp = os.path.join(root, fn)
            sz = os.path.getsize(fp)
            total_bytes += sz
            print(f"  {os.path.relpath(fp, OUT_ASSETS_DIR):36s} {sz / 1024:7.1f} KB")
    print(f"[budget] TOTAL public/assets/three-snowy-river/: {total_bytes / (1024 * 1024):.2f} MB (limit: 3.00 MB)")


if __name__ == "__main__":
    main()
