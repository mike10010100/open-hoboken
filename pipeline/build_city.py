"""Reconcile all fetched Hoboken GIS, LiDAR, 2025 Aerial, Transit, and Subsurface layers into static web assets."""
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, mapping, shape
from shapely.ops import linemerge, transform as shp_transform, unary_union
from shapely.strtree import STRtree

from config import (
    CRS_LOCAL,
    CRS_WEBMERC,
    CRS_WGS84,
    DATA_DIR,
    EVIDENCE_RECORDS,
    ORIGIN_E,
    ORIGIN_N,
    OVERTURE_RELEASE,
    SCENE_MAX_E,
    SCENE_MAX_N,
    SCENE_MIN_E,
    SCENE_MIN_N,
    SOURCES_RAW,
)

GENERIC_FAC_NAMES = {
    "COMMON ELEMENT",
    "COMMON ELEMENTS",
    "CONDO COMMON ELEMENT",
    "CONDOMINIUM COMMON ELEMENT",
    "COMMON AREA",
    "PARKING AREA",
    "PARKING",
    "PARKING LOT",
    "PARKING GARAGE",
    "VACANT",
    "VACANT LAND",
    "OPEN SPACE",
    "CONDO",
    "NONE",
    "N/A",
    "NULL",
}

TO_LOCAL = Transformer.from_crs(CRS_WGS84, CRS_LOCAL, always_xy=True)
TO_WGS84 = Transformer.from_crs(CRS_LOCAL, CRS_WGS84, always_xy=True)
WEBMERC_TO_LOCAL = Transformer.from_crs(CRS_WEBMERC, CRS_LOCAL, always_xy=True)
WEBMERC_TO_WGS84 = Transformer.from_crs(CRS_WEBMERC, CRS_WGS84, always_xy=True)


def r1(v: float) -> float:
    return round(float(v), 1)


def r6(v: float) -> float:
    return round(float(v), 6)


def load_raw(name: str) -> dict:
    p = SOURCES_RAW / f"{name}.json"
    if not p.exists():
        return {"features": []}
    return json.loads(p.read_text(encoding="utf-8"))


def norm_block_lot(block, lot) -> str:
    b = re.sub(r"^0+", "", str(block or "").strip())
    l = re.sub(r"^0+", "", str(lot or "").strip())
    if not b or not l:
        return ""
    return f"{b}-{l}"


def parse_diameter_inches(raw: str) -> float:
    """Parse NHSA diameter strings like '36\"', '2\\'6\"X4\\'0\"', '12\"' into approximate equivalent inches."""
    if not raw:
        return 18.0
    s = str(raw).strip().upper()
    # Box/egg sewer e.g. 2'6"X4'0"
    m_box = re.findall(r"(\d+)'(\d+)?\"?", s)
    if m_box:
        vals = [int(ft) * 12 + int(inch or 0) for ft, inch in m_box]
        return float(max(6, min(144, max(vals))))
    m_in = re.search(r"(\d+(?:\.\d+)?)", s)
    if m_in:
        v = float(m_in.group(1))
        if v <= 6 and "'" in s:
            v *= 12.0
        return float(max(6.0, min(144.0, v)))
    return 18.0


def sample_grid(arr: np.ndarray, e: float, n: float, min_e: float, max_n: float, cell_ft: float, default: float = 0.0) -> float:
    c = int((e - min_e) / cell_ft)
    r = int((max_n - n) / cell_ft)
    if 0 <= r < arr.shape[0] and 0 <= c < arr.shape[1]:
        v = float(arr[r, c])
        if math.isfinite(v):
            return v
    return default


def sample_polygon_stats(poly: Polygon, dem: np.ndarray, bldg_dsm: np.ndarray, all_dsm: np.ndarray, min_e: float, max_n: float, cell_ft: float):
    """Sample bare-earth ground_z, building roof_z, peak_z, eave_z, and inferred roof_form from 3ft LiDAR arrays."""
    minx, miny, maxx, maxy = poly.bounds
    nrows, ncols = dem.shape
    c0 = max(0, int((minx - min_e) / cell_ft))
    c1 = min(ncols, int((maxx - min_e) / cell_ft) + 1)
    r0 = max(0, int((max_n - maxy) / cell_ft))
    r1 = min(nrows, int((max_n - miny) / cell_ft) + 1)
    if c0 >= c1 or r0 >= r1:
        gz = sample_grid(dem, poly.centroid.x, poly.centroid.y, min_e, max_n, cell_ft, 8.0)
        return gz, None, None, None, "flat"

    # Build center coordinates of candidate cells & test containment cleanly (vectorized via shapely.contains_xy)
    import shapely
    xs = min_e + (np.arange(c0, c1) + 0.5) * cell_ft
    ys = max_n - (np.arange(r0, r1) + 0.5) * cell_ft
    xx, yy = np.meshgrid(xs, ys)
    mask = shapely.contains_xy(poly, xx, yy)
    if not mask.any():
        # Tiny footprint — sample centroid cell
        cx, cy = poly.centroid.x, poly.centroid.y
        gz = sample_grid(dem, cx, cy, min_e, max_n, cell_ft, 8.0)
        rz = sample_grid(bldg_dsm, cx, cy, min_e, max_n, cell_ft, float("nan"))
        if not math.isfinite(rz):
            rz = sample_grid(all_dsm, cx, cy, min_e, max_n, cell_ft, float("nan"))
        if math.isfinite(rz) and rz - gz >= 8.0:
            return gz, rz, rz, rz, "flat"
        return gz, None, None, None, "flat"

    dem_sub = dem[r0:r1, c0:c1][mask]
    gz = float(np.nanmedian(dem_sub)) if np.isfinite(dem_sub).any() else 8.0

    # Prefer ASPRS class-6 building LiDAR; fall back to all-surface DSM
    b_sub = bldg_dsm[r0:r1, c0:c1][mask]
    b_valid = b_sub[np.isfinite(b_sub) & (b_sub >= gz + 6.0)]
    if b_valid.size < 3:
        a_sub = all_dsm[r0:r1, c0:c1][mask]
        a_valid = a_sub[np.isfinite(a_sub) & (a_sub >= gz + 6.0)]
        vals = a_valid if a_valid.size > b_valid.size else b_valid
    else:
        vals = b_valid

    if vals.size == 0:
        return gz, None, None, None, "flat"

    p25, p50, p85, p98 = [float(v) for v in np.percentile(vals, [25, 50, 85, 98])]
    # Classify roof form from interior LiDAR vertical distribution
    spread = p85 - p25
    penthouse_step = p98 - p85
    if penthouse_step >= 9.0 and (p85 - gz) >= 35.0:
        roof_form = "stepped"
    elif spread >= 5.5 and (p85 - gz) <= 65.0:
        roof_form = "pitched"
    else:
        roof_form = "flat"

    return gz, p85, p98, p25, roof_form


def sample_aerial_roof(poly: Polygon, rgb_arr: np.ndarray, ndvi_arr: np.ndarray, min_e: float, max_e: float, min_n: float, max_n: float):
    """Sample median 2025 NJOGIS RGB color and NDVI inside building footprint (inset slightly to avoid walls/shadow)."""
    h, w, _ = rgb_arr.shape
    px_x = (max_e - min_e) / w
    px_y = (max_n - min_n) / h
    inner = poly.buffer(-3.0)
    target = inner if (not inner.is_empty and inner.area > 30.0) else poly
    minx, miny, maxx, maxy = target.bounds
    c0 = max(0, int((minx - min_e) / px_x))
    c1 = min(w, int((maxx - min_e) / px_x) + 1)
    r0 = max(0, int((max_n - maxy) / px_y))
    r1 = min(h, int((max_n - miny) / px_y) + 1)
    if c0 >= c1 or r0 >= r1:
        return None, None
    patch_rgb = rgb_arr[r0:r1, c0:c1]
    patch_ndvi = ndvi_arr[r0:r1, c0:c1]
    flat_rgb = patch_rgb.reshape(-1, 3)
    # Exclude deep shadow pixels (brightness < 30) if lighter roof pixels exist
    bright = flat_rgb.mean(axis=1) > 35
    use = flat_rgb[bright] if bright.sum() >= 3 else flat_rgb
    med_rgb = [int(x) for x in np.median(use, axis=0)]
    valid_ndvi = patch_ndvi[np.isfinite(patch_ndvi)]
    med_ndvi = round(float(np.median(valid_ndvi)), 3) if valid_ndvi.size > 0 else None
    return med_rgb, med_ndvi


def build_dedup_parcels():
    """Deduplicate NJGIN MOD-IV (19,527 rows incl. condo qualifiers) -> ~4,546 unique base Block-Lot polygons (PII-free)."""
    print("=== Building deduplicated base parcels (PII-free) ===")
    modiv = load_raw("parcels_modiv").get("features", [])
    units_2025 = load_raw("parcels_units_2025").get("features", [])
    rc_rows = load_raw("rent_control_2022").get("features", [])
    zoning_feats = load_raw("zoning").get("features", [])
    redev_feats = load_raw("redev_plans").get("features", [])
    hd_feats = load_raw("historic_district").get("features", [])
    flood_feats = load_raw("flood_zones").get("features", [])

    # Index 2025 unit counts & building names by block-lot (strictly omitting manager/agent PII!)
    units_by_bl = {}
    for ft in units_2025:
        p = ft.get("properties") or {}
        bl = norm_block_lot(p.get("Block"), p.get("Lot"))
        if not bl:
            continue
        tu = p.get("totalunits")
        bname = (p.get("Buildingname") or "").strip()
        addr = (p.get("Address") or "").strip()
        units_by_bl[bl] = {
            "units": int(tu) if tu not in (None, "") else None,
            "bname": bname if bname and bname.lower() not in ("none", "n/a", "null") else "",
            "addr": addr,
        }

    # Index rent control & M4 style/zone by block-lot
    rc_by_bl = {}
    for ft in rc_rows:
        p = ft.get("attributes") or ft.get("properties") or {}
        bl = norm_block_lot(p.get("Parcel_BLO"), p.get("Parcel_LOT"))
        if not bl:
            continue
        cur = rc_by_bl.setdefault(bl, {"rc": set(), "exempt": set(), "style": "", "zone": "", "yr": None, "sqft": 0})
        if p.get("RentContro"):
            cur["rc"].add(str(p["RentContro"]).strip())
        if p.get("EXEMPT"):
            cur["exempt"].add(str(p["EXEMPT"]).strip())
        if p.get("M4_Style") and not cur["style"]:
            cur["style"] = str(p["M4_Style"]).strip()
        if p.get("M4_Zone") and not cur["zone"]:
            cur["zone"] = str(p["M4_Zone"]).strip()
        if p.get("M4_Year_Bu") and str(p["M4_Year_Bu"]).isdigit():
            y = int(p["M4_Year_Bu"])
            if 1750 <= y <= 2026:
                cur["yr"] = y
        if p.get("M4_Sf_Area") and str(p["M4_Sf_Area"]).isdigit():
            cur["sqft"] += int(p["M4_Sf_Area"])

    # Index 2023 Hoboken Lead Water Service Line inventory by Block-Lot via PAMS_PIN (0905_BLOCK_LOT, zero PII!)
    lsl_by_bl = {}
    for ft in load_raw("lead_service_lines").get("features", []):
        p = ft.get("properties") or {}
        pin = str(p.get("PAMS_PIN") or "").strip()
        parts = pin.split("_")
        if len(parts) >= 3:
            bl = norm_block_lot(parts[1], parts[2])
            if bl:
                m_cat = (p.get("MainSideCategory") or "Unknown").strip()
                p_cat = (p.get("PropertySideCategory") or "Unknown").strip()
                rep = (p.get("Replacement_Status") or "").strip()
                lsl_by_bl[bl] = f"{m_cat} / {p_cat}" + (f" ({rep})" if rep else "")

    # Build spatial indexes for zoning, redevelopment, historic district, flood zones in EPSG:3424
    def prep_overlay(feats, prop_fn):
        polys, vals = [], []
        for ft in feats:
            g = ft.get("geometry")
            if not g:
                continue
            shp = shp_transform(TO_LOCAL.transform, shape(g))
            if not shp.is_valid:
                shp = shp.buffer(0)
            if shp.is_empty:
                continue
            polys.append(shp)
            vals.append(prop_fn(ft.get("properties") or {}))
        return polys, vals, STRtree(polys) if polys else None

    z_polys, z_vals, z_tree = prep_overlay(zoning_feats, lambda p: (p.get("Zone_") or p.get("CommZone") or "").strip())
    rd_polys, rd_vals, rd_tree = prep_overlay(redev_feats, lambda p: (p.get("Rehab_Area") or p.get("Zone_") or "").strip())
    hd_polys, hd_vals, hd_tree = prep_overlay(hd_feats, lambda p: (p.get("Historic_D") or "Historic District").strip())
    fl_polys, fl_vals, fl_tree = prep_overlay(
        flood_feats,
        lambda p: {
            "zone": (p.get("ZONE") or "").strip(),
            "abfe": p.get("ABFE_FT") or p.get("ABFE_1Pct"),
        },
    )

    def lookup_overlay(poly, polys, vals, tree):
        if tree is None:
            return None
        best_val, best_area = None, 0.0
        for idx in tree.query(poly):
            inter = poly.intersection(polys[idx])
            if inter.area > best_area:
                best_area = inter.area
                best_val = vals[idx]
        return best_val if best_area > 5.0 else None

    # Group MOD-IV rows by unique (block, lot) and union ALL condo sub-polygons into the true base lot!
    grouped = {}
    for ft in modiv:
        p = ft.get("properties") or {}
        g = ft.get("geometry")
        if not g:
            continue
        bl = norm_block_lot(p.get("PCLBLOCK"), p.get("PCLLOT"))
        if not bl:
            bl = p.get("PAMS_PIN") or str(p.get("OBJECTID"))
        rec = grouped.get(bl)
        if rec is None:
            rec = {
                "bl": bl,
                "block": str(p.get("PCLBLOCK") or "").strip(),
                "lot": str(p.get("PCLLOT") or "").strip(),
                "geoms_wgs": [],
                "addrs": Counter(),
                "classes": Counter(),
                "bldg_descs": Counter(),
                "fac_names": set(),
                "years": [],
                "qual_count": 0,
                "dwell_sum": 0,
                "net_val_sum": 0,
                "acre": 0.0,
                "pams_pin": p.get("PAMS_PIN") or "",
            }
            grouped[bl] = rec

        rec["geoms_wgs"].append(g)
        loc = (p.get("PROP_LOC") or "").strip()
        if loc:
            rec["addrs"][loc] += 1
        cls = str(p.get("PROP_CLASS") or "").strip()
        if cls:
            rec["classes"][cls] += 1
        bd = (p.get("BLDG_DESC") or "").strip()
        if bd:
            rec["bldg_descs"][bd] += 1
        fn = (p.get("FAC_NAME") or "").strip()
        if fn and fn.upper() not in GENERIC_FAC_NAMES:
            rec["fac_names"].add(fn)
        yr = p.get("YR_CONSTR")
        if isinstance(yr, (int, float)) and 1750 <= int(yr) <= 2026:
            rec["years"].append(int(yr))
        elif isinstance(yr, str) and yr.isdigit() and 1750 <= int(yr) <= 2026:
            rec["years"].append(int(yr))
        q = str(p.get("PCLQCODE") or "").strip()
        if q:
            rec["qual_count"] += 1
        dw = p.get("DWELL")
        if isinstance(dw, (int, float)) and dw > 0:
            rec["dwell_sum"] += int(dw)
        nv = p.get("NET_VALUE")
        if isinstance(nv, (int, float)) and nv > 0:
            rec["net_val_sum"] += int(nv)
        ac = p.get("CALC_ACRE")
        if isinstance(ac, (int, float)) and ac > rec["acre"]:
            rec["acre"] = float(ac)

    parcel_polys_local = []
    parcel_records = []
    geojson_features = []

    for bl, rec in grouped.items():
        # Union all condo sub-unit polygons + common-element base polygon so condo lots keep their full footprint!
        shapes_wgs = []
        for raw_g in rec["geoms_wgs"]:
            s = shape(raw_g)
            if not s.is_valid:
                s = s.buffer(0)
            if not s.is_empty:
                shapes_wgs.append(s)
        if not shapes_wgs:
            continue
        shp_wgs = shapes_wgs[0] if len(shapes_wgs) == 1 else unary_union(shapes_wgs)
        if not shp_wgs.is_valid:
            shp_wgs = shp_wgs.buffer(0)
        if shp_wgs.is_empty:
            continue
        shp_loc = shp_transform(TO_LOCAL.transform, shp_wgs)
        if not shp_loc.is_valid:
            shp_loc = shp_loc.buffer(0)
        if shp_loc.is_empty:
            continue

        u25 = units_by_bl.get(bl, {})
        rc = rc_by_bl.get(bl, {})

        addr = u25.get("addr") or (rec["addrs"].most_common(1)[0][0] if rec["addrs"] else "")
        cls = rec["classes"].most_common(1)[0][0] if rec["classes"] else ""
        # Prefer commercial/apartment/exempt class if mixed with condo class 2? Keep dominant + flag mixed
        if "4A" in rec["classes"] and "2" in rec["classes"]:
            cls = "4A/2"  # Mixed commercial + residential (classic Washington St!)
        yr = int(np.median(rec["years"])) if rec["years"] else rc.get("yr")
        units = u25.get("units")
        if units is None:
            units = rec["dwell_sum"] if rec["dwell_sum"] > 0 else (rec["qual_count"] if rec["qual_count"] > 0 else None)

        zone = lookup_overlay(shp_loc, z_polys, z_vals, z_tree) or rc.get("zone") or ""
        redev = lookup_overlay(shp_loc, rd_polys, rd_vals, rd_tree) or ""
        hd = lookup_overlay(shp_loc, hd_polys, hd_vals, hd_tree) or ""
        fl = lookup_overlay(shp_loc, fl_polys, fl_vals, fl_tree) or {}

        rc_status = ""
        if rc.get("rc"):
            rc_vals = [v for v in rc["rc"] if v]
            rc_status = ", ".join(sorted(rc_vals))[:40]
        elif rc.get("exempt"):
            rc_status = "Exempt"

        raw_bname = u25.get("bname") or (sorted(rec["fac_names"])[0] if rec["fac_names"] else "")
        bname = "" if raw_bname.strip().upper() in GENERIC_FAC_NAMES else raw_bname.strip()
        area_sqft = round(shp_loc.area, 1)

        props = {
            "bl": bl,
            "addr": addr,
            "name": bname,
            "cls": cls,
            "yr": yr,
            "units": units,
            "zone": zone,
            "redev": redev,
            "hd": hd,
            "rc": rc_status,
            "fld_zone": fl.get("zone") or "",
            "abfe_ft": fl.get("abfe"),
            "area_sqft": area_sqft,
            "net_val": rec["net_val_sum"] if rec["net_val_sum"] > 0 else None,
            "bldg_desc": rec["bldg_descs"].most_common(1)[0][0] if rec["bldg_descs"] else "",
            "condos": rec["qual_count"],
            "lsl": lsl_by_bl.get(bl, ""),
        }

        parcel_polys_local.append(shp_loc)
        parcel_records.append(props)

        # Round GeoJSON coords cleanly to 6 decimals
        def round_coords(obj):
            if isinstance(obj, list):
                if obj and isinstance(obj[0], (int, float)):
                    return [round(obj[0], 6), round(obj[1], 6)]
                return [round_coords(x) for x in obj]
            return obj

        gm = mapping(shp_wgs.simplify(0.000003, preserve_topology=True))
        gm["coordinates"] = round_coords(gm["coordinates"])
        geojson_features.append({"type": "Feature", "properties": props, "geometry": gm})

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "parcels.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": geojson_features}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"  Wrote data/parcels.geojson: {len(geojson_features):,} unique base lots ({(DATA_DIR / 'parcels.geojson').stat().st_size / 1e6:.2f} MB)")
    return parcel_polys_local, parcel_records, STRtree(parcel_polys_local)


def parse_osm_pois_and_buildings():
    """Extract OSM named storefronts/amenities and building heights/names as supplemental evidence."""
    osm = load_raw("osm_hoboken")
    nodes = {}
    pois = []
    osm_bldgs = []

    for el in osm.get("elements", []):
        if el.get("type") == "node":
            nodes[el["id"]] = (el["lon"], el["lat"])
            tags = el.get("tags") or {}
            name = tags.get("name")
            if name and (tags.get("shop") or tags.get("amenity")):
                e, n = TO_LOCAL.transform(el["lon"], el["lat"])
                cat = tags.get("shop") or tags.get("amenity")
                pois.append((Point(e, n), name, cat))

    for el in osm.get("elements", []):
        if el.get("type") == "way":
            tags = el.get("tags") or {}
            if not tags.get("building"):
                continue
            nds = el.get("nodes", [])
            coords = [nodes[nid] for nid in nds if nid in nodes]
            if len(coords) < 4:
                continue
            if coords[0] != coords[-1]:
                coords.append(coords[0])
            loc_pts = [TO_LOCAL.transform(lon, lat) for lon, lat in coords]
            poly = Polygon(loc_pts)
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.is_empty or poly.geom_type != "Polygon":
                continue
            h_ft = None
            if tags.get("height"):
                m = re.search(r"(\d+(?:\.\d+)?)", str(tags["height"]))
                if m:
                    val = float(m.group(1))
                    h_ft = val if "'" in str(tags["height"]) or "ft" in str(tags["height"]).lower() else val * 3.28084
            elif tags.get("building:levels"):
                m = re.search(r"(\d+(?:\.\d+)?)", str(tags["building:levels"]))
                if m:
                    h_ft = float(m.group(1)) * 11.5
            osm_bldgs.append({
                "poly": poly,
                "name": tags.get("name") or "",
                "h_ft": h_ft,
                "levels": tags.get("building:levels") or "",
                "material": tags.get("building:material") or "",
                "addr": " ".join(filter(None, [tags.get("addr:housenumber"), tags.get("addr:street")])),
            })

    print(f"  Parsed OSM supplement: {len(pois):,} storefronts/POIs, {len(osm_bldgs):,} building footprints")
    return pois, osm_bldgs


def parse_overture_buildings():
    """Load Overture Maps 2026-12-16.0 building footprints & measured heights in EPSG:3424."""
    ov = load_raw("overture_buildings")
    out = []
    for ft in ov.get("features", []):
        g = ft.get("geometry")
        if not g:
            continue
        p = ft.get("properties") or {}
        shp = shp_transform(TO_LOCAL.transform, shape(g))
        if not shp.is_valid:
            shp = shp.buffer(0)
        geoms = [shp] if shp.geom_type == "Polygon" else (list(shp.geoms) if shp.geom_type == "MultiPolygon" else [])
        h_m = p.get("height_m")
        h_ft = round(float(h_m) * 3.28084, 1) if isinstance(h_m, (int, float)) and h_m > 2.0 else None
        fl = p.get("num_floors")
        floors = int(fl) if isinstance(fl, (int, float)) and 1 <= fl <= 80 else None
        if floors and floors >= 3 and (h_ft is None or h_ft < floors * 8.0):
            h_ft = round(floors * 11.2, 1)
        for poly in geoms:
            if poly.area < 40.0:
                continue
            out.append({
                "poly": poly,
                "name": (p.get("name") or "").strip(),
                "h_ft": h_ft,
                "floors": floors,
                "roof_shape": (p.get("roof_shape") or "").strip(),
                "src": (p.get("src") or "Overture").strip(),
            })
    print(f"  Parsed Overture {ov.get('release', OVERTURE_RELEASE)} buildings: {len(out):,} polygons ({sum(1 for b in out if b['h_ft']):,} with height)")
    return out


def build_buildings(parcel_polys, parcel_records, parcel_tree, pois, osm_bldgs, ov_bldgs):
    """Build compact 3D building dataset combining City footprints + LiDAR + Overture 2026 heights + 2025 aerial roof RGB + parcels + OSM."""
    print("=== Building 3D citywide building inventory ===")
    lidar_npz = np.load(SOURCES_RAW / "lidar_derived" / "hoboken_lidar_3ft.npz", allow_pickle=True)
    dem = lidar_npz["dem_3ft"]
    bldg_dsm = lidar_npz["bldg_dsm"]
    all_dsm = lidar_npz["all_dsm"]
    lidar_epoch = str(lidar_npz["lidar_epoch"].item()) if "lidar_epoch" in lidar_npz else "lidar_2014_ql2"
    lidar_year = 2023 if "2026" in lidar_epoch else 2014
    cell_ft = float(lidar_npz["cell_ft"])
    l_min_e = float(lidar_npz["min_e"])
    l_max_n = float(lidar_npz["max_n"])

    aer_npz = np.load(SOURCES_RAW / "aerial_2025_rgb_ndvi.npz")
    rgb_arr = aer_npz["rgb"]
    ndvi_arr = aer_npz["ndvi"]
    a_min_e = float(aer_npz["min_e"])
    a_max_e = float(aer_npz["max_e"])
    a_min_n = float(aer_npz["min_n"])
    a_max_n = float(aer_npz["max_n"])

    poi_pts = [p[0] for p in pois]
    poi_tree = STRtree(poi_pts) if poi_pts else None
    osm_polys = [b["poly"] for b in osm_bldgs]
    osm_tree = STRtree(osm_polys) if osm_polys else None
    ov_polys = [b["poly"] for b in ov_bldgs]
    ov_tree = STRtree(ov_polys) if ov_polys else None

    # Gather source footprints: City Building_Footprints + LiDAR-detected NEW buildings
    candidates = []
    fp_raw = load_raw("building_footprints").get("features", [])
    for idx, ft in enumerate(fp_raw):
        g = ft.get("geometry")
        if not g:
            continue
        p = ft.get("properties") or {}
        shp = shp_transform(TO_LOCAL.transform, shape(g))
        if not shp.is_valid:
            shp = shp.buffer(0)
        geoms = [shp] if shp.geom_type == "Polygon" else (list(shp.geoms) if shp.geom_type == "MultiPolygon" else [])
        for part_i, poly in enumerate(geoms):
            if poly.area < 40.0:
                continue
            candidates.append({
                "id": f"hob-{p.get('FID', idx)}" + (f"-{part_i}" if part_i else ""),
                "poly": poly,
                "fp_src": "hoboken_gis",
                "city_green_roof": bool(p.get("GreenRoof")),
            })

    new_lidar_path = SOURCES_RAW / "lidar_derived" / "lidar_new_buildings.json"
    if new_lidar_path.exists():
        new_bldgs = json.loads(new_lidar_path.read_text(encoding="utf-8"))
        for idx, nb in enumerate(new_bldgs):
            poly = shape(nb["geometry"])
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.geom_type != "Polygon" or poly.area < 500.0:
                continue
            candidates.append({
                "id": f"lidar26-{idx + 1}",
                "poly": poly,
                "fp_src": "lidar_2026_detected",
                "city_green_roof": False,
            })

    # Supplement any newer buildings mapped in OpenStreetMap inside Hoboken limits that are missing from City Building_Footprints!
    limits_raw = load_raw("city_limits").get("features", [])
    city_poly = None
    if limits_raw:
        from shapely.ops import unary_union
        city_poly = unary_union([shp_transform(TO_LOCAL.transform, shape(f["geometry"])) for f in limits_raw if f.get("geometry")])
    existing_fp_tree = STRtree([c["poly"] for c in candidates]) if candidates else None
    osm_added = 0
    for idx, ob in enumerate(osm_bldgs):
        poly = ob["poly"]
        if poly.area < 400.0:
            continue
        if city_poly is not None and not city_poly.contains(poly.centroid):
            continue
        if existing_fp_tree is not None:
            ov = sum(poly.intersection(candidates[i]["poly"]).area for i in existing_fp_tree.query(poly))
            if ov / max(poly.area, 1.0) > 0.20:
                continue
        candidates.append({
            "id": f"osm-{idx + 1}",
            "poly": poly,
            "fp_src": "osm_supplement",
            "city_green_roof": False,
        })
        osm_added += 1
    print(f"  Supplemented {osm_added} newer/unmapped Hoboken buildings from OpenStreetMap")

    # Also supplement any 2026 Overture / Microsoft ML footprints missing from both City & OSM
    existing_fp_tree = STRtree([c["poly"] for c in candidates]) if candidates else None
    ov_added = 0
    for idx, ob in enumerate(ov_bldgs):
        poly = ob["poly"]
        if poly.area < 450.0:
            continue
        if city_poly is not None and not city_poly.contains(poly.centroid):
            continue
        if existing_fp_tree is not None:
            ov_area = sum(poly.intersection(candidates[i]["poly"]).area for i in existing_fp_tree.query(poly))
            if ov_area / max(poly.area, 1.0) > 0.20:
                continue
        candidates.append({
            "id": f"ov26-{idx + 1}",
            "poly": poly,
            "fp_src": "overture_2026",
            "city_green_roof": False,
        })
        ov_added += 1
    print(f"  Supplemented {ov_added} newer Hoboken buildings from Overture Maps {OVERTURE_RELEASE}")

    buildings_out = []
    stats = Counter()

    for c in candidates:
        poly = c["poly"]
        gz, rz, pz, ez, rform = sample_polygon_stats(poly, dem, bldg_dsm, all_dsm, l_min_e, l_max_n, cell_ft)

        # Match best Overture 2026 building (for post-2014 / overbuild measured heights, floor counts, names)
        ov_match = None
        if ov_tree is not None:
            best_ov = 0.0
            for oidx in ov_tree.query(poly):
                inter = poly.intersection(ov_polys[oidx])
                if inter.area > best_ov:
                    best_ov = inter.area
                    ov_match = ov_bldgs[oidx]
            if best_ov / max(poly.area, 1.0) < 0.25:
                ov_match = None

        # Match best OSM building (for name, material, fallback height)
        osm_match = None
        if osm_tree is not None:
            best_ov = 0.0
            for oidx in osm_tree.query(poly):
                inter = poly.intersection(osm_polys[oidx])
                if inter.area > best_ov:
                    best_ov = inter.area
                    osm_match = osm_bldgs[oidx]
            if best_ov / max(poly.area, 1.0) < 0.25:
                osm_match = None

        # Match primary overlapping parcel PLUS record secondary overlapping addresses (attached rowhouses / multi-lot buildings!)
        p_rec = None
        alt_addrs = []
        if parcel_tree is not None:
            overlaps = []
            for pidx in parcel_tree.query(poly):
                p_poly = parcel_polys[pidx]
                inter_area = poly.intersection(p_poly).area
                if inter_area > 40.0:
                    overlaps.append((inter_area, inter_area / max(p_poly.area, 1.0), parcel_records[pidx]))
            overlaps.sort(key=lambda t: t[0], reverse=True)
            if overlaps and overlaps[0][0] / max(poly.area, 1.0) >= 0.15:
                p_rec = overlaps[0][2]
                primary_addr = (p_rec.get("addr") or "").strip().upper()
                seen_alts = {primary_addr} if primary_addr else set()
                for ia, frac_of_parcel, rec_i in overlaps[1:]:
                    if frac_of_parcel >= 0.28 or ia / max(poly.area, 1.0) >= 0.12:
                        a = (rec_i.get("addr") or "").strip()
                        if a and a.upper() not in seen_alts:
                            seen_alts.add(a.upper())
                            alt_addrs.append(a)

        # Determine final height + explicit provenance tag & honest post-2014 reconciliation
        yr_built = p_rec.get("yr") if p_rec else None
        date_conflict = bool(yr_built and yr_built > lidar_year)
        lidar_h = (rz - gz) if (rz is not None and (rz - gz) >= 7.0) else None
        ov_h = ov_match["h_ft"] if (ov_match and ov_match.get("h_ft") and 8.0 <= ov_match["h_ft"] <= 550.0) else None
        osm_h = osm_match["h_ft"] if (osm_match and osm_match.get("h_ft") and 8.0 <= osm_match["h_ft"] <= 550.0) else None

        # Detect major post-2014 new tower / vertical expansion (e.g., Stevens University Center 2022 towers on exempt lot!)
        overbuild_detected = bool(
            lidar_epoch != "lidar_2026"
            and lidar_h is not None
            and ov_h is not None
            and poly.area >= 600.0
            and ov_h >= lidar_h + 22.0
            and ov_h >= lidar_h * 1.45
        )
        post2014_needs_modern = (
            lidar_epoch != "lidar_2026"
            and (date_conflict or overbuild_detected or c["fp_src"] in ("osm_supplement", "overture_2026"))
        )

        if lidar_epoch == "lidar_2026":
            if yr_built and yr_built > lidar_year:
                # Post-2023 construction: do NOT silently clear date_conflict if LiDAR predates construction
                if ov_h is not None and (lidar_h is None or ov_h >= lidar_h + 10.0):
                    h_ft = max(10.0, min(520.0, ov_h))
                    peak_ft = h_ft
                    h_src = "overture_2026"
                    date_conflict = False
                elif osm_h is not None and (lidar_h is None or osm_h >= lidar_h + 10.0):
                    h_ft = max(10.0, min(520.0, osm_h))
                    peak_ft = h_ft
                    h_src = "osm_height"
                    date_conflict = False
                elif lidar_h is not None:
                    h_ft = min(520.0, lidar_h)
                    peak_ft = min(550.0, max(h_ft, (pz - gz) if pz is not None else h_ft))
                    h_src = "lidar_2026"
                    date_conflict = True
                elif p_rec and p_rec.get("units") and p_rec["units"] >= 4 and poly.area >= 1400.0:
                    est_stories = max(2, min(14, round((p_rec["units"] * 1150.0) / max(poly.area * 0.78, 1.0))))
                    h_ft = est_stories * 11.5
                    peak_ft = h_ft
                    h_src = "units_inferred"
                else:
                    h_ft = 34.0
                    peak_ft = 34.0
                    h_src = "estimated_default"
            elif lidar_h is not None:
                h_ft = min(520.0, lidar_h)
                peak_ft = min(550.0, max(h_ft, (pz - gz) if pz is not None else h_ft))
                h_src = "lidar_2026"
                date_conflict = False
            elif ov_h is not None:
                h_ft = max(10.0, min(520.0, ov_h))
                peak_ft = h_ft
                h_src = "overture_2026"
            elif osm_h is not None:
                h_ft = max(10.0, min(520.0, osm_h))
                peak_ft = h_ft
                h_src = "osm_height"
            elif p_rec and p_rec.get("units") and p_rec["units"] >= 4 and poly.area >= 1400.0:
                est_stories = max(2, min(14, round((p_rec["units"] * 1150.0) / max(poly.area * 0.78, 1.0))))
                h_ft = est_stories * 11.5
                peak_ft = h_ft
                h_src = "units_inferred"
            else:
                h_ft = 34.0
                peak_ft = 34.0
                h_src = "estimated_default"
        elif post2014_needs_modern and (ov_h is not None or osm_h is not None):
            # Upgrade post-2014 / redeveloped building to Overture 2026-12-16.0 (or higher OSM floor count)
            if ov_h is not None and (osm_h is None or ov_h >= osm_h * 0.85):
                h_ft = max(10.0, min(520.0, ov_h))
                h_src = "overture_2026"
            else:
                h_ft = max(10.0, min(520.0, osm_h))
                h_src = "osm_height"
            peak_ft = h_ft
            date_conflict = False  # Resolved by post-construction 2026 measurement!
        elif lidar_h is not None and not (date_conflict and lidar_h < 18.0):
            h_ft = min(520.0, lidar_h)
            peak_ft = min(550.0, max(h_ft, (pz - gz) if pz is not None else h_ft))
            h_src = lidar_epoch
        elif ov_h is not None:
            h_ft = max(10.0, min(520.0, ov_h))
            peak_ft = h_ft
            h_src = "overture_2026"
        elif osm_h is not None:
            h_ft = max(10.0, min(520.0, osm_h))
            peak_ft = h_ft
            h_src = "osm_height"
        elif p_rec and p_rec.get("units") and p_rec["units"] >= 4 and poly.area >= 1400.0:
            # Infer modern multifamily story height from verified Hoboken unit count + footprint area
            est_stories = max(2, min(14, round((p_rec["units"] * 1150.0) / max(poly.area * 0.78, 1.0))))
            h_ft = est_stories * 11.5
            peak_ft = h_ft
            h_src = "units_inferred"
        else:
            # Conservative Hoboken rowhouse fallback (3 stories ~ 34 ft)
            h_ft = 34.0
            peak_ft = 34.0
            h_src = "estimated_default"

        stats[f"h_src:{h_src}"] += 1
        stats[f"fp_src:{c['fp_src']}"] += 1
        stats[f"rf:{rform}"] += 1

        # Sample 2025 aerial roof RGB + NDVI
        rgb, ndvi = sample_aerial_roof(poly, rgb_arr, ndvi_arr, a_min_e, a_max_e, a_min_n, a_max_n)
        green_roof = c["city_green_roof"] or (ndvi is not None and ndvi >= 0.24 and poly.area >= 400.0)

        # Nearby OSM storefronts/POIs
        shops = []
        if poi_tree is not None:
            buf = poly.buffer(10.0)
            for pidx in poi_tree.query(buf):
                if buf.contains(poi_pts[pidx]):
                    shops.append(f"{pois[pidx][1]} ({pois[pidx][2]})")
            shops = sorted(set(shops))[:6]

        # Simplify outer ring slightly (0.8 ft tolerance) for crisp & ultra-compact WebGL geometry
        simp = poly.simplify(0.8, preserve_topology=True)
        if simp.is_empty or simp.geom_type != "Polygon":
            simp = poly
        coords = list(simp.exterior.coords)[:-1]
        if len(coords) < 3:
            continue
        ring = []
        for x, y in coords:
            ring.append(r1(x - ORIGIN_E))
            ring.append(r1(y - ORIGIN_N))

        cx, cy = poly.centroid.x, poly.centroid.y
        lon, lat = TO_WGS84.transform(cx, cy)

        name = ""
        if osm_match and osm_match["name"]:
            name = osm_match["name"]
        elif ov_match and ov_match["name"]:
            name = ov_match["name"]
        elif p_rec and p_rec.get("name"):
            name = p_rec["name"]
        if name.strip().upper() in GENERIC_FAC_NAMES:
            name = ""

        addr = (p_rec.get("addr") if p_rec else "") or (osm_match["addr"] if osm_match else "")
        floors = (ov_match.get("floors") if ov_match else None) or (int(osm_match["levels"]) if (osm_match and str(osm_match.get("levels", "")).isdigit()) else None)

        rec = {
            "id": c["id"],
            "r": ring,
            "cx": r1(cx - ORIGIN_E),
            "cy": r1(cy - ORIGIN_N),
            "lon": r6(lon),
            "lat": r6(lat),
            "gz": r1(gz),
            "h": r1(h_ft),
            "ph": r1(peak_ft),
            "rf": rform,
            "area": int(round(poly.area)),
            "fp_src": c["fp_src"],
            "h_src": h_src,
            "rgb": rgb,
        }
        if date_conflict:
            rec["dc"] = 1
        if floors:
            rec["fl"] = floors
        if alt_addrs:
            rec["alts"] = alt_addrs[:6]
        if ndvi is not None:
            rec["ndvi"] = ndvi
        if green_roof:
            rec["gr"] = 1
        if name:
            rec["name"] = name
        if addr:
            rec["addr"] = addr
        if p_rec:
            if p_rec.get("bl"):
                rec["bl"] = p_rec["bl"]
            if p_rec.get("yr"):
                rec["yr"] = p_rec["yr"]
            if p_rec.get("units"):
                rec["u"] = p_rec["units"]
            if p_rec.get("cls"):
                rec["cls"] = p_rec["cls"]
            if p_rec.get("zone"):
                rec["zone"] = p_rec["zone"]
            if p_rec.get("hd"):
                rec["hd"] = p_rec["hd"]
            if p_rec.get("rc"):
                rec["rc"] = p_rec["rc"]
            if p_rec.get("fld_zone"):
                rec["fld"] = p_rec["fld_zone"]
            if p_rec.get("abfe_ft") not in (None, ""):
                rec["abfe"] = p_rec["abfe_ft"]
            if p_rec.get("lsl"):
                rec["lsl"] = p_rec["lsl"]
        if shops:
            rec["shops"] = shops

        buildings_out.append(rec)

    payload = {
        "crs": CRS_LOCAL,
        "vertical_datum": "NAVD88_ft",
        "origin_e": ORIGIN_E,
        "origin_n": ORIGIN_N,
        "count": len(buildings_out),
        "stats": dict(stats),
        "buildings": buildings_out,
    }
    out_path = DATA_DIR / "buildings.json"
    out_path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"  Wrote data/buildings.json: {len(buildings_out):,} buildings ({out_path.stat().st_size / 1e6:.2f} MB) | {dict(stats)}")
    return payload


def build_streets_and_parks(dem, l_min_e, l_max_n, cell_ft):
    """Build streets (with curb-to-curb widths), bike lanes, parks, and city boundary."""
    print("=== Building streets, bike lanes & parks ===")
    streets_raw = load_raw("streets").get("features", [])
    bike_raw = load_raw("bike_lanes").get("features", [])
    pbl_raw = load_raw("pbl_offstreet").get("features", [])
    parks_raw = load_raw("parks").get("features", [])
    limits_raw = load_raw("city_limits").get("features", [])

    def extract_lines(feats, map_props):
        out = []
        for ft in feats:
            g = ft.get("geometry")
            if not g:
                continue
            shp = shp_transform(TO_LOCAL.transform, shape(g))
            lines = [shp] if shp.geom_type == "LineString" else (list(shp.geoms) if shp.geom_type == "MultiLineString" else [])
            p = ft.get("properties") or {}
            meta = map_props(p)
            for ln in lines:
                ln = ln.simplify(1.5, preserve_topology=True)
                pts = []
                for x, y in ln.coords:
                    z = sample_grid(dem, x, y, l_min_e, l_max_n, cell_ft, 8.0)
                    pts.append([r1(x - ORIGIN_E), r1(y - ORIGIN_N), r1(z)])
                if len(pts) >= 2:
                    item = dict(meta, pts=pts)
                    out.append(item)
        return out

    streets = extract_lines(
        streets_raw,
        lambda p: {
            "name": (p.get("FULLNAME") or "").strip(),
            "curb_w": float(p["Crb2CrbWdt"]) if p.get("Crb2CrbWdt") and float(p["Crb2CrbWdt"]) > 0 else 32.0,
            "row_w": float(p["ROWwidth"]) if p.get("ROWwidth") and float(p["ROWwidth"]) > 0 else 60.0,
            "dir": (p.get("Dir") or "").strip(),
            "bike": (p.get("Bike_Lane") or "").strip(),
        },
    )
    bike_lanes = extract_lines(bike_raw, lambda p: {"name": (p.get("FULLNAME") or "").strip(), "kind": "bike_lane"})
    pbl = extract_lines(pbl_raw, lambda p: {"name": (p.get("FULLNAME") or "").strip(), "kind": "protected_bike"})

    # Deduplicated street label positions (one per unique named street near its median segment)
    by_name = defaultdict(list)
    for st in streets:
        if st["name"]:
            by_name[st["name"]].append(st["pts"])
    labels = []
    for name, segs in sorted(by_name.items()):
        mid_seg = segs[len(segs) // 2]
        p0, p1 = mid_seg[0], mid_seg[-1]
        labels.append({
            "name": name,
            "x": r1((p0[0] + p1[0]) * 0.5),
            "y": r1((p0[1] + p1[1]) * 0.5),
            "z": r1((p0[2] + p1[2]) * 0.5),
        })

    # Parks polygons in local feet + WGS84
    parks = []
    for ft in parks_raw:
        g = ft.get("geometry")
        if not g:
            continue
        p = ft.get("properties") or {}
        shp = shp_transform(TO_LOCAL.transform, shape(g))
        geoms = [shp] if shp.geom_type == "Polygon" else (list(shp.geoms) if shp.geom_type == "MultiPolygon" else [])
        for poly in geoms:
            ring = []
            for x, y in poly.simplify(1.5).exterior.coords[:-1]:
                ring.extend([r1(x - ORIGIN_E), r1(y - ORIGIN_N)])
            gz = sample_grid(dem, poly.centroid.x, poly.centroid.y, l_min_e, l_max_n, cell_ft, 8.0)
            parks.append({"name": (p.get("Name") or "Park").strip(), "r": ring, "gz": r1(gz)})

    # City boundary outline
    boundary = []
    for ft in limits_raw:
        g = ft.get("geometry")
        if not g:
            continue
        shp = shp_transform(TO_LOCAL.transform, shape(g))
        geoms = [shp] if shp.geom_type == "Polygon" else (list(shp.geoms) if shp.geom_type == "MultiPolygon" else [])
        for poly in geoms:
            pts = [[r1(x - ORIGIN_E), r1(y - ORIGIN_N)] for x, y in poly.simplify(3.0).exterior.coords]
            boundary.append(pts)

    payload = {
        "streets": streets,
        "labels": labels,
        "bike_lanes": bike_lanes,
        "protected_bike": pbl,
        "parks": parks,
        "boundary": boundary,
    }
    out = DATA_DIR / "streets.json"
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"  Wrote data/streets.json ({out.stat().st_size / 1e3:.0f} KB): {len(streets)} streets, {len(bike_lanes)+len(pbl)} bike segments, {len(parks)} parks")


def build_trees_and_lights(dem, all_dsm, l_min_e, l_max_n, cell_ft):
    print("=== Building street trees (5,511) & streetlight poles (810) ===")
    trees_raw = load_raw("trees_2023").get("features", [])
    trees = []
    for ft in trees_raw:
        g = ft.get("geometry")
        if not g or g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        e, n = TO_LOCAL.transform(lon, lat)
        if not (SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N):
            continue
        p = ft.get("properties") or {}
        status = (p.get("Status") or "").strip().lower()
        if "vacant" in status or "stump" in status or "removed" in status:
            continue
        gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 8.0)
        h = p.get("Tree_Heigh")
        h_ft = float(h) if isinstance(h, (int, float)) and 4 <= h <= 110 else 0.0
        if h_ft <= 0:
            # Supplement missing tree height from 2026 LiDAR DSM!
            dsm_z = sample_grid(all_dsm, e, n, l_min_e, l_max_n, cell_ft, float("nan"))
            if math.isfinite(dsm_z) and 6.0 <= (dsm_z - gz) <= 95.0:
                h_ft = dsm_z - gz
            else:
                dbh = float(p.get("Ex_DBH") or 8.0)
                h_ft = max(12.0, min(55.0, 10.0 + dbh * 1.8))
        cw = p.get("Crown_Widt")
        try:
            cw_f = float(cw)
            cw_ft = cw_f if 4 <= cw_f <= 70 else max(8.0, min(36.0, h_ft * 0.65))
        except (TypeError, ValueError):
            cw_ft = max(8.0, min(36.0, h_ft * 0.65))
        addr_num = str(p.get("Address") or "").strip()
        street_nm = str(p.get("Street") or "").strip()
        full_addr = f"{addr_num} {street_nm}".strip() if (addr_num or street_nm) else ""
        trees.append([
            r1(e - ORIGIN_E),
            r1(n - ORIGIN_N),
            r1(gz),
            r1(h_ft),
            r1(cw_ft),
            (p.get("CommonName") or p.get("Genus") or "Street Tree").strip(),
            round(float(p.get("Ex_DBH") or 0), 1),
            str(p.get("Tag_Number") or "").strip(),
            full_addr,
            street_nm,
            str(p.get("PlaceName") or "").strip(),
            str(p.get("Overall_Co") or "").strip(),
            str(p.get("Year_Plant") or "").strip(),
            r6(lon),
            r6(lat),
        ])

    (DATA_DIR / "trees.json").write_text(
        json.dumps(
            {
                "fields": ["x", "y", "gz", "h", "cw", "sp", "dbh", "tag", "addr", "street", "park", "cond", "yr", "lon", "lat"],
                "trees": trees,
            },
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    lights_raw = load_raw("streetlights").get("features", [])
    lights = []
    for ft in lights_raw:
        g = ft.get("geometry")
        if not g or g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        e, n = TO_LOCAL.transform(lon, lat)
        if not (SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N):
            continue
        p = ft.get("properties") or {}
        gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 8.0)
        lights.append([
            r1(e - ORIGIN_E),
            r1(n - ORIGIN_N),
            r1(gz),
            (p.get("street_name") or "").strip(),
        ])

    (DATA_DIR / "lights.json").write_text(
        json.dumps({"fields": ["x", "y", "gz", "street"], "lights": lights}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"  Wrote data/trees.json ({len(trees):,} live trees) & data/lights.json ({len(lights):,} poles)")


def build_subsurface(dem, l_min_e, l_max_n, cell_ft):
    """Build Hoboken's signature subsurface X-Ray layer: NHSA sewers (at real invert depths), inlets, outfalls, pump stations, green/gray stormwater tanks, flood hotspots & FEMA flood zones."""
    print("=== Building Subsurface Sewer & Flood X-Ray dataset ===")
    wm = load_raw("hoboken_inlets_sewers")
    sewers = []
    inlets = []
    outfalls = []
    pumps = []
    flood_hotspots = []

    for layer in wm.get("operationalLayers", []):
        fc = layer.get("featureCollection")
        if not fc:
            continue
        title = layer.get("title", "")
        for sub in fc.get("layers", []):
            name = sub.get("layerDefinition", {}).get("name", "")
            feats = sub.get("featureSet", {}).get("features", [])
            if name == "NHSA_Sewers":
                for ft in feats:
                    geom = ft.get("geometry") or {}
                    a = ft.get("attributes") or {}
                    for path in geom.get("paths", []):
                        pts_loc, pts_wgs = [], []
                        for mx, my in path:
                            e, n = WEBMERC_TO_LOCAL.transform(mx, my)
                            lon, lat = WEBMERC_TO_WGS84.transform(mx, my)
                            pts_loc.append((e, n))
                            pts_wgs.append([r6(lon), r6(lat)])
                        if len(pts_loc) < 2:
                            continue
                        # Filter strictly to Hoboken scene bbox
                        if not any(SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N for e, n in pts_loc):
                            continue
                        gz0 = sample_grid(dem, pts_loc[0][0], pts_loc[0][1], l_min_e, l_max_n, cell_ft, 6.0)
                        gz1 = sample_grid(dem, pts_loc[-1][0], pts_loc[-1][1], l_min_e, l_max_n, cell_ft, 6.0)

                        # Use real NHSA upstream/downstream invert depths when plausible, else place 8 ft below surface
                        u_inv = a.get("upstreamin")
                        d_inv = a.get("downstream")
                        z0 = float(u_inv) if isinstance(u_inv, (int, float)) and -35.0 <= u_inv <= gz0 - 2.0 and u_inv != 0 else (gz0 - 8.5)
                        z1 = float(d_inv) if isinstance(d_inv, (int, float)) and -35.0 <= d_inv <= gz1 - 2.0 and d_inv != 0 else (gz1 - 8.5)
                        has_measured_inv = isinstance(u_inv, (int, float)) and u_inv != 0 and -35.0 <= u_inv <= gz0 - 2.0

                        pts_3d = []
                        npts = len(pts_loc)
                        for i, (e, n) in enumerate(pts_loc):
                            t = i / max(1, npts - 1)
                            zi = z0 * (1.0 - t) + z1 * t
                            pts_3d.append([r1(e - ORIGIN_E), r1(n - ORIGIN_N), r1(zi)])

                        diam_str = (a.get("diameter") or "").strip()
                        sewers.append({
                            "id": (a.get("line_id") or f"nhsa-{a.get('FID', len(sewers))}").strip(),
                            "pts": pts_3d,
                            "wgs": pts_wgs,
                            "mat": (a.get("material") or "").strip(),
                            "diam": diam_str,
                            "diam_in": r1(parse_diameter_inches(diam_str)),
                            "type": (a.get("watertype") or "Combined").strip(),
                            "era": (a.get("year") or "").strip(),
                            "inv_src": "nhsa_invert" if has_measured_inv else "estimated_depth",
                        })

            elif name == "Outfall_pipe":
                for ft in feats:
                    geom = ft.get("geometry") or {}
                    a = ft.get("attributes") or {}
                    for path in geom.get("paths", []):
                        pts_loc, pts_wgs = [], []
                        for mx, my in path:
                            e, n = WEBMERC_TO_LOCAL.transform(mx, my)
                            lon, lat = WEBMERC_TO_WGS84.transform(mx, my)
                            pts_loc.append((e, n))
                            pts_wgs.append([r6(lon), r6(lat)])
                        if len(pts_loc) < 2 or not any(SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N for e, n in pts_loc):
                            continue
                        pts_3d = []
                        for e, n in pts_loc:
                            gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 4.0)
                            pts_3d.append([r1(e - ORIGIN_E), r1(n - ORIGIN_N), r1(min(gz - 5.0, -3.0))])
                        diam_str = (a.get("diameter") or "").strip()
                        outfalls.append({
                            "pts": pts_3d,
                            "wgs": pts_wgs,
                            "mat": (a.get("material") or "").strip(),
                            "diam": diam_str,
                            "diam_in": r1(parse_diameter_inches(diam_str)),
                            "note": (a.get("comment") or "Outfall").strip(),
                        })

            elif name == "Inlets":
                for ft in feats:
                    geom = ft.get("geometry") or {}
                    a = ft.get("attributes") or {}
                    if "x" not in geom or "y" not in geom:
                        continue
                    e, n = WEBMERC_TO_LOCAL.transform(geom["x"], geom["y"])
                    if not (SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N):
                        continue
                    lon, lat = WEBMERC_TO_WGS84.transform(geom["x"], geom["y"])
                    gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 6.0)
                    inlets.append({
                        "id": (a.get("cb_id") or "").strip(),
                        "x": r1(e - ORIGIN_E),
                        "y": r1(n - ORIGIN_N),
                        "gz": r1(gz),
                        "lon": r6(lon),
                        "lat": r6(lat),
                        "era": (a.get("year") or "").strip(),
                    })

            elif name == "NHSA_PumpStations":
                for ft in feats:
                    geom = ft.get("geometry") or {}
                    a = ft.get("attributes") or {}
                    if "x" not in geom or "y" not in geom:
                        continue
                    e, n = WEBMERC_TO_LOCAL.transform(geom["x"], geom["y"])
                    if not (SCENE_MIN_E <= e <= SCENE_MAX_E and SCENE_MIN_N <= n <= SCENE_MAX_N):
                        continue
                    lon, lat = WEBMERC_TO_WGS84.transform(geom["x"], geom["y"])
                    gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 6.0)
                    pumps.append({
                        "name": (a.get("struct_nam") or a.get("pumpstatio") or "NHSA Pump Station").strip(),
                        "x": r1(e - ORIGIN_E),
                        "y": r1(n - ORIGIN_N),
                        "gz": r1(gz),
                        "lon": r6(lon),
                        "lat": r6(lat),
                        "kind": "nhsa_pump",
                    })

            elif name == "Rainfall_Flooding_Hotspots":
                for ft in feats:
                    geom = ft.get("geometry") or {}
                    a = ft.get("attributes") or {}
                    for path in geom.get("paths", []):
                        pts_3d, pts_wgs = [], []
                        for mx, my in path:
                            e, n = WEBMERC_TO_LOCAL.transform(mx, my)
                            lon, lat = WEBMERC_TO_WGS84.transform(mx, my)
                            gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 5.0)
                            pts_3d.append([r1(e - ORIGIN_E), r1(n - ORIGIN_N), r1(gz + 0.5)])
                            pts_wgs.append([r6(lon), r6(lat)])
                        if len(pts_3d) >= 2:
                            flood_hotspots.append({
                                "risk": (a.get("Name") or "Flood-Prone Corridor").strip(),
                                "pts": pts_3d,
                                "wgs": pts_wgs,
                            })

    # Add Hoboken Wet Weather Pump Stations (skip duplicates already within 60 ft of NHSA pump records)
    for ft in load_raw("wet_weather_pumps").get("features", []):
        g = ft.get("geometry")
        if g and g.get("type") == "Point":
            lon, lat = g["coordinates"][:2]
            e, n = TO_LOCAL.transform(lon, lat)
            lx, ly = r1(e - ORIGIN_E), r1(n - ORIGIN_N)
            if any(math.hypot(ps["x"] - lx, ps["y"] - ly) < 60.0 for ps in pumps):
                continue
            gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 6.0)
            pumps.append({
                "name": (ft.get("properties", {}).get("Name") or "Wet Weather Pump Station").strip(),
                "x": lx,
                "y": ly,
                "gz": r1(gz),
                "lon": r6(lon),
                "lat": r6(lat),
                "kind": "wet_weather_pump",
            })

    tanks = []
    for ft in load_raw("stormwater_row").get("features", []):
        g = ft.get("geometry")
        if g and g.get("type") == "Point":
            lon, lat = g["coordinates"][:2]
            e, n = TO_LOCAL.transform(lon, lat)
            gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 6.0)
            p = ft.get("properties") or {}
            tanks.append({
                "id": (p.get("Tank_ID") or p.get("FINAL_ID") or "").strip(),
                "type": (p.get("TYPE") or "GREEN_INFRA").strip(),
                "status": (p.get("Status") or "").strip(),
                "x": r1(e - ORIGIN_E),
                "y": r1(n - ORIGIN_N),
                "gz": r1(gz),
                "lon": r6(lon),
                "lat": r6(lat),
            })

    # FEMA / Advisory Flood Zones GeoJSON (for 2D explorer + metadata)
    flood_zones = []
    for ft in load_raw("flood_zones").get("features", []):
        g = ft.get("geometry")
        if not g:
            continue
        p = ft.get("properties") or {}
        flood_zones.append({
            "type": "Feature",
            "properties": {
                "zone": (p.get("ZONE") or "").strip(),
                "abfe_ft": p.get("ABFE_FT") or p.get("ABFE_1Pct"),
            },
            "geometry": g,
        })

    # Water Main Renewal & Infrastructure Upgrade Corridors (at ~ -5.5 ft below grade for X-Ray!)
    water_mains = []
    for src_name, phase_lbl in [
        ("water_upgrades_ph1", "Phase 1 Upgrade"),
        ("water_upgrades_ph2", "Phase 2 Upgrade"),
        ("water_renewal", "Water System Renewal"),
    ]:
        for ft in load_raw(src_name).get("features", []):
            g = ft.get("geometry")
            if not g:
                continue
            p = ft.get("properties") or {}
            shp = shp_transform(TO_LOCAL.transform, shape(g))
            lns = [shp] if shp.geom_type == "LineString" else (list(shp.geoms) if shp.geom_type == "MultiLineString" else [])
            for ln in lns:
                pts3d, wgs = [], []
                for x, y in ln.simplify(2.0).coords:
                    gz = sample_grid(dem, x, y, l_min_e, l_max_n, cell_ft, 8.0)
                    lon, lat = TO_WGS84.transform(x, y)
                    pts3d.append([r1(x - ORIGIN_E), r1(y - ORIGIN_N), r1(gz - 5.5)])
                    wgs.append([r6(lon), r6(lat)])
                if len(pts3d) >= 2:
                    st = str(p.get("Street") or "").strip()
                    fr = str(p.get("From_") or "").strip()
                    to = str(p.get("To_") or "").strip()
                    title = f"{st} ({fr} – {to})".strip() if st else f"{phase_lbl} ({p.get('Year') or ''})".strip()
                    water_mains.append({
                        "name": title,
                        "phase": phase_lbl,
                        "status": str(p.get("Status") or p.get("Year") or "").strip(),
                        "pts": pts3d,
                        "wgs": wgs,
                    })

    # Lead Service Line summary statistics (plus compact point list for 2D optional view)
    lsl_raw = load_raw("lead_service_lines").get("features", [])
    lsl_counts = Counter()
    lsl_prop_counts = Counter()
    for ft in lsl_raw:
        p = ft.get("properties") or {}
        cat = (p.get("MainSideCategory") or p.get("MainSideMaterial") or "Unknown").strip()
        pcat = (p.get("PropertySideCategory") or p.get("PropertySideMaterial") or "Unknown").strip()
        lsl_counts[cat] += 1
        lsl_prop_counts[pcat] += 1

    payload = {
        "sewers": sewers,
        "outfalls": outfalls,
        "inlets": inlets,
        "pumps": pumps,
        "tanks": tanks,
        "water_mains": water_mains,
        "flood_hotspots": flood_hotspots,
        "flood_zones": {"type": "FeatureCollection", "features": flood_zones},
        "water_service_lines_summary": {
            "total": len(lsl_raw),
            "by_category": dict(lsl_counts.most_common(10)),
            "by_property_category": dict(lsl_prop_counts.most_common(10)),
        },
    }
    out = DATA_DIR / "subsurface.json"
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        f"  Wrote data/subsurface.json ({out.stat().st_size / 1e6:.2f} MB): "
        f"{len(sewers)} sewers, {len(inlets)} inlets, {len(outfalls)} outfalls, {len(pumps)} pumps, {len(tanks)} stormwater tanks"
    )
    return payload


def build_transit(dem, l_min_e, l_max_n, cell_ft):
    """Build Hoboken multi-modal transit overlay: HBLR, NJT Rail, PATH (underground!), NJT Bus, Hoboken Hop, Citi Bike, Ferries."""
    print("=== Building multi-modal Transit & Mobility dataset ===")
    clip_box = Polygon([
        (SCENE_MIN_E - 600, SCENE_MIN_N - 600),
        (SCENE_MAX_E + 600, SCENE_MIN_N - 600),
        (SCENE_MAX_E + 600, SCENE_MAX_N + 600),
        (SCENE_MIN_E - 600, SCENE_MAX_N + 600),
    ])

    def process_lines(raw_name, z_offset=1.5, fixed_z=None, name_fn=None):
        out = []
        for ft in load_raw(raw_name).get("features", []):
            g = ft.get("geometry")
            if not g:
                continue
            p = ft.get("properties") or {}
            shp = shp_transform(TO_LOCAL.transform, shape(g))
            shp = shp.intersection(clip_box)
            if shp.is_empty:
                continue
            lines = [shp] if shp.geom_type == "LineString" else (list(shp.geoms) if shp.geom_type == "MultiLineString" else [])
            label = name_fn(p) if name_fn else ""
            for ln in lines:
                ln = ln.simplify(2.5, preserve_topology=True)
                pts3d, wgs = [], []
                for x, y in ln.coords:
                    z = fixed_z if fixed_z is not None else (sample_grid(dem, x, y, l_min_e, l_max_n, cell_ft, 8.0) + z_offset)
                    lon, lat = TO_WGS84.transform(x, y)
                    pts3d.append([r1(x - ORIGIN_E), r1(y - ORIGIN_N), r1(z)])
                    wgs.append([r6(lon), r6(lat)])
                if len(pts3d) >= 2:
                    out.append({"name": label, "pts": pts3d, "wgs": wgs})
        return out

    def process_points(raw_name, name_fn, extra_fn=None, z_offset=2.0, fixed_z=None):
        out = []
        for ft in load_raw(raw_name).get("features", []):
            g = ft.get("geometry")
            if not g or g.get("type") != "Point":
                continue
            lon, lat = g["coordinates"][:2]
            e, n = TO_LOCAL.transform(lon, lat)
            if not (SCENE_MIN_E - 500 <= e <= SCENE_MAX_E + 500 and SCENE_MIN_N - 500 <= n <= SCENE_MAX_N + 500):
                continue
            p = ft.get("properties") or {}
            z = fixed_z if fixed_z is not None else (sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 8.0) + z_offset)
            item = {
                "name": name_fn(p),
                "x": r1(e - ORIGIN_E),
                "y": r1(n - ORIGIN_N),
                "z": r1(z),
                "lon": r6(lon),
                "lat": r6(lat),
            }
            if extra_fn:
                item.update(extra_fn(p))
            out.append(item)
        return out

    hblr_lines = process_lines("hblr_lines", z_offset=2.5, name_fn=lambda p: str(p.get("LINE_CODE") or "HBLR").strip())
    hblr_stations = process_points("hblr_stations", name_fn=lambda p: str(p.get("STATION") or "HBLR Station").strip())
    rail_lines = process_lines("njt_rail_lines", z_offset=2.0, name_fn=lambda p: str(p.get("LINE_NAME") or p.get("LINE_CODE") or "NJT Rail").strip())
    rail_stations = process_points("njt_rail_stations", name_fn=lambda p: str(p.get("RAIL_SERVICE") or "Hoboken Terminal").strip())
    # PATH runs in underground tubes beneath Observer Hwy / Hoboken Terminal / Hudson River (~ -26 ft NAVD88!)
    path_lines = process_lines("path_lines", fixed_z=-26.0, name_fn=lambda p: str(p.get("RAIL_LINE") or "PATH").strip())
    path_stations = process_points("path_stations", fixed_z=-22.0, name_fn=lambda p: str(p.get("LOCATION") or "PATH Station").strip())
    bus_lines = process_lines("njt_bus_lines", z_offset=1.8, name_fn=lambda p: str(p.get("LINE") or p.get("LINE_STRING") or "NJT Bus").strip())
    bus_stops = process_points(
        "njt_bus_stops",
        name_fn=lambda p: str(p.get("DESCRIPTION_BSL") or f"Stop {p.get('STOP_NUM')}").strip(),
        extra_fn=lambda p: {"stop_num": p.get("STOP_NUM"), "dir": str(p.get("DIRECTION_OP") or "").strip()},
    )
    hop_routes = process_lines("hoboken_hop", z_offset=2.2, name_fn=lambda p: str(p.get("Name") or "Hoboken Hop").strip())
    citibike = process_points(
        "citibike",
        name_fn=lambda p: str(p.get("Locaton") or "Citi Bike").strip(),
        extra_fn=lambda p: {"docks": p.get("Docks"), "status": str(p.get("Status") or "").strip()},
    )

    # Add Hoboken's two iconic NY Waterway Ferry Terminals (14th St & Hoboken Terminal)
    ferries = []
    for fname, lon, lat in [
        ("Hoboken / NJ Transit Terminal Ferry", -74.02735, 40.73515),
        ("Hoboken 14th Street Ferry Terminal", -74.02385, 40.75275),
    ]:
        e, n = TO_LOCAL.transform(lon, lat)
        ferries.append({"name": fname, "x": r1(e - ORIGIN_E), "y": r1(n - ORIGIN_N), "z": 4.0, "lon": lon, "lat": lat})

    # Build continuous animation paths (sim_routes) for Living Transit & Waterfront Simulation!
    def stitch_street_corridor(street_names, sort_north=True):
        """Extract & order continuous 3D centerline points along a named Hoboken street corridor."""
        pts_raw = []
        target_names = {s.lower() for s in street_names}
        for ft in load_raw("streets").get("features", []):
            p = ft.get("properties") or {}
            nm = (p.get("FULLNAME") or "").strip().lower()
            if nm not in target_names:
                continue
            g = ft.get("geometry")
            if not g:
                continue
            shp = shp_transform(TO_LOCAL.transform, shape(g))
            lns = [shp] if shp.geom_type == "LineString" else (list(shp.geoms) if shp.geom_type == "MultiLineString" else [])
            for ln in lns:
                pts_raw.append(ln)
        if not pts_raw:
            return []
        merged = linemerge(pts_raw)
        cands = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
        # Keep main spine components (>= 400 ft long) ordered along North/South axis
        cands = [ln for ln in cands if ln.length >= 400.0]
        cands.sort(key=lambda ln: ln.centroid.y, reverse=not sort_north)
        ordered = []
        for ln in cands:
            coords = list(ln.coords)
            if (coords[-1][1] < coords[0][1]) == sort_north:
                coords.reverse()
            for x, y in coords:
                if ordered and math.hypot(x - ordered[-1][0], y - ordered[-1][1]) < 6.0:
                    continue
                ordered.append((x, y))
        out_pts = []
        for x, y in ordered:
            z = sample_grid(dem, x, y, l_min_e, l_max_n, cell_ft, 10.0)
            out_pts.append([r1(x - ORIGIN_E), r1(y - ORIGIN_N), r1(z + 0.6)])
        return out_pts

    def best_merged_paths(lines_list, min_len=600.0, z_override=None, top_k=3):
        lns = []
        for item in lines_list:
            pts = item.get("pts") or []
            if len(pts) >= 2:
                lns.append(LineString([(p[0], p[1]) for p in pts]))
        if not lns:
            return []
        merged = linemerge(lns)
        cands = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
        cands = sorted([ln for ln in cands if ln.length >= min_len], key=lambda ln: ln.length, reverse=True)[:top_k]
        out = []
        for ln in cands:
            pts3 = []
            for x, y in ln.simplify(2.5).coords:
                z = z_override if z_override is not None else (sample_grid(dem, x + ORIGIN_E, y + ORIGIN_N, l_min_e, l_max_n, cell_ft, 10.0) + 1.2)
                pts3.append([r1(x), r1(y), r1(z)])
            if len(pts3) >= 2:
                out.append(pts3)
        return out

    # 1. HBLR continuous routes (Hoboken Terminal <-> 2nd St <-> 9th St <-> Lincoln Harbor + Tonnelle bypass)
    sim_hblr = [l["pts"] for l in hblr_lines if len(l["pts"]) >= 20]
    # 2. PATH underground tunnels (-26 ft NAVD88) + schematic Hudson River tube approaches east toward Manhattan
    path_west = best_merged_paths(path_lines, min_len=800.0, z_override=-26.0, top_k=2)
    sim_path = []
    for pw in path_west:
        # Ensure path ends at Hoboken PATH station (x ~ 1192, y ~ -4027) then continues under the Hudson!
        if pw[0][0] > pw[-1][0]:
            pw = list(reversed(pw))
        sim_path.append(pw + [[1650.0, -3890.0, -34.0], [2400.0, -3650.0, -48.0], [3450.0, -3300.0, -54.0]])
    if not sim_path:
        sim_path.append([[-261.7, -5113.8, -26.0], [1192.4, -4027.3, -26.0], [3450.0, -3300.0, -54.0]])
    # 3. NJT Commuter Rail approaching Hoboken Terminal yard
    sim_rail = best_merged_paths(rail_lines, min_len=500.0, top_k=2)
    # 4. NJT Bus 126 (Washington St Northbound & Willow/Clinton Southbound)
    wash_nb = stitch_street_corridor(["Washington St"], sort_north=True)
    clinton_sb = stitch_street_corridor(["Clinton St"], sort_north=False)
    willow_sb = stitch_street_corridor(["Willow Ave"], sort_north=False)
    sim_bus = [p for p in [wash_nb, clinton_sb, willow_sb] if len(p) >= 6]
    # 5. Hoboken Hop shuttles (Green/Red/Blue loops stitched along real corridors)
    sim_hop = []
    for hop_name in ("Green Hop", "Red Hop", "Blue Hop"):
        segs = [l for l in hop_routes if l["name"] == hop_name]
        merged_h = best_merged_paths(segs, min_len=600.0, top_k=1)
        if merged_h:
            sim_hop.append({"name": hop_name, "pts": merged_h[0]})
    if not sim_hop and len(wash_nb) >= 6:
        sim_hop.append({"name": "Green Hop", "pts": wash_nb})
    # 6. NY Waterway Ferries across the Hudson (Hoboken Terminal -> Midtown/Brookfield & 14th St -> W 39th St)
    sim_ferries = [
        {
            "name": "NY Waterway · Hoboken Terminal ↔ W. 39th St",
            "pts": [[1630.0, -4120.0, 1.5], [2180.0, -3950.0, 1.5], [2860.0, -3420.0, 1.5], [3480.0, -2500.0, 1.5]],
        },
        {
            "name": "NY Waterway · Hoboken Terminal ↔ Brookfield Pl",
            "pts": [[1620.0, -4170.0, 1.5], [2200.0, -4320.0, 1.5], [2950.0, -4550.0, 1.5], [3480.0, -4780.0, 1.5]],
        },
        {
            "name": "NY Waterway · Hoboken 14th St ↔ Midtown W. 39th",
            "pts": [[2560.0, 2280.0, 1.5], [2960.0, 2320.0, 1.5], [3480.0, 2480.0, 1.5]],
        },
    ]

    payload = {
        "hblr_lines": hblr_lines,
        "hblr_stations": hblr_stations,
        "rail_lines": rail_lines,
        "rail_stations": rail_stations,
        "path_lines": path_lines,
        "path_stations": path_stations,
        "bus_lines": bus_lines,
        "bus_stops": bus_stops,
        "hop_routes": hop_routes,
        "citibike": citibike,
        "ferries": ferries,
        "sim_routes": {
            "hblr": sim_hblr,
            "path": sim_path,
            "rail": sim_rail,
            "bus": sim_bus,
            "hop": sim_hop,
            "ferries": sim_ferries,
        },
    }
    out = DATA_DIR / "transit.json"
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        f"  Wrote data/transit.json ({out.stat().st_size / 1e3:.0f} KB): "
        f"HBLR={len(hblr_stations)} stns, Rail={len(rail_stations)}, PATH={len(path_stations)}, "
        f"Bus={len(bus_stops)} stops/{len(bus_lines)} lines, Hop={len(hop_routes)}, CitiBike={len(citibike)}"
    )
    return payload


def build_landmarks(dem, l_min_e, l_max_n, cell_ft):
    """Curated Hoboken architectural, topographic, transit, and resiliency landmarks with 3D camera presets."""
    raw = [
        ("city", "Citywide Overview", -74.0324, 40.7448, 3600, 2600, "Full 1.25 sq mi Mile Square City — Castle Point bluff to western flood bowl"),
        ("terminal", "Hoboken Terminal & PATH", -74.0282, 40.7354, 1100, 620, "1907 Beaux-Arts Lackawanna Terminal, NJT Rail, HBLR, PATH tubes & NY Waterway Ferry"),
        ("washington", "Washington Street Corridor", -74.0298, 40.7430, 950, 520, "Historic main street — 19th-century brick mixed-use storefronts, bus spine & bikeway"),
        ("castlepoint", "Castle Point & Stevens", -74.0246, 40.7447, 1050, 640, "Serpentinite bluff rising ~100 ft NAVD88 above the Hudson — Hoboken's highest point"),
        ("nw_park", "Northwest Resiliency Park", -74.0365, 40.7536, 1000, 540, "5-acre stormwater park storing up to 2M gallons in the western low-lying flood bowl"),
        ("pier_a", "Pier A & Sinatra Drive", -74.0268, 40.7376, 980, 500, "Waterfront park overlooking Lower Manhattan & Historic Hoboken piers"),
        ("maxwell", "Maxwell Place & 14th St Pier", -74.0258, 40.7510, 1100, 580, "Former Maxwell House coffee plant site (see 1930–2025 swipe!) & 14th St Ferry"),
        ("church_sq", "Church Square Park & City Hall", -74.0315, 40.7418, 900, 480, "Historic 1883 City Hall, Public Library, and Victorian brownstone blocks"),
        ("southwest", "Southwest Park & Flood Bowl", -74.0398, 40.7378, 1050, 560, "Low-lying western basin (~4 ft NAVD88), H1 pump station & Resiliency Park"),
    ]
    out = []
    for key, title, lon, lat, dist, elev, desc in raw:
        e, n = TO_LOCAL.transform(lon, lat)
        gz = sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 10.0)
        out.append({
            "id": key,
            "title": title,
            "lon": lon,
            "lat": lat,
            "x": r1(e - ORIGIN_E),
            "y": r1(n - ORIGIN_N),
            "gz": r1(gz),
            "cam_dist": dist,
            "cam_elev": elev,
            "desc": desc,
        })
    (DATA_DIR / "landmarks.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"  Wrote data/landmarks.json ({len(out)} presets)")


def build_civic_analytics(dem, l_min_e, l_max_n, cell_ft, parcel_records, bldg_payload, transit_payload, sub_payload):
    """Build Phase 4 Hoboken civic analytics: Curb Parking & Vision Zero Daylighting, ParkMobile zones, EV chargers, Every Lot Zoning & Housing Era metrics -> data/civic.json."""
    print("=== Building Civic Analytics (Parking, Vision Zero Daylighting, Every Lot Zoning & Housing) ===")

    # 1. Vision Zero Daylighting 2023 (176 corners)
    daylighting = []
    dl_pts = []
    for ft in load_raw("daylighting_2023").get("features", []):
        g = ft.get("geometry")
        if not g or g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        e, n = TO_LOCAL.transform(lon, lat)
        lx, ly = r1(e - ORIGIN_E), r1(n - ORIGIN_N)
        gz = r1(sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 8.0))
        p = ft.get("properties") or {}
        dl_pts.append((lx, ly))
        daylighting.append({
            "name": str(p.get("Intersection") or "").strip(),
            "street": str(p.get("Street") or "").strip(),
            "cross": str(p.get("Cross_Street") or "").strip(),
            "x": lx,
            "y": ly,
            "gz": gz,
            "lon": r6(lon),
            "lat": r6(lat),
            "delin": int(p.get("F__of_Delineators") or 0),
            "school": bool(p.get("Near_School")),
            "park": bool(p.get("Near_Park")),
            "vz_hc": bool(p.get("VZ_High_Crash_Intersection")),
            "done": str(p.get("Completed") or "").strip().upper() == "Y",
            "yr": str(p.get("Year_Completed") or "").strip(),
        })

    # 2. ParkMobile Activated Metered Curb Zones (468 curb segments)
    parking_zones = []
    pm_lines_loc = []
    for ft in load_raw("parking_zones_2023").get("features", []):
        g = ft.get("geometry")
        if not g:
            continue
        p = ft.get("properties") or {}
        shp = shp_transform(TO_LOCAL.transform, shape(g))
        lns = [shp] if shp.geom_type == "LineString" else (list(shp.geoms) if shp.geom_type == "MultiLineString" else [])
        for ln in lns:
            pts3 = []
            for x, y in ln.simplify(2.0).coords:
                gz = sample_grid(dem, x, y, l_min_e, l_max_n, cell_ft, 8.0)
                pts3.append([r1(x - ORIGIN_E), r1(y - ORIGIN_N), r1(gz + 0.9)])
            if len(pts3) >= 2:
                pm_lines_loc.append(ln)
                parking_zones.append({
                    "zone": str(p.get("Zone") or "").strip(),
                    "rate": str(p.get("Rate") or "").strip(),
                    "max_dur": str(p.get("Max_Durati") or "").strip(),
                    "hours": str(p.get("Enforcemen") or "").strip(),
                    "street": str(p.get("Street") or "").strip(),
                    "from": str(p.get("From_") or "").strip(),
                    "to": str(p.get("To_") or "").strip(),
                    "side": str(p.get("Side") or "").strip(),
                    "len_ft": r1(ln.length),
                    "pts": pts3,
                })

    # 3. Curb Parking Capacity Model across 3 clear Hoboken scenarios per street segment
    # Stall length = 20 ft; curb sides = 2 if curb_w >= 26 ft else 1 (or 0 for tiny alleys < 18 ft)
    bus_pts = [(s["x"], s["y"]) for s in transit_payload.get("bus_stops", [])]
    pm_tree = STRtree(pm_lines_loc) if pm_lines_loc else None
    streets_data = json.loads((DATA_DIR / "streets.json").read_text(encoding="utf-8")).get("streets", [])

    by_street = defaultdict(lambda: {"blocks": 0, "len_ft": 0.0, "vz": 0, "nj": 0, "pre": 0, "metered_blocks": 0, "dl_corners": 0, "cx": 0.0, "cy": 0.0, "gz": 8.0})
    tot_vz = tot_nj = tot_pre = metered_segs = 0

    for st in streets_data:
        pts = st.get("pts") or []
        if len(pts) < 2:
            continue
        name = st.get("name") or "Unnamed"
        curb_w = float(st.get("curb_w") or 32.0)
        sides = 2 if curb_w >= 26.0 else (1 if curb_w >= 18.0 else 0)
        if sides == 0:
            continue
        # Subtract 1 curb side where protected bike lane exists
        if "protected" in (st.get("bike") or "").lower():
            sides = max(0, sides - 1)

        seg_len = sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))
        if seg_len < 55.0:
            continue

        mid = pts[len(pts) // 2]
        # Count nearby Vision Zero daylighting corners at block ends (within 45 ft)
        p_start, p_end = pts[0], pts[-1]
        dl_near = sum(
            1 for dx, dy in dl_pts
            if math.hypot(dx - p_start[0], dy - p_start[1]) < 50.0 or math.hypot(dx - p_end[0], dy - p_end[1]) < 50.0
        )
        # Count nearby NJT bus stops along segment (-55 ft bus zone each)
        bus_near = sum(1 for bx, by in bus_pts if math.hypot(bx - mid[0], by - mid[1]) < seg_len * 0.55)

        # Check ParkMobile overlap
        ln_local = LineString([(p[0] + ORIGIN_E, p[1] + ORIGIN_N) for p in pts])
        is_metered = False
        if pm_tree is not None:
            for idx in pm_tree.query(ln_local.buffer(24.0)):
                if ln_local.buffer(24.0).intersects(pm_lines_loc[idx]):
                    is_metered = True
                    break

        # Effective curb length per side across 3 transparent scenarios:
        # - vz_current: 25 ft Vision Zero daylighting each corner (50 ft/side) + 12 ft hydrant/driveway allowance
        # - nj_statute: NJSA 39:4-138 strict (25 ft crosswalk + 50 ft stop/signal avg = 75 ft/side) + 18 ft hydrant/driveway
        # - pre_daylighting: minimal 15 ft corners (30 ft/side) + 10 ft hydrant allowance
        eff_vz = max(0.0, (seg_len - 62.0) * sides - bus_near * 55.0)
        eff_nj = max(0.0, (seg_len - 93.0) * sides - bus_near * 60.0)
        eff_pre = max(0.0, (seg_len - 40.0) * sides - bus_near * 45.0)

        sp_vz = int(eff_vz // 20.0)
        sp_nj = int(eff_nj // 20.0)
        sp_pre = int(eff_pre // 20.0)

        tot_vz += sp_vz
        tot_nj += sp_nj
        tot_pre += sp_pre
        if is_metered:
            metered_segs += 1

        agg = by_street[name]
        agg["blocks"] += 1
        agg["len_ft"] += seg_len
        agg["vz"] += sp_vz
        agg["nj"] += sp_nj
        agg["pre"] += sp_pre
        agg["dl_corners"] += min(4, dl_near)
        if is_metered:
            agg["metered_blocks"] += 1
        agg["cx"] += mid[0]
        agg["cy"] += mid[1]
        agg["gz"] = mid[2]

    parking_streets = []
    for nm, a in by_street.items():
        if a["vz"] <= 0 and a["pre"] <= 0:
            continue
        parking_streets.append({
            "street": nm,
            "blocks": a["blocks"],
            "len_ft": int(round(a["len_ft"])),
            "vz": a["vz"],
            "nj": a["nj"],
            "pre": a["pre"],
            "metered": a["metered_blocks"],
            "dl_corners": a["dl_corners"],
            "x": r1(a["cx"] / a["blocks"]),
            "y": r1(a["cy"] / a["blocks"]),
            "gz": r1(a["gz"]),
        })
    parking_streets.sort(key=lambda s: -s["vz"])

    # 4. Municipal Parking Garages & City EV Chargers
    garages = []
    for ft in load_raw("parking_facilities").get("features", []):
        g = ft.get("geometry")
        if not g or g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        e, n = TO_LOCAL.transform(lon, lat)
        p = ft.get("properties") or {}
        garages.append({
            "name": str(p.get("Name") or "Municipal Garage").strip(),
            "info": str(p.get("PopupInfo") or "").strip(),
            "x": r1(e - ORIGIN_E),
            "y": r1(n - ORIGIN_N),
            "lon": r6(lon),
            "lat": r6(lat),
        })

    ev_chargers = []
    for ft in load_raw("ev_chargers").get("features", []):
        g = ft.get("geometry")
        if not g or g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        e, n = TO_LOCAL.transform(lon, lat)
        gz = r1(sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 10.0))
        p = ft.get("properties") or {}
        ev_chargers.append({
            "loc": str(p.get("Location") or "EV Station").strip(),
            "type": str(p.get("Type") or "Level 2").strip(),
            "ports": int(p.get("Ports") or 2),
            "green_pass": str(p.get("Green_Pass") or "").strip(),
            "x": r1(e - ORIGIN_E),
            "y": r1(n - ORIGIN_N),
            "gz": gz,
            "lon": r6(lon),
            "lat": r6(lat),
        })

    # 5. Every Lot Zoning & Housing Era Analytics (Hoboken Ch. 196 reference envelopes + real MOD-IV / 2025 unit counts)
    ZONE_REF = {
        "R-1": (40, "Historic Residential / Brownstone Rowhouse Core"),
        "R-2": (40, "Neighborhood Residential Mixed Density"),
        "R-3": (40, "Western Residential & Neighborhood Multifamily"),
        "C-1": (60, "Central Business / Washington St Commercial Spine"),
        "C-2": (40, "Neighborhood Commercial Corridor"),
        "C-3": (50, "Highway & Gateway Commercial"),
        "C-4": (40, "Waterfront-Adjacent Commercial"),
        "I-1": (50, "Industrial / Northwest & Southwest Transition"),
        "I-1 (W)": (50, "Industrial Waterfront Overlay"),
        "I-2": (40, "Light Industrial & Mixed Conversion"),
        "W (N)": (120, "Northern Waterfront Redevelopment / High-Rise"),
        "RPA": (90, "Redevelopment Plan Area (plan-specific bulk rules)"),
        "UD": (100, "University District (Stevens Institute / Castle Point)"),
        "R-CP": (40, "Castle Point Historic Residential"),
        "R-WT": (40, "Willow Terrace Historic Cottages"),
    }

    z_agg = defaultdict(lambda: {"lots": 0, "units": 0, "historic": 0, "flood": 0, "rc": 0, "heights": [], "sample_x": 0.0, "sample_y": 0.0, "b_cnt": 0})
    for p in parcel_records:
        z = (p.get("zone") or "Unassigned").strip()
        a = z_agg[z]
        a["lots"] += 1
        a["units"] += int(p.get("units") or 0)
        if p.get("hd"):
            a["historic"] += 1
        if p.get("fld_zone") in ("AE", "VE", "A", "AO"):
            a["flood"] += 1
        if p.get("rc") and "Exempt" not in p["rc"]:
            a["rc"] += 1

    for b in bldg_payload.get("buildings", []):
        z = (b.get("zone") or "Unassigned").strip()
        a = z_agg[z]
        a["heights"].append(float(b.get("h") or 0))
        a["sample_x"] += b["cx"]
        a["sample_y"] += b["cy"]
        a["b_cnt"] += 1

    zoning_summary = []
    for z, a in z_agg.items():
        if a["lots"] < 3:
            continue
        ref_h, desc = ZONE_REF.get(z, (None, "Municipal / Special Overlay District"))
        hs = a["heights"]
        med_h = round(float(np.median(hs)), 1) if hs else None
        max_h = round(float(max(hs)), 1) if hs else None
        zoning_summary.append({
            "zone": z,
            "desc": desc,
            "ref_max_ft": ref_h,
            "lots": a["lots"],
            "buildings": a["b_cnt"],
            "units": a["units"],
            "median_h_ft": med_h,
            "max_h_ft": max_h,
            "historic_lots": a["historic"],
            "flood_lots": a["flood"],
            "rc_lots": a["rc"],
            "x": r1(a["sample_x"] / a["b_cnt"]) if a["b_cnt"] else 0.0,
            "y": r1(a["sample_y"] / a["b_cnt"]) if a["b_cnt"] else 0.0,
        })
    zoning_summary.sort(key=lambda r: -r["units"])

    # Housing units & buildings by construction era (MOD-IV yr + July 2025 unit counts)
    era_bins = [
        ("Pre-1890", 0, 1889),
        ("1890–1909", 1890, 1909),
        ("1910–1929", 1910, 1929),
        ("1930–1959", 1930, 1959),
        ("1960–1989", 1960, 1989),
        ("1990–1999", 1990, 1999),
        ("2000–2009", 2000, 2009),
        ("2010–2014", 2010, 2014),
        ("2015–2019", 2015, 2019),
        ("2020–2025", 2020, 2026),
    ]
    housing_eras = []
    for label, y0, y1 in era_bins:
        lots_e = [p for p in parcel_records if p.get("yr") and y0 <= p["yr"] <= y1]
        housing_eras.append({
            "era": label,
            "lots": len(lots_e),
            "units": sum(int(p.get("units") or 0) for p in lots_e),
        })

    payload = {
        "parking_summary": {
            "blocks_modeled": sum(s["blocks"] for s in parking_streets),
            "scenarios": {
                "vz_current": {"label": "Current Hoboken (Vision Zero 25′ Daylighting)", "spaces": tot_vz},
                "nj_statute": {"label": "Strict NJ Statute (25′ Crosswalk / 50′ Stop)", "spaces": tot_nj},
                "pre_daylighting": {"label": "Pre-Daylighting Baseline (Minimal Clearances)", "spaces": tot_pre},
            },
            "parkmobile_segments": len(parking_zones),
            "daylighted_corners": len(daylighting),
            "metered_blocks": metered_segs,
            "method_note": "Estimated from Hoboken GIS street lengths, curb-to-curb widths, protected bike lanes, NJT bus stops, and 20 ft parallel stall length. Excludes private driveways not mapped in municipal GIS.",
        },
        "parking_streets": parking_streets,
        "parking_zones": parking_zones,
        "daylighting": daylighting,
        "garages": garages,
        "ev_chargers": ev_chargers,
        "zoning_summary": zoning_summary,
        "housing_eras": housing_eras,
        "lsl_summary": sub_payload.get("water_service_lines_summary", {}),
    }
    out = DATA_DIR / "civic.json"
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        f"  Wrote data/civic.json ({out.stat().st_size / 1e3:.0f} KB): "
        f"{len(daylighting)} Vision Zero corners, {len(parking_zones)} ParkMobile zones, "
        f"est. {tot_vz:,} curb spaces (VZ) / {tot_nj:,} (NJ strict) / {tot_pre:,} (Pre-VZ)"
    )
    return payload


def build_evidence(bldg_payload, dem, l_min_e, l_max_n, cell_ft):
    """Compile and PII-validate curated community evidence records from evidence/records/*.json -> data/evidence.json."""
    print("=== Compiling community Evidence & Verification library ===")
    records = []
    email_re = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
    phone_re = re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b")
    buildings = bldg_payload.get("buildings", [])

    if EVIDENCE_RECORDS.exists():
        for p in sorted(EVIDENCE_RECORDS.glob("*.json")):
            raw_text = p.read_text(encoding="utf-8")
            if email_re.search(raw_text) or phone_re.search(raw_text):
                raise ValueError(f"PII (email/phone) detected in evidence record {p.name}!")
            rec = json.loads(raw_text)
            for req_key in ("id", "place", "observation_date", "source", "detail", "limits"):
                if not rec.get(req_key):
                    raise ValueError(f"Evidence record {p.name} missing required key: {req_key}")
            place = rec["place"]
            lon = float(place["lon"])
            lat = float(place["lat"])
            e, n = TO_LOCAL.transform(lon, lat)
            lx, ly = r1(e - ORIGIN_E), r1(n - ORIGIN_N)
            gz = r1(sample_grid(dem, e, n, l_min_e, l_max_n, cell_ft, 10.0))

            # Auto-link by explicit building_id, exact block-lot match (nearest if multiple), or nearest building within 180 ft
            linked_b = None
            target_bid = (place.get("building_id") or "").strip()
            if target_bid:
                for b in buildings:
                    if b.get("id") == target_bid:
                        linked_b = b
                        break
            target_bl = (place.get("bl") or "").strip()
            if linked_b is None and target_bl:
                bl_matches = [b for b in buildings if b.get("bl") == target_bl]
                if bl_matches:
                    linked_b = min(bl_matches, key=lambda b: math.hypot(b["cx"] - lx, b["cy"] - ly))
            if linked_b is None:
                best_d = 180.0
                for b in buildings:
                    d = math.hypot(b["cx"] - lx, b["cy"] - ly)
                    if d < best_d:
                        best_d = d
                        linked_b = b

            records.append({
                "id": rec["id"],
                "category": rec.get("category") or "verification",
                "place": {
                    "name": place.get("name") or "",
                    "address": place.get("address") or (linked_b.get("addr") if linked_b else ""),
                    "bl": target_bl or (linked_b.get("bl") if linked_b else ""),
                    "building_id": linked_b["id"] if linked_b else target_bid,
                    "lon": r6(lon),
                    "lat": r6(lat),
                    "x": lx,
                    "y": ly,
                    "gz": gz,
                },
                "observation_date": rec["observation_date"],
                "source": rec["source"],
                "source_url": rec.get("source_url") or "",
                "detail": rec["detail"],
                "limits": rec["limits"],
                "measured_height_ft": rec.get("measured_height_ft"),
                "measured_floors": rec.get("measured_floors"),
                "file": f"evidence/records/{p.name}",
            })

    payload = {
        "schema_version": 1,
        "count": len(records),
        "records": records,
    }
    out = DATA_DIR / "evidence.json"
    out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"  Wrote data/evidence.json ({len(records)} verified records)")
    return payload


def write_manifest(bldg_payload, sub_payload, transit_payload, evidence_payload):
    """Write reproducible provenance & SHA-256 manifest for all generated static datasets."""
    files = {}
    for p in sorted(DATA_DIR.glob("*")):
        if p.is_file() and p.name != "manifest.json":
            h = hashlib.sha256(p.read_bytes()).hexdigest()
            files[p.name] = {"bytes": p.stat().st_size, "sha256": h}

    b_stats = bldg_payload.get("stats", {})
    uses_lidar26 = b_stats.get("h_src:lidar_2026", 0) > 0
    manifest = {
        "project": "Open Hoboken",
        "built_at": datetime.now(timezone.utc).isoformat(),
        "crs": CRS_LOCAL,
        "vertical_datum": "NAVD88 (US survey feet)",
        "origin_epsg3424": [ORIGIN_E, ORIGIN_N],
        "counts": {
            "buildings": bldg_payload["count"],
            "building_provenance": b_stats,
            "sewer_segments": len(sub_payload["sewers"]),
            "catch_basins": len(sub_payload["inlets"]),
            "outfalls": len(sub_payload["outfalls"]),
            "pump_stations": len(sub_payload["pumps"]),
            "stormwater_tanks": len(sub_payload["tanks"]),
            "hblr_stations": len(transit_payload["hblr_stations"]),
            "bus_stops": len(transit_payload["bus_stops"]),
            "citibike_stations": len(transit_payload["citibike"]),
            "evidence_records": evidence_payload["count"],
        },
        "sources": [
            {"name": "City of Hoboken ArcGIS Hub (LDmC4ZVHdfKcEzxl)", "role": "Building footprints, zoning, redevelopment, historic district, 2023 street trees, streetlights, streets (curb/ROW widths), parks, flood zones, unit counts, rent control, NHSA sewers/inlets/pumps"},
            {"name": "NJOGIS / NJGIN Statewide Framework", "role": "MOD-IV parcels composite (PCL_MUN=0905, full condo lot union), road centerlines, 1930–2020 WMS aerial archive, 2025 6-inch 4-band COG orthoimagery (s3://njogis-imagery/2025/cog/)"},
            {"name": "USGS 3DEP NJ_NE6County_B23 (Sep 2026) & NJOGIS QL2 LiDAR", "role": "Sep 2026 1m bare-earth DEM for terrain & flood modeling; " + ("Sep 2026 QL1 LAZ point clouds for 3D roofs" if uses_lidar26 else "NJOGIS Post-Sandy QL2 classified LiDAR for baseline 3D roofs + roof forms (optional --lidar-2026 flag for full 2026 LAZ)")},
            {"name": f"Overture Maps Foundation ({OVERTURE_RELEASE})", "role": "2026 global building footprints & measured heights/floor counts upgrading post-2014 towers, vertical overbuilds & missing footprints"},
            {"name": "NJ Transit GIS & Hudson County", "role": "HBLR light rail, NJT commuter rail, PATH lines/stations, NJT bus routes/stops, Hoboken Hop"},
            {"name": "OpenStreetMap Contributors (ODbL) & Community Evidence", "role": "Ground-floor storefront/amenity POIs, landmark names, and curated community verification records in evidence/records/"},
        ],
        "files": files,
    }
    (DATA_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"=== Wrote data/manifest.json ({len(files)} output assets checksummed) ===")


def main():
    lidar_npz = np.load(SOURCES_RAW / "lidar_derived" / "hoboken_lidar_3ft.npz")
    dem = lidar_npz["dem_3ft"]
    all_dsm = lidar_npz["all_dsm"]
    cell_ft = float(lidar_npz["cell_ft"])
    l_min_e = float(lidar_npz["min_e"])
    l_max_n = float(lidar_npz["max_n"])

    parcel_polys, parcel_records, parcel_tree = build_dedup_parcels()
    pois, osm_bldgs = parse_osm_pois_and_buildings()
    ov_bldgs = parse_overture_buildings()
    bldg_payload = build_buildings(parcel_polys, parcel_records, parcel_tree, pois, osm_bldgs, ov_bldgs)
    build_streets_and_parks(dem, l_min_e, l_max_n, cell_ft)
    build_trees_and_lights(dem, all_dsm, l_min_e, l_max_n, cell_ft)
    sub_payload = build_subsurface(dem, l_min_e, l_max_n, cell_ft)
    transit_payload = build_transit(dem, l_min_e, l_max_n, cell_ft)
    build_landmarks(dem, l_min_e, l_max_n, cell_ft)
    evidence_payload = build_evidence(bldg_payload, dem, l_min_e, l_max_n, cell_ft)
    build_civic_analytics(dem, l_min_e, l_max_n, cell_ft, parcel_records, bldg_payload, transit_payload, sub_payload)
    write_manifest(bldg_payload, sub_payload, transit_payload, evidence_payload)


if __name__ == "__main__":
    main()
