# POI Pipeline – `poi_pipeline.py`

Downloads Points of Interest from multiple open data sources, normalises them
to a common schema, deduplicates, and writes the result to the `POI_fresh`
table in PostgreSQL/PostGIS.

## Data Sources

| Source | Method | What it provides |
|--------|--------|-----------------|
| **OSM Overpass** | Single polygon query using Zagreb boundary | Amenities, shops, transit, healthcare, education, leisure, etc. |
| **Overture Maps** (Meta) | `overturemaps-py` bbox download | Places with names, categories, addresses |
| **Wikidata** | SPARQL query within bbox | Notable landmarks, institutions, cultural sites |

Results are merged and deduplicated based on spatial proximity (50 m),
fclass match, and name similarity (fuzzy matching via `rapidfuzz`).

## Prerequisites

1. **Python 3.10+**

2. **Install dependencies:**
   ```
   pip install -r requirements.txt
   ```

3. **PostgreSQL with PostGIS**, database `DreamDwell`. The connection comes from
   the environment, the same variables as `Proj/.env` (never write the password
   into a file in the repo). On the host, `host.docker.internal` from `.env`
   is `localhost`:
   ```bash
   export APP_DB_HOST=localhost APP_DB_PORT=5432 APP_DB_NAME=DreamDwell APP_DB_USER=postgres
   export APP_DB_PASSWORD=...   # from Proj/.env
   ```

4. **Zagreb boundary** must exist in the database:
   ```sql
   SELECT count(*) FROM public."Zagreb_boundary";
   -- Should return ≥ 1
   ```

## Usage

```bash
# Full run – all 3 sources, writes to POI_fresh
python poi_pipeline.py

# Re-download everything (ignore cached parquet files)
python poi_pipeline.py --force

# Skip individual sources
python poi_pipeline.py --skip-osm
python poi_pipeline.py --skip-overture
python poi_pipeline.py --skip-wikidata

# Only OSM
python poi_pipeline.py --skip-overture --skip-wikidata
```

## Refreshing the live data safely

`POI_fresh` is the **live** table: 16 configurations in 15 categories read it
by `fclass`.

```bash
# 1. See what would change — downloads fresh OSM + Overture into
#    _poi_cache_compare/, reads POI_fresh, writes NOTHING to the database.
python compare_poi_fresh.py --report compare.md

# 2. Import exactly the data you just reviewed — the SAME sources the
#    comparison used (without --only every source runs, incl. Foursquare
#    and Wikidata, which the comparison did not look at)
python poi_pipeline.py --only osm overture geoapify geonames --cache-dir _poi_cache_compare

# 3. Recompute hex_scores (backend/Scripts/hex_scores) — the map reads those
```

How the import writes (`write_to_db`):

- **One transaction.** `DELETE` old rows → `INSERT` new → indexes → row-count
  check, then `COMMIT`. Any error → `ROLLBACK`, and the table keeps its
  previous rows. The app keeps reading the old rows until the commit (DELETE,
  unlike DROP/TRUNCATE, does not block readers).
- **Shrink guard.** A failed download does not raise; it returns an empty
  source. Before deleting anything the import checks that every source already
  in the table keeps at least half its rows (`--min-source-ratio`, 0 disables)
  and otherwise stops with exit code 3, touching nothing.
- **Downloads are deleted after the commit** (`<source>_pois.parquet` in the
  cache dir; `--keep-downloads` keeps them). On failure they stay, so the run
  can be repeated without downloading again. Foursquare tiles
  (`35/36/41.parquet`) are inputs, not downloads, and are never deleted.
- `--table POI_fresh_new` writes to a separate table instead (created if
  missing), for review before touching the live one.

`compare_poi_fresh.py` uses the pipeline's own `build_merged()` (same tag
filters, clip and dedup), so what it reports is what an import would write.
By default it compares only the area POI_fresh covers today (`--area live`);
`--area boundary` includes everything in the current `Zagreb_boundary`.
Geoapify / GeoNames need `GEOAPIFY_API_KEY` / `GEONAMES_USERNAME`; without them
the comparison reuses the last files in `_poi_cache/` — and once an import
deletes those, they cannot be downloaded again without the key.

`fclass = 'forest'` is reserved for Overture's forest place category (config
#58 „Park"). Forest areas come from their own layer (`Forests`, config #83), so
OSM `landuse=forest` is written as `wood`, like `natural=wood`.

Overpass (overpass-api.de) rejects the default `python-requests` User-Agent
with **406 Not Acceptable**; the pipeline sends its own (`HTTP_HEADERS`).

## What It Does (step by step)

1. **Reads boundary** – fetches the Zagreb polygon from `Zagreb_boundary` table
2. **Fetches OSM** – single Overpass API query using `poly:` filter (no tiling)
3. **Fetches Overture** – downloads via `overturemaps-py`, clips to boundary
4. **Fetches Wikidata** – SPARQL query for notable places within bbox, clips to boundary
5. **Deduplicates** – merges sources pairwise; matches by fclass + proximity + name similarity
6. **Writes to DB** – replaces the rows of `POI_fresh` in one transaction (rollback on any error), then deletes the downloads

## Output Table: `POI_fresh`

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `fclass` | VARCHAR(100) | Category (e.g. `restaurant`, `school`, `bus_stop`) |
| `name` | VARCHAR(255) | Name of the place |
| `source` | VARCHAR(20) | `osm`, `overture`, or `wikidata` |
| `osm_id` | VARCHAR(30) | OSM node ID (if from OSM) |
| `phone` | VARCHAR(50) | Phone number |
| `website` | VARCHAR(500) | Website URL |
| `address` | VARCHAR(300) | Street address |
| `opening_hours` | VARCHAR(255) | Opening hours (OSM format) |
| `brand` | VARCHAR(100) | Brand name |
| `geom` | GEOMETRY(Point, 4326) | WGS84 point location |

Indexes: `GIST` on `geom`, B-tree on `LOWER(fclass)`.

## Caching

Downloaded data is cached as parquet files in `_poi_cache/`:
- `osm_pois.parquet`
- `overture_pois.parquet`
- `wikidata_pois.parquet`

A failed run leaves the cache in place, so the next run reuses it instead of re-downloading.
A successful import deletes it (unless `--keep-downloads`). Use `--force` to clear it by hand.

## OSM Overpass tag filters

`OSM_TAG_FILTERS` in `poi_pipeline.py` drives `_build_overpass_poly_query`: each
entry becomes a `node[...](poly:"...")` clause. Broad keys (`amenity`, `shop`,
…) match any value; specific pairs catch nodes that only carry that tag (e.g.
`historic=*` without `amenity`).

The list is aligned with `backend/Commands/OSM_TAGS_BY_CATEGORY.md`. After
changing filters, bump `_osm_tags_to_fclass` if new keys need a stable `fclass`
string, then **re-import or extend** DreamDwell configuration `typeValues` for
categories that should score new `fclass` values (see recommendations in repo
docs next to category SQL).

## Filtered Categories

The pipeline discards noise like benches, waste baskets, drinking fountains,
telephone booths, and other street furniture. See `FCLASS_BLACKLIST` in the
script for the full list.

Negative/industrial categories (landfill, cemetery, wastewater plant, power
substation) are kept – they're important for real estate scoring.

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Overpass 429 rate limit | Script auto-retries with backoff; wait a few minutes |
| Overpass timeout | Boundary may be too complex; `OVERPASS_MAX_POLY_POINTS` controls simplification |
| Overture download fails | Requires internet + PyArrow; check `overturemaps` package version |
| `Zagreb_boundary` not found | Import the boundary into PostGIS first |
| Permission denied on DB | Check the `APP_DB_*` environment variables |
| Overpass 406 Not Acceptable | Requests need a User-Agent; `HTTP_HEADERS` sets it |
| Import stops with exit code 3 | A source shrank below `--min-source-ratio` (failed download or skipped source); nothing was changed |
