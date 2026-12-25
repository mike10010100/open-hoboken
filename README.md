# Open Hoboken

An open-source, reproducible **3D & 2D civic digital twin of Hoboken, New Jersey** — built from the ground up around public municipal GIS, USGS 3DEP terrain, NJOGIS LiDAR & 1930–2025 aerial orthoimagery, multi-modal transit, and subterranean NHSA sewer & flood infrastructure.

## Highlights

- **True 3D Terrain & Buildings (`EPSG:3424`, `NAVD88 ft`):** 4,193+ building footprints grounded on USGS 3DEP 1-meter DEM terrain (capturing the dramatic ~100 ft drop from Stevens/Castle Point down into Hoboken's western flood bowl) with LiDAR-derived roof heights, roof forms (flat / stepped penthouse / pitched), and **2025 6-inch NJOGIS aerial rooftop RGB & NIR NDVI sampling**.
- **Subterranean Sewer & Flood X-Ray:** Toggle X-Ray mode to ghost the city and reveal **2,075+ NHSA sewer segments** at real invert depths (color-coded by trunk diameter and `Pre-1916` brick masonry era), **742 catch basins**, **87 outfalls**, **pump stations**, **64 ROW stormwater tanks**, and **deep underground PATH tubes (`-26 ft NAVD88`)**.
- **Interactive Storm-Surge Simulator:** Slide water level from `0 ft` → `King Tide (+4 ft)` → `Superstorm Sandy (+9.5 ft)` → `100-Yr ABFE (+12 ft)` with live building and housing-unit impact counts.
- **Walkable Street-Level 3D Mode (`Street Walk`):** Drop to human eye level (`5.8 ft`) or elevated balcony view (`28 ft`) on any block in Hoboken with procedural Hoboken brick/brownstone/glass facades, stoops, cornices, storefronts & OpenStreetMap shop signs, true curb-to-curb asphalt roadways & sidewalks, street trees, streetlights, **Street-Level Sewer Cutaway** (glass pavement revealing 3D NHSA pipes + catch-basin shafts + animated flow), **Dusk Glow**, and a mobile virtual thumbstick.
- **1930–2025 Aerial Time Machine Swipe (2D MapLibre):** Compare 9 public-domain NJOGIS aerial epochs (`1930`, `1977`, `1995`, `2002`, `2007`, `2012`, `2015`, `2020`, `2025`) side-by-side with clickable deduplicated tax parcels (PII stripped), zoning, historic district, rent control, FEMA flood zones, sewers, and transit.
- **Multi-Modal Transit Overlay:** Hudson-Bergen Light Rail (HBLR), NJ Transit Commuter Rail & Hoboken Terminal, PATH, NJT Bus Lines & Stops, Hoboken Hop, NY Waterway Ferries, Citi Bike docks, and protected bike lanes.
- **Explicit Provenance & Privacy Hygiene:** Every building carries separate provenance badges (`Municipal Footprint`, `LiDAR Measured`, `OSM Supplement`, `2025 Aerial RGB/NDVI`, and `Post-2014 Date Conflict` flags). Personal owner, landlord, and manager fields from NJ MOD-IV and City tables are strictly omitted from generated public files.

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
- **USGS 3DEP:** `NJ_NE6County_B23` 1-meter bare-earth DEM (published Sep 2026).
- **NJ Transit GIS & Hudson County:** HBLR, NJT Rail, PATH, NJT Bus, and Hoboken Hop layers.
- **OpenStreetMap Contributors (ODbL):** Supplemental storefront/amenity POIs and building height/name attributes.

Project code is MIT-licensed. Upstream public datasets retain their respective terms and attributions.
