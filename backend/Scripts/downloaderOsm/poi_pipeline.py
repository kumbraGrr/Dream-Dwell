"""
DreamDwell POI Pipeline
=======================
Downloads POI data from OSM Overpass, Overture Maps, Wikidata,
Foursquare OS Places, GeoNames, and Geoapify Places,
normalises to a common schema, deduplicates, and writes to POI_fresh
in the PostgreSQL/PostGIS database.

Usage:
    python poi_pipeline.py                    # normal run (uses cache if available)
    python poi_pipeline.py --force            # re-download everything
    python poi_pipeline.py --skip-osm         # skip OSM source
    python poi_pipeline.py --only osm wikidata foursquare_os
    python poi_pipeline.py --parallel         # fetch all sources concurrently

Sources:
    osm            – OSM Overpass (authoritative base)
    overture       – Overture Maps places
    foursquare_os  – Foursquare OS Places (local parquet tiles, no key needed)
    geonames       – GeoNames REST API   (free, needs username in config)
    geoapify       – Geoapify Places API (free tier, needs API key in config)
    wikidata       – Wikidata SPARQL (landmarks / cultural POIs)
"""

import argparse
import logging
import os
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import psycopg2
import psycopg2.extras
import requests
from shapely.geometry import Point, shape
from shapely import wkt
from sqlalchemy import create_engine, text
from rapidfuzz import fuzz

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("poi_pipeline")

# ─────────────────────────────────────────────────────────────────────────────
# Configuration
# ─────────────────────────────────────────────────────────────────────────────
# Credentials come from the environment; literals here would leak via git.
# Anything the shell has not set is read from Proj/.env, so a plain PowerShell
# run works without exporting the password by hand. The pipeline aborts early
# when the password is still missing.
_ENV_KEYS = (
    "APP_DB_HOST", "APP_DB_PORT", "APP_DB_NAME", "APP_DB_USER", "APP_DB_PASSWORD",
    "GEONAMES_USERNAME", "GEOAPIFY_API_KEY",
)


def _load_proj_env() -> None:
    env_file = Path(__file__).resolve().parents[3] / ".env"   # Proj/.env
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[len("export "):]
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            if key.strip() in _ENV_KEYS:
                os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))
    # .env is written for the containers; on the host the database is localhost.
    if os.environ.get("APP_DB_HOST") == "host.docker.internal" and not Path("/.dockerenv").exists():
        os.environ["APP_DB_HOST"] = "localhost"


_load_proj_env()

DB_HOST     = os.environ.get("APP_DB_HOST", "localhost")
DB_PORT     = int(os.environ.get("APP_DB_PORT", "5432"))
DB_NAME     = os.environ.get("APP_DB_NAME", "DreamDwell")
DB_USER     = os.environ.get("APP_DB_USER", "postgres")
DB_PASSWORD = os.environ.get("APP_DB_PASSWORD", "")

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
WIKIDATA_URL = "https://query.wikidata.org/sparql"
GEONAMES_URL = "http://api.geonames.org/searchJSON"
GEOAPIFY_URL = "https://api.geoapify.com/v2/places"

# overpass-api.de answers 406 Not Acceptable to the default python-requests
# User-Agent (seen 2026-09): the whole OSM step silently came back empty after
# five retries. Public APIs expect a UA that names the application.
HTTP_HEADERS = {"User-Agent": "DreamDwell-POI-pipeline/2.0 (+https://app.mapzez.com)"}

# ── Free API credentials ──────────────────────────────────────────────────
# GeoNames: register free at https://www.geonames.org/login
# Then enable web services: https://www.geonames.org/manageaccount
GEONAMES_USERNAME = os.environ.get("GEONAMES_USERNAME", "")

# Geoapify: register free at https://www.geoapify.com/ (3 000 req/day)
# Leave empty to skip even when source is in the active list
GEOAPIFY_API_KEY = os.environ.get("GEOAPIFY_API_KEY", "")

# Foursquare OS Places – local parquet tiles (no API key needed)
# Tiles covering Croatia: 35 (~19k HR rows), 36 (~269k HR rows)
# Update paths to wherever you saved the files.
# Download from: https://source.coop/fused/fsq-os-places
FSQ_OS_TILES = [
    "35.parquet",
    "36.parquet",
    "41.parquet"
]

# ── Geometry / dedup ──────────────────────────────────────────────────────
CACHE_DIR                        = Path(__file__).parent / "_poi_cache"
CACHE_DIR.mkdir(exist_ok=True)
OVERPASS_MAX_POLY_POINTS         = 800
DEDUP_DISTANCE_M                 = 50   # max metres between cross-source duplicate candidates
DEDUP_SELF_DISTANCE_M            = 25   # max metres for within-source duplicate candidates
NAME_SIMILARITY_THRESHOLD        = 70   # token_set_ratio cutoff (same fclass)
NAME_FAMILY_SIMILARITY_THRESHOLD = 85   # token_set_ratio cutoff (same family, different fclass)

CRS_WGS84  = "EPSG:4326"
CRS_HTRS96 = "EPSG:3765"

# Source priority for deduplication (lower = kept first as authoritative base)
SOURCE_PRIORITY = {
    "osm":           1,
    "overture":      2,
    "foursquare_os": 3,
    "geonames":      4,
    "geoapify":      5,
    "wikidata":      6,
}

# fclass families: POIs in the same family can be treated as potential duplicates
# of each other even when their fclass strings differ (e.g. "Konzum" tagged as
# supermarket in one source and convenience in another).
FCLASS_FAMILIES: dict[str, str] = {
    # Retail – food
    "supermarket":    "retail_food",
    "convenience":    "retail_food",
    "marketplace":    "retail_food",
    "butcher":        "retail_food",
    # Retail – general
    "shop":           "retail",
    "mall":           "retail",
    "clothes":        "retail",
    "electronics":    "retail",
    "furniture":      "retail",
    "doityourself":   "retail",
    "florist":        "retail",
    "car_dealership": "retail",
    # Personal care / services
    "hairdresser":    "personal_care",
    "beauty":         "personal_care",
    "optician":       "personal_care",
    "laundry":        "personal_care",
    # Food & drink
    "restaurant":     "food_drink",
    "fast_food":      "food_drink",
    "cafe":           "food_drink",
    "bar":            "food_drink",
    "pub":            "food_drink",
    "bakery":         "food_drink",
    "ice_cream":      "food_drink",
    # Healthcare
    "hospital":       "health",
    "clinic":         "health",
    "doctors":        "health",
    "dentist":        "health",
    "veterinary":     "health",
    # Education
    "school":         "education",
    "university":     "education",
    "college":        "education",
    "kindergarten":   "education",
    # Religion
    "place_of_worship": "religion",
    "church":           "religion",
    "mosque":           "religion",
    "synagogue":        "religion",
    "temple":           "religion",
    # Landmarks / historic
    "monument":       "landmark",
    "memorial":       "landmark",
    "castle":         "landmark",
    "ruins":          "landmark",
    "tower":          "landmark",
    # Recreation
    "park":           "recreation",
    "playground":     "recreation",
    "sports_centre":  "recreation",
    "fitness_centre": "recreation",
    "swimming_pool":  "recreation",
    "stadium":        "recreation",
    # Accommodation
    "hotel":          "lodging",
    "hostel":         "lodging",
    "guest_house":    "lodging",
    # Transit
    "station":        "transit",
    "bus_stop":       "transit",
    "tram_stop":      "transit",
    "halt":           "transit",
    "subway_entrance":"transit",
    # Finance
    "bank":           "finance",
    "atm":            "finance",
    # Government / safety
    "police":         "government",
    "fire_station":   "government",
    "townhall":       "government",
    "courthouse":     "government",
    # Waste & contamination
    "landfill":            "industrial_hazard",
    "brownfield":          "industrial_hazard",
    "wastewater_plant":    "industrial_hazard",
    "sewage_plant":        "industrial_hazard",
    "waste_disposal":      "industrial_hazard",
    "waste_transfer_station": "industrial_hazard",
    "recycling_centre":    "industrial_hazard",
    # Industrial
    "industrial":     "industrial",
    "works":          "industrial",
    "quarry":         "industrial",
    "scrap_yard":     "industrial",
    "slaughterhouse": "industrial",
    "refinery":       "industrial",
    "factory":        "industrial",
    "depot":          "industrial",
    "port":           "industrial",
    # Power infrastructure
    "power_plant":      "power_infra",
    "power_substation": "power_infra",
    "power_generator":  "power_infra",
    "power_tower":      "power_infra",
    "power_pole":       "power_infra",
    "power_line":       "power_infra",
    "power_minor_line": "power_infra",
    "power_transformer":"power_infra",
    "mast":             "power_infra",
    "communications_tower": "power_infra",
    # Transport infrastructure (noise/nuisance)
    "motorway":       "transport_infra",
    "trunk":          "transport_infra",
    "primary":        "transport_infra",
    "rail":           "transport_infra",
    "railway_yard":   "transport_infra",
    "light_rail":     "transport_infra",
    "aerodrome":      "transport_infra",
    "runway":         "transport_infra",
    "helipad":        "transport_infra",
    "heliport":       "transport_infra",
    "harbour":        "transport_infra",
    # Military
    "military":       "military",
    "base":           "military",
    "barracks":       "military",
    "range":          "military",
    "danger_area":    "military",
    # Funerary
    "cemetery":       "funerary",
    "grave_yard":     "funerary",
    "crematorium":    "funerary",
    "funeral_hall":   "funerary",
    "mortuary":       "funerary",
    # Vice / adult
    "stripclub":      "vice",
    "brothel":        "vice",
    "love_hotel":     "vice",
    "casino":         "vice",
    "gambling":       "vice",
    "erotic":         "vice",
    "bookmaker":      "vice",
    "pawnbroker":     "vice",
    "weapons":        "vice",
    "cannabis":       "vice",
    "bail_bonds":     "vice",
    # Social services
    "homeless_shelter":   "social_services",
    "soup_kitchen":       "social_services",
    "food_bank":          "social_services",
    "group_home":         "social_services",
    "social_facility":    "social_services",
    "rehabilitation":     "social_services",
    "psychiatry":         "social_services",
    # Nightlife / noise
    "nightclub":      "nightlife",
    "bar":            "nightlife",
    "pub":            "nightlife",
    "biergarten":     "nightlife",
    "events_venue":   "nightlife",
    "concert_hall":   "nightlife",
    "arena":          "nightlife",
    # Environmental / hazard
    "wetland":        "environmental",
    "floodplain":     "environmental",
    "drain":          "environmental",
    "ditch":          "environmental",
    # Agricultural nuisance
    "farmyard":       "agricultural",
    "animal_keeping": "agricultural",
    "barn":           "agricultural",
    "stable":         "agricultural",
    "cowshed":        "agricultural",
    "sty":            "agricultural",
    # ── NEW: positive nature / green space ───────────────────────────────────
    "water":              "water_feature",   # natural=water (lake/pond)
    "wood":               "green_space",
    "forest":             "green_space",     # landuse=forest
    "beach":              "water_feature",
    "coastline":          "water_feature",
    "recreation_ground":  "green_space",
    "meadow":             "green_space",
    "grass":              "green_space",
    "orchard":            "green_space",
    "vineyard":           "green_space",
    "village_green":      "green_space",
    "nature_reserve":     "green_space",     # leisure=nature_reserve
    "garden":             "green_space",     # leisure=garden
    "park":               "green_space",
    "marina":             "water_feature",
    # ── NEW: waterways ───────────────────────────────────────────────────────
    "river":              "waterway",
    "canal":              "waterway",
    "stream":             "waterway",
    # ── NEW: commercial zoning ───────────────────────────────────────────────
    "commercial":         "commercial_zone",
    "retail":             "commercial_zone",
    "residential":        "residential_zone",
    # ── NEW: highway walkability ──────────────────────────────────────────────
    "pedestrian":         "walkability",
    "living_street":      "walkability",
    "cycleway":           "walkability",
    "footway":            "walkability",
    "path":               "walkability",
    # ── NEW: barriers ────────────────────────────────────────────────────────
    "noise_barrier":      "noise_mitigation",
    "hedge":              "green_boundary",
    # ── NEW: building character ───────────────────────────────────────────────
    "apartments":         "residential_building",
    "house":              "residential_building",
    "detached":           "residential_building",
    "semidetached_house": "residential_building",
    "warehouse":          "industrial",
}

# ─────────────────────────────────────────────────────────────────────────────
# Tag / category mappings
# ─────────────────────────────────────────────────────────────────────────────

OSM_TAG_FILTERS = [
    # ── Core POI keys (any value — blacklist filters noise below) ────────────
    "amenity", "shop", "tourism", "leisure", "office", "craft",
    "healthcare", "emergency",
    # Historic features: castles, ruins, memorials, monuments, wayside crosses
    "historic",

    # ── Buildings without a separate amenity/tourism tag ─────────────────────
    "building=hospital", "building=school", "building=university",
    "building=church", "building=cathedral", "building=mosque",
    "building=temple", "building=synagogue", "building=kindergarten",
    # Agricultural / farm buildings
    "building=barn", "building=stable", "building=cowshed",
    "building=sty", "building=farm_auxiliary", "building=chicken_coop",

    # ── Transit ──────────────────────────────────────────────────────────────
    "railway=station", "railway=halt", "railway=tram_stop",
    "railway=subway_entrance",
    "highway=bus_stop",
    "public_transport=stop_position", "public_transport=platform",
    "public_transport=station",
    # Railway infrastructure (noise / nuisance)
    "railway=rail", "railway=yard", "railway=light_rail", "railway=tram",
    # Aeroway
    "aeroway=aerodrome", "aeroway=helipad",
    "aeroway=heliport", "aeroway=runway",
    # Highway infrastructure (noise corridors)
    "highway=motorway", "highway=trunk", "highway=primary",
    "highway=services", "highway=rest_area",

    # ── Man-made infrastructure ───────────────────────────────────────────────
    # Existing
    "man_made=wastewater_plant", "man_made=water_works",
    # Waste & contamination
    "man_made=sewage_plant",
    # Industrial plant-types
    "man_made=works", "man_made=kiln", "man_made=mineshaft",
    "man_made=adit", "man_made=petroleum_well",
    "man_made=pumping_station", "man_made=pipeline",
    "man_made=storage_tank", "man_made=silo", "man_made=gasometer",
    # Chimneys / stacks
    "man_made=chimney",
    # Communication towers / masts
    "man_made=communications_tower", "man_made=mast",
    # Flood / coastal infrastructure
    "man_made=dyke", "man_made=breakwater",

    # ── Power & utilities ─────────────────────────────────────────────────────
    "power=plant", "power=substation",
    "power=generator", "power=transformer",
    "power=line", "power=minor_line",
    "power=tower", "power=pole",
    # Telecom (any value)
    "telecom",

    # ── Landuse ───────────────────────────────────────────────────────────────
    # Existing
    "landuse=industrial", "landuse=cemetery", "landuse=landfill",
    "landuse=allotments",
    # Contamination / blight
    "landuse=brownfield", "landuse=greenfield",
    # Extractive / heavy industry
    "landuse=quarry", "landuse=depot", "landuse=port",
    # Infrastructure land
    "landuse=railway", "landuse=military",
    # Agricultural nuisance
    "landuse=farmyard", "landuse=animal_keeping",
    # Temporary nuisance
    "landuse=construction",

    # ── Military (any value) ──────────────────────────────────────────────────
    "military",

    # ── Industrial type (any value: slaughterhouse, scrap_yard, refinery…) ───
    "industrial",

    # ── Animal keeping (any value) ────────────────────────────────────────────
    "animal_keeping",

    # ── Waterway nuisances ────────────────────────────────────────────────────
    "waterway=drain", "waterway=ditch",

    # ── Natural ───────────────────────────────────────────────────────────────
    # Existing
    "natural=peak", "natural=spring",
    "natural=wetland", "natural=floodplain",
    # NEW: high-value natural features (water views, beaches, forests)
    "natural=water",        # lakes, ponds, river polygons — strong positive signal
    "natural=wood",         # woodland / forest — positive green buffer
    "natural=beach",        # beach — very high RE premium
    "natural=coastline",    # coastal strip
    "natural=cliff",        # scenic / hazard
    "natural=scrub",        # rough vegetation / undeveloped land

    # ── Waterways (proximity signals) ────────────────────────────────────────
    "waterway=river",       # major river — positive proximity, negative flood risk
    "waterway=canal",       # canal — positive in urban/historic context
    "waterway=stream",      # minor stream

    # ── Landuse — positive / green / context ─────────────────────────────────
    # Green amenity land (POSITIVE)
    "landuse=forest",           # forest buffer
    "landuse=recreation_ground",# sports & recreation land
    "landuse=meadow",           # green open space
    "landuse=grass",            # maintained grass
    "landuse=orchard",          # orchard
    "landuse=vineyard",         # vineyard (positive in wine regions)
    "landuse=village_green",    # village commons
    # Commercial zoning (context / nuisance depending on proximity)
    "landuse=commercial",
    "landuse=retail",
    "landuse=residential",
    # Water management / infrastructure
    "landuse=reservoir",        # restricted-access water body
    "landuse=basin",            # drainage / retention basin
    "landuse=salt_pond",        # industrial water feature
    "landuse=greenhouse_horticulture",  # intensive farming (smell)

    # ── Highway — walkability / cycling (POSITIVE signals) ───────────────────
    "highway=secondary",        # medium-traffic road (noise tier below primary)
    "highway=pedestrian",       # pedestrianised zone — strong positive RE signal
    "highway=living_street",    # shared/calm residential street — positive
    "highway=cycleway",         # cycling infrastructure — positive walkability
    "highway=footway",          # pedestrian footway — walkability
    "highway=path",             # multi-use path

    # ── Man-made — additional ─────────────────────────────────────────────────
    "man_made=water_tower",     # visual landmark / utility
    "man_made=flare",           # oil/gas flare — fire risk + pollution

    # ── Barrier ───────────────────────────────────────────────────────────────
    "barrier=noise_barrier",    # POSITIVE — mitigates road/railway noise
    "barrier=hedge",            # green boundary — mild positive
    "barrier=wall",             # hard boundary — context signal

    # ── Building types — neighbourhood character ──────────────────────────────
    "building=commercial",
    "building=retail",
    "building=apartments",
    "building=house",
    "building=detached",
    "building=semidetached_house",
    "building=residential",
    "building=industrial",
    "building=warehouse",
    "building=supermarket",

    # ── Harbour ───────────────────────────────────────────────────────────────
    "harbour=yes",

    # ── Hazard ────────────────────────────────────────────────────────────────
    "hazard",

    # ── Tourism ───────────────────────────────────────────────────────────────
    "tourism=viewpoint", "tourism=picnic_site",
]

# Tags queried as OSM *ways* (areas/polygons) in addition to nodes.
# Only area-type features benefit from way queries; linear features (roads,
# railway tracks, pipelines) are excluded to avoid thousands of tiny segments.
OSM_WAY_TAG_FILTERS = [
    # Landuse areas
    "landuse=industrial", "landuse=cemetery", "landuse=landfill",
    "landuse=allotments", "landuse=brownfield", "landuse=greenfield",
    "landuse=quarry", "landuse=depot", "landuse=port",
    "landuse=railway", "landuse=military",
    "landuse=farmyard", "landuse=animal_keeping", "landuse=construction",
    # Military areas
    "military",
    # Aeroway areas
    "aeroway=aerodrome", "aeroway=helipad", "aeroway=heliport", "aeroway=runway",
    # Man-made areas / large infrastructure
    "man_made=wastewater_plant", "man_made=sewage_plant",
    "man_made=works", "man_made=storage_tank",
    "man_made=silo", "man_made=gasometer",
    # Power areas
    "power=plant", "power=substation", "power=generator",
    # Industrial type areas
    "industrial",
    # Natural areas
    "natural=wetland",
    # NEW: high-value natural area polygons
    "natural=water",            # lake / pond / river polygon
    "natural=wood",             # forest polygon
    "natural=beach",            # beach polygon
    # Harbour areas
    "harbour=yes",
    # Leisure areas (noise sources)
    "leisure=stadium", "leisure=arena",
    # NEW: positive landuse green areas
    "landuse=forest",
    "landuse=recreation_ground",
    "landuse=meadow",
    "landuse=grass",
    "landuse=orchard",
    "landuse=vineyard",
    "landuse=village_green",
    # NEW: commercial/retail/residential zoning context
    "landuse=commercial",
    "landuse=retail",
    "landuse=residential",
    # NEW: water management areas
    "landuse=reservoir",
    "landuse=basin",
    # NEW: noise barrier ways (linear but important as features)
    "barrier=noise_barrier",
]

# Street furniture and micro-objects with zero real-estate relevance.
# NOTE: fountain removed – indicates quality public space (positive RE signal).
#       bicycle_parking removed – cycling infrastructure is a walkability signal.
#       shelter removed – bus shelters are transit-relevant.
#       animal_boarding removed – useful for pet-owner demographics.
FCLASS_BLACKLIST = frozenset({
    "bench", "waste_basket",
    # "waste_disposal" removed — amenity=waste_disposal IS a RE-negative signal
    # "recycling" kept — plain recycling BINS are noise; recycling_type=centre
    #   is caught separately in _osm_tags_to_fclass before this blacklist runs.
    "recycling",
    "drinking_water", "clock", "post_box",
    "grit_bin", "give_box", "letter_box",
    "telephone", "vending_machine", "compressed_air", "vacuum_cleaner",
    "water_point", "photo_booth", "bbq", "hunting_stand",
    "motorcycle_parking", "parking_space", "parking_entrance", "loading_dock",
    "toilets", "shower", "sanitary_dump_station",
    "animal_shelter", "trolley_bay",
    "ticket_validator", "parcel_locker",
    "picnic_table", "slipway", "firepit",
})

OVERTURE_TO_FCLASS = {
    # Food & drink
    "restaurant": "restaurant", "cafe": "cafe", "bar": "bar",
    "pub": "pub", "fast_food": "fast_food", "bakery": "bakery",
    "butcher": "butcher", "ice_cream": "ice_cream",
    # Education
    "school": "school", "university": "university", "college": "college",
    "kindergarten": "kindergarten", "nursery": "kindergarten",
    "daycare": "kindergarten", "language_school": "school",
    # Healthcare
    "hospital": "hospital", "pharmacy": "pharmacy", "doctors": "doctors",
    "dentist": "dentist", "veterinary": "veterinary", "clinic": "clinic",
    # Finance & services
    "bank": "bank", "atm": "atm", "post_office": "post_office",
    "insurance": "office", "estate_agent": "estate_agent",
    # Shopping
    "supermarket": "supermarket", "convenience": "convenience",
    "marketplace": "marketplace", "shopping_mall": "mall",
    "clothes": "clothes", "electronics": "electronics",
    "furniture": "furniture", "hardware": "doityourself",
    "hairdresser": "hairdresser", "florist": "florist",
    "optician": "optician", "beauty_salon": "beauty",
    "laundry": "laundry",
    # Transport
    "bus_stop": "bus_stop", "train_station": "station",
    "tram_stop": "tram_stop", "subway_station": "station",
    "fuel": "fuel", "charging_station": "charging_station",
    "parking": "parking",
    # Entertainment & culture
    "cinema": "cinema", "theatre": "theatre", "museum": "museum",
    "library": "library", "community_centre": "community_centre",
    "nightclub": "nightclub",
    # Religion
    "church": "place_of_worship", "mosque": "place_of_worship",
    "temple": "place_of_worship", "synagogue": "place_of_worship",
    # Recreation & sport
    "park": "park", "playground": "playground", "zoo": "zoo",
    "stadium": "stadium", "sports_centre": "sports_centre",
    "gym": "fitness_centre", "swimming_pool": "swimming_pool",
    "fitness_center": "fitness_centre",
    # Accommodation
    "hotel": "hotel", "hostel": "hostel", "guest_house": "guest_house",
    # Tourism / landmarks
    "monument": "monument", "castle": "castle", "ruins": "ruins",
    "memorial": "memorial", "tower": "tower",
    # Government & safety
    "police": "police", "fire_station": "fire_station",
    "courthouse": "courthouse", "embassy": "embassy",
    "prison": "prison", "townhall": "townhall",
    # Negative context
    "wastewater_plant": "wastewater_plant",
    "waste_transfer_station": "landfill",
    "industrial": "industrial", "factory": "industrial",
    "cemetery": "cemetery",
}

WIKIDATA_TO_FCLASS = {
    "Q3918":   "school",            "Q3914":   "school",
    "Q9842":   "school",            "Q16917":  "hospital",
    "Q33506":  "museum",            "Q57660":  "theatre",
    "Q483110": "stadium",           "Q131734": "place_of_worship",
    "Q34627":  "synagogue",         "Q32815":  "mosque",
    "Q16970":  "place_of_worship",  "Q55488":  "station",
    "Q22698":  "park",              "Q40357":  "prison",
    "Q3010":   "library",           "Q3469910":"fire_station",
    "Q861951": "police",            "Q180516": "marketplace",
    "Q11707":  "restaurant",        "Q30022":  "cafe",
    "Q4830453":"university",        "Q205495": "kindergarten",
    "Q41253":  "cinema",            "Q174782": "monument",
    "Q23413":  "castle",
}

# GeoNames feature codes → fclass
# Full list: https://www.geonames.org/export/codes.html
GEONAMES_TO_FCLASS = {
    # Education
    "SCH":  "school",      "SCHS": "school",    "SCHU": "university",
    "SCHC": "college",     "SCHI": "kindergarten",
    # Healthcare
    "HSP":  "hospital",    "HSPC": "clinic",    "HSPD": "doctors",
    "HSPL": "hospital",    "HSPQ": "hospital",
    # Culture / tourism
    "MUS":  "museum",      "LIBR": "library",   "THTR": "theatre",
    "TOWR": "tower",       "MNMT": "monument",  "CSTL": "castle",
    "RUIN": "ruins",       "MSTY": "place_of_worship",
    # Transport
    "AIRP": "aerodrome",   "RSTN": "station",   "BUSTN": "bus_stop",
    "PKLT": "parking",
    # Accommodation & food
    "HTL":  "hotel",       "HTLS": "hostel",    "GHSE": "guest_house",
    "REST": "restaurant",  "CAFE": "cafe",
    # Finance & services
    "BANK": "bank",        "PO":   "post_office",
    # Shopping / commercial
    "MALL": "mall",        "MKT":  "marketplace",
    # Religion
    "CH":   "place_of_worship", "MSQE": "place_of_worship",
    "TMPL": "place_of_worship", "SYG":  "place_of_worship",
    # Recreation
    "STDM": "stadium",     "ZOO":  "zoo",       "PRKGT": "park",
    "PRKS": "park",        "RSRT": "hotel",
    # Safety / government
    "FIRE": "fire_station","PLCE": "police",    "CTRCM": "community_centre",
    # Fuel
    "FUEL": "fuel",
    # Cemetery
    "CMTY": "cemetery",    "GRVE": "cemetery",
    # Parks (L class)
    "PRK":  "park",
}

# Geoapify category strings → fclass
# Full list: https://apidocs.geoapify.com/docs/places/
GEOAPIFY_TO_FCLASS = {
    "catering.restaurant":          "restaurant",
    "catering.cafe":                "cafe",
    "catering.bar":                 "bar",
    "catering.pub":                 "pub",
    "catering.fast_food":           "fast_food",
    "catering.bakery":              "bakery",
    "catering.ice_cream":           "ice_cream",
    "education.school":             "school",
    "education.university":         "university",
    "education.college":            "college",
    "education.kindergarten":       "kindergarten",
    "education.library":            "library",
    "healthcare.hospital":          "hospital",
    "healthcare.pharmacy":          "pharmacy",
    "healthcare.clinic":            "clinic",
    "healthcare.dentist":           "dentist",
    "healthcare.veterinary":        "veterinary",
    "commercial.bank":              "bank",
    "commercial.atm":               "atm",
    "commercial.post_office":       "post_office",
    "commercial.supermarket":       "supermarket",
    "commercial.convenience":       "convenience",
    "commercial.shopping_mall":     "mall",
    "commercial.marketplace":       "marketplace",
    "commercial.clothes":           "clothes",
    "commercial.electronics":       "electronics",
    "commercial.furniture":         "furniture",
    "commercial.hardware":          "doityourself",
    "commercial.hairdresser":       "hairdresser",
    "commercial.beauty":            "beauty",
    "commercial.florist":           "florist",
    "commercial.optician":          "optician",
    "commercial.laundry":           "laundry",
    "commercial.fuel":              "fuel",
    "commercial.car_service":       "car_repair",
    "public_transport.bus":         "bus_stop",
    "public_transport.train":       "station",
    "public_transport.tram":        "tram_stop",
    "public_transport.subway":      "station",
    "airport":                      "aerodrome",
    "parking":                      "parking",
    "charging_station":             "charging_station",
    "entertainment.cinema":         "cinema",
    "entertainment.theatre":        "theatre",
    "entertainment.museum":         "museum",
    "entertainment.nightclub":      "nightclub",
    "entertainment.zoo":            "zoo",
    "entertainment.amusement_park": "theme_park",
    "leisure.park":                 "park",
    "leisure.playground":           "playground",
    "sport.stadium":                "stadium",
    "sport.sports_centre":          "sports_centre",
    "sport.fitness":                "fitness_centre",
    "sport.swimming_pool":          "swimming_pool",
    "accommodation.hotel":          "hotel",
    "accommodation.hostel":         "hostel",
    "accommodation.guest_house":    "guest_house",
    "religion.place_of_worship":    "place_of_worship",
    "tourism.attraction":           "monument",
    # Castles / historic POIs (Geoapify has no stable tourism.castle category id)
    "tourism.castle":               "castle",
    "entertainment.culture":        "monument",
    "service.police":               "police",
    "service.fire_station":         "fire_station",
    "service.townhall":             "townhall",
    "service.embassy":              "embassy",
    "office":                       "office",
}

# Each entry may be comma-separated; fetch_geoapify_pois requests one category at a time
# (invalid ids like tourism.castle caused 400 for the whole group).
GEOAPIFY_CATEGORIES = [
    "catering",
    "education",
    "healthcare",
    "commercial",
    "public_transport",
    "entertainment",
    "leisure",
    "sport",
    "accommodation",
    "religion",
    "tourism.attraction",
    "entertainment.culture",
    "service.police,service.fire_station,service.townhall,service.embassy",
    "parking,airport,charging_station,office",
]

# Foursquare OS category leaf labels → fclass
# Full taxonomy: https://docs.foursquare.com/data-products/docs/categories
FSQ_TO_FCLASS = {
    # Food & drink
    "Restaurant":          "restaurant",   "Café":              "cafe",
    "Bar":                 "bar",          "Pub":               "pub",
    "Fast Food":           "fast_food",    "Bakery":            "bakery",
    "Coffee Shop":         "cafe",         "Diner":             "restaurant",
    "Ice Cream Shop":      "ice_cream",    "Dessert Shop":      "ice_cream",
    "Pizza Place":         "restaurant",   "Sushi Restaurant":  "restaurant",
    "Burger Joint":        "fast_food",    "Food Court":        "fast_food",
    # Education
    "School":              "school",       "Elementary School": "school",
    "High School":         "school",       "Middle School":     "school",
    "University":          "university",   "College":           "college",
    "Preschool":           "kindergarten", "Kindergarten":      "kindergarten",
    "Language School":     "school",       "Library":           "library",
    # Healthcare
    "Hospital":            "hospital",     "Medical Center":    "hospital",
    "Doctor's Office":     "doctors",      "Dentist's Office":  "dentist",
    "Pharmacy":            "pharmacy",     "Clinic":            "clinic",
    "Veterinarian":        "veterinary",
    # Finance & services
    "Bank":                "bank",         "ATM":               "atm",
    "Post Office":         "post_office",  "Insurance Office":  "office",
    "Real Estate":         "estate_agent",
    # Shopping
    "Supermarket":         "supermarket",  "Grocery Store":     "supermarket",
    "Convenience Store":   "convenience",  "Shopping Mall":     "mall",
    "Clothing Store":      "clothes",      "Electronics Store": "electronics",
    "Furniture Store":     "furniture",    "Hardware Store":    "doityourself",
    "Hair Salon":          "hairdresser",  "Flower Shop":       "florist",
    "Optician":            "optician",     "Beauty Salon":      "beauty",
    "Laundry":             "laundry",      "Dry Cleaner":       "laundry",
    "Auto Dealership":     "car_dealership",
    # Transport
    "Bus Stop":            "bus_stop",     "Train Station":     "station",
    "Tram Stop":           "tram_stop",    "Subway Station":    "station",
    "Gas Station":         "fuel",         "Charging Station":  "charging_station",
    "Parking Lot":         "parking",      "Parking Garage":    "parking",
    "Airport":             "aerodrome",
    # Entertainment & leisure
    "Movie Theater":       "cinema",       "Theater":           "theatre",
    "Museum":              "museum",       "Art Museum":        "museum",
    "Nightclub":           "nightclub",    "Music Venue":       "nightclub",
    "Community Center":    "community_centre",
    "Zoo":                 "zoo",          "Aquarium":          "zoo",
    # Religion
    "Church":              "place_of_worship", "Cathedral":     "place_of_worship",
    "Mosque":              "place_of_worship", "Temple":        "place_of_worship",
    "Synagogue":           "place_of_worship",
    # Recreation & sport
    "Park":                "park",         "Playground":        "playground",
    "Stadium":             "stadium",      "Sports Center":     "sports_centre",
    "Gym":                 "fitness_centre","Fitness Center":   "fitness_centre",
    "Swimming Pool":       "swimming_pool","Tennis Court":      "sports_centre",
    "Golf Course":         "sports_centre",
    # Accommodation
    "Hotel":               "hotel",        "Hostel":            "hostel",
    "Motel":               "hotel",        "Bed & Breakfast":   "guest_house",
    # Tourism / landmarks
    "Monument":            "monument",     "Castle":            "castle",
    "Memorial":            "memorial",     "Tower":             "tower",
    "Historic Site":       "monument",     "Ruins":             "ruins",
    # Government & safety
    "Police Station":      "police",       "Fire Station":      "fire_station",
    "City Hall":           "townhall",     "Embassy":           "embassy",
    "Courthouse":          "courthouse",
    # Negative context
    "Cemetery":            "cemetery",     "Industrial Area":   "industrial",
}

# Leaf labels to drop (street furniture etc.) — case-insensitive in resolver
FSQ_SKIP_LEAVES = frozenset({"bench"})

# When the leaf is missing from FSQ_TO_FCLASS, map the first segment of the path
# (Foursquare OS uses both "Food & Drink" and "Dining & Drinking" style roots).
FSQ_FIRST_SEGMENT_TO_FCLASS = {
    "food & drink": "restaurant",
    "dining & drinking": "restaurant",
    "arts & entertainment": "museum",
    "retail": "shop",
    "shop & service": "shop",
    "travel & transport": "station",
    "travel & transportation": "station",
    "community & government": "townhall",
    "business & professional services": "office",
    "landmarks & outdoors": "monument",
    "health & medical": "doctors",
    "nightlife": "bar",
    "service": "office",
    "event": "community_centre",
    "outdoors & recreation": "park",
    "lodging": "hotel",
}

FSQ_TO_FCLASS_LC = {k.lower().strip(): v for k, v in FSQ_TO_FCLASS.items()}


def _same_family(fc_a: str, fc_b: str) -> bool:
    """Return True when both fclasses belong to the same broad FCLASS_FAMILIES group."""
    fa = FCLASS_FAMILIES.get(fc_a.lower())
    fb = FCLASS_FAMILIES.get(fc_b.lower())
    return fa is not None and fa == fb


def _fsq_norm_leaf(s: str) -> str:
    """Normalize Unicode (e.g. café) for matching FSQ label strings from parquet."""
    return unicodedata.normalize("NFKC", (s or "").strip())


def _fsq_resolve_fclass(labels: list) -> str | None:
    """
    Map fsq_category_labels paths to fclass: case-insensitive leaf match, skip benches,
    then fallback using the first segment of the longest path.
    """
    if not labels:
        return None
    ordered = sorted(labels, key=lambda x: len(str(x)), reverse=True)
    for label_path in ordered:
        path = str(label_path).strip()
        if not path:
            continue
        leaf = _fsq_norm_leaf(path.split(">")[-1])
        lk = leaf.lower()
        if lk in FSQ_SKIP_LEAVES:
            continue
        if leaf in FSQ_TO_FCLASS:
            return FSQ_TO_FCLASS[leaf]
        v = FSQ_TO_FCLASS_LC.get(lk)
        if v:
            return v
    for label_path in ordered:
        path = str(label_path).strip()
        if not path or ">" not in path:
            continue
        root = path.split(">")[0].strip().lower()
        v = FSQ_FIRST_SEGMENT_TO_FCLASS.get(root)
        if v:
            return v
    # Single-segment category strings (no ">" in path)
    for label_path in ordered:
        path = str(label_path).strip()
        if not path or ">" in path:
            continue
        sole = path.strip().lower()
        if sole in FSQ_SKIP_LEAVES:
            continue
        v = FSQ_FIRST_SEGMENT_TO_FCLASS.get(sole)
        if v:
            return v
    return None


# ─────────────────────────────────────────────────────────────────────────────
# DB helpers
# ─────────────────────────────────────────────────────────────────────────────
def _require_db_password():
    if not DB_PASSWORD:
        log.error("APP_DB_PASSWORD is not set — export it (see Proj/.env) before running the pipeline")
        sys.exit(2)


def get_db_engine():
    _require_db_password()
    url = f"postgresql://{DB_USER}:{DB_PASSWORD}@{DB_HOST}:{DB_PORT}/{DB_NAME}"
    return create_engine(url)


def get_db_connection():
    _require_db_password()
    return psycopg2.connect(
        host=DB_HOST, port=DB_PORT,
        dbname=DB_NAME, user=DB_USER, password=DB_PASSWORD,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Schema helpers
# ─────────────────────────────────────────────────────────────────────────────
def _common_columns():
    return [
        "geometry", "fclass", "name", "source", "osm_id",
        "phone", "website", "address", "brand", "opening_hours",
        "confidence", "wikidata_id", "wikipedia_url",
    ]


def _ensure_columns(gdf):
    for col in _common_columns():
        if col not in gdf.columns and col != "geometry":
            gdf[col] = None
    return gdf[_common_columns()]


def _empty_gdf():
    return gpd.GeoDataFrame(
        columns=_common_columns(), geometry="geometry", crs=CRS_WGS84
    )


def _na_to_none(val):
    """Coerce pandas NA / float NaN to None so ``x or y`` / ``if x`` never raises on NA."""
    if val is None:
        return None
    if isinstance(val, (list, tuple, dict)):
        return val
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    return val


def _string_fsq(val):
    """String for Foursquare row fields; avoids ``pd.NA or ''`` (ambiguous bool)."""
    v = _na_to_none(val)
    if v is None:
        return ""
    return str(v)


# ─────────────────────────────────────────────────────────────────────────────
# Step 1: Read boundary
# ─────────────────────────────────────────────────────────────────────────────
def fetch_boundary():
    log.info("Reading Zagreb_boundary from database...")
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT ST_AsText(ST_Transform(geom, 4326))
                FROM public."Zagreb_boundary"
                LIMIT 1
            """)
            row = cur.fetchone()
            if not row or not row[0]:
                raise RuntimeError("No boundary found in Zagreb_boundary")
            geom = wkt.loads(row[0])
    finally:
        conn.close()

    bounds = geom.bounds
    log.info("Boundary bbox (WGS84): %.4f, %.4f, %.4f, %.4f", *bounds)
    return bounds, geom


# ─────────────────────────────────────────────────────────────────────────────
# Step 2a: OSM Overpass
# ─────────────────────────────────────────────────────────────────────────────
def _polygon_to_overpass_poly(geom):
    from shapely.geometry import MultiPolygon, Polygon
    if isinstance(geom, MultiPolygon):
        poly = max(geom.geoms, key=lambda g: g.area)
    elif isinstance(geom, Polygon):
        poly = geom
    else:
        raise TypeError(f"Expected Polygon/MultiPolygon, got {type(geom)}")

    ring = poly.exterior
    n_points = len(ring.coords)
    if n_points > OVERPASS_MAX_POLY_POINTS:
        tolerance = 0.001
        while len(
            poly.simplify(tolerance, preserve_topology=True).exterior.coords
        ) > OVERPASS_MAX_POLY_POINTS:
            tolerance *= 1.5
        poly = poly.simplify(tolerance, preserve_topology=True)
        ring = poly.exterior
        log.info("  Simplified boundary: %d → %d vertices (tolerance=%.4f)",
                 n_points, len(ring.coords), tolerance)

    return " ".join(f"{lat} {lon}" for lon, lat in ring.coords)


def _build_overpass_poly_query(poly_str):
    """
    Build an Overpass QL union query covering:
      • node[...] for every tag in OSM_TAG_FILTERS
      • way[...]  for every tag in OSM_WAY_TAG_FILTERS  (area-type features)

    Uses `out center;` so that way centroids are included alongside node coords.
    Timeout raised to 600 s to handle the expanded tag set.
    """
    def _node_clause(tag: str) -> str:
        if "=" in tag:
            k, v = tag.split("=", 1)
            return f'node["{k}"="{v}"](poly:"{poly_str}");'
        if tag == "amenity":
            # Drop pure micro-furniture at query time to reduce payload
            return f'node["amenity"]["amenity"!="bench"]["amenity"!="waste_basket"](poly:"{poly_str}");'
        return f'node["{tag}"](poly:"{poly_str}");'

    def _way_clause(tag: str) -> str:
        if "=" in tag:
            k, v = tag.split("=", 1)
            return f'way["{k}"="{v}"](poly:"{poly_str}");'
        return f'way["{tag}"](poly:"{poly_str}");'

    node_parts = [_node_clause(t) for t in OSM_TAG_FILTERS]
    way_parts  = [_way_clause(t) for t in OSM_WAY_TAG_FILTERS]

    union = "\n  ".join(node_parts + way_parts)
    return (
        f"[out:json][timeout:600];\n"
        f"(\n  {union}\n);\n"
        f"out center;"   # center gives centroid for ways; nodes keep lat/lon
    )


def fetch_osm_pois(boundary_geom):
    cache_file = CACHE_DIR / "osm_pois.parquet"
    if cache_file.exists():
        log.info("Loading OSM POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    poly_str = _polygon_to_overpass_poly(boundary_geom)
    query    = _build_overpass_poly_query(poly_str)
    log.info("Fetching OSM POIs via Overpass (%d tag filters)...", len(OSM_TAG_FILTERS))

    for attempt in range(5):
        try:
            resp = requests.post(OVERPASS_URL, data={"data": query}, headers=HTTP_HEADERS, timeout=300)
            if resp.status_code == 429:
                wait = 30 * (attempt + 1)
                log.warning("  Rate limited, waiting %ds...", wait)
                time.sleep(wait)
                continue
            resp.raise_for_status()
            break
        except requests.RequestException as e:
            log.warning("  Attempt %d failed: %s", attempt + 1, e)
            time.sleep(15 * (attempt + 1))
    else:
        log.error("Overpass query failed after 5 attempts")
        return _empty_gdf()

    elements = resp.json().get("elements", [])
    log.info("  Overpass returned %d elements", len(elements))

    rows = []
    for el in elements:
        el_type = el.get("type")
        if el_type not in ("node", "way"):
            continue

        # Coordinate extraction:
        #   nodes  → top-level "lat"/"lon"
        #   ways   → "center" dict added by `out center;`
        if el_type == "node":
            lat = el.get("lat")
            lon = el.get("lon")
        else:
            center = el.get("center", {})
            lat = center.get("lat")
            lon = center.get("lon")

        if lat is None or lon is None:
            continue

        tags   = el.get("tags", {})
        fclass = _osm_tags_to_fclass(tags)
        if not fclass:
            continue
        rows.append({
            "lat":    lat,
            "lon":    lon,
            "fclass": fclass,
            "name":   tags.get("name"),
            "osm_id": str(el.get("id", "")),
            "phone":  tags.get("phone") or tags.get("contact:phone"),
            "website": tags.get("website") or tags.get("contact:website"),
            "address": _osm_address(tags),
            "opening_hours": tags.get("opening_hours"),
            "brand":  tags.get("brand"),
        })

    if not rows:
        log.warning("No OSM POIs found!")
        return _empty_gdf()

    df  = pd.DataFrame(rows)
    gdf = gpd.GeoDataFrame(df, geometry=gpd.points_from_xy(df.lon, df.lat), crs=CRS_WGS84)
    gdf = gdf.drop(columns=["lat", "lon"])
    gdf["source"] = "osm"
    gdf = _ensure_columns(gdf)

    before = len(gdf)
    gdf = gdf.drop_duplicates(subset=["osm_id"], keep="first")
    log.info("OSM: %d rows (%d internal duplicates removed)", len(gdf), before - len(gdf))

    gdf.to_parquet(cache_file)
    return gdf


def _osm_tags_to_fclass(tags: dict) -> str | None:
    """
    Map an OSM tag dict to a single fclass string.
    Priority order: compound specials → core semantic keys → infrastructure.
    Returns None for blacklisted values or unrecognised tags.
    """

    # ── 0. Compound / special cases (checked BEFORE the generic blacklist) ───
    # Recycling centres only — plain bins are blacklisted further below
    if tags.get("amenity") == "recycling":
        return "recycling_centre" if tags.get("recycling_type") == "centre" else None

    # Social-facility subtypes (return the sub-type value directly)
    if tags.get("amenity") == "social_facility":
        return tags.get("social_facility", "social_facility")

    # Healthcare sub-specialties that complement the main healthcare key
    if tags.get("healthcare") in ("rehabilitation", "psychiatry", "addiction"):
        return tags.get("healthcare")

    # ── 1. Primary semantic keys — vast majority of POIs ────────────────────
    for key in ("amenity", "shop", "tourism", "leisure", "healthcare",
                "emergency", "office", "craft"):
        val = tags.get(key)
        if val and val not in FCLASS_BLACKLIST:
            return val

    # ── 2. Historic ──────────────────────────────────────────────────────────
    val = tags.get("historic")
    if val and val not in FCLASS_BLACKLIST:
        return val   # "castle", "ruins", "memorial", "monument", …

    # ── 3. Transit — passenger stops ────────────────────────────────────────
    rw = tags.get("railway")
    if rw in ("station", "halt", "tram_stop", "subway_entrance"):
        return rw

    hw = tags.get("highway")
    if hw == "bus_stop":
        return "bus_stop"

    pt = tags.get("public_transport")
    if pt in ("stop_position", "platform"):
        return "public_transport_stop"
    if pt == "station":
        return "station"

    # ── 4. Railway infrastructure (nuisance / noise) ─────────────────────────
    if rw == "rail":
        return "rail"
    if rw == "yard":
        return "railway_yard"
    if rw in ("light_rail", "tram"):
        return rw

    # ── 5. Highway — noise corridors AND walkability/cycling signals ─────────
    if hw in ("motorway", "trunk", "primary", "secondary", "services", "rest_area"):
        return hw
    # Walkability / quality of public realm (POSITIVE RE signals)
    if hw in ("pedestrian", "living_street", "cycleway", "footway", "path"):
        return hw

    # ── 6. Aeroway ───────────────────────────────────────────────────────────
    aw = tags.get("aeroway")
    if aw in ("aerodrome", "helipad", "heliport", "runway"):
        return aw

    # ── 7. Buildings ──────────────────────────────────────────────────────────
    building = tags.get("building")
    if building in (
        # Public / civic
        "hospital", "school", "university", "church", "kindergarten",
        "cathedral", "mosque", "temple", "synagogue",
        # Agricultural / farm buildings (smell / nuisance)
        "barn", "stable", "cowshed", "sty", "farm_auxiliary", "chicken_coop",
        # Neighbourhood character signals
        "commercial", "retail", "apartments", "house", "detached",
        "semidetached_house", "residential", "industrial", "warehouse",
        "supermarket",
    ):
        return building

    # ── 8. Man-made infrastructure ────────────────────────────────────────────
    mm = tags.get("man_made")
    if mm in (
        # Waste / water treatment
        "wastewater_plant", "sewage_plant", "water_works",
        # Heavy industrial
        "works", "kiln", "mineshaft", "adit", "petroleum_well",
        "pumping_station", "pipeline", "storage_tank",
        "silo", "gasometer",
        # Visual / nuisance
        "chimney",
        # Fire / pollution hazard
        "flare",
        # Communications
        "communications_tower", "mast",
        # Flood / coastal
        "dyke", "breakwater",
        # Utility landmarks
        "water_tower",
    ):
        return mm
    # Tower: communication sub-type → communications_tower; generic → tower
    if mm == "tower":
        if tags.get("tower:type") in ("communication", "observation"):
            return "communications_tower"
        return "tower"

    # ── 9. Power & utilities ─────────────────────────────────────────────────
    pw = tags.get("power")
    if pw in ("plant", "substation", "generator", "transformer",
              "line", "minor_line", "tower", "pole"):
        return f"power_{pw}"

    # ── 10. Telecom ──────────────────────────────────────────────────────────
    tc = tags.get("telecom")
    if tc:
        return f"telecom_{tc}" if tc not in ("yes", "1", "true") else "telecom"

    # ── 11. Landuse ───────────────────────────────────────────────────────────
    lu = tags.get("landuse")
    if lu in (
        # Existing negative signals
        "industrial", "cemetery", "landfill", "allotments",
        # Contamination / blight
        "brownfield", "greenfield",
        # Extractive / heavy
        "quarry", "depot", "port",
        # Infrastructure land
        "railway", "military",
        # Agricultural nuisance
        "farmyard", "animal_keeping",
        # Temporary nuisance
        "construction",
        # NEW: positive green / open space
        "forest", "recreation_ground", "meadow", "grass",
        "orchard", "vineyard", "village_green",
        # NEW: zoning context
        "commercial", "retail", "residential",
        # NEW: water management
        "reservoir", "basin", "salt_pond",
        "greenhouse_horticulture",
    ):
        if lu == "forest":
            # 'forest' is taken: Configuration #58 „Park" reads Overture's
            # `forest` place category from POI_fresh, and forest AREAS come from
            # their own layer (table Forests, config #83, same category 15).
            # Written as 'forest', every OSM forest centroid (~10 500 with the
            # county) landed in „Park" and forest counted twice. 'wood' is what
            # natural=wood already produces.
            return "wood"
        return lu

    # ── 12. Military (any value) ──────────────────────────────────────────────
    mil = tags.get("military")
    if mil:
        # Specific values → keep as-is; boolean-style → "military"
        return mil if mil not in ("yes", "1", "true") else "military"

    # ── 13. Industrial type (any value) ──────────────────────────────────────
    ind = tags.get("industrial")
    if ind:
        return ind   # slaughterhouse, scrap_yard, refinery, sawmill, …

    # ── 14. Animal keeping (any value) ───────────────────────────────────────
    ak = tags.get("animal_keeping")
    if ak:
        return "animal_keeping"

    # ── 15. Waterways ─────────────────────────────────────────────────────────
    ww = tags.get("waterway")
    if ww in (
        # Nuisance / flood risk
        "drain", "ditch",
        # NEW: proximity signals (positive or mixed)
        "river", "canal", "stream",
    ):
        return ww

    # ── 16. Natural features ──────────────────────────────────────────────────
    nat = tags.get("natural")
    if nat in (
        # Existing
        "peak", "spring", "wetland", "floodplain",
        # NEW: high-value proximity features
        "water",        # lake, pond, river polygon — very positive RE signal
        "wood",         # forest / woodland
        "beach",        # beach — premium value
        "coastline",    # coastal strip
        "cliff",        # scenic / hazard
        "scrub",        # rough / undeveloped land
    ):
        return nat

    # ── 17. Harbour ───────────────────────────────────────────────────────────
    if tags.get("harbour") == "yes":
        return "harbour"

    # ── 17b. Barrier ──────────────────────────────────────────────────────────
    br = tags.get("barrier")
    if br in ("noise_barrier", "hedge", "wall"):
        return br

    # ── 18. Hazard ────────────────────────────────────────────────────────────
    hz = tags.get("hazard") or tags.get("hazard_type")
    if hz:
        return f"hazard_{hz}" if hz not in ("yes", "1", "true") else "hazard"

    # ── 19. Disused / abandoned ───────────────────────────────────────────────
    # OSM uses disused:amenity=bank, abandoned:shop=supermarket, etc.
    for prefix in ("disused", "abandoned"):
        for sub_key in ("amenity", "shop", "industrial", "man_made", "landuse"):
            val = tags.get(f"{prefix}:{sub_key}")
            if val:
                return f"{prefix}_{val}"
    if tags.get("ruins") == "yes":
        return "ruins"

    return None


def _osm_address(tags: dict) -> str | None:
    parts = []
    street = tags.get("addr:street", "")
    number = tags.get("addr:housenumber", "")
    if street:
        parts.append(f"{street} {number}".strip())
    city = tags.get("addr:city", "")
    if city:
        parts.append(city)
    postcode = tags.get("addr:postcode", "")
    if postcode:
        parts.append(postcode)
    return ", ".join(parts) if parts else None


# ─────────────────────────────────────────────────────────────────────────────
# Step 2b: Overture Maps
# ─────────────────────────────────────────────────────────────────────────────
def fetch_overture_pois(bbox):
    cache_file = CACHE_DIR / "overture_pois.parquet"
    if cache_file.exists():
        log.info("Loading Overture POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    log.info("Fetching Overture Maps places...")
    try:
        import overturemaps
    except ImportError:
        log.error("overturemaps package not installed: pip install overturemaps")
        return _empty_gdf()

    min_lon, min_lat, max_lon, max_lat = bbox
    try:
        reader = overturemaps.record_batch_reader(
            "place", bbox=(min_lon, min_lat, max_lon, max_lat)
        )
        table = reader.read_all().combine_chunks()
    except Exception as e:
        log.error("Overture download failed: %s", e)
        return _empty_gdf()

    if table.num_rows == 0:
        log.warning("No Overture places found")
        return _empty_gdf()

    df = table.to_pandas()
    log.info("Overture raw: %d rows", len(df))

    rows = []
    geom_errors = 0
    for _, r in df.iterrows():
        cat_primary = None
        if isinstance(r.get("categories"), dict):
            cat_primary = r["categories"].get("primary")
        fclass = OVERTURE_TO_FCLASS.get(cat_primary, cat_primary)
        if not fclass:
            continue

        name = None
        if isinstance(r.get("names"), dict):
            name = r["names"].get("primary")

        geom = r.get("geometry")
        if geom is None:
            continue
        try:
            from shapely import wkb as shapely_wkb
            if isinstance(geom, bytes):
                geom = shapely_wkb.loads(geom)
            elif not hasattr(geom, "x"):
                geom = shape(geom)
        except Exception as exc:
            geom_errors += 1
            if geom_errors <= 5:
                log.warning("Overture: unparseable geometry (%s) — row skipped", exc)
            continue

        phones = websites = addresses_str = None
        if isinstance(r.get("phones"), list) and r["phones"]:
            phones = r["phones"][0] if isinstance(r["phones"][0], str) else str(r["phones"][0])
        if isinstance(r.get("websites"), list) and r["websites"]:
            websites = r["websites"][0] if isinstance(r["websites"][0], str) else str(r["websites"][0])
        if isinstance(r.get("addresses"), list) and r["addresses"]:
            addr = r["addresses"][0]
            if isinstance(addr, dict):
                parts = [addr.get("freeform", ""), addr.get("locality", ""), addr.get("postcode", "")]
                addresses_str = ", ".join(p for p in parts if p)

        rows.append({
            "geometry":      geom,
            "fclass":        fclass,
            "name":          name,
            "osm_id":        str(r.get("osm_id", "") or ""),
            "phone":         phones,
            "website":       websites,
            "address":       addresses_str,
            "brand":         str(r.get("brand", "") or "") if r.get("brand") else None,
            "confidence":    r.get("confidence"),
            "opening_hours": None,
        })

    if geom_errors:
        log.warning("Overture: %d rows dropped due to geometry parse errors", geom_errors)
    if not rows:
        log.warning("No Overture POIs after filtering")
        return _empty_gdf()

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS_WGS84)
    gdf["source"] = "overture"
    gdf = _ensure_columns(gdf)
    log.info("Overture: %d rows", len(gdf))
    gdf.to_parquet(cache_file)
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# Step 2c: Wikidata
# ─────────────────────────────────────────────────────────────────────────────
def fetch_wikidata_pois(bbox):
    cache_file = CACHE_DIR / "wikidata_pois.parquet"
    if cache_file.exists():
        log.info("Loading Wikidata POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    min_lon, min_lat, max_lon, max_lat = bbox
    instance_values = " ".join(f"wd:{qid}" for qid in WIKIDATA_TO_FCLASS.keys())

    sparql = f"""
    SELECT ?item ?itemLabel ?coord ?instanceOf ?article WHERE {{
      VALUES ?type {{ {instance_values} }}
      ?item wdt:P31 ?type ;
            wdt:P625 ?coord .
      BIND(?type AS ?instanceOf)
      SERVICE wikibase:box {{
        ?item wdt:P625 ?coord .
        bd:serviceParam wikibase:cornerSouthWest "Point({min_lon} {min_lat})"^^geo:wktLiteral .
        bd:serviceParam wikibase:cornerNorthEast "Point({max_lon} {max_lat})"^^geo:wktLiteral .
      }}
      OPTIONAL {{
        ?article schema:about ?item ;
                 schema:isPartOf <https://hr.wikipedia.org/> .
      }}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "hr,en" . }}
    }}
    """

    log.info("Fetching Wikidata POIs via SPARQL...")
    try:
        resp = requests.get(
            WIKIDATA_URL,
            params={"query": sparql, "format": "json"},
            headers=HTTP_HEADERS,
            timeout=120,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        log.error("Wikidata query failed: %s", e)
        return _empty_gdf()

    bindings = data.get("results", {}).get("bindings", [])
    log.info("Wikidata raw: %d results", len(bindings))

    rows, seen_qids = [], set()
    for b in bindings:
        qid = b.get("item", {}).get("value", "").split("/")[-1]
        if not qid or qid in seen_qids:
            continue
        seen_qids.add(qid)

        coord_wkt = b.get("coord", {}).get("value", "")
        if not coord_wkt:
            continue
        try:
            pt = wkt.loads(coord_wkt)
        except Exception as exc:
            log.warning("Wikidata: unparseable coordinate %r for %s (%s) — skipped", coord_wkt, qid, exc)
            continue

        instance_qid = b.get("instanceOf", {}).get("value", "").split("/")[-1]
        fclass = WIKIDATA_TO_FCLASS.get(instance_qid, "")
        if not fclass:
            continue

        name = b.get("itemLabel", {}).get("value", "")
        rows.append({
            "geometry":      pt,
            "fclass":        fclass,
            "name":          name if name and not name.startswith("Q") else None,
            "osm_id":        None,
            "phone":         None,
            "website":       None,
            "address":       None,
            "brand":         None,
            "opening_hours": None,
            "confidence":    None,
            "wikidata_id":   qid,
            "wikipedia_url": b.get("article", {}).get("value") or None,
        })

    if not rows:
        log.warning("No Wikidata POIs found")
        return _empty_gdf()

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS_WGS84)
    gdf["source"] = "wikidata"
    gdf = _ensure_columns(gdf)
    log.info("Wikidata: %d rows", len(gdf))
    gdf.to_parquet(cache_file)
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# Step 2d: Foursquare OS Places – local parquet tiles
# Download tiles from: https://source.coop/fused/fsq-os-places
# Croatia is in tiles 35 and 36.
# ─────────────────────────────────────────────────────────────────────────────
def fetch_foursquare_os_pois(bbox):
    """
    Query Foursquare OS Places from locally downloaded parquet tiles.
    Set FSQ_OS_TILES at the top of the file to your actual paths.

    Requires:  pip install duckdb
    """
    cache_file = CACHE_DIR / "foursquare_os_pois.parquet"
    if cache_file.exists():
        log.info("Loading Foursquare OS POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    if not FSQ_OS_TILES:
        log.warning("FSQ_OS_TILES is empty – skipping Foursquare OS source")
        return _empty_gdf()

    missing = [p for p in FSQ_OS_TILES if not Path(p).exists()]
    if missing:
        log.error("Foursquare OS tile(s) not found on disk: %s", missing)
        return _empty_gdf()

    try:
        import duckdb
    except ImportError:
        log.error("duckdb not installed – run: pip install duckdb")
        return _empty_gdf()

    min_lon, min_lat, max_lon, max_lat = bbox

    # Build explicit SQL list literal with double-quoted paths to avoid
    # any single-quote issues on Windows paths.
    tile_sql = "[" + ", ".join(f'"{p}"' for p in FSQ_OS_TILES) + "]"

    log.info("Fetching Foursquare OS Places from %d local tile(s)...", len(FSQ_OS_TILES))

    try:
        con = duckdb.connect()
        df = con.execute(f"""
            SELECT
                fsq_place_id,
                name,
                latitude,
                longitude,
                fsq_category_labels,
                tel,
                website,
                address,
                locality,
                postcode,
                date_closed
            FROM read_parquet({tile_sql})
            WHERE country     =  'HR'
              AND latitude    BETWEEN {min_lat} AND {max_lat}
              AND longitude   BETWEEN {min_lon} AND {max_lon}
              AND date_closed IS NULL
        """).df()
        con.close()
    except Exception as e:
        log.error("Foursquare OS query failed: %s", e)
        return _empty_gdf()

    log.info("Foursquare OS raw: %d rows", len(df))

    rows = []
    for _, r in df.iterrows():
        # fsq_category_labels: list of full-path strings
        # e.g. ["Food & Drink > Restaurant > Italian Restaurant", "Food & Drink > Restaurant"]
        # Longest = most specific; split on ">" and look up the leaf label.
        fclass = None
        labels = _na_to_none(r.get("fsq_category_labels"))
        if labels is None or not isinstance(labels, list):
            labels = []
        fclass = _fsq_resolve_fclass(labels)
        if not fclass:
            continue

        addr_parts = [
            _string_fsq(r.get("address")),
            _string_fsq(r.get("locality")),
            _string_fsq(r.get("postcode")),
        ]
        address = ", ".join(p for p in addr_parts if p and p != "None")

        lon_v = _na_to_none(r.get("longitude"))
        lat_v = _na_to_none(r.get("latitude"))
        if lon_v is None or lat_v is None:
            continue
        try:
            lon_f = float(lon_v)
            lat_f = float(lat_v)
        except (TypeError, ValueError):
            continue

        phone_s = _string_fsq(r.get("tel"))
        web_s = _string_fsq(r.get("website"))

        rows.append({
            "geometry":      Point(lon_f, lat_f),
            "fclass":        fclass,
            "name":          _na_to_none(r.get("name")),
            "osm_id":        None,
            "phone":         phone_s or None,
            "website":       web_s or None,
            "address":       address or None,
            "brand":         None,
            "opening_hours": None,
            "confidence":    None,
            "wikidata_id":   None,
            "wikipedia_url": None,
        })

    if not rows:
        if len(df) > 0:
            sample_labels = []
            for _, r in df.head(12).iterrows():
                lab = _na_to_none(r.get("fsq_category_labels"))
                if isinstance(lab, list) and lab:
                    sample_labels.append(lab)
            log.warning(
                "No Foursquare OS POIs after mapping (%d raw rows in bbox). "
                "Sample fsq_category_labels from first rows: %s — "
                "extend FSQ_TO_FCLASS / FSQ_FIRST_SEGMENT_TO_FCLASS if needed.",
                len(df),
                sample_labels[:5] if sample_labels else "(empty or null labels)",
            )
        else:
            log.warning(
                "No Foursquare OS POIs after filtering (0 rows in bbox / tiles query)."
            )
        return _empty_gdf()

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS_WGS84)
    gdf["source"] = "foursquare_os"
    gdf = _ensure_columns(gdf)
    log.info("Foursquare OS: %d rows", len(gdf))
    gdf.to_parquet(cache_file)
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# Step 2e: GeoNames
# Register at https://www.geonames.org/login
# Enable web services at https://www.geonames.org/manageaccount
# ─────────────────────────────────────────────────────────────────────────────
def fetch_geonames_pois(bbox):
    """
    Query GeoNames /searchJSON with a bounding box, paginating automatically.
    Docs: https://www.geonames.org/export/geonames-search.html
    """
    cache_file = CACHE_DIR / "geonames_pois.parquet"
    if cache_file.exists():
        log.info("Loading GeoNames POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    if not GEONAMES_USERNAME:
        log.warning("GEONAMES_USERNAME not set – skipping GeoNames source")
        return _empty_gdf()

    min_lon, min_lat, max_lon, max_lat = bbox
    log.info("Fetching GeoNames POIs...")

    all_rows: list[dict] = []
    for fcl in ("S", "L"):   # S = spots/buildings, L = parks/areas
        start_row = 0
        page_size  = 1000
        while True:
            params = {
                "north": max_lat, "south": min_lat,
                "east":  max_lon, "west":  min_lon,
                "featureClass": fcl,
                "maxRows":  page_size,
                "startRow": start_row,
                "style":    "FULL",
                "username": GEONAMES_USERNAME,
            }
            try:
                resp = requests.get(GEONAMES_URL, params=params, timeout=60)
                if resp.status_code == 401:
                    log.error(
                        "GeoNames 401 – web services not enabled for '%s'. "
                        "Go to https://www.geonames.org/manageaccount, "
                        "tick 'Free Web Services', click Update.",
                        GEONAMES_USERNAME,
                    )
                    return _empty_gdf()
                resp.raise_for_status()
                data = resp.json()
            except Exception as e:
                # Log the error but don't crash — move on to next feature class
                log.error(
                    "GeoNames request failed (fcl=%s, startRow=%d): %s",
                    fcl, start_row, e,
                )
                break

            geonames = data.get("geonames", [])
            if not geonames:
                break

            for g in geonames:
                fc     = g.get("fcode", "")
                fclass = GEONAMES_TO_FCLASS.get(fc)
                if not fclass:
                    continue
                try:
                    lat = float(g["lat"])
                    lon = float(g["lng"])
                except (KeyError, ValueError):
                    continue

                # Prefer Croatian-language alternate name when available
                name      = g.get("name", "")
                alt_names = g.get("alternateNames", [])
                for alt in alt_names:
                    if isinstance(alt, dict) and alt.get("lang") == "hr":
                        name = alt.get("name", name)
                        break

                wiki_url = None
                for alt in alt_names:
                    if isinstance(alt, dict) and alt.get("lang") == "link":
                        link = alt.get("name", "")
                        if "wikipedia" in link:
                            wiki_url = link
                        break

                all_rows.append({
                    "geometry":      Point(lon, lat),
                    "fclass":        fclass,
                    "name":          name or None,
                    "osm_id":        None,
                    "phone":         None,
                    "website":       None,
                    "address":       None,
                    "brand":         None,
                    "opening_hours": None,
                    "confidence":    None,
                    "wikidata_id":   None,
                    "wikipedia_url": wiki_url,
                })

            if len(geonames) < page_size:
                break   # last page
            start_row += page_size
            time.sleep(0.5)  # stay within 500 req/hr free tier

    if not all_rows:
        log.warning("No GeoNames POIs found")
        return _empty_gdf()

    gdf = gpd.GeoDataFrame(all_rows, geometry="geometry", crs=CRS_WGS84)
    gdf["source"] = "geonames"
    gdf = _ensure_columns(gdf)
    log.info("GeoNames: %d rows", len(gdf))
    gdf.to_parquet(cache_file)
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# Step 2f: Geoapify Places
# Register free at https://www.geoapify.com/ (3 000 credits/day)
# ─────────────────────────────────────────────────────────────────────────────
def fetch_geoapify_pois(bbox):
    """
    Query Geoapify Places API per category group.
    Docs: https://apidocs.geoapify.com/docs/places/
    """
    cache_file = CACHE_DIR / "geoapify_pois.parquet"
    if cache_file.exists():
        log.info("Loading Geoapify POIs from cache: %s", cache_file)
        return gpd.read_parquet(cache_file)

    if not GEOAPIFY_API_KEY:
        log.warning("GEOAPIFY_API_KEY not set – skipping Geoapify source")
        return _empty_gdf()

    min_lon, min_lat, max_lon, max_lat = bbox
    rect_filter = f"rect:{min_lon},{min_lat},{max_lon},{max_lat}"
    log.info("Fetching Geoapify Places (%d category group lines)...", len(GEOAPIFY_CATEGORIES))

    all_rows: list[dict] = []
    seen_ids: set[str]   = set()

    def _geoapify_tokens(cat_group: str) -> list[str]:
        return [t.strip() for t in cat_group.split(",") if t.strip()]

    geoapify_stop = False
    for cat_group in GEOAPIFY_CATEGORIES:
        if geoapify_stop:
            break
        for cat in _geoapify_tokens(cat_group):
            params = {
                "categories": cat,
                "filter":     rect_filter,
                "limit":      500,
                "apiKey":     GEOAPIFY_API_KEY,
            }
            try:
                resp = requests.get(GEOAPIFY_URL, params=params, timeout=60)
                if resp.status_code == 402:
                    log.warning("Geoapify daily credit limit reached – stopping")
                    geoapify_stop = True
                    break
                if resp.status_code == 400:
                    log.warning(
                        "Geoapify: unknown or invalid category %r — skipping (%s)",
                        cat,
                        (resp.text or "")[:200],
                    )
                    continue
                resp.raise_for_status()
                features = resp.json().get("features", [])
            except Exception as e:
                log.warning("Geoapify request failed for %r: %s", cat, e)
                continue

            for feat in features:
                props = feat.get("properties", {})
                place_id = props.get("place_id", "")
                if place_id and place_id in seen_ids:
                    continue
                if place_id:
                    seen_ids.add(place_id)

                cats = props.get("categories", [])
                fclass = None
                for c in sorted(cats, key=len, reverse=True):  # longest = most specific
                    fclass = GEOAPIFY_TO_FCLASS.get(c)
                    if fclass:
                        break
                if not fclass:
                    continue

                coords = feat.get("geometry", {}).get("coordinates", [])
                if len(coords) < 2:
                    continue

                address = ", ".join(filter(None, [
                    props.get("address_line1", ""),
                    props.get("address_line2", ""),
                ]))
                contact = props.get("contact") if isinstance(props.get("contact"), dict) else {}

                all_rows.append({
                    "geometry":      Point(coords[0], coords[1]),
                    "fclass":        fclass,
                    "name":          props.get("name") or None,
                    "osm_id":        str(props.get("osm_id", "") or "") or None,
                    "phone":         contact.get("phone"),
                    "website":       props.get("website") or None,
                    "address":       address or None,
                    "brand":         None,
                    "opening_hours": props.get("opening_hours") or None,
                    "confidence":    None,
                    "wikidata_id":   None,
                    "wikipedia_url": None,
                })

            time.sleep(0.2)

    if not all_rows:
        log.warning("No Geoapify POIs found")
        return _empty_gdf()

    gdf = gpd.GeoDataFrame(all_rows, geometry="geometry", crs=CRS_WGS84)
    gdf["source"] = "geoapify"
    gdf = _ensure_columns(gdf)
    log.info("Geoapify: %d rows", len(gdf))
    gdf.to_parquet(cache_file)
    return gdf


# ─────────────────────────────────────────────────────────────────────────────
# Deduplication
# ─────────────────────────────────────────────────────────────────────────────
def _names_similar(a, b, threshold: int = NAME_SIMILARITY_THRESHOLD) -> bool:
    """
    True when two name strings are fuzzy-similar above *threshold*.

    Uses token_set_ratio so that brand variants like "Konzum" / "Super Konzum"
    or "dm" / "dm drogerie markt" score 100 (full substring token overlap).
    Both-None means same unnamed place → True.  One-None-one-name → False.
    """
    a_null = a is None or (isinstance(a, float) and pd.isna(a))
    b_null = b is None or (isinstance(b, float) and pd.isna(b))
    if a_null and b_null:
        return True
    if a_null or b_null:
        return False
    return fuzz.token_set_ratio(str(a).lower(), str(b).lower()) >= threshold


def deduplicate(
    base_gdf: gpd.GeoDataFrame,
    new_gdf:  gpd.GeoDataFrame,
    label:    str = "",
) -> gpd.GeoDataFrame:
    """
    Merge new_gdf into base_gdf, discarding rows that are spatial + semantic
    duplicates of anything already in base.

    Duplicate criteria (either satisfies):
      • Same fclass (case-insensitive) AND within DEDUP_DISTANCE_M AND
        token_set_ratio >= NAME_SIMILARITY_THRESHOLD
      • Same fclass *family* AND within DEDUP_DISTANCE_M AND
        token_set_ratio >= NAME_FAMILY_SIMILARITY_THRESHOLD
    """
    if new_gdf is None or new_gdf.empty:
        return base_gdf
    if base_gdf is None or base_gdf.empty:
        return new_gdf.copy()

    log.info("Deduplicating %s against base (%d + %d)...", label, len(base_gdf), len(new_gdf))

    # Reset to contiguous 0-based indices so iloc lookups are always safe
    base_gdf = base_gdf.reset_index(drop=True)
    new_gdf  = new_gdf.reset_index(drop=True)

    base_m = base_gdf.to_crs(CRS_HTRS96).reset_index(drop=True)
    new_m  = new_gdf.to_crs(CRS_HTRS96).reset_index(drop=True)

    base_buf = base_m.copy()
    base_buf["geometry"] = base_buf.geometry.buffer(DEDUP_DISTANCE_M)

    # Join geometry only and carry integer positions as explicit columns. The
    # attributes are read back by position below: joining the full frames made
    # sjoin rename the shared columns to fclass_left/fclass_right, so
    # row.get("fclass") was always "" and NO cross-source duplicate was ever
    # found ("Overture: 0 duplicates" in every run).
    joined = gpd.sjoin(
        new_m[["geometry"]].reset_index().rename(columns={"index": "_new_idx"}),
        base_buf[["geometry"]].reset_index().rename(columns={"index": "_base_idx"}),
        how="left",
        predicate="within",
    )

    dup_new_indices: set[int] = set()
    for _, row in joined.iterrows():
        if pd.isna(row.get("_base_idx")):
            continue
        new_row   = new_gdf.iloc[int(row["_new_idx"])]
        base_row  = base_gdf.iloc[int(row["_base_idx"])]
        fc_new    = str(new_row.get("fclass", "")).lower()
        fc_base   = str(base_row.get("fclass", "")).lower()
        exact_fc  = fc_new == fc_base
        family_fc = _same_family(fc_new, fc_base)
        if not (exact_fc or family_fc):
            continue
        threshold = NAME_SIMILARITY_THRESHOLD if exact_fc else NAME_FAMILY_SIMILARITY_THRESHOLD
        if _names_similar(new_row.get("name"), base_row.get("name"), threshold):
            dup_new_indices.add(int(row["_new_idx"]))

    new_unique = new_gdf.loc[~new_gdf.index.isin(dup_new_indices)]
    dupes = len(new_gdf) - len(new_unique)
    log.info("  %s: %d duplicates, %d new records added", label, dupes, len(new_unique))

    return pd.concat([base_gdf, new_unique], ignore_index=True)


def _row_completeness(row) -> int:
    """Count non-null informative fields; used to pick the best row in a duplicate group."""
    return sum(
        1 for col in ("name", "phone", "website", "address", "brand", "opening_hours")
        if row.get(col) is not None and str(row.get(col, "")).strip()
    )


def self_deduplicate(
    gdf: gpd.GeoDataFrame,
    label: str = "",
    distance_m: float | None = None,
) -> gpd.GeoDataFrame:
    """
    Remove spatial + semantic duplicates *within* a single GeoDataFrame.

    This handles cases where the same data source provides the same physical
    place twice (e.g. OSM node + OSM way centroid, or two nearby Konzum /
    Super Konzum nodes).  When a group of duplicates is found, the row with
    the most non-null fields is kept; ties break on lower original index.

    Duplicate criteria:
      • Same fclass OR same fclass family
      • Within *distance_m* metres  (default: DEDUP_SELF_DISTANCE_M)
      • token_set_ratio >= NAME_SIMILARITY_THRESHOLD  (or NAME_FAMILY_SIMILARITY_THRESHOLD
        for cross-family matches)
    """
    if gdf is None or len(gdf) < 2:
        return gdf

    radius = distance_m if distance_m is not None else DEDUP_SELF_DISTANCE_M
    log.info("Self-deduplicating %s (%d rows, radius=%dm)...", label, len(gdf), int(radius))
    gdf = gdf.reset_index(drop=True)
    gdf_m = gdf.to_crs(CRS_HTRS96).reset_index(drop=True)

    # Build buffers and self-join to find candidate pairs
    buf = gdf_m.copy()
    buf["geometry"] = buf.geometry.buffer(radius)

    joined = gpd.sjoin(
        gdf_m.reset_index().rename(columns={"index": "_idx_a"}),
        buf.reset_index().rename(columns={"index": "_idx_b"}),
        how="inner",
        predicate="within",
    )

    # Union-Find helpers
    parent = list(range(len(gdf)))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(x: int, y: int) -> None:
        px, py = _find(x), _find(y)
        if px != py:
            parent[px] = py

    for _, row in joined.iterrows():
        i = int(row["_idx_a"])
        j = int(row["_idx_b"])
        if i >= j:          # skip self-matches and mirror pairs
            continue
        fc_i     = str(gdf.at[i, "fclass"]).lower() if gdf.at[i, "fclass"] else ""
        fc_j     = str(gdf.at[j, "fclass"]).lower() if gdf.at[j, "fclass"] else ""
        exact_fc = fc_i == fc_j
        fam_fc   = _same_family(fc_i, fc_j)
        if not (exact_fc or fam_fc):
            continue
        threshold = NAME_SIMILARITY_THRESHOLD if exact_fc else NAME_FAMILY_SIMILARITY_THRESHOLD
        if _names_similar(gdf.at[i, "name"], gdf.at[j, "name"], threshold):
            _union(i, j)

    # Collect groups and keep the most-complete representative
    groups: dict[int, list[int]] = {}
    for i in range(len(gdf)):
        root = _find(i)
        groups.setdefault(root, []).append(i)

    keep: list[int] = []
    for members in groups.values():
        if len(members) == 1:
            keep.append(members[0])
        else:
            best = max(members, key=lambda idx: (_row_completeness(gdf.iloc[idx]), -idx))
            keep.append(best)

    keep.sort()
    result = gdf.loc[keep].reset_index(drop=True)
    removed = len(gdf) - len(result)
    if removed:
        log.info("  %s self-dedup: removed %d duplicates, kept %d", label, removed, len(result))
    else:
        log.info("  %s self-dedup: no duplicates found", label)
    return result


def final_dedup(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """
    One last self-deduplication pass over the fully merged dataset.
    Uses DEDUP_DISTANCE_M (50 m) so cross-source near-duplicates that slipped
    through the incremental merge are also caught.
    """
    log.info("Running final global deduplication pass (%d rows)...", len(gdf))
    return self_deduplicate(gdf, label="final merged dataset", distance_m=DEDUP_DISTANCE_M)


# ─────────────────────────────────────────────────────────────────────────────
# Write to database  (schema unchanged)
# ─────────────────────────────────────────────────────────────────────────────
POI_TABLE_COLUMNS = (
    "geom", "fclass", "name", "source", "osm_id", "phone", "website",
    "address", "brand", "opening_hours", "confidence", "wikidata_id", "wikipedia_url",
)

# A refresh may not shrink a source below this share of what the table holds
# now. A failed download does not raise — the fetch logs an error and returns
# an empty frame (the Overpass 406 did exactly that) — so without this check
# a broken run would replace 17 000 OSM rows with none and commit.
MIN_SOURCE_RATIO = 0.5


class RefreshRejected(RuntimeError):
    """The new data failed a sanity check; the table was left untouched."""


def _check_against_current(cur, table: str, new_by_source: dict, min_ratio: float) -> None:
    cur.execute(f'SELECT source, count(*) FROM public."{table}" GROUP BY source')
    current = {src: cnt for src, cnt in cur.fetchall()}
    if not current or min_ratio <= 0:
        return
    problems = []
    for src, old in sorted(current.items()):
        new = new_by_source.get(src, 0)
        if old > 0 and new < old * min_ratio:
            problems.append(f"{src}: {old} → {new}")
    if problems:
        raise RefreshRejected(
            "New data is much smaller than the current table for: " + "; ".join(problems)
            + f". A download probably failed or the source was skipped. Nothing was changed. "
              f"If this is intended, rerun with --min-source-ratio 0."
        )


def write_to_db(gdf: gpd.GeoDataFrame, table: str = "POI_fresh",
                min_source_ratio: float = MIN_SOURCE_RATIO):
    """
    Replace the contents of `table` with `gdf` in ONE transaction.

    DELETE + INSERT + index + row-count check commit together or not at all:
    any error rolls back and the table keeps its previous rows. Readers (the
    app) keep seeing the old rows until the commit — DELETE, unlike DROP or
    TRUNCATE, does not lock them out.

    The default target is the LIVE table the app scores from (16
    configurations read it). Pass another name (e.g. POI_fresh_new) to stage
    a refresh for review; the table is created if it does not exist.
    """
    if not table.replace("_", "").isalnum():
        raise ValueError(f"Invalid table name: {table!r}")
    gdf = gdf.to_crs(CRS_HTRS96)

    # Build every row before touching the database, so a bad value fails here.
    rows = []
    for _, row in gdf.iterrows():
        geom_wkt = row.geometry.wkt if row.geometry is not None else None
        if not geom_wkt:
            continue
        rows.append((
            geom_wkt,
            _trunc(row.get("fclass"), 80),
            _trunc(row.get("name"), 254),
            _trunc(row.get("source"), 20),
            _trunc(row.get("osm_id"), 80),
            _trunc(row.get("phone"), 120),
            _trunc(row.get("website"), 254),
            _trunc(row.get("address"), 254),
            _trunc(row.get("brand"), 144),
            _trunc(row.get("opening_hours"), 254),
            row.get("confidence") if pd.notna(row.get("confidence")) else None,
            _trunc(row.get("wikidata_id"), 20),
            _trunc(row.get("wikipedia_url"), 254),
        ))
    new_by_source: dict[str, int] = {}
    for r in rows:
        new_by_source[r[3]] = new_by_source.get(r[3], 0) + 1
    log.info("Replacing contents of %s with %d rows (one transaction)...", table, len(rows))

    idx = table.lower()
    conn = get_db_connection()
    try:
        with conn:                       # commit on success, ROLLBACK on any exception
            with conn.cursor() as cur:
                cur.execute(f"""
                    CREATE TABLE IF NOT EXISTS public."{table}" (
                        id_0          SERIAL PRIMARY KEY,
                        geom          geometry(Point, 3765) NOT NULL,
                        fclass        varchar(80)  NOT NULL,
                        name          varchar(254),
                        source        varchar(20),
                        osm_id        varchar(80),
                        phone         varchar(120),
                        website       varchar(254),
                        address       varchar(254),
                        brand         varchar(144),
                        opening_hours varchar(254),
                        confidence    numeric,
                        wikidata_id   varchar(20),
                        wikipedia_url varchar(254)
                    )
                """)
                cur.execute(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND table_name = %s", (table,)
                )
                missing = set(POI_TABLE_COLUMNS) - {r[0] for r in cur.fetchall()}
                if missing:
                    raise RefreshRejected(f'{table} is missing columns {sorted(missing)}; nothing was changed')

                _check_against_current(cur, table, new_by_source, min_source_ratio)

                cur.execute(f'DELETE FROM public."{table}"')
                log.info("  deleted %d old rows (not committed yet)", cur.rowcount)

                psycopg2.extras.execute_values(
                    cur,
                    f'INSERT INTO public."{table}" ({", ".join(POI_TABLE_COLUMNS)}) VALUES %s',
                    rows,
                    template="(ST_SetSRID(ST_GeomFromText(%s), 3765), "
                             "%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    page_size=1000,
                )

                cur.execute(f'CREATE INDEX IF NOT EXISTS idx_{idx}_geom   ON public."{table}" USING GIST (geom)')
                cur.execute(f'CREATE INDEX IF NOT EXISTS idx_{idx}_fclass ON public."{table}" (LOWER(fclass))')
                cur.execute(f'CREATE INDEX IF NOT EXISTS idx_{idx}_source ON public."{table}" (source)')

                cur.execute(f'SELECT count(*) FROM public."{table}"')
                written = cur.fetchone()[0]
                if written != len(rows):
                    raise RuntimeError(f"{table}: expected {len(rows)} rows, found {written} — rolling back")
        log.info("%s: %d rows committed", table, written)
    except Exception:
        log.error("Write to %s failed — transaction rolled back, previous rows are intact", table)
        raise
    finally:
        conn.close()

    # Fresh planner statistics (outside the transaction; harmless if it fails).
    try:
        conn = get_db_connection()
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(f'ANALYZE public."{table}"')
        conn.close()
    except Exception as e:
        log.warning("ANALYZE %s failed: %s", table, e)

    engine = get_db_engine()
    with engine.connect() as conn:
        result = conn.execute(text(f"""
            SELECT source, count(*) AS rows, count(DISTINCT fclass) AS fclasses
            FROM public."{table}"
            GROUP BY source ORDER BY source
        """))
        log.info("─── Summary by source ───")
        for row in result:
            log.info("  %-14s  %6d rows  %3d fclasses", row[0], row[1], row[2])

        result = conn.execute(text(f"""
            SELECT fclass, count(*) AS cnt
            FROM public."{table}"
            GROUP BY fclass ORDER BY cnt DESC LIMIT 20
        """))
        log.info("─── Top 20 fclass values ───")
        for row in result:
            log.info("  %-25s %d", row[0], row[1])


def delete_downloads(sources: list[str]) -> None:
    """
    Remove the downloaded parquet files of `sources` from CACHE_DIR. Called only
    after the data is committed — the database is then the copy, and a stale
    cache would otherwise be imported again on the next run without --force.
    Foursquare tiles (FSQ_OS_TILES) are inputs the pipeline reads, not
    downloads it makes, and are left alone.
    """
    for src in sources:
        f = CACHE_DIR / f"{src}_pois.parquet"
        if f.exists():
            f.unlink()
            log.info("Deleted download %s", f)
    if (("geoapify" in sources and not GEOAPIFY_API_KEY)
            or ("geonames" in sources and not GEONAMES_USERNAME)):
        log.warning("Geoapify/GeoNames were imported from cache without an API key; "
                    "the next run cannot download them again until the key is set.")


def _trunc(val, max_len: int) -> str | None:
    if val is None or (isinstance(val, float) and np.isnan(val)):
        return None
    s = str(val).strip()
    return s[:max_len] if s else None


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────
ALL_SOURCES = ["osm", "overture", "foursquare_os", "geonames", "geoapify", "wikidata"]

FETCH_FN = {
    "osm":           lambda boundary_geom, bbox: fetch_osm_pois(boundary_geom),
    "overture":      lambda boundary_geom, bbox: fetch_overture_pois(bbox),
    "foursquare_os": lambda boundary_geom, bbox: fetch_foursquare_os_pois(bbox),
    "geonames":      lambda boundary_geom, bbox: fetch_geonames_pois(bbox),
    "geoapify":      lambda boundary_geom, bbox: fetch_geoapify_pois(bbox),
    "wikidata":      lambda boundary_geom, bbox: fetch_wikidata_pois(bbox),
}


def build_merged(active: list[str], parallel: bool = False) -> gpd.GeoDataFrame:
    """
    Fetch the active sources (or read them from CACHE_DIR), clip them to the
    Zagreb boundary and merge them with the same dedup rules as a real import.
    Writes nothing — `main` writes the result, `compare_poi_fresh.py` diffs it
    against the live table.
    """
    # 1. Boundary
    bbox, boundary_geom = fetch_boundary()
    boundary_gdf = gpd.GeoDataFrame(geometry=[boundary_geom], crs=CRS_WGS84)

    def clip_to_boundary(gdf: gpd.GeoDataFrame, label: str) -> gpd.GeoDataFrame:
        if gdf.empty:
            return gdf
        clipped = gpd.clip(gdf, boundary_gdf)
        log.info("%s after boundary clip: %d rows", label, len(clipped))
        return clipped

    # 2. Fetch
    results: dict[str, gpd.GeoDataFrame] = {}

    if parallel:
        log.info("Fetching sources in parallel...")
        with ThreadPoolExecutor(max_workers=len(active)) as pool:
            futures = {
                pool.submit(FETCH_FN[src], boundary_geom, bbox): src
                for src in active
            }
            for fut in as_completed(futures):
                src = futures[fut]
                try:
                    results[src] = fut.result()
                except Exception as e:
                    log.error("Source '%s' raised: %s", src, e)
                    results[src] = _empty_gdf()
    else:
        for src in active:
            try:
                results[src] = FETCH_FN[src](boundary_geom, bbox)
            except Exception as e:
                log.error("Source '%s' raised: %s", src, e)
                results[src] = _empty_gdf()

    # 3. Merge in priority order; clip non-OSM sources to exact boundary
    merged = _empty_gdf()
    for src in ALL_SOURCES:
        if src not in results:
            continue
        gdf = results[src]
        if src != "osm":
            gdf = clip_to_boundary(gdf, src.capitalize())
        # ── within-source deduplication ──────────────────────────────────────
        # Removes cases like two OSM nodes for the same store (different osm_ids),
        # or two nearby Foursquare entries for the same chain branch.
        gdf = self_deduplicate(gdf, label=src)
        # ── merge into growing base ───────────────────────────────────────────
        if src == "osm" and not gdf.empty:
            merged = gdf   # OSM is the authoritative base
        else:
            merged = deduplicate(merged, gdf, label=src.capitalize())

    if merged.empty:
        return merged

    merged = merged[merged["fclass"].notna() & (merged["fclass"] != "")]
    log.info("Pre-final-dedup total: %d POIs", len(merged))

    # 4. Final global dedup pass (catches any remaining cross-source near-dupes)
    merged = final_dedup(merged)
    log.info("Total merged POIs after final dedup: %d", len(merged))
    return merged


def main():
    parser = argparse.ArgumentParser(description="DreamDwell POI Pipeline v2")
    parser.add_argument("--force",    action="store_true", help="Clear cache and re-download everything")
    parser.add_argument("--parallel", action="store_true", help="Fetch all sources concurrently")
    parser.add_argument("--skip-osm",        dest="skip", action="append_const", const="osm")
    parser.add_argument("--skip-overture",   dest="skip", action="append_const", const="overture")
    parser.add_argument("--skip-wikidata",   dest="skip", action="append_const", const="wikidata")
    parser.add_argument("--skip-foursquare", dest="skip", action="append_const", const="foursquare_os")
    parser.add_argument("--skip-geonames",   dest="skip", action="append_const", const="geonames")
    parser.add_argument("--skip-geoapify",   dest="skip", action="append_const", const="geoapify")
    parser.add_argument("--only", nargs="+", metavar="SOURCE",
                        help=f"Run only listed sources. Choices: {ALL_SOURCES}")
    parser.add_argument("--table", default="POI_fresh",
                        help="Target table (default: the LIVE POI_fresh). Its contents are replaced "
                             "in one transaction; use e.g. POI_fresh_new to stage a refresh for review.")
    parser.add_argument("--cache-dir",
                        help="Read/write downloads here instead of _poi_cache — e.g. _poi_cache_compare "
                             "to import exactly what compare_poi_fresh.py reviewed")
    parser.add_argument("--keep-downloads", action="store_true",
                        help="Keep the downloaded parquet files after a successful import "
                             "(default: delete them once the data is committed)")
    parser.add_argument("--min-source-ratio", type=float, default=MIN_SOURCE_RATIO,
                        help="Abort unless every source already in the table keeps at least this "
                             f"share of its rows (default {MIN_SOURCE_RATIO}; 0 disables)")
    args = parser.parse_args()

    global CACHE_DIR
    if args.cache_dir:
        # Relative to this script, like the default _poi_cache — otherwise the
        # same command run from Proj/ reads an empty folder and downloads again.
        CACHE_DIR = Path(args.cache_dir)
        if not CACHE_DIR.is_absolute():
            CACHE_DIR = Path(__file__).parent / CACHE_DIR
        CACHE_DIR.mkdir(exist_ok=True)

    if args.force:
        log.info("Force mode: clearing cache...")
        for f in CACHE_DIR.glob("*.parquet"):
            f.unlink()

    skip   = set(args.skip or [])
    active = (
        [s for s in ALL_SOURCES if s in args.only]
        if args.only
        else [s for s in ALL_SOURCES if s not in skip]
    )
    log.info("Active sources: %s", active)

    merged = build_merged(active, parallel=args.parallel)
    if merged.empty:
        log.error("No POI data collected from any source. Aborting.")
        sys.exit(1)

    # 5. Write — one transaction; on any failure nothing changes and the
    #    downloads stay on disk so the run can be repeated without fetching again.
    try:
        write_to_db(merged, table=args.table, min_source_ratio=args.min_source_ratio)
    except RefreshRejected as e:
        log.error("%s", e)
        sys.exit(3)

    # 6. The data is in the database now; the downloads are no longer needed.
    if not args.keep_downloads:
        delete_downloads(active)
    log.info("Done!")


if __name__ == "__main__":
    main()