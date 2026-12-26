# Open Hoboken

An open-source, reproducible **3D & 2D civic digital twin of Hoboken, New Jersey** — built from the ground up around public municipal GIS, USGS 3DEP terrain, NJOGIS LiDAR & 1930–2025 aerial orthoimagery, multi-modal transit, and subterranean NHSA sewer & flood infrastructure.

## Highlights

- **True 3D Terrain & Buildings (`EPSG:3424`, `NAVD88 ft`):** 4,348 building footprints grounded on USGS 3DEP 1-meter DEM terrain (capturing the dramatic ~100 ft drop from Stevens/Castle Point down into Hoboken's western flood bowl) with LiDAR-derived roof heights & roof forms, **Overture Maps `2026-12-16.0` measured height upgrades** (312 post-2014 towers & overbuilds), full condo parcel lot union (`4,553` base lots), and **2025 6-inch NJOGIS aerial rooftop RGB & NIR NDVI sampling**.
- **Living Transit & Waterfront Simulation:** Animated multi-modal vehicles gliding across Hoboken's real GIS alignments in BOTH 3D City and Street Walk — articulated HBLR light-rail trains, underground glowing PATH consists (`-26 ft NAVD88` beneath Observer Hwy & Hudson River), NJT commuter rail, NJT Bus 126 along Washington St & Clinton/Willow, Green/Red/Blue Hoboken Hop shuttles, and NY Waterway ferries with wakes crossing the Hudson (with pause/play, speed control, and clickable vehicle telemetry).
- **Subterranean Sewer & Flood X-Ray:** Toggle X-Ray mode to ghost the city and reveal **1,671 NHSA sewer segments** at real invert depths (color-coded by trunk diameter and `Pre-1916` brick masonry era), **742 catch basins**, **55 outfalls**, **pump stations**, **64 ROW stormwater tanks**, and **deep underground PATH tubes (`-26 ft NAVD88`)**.
- **Interactive Storm-Surge Simulator:** Slide water level from `0 ft` → `King Tide (+4 ft)` → `Superstorm Sandy (+9.5 ft)` → `100-Yr ABFE (+12 ft)` with live building and housing-unit impact counts.
- **Walkable Street-Level 3D Mode (`Street Walk`):** Drop to human eye level (`5.8 ft`) or elevated balcony view (`28 ft`) on any block in Hoboken with procedural Hoboken brick/brownstone/glass facades, stoops, cornices, storefronts & OpenStreetMap shop signs, true curb-to-curb asphalt roadways & sidewalks, street trees, streetlights, live street-scale transit, **Street-Level Sewer Cutaway** (glass pavement revealing 3D NHSA pipes + catch-basin shafts + glowing PATH trains + animated flow), **Dusk Glow**, and a mobile virtual thumbstick.
- **1930–2025 Aerial Time Machine Swipe (2D MapLibre):** Compare 9 public-domain NJOGIS aerial epochs (`1930`, `1977`, `1995`, `2002`, `2007`, `2012`, `2015`, `2020`, `2025`) side-by-side with clickable deduplicated tax parcels (PII stripped), zoning, historic district, rent control, FEMA flood zones, sewers, and transit.
- **Astronomical Sky Clock, Real Shadows & Shadow Study:** Simulate true Hoboken solar altitude/azimuth (`40.7448° N, 74.0324° W`), lunar phase, and night stars across any date and time in both 3D City and Street Walk — plus click any building to test a **Hypothetical Height Shadow Study** across June 21 vs. December 21 solstices.
- **3D Ride-Along Transit & Live Citi Bike GBFS:** Click any animated HBLR train, underground PATH consist, NJT Bus 126, Hoboken Hop, or NY Waterway Ferry to ride along in 3D chase perspective; Citi Bike dock markers hydrate live via Citi Bike's public CORS-enabled GBFS feed (real-time classic bikes, e-bikes & open docks).
- **Guided 14-Stop Mile Square Tour:** Curated interactive tour bridging 3D City, Street Walk, X-Ray, and 1930–2025 Time Machine across Hoboken's architecture, waterfront, parks, and flood resiliency infrastructure.
- **Four Hoboken Civic Studios (`✦ Studios`):**
  - **Find a Tree:** Search & filter all **5,219** live Hoboken street & park trees by species, street, park, trunk DBH & health, and fly/walk straight to any tree.
  - **Curb Parking & Vision Zero Daylighting:** 3-scenario curb parking estimator across 525 blocks, **176 Vision Zero daylighted corners**, **468 ParkMobile metered curb segments** (real rates/hours), municipal garages, and city EV chargers (with 3D overlay).
  - **Every Lot, Zoning & Lead Service Lines:** Hoboken Ch. 196 zoning envelope summary, housing-era construction chart (`Pre-1890`–`2025`), and **5,244** 2023 Lead Water Service Line inspections + 24 water-main renewal corridors in X-Ray.
  - **Printable Hoboken Postcard Studio & Ambient Soundscape:** Render 6×4" vintage/blueprint/sunset postcards straight from your live 3D or Street Walk view with linked site history, plus an optional 4-mood Web Audio ambient soundscape.
- **Community Evidence & Verification Studio:** Browse curated, publicly cited Hoboken observations (`evidence/records/` → `data/evidence.json`), work through the live Audit Queue of remaining unverified structures, and submit PII-guarded field verifications with instant local preview, downloadable JSON, and pre-filled GitHub submission links.
- **Explicit Provenance & Privacy Hygiene:** Every building carries separate provenance badges (`Municipal Footprint`, `LiDAR Measured`, `Overture 2026`, `OSM Supplement`, `2025 Aerial RGB/NDVI`, and `Post-2014 Build · Needs Review` flags). Personal owner, landlord, and manager fields from NJ MOD-IV and City tables are strictly omitted from generated public files.

## Run Locally

The web frontend is **zero-build vanilla ES modules** (with Three.js and MapLibre GL JS vendored locally in `web/vendor/`).

```sh
python3 -m http.server 8080 --bind 127.0.0.1
# Open http://127.0.0.1:8080/web/
```

## Rebuild Data from Upstream Public Sources

Requires Python 3.12+ and [`uv`](https://docs.astral.sh/uv/):

```sh
uv sync
uv run python pipeline/fetch.py          # Pull ArcGIS, NJGIN, NJT, OSM, USGS 1m DEM & AWS LiDAR
uv run python pipeline/process_aerial.py # Mosaic NJOGIS 2025 6-in 4-band COGs + NDVI
uv run python pipeline/process_lidar.py  # Build 3ft DEM/DSM, terrain mesh & new-building detection
uv run python pipeline/build_city.py     # Reconcile all layers into compact static data/ + SHA-256 manifest
uv run python pipeline/verify.py         # Assert counts, height ranges, and zero PII leakage
```

*(Pass `--lidar-2026` to `pipeline/fetch.py` to pull the newly published Sep 2026 USGS `NJ_NE6County_B23` LAZ point clouds from USGS Rockyweb instead of the fast AWS S3 NJOGIS QL2 tiles.)*

## Sources & Credits

- **City of Hoboken GIS (ArcGIS Hub):** Building footprints, zoning, redevelopment plans, historic district, 2023 street tree inventory, streetlight poles, street widths, parks, unit counts, rent control, stormwater tanks, and public NHSA sewer/inlet/pump web maps.
- **NJOGIS / NJGIN:** Statewide Parcels & MOD-IV Composite, Road Centerlines, 1930–2020 Historical Aerial WMS/WMTS, 2025 6-inch 4-band COG Orthoimagery (`s3://njogis-imagery`), and Northeast NJ QL2 LiDAR (`s3://njogis-elevation`).
- **USGS 3DEP:** `NJ_NE6County_B23` 1-meter bare-earth DEM (published Sep 2026) and optional `--lidar-2026` LAZ support.
- **Overture Maps Foundation (`2026-12-16.0`):** Open GeoParquet building heights, floor counts, and footprints upgrading post-2014 developments.
- **NJ Transit GIS & Hudson County:** HBLR, NJT Rail, PATH, NJT Bus, and Hoboken Hop layers.
- **OpenStreetMap Contributors (ODbL):** Supplemental storefront/amenity POIs and building height/name attributes.

Project code is MIT-licensed. Upstream public datasets retain their respective terms and attributions.
