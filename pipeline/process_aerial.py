"""Build Hoboken's 2025 leaf-off aerial mosaic & NDVI layer from NJOGIS 2025 COGs on AWS S3.

Outputs:
- data/aerial-2025.jpg           (2100 x 3150 px aligned to SCENE_MIN_E..SCENE_MAX_E, SCENE_MIN_N..SCENE_MAX_N in EPSG:3424)
- data/aerial-2025-bounds.json   (exact EPSG:3424 local coordinates + WGS84 4-corner quad for MapLibre image source)
- sources/raw/aerial_2025_rgb_ndvi.npz (downsampled 3ft-aligned RGB + NDVI arrays for sampling per-building roof colors & green roofs)
"""
import concurrent.futures
import json
import time
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject

from config import (
    CRS_LOCAL,
    CRS_WGS84,
    DATA_DIR,
    NJOGIS_2025_COG_BASE,
    ORIGIN_E,
    ORIGIN_N,
    SCENE_MAX_E,
    SCENE_MAX_N,
    SCENE_MIN_E,
    SCENE_MIN_N,
    SOURCES_AERIAL,
    SOURCES_RAW,
)

# Exact 2025/cog quadrant tiles covering Hoboken (E=[618000, 625000], N=[692000, 702500])
# Parent grid: K6D6 (615-620k, 695-700k), K6D7 (620-625k, 695-700k),
#              K6D10 (615-620k, 690-695k), K6D11 (620-625k, 690-695k),
#              K6D2 (615-620k, 700-705k), K6D3 (620-625k, 700-705k)
HOBOKEN_COG_TILES = [
    "K6D2_SE.tif",
    "K6D3_SW.tif",
    "K6D3_SE.tif",
    "K6D6_NE.tif",
    "K6D6_SE.tif",
    "K6D7_NW.tif",
    "K6D7_NE.tif",
    "K6D7_SW.tif",
    "K6D7_SE.tif",
    "K6D10_NE.tif",
    "K6D11_NW.tif",
    "K6D11_NE.tif",
]

# Output resolution: 3.333 ft/px -> 2100 x 3000 px (~1.0 m/px crisp web mosaic!)
OUT_W = 2100
OUT_H = 3000


def fetch_ortho_top_backdrop() -> np.ndarray:
    """Fetch NJOGIS Ortho_Top ImageServer backdrop covering full scene (fills water/NJ-NY edge smoothly)."""
    params = urllib.parse.urlencode(
        {
            "bbox": f"{SCENE_MIN_E},{SCENE_MIN_N},{SCENE_MAX_E},{SCENE_MAX_N}",
            "bboxSR": "3424",
            "imageSR": "3424",
            "size": f"{OUT_W},{OUT_H}",
            "format": "jpg",
            "f": "image",
        }
    )
    url = "https://maps.nj.gov/arcgis/rest/services/Basemap/Ortho_Top/ImageServer/exportImage?" + params
    req = urllib.request.Request(url, headers={"User-Agent": "OpenHoboken/0.1"})
    with urllib.request.urlopen(req, timeout=45) as r:
        img = Image.open(BytesIO(r.read())).convert("RGB")
    if img.size != (OUT_W, OUT_H):
        img = img.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    return np.array(img, dtype=np.uint8, copy=True)


def download_or_open_cog(name: str) -> Path:
    SOURCES_AERIAL.mkdir(parents=True, exist_ok=True)
    dest = SOURCES_AERIAL / name
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    url = NJOGIS_2025_COG_BASE + name
    tmp = dest.with_suffix(".tif.part")
    req = urllib.request.Request(url, headers={"User-Agent": "OpenHoboken/0.1"})
    with urllib.request.urlopen(req, timeout=180) as r, tmp.open("wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    tmp.replace(dest)
    print(f"  [cog]  {name} ({dest.stat().st_size / 1e6:.1f} MB)")
    return dest


def read_cog_downsampled(name: str) -> tuple[str, tuple[float, float, float, float], np.ndarray]:
    """Read a 2025 COG tile (4-band uint16 RGB+NIR) downsampled directly to ~750x750 for fast mosaicking."""
    path = download_or_open_cog(name)
    with rasterio.open(path) as ds:
        # 2500 ft tile at ~3.333 ft/px = 750x750 px (decimate 5000 -> 750)
        data = ds.read(
            out_shape=(ds.count, 750, 750),
            resampling=Resampling.average,
        )
        bounds = (ds.bounds.left, ds.bounds.bottom, ds.bounds.right, ds.bounds.top)
        return name, bounds, data


def build_2025_mosaic(use_cogs: bool = True):
    t0 = time.time()
    print("=== Building 2025 Hoboken Aerial Mosaic & NDVI ===")
    rgb_canvas = fetch_ortho_top_backdrop()
    print(f"  Fetched Ortho_Top backdrop ({OUT_W}x{OUT_H}) in {time.time() - t0:.1f}s")

    ndvi_canvas = np.full((OUT_H, OUT_W), np.nan, dtype=np.float32)
    source_note = "NJOGIS Ortho_Top ImageServer"

    if use_cogs:
        print(f"  Downloading & mosaicking {len(HOBOKEN_COG_TILES)} NJOGIS 2025 4-band COGs (6-in RGB+NIR)...")
        tile_results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            futs = [ex.submit(read_cog_downsampled, name) for name in HOBOKEN_COG_TILES]
            for fut in concurrent.futures.as_completed(futs):
                try:
                    tile_results.append(fut.result())
                except Exception as e:
                    print(f"  [warn] COG failed: {e}")

        if tile_results:
            # Determine robust global uint16 -> uint8 stretch across all 2025 tiles (2nd to 99.2nd percentile)
            all_rgb = np.concatenate([d[:3].reshape(3, -1)[:, ::16] for _, _, d in tile_results], axis=1)
            p_lo = np.percentile(all_rgb, 1.5, axis=1)
            p_hi = np.percentile(all_rgb, 99.2, axis=1)
            print(f"  2025 uint16 stretch p1.5={p_lo.round(0).tolist()} p99.2={p_hi.round(0).tolist()}")

            px_ft_x = (SCENE_MAX_E - SCENE_MIN_E) / OUT_W
            px_ft_y = (SCENE_MAX_N - SCENE_MIN_N) / OUT_H

            for name, (left, bottom, right, top), data in tile_results:
                # Convert 16-bit RGB -> balanced 8-bit sRGB with slight gamma lift for crispness
                rgb16 = data[:3].astype(np.float32)
                norm = np.clip((rgb16 - p_lo[:, None, None]) / np.maximum(p_hi[:, None, None] - p_lo[:, None, None], 1.0), 0.0, 1.0)
                rgb8 = np.round(np.power(norm, 0.90) * 255.0).astype(np.uint8)
                rgb8 = np.transpose(rgb8, (1, 2, 0))  # H, W, 3

                # Compute NDVI = (NIR - Red) / (NIR + Red) from Band 4 (NIR) and Band 1 (Red)
                red = data[0].astype(np.float32)
                nir = data[3].astype(np.float32)
                ndvi = (nir - red) / np.maximum(nir + red, 1.0)

                # Place into destination canvas coordinates
                c0 = int(round((left - SCENE_MIN_E) / px_ft_x))
                c1 = int(round((right - SCENE_MIN_E) / px_ft_x))
                r0 = int(round((SCENE_MAX_N - top) / px_ft_y))
                r1 = int(round((SCENE_MAX_N - bottom) / px_ft_y))

                dst_w = max(1, c1 - c0)
                dst_h = max(1, r1 - r0)
                tile_img = np.asarray(Image.fromarray(rgb8).resize((dst_w, dst_h), Image.Resampling.BILINEAR))
                ndvi_img = np.asarray(Image.fromarray(ndvi).resize((dst_w, dst_h), Image.Resampling.BILINEAR))
                raw_nonzero = (data[:3].sum(axis=0) > 0).astype(np.uint8) * 255
                valid_img = np.asarray(Image.fromarray(raw_nonzero).resize((dst_w, dst_h), Image.Resampling.NEAREST)) > 127

                # Clip to canvas bounds
                sc0 = max(0, -c0)
                sr0 = max(0, -r0)
                dc0 = max(0, c0)
                dr0 = max(0, r0)
                dc1 = min(OUT_W, c1)
                dr1 = min(OUT_H, r1)
                if dc1 > dc0 and dr1 > dr0:
                    patch = tile_img[sr0 : sr0 + (dr1 - dr0), sc0 : sc0 + (dc1 - dc0)]
                    ndvi_patch = ndvi_img[sr0 : sr0 + (dr1 - dr0), sc0 : sc0 + (dc1 - dc0)]
                    valid = valid_img[sr0 : sr0 + (dr1 - dr0), sc0 : sc0 + (dc1 - dc0)]
                    rgb_canvas[dr0:dr1, dc0:dc1][valid] = patch[valid]
                    ndvi_canvas[dr0:dr1, dc0:dc1][valid] = ndvi_patch[valid]
            source_note = f"NJOGIS 2025 6-inch 4-band COG Orthoimagery ({len(tile_results)} tiles, s3://njogis-imagery/2025/cog/)"

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    out_jpg = DATA_DIR / "aerial-2025.jpg"
    Image.fromarray(rgb_canvas).save(out_jpg, quality=86, optimize=True, progressive=True)

    # Compute exact WGS84 4-corner quad [NW, NE, SE, SW] for MapLibre GL image source!
    to_wgs = Transformer.from_crs(CRS_LOCAL, CRS_WGS84, always_xy=True)
    nw = list(to_wgs.transform(SCENE_MIN_E, SCENE_MAX_N))
    ne = list(to_wgs.transform(SCENE_MAX_E, SCENE_MAX_N))
    se = list(to_wgs.transform(SCENE_MAX_E, SCENE_MIN_N))
    sw = list(to_wgs.transform(SCENE_MIN_E, SCENE_MIN_N))

    bounds_meta = {
        "source": source_note,
        "year": 2025,
        "width": OUT_W,
        "height": OUT_H,
        "crs": CRS_LOCAL,
        "origin_e": ORIGIN_E,
        "origin_n": ORIGIN_N,
        "min_e": SCENE_MIN_E,
        "max_e": SCENE_MAX_E,
        "min_n": SCENE_MIN_N,
        "max_n": SCENE_MAX_N,
        "local_bounds": [
            SCENE_MIN_E - ORIGIN_E,
            SCENE_MIN_N - ORIGIN_N,
            SCENE_MAX_E - ORIGIN_E,
            SCENE_MAX_N - ORIGIN_N,
        ],
        "wgs84_quad": [
            [round(nw[0], 6), round(nw[1], 6)],
            [round(ne[0], 6), round(ne[1], 6)],
            [round(se[0], 6), round(se[1], 6)],
            [round(sw[0], 6), round(sw[1], 6)],
        ],
    }
    (DATA_DIR / "aerial-2025-bounds.json").write_text(json.dumps(bounds_meta, indent=2), encoding="utf-8")

    # Save RGB + NDVI numpy array for roof color & green-roof sampling in build_city.py
    np.savez_compressed(
        SOURCES_RAW / "aerial_2025_rgb_ndvi.npz",
        rgb=rgb_canvas,
        ndvi=ndvi_canvas,
        min_e=np.float64(SCENE_MIN_E),
        max_e=np.float64(SCENE_MAX_E),
        min_n=np.float64(SCENE_MIN_N),
        max_n=np.float64(SCENE_MAX_N),
    )
    print(f"Wrote data/aerial-2025.jpg ({out_jpg.stat().st_size / 1e3:.0f} KB) in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    build_2025_mosaic(use_cogs=True)
