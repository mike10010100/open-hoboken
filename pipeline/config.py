"""Central spatial reference, bounding box, and open-data source catalog for Open Hoboken."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES_RAW = ROOT / "sources" / "raw"
SOURCES_LIDAR = ROOT / "sources" / "lidar"
SOURCES_AERIAL = ROOT / "sources" / "aerial"
EVIDENCE_RECORDS = ROOT / "evidence" / "records"
DATA_DIR = ROOT / "data"

# Overture Maps global buildings release on AWS S3 (open public GeoParquet)
OVERTURE_RELEASE = "2026-12-16.0"

# Coordinate Reference System:
# EPSG:3424 = NAD83 / New Jersey (ftUS) — standard NJOGIS / NJGIN State Plane feet
CRS_LOCAL = "EPSG:3424"
CRS_WGS84 = "EPSG:4326"
CRS_WEBMERC = "EPSG:3857"

# Local scene origin in EPSG:3424 (US survey feet) — centered at ~7th & Washington St
# Hoboken bounds in EPSG:3424: E=[618352, 624672], N=[692255, 702125]
ORIGIN_E = 621500.0
ORIGIN_N = 697200.0

# Scene bounding box in EPSG:3424 feet (covers all of Hoboken + piers + Weehawken Cove + Hoboken Terminal)
SCENE_MIN_E = 618000.0
SCENE_MAX_E = 625000.0
SCENE_MIN_N = 692500.0
SCENE_MAX_N = 702500.0

# Tight WGS84 bounding box covering all of Hoboken + piers + Weehawken Cove / Hudson shoreline
HOBOKEN_BBOX_WGS84 = (-74.0445, 40.7330, -74.0215, 40.7600)
# Slightly wider bbox for transit & river context
TRANSIT_BBOX_WGS84 = (-74.0550, 40.7250, -74.0150, 40.7660)

# Municipal & State ArcGIS FeatureServer / MapServer layers
ARCGIS_LAYERS = {
    "building_footprints": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Building_Footprints/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "building_units": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Building_Units/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "parcels_units_2025": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/_to_Hoboken_unit_count_July2025/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken GIS (July 2025)",
        "license": "Public municipal GIS service",
    },
    "parcels_modiv": {
        "url": "https://maps.nj.gov/arcgis/rest/services/Framework/Cadastral/MapServer/0",
        "where": "PCL_MUN='0905'",
        "out_fields": "OBJECTID,PAMS_PIN,PCL_MUN,PCLBLOCK,PCLLOT,PCLQCODE,PROP_CLASS,PROP_LOC,BLDG_DESC,LAND_DESC,CALC_ACRE,FAC_NAME,PROP_USE,BLDG_CLASS,YR_CONSTR,DWELL,COMM_DWELL,LAND_VAL,IMPRVT_VAL,NET_VALUE,DEED_BOOK,DEED_PAGE,DEED_DATE,PCL_GUID",
        "publisher": "NJOGIS / NJGIN Statewide Parcels + MOD-IV",
        "license": "Public domain (State of New Jersey)",
    },
    "rent_control_2022": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/20220725_Hoboken_Parcel_T_RC_Project/FeatureServer/0",
        "where": "1=1",
        "out_fields": "Parcel_BLO,Parcel_LOT,Parcel_QUA,M4_Zone,M4_Style,M4_Year_Bu,M4_Sf_Area,M4_Lot_Siz,M4_Bldg_De,RentContro,EXEMPT",
        "return_geometry": False,
        "publisher": "City of Hoboken GIS (2022)",
        "license": "Public municipal GIS service",
    },
    "zoning": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/20200817_Hoboken_Zoning_Project/FeatureServer/6",
        "where": "1=1",
        "publisher": "City of Hoboken Community Development",
        "license": "Public municipal GIS service",
    },
    "redev_plans": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/20200824_Hoboken_Zoning_RehabRedev_Project/FeatureServer/10",
        "where": "1=1",
        "publisher": "City of Hoboken Community Development",
        "license": "Public municipal GIS service",
    },
    "historic_district": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/20200817_HD_Merge_Project/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Historic Preservation",
        "license": "Public municipal GIS service",
    },
    "flood_zones": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/20200904_Adv_Hu_FloodZones_Boundary_Intersect/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken / FEMA Advisory Flood Zones",
        "license": "Public municipal GIS service",
    },
    "city_limits": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/ADA_Survey_Layers/FeatureServer/1",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "parks": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/ADA_Survey_Layers/FeatureServer/2",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "parking_garages": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/ADA_Survey_Layers/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "streets": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Hoboken_Streets/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken GIS",
        "license": "Public municipal GIS service",
    },
    "njgin_roads": {
        "url": "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Tran_road/FeatureServer/0",
        "bbox": HOBOKEN_BBOX_WGS84,
        "out_fields": "OBJECTID,PRIMENAME,ST_NAME,ST_POSTYP,FROMADDR_L,TOADDR_L,FROMADDR_R,TOADDR_R,ONEWAY,SPEEDLIMIT,ROADCLASS,JURISDICTN",
        "publisher": "NJOGIS Road Centerlines",
        "license": "Public domain (State of New Jersey)",
    },
    "trees_2023": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/2023_Tree_Inventory_/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken 2023 Street Tree Inventory",
        "license": "Public municipal GIS service",
    },
    "streetlights": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/survey123_70b0a29993574f79beaf5b49ee750e22/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Streetlight Pole Inventory",
        "license": "Public municipal GIS service",
    },
    "stormwater_row": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Right_of_Way_Green_Gray_Infrastructure/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Climate Action & Innovation",
        "license": "Public municipal GIS service",
    },
    "ms4_inlets": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/MS4_Inlet_Inventory/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken MS4 Inventory",
        "license": "Public municipal GIS service",
    },
    "ms4_outfalls": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/MS4_Outfall_Locations/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken MS4 Inventory",
        "license": "Public municipal GIS service",
    },
    "wet_weather_pumps": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Wet_Weather_Pumping_Stations/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken / NHSA",
        "license": "Public municipal GIS service",
    },
    "lead_service_lines": {
        "url": "https://services1.arcgis.com/VVapzOPgBae5joyC/arcgis/rest/services/UPDATED_Hoboken_ServiceLinePoints08182023/FeatureServer/0",
        "where": "1=1",
        "out_fields": "OBJECTID_12,ADDRESS,PAMS_PIN,MainSideMaterial,PropertySideMaterial,MainSideCategory,PropertySideCategory,PCWS_Service_Line_Diameter,Customer_Service_Line_Diamete,Replacement_Status,YR_CONSTR",
        "publisher": "City of Hoboken Lead Service Line Inventory (2023)",
        "license": "Public municipal GIS service",
    },
    "bike_lanes": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Bike_Lanes_2020/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Transportation",
        "license": "Public municipal GIS service",
    },
    "pbl_offstreet": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/PBL_and_Off_Street_2020/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Transportation",
        "license": "Public municipal GIS service",
    },
    "citibike": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Hoboken_Citi_Bike_Docks/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Transportation",
        "license": "Public municipal GIS service",
    },
    "hoboken_hop": {
        "url": "https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Hoboken_Hop_Routes/FeatureServer/0",
        "where": "1=1",
        "publisher": "Hudson County / City of Hoboken",
        "license": "Public municipal GIS service",
    },
    "hblr_lines": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/NJTransit_Light_Rail/FeatureServer/0",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "hblr_stations": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/NJTransit_Light_Rail_Stations/FeatureServer/0",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "njt_rail_lines": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/NJTRANSIT_RAIL_LINES_1/FeatureServer/0",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "njt_rail_stations": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/NJTransit_Rail_Stations/FeatureServer/0",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "path_stations": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/PATH/FeatureServer/0",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit / PANYNJ GIS",
        "license": "Public transit agency GIS",
    },
    "path_lines": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/PATH/FeatureServer/1",
        "bbox": TRANSIT_BBOX_WGS84,
        "publisher": "NJ Transit / PANYNJ GIS",
        "license": "Public transit agency GIS",
    },
    "njt_bus_lines": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/Bus_Lines_of_NJ_Transit/FeatureServer/1",
        "bbox": HOBOKEN_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "njt_bus_stops": {
        "url": "https://services6.arcgis.com/M0t0HPE53pFK525U/arcgis/rest/services/Single_Point_Bus_Stops_of_NJ_Transit/FeatureServer/0",
        "bbox": HOBOKEN_BBOX_WGS84,
        "publisher": "NJ Transit GIS",
        "license": "Public transit agency GIS",
    },
    "daylighting_2023": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Daylighting_Plan_2023_Map_Data/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Vision Zero / Transportation",
        "license": "Public municipal GIS service",
    },
    "parking_zones_2023": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Activated_Mobile_Payment_Zones_2023/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Parking Utility (ParkMobile)",
        "license": "Public municipal GIS service",
    },
    "parking_facilities": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Hoboken_Municipal_Parking_Facilities/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Parking Utility",
        "license": "Public municipal GIS service",
    },
    "ev_chargers": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/City_owned_EV_Charging_Stations/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Climate Action",
        "license": "Public municipal GIS service",
    },
    "water_upgrades_ph1": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Water_Infrastructure_Upgrades_Ph_1/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Water Infrastructure",
        "license": "Public municipal GIS service",
    },
    "water_upgrades_ph2": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Water_Infrastructure_Upgrades_Ph_2/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Water Infrastructure",
        "license": "Public municipal GIS service",
    },
    "water_renewal": {
        "url": "https://services8.arcgis.com/LDmC4ZVHdfKcEzxl/arcgis/rest/services/Water_System_Renewal__Phase_2/FeatureServer/0",
        "where": "1=1",
        "publisher": "City of Hoboken Water Infrastructure",
        "license": "Public municipal GIS service",
    },
}

# Hoboken Web Maps with embedded public NHSA sewer/inlet/outfall/pump/flood FeatureCollections
WEBMAP_ITEMS = {
    "hoboken_inlets_sewers": {
        "item_id": "a80502c4ea7b4edc9f4544530f4241c7",
        "url": "https://www.arcgis.com/sharing/rest/content/items/a80502c4ea7b4edc9f4544530f4241c7/data?f=json",
        "publisher": "City of Hoboken / North Hudson Sewerage Authority (public ArcGIS Web Map)",
        "license": "Public municipal web map",
    },
}

# Fast AWS Open Data classified QL2 LiDAR tiles covering Hoboken (s3://njogis-elevation, NJ Post-Sandy QL2)
NJOGIS_LIDAR_TILES_FAST = [
    ("18TWL805090", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL805090.las"),
    ("18TWL805105", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL805105.las"),
    ("18TWL805120", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL805120.las"),
    ("18TWL820090", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL820090.las"),
    ("18TWL820105", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL820105.las"),
    ("18TWL820120", "https://njogis-elevation.s3.us-west-2.amazonaws.com/NortheastNJPostSandy_2014_QL2/LAS_1.2_Classified/18TWL820120.las"),
]

# Optional: USGS 3DEP 2026-published NJ_NE6County_B23 LiDAR point clouds (slower USGS rockyweb server; use --lidar-2026)
USGS_LIDAR_TILES = [
    ("K6D2",  "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D2.laz"),
    ("K6D3",  "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D3.laz"),
    ("K6D6",  "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D6.laz"),
    ("K6D7",  "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D7.laz"),
    ("K6D10", "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D10.laz"),
    ("K6D11", "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NJ_NE6County_B23/NJ_NE6Co_2_B23/LAZ/USGS_LPC_NJ_NE6County_B23_K6D11.laz"),
]

# USGS 3DEP 2026 1-meter bare-earth DEM GeoTIFFs covering Hoboken
USGS_DEM_TILES = [
    ("x58y451", "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/NJ_NE6County_B23/TIFF/USGS_1M_18_x58y451_NJ_NE6County_B23.tif"),
    ("x58y452", "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/NJ_NE6County_B23/TIFF/USGS_1M_18_x58y452_NJ_NE6County_B23.tif"),
]

# NJOGIS 2025 Cloud-Optimized GeoTIFFs (s3://njogis-imagery/2025/cog/)
NJOGIS_2025_COG_BASE = "https://njogis-imagery.s3.amazonaws.com/2025/cog/"
