"""
OpenStreetMap POI za 15min toolkit makrogrupe (Overpass API).
Vraća dict[category_id, ndarray Nx2] s Id 1001..1008 (TOOLKIT_MACRO_ORDER).
"""
from __future__ import annotations

import json
import logging
import os
import urllib.request as _urlrequest

import numpy as np

log = logging.getLogger(__name__)

OVERPASS_URL = os.environ.get("OVERPASS_URL", "https://overpass-api.de/api/interpreter")


def _macro_for_tags(tags: dict) -> str | None:
    """Gruba OSM → Transform Transport makro mapa."""
    a = (tags.get("amenity") or "").lower()
    s = (tags.get("shop") or "").lower()
    l = (tags.get("leisure") or "").lower()
    hw = (tags.get("highway") or "").lower()
    pt = (tags.get("public_transport") or "").lower()
    r = (tags.get("railway") or "").lower()

    if a in (
        "hospital", "clinic", "pharmacy", "doctors", "dentist", "social_facility",
    ):
        return "healthcare"
    if a in ("school", "kindergarten", "university", "college", "library"):
        return "education"
    if s or a in ("marketplace", "restaurant", "fast_food", "cafe", "bar", "pub"):
        return "neighborhood_shops"
    if l in ("fitness_centre", "sports_centre", "pitch", "stadium", "swimming_pool") or a == "gym":
        return "sports"
    if a in ("theatre", "cinema", "arts_centre", "museum", "gallery"):
        return "cultural_entertainment"
    if l in ("park", "playground", "garden") or a == "grave_yard":
        return "open_leisure"
    if (
        r in ("station", "halt", "tram_stop")
        or hw == "bus_stop"
        or pt
        or a in ("bicycle_parking", "bicycle_rental", "car_sharing", "charging_station")
    ):
        return "mobility"
    if a in (
        "post_office", "bank", "police", "townhall", "community_centre",
        "courthouse", "library", "fire_station",
    ):
        return "neighborhood_services"
    if a in ("place_of_worship",):
        return "cultural_entertainment"
    return None


def fetch_osm_toolkit_points(bbox: dict[str, float]) -> dict[int, np.ndarray]:
    """
    Preuzme OSM node točke unutar bboxa i grupira u 8 DreamDwell synthetic Id (1001–1008).
    """
    south, west, north, east = bbox["south"], bbox["west"], bbox["north"], bbox["east"]
    # Jedan Overpass upit: česti tagovi (ograničeno radi timeouta).
    q = f"""
    [out:json][timeout:180];
    (
      node["amenity"]({south},{west},{north},{east});
      node["shop"]({south},{west},{north},{east});
      node["leisure"]({south},{west},{north},{east});
      node["public_transport"]({south},{west},{north},{east});
      node["railway"]({south},{west},{north},{east});
      node["highway"="bus_stop"]({south},{west},{north},{east});
    );
    out body;
    """
    req = _urlrequest.Request(
        OVERPASS_URL,
        data=q.encode("utf-8"),
        # overpass-api.de answers 406 to the default "Python-urllib" agent, and
        # the except below would then skip OSM silently. Name the application.
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "DreamDwell-hex-precompute/1.0 (+https://app.mapzez.com)",
        },
        method="POST",
    )
    try:
        with _urlrequest.urlopen(req, timeout=300) as resp:
            data = json.loads(resp.read())
    except Exception as exc:
        log.warning("Overpass greška (OSM POI preskočen): %s", exc)
        return {}

    macro_order = (
        "neighborhood_services",
        "healthcare",
        "neighborhood_shops",
        "education",
        "sports",
        "cultural_entertainment",
        "open_leisure",
        "mobility",
    )
    buckets: dict[str, list[tuple[float, float]]] = {m: [] for m in macro_order}

    for el in data.get("elements") or []:
        if el.get("type") != "node":
            continue
        tags = el.get("tags") or {}
        macro = _macro_for_tags(tags)
        if not macro:
            continue
        lat, lon = el.get("lat"), el.get("lon")
        if lat is None or lon is None:
            continue
        buckets[macro].append((float(lat), float(lon)))

    out: dict[int, np.ndarray] = {}
    for i, m in enumerate(macro_order):
        cid = 1001 + i
        pts = buckets.get(m) or []
        if pts:
            out[cid] = np.array(pts, dtype=np.float64)
            log.info("OSM makro %s → catId=%s: %d točaka", m, cid, len(pts))
    return out


def merge_osm_into_all_pois(all_pois: dict[int, np.ndarray], bbox: dict[str, float]) -> None:
    """Dopuni all_pois OSM točkama (in-place)."""
    osm = fetch_osm_toolkit_points(bbox)
    for cid, arr in osm.items():
        if cid in all_pois and len(all_pois[cid]) > 0:
            all_pois[cid] = np.vstack((all_pois[cid], arr))
        else:
            all_pois[cid] = arr
