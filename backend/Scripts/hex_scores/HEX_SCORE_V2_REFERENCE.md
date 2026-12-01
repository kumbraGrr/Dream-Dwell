# Hex score v2 — Transform Transport 15min City Score (1:1 pipeline)

## Primary documentation

- **Methodology & architecture:** [15min City Score Toolkit – Urban Walkability Analytics](https://transformtransport.org/research/urban-mobility-metrics/15min-city-score-toolkit-urban-walkability-analytics/) (Transform Transport)
- **Software / working paper (Zenodo):** [QGIS script](https://zenodo.org/records/14231353) (DOI [10.5281/zenodo.14231353](https://doi.org/10.5281/zenodo.14231353)), [working paper](https://doi.org/10.5281/zenodo.14231533)

The upstream toolkit is **CC-BY-NC-SA-4.0**. DreamDwell does not redistribute their code; this document describes **parity** with their published scoring steps.

---

## What DreamDwell `--scoring-profile 15min_city` implements

Aligned with the article:

1. **Eight macro-categories** (equal importance in the 0–8 sum):  
   `neighborhood_services`, `healthcare`, `neighborhood_shops`, `education`, `sports`, `cultural_entertainment`, `open_leisure`, `mobility`.

2. **Per macro-group:** aggregate all DreamDwell POI distances mapped to that group; take **nearest** distance \(d_{\min}\) (km) from the hex sample point.

3. **Walking time:** \(t = (d_{\min} / v_{\mathrm{walk}}) \times 60\) minutes, with \(v_{\mathrm{walk}}\) = `FIFTEEN_MIN_WALK_SPEED_KMH` (default 5 km/h).

4. **Exponential decay (per group):**  
   \(w_i = \exp(-\lambda \cdot t_i)\), default \(\lambda = -\ln(0.05)/15\) so that after ~15 minutes the weight is ~5% (`TOOLKIT_EXP_LAMBDA` / `TOOLKIT_EXP_LAMBDA` env).

5. **Aggregate score:**  
   \(S = \sum_i w_i\) over \(i=1..8\) → **0–8**.  
   **score₀₋₁₀₀** = \((S/8) \times 100\).

6. **`total_score` in DB (1–10 scale for API compatibility):**  
   `1 + (score₀₋₁₀₀ / 100) × 9`.

7. **Negative categories** (noise, hazards, …): **not** part of the eight pillars; we still run legacy `score_category` on them and apply the **same penalty caps** as `compute_total_score`.

**Category → macro mapping:** built-in `DEFAULT_TOOLKIT_CAT_TO_MACRO` for DreamDwell `Categories.Id`. Override or extend with:

- `toolkit_macro_map.json` next to `precompute.py`, or  
- env `TOOLKIT_MACRO_MAP_JSON` = absolute path to JSON.  
Format: `{ "13": "healthcare", ... }` (string keys → int ids).

---

## Isochrone / vrijeme na mreži (Valhalla)

QGIS alat gradi **minutne izohrone** na OSM pješačkoj mreži. U DreamDwell-u:

- S **`--routing-mode valhalla`** i **`TOOLKIT_USE_NETWORK_TIME=1`** (default), iz istog Valhalla `sources_to_targets` odgovora koristi se polje **`time`** (sekunde) → minute hoda za \(w_i=\exp(-\lambda t)\). To je **najbliže isohronama** bez lokalnog OSMnx grafa.
- Ako Valhalla ne vrati `time` ili je isključeno, vrijeme se **derivira** iz km i `FIFTEEN_MIN_WALK_SPEED_KMH` (`timeSource` u JSON-u: `valhalla_matrix` vs `derived_km_over_walk_speed`).

## Izvor POI (baza vs OSM)

| `--poi-source` | Značenje |
|----------------|----------|
| `db` (default) | POI iz PostgreSQL tablica kao dosad (`Configuration`). |
| `osm` | Samo OSM preko **Overpass** API-ja (`osm_poi_loader.py`), točke u synthetic kategorijama **1001–1008** (jedna po makrogrupi). |
| `both` | Baza + OSM (isti makro može imati i DreamDwell kategorije i OSM točke). |

Env: `POI_SOURCE`, `OVERPASS_URL` (default `https://overpass-api.de/api/interpreter`).  
OSM tagovi su grubo mapirani na 8 makrogrupa — za produkciju prilagodi `osm_poi_loader._macro_for_tags` ili nadopuni bazu.

---

## CLI / env (recap)

```text
--scoring-profile 15min_city
--poi-source db|osm|both
set SCORING_PROFILE=15min_city
set POI_SOURCE=both
set FIFTEEN_MIN_WALK_SPEED_KMH=5
set TOOLKIT_EXP_LAMBDA=0.1998
set TOOLKIT_USE_NETWORK_TIME=1
```

Use a dedicated `--version` (e.g. `2.0`) for runs that use this profile.
