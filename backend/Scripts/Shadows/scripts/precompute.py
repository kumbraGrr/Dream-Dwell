import json
import numpy as np
import trimesh
from trimesh.ray.ray_triangle import RayMeshIntersector

from backend.app.services.buildings import get_buildings, buildings_to_meshes
from backend.app.services.solar import get_solar_positions
from backend.app.services.shadows import sun_vector, is_in_shadow

DATES = [
    "2020-03-21",
    "2020-06-21",
    "2020-09-21",
    "2020-12-21"
]

print("Fetching buildings...")
osm = get_buildings()

print("Building meshes...")
meshes = buildings_to_meshes(osm)

print("Creating scene...")
combined = trimesh.util.concatenate(meshes)
ray_engine = RayMeshIntersector(combined)

features = []

for el in osm["elements"]:
    if "geometry" not in el:
        continue

    lat = el["geometry"][0]["lat"]
    lon = el["geometry"][0]["lon"]

    props = {}

    for date in DATES:
        times, solpos = get_solar_positions(lat, lon, date)

        total = 0

        for i in range(len(times)):
            elev = solpos["apparent_elevation"].iloc[i]
            az = solpos["azimuth"].iloc[i]

            if elev <= 0:
                continue

            sv = sun_vector(az, elev)

            point = np.array([lon, lat, 10])

            if not is_in_shadow(ray_engine, point, sv):
                total += 1

        props[date] = total

    coords = [[p["lon"], p["lat"]] for p in el["geometry"]]

    features.append({
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [coords]
        },
        "properties": props
    })

geojson = {
    "type": "FeatureCollection",
    "features": features
}

with open("data/precomputed/buildings.json", "w") as f:
    json.dump(geojson, f)

print("Done.")