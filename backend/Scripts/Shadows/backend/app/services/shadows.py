import numpy as np
import trimesh
from trimesh.ray.ray_triangle import RayMeshIntersector

def sun_vector(azimuth, elevation):
    az = np.radians(azimuth)
    el = np.radians(elevation)

    return np.array([
        np.sin(az) * np.cos(el),
        np.cos(az) * np.cos(el),
        np.sin(el)
    ])


def is_in_shadow(ray_engine, point, sun_vec):
    origin = point + sun_vec * 0.1

    locations, _, _ = ray_engine.intersects_location(
        ray_origins=[origin],
        ray_directions=[sun_vec]
    )

    return len(locations) > 0