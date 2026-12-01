import requests
import trimesh
from shapely.geometry import Polygon

def get_buildings():
    query = """
    [out:json];
    way["building"](45.80,15.95,45.83,16.02);
    out geom;
    """

    r = requests.post(
        "https://overpass-api.de/api/interpreter",
        data=query
    )

    return r.json()


from shapely.validation import explain_validity

def buildings_to_meshes(osm):
    meshes = []

    for el in osm["elements"]:
        if "geometry" not in el:
            continue

        coords = [(p["lon"], p["lat"]) for p in el["geometry"]]

        # Skip polygons with < 3 points
        if len(coords) < 3:
            continue

        try:
            poly = Polygon(coords)

            # Skip invalid or zero-area polygons
            if not poly.is_valid or poly.area == 0:
                continue

            # Extra: skip nearly-colinear polygons
            if len(poly.exterior.coords) < 4:
                continue

            # Height logic
            height = 15
            if "tags" in el and "building:levels" in el["tags"]:
                try:
                    height = float(el["tags"]["building:levels"]) * 3
                except:
                    pass

            # Extrude and catch exceptions
            try:
                mesh = trimesh.creation.extrude_polygon(poly, height)
                meshes.append(mesh)
            except Exception as e:
                # Skip problematic mesh
                print(f"Skipped a mesh due to extrusion error: {e}")
                continue

        except Exception as e:
            # Skip polygon if Shapely failed
            continue

    print(f"Total valid meshes: {len(meshes)}")
    return meshes