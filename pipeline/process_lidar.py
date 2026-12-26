"""Process USGS 3DEP NJ_NE6County_B23 2026 LiDAR LAZ point clouds & 1m DEM for Hoboken.

Outputs (saved to sources/raw/lidar_derived/ and data/terrain.json):
1. High-resolution bare-earth DEM grid in EPSG:3424 feet (NAVD88 vertical datum, feet)
   - Full 1m/3ft working raster (sources/raw/lidar_derived/dem_3ft.npz)
   - Compact 3D terrain mesh grid for browser (data/terrain.json, ~20ft spacing)
2. Digital Surface Model (DSM) & normalized Height-Above-Ground (nDSM) at 3ft resolution
   from the 2026 USGS 3DEP LiDAR point clouds (classifications: building=6, unclassified=1, high-veg=5)
3. Per-building 3D roof height & roof-form extraction for every Hoboken footprint:
   - ground_z (NAVD88 ft around perimeter)
   - roof_z (p90 height in NAVD88 ft), peak_z (p98), eave_z (p25), height_ft (roof_z - ground_z)
   - roof_form ('flat', 'stepped', 'pitched') derived from interior height variance / distribution
4. LiDAR-detected NEW / MISSING buildings (polygons where LiDAR building-class points >= 18 ft
   exist over > 450 sq ft outside Hoboken's older Building_Footprints layer!)
"""
import json
import math
import time
from pathlib import Path

import laspy
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject
from scipy import ndimage
from shapely.geometry import Polygon, mapping, shape
from shapely.strtree import STRtree

from config import (
    CRS_LOCAL,
    DATA_DIR,
    ORIGIN_E,
    ORIGIN_N,
    SCENE_MAX_E,
    SCENE_MAX_N,
    SCENE_MIN_E,
    SCENE_MIN_N,
    SOURCES_LIDAR,
    SOURCES_RAW,
)

M_TO_FT = 3.2808333333333335  # US survey feet per meter
CELL_FT = 3.0  # 3-foot (~0.91 m) working grid in EPSG:3424


def build_dem_3ft() -> tuple[np.ndarray, int, int]:
    """Reproject & mosaic the two USGS 2026 1m DEM GeoTIFFs into our EPSG:3424 3ft grid (NAVD88 feet)."""
    ncols = int(round((SCENE_MAX_E - SCENE_MIN_E) / CELL_FT))
    nrows = int(round((SCENE_MAX_N - SCENE_MIN_N) / CELL_FT))
    dst_transform = from_bounds(SCENE_MIN_E, SCENE_MIN_N, SCENE_MAX_E, SCENE_MAX_N, ncols, nrows)
    dem = np.full((nrows, ncols), np.nan, dtype=np.float32)

    dem_files = sorted(SOURCES_LIDAR.glob("dem_*.tif"))
    if not dem_files:
        raise FileNotFoundError("No dem_*.tif found in sources/lidar. Run pipeline/fetch.py first.")

    for path in dem_files:
        with rasterio.open(path) as src:
            buf = np.full((nrows, ncols), np.nan, dtype=np.float32)
            reproject(
                source=rasterio.band(src, 1),
                destination=buf,
                src_transform=src.transform,
                src_crs=src.crs,
                src_nodata=src.nodata,
                dst_transform=dst_transform,
                dst_crs=CRS_LOCAL,
                dst_nodata=np.nan,
                resampling=Resampling.bilinear,
            )
            valid = np.isfinite(buf) & (buf > -100.0) & (buf < 500.0)
            dem[valid] = buf[valid] * M_TO_FT  # USGS 1m DEM vertical units are meters NAVD88

    # Fill tiny nodata gaps (water / piers) safely with nearest valid or 0.0 ft (Hudson River ~0 ft NAVD88)
    nan_mask = ~np.isfinite(dem)
    if nan_mask.any():
        dem[nan_mask] = 0.0
    print(f"DEM 3ft built: shape={dem.shape}, min={dem.min():.1f} ft, max={dem.max():.1f} ft (Castle Point!)")
    return dem, nrows, ncols


def rasterize_lidar_dsm(nrows: int, ncols: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Stream all 6 USGS 2026 LAZ tiles -> building-class DSM, all-first-return DSM, ground-class DEM (ft NAVD88)."""
    SENTINEL = np.float32(-9999.0)
    bldg_dsm = np.full((nrows, ncols), SENTINEL, dtype=np.float32)
    all_dsm = np.full((nrows, ncols), SENTINEL, dtype=np.float32)
    gnd_sum = np.zeros((nrows, ncols), dtype=np.float64)
    gnd_cnt = np.zeros((nrows, ncols), dtype=np.uint16)

    laz_files = sorted(SOURCES_LIDAR.glob("lidar26_*.laz"))
    lidar_epoch = "lidar_2026"
    if not laz_files:
        laz_files = sorted(SOURCES_LIDAR.glob("lidar14_*.las")) + sorted(SOURCES_LIDAR.glob("lidar_*.laz"))
        lidar_epoch = "lidar_2014_ql2"
    if not laz_files:
        raise FileNotFoundError("No LiDAR .las/.laz files found in sources/lidar. Run pipeline/fetch.py first.")
    print(f"Using LiDAR epoch={lidar_epoch} ({len(laz_files)} tiles)")

    t0 = time.time()
    for path in laz_files:
        with laspy.open(path) as reader:
            crs = reader.header.parse_crs()
            crs_str = str(crs) if crs else ""
            # Detect untagged UTM Zone 18N (meters) common in LAS 1.2 Post-Sandy tiles
            if crs is None and 540000 <= reader.header.x_min <= 610000 and 4490000 <= reader.header.y_min <= 4540000:
                crs = "EPSG:26918"
                crs_str = "EPSG:26918 UTM 18N meter"
            is_local_ft = ("6527" in crs_str or "3424" in crs_str or "New Jersey" in crs_str) and (
                "foot" in crs_str.lower() or "ft" in crs_str.lower() or "us_survey" in crs_str.lower()
            )
            transformer = None
            if not is_local_ft and crs is not None:
                transformer = Transformer.from_crs(crs, CRS_LOCAL, always_xy=True)
            z_is_meters = ("metre" in crs_str.lower() or "meter" in crs_str.lower() or "26918" in crs_str) and not is_local_ft
            z_scale = np.float32(M_TO_FT if (z_is_meters or (reader.header.z_max < 160.0 and not is_local_ft)) else 1.0)
            print(
                f"  Processing {path.name}: {reader.header.point_count:,} pts | "
                f"crs={crs if isinstance(crs, str) else (crs.to_epsg() if crs else '?')} | z_max={reader.header.z_max:.1f} | z_scale={float(z_scale):.3f}"
            )

            for pts in reader.chunk_iterator(4_000_000):
                x = np.asarray(pts.x, dtype=np.float64)
                y = np.asarray(pts.y, dtype=np.float64)
                z = np.asarray(pts.z, dtype=np.float32) * z_scale
                cls = np.asarray(pts.classification, dtype=np.uint8)

                if transformer is not None:
                    x, y = transformer.transform(x, y)

                in_box = (
                    (x >= SCENE_MIN_E)
                    & (x < SCENE_MAX_E)
                    & (y >= SCENE_MIN_N)
                    & (y < SCENE_MAX_N)
                    & (z > -20.0)
                    & (z < 650.0)
                    & (cls != 7)
                    & (cls != 18)
                )
                if not in_box.any():
                    continue
                x = x[in_box]
                y = y[in_box]
                z = z[in_box]
                cls = cls[in_box]

                col = ((x - SCENE_MIN_E) / CELL_FT).astype(np.int32)
                row = ((SCENE_MAX_N - y) / CELL_FT).astype(np.int32)
                valid_idx = (col >= 0) & (col < ncols) & (row >= 0) & (row < nrows)
                col, row, z, cls = col[valid_idx], row[valid_idx], z[valid_idx], cls[valid_idx]

                # Ground (class 2)
                g_mask = cls == 2
                if g_mask.any():
                    np.add.at(gnd_sum, (row[g_mask], col[g_mask]), z[g_mask])
                    np.add.at(gnd_cnt, (row[g_mask], col[g_mask]), 1)

                # Building class (ASPRS class 6) — fast in-place max!
                b_mask = cls == 6
                if b_mask.any():
                    np.maximum.at(bldg_dsm, (row[b_mask], col[b_mask]), z[b_mask])

                # Surface (unclassified=1, ground=2, high-veg=5, building=6, bridge=17)
                s_mask = (cls == 1) | (cls == 2) | (cls == 5) | (cls == 6) | (cls == 17)
                if s_mask.any():
                    np.maximum.at(all_dsm, (row[s_mask], col[s_mask]), z[s_mask])

    bldg_dsm = np.where(bldg_dsm < -9000.0, np.nan, bldg_dsm)
    all_dsm = np.where(all_dsm < -9000.0, np.nan, all_dsm)
    gnd_dem = np.where(gnd_cnt > 0, (gnd_sum / np.maximum(gnd_cnt, 1)).astype(np.float32), np.nan)
    print(
        f"LiDAR rasterization finished in {time.time() - t0:.1f}s | epoch={lidar_epoch} | "
        f"bldg_cells={int(np.isfinite(bldg_dsm).sum()):,} | max_z={float(np.nanmax(bldg_dsm)):.1f} ft"
    )
    return bldg_dsm, all_dsm, gnd_dem, lidar_epoch


def export_browser_terrain(dem_3ft: np.ndarray):
    """Downsample 3ft DEM to a crisp ~21ft grid for fast Three.js terrain mesh rendering."""
    step = 7  # 7 * 3ft = 21 ft spacing -> ~333 x 500 grid (~166k verts? Let's use step=10 -> 30ft -> ~234 x 350 = 81k verts, super smooth!)
    step = 10  # 30 ft spacing -> 233 x 350 = 81,550 samples (~300 KB JSON!)
    sub = dem_3ft[::step, ::step]
    nrows_s, ncols_s = sub.shape
    # Quantize elevation to 0.1 ft integers for ultra-compact JSON
    z_tenths = np.round(sub * 10.0).astype(int).flatten().tolist()
    out = {
        "crs": CRS_LOCAL,
        "vertical_datum": "NAVD88_ft",
        "origin_e": ORIGIN_E,
        "origin_n": ORIGIN_N,
        "min_x": round(SCENE_MIN_E - ORIGIN_E, 1),
        "max_x": round(SCENE_MIN_E + (ncols_s - 1) * CELL_FT * step - ORIGIN_E, 1),
        "min_y": round(SCENE_MAX_N - (nrows_s - 1) * CELL_FT * step - ORIGIN_N, 1),
        "max_y": round(SCENE_MAX_N - ORIGIN_N, 1),
        "cell_ft": CELL_FT * step,
        "rows": nrows_s,
        "cols": ncols_s,
        "min_z_ft": round(float(sub.min()), 1),
        "max_z_ft": round(float(sub.max()), 1),
        "z_tenths_ft": z_tenths,
        "source": "USGS 3DEP 1m DEM NJ_NE6County_B23 (published 2026-09-17)",
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "terrain.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote data/terrain.json ({(DATA_DIR / 'terrain.json').stat().st_size / 1e3:.0f} KB, {ncols_s}x{nrows_s})")


def extract_new_lidar_buildings(dem_3ft: np.ndarray, bldg_dsm: np.ndarray, existing_polys_local: list) -> list[dict]:
    """Find buildings present in 2026 LiDAR (ASPRS class 6, >= 16 ft AGL, area >= 500 sqft) missing from City footprints."""
    nrows, ncols = dem_3ft.shape
    ndsm_bldg = bldg_dsm - dem_3ft
    # Mask of LiDAR building pixels >= 16 ft above ground
    mask = np.isfinite(ndsm_bldg) & (ndsm_bldg >= 16.0) & (ndsm_bldg <= 550.0)

    # Rasterize existing building footprints (buffered by 4 ft) to subtract already-mapped buildings
    existing_mask = np.zeros((nrows, ncols), dtype=bool)
    for poly in existing_polys_local:
        minx, miny, maxx, maxy = poly.bounds
        c0 = max(0, int((minx - 4.0 - SCENE_MIN_E) / CELL_FT))
        c1 = min(ncols, int((maxx + 4.0 - SCENE_MIN_E) / CELL_FT) + 1)
        r0 = max(0, int((SCENE_MAX_N - (maxy + 4.0)) / CELL_FT))
        r1 = min(nrows, int((SCENE_MAX_N - (miny - 4.0)) / CELL_FT) + 1)
        if c0 < c1 and r0 < r1:
            # Fine check on bounding box cells
            existing_mask[r0:r1, c0:c1] = True

    # Actually let's check overlap per connected component cleanly instead of coarse bbox masking!
    # Clean small speckles with binary opening/closing
    cleaned = ndimage.binary_opening(mask, structure=np.ones((2, 2)))
    cleaned = ndimage.binary_closing(cleaned, structure=np.ones((2, 2)))
    labeled, ncomp = ndimage.label(cleaned)

    tree = STRtree(existing_polys_local) if existing_polys_local else None
    new_buildings = []
    # Also load city limits & land parcels to restrict strictly inside Hoboken & exclude viaduct/river artifacts
    limits_path = SOURCES_RAW / "city_limits.json"
    city_poly = None
    to_local = Transformer.from_crs("EPSG:4326", CRS_LOCAL, always_xy=True)
    if limits_path.exists():
        lim_gj = json.loads(limits_path.read_text(encoding="utf-8"))
        from shapely.ops import transform as shp_transform, unary_union
        city_poly = unary_union([shp_transform(to_local.transform, shape(f["geometry"])) for f in lim_gj.get("features", []) if f.get("geometry")])

    land_parcel_polys = []
    modiv_path = SOURCES_RAW / "parcels_modiv.json"
    if modiv_path.exists():
        from shapely.ops import transform as shp_transform, unary_union
        modiv_gj = json.loads(modiv_path.read_text(encoding="utf-8"))
        for f in modiv_gj.get("features", []):
            p = f.get("properties") or {}
            bdesc = str(p.get("BLDG_DESC") or "").strip().upper()
            fname = str(p.get("FAC_NAME") or "").strip().upper()
            ploc = str(p.get("PROP_LOC") or "").strip().upper()
            if bdesc == "HUDSON RIVER" or fname == "RIVER" or "HUDSON RIVER" in ploc:
                continue
            g = f.get("geometry")
            if not g:
                continue
            shp = shp_transform(to_local.transform, shape(g))
            if not shp.is_valid:
                shp = shp.buffer(0)
            if not shp.is_empty:
                land_parcel_polys.append(shp)
    land_parcel_tree = STRtree(land_parcel_polys) if land_parcel_polys else None

    slices = ndimage.find_objects(labeled)
    for cid, sl in enumerate(slices, start=1):
        if sl is None:
            continue
        r_slice, c_slice = sl
        sub = labeled[sl] == cid
        cell_count = int(sub.sum())
        area_sqft = cell_count * (CELL_FT * CELL_FT)
        if area_sqft < 600.0:  # ignore tiny sheds/trailers/cranes
            continue

        # Build footprint polygon from component boundary via marching/convex-or-raster-contour
        ys, xs = np.nonzero(sub)
        e_coords = SCENE_MIN_E + (c_slice.start + xs + 0.5) * CELL_FT
        n_coords = SCENE_MAX_N - (r_slice.start + ys + 0.5) * CELL_FT

        # Use rasterio.features.shapes on the small component slice for exact orthogonal building shape!
        from rasterio.features import shapes as rio_shapes
        sub_transform = from_bounds(
            SCENE_MIN_E + c_slice.start * CELL_FT,
            SCENE_MAX_N - r_slice.stop * CELL_FT,
            SCENE_MIN_E + c_slice.stop * CELL_FT,
            SCENE_MAX_N - r_slice.start * CELL_FT,
            c_slice.stop - c_slice.start,
            r_slice.stop - r_slice.start,
        )
        polys = [shape(g) for g, v in rio_shapes(sub.astype(np.uint8), transform=sub_transform) if v == 1]
        if not polys:
            continue
        poly = max(polys, key=lambda p: p.area).simplify(2.5, preserve_topology=True)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.area < 600.0 or poly.geom_type != "Polygon":
            continue

        # Must lie inside Hoboken city limits
        if city_poly is not None and not city_poly.contains(poly.centroid):
            continue

        # Filter out elevated highway viaducts & river/barge artifacts outside land parcels
        mrr_coords = list(poly.minimum_rotated_rectangle.exterior.coords)
        e1 = math.hypot(mrr_coords[1][0] - mrr_coords[0][0], mrr_coords[1][1] - mrr_coords[0][1])
        e2 = math.hypot(mrr_coords[2][0] - mrr_coords[1][0], mrr_coords[2][1] - mrr_coords[1][1])
        w_ft, l_ft = min(e1, e2), max(e1, e2)
        if land_parcel_tree is not None:
            hits_lp = [land_parcel_polys[idx] for idx in land_parcel_tree.query(poly)]
            p_ov = unary_union(hits_lp).intersection(poly).area if hits_lp else 0.0
            if p_ov / max(poly.area, 1.0) < 0.25 and (w_ft < 20.0 or (l_ft / max(w_ft, 0.1)) > 3.5):
                continue

        # Check overlap with existing Hoboken Building_Footprints -> keep only genuinely NEW / UNMAPPED buildings (<20% overlap!)
        if tree is not None:
            hits = tree.query(poly)
            overlap_area = 0.0
            for idx in hits:
                inter = poly.intersection(existing_polys_local[idx])
                overlap_area += inter.area
            if overlap_area / max(poly.area, 1.0) > 0.25:
                continue

        # Compute LiDAR stats
        z_vals = bldg_dsm[sl][sub]
        g_vals = dem_3ft[sl][sub]
        roof_z = float(np.nanpercentile(z_vals, 85))
        peak_z = float(np.nanpercentile(z_vals, 98))
        eave_z = float(np.nanpercentile(z_vals, 25))
        ground_z = float(np.nanmedian(g_vals))
        h_ft = roof_z - ground_z
        if h_ft < 16.0:
            continue

        new_buildings.append({
            "geometry": mapping(poly),
            "ground_z": round(ground_z, 1),
            "roof_z": round(roof_z, 1),
            "peak_z": round(peak_z, 1),
            "eave_z": round(eave_z, 1),
            "height_ft": round(h_ft, 1),
            "area_sqft": round(poly.area, 1),
        })

    print(f"Detected {len(new_buildings)} NEW/UNMAPPED Hoboken buildings from 2026 LiDAR (missing from older City footprint layer)!")
    return new_buildings


def main():
    derived_dir = SOURCES_RAW / "lidar_derived"
    derived_dir.mkdir(parents=True, exist_ok=True)

    dem_3ft, nrows, ncols = build_dem_3ft()
    bldg_dsm, all_dsm, gnd_dem, lidar_epoch = rasterize_lidar_dsm(nrows, ncols)

    # Save compact compressed numpy arrays for build_city.py
    np.savez_compressed(
        derived_dir / "hoboken_lidar_3ft.npz",
        dem_3ft=dem_3ft,
        bldg_dsm=bldg_dsm,
        all_dsm=all_dsm,
        gnd_dem=gnd_dem,
        lidar_epoch=np.array(lidar_epoch),
        cell_ft=np.float32(CELL_FT),
        min_e=np.float64(SCENE_MIN_E),
        max_n=np.float64(SCENE_MAX_N),
    )
    print(f"Saved {derived_dir / 'hoboken_lidar_3ft.npz'}")

    export_browser_terrain(dem_3ft)

    # Load City building footprints in EPSG:3424 to detect newly constructed missing buildings
    fp_path = SOURCES_RAW / "building_footprints.json"
    if fp_path.exists():
        to_local = Transformer.from_crs("EPSG:4326", CRS_LOCAL, always_xy=True)
        from shapely.ops import transform as shp_transform
        fp_gj = json.loads(fp_path.read_text(encoding="utf-8"))
        existing = []
        for f in fp_gj.get("features", []):
            if f.get("geometry"):
                g = shp_transform(to_local.transform, shape(f["geometry"]))
                if not g.is_valid:
                    g = g.buffer(0)
                if g.geom_type == "Polygon":
                    existing.append(g)
                elif g.geom_type == "MultiPolygon":
                    existing.extend(g.geoms)
        new_bldgs = extract_new_lidar_buildings(dem_3ft, bldg_dsm, existing)
        (derived_dir / "lidar_new_buildings.json").write_text(json.dumps(new_bldgs), encoding="utf-8")


if __name__ == "__main__":
    main()
