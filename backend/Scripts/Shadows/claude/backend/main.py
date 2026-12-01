"""
Zagreb Solar Insolation API  v3
================================
FastAPI backend:
  GET  /api/buildings     fetch OSM buildings + insolation for bbox
  POST /api/insolation    compute insolation for uploaded GeoJSON
  GET  /api/sun-position  sun azimuth/elevation for a datetime
  GET  /api/debug-shadow  test shadow calc between two buildings

Run:
    pip install fastapi uvicorn pvlib requests pandas numpy
    uvicorn main:app --reload --port 8000
"""

import math, json, logging, os
from datetime import datetime, timezone, date
from typing import Optional
from functools import lru_cache

import requests, numpy as np, pandas as pd, pvlib
from pvlib.location import Location
from fastapi import FastAPI, Query, HTTPException, Body, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from fastapi.exceptions import RequestValidationError

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

app = FastAPI(title="Zagreb Solar API", version="3.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    import traceback
    tb = traceback.format_exc()
    log.error(f"Unhandled exception: {exc}\n{tb}")
    return JSONResponse(status_code=500, content={"detail": str(exc), "traceback": tb})

_HERE = os.path.abspath(os.path.dirname(__file__) or ".")
FRONTEND_DIR = os.path.abspath(os.path.join(_HERE, "..", "frontend"))
if os.path.isdir(FRONTEND_DIR):
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

@app.get("/")
def root():
    idx = os.path.join(FRONTEND_DIR, "index.html")
    return FileResponse(idx) if os.path.isfile(idx) else {"status": "API running", "frontend": "not found"}


# ── Constants ──────────────────────────────────────────────────────────────────
ZAGREB_LAT, ZAGREB_LON, ZAGREB_ALT = 45.815, 15.982, 122

SOLAR_DATES = {
    "spring_equinox":  date(2024,  3, 21),
    "summer_solstice": date(2024,  6, 21),
    "autumn_equinox":  date(2024,  9, 21),
    "winter_solstice": date(2024, 12, 21),
}

DEFAULT_BBOX = {"south": 45.77, "west": 15.90, "north": 45.85, "east": 16.05}
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
PVGIS_URL    = "https://re.jrc.ec.europa.eu/api/v5_2/seriescalc"


# ══════════════════════════════════════════════════════════════════════════════
#  Geometry helpers
# ══════════════════════════════════════════════════════════════════════════════

def _centroid_2d(coords):
    """Centroid of a ring, ignoring Z if present."""
    lons = [c[0] for c in coords]
    lats = [c[1] for c in coords]
    return sum(lons)/len(lons), sum(lats)/len(lats)

def _strip_z(coords):
    """Drop Z from [lon, lat, Z?] coords."""
    return [[c[0], c[1]] for c in coords]

def _polygon_area_m2(coords):
    """Area in m² — accepts 2D or 3D coordinates, always ignores Z."""
    if len(coords) < 3:
        return 0.0
    try:
        lat0 = sum(c[1] for c in coords) / len(coords)
        cos_lat = math.cos(math.radians(lat0))
        mx = [(c[0]*111320*cos_lat, c[1]*111320) for c in coords]
        n, area = len(mx), 0.0
        for i in range(n):
            j = (i+1) % n
            area += mx[i][0]*mx[j][1] - mx[j][0]*mx[i][1]
        return abs(area)/2.0
    except Exception:
        return 0.0

# Typical storey heights by building type (metres)
BUILDING_TYPE_HEIGHTS = {
    "house":        6.0,   "detached":     6.0,   "semidetached_house": 6.0,
    "bungalow":     3.5,   "cabin":        4.0,   "shed":       3.0,
    "garage":       3.0,   "garages":      3.0,   "carport":    3.0,
    "church":      12.0,   "cathedral":   20.0,   "chapel":     8.0,
    "hospital":    15.0,   "school":       9.0,   "university": 12.0,
    "apartments":  18.0,   "residential": 12.0,   "retail":      6.0,
    "commercial":  12.0,   "office":      15.0,   "industrial":  8.0,
    "warehouse":    8.0,   "supermarket":  6.0,   "yes":        10.0,
}

def _parse_height_tags(tags):
    if "height" in tags:
        try: return float(str(tags["height"]).replace("m","").strip())
        except: pass
    if "building:levels" in tags:
        try: return float(tags["building:levels"]) * 3.2
        except: pass
    if "levels" in tags:
        try: return float(tags["levels"]) * 3.2
        except: pass
    btype = tags.get("building", "yes")
    return BUILDING_TYPE_HEIGHTS.get(btype, 10.0)

def _lon_lat_to_m(lon, lat, origin_lon, origin_lat):
    cos_lat = math.cos(math.radians(origin_lat))
    return (lon - origin_lon)*111320*cos_lat, (lat - origin_lat)*111320

def _bbox_m(coords_2d, origin_lon, origin_lat):
    pts = [_lon_lat_to_m(c[0], c[1], origin_lon, origin_lat) for c in coords_2d]
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


# ══════════════════════════════════════════════════════════════════════════════
#  Your GeoJSON format parser
#  Each feature is a 3-D MultiPolygon where polygons = building faces (walls+roof)
#  We identify the roof = polygon whose vertices all share the highest Z (Z_Max)
#  Height = Z_Max - Z_Min  (already in the properties)
# ══════════════════════════════════════════════════════════════════════════════

def _extract_roof_footprint(geom: dict, props: dict):
    """
    Given a 3-D MultiPolygon building geometry (walls + roof faces),
    return (roof_ring_2d, height_m).

    Strategy:
      1. Use Z_Max and Z_Min from properties if available → height = Z_Max - Z_Min
      2. Find the polygon face whose average Z is highest → that is the roof
      3. Strip Z and return the 2-D ring
    """
    gtype = geom.get("type", "")
    polys = []

    if gtype == "Polygon":
        polys = [geom["coordinates"][0]]
    elif gtype == "MultiPolygon":
        polys = [mp[0] for mp in geom["coordinates"]]
    else:
        return None, None

    # Height from properties
    h = None
    z_max = props.get("Z_Max") or props.get("z_max") or props.get("ZMAX")
    z_min = props.get("Z_Min") or props.get("z_min") or props.get("ZMIN")
    if z_max is not None and z_min is not None:
        try:
            h = float(z_max) - float(z_min)
        except: pass
    if h is None or h <= 0:
        # Try common property names
        for key in ("height","Height","HEIGHT","building_height","maxheight","render_height"):
            val = props.get(key)
            if val is not None:
                try: h = float(str(val).replace("m","").strip()); break
                except: pass
    if h is None:
        for key in ("levels","building:levels","floors","num_floors","Floors"):
            val = props.get(key)
            if val is not None:
                try: h = float(val)*3.0; break
                except: pass
    if h is None or h <= 0.5:
        h = 9.0  # fallback

    # Find roof polygon = face with highest mean Z
    best_ring, best_z = None, -1e9
    for ring in polys:
        zs = [c[2] if len(c) > 2 else 0 for c in ring]
        mean_z = sum(zs)/len(zs) if zs else 0
        area = _polygon_area_m2(_strip_z(ring))
        # Roof = highest Z AND reasonably large area (walls are thin rectangles)
        # Use a combined score: mean_z + area bonus so tiny high walls lose
        score = mean_z + area * 0.1
        if score > best_z and area > 1.0:
            best_z = score
            best_ring = ring

    if best_ring is None:
        # Fallback: largest polygon
        best_ring = max(polys, key=lambda r: _polygon_area_m2(_strip_z(r)))

    return _strip_z(best_ring), h


def normalise_feature(f, idx):
    """Convert any building feature to a standard flat 2-D Polygon with height."""
    try:
        geom  = f.get("geometry", {})
        props = dict(f.get("properties") or {})

        ring_2d, h = _extract_roof_footprint(geom, props)
        if ring_2d is None or len(ring_2d) < 3:
            log.debug(f"Feature {idx}: no valid ring (ring={ring_2d})")
            return None

        # Ensure 2D — strip any remaining Z
        ring_2d = [[c[0], c[1]] for c in ring_2d]

        # Close ring
        if ring_2d[0] != ring_2d[-1]:
            ring_2d.append(ring_2d[0])

        # Sanity check: must have real area
        area = _polygon_area_m2(ring_2d)
        if area < 0.5:
            log.debug(f"Feature {idx}: area too small ({area:.2f} m²)")
            return None

        props["height"]        = round(h, 2)
        props["area_m2"]       = round(area, 1)
        props["building_type"] = props.get("building_type") or props.get("building") or "building"
        props.setdefault("name", "")

        fid = f.get("id") or props.get("osm_id") or idx
        return {
            "type":       "Feature",
            "id":         fid,
            "geometry":   {"type": "Polygon", "coordinates": [ring_2d]},
            "properties": props,
        }
    except Exception as e:
        log.warning(f"normalise_feature({idx}): {e}")
        return None


# ══════════════════════════════════════════════════════════════════════════════
#  OSM / Overpass
# ══════════════════════════════════════════════════════════════════════════════

def fetch_buildings_osm(south, west, north, east):
    query = f"[out:json][timeout:120];\n(way[\"building\"]({south},{west},{north},{east}););\nout geom;"
    resp = requests.post(OVERPASS_URL, data={"data": query}, timeout=150)
    resp.raise_for_status()
    features = []
    for el in resp.json().get("elements", []):
        if el["type"] != "way": continue
        geom = el.get("geometry", [])
        if len(geom) < 3: continue
        coords = [[pt["lon"], pt["lat"]] for pt in geom]
        if coords[0] != coords[-1]: coords.append(coords[0])
        tags = el.get("tags", {})
        h = _parse_height_tags(tags)
        features.append({
            "type": "Feature", "id": el["id"],
            "geometry": {"type": "Polygon", "coordinates": [coords]},
            "properties": {
                "osm_id": el["id"], "height": h,
                "area_m2": round(_polygon_area_m2(coords), 1),
                "name": tags.get("name",""), "building_type": tags.get("building","yes"),
                "height_source": "tag" if ("height" in tags or "building:levels" in tags) else "default",
            },
        })
    return {"type": "FeatureCollection", "features": features}


# ══════════════════════════════════════════════════════════════════════════════
#  PVGIS
# ══════════════════════════════════════════════════════════════════════════════

@lru_cache(maxsize=16)
def _pvgis_raw(lat, lon, year=2020):
    params = {"lat":lat,"lon":lon,"startyear":year,"endyear":year,"outputformat":"json","browser":0}
    resp = requests.get(PVGIS_URL, params=params, timeout=60)
    resp.raise_for_status()
    return resp.text

def _pvgis_df(lat, lon):
    txt = _pvgis_raw(lat, lon)
    data = json.loads(txt)
    df = pd.DataFrame(data["outputs"]["hourly"])
    df["dt"] = pd.to_datetime(df["time"], format="%Y%m%d:%H%M", utc=True)
    return df.set_index("dt").rename(columns={"G(h)":"ghi","Gb(h)":"dni_h","Gd(h)":"dhi"})

def _get_pvgis(use_pvgis, south, west, north, east):
    if not use_pvgis: return None
    try:
        return _pvgis_df(round((south+north)/2,4), round((west+east)/2,4))
    except Exception as e:
        log.warning(f"PVGIS failed: {e}"); return None

def _ghi_series(lat, lon, d, pvgis, times):
    if pvgis is not None:
        mask = (pvgis.index.month==d.month)&(pvgis.index.day==d.day)
        day = pvgis[mask]
        if len(day) >= 12:
            return day["ghi"].reindex(times, method="nearest", tolerance="2h").fillna(0)
    loc = Location(lat, lon, altitude=ZAGREB_ALT, tz="UTC")
    return loc.get_clearsky(times, model="ineichen")["ghi"]


# ══════════════════════════════════════════════════════════════════════════════
#  Shadow casting  — corrected vector geometry
# ══════════════════════════════════════════════════════════════════════════════

def _make_neighbour_index(features, origin_lon, origin_lat):
    """
    For each feature return (cx_m, cy_m, height, half_width_m, half_depth_m)
    in local metre coordinates centred on origin.
    """
    index = []
    for f in features:
        ring = f["geometry"]["coordinates"][0]
        lon, lat = _centroid_2d(ring)
        cx, cy = _lon_lat_to_m(lon, lat, origin_lon, origin_lat)
        h = f["properties"].get("height", 9.0)
        x0,y0,x1,y1 = _bbox_m(ring, origin_lon, origin_lat)
        hw = (x1-x0)/2 + 0.5   # half-width in x (metres) + small margin
        hd = (y1-y0)/2 + 0.5   # half-depth in y
        index.append((cx, cy, h, hw, hd))
    return index


def _compute_daily_insolation(
    target_lon, target_lat, target_h,
    target_date,
    neighbour_index,   # list of (cx,cy,n_h,hw,hd) relative to target
    pvgis,
):
    """
    Sum hourly GHI for every hour where the target roof is NOT shadowed.

    Shadow model (correct geometry):
      Sun is at azimuth A, elevation E.
      A neighbour at local position (cx,cy) relative to target casts a shadow.
      The shadow falls in direction opposite to the sun:
        shadow_dir = (-sin(A), -cos(A))   [x=east, y=north]
      Shadow tip distance from neighbour top:
        L = (n_h - target_h) / tan(E)     [only if n_h > target_h]
      The shadow rectangle:
        origin: neighbour centre (cx, cy)
        extends: L metres in shadow_dir
        width:   footprint of neighbour projected perpendicularly

      The target is at (0,0) in local coords.
      It is shadowed if its projection onto [neighbour → tip] is in [0, L]
      AND its perpendicular offset is within the shadow half-width.
    """
    loc = Location(target_lat, target_lon, altitude=ZAGREB_ALT, tz="UTC")
    times = pd.date_range(
        datetime(target_date.year, target_date.month, target_date.day, 0, tzinfo=timezone.utc),
        periods=24, freq="1h")
    solpos = loc.get_solarposition(times)
    ghi_s  = _ghi_series(target_lat, target_lon, target_date, pvgis, times)

    total_wh      = 0.0
    hours_sun     = 0     # unblocked daylight hours
    hours_blocked = 0     # shadowed daylight hours
    hours_daylight= 0     # total hours sun is above horizon with GHI > 0

    for i in range(24):
        ghi = float(ghi_s.iloc[i])
        el  = float(solpos["elevation"].iloc[i])
        az  = float(solpos["azimuth"].iloc[i])

        if ghi <= 0 or el <= 1.0:
            continue   # night or sun below horizon

        hours_daylight += 1
        el_rad = math.radians(el)
        az_rad = math.radians(az)

        sdx = -math.sin(az_rad)
        sdy = -math.cos(az_rad)

        shadowed = False
        for (cx, cy, n_h, hw, hd) in neighbour_index:
            eff_h = n_h - target_h
            if eff_h < -1.0: continue
            eff_h_clamped = max(eff_h, 0.5)
            shadow_len = eff_h_clamped / math.tan(el_rad)

            vx = -cx
            vy = -cy
            along = vx * sdx + vy * sdy
            if along < 0 or along > shadow_len:
                continue
            perp = abs(vx * sdy - vy * sdx)
            perp_dir_x =  sdy
            perp_dir_y = -sdx
            shadow_hw = abs(hw * perp_dir_x) + abs(hd * perp_dir_y) + 0.5
            if perp <= shadow_hw:
                shadowed = True
                break

        if not shadowed:
            total_wh  += ghi
            hours_sun += 1
        else:
            hours_blocked += 1

    return total_wh, hours_sun, hours_daylight


# ══════════════════════════════════════════════════════════════════════════════
#  Per-building enrichment
# ══════════════════════════════════════════════════════════════════════════════

def enrich_features(features, pvgis, shadow_radius=80.0):
    if not features: return []

    # Use centre of dataset as coordinate origin
    all_lons, all_lats = [], []
    for f in features:
        lon, lat = _centroid_2d(f["geometry"]["coordinates"][0])
        all_lons.append(lon); all_lats.append(lat)
    origin_lon = sum(all_lons)/len(all_lons)
    origin_lat = sum(all_lats)/len(all_lats)

    full_idx = _make_neighbour_index(features, origin_lon, origin_lat)

    enriched, shadow_counts = [], []
    for i, f in enumerate(features):
        try:
            ring = f["geometry"]["coordinates"][0]
            lon, lat = _centroid_2d(ring)
            h = f["properties"].get("height", 9.0)
            tx, ty = _lon_lat_to_m(lon, lat, origin_lon, origin_lat)

            # Local neighbour index: translate to be relative to THIS target
            local_idx = []
            for j,(cx,cy,nh,hw,hd) in enumerate(full_idx):
                if j == i: continue
                dx, dy = cx-tx, cy-ty
                if math.sqrt(dx*dx+dy*dy) <= shadow_radius:
                    local_idx.append((dx, dy, nh, hw, hd))

            props = f["properties"].copy()
            insolation = {}
            sun_hours  = {}
            daylight_hours = {}
            for key, d in SOLAR_DATES.items():
                wh, h_sun, h_day = _compute_daily_insolation(lon, lat, h, d, local_idx, pvgis)
                insolation[key]      = round(wh, 1)
                sun_hours[key]       = h_sun
                daylight_hours[key]  = h_day

            props["insolation"]       = insolation
            props["sun_hours"]        = sun_hours       # unblocked hours per date
            props["daylight_hours"]   = daylight_hours  # total daylight hours per date
            props["neighbours_checked"] = len(local_idx)
            vals = list(insolation.values())
            props["insolation_annual_avg"] = round(sum(vals)/len(vals), 1)
            props["insolation_annual_sum"] = round(sum(vals), 1)
            shadow_counts.append(len(local_idx))
            enriched.append({**f, "properties": props})

        except Exception as e:
            log.warning(f"Feature {f.get('id',i)}: {e}")
            enriched.append(f)

    if shadow_counts:
        log.info(f"Shadow neighbours: min={min(shadow_counts)} max={max(shadow_counts)} avg={sum(shadow_counts)/len(shadow_counts):.1f}")
    return enriched


# ══════════════════════════════════════════════════════════════════════════════
#  API
# ══════════════════════════════════════════════════════════════════════════════

@app.get("/api/buildings")
async def get_buildings(
    south: float = Query(DEFAULT_BBOX["south"]),
    west:  float = Query(DEFAULT_BBOX["west"]),
    north: float = Query(DEFAULT_BBOX["north"]),
    east:  float = Query(DEFAULT_BBOX["east"]),
    use_pvgis: bool = Query(True),
    max_buildings: int = Query(5000),
    shadow_radius: float = Query(80.0),
):
    try:
        geojson = fetch_buildings_osm(south, west, north, east)
    except Exception as e:
        raise HTTPException(502, f"Overpass error: {e}")

    features = geojson["features"][:max_buildings]
    log.info(f"OSM: {len(features)} buildings")
    pvgis = _get_pvgis(use_pvgis, south, west, north, east)
    return {"type":"FeatureCollection","features": enrich_features(features, pvgis, shadow_radius)}


@app.post("/api/insolation")
async def post_insolation(
    request: Request,
    use_pvgis: bool = Query(True),
    shadow_radius: float = Query(80.0),
):
    """Compute insolation for uploaded GeoJSON (any building format)."""
    # Read raw body — no size limit imposed by FastAPI model validation
    try:
        body = await request.body()
        geojson = json.loads(body)
    except Exception as e:
        raise HTTPException(400, f"Invalid JSON: {e}")

    if geojson.get("type") == "Feature":
        geojson = {"type": "FeatureCollection", "features": [geojson]}
    if geojson.get("type") != "FeatureCollection":
        raise HTTPException(400, f"Expected GeoJSON FeatureCollection, got: {geojson.get('type')}")

    raw = geojson.get("features", [])
    if not raw:
        raise HTTPException(400, "No features in GeoJSON")

    log.info(f"POST /api/insolation: {len(raw)} raw features received")

    normalised = []
    skipped = 0
    for i, f in enumerate(raw):
        n = normalise_feature(f, i)
        if n is None:
            skipped += 1
        else:
            normalised.append(n)

    log.info(f"Normalised: {len(normalised)} OK, {skipped} skipped")

    if not normalised:
        raise HTTPException(400,
            f"No valid polygon features after normalisation. "
            f"Checked {len(raw)} features, all {skipped} skipped. "
            f"First feature geometry type: {raw[0].get('geometry',{}).get('type','?') if raw else 'N/A'}")

    lons = [_centroid_2d(f["geometry"]["coordinates"][0])[0] for f in normalised]
    lats = [_centroid_2d(f["geometry"]["coordinates"][0])[1] for f in normalised]
    pvgis = _get_pvgis(use_pvgis, min(lats), min(lons), max(lats), max(lons))

    return {"type": "FeatureCollection", "features": enrich_features(normalised, pvgis, shadow_radius)}


@app.get("/api/debug-shadow")
async def debug_shadow(
    month: int = Query(6), day: int = Query(21),
    target_lat: float = Query(45.815), target_lon: float = Query(15.982),
    target_h: float = Query(9.0),
    neighbour_dist: float = Query(15.0, description="Neighbour distance in metres (north of target)"),
    neighbour_h: float = Query(18.0, description="Neighbour height in metres"),
):
    """
    Test shadow calc: one target building, one neighbour directly north at given distance.
    Returns hourly blocked/unblocked status so you can verify the geometry.
    """
    d = date(2024, month, day)
    loc = Location(target_lat, target_lon, altitude=ZAGREB_ALT, tz="UTC")
    times = pd.date_range(datetime(2024, month, day, 0, tzinfo=timezone.utc), periods=24, freq="1h")
    solpos = loc.get_solarposition(times)

    # Neighbour is neighbour_dist metres NORTH of target (cy = +neighbour_dist)
    neighbour_idx = [(0.0, neighbour_dist, neighbour_h, 5.0, 5.0)]

    hours = []
    for i in range(24):
        el = float(solpos["elevation"].iloc[i])
        az = float(solpos["azimuth"].iloc[i])
        if el <= 1:
            hours.append({"hour":i,"el":round(el,1),"az":round(az,1),"shadowed":None,"reason":"below horizon"})
            continue

        el_rad, az_rad = math.radians(el), math.radians(az)
        sdx, sdy = -math.sin(az_rad), -math.cos(az_rad)
        cx, cy, nh, hw, hd = neighbour_idx[0]
        eff_h = nh - target_h
        shadow_len = eff_h / math.tan(el_rad) if eff_h > 0 else 0
        vx, vy = -cx, -cy
        along = vx*sdx + vy*sdy
        perp  = abs(vx*sdy - vy*sdx)
        perp_dir_x, perp_dir_y = sdy, -sdx
        shadow_hw = abs(hw*perp_dir_x) + abs(hd*perp_dir_y) + 0.5
        shadowed = (eff_h > 0) and (0 <= along <= shadow_len) and (perp <= shadow_hw)
        hours.append({
            "hour":i,"el":round(el,1),"az":round(az,1),
            "shadow_len":round(shadow_len,1),"along":round(along,1),
            "perp":round(perp,1),"shadow_hw":round(shadow_hw,1),
            "shadowed":shadowed,
        })

    total_wh = _compute_daily_insolation(
        target_lon, target_lat, target_h, d, neighbour_idx, None)
    unblocked_wh = _compute_daily_insolation(
        target_lon, target_lat, target_h, d, [], None)

    return {
        "date": str(d),
        "target_height_m": target_h,
        "neighbour_dist_m": neighbour_dist,
        "neighbour_height_m": neighbour_h,
        "insolation_with_shadow_Wh_m2": round(total_wh,1),
        "insolation_no_shadow_Wh_m2": round(unblocked_wh,1),
        "shadow_reduction_pct": round((1-total_wh/max(unblocked_wh,1))*100,1),
        "hourly": hours,
    }


@app.get("/api/sun-position")
async def sun_position(
    lat:float=Query(ZAGREB_LAT), lon:float=Query(ZAGREB_LON),
    year:int=Query(2024), month:int=Query(6), day:int=Query(21), hour:int=Query(12),
):
    loc = Location(lat, lon, altitude=ZAGREB_ALT, tz="UTC")
    t = pd.DatetimeIndex([datetime(year,month,day,hour,0,tzinfo=timezone.utc)])
    sp = loc.get_solarposition(t)
    return {"azimuth":round(float(sp["azimuth"].iloc[0]),2),
            "elevation":round(float(sp["elevation"].iloc[0]),2)}


@app.get("/api/sun-path")
async def sun_path(
    lat:   float = Query(ZAGREB_LAT),
    lon:   float = Query(ZAGREB_LON),
    month: int   = Query(6),
    day:   int   = Query(21),
    use_pvgis: bool = Query(True),
):
    """
    Hourly sun position + GHI for a full day.
    Each hour also includes whether the sun is blocked by a neighbour
    (computed server-side from the loaded dataset if available).
    Used by frontend to compute per-wall facade exposure.
    """
    loc = Location(lat, lon, altitude=ZAGREB_ALT, tz="UTC")
    times = pd.date_range(
        datetime(2024, month, day, 0, tzinfo=timezone.utc),
        periods=24, freq="1h")
    sp = loc.get_solarposition(times)

    d = date(2024, month, day)
    ghi_s = _ghi_series(lat, lon, d, None, times)
    if use_pvgis:
        try:
            df = _pvgis_df(round(lat, 4), round(lon, 4))
            ghi_s = _ghi_series(lat, lon, d, df, times)
        except Exception:
            pass

    hours = []
    for i, t in enumerate(times):
        el  = round(float(sp["elevation"].iloc[i]), 2)
        az  = round(float(sp["azimuth"].iloc[i]), 2)
        ghi = round(float(ghi_s.iloc[i]), 1)
        hours.append({"hour": t.hour, "elevation": el, "azimuth": az, "ghi": ghi})

    return {"month": month, "day": day, "lat": lat, "lon": lon, "hours": hours}


@app.post("/api/facade-exposure")
async def facade_exposure(
    body: dict = Body(...),
    use_pvgis: bool = Query(True),
):
    """
    Compute per-wall facade exposure for a single building,
    taking into account neighbouring buildings that block the sun.

    Body:
      {
        "target": { GeoJSON Feature with height property },
        "neighbours": [ GeoJSON Features within relevant radius ],
        "month": 6,
        "day": 21
      }

    Returns hourly sun visibility per wall edge.
    """
    month  = int(body.get("month", 6))
    day    = int(body.get("day",   21))
    target = body.get("target", {})
    neighbours = body.get("neighbours", [])

    ring = target.get("geometry", {}).get("coordinates", [[]])[0]
    if not ring:
        raise HTTPException(400, "No ring coordinates in target")

    lon, lat = _centroid_2d(ring)
    target_h = float(target.get("properties", {}).get("height", 9.0))

    # Build sun path
    loc = Location(lat, lon, altitude=ZAGREB_ALT, tz="UTC")
    times = pd.date_range(
        datetime(2024, month, day, 0, tzinfo=timezone.utc),
        periods=24, freq="1h")
    sp = loc.get_solarposition(times)

    d = date(2024, month, day)
    ghi_s = _ghi_series(lat, lon, d, None, times)
    if use_pvgis:
        try:
            df = _pvgis_df(round(lat, 4), round(lon, 4))
            ghi_s = _ghi_series(lat, lon, d, df, times)
        except Exception:
            pass

    # Build neighbour index relative to target centroid
    neighbour_idx = []
    for nb in neighbours:
        nb_ring = nb.get("geometry", {}).get("coordinates", [[]])[0]
        if not nb_ring: continue
        nb_lon, nb_lat = _centroid_2d(nb_ring)
        cx, cy = _lon_lat_to_m(nb_lon, nb_lat, lon, lat)
        nh = float(nb.get("properties", {}).get("height", 9.0))
        x0,y0,x1,y1 = _bbox_m(nb_ring, lon, lat)
        hw = (x1-x0)/2 + 0.5
        hd = (y1-y0)/2 + 0.5
        neighbour_idx.append((cx, cy, nh, hw, hd))

    # For each wall, compute hourly exposure considering neighbour shadows
    n_verts = len(ring) - 1
    walls = []
    for i in range(n_verts):
        a, b = ring[i], ring[(i+1) % n_verts]
        # Wall length
        cos_lat = math.cos(math.radians(lat))
        dx = (b[0]-a[0]) * 111320 * cos_lat
        dy = (b[1]-a[1]) * 111320
        wall_len = math.sqrt(dx*dx + dy*dy)
        if wall_len < 1.0: continue

        # Wall normal azimuth
        nx, ny = dy, -dx
        wall_az = math.degrees(math.atan2(nx, ny)) % 360

        hourly = []
        total_wh = 0.0
        sun_hours = 0

        for hi in range(24):
            ghi = float(ghi_s.iloc[hi])
            el  = float(sp["elevation"].iloc[hi])
            az  = float(sp["azimuth"].iloc[hi])

            if ghi <= 0 or el <= 1.0:
                hourly.append({"hour": hi, "ghi": 0, "facade_wh": 0, "blocked_by_neighbour": False})
                continue

            # Check if sun is blocked by any neighbour (same logic as roof)
            el_rad = math.radians(el)
            az_rad = math.radians(az)
            sdx = -math.sin(az_rad)
            sdy = -math.cos(az_rad)
            blocked = False
            for (cx, cy, nh, hw, hd) in neighbour_idx:
                eff_h = nh - target_h
                if eff_h < -1.0: continue
                eff_h_c = max(eff_h, 0.5)
                shadow_len = eff_h_c / math.tan(el_rad)
                vx, vy = -cx, -cy
                along = vx*sdx + vy*sdy
                if along < 0 or along > shadow_len: continue
                perp = abs(vx*sdy - vy*sdx)
                shadow_hw = abs(hw*sdy) + abs(hd*sdx) + 0.5
                if perp <= shadow_hw:
                    blocked = True; break

            # Facade irradiance: only if sun faces this wall
            az_diff = ((az - wall_az + 180) % 360) - 180
            cos_az  = math.cos(math.radians(az_diff))
            cos_el  = math.cos(math.radians(el))
            facade_wh = ghi * cos_az * cos_el if (cos_az > 0 and not blocked) else 0

            if facade_wh > 0:
                total_wh += facade_wh
                sun_hours += 1

            hourly.append({
                "hour": hi, "ghi": round(ghi, 1),
                "facade_wh": round(facade_wh, 1),
                "blocked_by_neighbour": blocked,
            })

        walls.append({
            "a": [round(a[0],7), round(a[1],7)],
            "b": [round(b[0],7), round(b[1],7)],
            "wall_az": round(wall_az, 1),
            "wall_len_m": round(wall_len, 1),
            "total_wh_m2": round(total_wh, 1),
            "sun_hours": sun_hours,
            "hourly": hourly,
        })

    return {"month": month, "day": day, "walls": walls, "neighbour_count": len(neighbour_idx)}


@app.get("/api/health")
async def health():
    return {"status":"ok","pvlib":pvlib.__version__}