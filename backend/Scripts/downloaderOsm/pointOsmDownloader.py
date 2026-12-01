import overpy
import time
import csv
from shapely.geometry import Point, mapping
import fiona
from fiona.crs import from_string

# Replace from_epsg(4326) with WKT
crs_wkt = "GEOGCS[\"WGS 84\",DATUM[\"WGS_1984\",SPHEROID[\"WGS 84\",6378137,298.257223563]],PRIMEM[\"Greenwich\",0],UNIT[\"degree\",0.0174532925199433],AUTHORITY[\"EPSG\",\"4326\"]]"
# Initialize Overpass API
api = overpy.Overpass()

# Define the bounding box (WGS84 coordinates) for Zagreb in smaller tiles
min_lat, min_lon = 45.7298, 15.8786
max_lat, max_lon = 45.9862, 16.4894

# Split the area into smaller tiles to avoid timeouts
tile_size = 0.05  # Adjust tile size as necessary

# Function to fetch OSM data for a bounding box
def fetch_osm_data(min_lat, min_lon, max_lat, max_lon):
    query = f"""
    [out:json][timeout:60];
    (
      node({min_lat},{min_lon},{max_lat},{max_lon});
    );
    out body;
    >;
    out skel qt;
    """
    try:
        result = api.query(query)
        return result
    except overpy.exception.OverpassTooManyRequests as e:
        print("Rate limited, waiting 60 seconds...")
        time.sleep(60)
        return fetch_osm_data(min_lat, min_lon, max_lat, max_lon)
    except Exception as e:
        print(f"Error fetching data: {e}")
        return None

# Function to append data to CSV for PostGIS import with fclass and name
def append_to_csv(node_data):
    with open("zagreb_points_postgis.csv", "a", newline="") as csvfile:
        writer = csv.writer(csvfile)
        for node in node_data:
            point = Point(float(node.lon), float(node.lat))
            wkt = point.wkt  # Convert to WKT
            fclass = get_fclass(node.tags)
            name = node.tags.get('name', '')
            writer.writerow([node.id, wkt, fclass, name])

# Function to prepare Shapefile schema with fclass and name
def initialize_shapefile():
    schema = {
        'geometry': 'Point',
        'properties': {'osm_id': 'str', 'fclass': 'str', 'name': 'str'}
    }
    return fiona.open("zagreb_points_shapefile.shp", mode="w", driver="ESRI Shapefile",
                      schema=schema, crs=from_string(crs_wkt), encoding='utf-8')

# Function to append data to Shapefile with fclass and name
def append_to_shapefile(node_data, shapefile):
    for node in node_data:
        point = Point(float(node.lon), float(node.lat))
        fclass = get_fclass(node.tags)
        name = node.tags.get('name', '')
        properties = {'osm_id': str(node.id), 'fclass': fclass, 'name': name}
        shapefile.write({
            'geometry': mapping(point),
            'properties': properties
        })

# Function to prioritize OSM tags for fclass (align with poi_pipeline / OSM_TAGS_BY_CATEGORY)
def get_fclass(tags):
    priority_keys = [
        'amenity', 'shop', 'tourism', 'leisure', 'healthcare', 'emergency',
        'office', 'craft', 'historic', 'information', 'man_made',
        'highway', 'railway', 'public_transport', 'aeroway',
        'building', 'landuse', 'natural', 'power',
    ]
    for key in priority_keys:
        if key in tags:
            return tags[key]
    return ''

# Write CSV headers for PostGIS
with open("zagreb_points_postgis.csv", "w", newline="") as csvfile:
    writer = csv.writer(csvfile)
    writer.writerow(['osm_id', 'wkt', 'fclass', 'name'])

# Initialize the Shapefile
shapefile = initialize_shapefile()

# Loop through tiles and fetch data
lat = min_lat
while lat < max_lat:
    lon = min_lon
    while lon < max_lon:
        print(f"Fetching tile: {lat}, {lon}, {lat+tile_size}, {lon+tile_size}")
        result = fetch_osm_data(lat, lon, lat + tile_size, lon + tile_size)
        if result:
            node_data = result.nodes
            #append_to_csv(node_data)  # Append to CSV for PostGIS
            append_to_shapefile(node_data, shapefile)  # Append to Shapefile
            print(f"Appended data for tile: {lat}, {lon}")
        else:
            print(f"No data fetched for tile: {lat}, {lon}")
        lon += tile_size
    lat += tile_size

# Close the shapefile
shapefile.close()

print("Data collection complete. PostGIS CSV and Shapefile created.")
