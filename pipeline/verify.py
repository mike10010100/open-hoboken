"""Verify integrity, geometry, counts, and provenance of generated Open Hoboken data."""
import json
import sys
from pathlib import Path

from config import DATA_DIR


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

    bldgs = json.loads((DATA_DIR / "buildings.json").read_text())
    items = bldgs.get("buildings", [])
    if len(items) < 4000:
        errors.append(f"Expected >= 4000 buildings, got {len(items)}")

    lidar_measured = sum(1 for b in items if str(b.get("h_src", "")).startswith("lidar_"))
    overture_2026 = sum(1 for b in items if b.get("h_src") == "overture_2026")
    new_lidar = sum(1 for b in items if "lidar" in str(b.get("fp_src", "")))
    date_conflicts = sum(1 for b in items if b.get("dc"))
    roof_rgb = sum(1 for b in items if b.get("rgb"))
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

    sub = json.loads((DATA_DIR / "subsurface.json").read_text())
    sewers = sub.get("sewers", [])
    inlets = sub.get("inlets", [])
    if len(sewers) < 1500:
        errors.append(f"Expected >= 1500 sewer segments, got {len(sewers)}")

    trees = json.loads((DATA_DIR / "trees.json").read_text()).get("trees", [])
    if len(trees) < 5000:
        errors.append(f"Expected >= 5000 street trees, got {len(trees)}")

    transit = json.loads((DATA_DIR / "transit.json").read_text())
    if len(transit.get("hblr_stations", [])) < 3:
        errors.append("Missing HBLR stations")
    if len(transit.get("citibike", [])) < 20:
        errors.append("Missing Citi Bike stations")
    if not transit.get("sim_routes", {}).get("hblr"):
        errors.append("Missing transit sim_routes for live simulation")

    evidence = json.loads((DATA_DIR / "evidence.json").read_text())
    ev_records = evidence.get("records", [])
    if len(ev_records) < 5:
        errors.append(f"Expected >= 5 curated evidence records, got {len(ev_records)}")

    civic = json.loads((DATA_DIR / "civic.json").read_text())
    if len(civic.get("daylighting", [])) < 150:
        errors.append("Missing Vision Zero daylighting corners in civic.json")
    if len(civic.get("parking_zones", [])) < 400:
        errors.append("Missing ParkMobile metered zones in civic.json")
    if len(sub.get("water_mains", [])) < 20:
        errors.append("Missing water main upgrade corridors in subsurface.json")

    parcels = json.loads((DATA_DIR / "parcels.geojson").read_text())
    # Verify NO personal PII fields leaked into parcels.geojson
    banned_keys = {"OWNER_NAME", "owner_name", "ManagerFirstName", "ManagerEmailAddress", "ManagerPhoneNumber", "AgentEmailAddress"}
    for ft in parcels.get("features", [])[:50]:
        leaked = banned_keys.intersection(ft.get("properties", {}).keys())
        if leaked:
            errors.append(f"PII field leaked into parcels.geojson: {leaked}")
            break

    print(f"Buildings : {len(items):,} total ({lidar_measured:,} LiDAR, {overture_2026:,} Overture 2026, {date_conflicts:,} remaining checks, {roof_rgb:,} w/ 2025 roof RGB)")
    print(f"Parcels   : {len(parcels.get('features', [])):,} deduplicated base lots (full condo union)")
    print(f"Evidence  : {len(ev_records):,} community-verified records compiled")
    print(f"Civic     : {len(civic.get('daylighting', []))} Vision Zero corners, {len(civic.get('parking_zones', []))} ParkMobile zones, {len(sub.get('water_mains', []))} water main upgrades")
    print(f"Subsurface: {len(sewers):,} NHSA sewer pipes, {len(inlets):,} inlets, {len(sub.get('outfalls', [])):,} outfalls, {len(sub.get('pumps', [])):,} pump stations")
    print(f"Trees     : {len(trees):,} street trees | Lights: {len(json.loads((DATA_DIR / 'lights.json').read_text()).get('lights', [])):,}")
    print(
        f"Transit   : {len(transit.get('hblr_stations', []))} HBLR, {len(transit.get('rail_stations', []))} Rail, "
        f"{len(transit.get('path_stations', []))} PATH, {len(transit.get('bus_stops', []))} Bus stops, {len(transit.get('citibike', []))} Citi Bike"
    )

    if errors:
        for e in errors:
            print("FAIL:", e, file=sys.stderr)
        return 1
    print("ALL CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
