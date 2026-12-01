# Categories – scoring parameters & tuning guide

The map and **ScoreResults** use only **`POST /api/Score/calculate-from-data`**.

## Parameters that affect live scoring

| Parameter | Role |
|-----------|------|
| **DistanceDecayFactorKm (L)** | `exp(-d/L)` for each POI; `L` can fall back to `GetDefaultDecayKm(name)` |
| **IsNegative** | Flips quality mapping (hazards vs amenities) |
| **NoPresentWeight** | Penalty when a *positive* category has no POIs (optionally scaled by `CategoryImportance`) |
| **DefaultWeight** | Used in `TotalScoreWeight ?? DefaultWeight` for the **ukupna ocjena** blend |
| **TotalScoreWeight** | Preferred weight in that blend when set |
| **NegativeImpactMaxDistanceKm** | Only for `IsNegative`: if the **nearest** POI is farther than this (km), the category is **omitted** from the API result and from the **weighted total** (not shown, not scored). If nearer than the radius, POIs beyond the radius are still ignored in the sum (hard cutoff). `null` / ≤0 = no radius exclusion (only smooth `exp(-d/L)`). |

Columns **CountWeight**, **DistanceWeight**, and **CountSaturationK** remain on the `Categories` table for backwards compatibility but are **not** read by `calculate-from-data`.

---

## Formula (`calculate-from-data`)

### Per-category score (1–10)

1. Top-5 accessibility index:

   ```
   A = Σ exp(-d_i / L)    for 5 nearest POIs
   ```

   where `L = DistanceDecayFactorKm ?? request.DistanceDecayFactor ?? GetDefaultDecayKm(name)`.

2. Map to quality \[0, 1\] → score \[1, 10\]:

   | Scenario | quality | score |
   |----------|---------|-------|
   | **Positive, POIs present** | `1 - exp(-A / 3)` | `1 + 9 × quality` |
   | **Positive, no POIs** | `max(0, 0.5 - 0.4 × clamp(NoPresentWeight × m, 0, 1.5))` | `1 + 9 × quality` |
   | **Negative, POIs present** | `exp(-A / 3)` | `1 + 9 × quality` |
   | **Negative, no POIs** | `1.0` | `10` (no hazards = best) |

   `m` = `CategoryImportance` multiplier for that category when present, else `1`.

### Total location score

```
total = Σ(score_i × w_i) / Σ(w_i)
```

where `w_i = max(0.1, |TotalScoreWeight_i ?? DefaultWeight_i|)`.

Optional **center proximity** blend afterwards (`CenterProximityConfig`).

---

## Distance decay (L) intuition

`exp(-d / L)` drops to ~37 % at distance `d = L`:

| L (km) | 200 m | 500 m | 1 km | 2 km | 3 km | Best for |
|--------|-------|-------|------|------|------|----------|
| 0.3 | 0.51 | 0.19 | 0.04 | — | — | Traffic noise |
| 0.5 | 0.67 | 0.37 | 0.14 | 0.02 | — | Public transport |
| 0.8 | 0.78 | 0.53 | 0.29 | 0.08 | 0.02 | Shops, cafes |
| 1.0 | 0.82 | 0.61 | 0.37 | 0.14 | 0.05 | Parks, recreation |
| 1.5 | 0.88 | 0.72 | 0.51 | 0.26 | 0.14 | Schools, culture |
| 2.0 | 0.90 | 0.78 | 0.61 | 0.37 | 0.22 | Hospitals, public services |
| 3.0 | 0.94 | 0.85 | 0.72 | 0.51 | 0.37 | Emergency, prisons |

---

## Recommended values (SQL)

Set by `categories-scoring-recommendations-and-update.sql`.

| Id | Category | L (km) | NPW | Neg? | TSW | Rationale |
|----|----------|--------|-----|------|-----|-----------|
| 1 | Cultural & Historical Sites | 1.5 | 0 | — | 2 | Nice-to-have, walk 1-2 km |
| 2 | Shops & Commercial | 0.8 | 1.2 | — | 7 | Essential daily, walk ≤800 m |
| 3 | ATMs & Banks | 0.8 | 0.3 | — | 2 | Occasional, walk ≤1 km |
| 4 | Public Services | 2.0 | 0.3 | — | 3 | Infrequent visits |
| 5 | Restaurants & Cafes | 0.7 | 0.8 | — | 5 | Daily quality of life |
| 7 | Nightlife & Entertainment | 1.0 | 0 | — | 2 | Nice-to-have |
| 8 | Recycling Services | 1.0 | 0 | — | 1.5 | Convenience |
| 9 | Recreational Facilities | 1.2 | 1.0 | — | 5 | Pools, gyms |
| 10 | Laundry Services | 1.0 | 0 | — | 0.5 | Very low importance |
| 11 | Accommodation | 2.0 | 0 | — | 0.5 | Mostly irrelevant for residential |
| 12 | Arts & Culture | 1.5 | 0.3 | — | 3 | Theatres, museums |
| 13 | Health & Medical | 2.0 | 1.0 | — | 7 | Hospitals, clinics – critical |
| 14 | Personal Services | 0.8 | 0 | — | 1 | Barbers, beauty |
| 15 | Outdoors & Parks | 1.0 | 1.2 | — | 8 | Essential for quality of life |
| 16 | Medical Services | 1.5 | 1.0 | — | 5 | Pharmacies, specialists |
| 17 | Emergency Services | 3.0 | 0.5 | — | 4 | Response time, not walking |
| 18 | Parking / Gas / Charging | — | 0 | — | 0 | Disabled |
| 19 | **Public Transportation** | **0.5** | **1.25** | — | **9** | Must be ≤500 m |
| 20 | Natural Hazards | 2.0 | 0 | **yes** | 8 | Broad impact zone |
| 22 | Markets & Commercial | 1.0 | 0.3 | — | 3 | Overlaps Shops – lower weight |
| 23 | Religious & Cultural Sites | 2.0 | 0 | — | 1 | Low scoring relevance |
| 24 | **Educational Institutions** | **1.5** | **1.25** | — | **8** | Critical for families |
| 25 | Gas stations | 2.0 | 0 | — | 0.5 | People drive |
| 26 | Sports & Recreation | 1.2 | 1.0 | — | 5 | Gyms, pitches |
| 27 | Traffic noise | **0.3** | 0 | **yes** | 6 | Very local, drops fast |
| 28 | Planning restrictions | — | 0 | — | 0 | Polygon-only |
| 29 | Plan | — | 0 | — | 0 | Unused |
| 30 | Waste Management | 1.5 | 0 | **yes** | 6 | Landfills, moderate zone |
| 31 | Prisons | 3.0 | 0 | **yes** | 5 | Broad perception zone |
| 32 | National/Forest parks | — | 0 | — | 0 | Polygon-only |
| 33 | Administrative | — | 0 | — | 0 | Polygon-only |

**Legend:** L = DistanceDecayFactorKm, NPW = NoPresentWeight, TSW = TotalScoreWeight, — = NULL/no.

---

## Notes

1. **Id 18 (Parking / Gas / Charging)** – all zeros. If you show it on the map, consider `DefaultWeight = 1` so it does not appear as "broken" in the UI.

2. **Overlapping categories** – Shops (2) vs Markets (22), Health & Medical (13) vs Medical Services (16). Their weights are intentionally unequal so one dominates.

3. **Backup before running SQL updates:**

   ```sql
   CREATE TABLE "Categories_backup" AS SELECT * FROM "Categories";
   ```
