# DreamDwell — H3 hex precompute (CLI)

Lokalni alat: nakon što u bazi imaš **nove POI** podatke, pokreneš ga da **ispuni `hex_scores`**.  
C# API (`/api/hexscore/...`) **samo čita** iz tablice.

**Sve radi lokalno** — čita kategorije i POI-e iz PostgreSQL, računa science-based score
(ista logika kao `ScienceBasedScoring.cs`), sprema u `hex_scores`. Nema HTTP poziva, nema JWT-a.

---

## 1. Jednom: virtualenv + instalacija

```powershell
cd Proj\backend\Scripts\hex_scores
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
```

## 2. Postavi PostgreSQL env

```powershell
$env:PGHOST     = "localhost"
$env:PGPORT     = "5432"
$env:PGDATABASE = "DreamDwell"
$env:PGUSER     = "postgres"
$env:PGPASSWORD = "<lozinka iz Proj/.env: APP_DB_PASSWORD>"
```

---
        
## 3. Pokretanje

### Cijela Zagrebačka županija (default)

```powershell
dreamdwell-hex-precompute --resolution 8 --version 1.1
```

Bbox se uzima iz `Zagreb_boundary` tablice (ili `DEFAULT_BBOX` ako nije dostupna).

### Samo Grad Zagreb (brže, veća rezolucija)

```powershell
dreamdwell-hex-precompute --resolution 9 --version 1.1 --area-key city_zagreb
```

`--area-key` čita bounding box iz `Admin_areas WHERE area_key = '...'`.  
Bbox se automatski transformira iz SRID 3765 u WGS84.

Možeš koristiti bilo koji `area_key` koji postoji u tablici:

```powershell
# samo županija
dreamdwell-hex-precompute --resolution 8 --version 1.1 --area-key county_zagrebacka

# samo grad (finija mreža)
dreamdwell-hex-precompute --resolution 9 --version 1.1 --area-key city_zagreb
```

Ako `--area-key` **nije zadano** → koristi cijeli `Zagreb_boundary` bbox (ili `DEFAULT_BBOX`).

---

## Realističniji hex score (preporuka)

Hex je po definiciji **pojednostavljenje** (jedan broj po ćeliji). Možeš ga približiti stvarnosti:

1. **`--routing-mode detour`** — udaljenost ≈ zračna × faktor (default 1.35), bez Valhalle; brzo, tipično realnije od čiste zračne.
2. **`--routing-mode valhalla`** — pješački routing (treba Valhalla); najsporije, najbliže mreži.
3. **`--hex-samples 7`** — ocjena = **prosjek** za centar hexa + 6 vrhova ruba (manje “srećnik u centru” na velikim ćelijama). S Valhallom: ~7× sporije po hexu.
4. **Viša H3 rezolucija** (npr. 9 umjesto 8) — manje ćelije, manje unutarnje varijacije.

Primjer (grad, bez Valhalle):

```powershell
dreamdwell-hex-precompute --resolution 9 --version 1.2 --area-key city_zagreb `
  --routing-mode detour --detour-factor 1.35 --hex-samples 7
```

- Promijeniš li `routing-mode`, `detour-factor`, `hex-samples` ili rezoluciju — **podiži `--version`** (npr. `1.2` → `1.3`) da se u `hex_scores` jasno zna koji je skup parametara.
- Env: `ROUTING_MODE`, `DETOUR_FACTOR`, `VALHALLA_URL`, `HEX_SAMPLES` (isti efekt kao CLI ako su postavljeni prije pokretanja).

### Hex v2 — profil „15-minute city“

Za prag-pristupačnost (doseg **R** ≈ 15 min pješice) umjesto legacy decay krivulja:

```powershell
dreamdwell-hex-precompute --resolution 9 --version 2.0 --area-key city_zagreb `
  --scoring-profile 15min_city --routing-mode detour --hex-samples 7
```

Detalji: metodologija [Transform Transport — 15min City Score Toolkit](https://transformtransport.org/research/urban-mobility-metrics/15min-city-score-toolkit-urban-walkability-analytics/), artefakti na Zenodo — vidi **`HEX_SCORE_V2_REFERENCE.md`**.

---

## CLI argumenti

| Argument | Default | Opis |
|---|---|---|
| `--resolution N` | `9` | H3 rezolucija (7–10) |
| `--version VER` | `1.0` | `scoring_version` u bazi |
| `--area-key KEY` | *(puni bbox)* | Ograniči na bounding box iz `Admin_areas` |
| `--no-parent-fallback` | *(fallback uključen)* | Isključi roditeljski H3 fallback |
| `--parent-max-depth N` | `5` | Max koraka prema gore za parent fallback |
| `--parent-min-res R` | `0` | Ne idi ispod ove H3 rezolucije pri fallbacku |
| `--only-zone-ranks` | *(scoring + zone)* | Samo (re)izračunaj zone percentile, bez scoringa |
| `--routing-mode` | `euclidean` | `euclidean` \| `detour` \| `valhalla` |
| `--detour-factor` | `1.35` | Za `detour`: množitelj zračne udaljenosti |
| `--hex-samples` | `1` | 1–7: broj točaka po hexu (7 = centar + vrhovi); prosjek ocjena |
| `--scoring-profile` | `legacy` | `legacy` (default) \| `15min_city` — Transform Transport 8-stupaca + exp. decay; vidi `HEX_SCORE_V2_REFERENCE.md` |
| `--poi-source` | `db` | `db` \| `osm` (Overpass) \| `both` — vidi `HEX_SCORE_V2_REFERENCE.md` |
| `--walk-reach-km` | `0` | Doseg pješačenja za pozitivne kategorije; `0` = isključeno, `1.25` = 15 min hoda. **Mora odgovarati `Scoring:WalkReachKm`** u `appsettings.json`. Env: `WALK_REACH_KM` |

### Ocjena za 15 minuta hoda

```powershell
dreamdwell-hex-precompute --resolution 10 --version 1.3 --area-key city_zagreb --walk-reach-km 1.25
```

Pozitivne kategorije tada gledaju samo sadržaj unutar 1,25 km (15 min pri
5 km/h); rizici se ne diraju. **Ide u paru s backendom**: poslije izračuna
postavi `Scoring:WalkReachKm = 1.25` i `ClientScoring:HexScoringVersion = 1.3`.
Dok to nije napravljeno, kategorije bi bile po 15 minuta, a ukupna ocjena i
percentili po starom radijusu — dvije osnove u istom dokumentu.

Detalji pravila: `backend/WebApplication1/SCORING_ALGORITHM.md`.

---

## Tipični workflow

### Inicijalno generiranje

```powershell
# 1. Cijela županija, gruba mreža (brže)
dreamdwell-hex-precompute --resolution 8 --version 1.1

# 2. Grad Zagreb, finija mreža (sporije, samo grad)
dreamdwell-hex-precompute --resolution 9 --version 1.1 --area-key city_zagreb

# 3. Zone percentili za obje rezolucije
dreamdwell-hex-precompute --resolution 8 --version 1.1 --only-zone-ranks
dreamdwell-hex-precompute --resolution 9 --version 1.1 --only-zone-ranks
```

### Nakon promjene POI podataka

```powershell
# Regeneriraj samo grad (brže)
dreamdwell-hex-precompute --resolution 9 --version 1.2 --area-key city_zagreb
# Ili cijelu županiju
dreamdwell-hex-precompute --resolution 8 --version 1.2
# Ažuriraj zone percentile
dreamdwell-hex-precompute --resolution 9 --version 1.2 --only-zone-ranks
```

### Samo zone percentili pukli (scoring je OK)

```powershell
dreamdwell-hex-precompute --resolution 8 --version 1.1 --only-zone-ranks
dreamdwell-hex-precompute --resolution 9 --version 1.1 --only-zone-ranks
```

---

## Roditeljski H3 fallback (prazni heksovi)

Ako u radijusu od **2.5 km** oko centra hexa **nema nijednog POI-ja**, zadano se pokušava ista logika s **centrom roditeljske ćelije** na nižoj rezoluciji (veća površina → više šanse za POI).  
Originalni hex dobiva rezultat; u `category_scores.__meta__` piše da je ocjena **imputirana iz parenta**.

- `--no-parent-fallback` — isključi (ostaje **5.0** ako nema POI-ja)
- `--parent-max-depth N` — koliko koraka prema gore (default `5` ili env `PARENT_FALLBACK_MAX_DEPTH`)
- `--parent-min-res R` — ne ići ispod ove H3 rezolucije (default `0` ili env `PARENT_FALLBACK_MIN_RES`)

---

## Bbox (područje heksova)

| Prioritet | Izvor |
|---|---|
| 1. `--area-key KEY` | Bbox iz `Admin_areas WHERE area_key = KEY` (SRID 3765 → WGS84) |
| 2. Env varijable | `BBOX_SOUTH`, `BBOX_WEST`, `BBOX_NORTH`, `BBOX_EAST` |
| 3. `Zagreb_boundary` | PostGIS tablica, ST_Envelope → WGS84 |
| 4. `USE_ZAGREB_BBOX=0` | Ugrađeni `DEFAULT_BBOX` (fallback) |

---

## Zone percentili

Nakon scoringa skripta upisuje u `hex_zone_ranks`:

| zone_key | Opis |
|---|---|
| `city_zagreb` | Percentil unutar Grada Zagreba |
| `county_zagrebacka` | Percentil unutar cijele Županije (uključuje Grad) |
| `county_zagrebacka_wo_city` | Percentil unutar Županije **bez** Grada Zagreba |

Frontend prikazuje:
- Lokacija u Gradu → rank u Gradu + rank u cijeloj Županiji
- Lokacija u Županiji izvan Grada → rank u Županiji bez Grada + rank u cijeloj Županiji

---

## Backend fallback rezolucija (C# API)

`GET /api/hexscore/location` automatski traži od najviše prema nižoj rezoluciji dok ne nađe podatke:  
**10 → 9 → 8 → 7 → ... → 5**

Konfiguracija u `appsettings.json`:
```json
"ClientScoring": {
  "LocationScoreSource": "Hex",
  "HexResolution": 10,
  "HexScoringVersion": "1.1"
}
```
`HexResolution` = početna (maksimalna) rezolucija pretrage.

---

## Tok podataka

```
Admin_areas / Zagreb_boundary (bbox)
        ↓
Categories + Configuration (POI tablice) iz PG
        ↓
lokalni science-based scoring (Python)
        ↓
upsert → hex_scores + hex_zone_ranks
        ↓
C# /api/hexscore/* — samo SELECT, JWT obavezan
        ↓
React frontend (ScoreResults, HexScoreExplorer)
```

---

## Frontend — hex vs live C# scoring

U `appsettings.json` (`ClientScoring.LocationScoreSource`) ili localStorage override u browseru:

| Način | Endpoint | Opis |
|---|---|---|
| **`hex`** | `GET /api/hexscore/location` | Precomputed `hex_scores`, brzo, JWT obavezan |
| **`api`** | `POST /api/Score/calculate-science` | Live scoring s POI s klijenta, JWT obavezan |

**Prioritet konfiguracije (frontend):**

1. Korisnički override u localStorage (UI dropdown u ScoreResults)
2. `REACT_APP_LOCATION_SCORE_SOURCE` (build-time env)
3. `GET /api/config/client-scoring` — čita `appsettings.json → ClientScoring`
4. Default: `api`

> `HexResolution` i `HexScoringVersion` uvijek dolaze iz `appsettings.json` (točka 3),  
> čak i kad je source override postavljen u localStorage.
