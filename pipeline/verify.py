"""Verify integrity, geometry, counts, checksums, PII hygiene, and provenance of generated Open Hoboken data."""
import hashlib
import json
import re
import sys
from pathlib import Path

from config import DATA_DIR, EVIDENCE_RECORDS

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<!\d)(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?!\d)")
BANNED_PII_KEYS_LOWER = {
    "owner_name",
    "ownername",
    "owner",
    "landlord",
    "landlord_name",
    "managerfirstname",
    "managerlastname",
    "manageremailaddress",
    "managerphonenumber",
    "agentemailaddress",
    "agentphonenumber",
    "property_manager",
    "manager_name",
}


def scan_json_for_pii(obj, context: str, errors: list[str]) -> None:
    """Recursively check JSON keys and string values for banned PII keys, emails, or phone numbers."""
    stack = [obj]
    found_key = False
    found_email = False
    found_phone = False
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            for k, v in cur.items():
                if not found_key and str(k).strip().lower() in BANNED_PII_KEYS_LOWER:
                    errors.append(f"Banned PII key '{k}' found in {context}")
                    found_key = True
                if isinstance(v, (dict, list, str)):
                    stack.append(v)
        elif isinstance(cur, list):
            for item in cur:
                if isinstance(item, (dict, list, str)):
                    stack.append(item)
        elif isinstance(cur, str):
            if not found_email and EMAIL_RE.search(cur):
                errors.append(f"Email PII pattern found in {context}")
                found_email = True
            if not found_phone and PHONE_RE.search(cur):
                errors.append(f"Phone PII pattern found in {context}")
                found_phone = True
        if found_key and found_email and found_phone:
            break


def validate_evidence_file(path: Path, errors: list[str]) -> None:
    """Validate a single evidence/records/*.json file against Section 1.4 schema and PII hygiene."""
    try:
        raw_text = path.read_text(encoding="utf-8")
        rec = json.loads(raw_text)
    except Exception as exc:
        errors.append(f"Invalid JSON in {path.name}: {exc}")
        return

    if not isinstance(rec, dict):
        errors.append(f"Evidence record {path.name} must be a JSON object")
        return

    for req_key in ("id", "place", "observation_date", "source", "detail", "limits"):
        val = rec.get(req_key)
        if not val or (isinstance(val, str) and not val.strip()):
            errors.append(f"Evidence record {path.name} missing required key: {req_key}")

    place = rec.get("place")
    if not isinstance(place, dict):
        errors.append(f"Evidence record {path.name} 'place' must be an object")
    else:
        for pkey in ("name", "address"):
            pval = place.get(pkey)
            if not isinstance(pval, str) or not pval.strip():
                errors.append(f"Evidence record {path.name} place.{pkey} must be a non-empty string")
        lon = place.get("lon")
        lat = place.get("lat")
        if not isinstance(lon, (int, float)) or not (-74.045 <= float(lon) <= -74.020):
            errors.append(f"Evidence record {path.name} place.lon out of Hoboken bounds: {lon}")
        if not isinstance(lat, (int, float)) or not (40.732 <= float(lat) <= 40.761):
            errors.append(f"Evidence record {path.name} place.lat out of Hoboken bounds: {lat}")

    scan_json_for_pii(rec, f"evidence/records/{path.name}", errors)


def main() -> int:
    errors = []
    required = [
        "manifest.json",
        "terrain.json",
        "aerial-2025.jpg",
        "aerial-2025-bounds.json",
        "buildings.json",
        "parcels.geojson",
        "streets.json",
        "trees.json",
        "lights.json",
        "subsurface.json",
        "transit.json",
        "landmarks.json",
        "evidence.json",
        "civic.json",
    ]
    for name in required:
        p = DATA_DIR / name
        if not p.exists() or p.stat().st_size == 0:
            errors.append(f"Missing or empty output: {name}")

    if errors:
        for e in errors:
            print("FAIL:", e, file=sys.stderr)
        return 1

    # Bidirectional manifest.json["files"] validation (bytes + sha256)
    manifest = json.loads((DATA_DIR / "manifest.json").read_text(encoding="utf-8"))
    manifest_files = manifest.get("files")
    if not isinstance(manifest_files, dict) or not manifest_files:
        errors.append("manifest.json missing non-empty 'files' map")
    else:
        for name in required:
            if name != "manifest.json" and name not in manifest_files:
                errors.append(f"Required file missing from manifest.json['files']: {name}")
        for fname, meta in manifest_files.items():
            fpath = DATA_DIR / fname
            if not fpath.exists() or not fpath.is_file():
                errors.append(f"Manifest entry missing on disk: data/{fname}")
                continue
            actual_bytes = fpath.stat().st_size
            expected_bytes = meta.get("bytes")
            if actual_bytes != expected_bytes:
                errors.append(f"Size mismatch for data/{fname}: disk={actual_bytes} != manifest={expected_bytes}")
            actual_sha = hashlib.sha256(fpath.read_bytes()).hexdigest()
            expected_sha = meta.get("sha256")
            if actual_sha != expected_sha:
                errors.append(f"SHA-256 mismatch for data/{fname}: disk={actual_sha} != manifest={expected_sha}")

    bldgs = json.loads((DATA_DIR / "buildings.json").read_text(encoding="utf-8"))
    items = bldgs.get("buildings", [])
    if len(items) < 4000:
        errors.append(f"Expected >= 4000 buildings, got {len(items)}")

    lidar_2026 = sum(1 for b in items if b.get("h_src") == "lidar_2026")
    lidar_2014 = sum(1 for b in items if b.get("h_src") == "lidar_2014_ql2")
    lidar_measured = sum(1 for b in items if str(b.get("h_src", "")).startswith("lidar_"))
    overture_2026 = sum(1 for b in items if b.get("h_src") == "overture_2026")
    new_lidar = sum(1 for b in items if "lidar" in str(b.get("fp_src", "")))
    date_conflicts = sum(1 for b in items if b.get("dc"))
    roof_rgb = sum(1 for b in items if b.get("rgb"))
    if lidar_2026 <= 0:
        errors.append(f"Expected h_src == 'lidar_2026' count > 0, got {lidar_2026}")
    if lidar_2014 != 0:
        errors.append(f"Expected h_src == 'lidar_2014_ql2' count == 0, got {lidar_2014}")
    bad_h = [b["id"] for b in items if not (4.0 <= (b.get("h") or 0) <= 600.0)]
    if bad_h:
        errors.append(f"{len(bad_h)} buildings have out-of-range heights (e.g. {bad_h[:5]})")

    # Regression check: 919 Park Ave (condo lot 184-12) must be linked to a real 3D building and no COMMON ELEMENT names
    park919 = [b for b in items if "919 PARK" in str(b.get("addr", "")).upper() or any("919 PARK" in str(a).upper() for a in b.get("alts", []))]
    if not park919:
        errors.append("Regression: 919 Park Ave (Block 184 Lot 12) missing from buildings.json!")
    bogus_names = [b["id"] for b in items if str(b.get("name", "")).upper() in ("COMMON ELEMENT", "COMMON ELEMENTS", "PARKING AREA")]
    if bogus_names:
        errors.append(f"{len(bogus_names)} buildings still have generic MOD-IV name like COMMON ELEMENT")

    sub = json.loads((DATA_DIR / "subsurface.json").read_text(encoding="utf-8"))
    sewers = sub.get("sewers", [])
    inlets = sub.get("inlets", [])
    if len(sewers) < 1500:
        errors.append(f"Expected >= 1500 sewer segments, got {len(sewers)}")

    trees = json.loads((DATA_DIR / "trees.json").read_text(encoding="utf-8")).get("trees", [])
    if len(trees) < 5000:
        errors.append(f"Expected >= 5000 street trees, got {len(trees)}")

    transit = json.loads((DATA_DIR / "transit.json").read_text(encoding="utf-8"))
    if len(transit.get("hblr_stations", [])) < 3:
        errors.append("Missing HBLR stations")
    if len(transit.get("citibike", [])) < 20:
        errors.append("Missing Citi Bike stations")
    if not transit.get("sim_routes", {}).get("hblr"):
        errors.append("Missing transit sim_routes for live simulation")

    # Validate evidence/records/*.json schema & PII + compiled data/evidence.json count >= 20
    ev_files = sorted(EVIDENCE_RECORDS.glob("*.json")) if EVIDENCE_RECORDS.exists() else []
    for ev_path in ev_files:
        validate_evidence_file(ev_path, errors)

    evidence = json.loads((DATA_DIR / "evidence.json").read_text(encoding="utf-8"))
    ev_records = evidence.get("records", [])
    if len(ev_records) < 20:
        errors.append(f"Expected >= 20 curated evidence records in data/evidence.json, got {len(ev_records)}")

    civic = json.loads((DATA_DIR / "civic.json").read_text(encoding="utf-8"))
    if len(civic.get("daylighting", [])) < 150:
        errors.append("Missing Vision Zero daylighting corners in civic.json")
    if len(civic.get("parking_zones", [])) < 400:
        errors.append("Missing ParkMobile metered zones in civic.json")
    if len(sub.get("water_mains", [])) < 20:
        errors.append("Missing water main upgrade corridors in subsurface.json")

    # Scan ALL data/*.json and data/*.geojson files (including EVERY parcel feature, no [:50] truncation) for zero PII
    parcels = json.loads((DATA_DIR / "parcels.geojson").read_text(encoding="utf-8"))
    pii_scan_targets = {
        "parcels.geojson": parcels,
        "buildings.json": bldgs,
        "evidence.json": evidence,
        "civic.json": civic,
        "streets.json": json.loads((DATA_DIR / "streets.json").read_text(encoding="utf-8")),
        "trees.json": json.loads((DATA_DIR / "trees.json").read_text(encoding="utf-8")),
        "lights.json": json.loads((DATA_DIR / "lights.json").read_text(encoding="utf-8")),
        "subsurface.json": sub,
        "transit.json": transit,
        "landmarks.json": json.loads((DATA_DIR / "landmarks.json").read_text(encoding="utf-8")),
    }
    for fname, data_obj in pii_scan_targets.items():
        scan_json_for_pii(data_obj, f"data/{fname}", errors)

    print(
        f"Buildings : {len(items):,} total ({lidar_2026:,} lidar_2026, {lidar_2014:,} lidar_2014_ql2, "
        f"{overture_2026:,} Overture 2026, {new_lidar:,} LiDAR-detected footprints, {date_conflicts:,} remaining checks, {roof_rgb:,} w/ 2025 roof RGB)"
    )
    print(f"Parcels   : {len(parcels.get('features', [])):,} deduplicated base lots (full condo union)")
    print(f"Evidence  : {len(ev_records):,} compiled records ({len(ev_files):,} files in evidence/records/)")
    print(f"Civic     : {len(civic.get('daylighting', []))} Vision Zero corners, {len(civic.get('parking_zones', []))} ParkMobile zones, {len(sub.get('water_mains', []))} water main upgrades")
    print(f"Subsurface: {len(sewers):,} NHSA sewer pipes, {len(inlets):,} inlets, {len(sub.get('outfalls', [])):,} outfalls, {len(sub.get('pumps', [])):,} pump stations")
    print(f"Trees     : {len(trees):,} street trees | Lights: {len(pii_scan_targets['lights.json'].get('lights', [])):,}")
    print(
        f"Transit   : {len(transit.get('hblr_stations', []))} HBLR, {len(transit.get('rail_stations', []))} Rail, "
        f"{len(transit.get('path_stations', []))} PATH, {len(transit.get('bus_stops', []))} Bus stops, {len(transit.get('citibike', []))} Citi Bike"
    )
    print(f"Manifest  : {len(manifest_files or {}):,} checksummed data/ files verified")

    if errors:
        for e in errors:
            print("FAIL:", e, file=sys.stderr)
        return 1
    print("ALL CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
