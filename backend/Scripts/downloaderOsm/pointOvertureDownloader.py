import geopandas as gpd
import overturemaps
from fuzzywuzzy import fuzz
from shapely import wkb

def is_duplicate(row):
    # Check if 'name' and 'fclass' match
    name_similarity = fuzz.partial_ratio(str(row['name_left']), str(row['name_right'])) > 80

    same_fclass = row['fclass_left'] == row['fclass_right']

    # If both the name is similar and the fclass matches, it's a duplicate
    return name_similarity and same_fclass

# Specify bounding box for Zagreb
# bbox = 15.810553, 45.718345, 16.158454, 45.884611

# # Read in Overture Maps places data type
# table = overturemaps.record_batch_reader("place", bbox).read_all()
# table = table.combine_chunks()

# # Check if table has data
# if table.num_rows == 0:
#     print("No data found in the specified bounding box.")
# else:
#     print(f"Data found: {table.num_rows} rows")

# # Convert to DataFrame
# df = table.to_pandas()

# # Check if DataFrame has data
# if df.empty:
#     print("DataFrame is empty after conversion.")
# else:
#     print(f"DataFrame has {len(df)} rows")

# # Store 'categories.primary' in a new field called 'fclass'
# if 'categories' in df.columns:
#     df['fclass'] = df['categories'].apply(lambda x: x['primary'] if isinstance(x, dict) and 'primary' in x else None)
# else:
#     print("categories column not found in DataFrame.")

# # Store 'names.primary' in a new field called 'name'
# if 'names' in df.columns:
#     df['name'] = df['names'].apply(lambda x: x['primary'] if isinstance(x, dict) and 'primary' in x else None)
# else:
#     print("names column not found in DataFrame.")

# # Create a mapping dictionary for Overture Maps categories in 'fclass' to OSM categories
# category_mapping = {
#     'restaurant': 'amenity=restaurant',
#     'cafe': 'amenity=cafe',
#     'school': 'amenity=school',
#     'hospital': 'amenity=hospital',
#     'bank': 'amenity=bank',
#     'atm': 'amenity=atm',
#     'pharmacy': 'amenity=pharmacy',
#     'supermarket': 'shop=supermarket',
#     'bus_stop': 'highway=bus_stop',
#     'hotel': 'tourism=hotel',
#     'park': 'leisure=park',
#     'parking': 'amenity=parking',
#     'police': 'amenity=police',
#     'fire_station': 'amenity=fire_station',
#     'post_office': 'amenity=post_office',
#     'library': 'amenity=library',
#     'bar': 'amenity=bar',
#     'pub': 'amenity=pub',
#     'cinema': 'amenity=cinema',
#     'theatre': 'amenity=theatre',
#     'museum': 'tourism=museum',
#     'church': 'amenity=place_of_worship',
#     'mosque': 'amenity=place_of_worship',
#     'temple': 'amenity=place_of_worship',
#     'synagogue': 'amenity=place_of_worship',
#     'university': 'amenity=university',
#     'college': 'amenity=college',
#     'kindergarten': 'amenity=kindergarten',
#     'marketplace': 'amenity=marketplace',
#     'fuel': 'amenity=fuel',
#     'toilets': 'amenity=toilets',
#     'water': 'amenity=drinking_water',
#     'fountain': 'amenity=fountain',
#     'bench': 'amenity=bench',
#     'waste_basket': 'amenity=waste_basket',
#     'recycling': 'amenity=recycling',
#     'bicycle_parking': 'amenity=bicycle_parking',
#     'charging_station': 'amenity=charging_station',
    
#     # Additional mappings
#     'zoo': 'tourism=zoo',
#     'aquarium': 'tourism=aquarium',
#     'theme_park': 'tourism=theme_park',
#     'viewpoint': 'tourism=viewpoint',
#     'information': 'tourism=information',
#     'prison': 'amenity=prison',
#     'graveyard': 'landuse=cemetery',
#     'taxi': 'amenity=taxi',
#     'train_station': 'railway=station',
#     'subway_station': 'railway=subway_entrance',
#     'ferry_terminal': 'amenity=ferry_terminal',
#     'car_rental': 'amenity=car_rental',
#     'doctors': 'amenity=doctors',
#     'dentist': 'amenity=dentist',
#     'veterinary': 'amenity=veterinary',
#     'clinic': 'amenity=clinic',
#     'stadium': 'leisure=stadium',
#     'sports_centre': 'leisure=sports_centre',
#     'gym': 'leisure=fitness_centre',
#     'swimming_pool': 'leisure=swimming_pool',
#     'golf_course': 'leisure=golf_course',
#     'tennis_court': 'leisure=tennis_court',
#     'playground': 'leisure=playground',
#     'arts_centre': 'amenity=arts_centre',
#     'community_centre': 'amenity=community_centre',
#     'conference_centre': 'amenity=conference_centre',
#     'courthouse': 'amenity=courthouse',
#     'embassy': 'amenity=embassy',
#     'nightclub': 'amenity=nightclub',
#     'beach': 'natural=beach',
#     'waterfall': 'natural=waterfall',
#     'bridge': 'man_made=bridge',
#     'lighthouse': 'man_made=lighthouse',
#     'tower': 'man_made=tower',
#     'windmill': 'man_made=windmill',
#     'ruins': 'historic=ruins',
#     'castle': 'historic=castle',
#     'monument': 'historic=monument',
#     'archaeological_site': 'historic=archaeological_site',
#     'fort': 'historic=fort',
#     'battlefield': 'historic=battlefield',
#     'memorial': 'historic=memorial',
#     'wayside_cross': 'historic=wayside_cross',
#     'public_building': 'building=public',
#     'residential_building': 'building=residential',
#     'commercial_building': 'building=commercial',
#     'industrial_building': 'building=industrial',
#     'warehouse': 'building=warehouse',
#     'mall': 'shop=mall',
#     'department_store': 'shop=department_store',
#     'bakery': 'shop=bakery',
#     'butcher': 'shop=butcher',
#     'clothes': 'shop=clothes',
#     'convenience': 'shop=convenience',
#     'electronics': 'shop=electronics',
#     'furniture': 'shop=furniture',
#     'jewelry': 'shop=jewelry',
#     'shoes': 'shop=shoes',
#     'sports': 'shop=sports',
#     'stationery': 'shop=stationery',
#     'toys': 'shop=toys',
#     'travel_agency': 'shop=travel_agency',
#     'hardware': 'shop=hardware',
#     'optician': 'shop=optician',
#     'beauty_salon': 'shop=beauty',
#     'hairdresser': 'shop=hairdresser',
#     'laundry': 'shop=laundry',
#     'dry_cleaning': 'shop=dry_cleaning',
#     'funeral_directors': 'shop=funeral_directors',
#     'florist': 'shop=florist'
# }

# # Apply the mapping to the new 'fclass' column in the DataFrame
# df['osm_category'] = df['fclass'].map(category_mapping)

gdf = gpd.read_file("test.shp")
osm_gdf = gpd.read_file("geofabrik_pois.shp")

# Convert geometry to GeoDataFrame
# Assuming the geometry column is named 'geometry' and is in WKB format
# if 'geometry' in df.columns:
    # df['geometry'] = df['geometry'].apply(wkb.loads)
    # gdf = gpd.GeoDataFrame(df, geometry='geometry', crs="EPSG:4326")

# Ensure both datasets have the same CRS (EPSG:4326)
gdf = gdf.to_crs(epsg=3857)
osm_gdf = osm_gdf.to_crs(epsg=3857)

# Create buffer around osm
gdf_copy = gdf.copy()
gdf_copy['geometry'] = gdf_copy['geometry'].buffer(50)

potential_duplicates_overutre = gpd.sjoin(gdf, gdf_copy, how="left", predicate="intersects")

potential_duplicates_overutre['is_duplicate'] = potential_duplicates_overutre.apply(is_duplicate, axis=1)
overture_filtered_gdf = gdf[~gdf.index.isin(potential_duplicates_overutre[potential_duplicates_overutre['is_duplicate']].index_right)]

gdf_filtered_copy = overture_filtered_gdf.copy()
gdf_filtered_copy['geometry'] = gdf_filtered_copy['geometry'].buffer(50)

# Perform spatial join with a radius of 50 meters to find potential duplicates
potential_duplicates = gpd.sjoin(osm_gdf, gdf_filtered_copy, how="left", predicate="intersects")
potential_duplicates['is_duplicate'] = potential_duplicates.apply(is_duplicate, axis=1)
overture_double_filter_gtf = overture_filtered_gdf[~overture_filtered_gdf.index.isin(potential_duplicates[potential_duplicates['is_duplicate']].index_right)]

merged_gdf = gpd.overlay(overture_double_filter_gtf, osm_gdf, how="union")

merged_gdf['fclass'] = merged_gdf['fclass_1'].combine_first(merged_gdf['fclass_2'])
merged_gdf['name'] = merged_gdf['name_1'].combine_first(merged_gdf['name_2'])
merged_gdf = merged_gdf.drop(columns=['fclass_1', 'fclass_2', 'name_1', 'name_2'])

# Remove rows where fclass is null or empty
merged_gdf = merged_gdf.dropna(subset=['fclass'])
merged_gdf = merged_gdf[merged_gdf['fclass'] != '']

    # Save to shapefile
merged_gdf.to_file("places_databaa.shp")
print("Shapefile saved as places_databaa.shp")
# else:
#     print("Geometry column not found in DataFrame.")

