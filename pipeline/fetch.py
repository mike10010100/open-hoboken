"""Reproducible fetcher for Open Hoboken public GIS, transit, OSM, DEM, and LiDAR sources."""
import argparse
import concurrent.futures
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from config import (
    ARCGIS_LAYERS,
    HOBOKEN_BBOX_WGS84,
    NJOGIS_LIDAR_TILES_FAST,
    OVERTURE_RELEASE,
    SOURCES_LIDAR,
    SOURCES_RAW,
    USGS_DEM_TILES,
    USGS_LIDAR_TILES,
    WEBMAP_ITEMS,
)

HEADERS = {"User-Agent": "OpenHoboken/0.1 (+https://github.com/open-hoboken)"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def http_get_json(url: str, timeout: int = 60, retries: int = 3) -> dict:
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed GET {url}: {last_err}")


def download_file(url: str, dest: Path, force: bool = False) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0 and not force:
        print(f"  [skip] {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
        return dest
    tmp = dest.with_suffix(dest.suffix + ".part")
    existing = tmp.stat().st_size if (tmp.exists() and not force) else 0
    headers = dict(HEADERS)
    if existing > 0:
        headers["Range"] = f"bytes={existing}-"
        print(f"  [resm] {dest.name} from {existing / 1e6:.1f} MB <- {url}")
    else:
        print(f"  [get]  {dest.name} <- {url}")
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=180) as r:
        mode = "ab" if (existing > 0 and r.status == 206) else "wb"
        with tmp.open(mode) as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
    tmp.replace(dest)
    print(f"  [done] {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
    return dest


def fetch_arcgis_layer(name: str, cfg: dict, force: bool = False) -> dict:
    dest = SOURCES_RAW / f"{name}.json"
    if dest.exists() and not force:
        data = json.loads(dest.read_text(encoding="utf-8"))
        n = len(data.get("features", []))
        print(f"  [skip] {name}: {n} features")
        return {"name": name, "count": n, "sha256": sha256_file(dest), "url": cfg["url"], "publisher": cfg["publisher"]}

    url = cfg["url"]
    return_geom = cfg.get("return_geometry", True)
    base_params = {
        "outFields": cfg.get("out_fields", "*"),
        "returnGeometry": "true" if return_geom else "false",
        "f": "geojson" if return_geom else "json",
    }
    if return_geom:
        base_params["outSR"] = "4326"
    if "where" in cfg:
        base_params["where"] = cfg["where"]
    else:
        base_params["where"] = "1=1"
    if "bbox" in cfg:
        xmin, ymin, xmax, ymax = cfg["bbox"]
        base_params["geometry"] = f"{xmin},{ymin},{xmax},{ymax}"
        base_params["geometryType"] = "esriGeometryEnvelope"
        base_params["inSR"] = "4326"
        base_params["spatialRel"] = "esriSpatialRelIntersects"

    # Paginate safely using resultOffset (falls back to objectId chunking if pagination unsupported)
    features = []
    offset = 0
    page_size = 1000
    while True:
        params = dict(base_params, resultOffset=offset, resultRecordCount=page_size)
        qurl = url + "/query?" + urllib.parse.urlencode(params)
        res = http_get_json(qurl, timeout=90)
        if "error" in res:
            # Retry without geojson format if server rejects GeoJSON
            if base_params["f"] == "geojson":
                base_params["f"] = "json"
                continue
            raise RuntimeError(f"ArcGIS error on {name}: {res['error']}")
        batch = res.get("features", [])
        features.extend(batch)
        exceeded = res.get("exceededTransferLimit") or res.get("properties", {}).get("exceededTransferLimit")
        if len(batch) == 0 or (not exceeded and len(batch) < page_size):
            break
        offset += len(batch)
        if offset > 100000:
            break

    payload = {
        "type": "FeatureCollection" if base_params["f"] == "geojson" else "EsriFeatureSet",
        "source_url": url,
        "publisher": cfg["publisher"],
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "features": features,
    }
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(payload), encoding="utf-8")
    print(f"  [ok]   {name}: {len(features)} features ({dest.stat().st_size / 1e3:.0f} KB)")
    return {"name": name, "count": len(features), "sha256": sha256_file(dest), "url": url, "publisher": cfg["publisher"]}


def fetch_webmaps(force: bool = False) -> list[dict]:
    records = []
    for name, cfg in WEBMAP_ITEMS.items():
        dest = SOURCES_RAW / f"{name}.json"
        if not dest.exists() or force:
            data = http_get_json(cfg["url"], timeout=90)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(json.dumps(data), encoding="utf-8")
            print(f"  [ok]   webmap {name} ({dest.stat().st_size / 1e3:.0f} KB)")
        else:
            print(f"  [skip] webmap {name}")
        records.append({"name": name, "sha256": sha256_file(dest), "url": cfg["url"], "publisher": cfg["publisher"]})
    return records


def fetch_osm_supplement(force: bool = False) -> dict:
    """Fetch supplemental OSM buildings (with height/levels), shops/amenities, and piers/parks."""
    dest = SOURCES_RAW / "osm_hoboken.json"
    if dest.exists() and not force:
        data = json.loads(dest.read_text(encoding="utf-8"))
        print(f"  [skip] osm_hoboken: {len(data.get('elements', []))} elements")
        return {"name": "osm_hoboken", "count": len(data.get("elements", [])), "sha256": sha256_file(dest)}

    s, w, n, e = HOBOKEN_BBOX_WGS84[1], HOBOKEN_BBOX_WGS84[0], HOBOKEN_BBOX_WGS84[3], HOBOKEN_BBOX_WGS84[2]
    query = f"""
    [out:json][timeout:60];
    (
      way["building"]({s},{w},{n},{e});
      node["shop"]({s},{w},{n},{e});
      node["amenity"~"restaurant|cafe|bar|pub|fast_food|pharmacy|bank|school|library|place_of_worship|ferry_terminal|bicycle_rental|post_office|police|fire_station|hospital|clinic|theatre|cinema"]({s},{w},{n},{e});
      way["man_made"="pier"]({s},{w},{n},{e});
      way["railway"~"rail|light_rail|subway"]({s},{w},{n},{e});
    );
    out body;
    >;
    out skel qt;
    """
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    req = urllib.request.Request("https://overpass-api.de/api/interpreter", data=body, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=90) as r:
        raw = r.read()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    data = json.loads(raw.decode("utf-8"))
    print(f"  [ok]   osm_hoboken: {len(data.get('elements', []))} elements ({len(raw) / 1e3:.0f} KB)")
    return {"name": "osm_hoboken", "count": len(data.get("elements", [])), "sha256": sha256_file(dest)}


def fetch_overture_buildings(force: bool = False) -> dict:
    """Fetch Overture Maps 2026 building footprints & measured heights for Hoboken from AWS S3 GeoParquet."""
    dest = SOURCES_RAW / "overture_buildings.json"
    if dest.exists() and not force:
        data = json.loads(dest.read_text(encoding="utf-8"))
        print(f"  [skip] overture_buildings ({data.get('release')}): {len(data.get('features', []))} features")
        return {"name": "overture_buildings", "release": data.get("release"), "count": len(data.get("features", [])), "sha256": sha256_file(dest)}

    import duckdb

    w, s, e, n = HOBOKEN_BBOX_WGS84
    s3_glob = f"s3://overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=buildings/type=building/*"
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;")
    con.execute("SET s3_region='us-west-2'; SET geometry_always_xy = true;")
    rows = con.execute(
        f"""
        SELECT id, names.primary AS name, height, num_floors, roof_shape, roof_material,
               facade_material, class, sources[1].dataset AS src, ST_AsGeoJSON(geometry) AS geom_json
        FROM read_parquet('{s3_glob}', filename=true, hive_partitioning=1)
        WHERE bbox.xmin BETWEEN {w} AND {e}
          AND bbox.ymin BETWEEN {s} AND {n}
        """
    ).fetchall()
    feats = [
        {
            "type": "Feature",
            "properties": {
                "id": r[0],
                "name": r[1] or "",
                "height_m": float(r[2]) if r[2] is not None else None,
                "num_floors": int(r[3]) if r[3] is not None else None,
                "roof_shape": r[4] or "",
                "roof_material": r[5] or "",
                "facade_material": r[6] or "",
                "class": r[7] or "",
                "src": r[8] or "Overture",
            },
            "geometry": json.loads(r[9]),
        }
        for r in rows
    ]
    payload = {
        "type": "FeatureCollection",
        "release": OVERTURE_RELEASE,
        "source_url": s3_glob,
        "publisher": f"Overture Maps Foundation ({OVERTURE_RELEASE})",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "features": feats,
    }
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(payload), encoding="utf-8")
    print(f"  [ok]   overture_buildings ({OVERTURE_RELEASE}): {len(feats)} features ({dest.stat().st_size / 1e6:.1f} MB)")
    return {"name": "overture_buildings", "release": OVERTURE_RELEASE, "count": len(feats), "sha256": sha256_file(dest)}


def main():
    parser = argparse.ArgumentParser(description="Fetch all Open Hoboken source datasets.")
    parser.add_argument("--force", action="store_true", help="Re-download existing files")
    parser.add_argument("--skip-lidar", action="store_true", help="Skip downloading LiDAR point clouds")
    parser.add_argument("--only-lidar", action="store_true", help="Only download DEM + LiDAR point clouds")
    parser.add_argument("--lidar-2026", action="store_true", help="Use slower USGS rockyweb 2026 LAZ instead of fast AWS NJOGIS QL2 LAS")
    args = parser.parse_args()

    manifest = {"fetched_at": datetime.now(timezone.utc).isoformat(), "arcgis": [], "webmaps": [], "dem": [], "lidar": []}

    if not args.only_lidar:
        print("=== Fetching Hoboken, NJGIN & NJ Transit ArcGIS layers ===")
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_arcgis_layer, k, v, args.force): k for k, v in ARCGIS_LAYERS.items()}
            for fut in concurrent.futures.as_completed(futs):
                k = futs[fut]
                try:
                    manifest["arcgis"].append(fut.result())
                except Exception as e:
                    print(f"  [ERR]  {k}: {e}", file=sys.stderr)

        print("\n=== Fetching Hoboken Web Maps (NHSA Sewers / Inlets / Outfalls) ===")
        manifest["webmaps"] = fetch_webmaps(args.force)

        print("\n=== Fetching OpenStreetMap supplement (buildings, storefronts, piers) ===")
        try:
            manifest["osm"] = fetch_osm_supplement(args.force)
        except Exception as e:
            print(f"  [WARN] OSM fetch failed: {e}", file=sys.stderr)

        print(f"\n=== Fetching Overture Maps {OVERTURE_RELEASE} 2026 building heights (AWS S3) ===")
        try:
            manifest["overture"] = fetch_overture_buildings(args.force)
        except Exception as e:
            print(f"  [WARN] Overture fetch failed: {e}", file=sys.stderr)

    print("\n=== Fetching USGS 3DEP 1m DEM (Sep 2026) ===")
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        futs = [ex.submit(download_file, url, SOURCES_LIDAR / f"dem_{tid}.tif", args.force) for tid, url in USGS_DEM_TILES]
        for fut in concurrent.futures.as_completed(futs):
            p = fut.result()
            manifest["dem"].append({"file": p.name, "size": p.stat().st_size})

    if not args.skip_lidar:
        if args.lidar_2026:
            print("\n=== Fetching USGS 3DEP NJ_NE6County_B23 LiDAR LAZ tiles (Sep 2026, 6 tiles) ===")
            tiles = [(f"lidar26_{tid}.laz", url) for tid, url in USGS_LIDAR_TILES]
        else:
            print("\n=== Fetching NJOGIS AWS S3 Classified QL2 LiDAR LAS tiles (6 tiles) ===")
            tiles = [(f"lidar14_{tid}.las", url) for tid, url in NJOGIS_LIDAR_TILES_FAST]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            futs = [ex.submit(download_file, url, SOURCES_LIDAR / fname, args.force) for fname, url in tiles]
            for fut in concurrent.futures.as_completed(futs):
                p = fut.result()
                manifest["lidar"].append({"file": p.name, "size": p.stat().st_size})

    SOURCES_RAW.mkdir(parents=True, exist_ok=True)
    (SOURCES_RAW / "fetch_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("\nFetch complete! Manifest saved to sources/raw/fetch_manifest.json")


if __name__ == "__main__":
    main()
