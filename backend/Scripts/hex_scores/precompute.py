"""
precompute.py — H3 Hex Score Precomputation (DreamDwell)
=========================================================
Za svaki H3 hex u bboxu ZGŽ:
  1. Čita kategorije i POI konfiguraciju iz PostgreSQL
  2. Dohvaća POI-e iz tablica (Configuration → POI_Fresh itd.)
  3. Računa science-based score LOKALNO (ista logika kao ScienceBasedScoring.cs)
  4. Ako u heksu nema POI-ja u radijusu, opcijski koristi roditeljski H3 (niža rezolucija)
  5. Sprema u tablicu hex_scores

Nema HTTP poziva, nema JWT-a — sve iz baze.

CLI:
    cd Proj/backend/Scripts/hex_scores
    pip install -e .
    dreamdwell-hex-precompute --resolution 9 --version 1.0

Env:
    set PGHOST=localhost
    set SCORING_PROFILE=15min_city   # optional: hex v2 profile (see HEX_SCORE_V2_REFERENCE.md)
    set POI_SOURCE=both              # db | osm | both
    set TOOLKIT_USE_NETWORK_TIME=1   # Valhalla matrix time (s) → minutes for toolkit
    set PGDATABASE=DreamDwell
    set PGUSER=postgres
    set PGPASSWORD=...
    set ROUTING_MODE=detour
    set HEX_SAMPLES=7
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import multiprocessing as mp
import os
import time
import urllib.request as _urlrequest
from datetime import datetime, timezone
from pathlib import Path

import h3
import numpy as np
import psycopg2
import psycopg2.extras
from tqdm import tqdm

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger(__name__)


# ══════════════════════════════════════════════════════════════
#  KONFIGURACIJA
# ══════════════════════════════════════════════════════════════

def _load_proj_env() -> None:
    """
    PG* varijable koje ljuska nije postavila čitaju se iz Proj/.env (APP_DB_*),
    kao u downloaderOsm/poi_pipeline.py. Lozinka je ovdje bila upisana kao
    zadana vrijednost — i time u gitu.
    """
    env_file = Path(__file__).resolve().parents[3] / ".env"   # Proj/.env
    mapping = {
        "APP_DB_HOST": "PGHOST", "APP_DB_PORT": "PGPORT", "APP_DB_NAME": "PGDATABASE",
        "APP_DB_USER": "PGUSER", "APP_DB_PASSWORD": "PGPASSWORD",
    }
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[len("export "):]
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            if key.strip() in mapping:
                os.environ.setdefault(mapping[key.strip()], val.strip().strip('"').strip("'"))
    # .env je pisan za kontejnere; na hostu je baza na localhostu.
    if os.environ.get("PGHOST") == "host.docker.internal" and not Path("/.dockerenv").exists():
        os.environ["PGHOST"] = "localhost"


_load_proj_env()

DB_CONFIG = {
    "host": os.environ.get("PGHOST", "localhost"),
    "port": int(os.environ.get("PGPORT", "5432")),
    "dbname": os.environ.get("PGDATABASE", "DreamDwell"),
    "user": os.environ.get("PGUSER", "postgres"),
    "password": os.environ.get("PGPASSWORD", ""),
}

DEFAULT_BBOX = {
    "south": 45.55,
    "west": 15.40,
    "north": 46.10,
    "east": 16.55,
}

POI_RADIUS_KM = 2.5
BATCH_SIZE = 50

# Više točaka unutar istog H3 hexa → prosjek ocjena (centar + vrhovi heksagona).
# 1 = samo centar (staro ponašanje). 7 = centar + 6 vrhova (najbolji kompromis).
DEFAULT_HEX_SAMPLES = int(os.environ.get("HEX_SAMPLES", "1"))

# Parent H3 fallback: ako u heksu nema nijednog POI-ja u radijusu, ponovi scoring s centrom roditeljske ćelije (veća površina).
_DEFAULT_PARENT_MAX = int(os.environ.get("PARENT_FALLBACK_MAX_DEPTH", "5"))
_DEFAULT_PARENT_MIN_RES = int(os.environ.get("PARENT_FALLBACK_MIN_RES", "0"))

# ── Routing backend ──────────────────────────────────────────
# euclidean : ravna crta (Haversine, brzo, nije realno)
# detour    : ravna crta × faktor (brzo, bez infrastrukture)
# valhalla  : Valhalla sources_to_targets (realne pješačke udaljenosti)
ROUTING_EUCLIDEAN = "euclidean"
ROUTING_DETOUR    = "detour"
ROUTING_VALHALLA  = "valhalla"

DEFAULT_ROUTING_MODE   = os.environ.get("ROUTING_MODE", ROUTING_EUCLIDEAN)
DEFAULT_DETOUR_FACTOR  = float(os.environ.get("DETOUR_FACTOR", "1.35"))
DEFAULT_VALHALLA_URL   = os.environ.get("VALHALLA_URL", "http://localhost:8002")

# ── Scoring profile (hex v1 vs v2-style) ─────────────────────
# legacy: DreamDwell science-based decay (ScienceBasedScoring-style).
# 15min_city: pristupačnost unutar pješačkog "15 min" dosega — vidi HEX_SCORE_V2_REFERENCE.md
SCORING_LEGACY = "legacy"
SCORING_15MIN_CITY = "15min_city"
# Pješačka brzina (km/h) × vrijeme (min) → max. pješački domet kao proxy za 15-min grad (valhalla/detour = km mreže).
_FIFTEEN_MIN_WALK_SPEED_KMH = float(os.environ.get("FIFTEEN_MIN_WALK_SPEED_KMH", "5.0"))
_FIFTEEN_MIN_TIME_MIN = float(os.environ.get("FIFTEEN_MIN_TIME_MIN", "15.0"))
FIFTEEN_MIN_REACH_KM = _FIFTEEN_MIN_WALK_SPEED_KMH * (_FIFTEEN_MIN_TIME_MIN / 60.0)

# ── Doseg pješačenja za LEGACY profil (prekidač) ─────────────
# 0 = isključeno (staro ponašanje: ocjenjuje se sve do `max` po kategoriji).
# > 0 = pozitivne kategorije gledaju samo sadržaj unutar tog dosega, tj. ocjena
# mjeri ono što je u 15 minuta hoda. Negativne kategorije (rizici) se NE diraju.
#
# ISTA VRIJEDNOST MORA STAJATI U `Scoring:WalkReachKm` (appsettings.json).
# Kategorije dolaze iz živog C# izračuna, a ukupna ocjena i percentili iz ove
# tablice — raziđu li se, ista adresa ima dvije ocjene ovisno o putu.
#
# Čita se iz okoline da ga naslijede i radni procesi (Windows spawn ne prenosi
# globalne varijable); `main()` ga postavi prije pokretanja radnika.
WALK_REACH_KM = float(os.environ.get("WALK_REACH_KM", "0") or 0)
# Eksponencijalni decay w = exp(-λ·t_min); default λ = -ln(0.05)/15 → nakon ~15 min težina ≈ 5% (kao tipična “gotovo van dosega” skala).
_TOOLKIT_EXP_LAMBDA = float(os.environ.get("TOOLKIT_EXP_LAMBDA", str(-math.log(0.05) / 15.0)))

# Redoslijed 8 makrokategorija (Transform Transport — jednaka važnost u zbroju 0–8).
TOOLKIT_MACRO_ORDER: tuple[str, ...] = (
    "neighborhood_services",
    "healthcare",
    "neighborhood_shops",
    "education",
    "sports",
    "cultural_entertainment",
    "open_leisure",
    "mobility",
)

# DreamDwell category Id → toolkit macro (samo pozitivne usluge; negativne idu u legacy kazne).
# Nadopuna: env TOOLKIT_MACRO_MAP_JSON (putanja) ili toolkit_macro_map.json pored skripte.
DEFAULT_TOOLKIT_CAT_TO_MACRO: dict[int, str] = {
    1: "cultural_entertainment",
    2: "neighborhood_shops",
    3: "neighborhood_services",
    4: "neighborhood_services",
    5: "neighborhood_shops",
    6: "neighborhood_services",
    7: "cultural_entertainment",
    8: "neighborhood_services",
    9: "sports",
    10: "neighborhood_shops",
    11: "neighborhood_shops",
    12: "cultural_entertainment",
    13: "healthcare",
    14: "neighborhood_services",
    15: "open_leisure",
    16: "healthcare",
    17: "healthcare",
    18: "mobility",
    19: "mobility",
    21: "cultural_entertainment",
    22: "neighborhood_shops",
    23: "cultural_entertainment",
    24: "education",
    25: "mobility",
    26: "sports",
}
for _ti, _tm in enumerate(TOOLKIT_MACRO_ORDER):
    DEFAULT_TOOLKIT_CAT_TO_MACRO[1001 + _ti] = _tm

_TOOLKIT_CAT_MAP_CACHE: dict[int, str] | None = None

# Toolkit + Valhalla: koristi stvarno vrijeme iz matrixa (s) umjesto km/brzina.
_TOOLKIT_USE_NETWORK_TIME = os.environ.get("TOOLKIT_USE_NETWORK_TIME", "1").strip().lower() in (
    "1", "true", "yes",
)

# POI izvor: db (default Configuration tablice), osm (Overpass), both.
POI_SOURCE_DB = "db"
POI_SOURCE_OSM = "osm"
POI_SOURCE_BOTH = "both"
DEFAULT_POI_SOURCE = os.environ.get("POI_SOURCE", POI_SOURCE_DB).strip().lower()


def _normalize_poi_source(raw: str | None) -> str:
    s = (raw or POI_SOURCE_DB).strip().lower()
    if s in (POI_SOURCE_OSM, "openstreetmap"):
        return POI_SOURCE_OSM
    if s in (POI_SOURCE_BOTH, "db+osm", "osm+db"):
        return POI_SOURCE_BOTH
    return POI_SOURCE_DB

# Valhalla: bbox NEMA proširivanja — routing >= Euclidean uvijek, pa je bbox=max_distance dovoljan.
# Mala tolerancija (1.02) za numeričke greške flat-earth aproksimacije.
_VALHALLA_BBOX_EXPAND   = 1.02
# Ako Valhalla vrati udaljenost >= ove vrijednosti, lokacija je nedostupna
_VALHALLA_UNREACHABLE   = 9_999.0
# Max targets po Valhalla pozivu. Testom potvrđeno da server prima 500+.
_VALHALLA_BATCH_TARGETS = 450
# Sigurnosni cap: ako ima više od ovih kandidata, uzmi N najbližih po Euclidean.
# Spriječava sporost u ultra-gustim zonama (centar Zagreba može imati 4000+ POI-a).
_VALHALLA_MAX_CANDIDATES = 800
# Koliko puta smijemo logirati Valhalla grešku (ne spamaj log). Brojač je po procesu —
# s --workers N možeš dobiti do N × _VALHALLA_WARN_MAX log linija (svaki worker ima vlastiti brojač).
_valhalla_warn_count   = 0
_VALHALLA_WARN_MAX     = 5

# Negativna kategorija "noise" u legacy seedu (id 27). Ako se baza reseed-a, uskladiti ime ili stupac u DB.
NOISE_NEGATIVE_CATEGORY_ID = 27


# ══════════════════════════════════════════════════════════════
#  SCIENCE-BASED SCORING (port iz ScienceBasedScoring.cs)
# ══════════════════════════════════════════════════════════════

FALLBACK_AMENITY_PARAMS: dict[int, dict] = {
    19: {"ideal": 0.30, "max": 0.80, "sat": 3, "decay": "quadratic", "cumul": True},
    24: {"ideal": 0.80, "max": 2.00, "sat": 4, "decay": "quadratic", "cumul": True},
    # sat 4, ne 2 — v. ScienceBasedScoring.FallbackConfig[24]: dvije ustanove
    # bilo koje razine bile su prenizak prag za ocjenu 10,0.
    2:  {"ideal": 0.40, "max": 1.50, "sat": 5, "decay": "quadratic", "cumul": False},
    5:  {"ideal": 0.50, "max": 1.20, "sat": 8, "decay": "quadratic", "cumul": False},
    15: {"ideal": 0.40, "max": 1.00, "sat": 3, "decay": "quadratic", "cumul": False},
    13: {"ideal": 0.80, "max": 3.00, "sat": 3, "decay": "exponential", "cumul": False},
    16: {"ideal": 2.00, "max": 8.00, "sat": 2, "decay": "exponential", "cumul": False},
    17: {"ideal": 1.50, "max": 5.00, "sat": 1, "decay": "exponential", "cumul": False},
    20: {"ideal": 0.50, "max": 2.00, "sat": 1, "decay": "quadratic", "cumul": False},
    27: {"ideal": 0.10, "max": 0.50, "sat": 1, "decay": "quadratic", "cumul": False},
    34: {"ideal": 0.20, "max": 0.80, "sat": 1, "decay": "quadratic", "cumul": False},
    31: {"ideal": 0.50, "max": 2.00, "sat": 1, "decay": "exponential", "cumul": False},
}
DEFAULT_AMENITY = {"ideal": 0.80, "max": 2.00, "sat": 5, "decay": "quadratic", "cumul": False}


def _walk_reach_km(override: float | None = None) -> float:
    """Doseg pješačenja (km) ili 0 kad je prekidač isključen."""
    v = WALK_REACH_KM if override is None else override
    try:
        v = float(v or 0)
    except (TypeError, ValueError):
        return 0.0
    return v if v > 0 else 0.0


def _resolve_params(cat: dict, walk_reach_km: float | None = None) -> dict:
    fb = FALLBACK_AMENITY_PARAMS.get(cat["id"], DEFAULT_AMENITY)
    ideal = cat.get("distance_decay_factor_km") or fb["ideal"]
    mx = cat.get("negative_impact_max_distance_km") or fb["max"]

    reach = _walk_reach_km(walk_reach_km)
    if reach > 0 and not cat["is_negative"]:
        # Gornja granica, ne nova vrijednost: kategorija koju je operater
        # postavio strože (npr. stajališta 0,8 km) ostaje stroža.
        mx = min(mx, reach)
        # Krivulja mora imati prostora između „idealno" i „granica" — inače
        # kategorija s idealom 2 km (bolnice) nema pada unutar dosega.
        ideal = min(ideal, mx * 0.5)

    return {
        "ideal": ideal,
        "max": mx,
        "sat": cat.get("top_n_pois") or fb["sat"],
        "decay": fb["decay"],
        "cumul": fb["cumul"],
    }


def _quadratic_decay(d: float, ideal: float, mx: float) -> float:
    if d <= ideal:
        return 1.0
    if d >= mx:
        return 0.0
    t = (d - ideal) / (mx - ideal)
    return 1.0 - t * t


def _exponential_decay(d: float, ideal: float, mx: float) -> float:
    """Eksponencijalni decay: 1 na idealu, glatko padanje za d > ideal; 0 za d ≥ mx (nema klifa na ideal+ε)."""
    if d <= ideal:
        return 1.0
    if d >= mx:
        return 0.0
    span = max(mx - ideal, 1e-9)
    beta = -math.log(0.05) / span
    return math.exp(-beta * (d - ideal))


def _get_decay(d: float, p: dict) -> float:
    if p["decay"] == "exponential":
        return _exponential_decay(d, p["ideal"], p["max"])
    return _quadratic_decay(d, p["ideal"], p["max"])


def _diminishing_weight(rank: int, sat: int) -> float:
    if rank <= 0:
        return 0.0
    if rank <= sat:
        return 1.0
    return 1.0 / math.log(rank - sat + math.e)


def _cumulative_score(distances: list[float], p: dict) -> float:
    """Kumulativna mjera PONDERIRANA UDALJENOŠĆU.

    Prije je glasila ``min(1, count / sat)`` i udaljenost joj je bila svejedna:
    brojila je koliko ih je unutar praga, ne koliko su blizu. Za obrazovanje
    (saturacija 2, prag 1,25 km) to je značilo da bilo koje dvije ustanove u
    dosegu daju quality 1,0, dakle ocjenu točno 10,0 — jednako za vrtić na
    100 m i za onaj na 1,2 km.

    ⚠ Blizanac je ``ScienceBasedScoring.CumulativeScore`` u C#. Dva motora
    računaju ISTU ocjenu; ako se raziđu, ista adresa dobije dvije ocjene ovisno
    o tome dolazi li odgovor iz ``hex_scores`` ili iz živog izračuna.
    """
    reached = sum(_get_decay(d, p) for d in distances if d <= p["max"])
    return min(1.0, reached / max(p["sat"], 1))


def _is_noise_category(cat: dict) -> bool:
    """True za 'noise' negativnu kategoriju: stabilan id ili eksplicitno ime (otporno na reseed)."""
    if cat.get("id") == NOISE_NEGATIVE_CATEGORY_ID:
        return True
    n = (cat.get("name") or "").strip().lower()
    return n == "noise"


def _negative_quality(distances: list[float], p: dict, is_noise: bool = False) -> float:
    if not distances:
        return 1.0
    nearest = min(distances)
    if nearest >= p["max"]:
        return 1.0
    if is_noise:
        log_decay = math.log10(max(nearest, 0.01) / p["ideal"])
        return max(0.0, min(1.0, 1.0 + log_decay * 0.4))
    factor = _get_decay(nearest, p)
    return 1.0 - factor


def score_category(cat: dict, distances_km: list[float], walk_reach_km: float | None = None) -> dict:
    p = _resolve_params(cat, walk_reach_km)
    is_neg = cat["is_negative"]

    # Doseg pješačenja: u ocjenu ulazi samo ono unutar 15 min hoda. Najbliži
    # sadržaj se i dalje računa iz SVIH udaljenosti — izvještaj ga ispisuje i
    # kad je izvan dosega („nema u 15 min hoda · najbliže 1.70 km").
    reach = _walk_reach_km(walk_reach_km)
    reach_applies = reach > 0 and not is_neg
    scored = [d for d in distances_km if d <= reach] if reach_applies else distances_km

    if not scored:
        # IZMJERENA ODSUTNOST NIJE IZOSTANAK PODATKA (isto pravilo kao
        # ScienceBasedScoring.ScoreCategory): kategorija koja IMA sadržaj, ali
        # sav izvan dosega, pada na dno (quality 0 → 1.0). Pod od 0.05 (1.45)
        # ovdje ne valja — sadržaj tik unutar dosega daje quality ~0.03, pa bi
        # ga odsutnost nadmašila.
        measured_out_of_reach = reach_applies and bool(distances_km)
        if is_neg:
            quality = 1.0
        elif measured_out_of_reach:
            quality = 0.0
        else:
            # Pozitivne kategorije bez POI-ja: quality 0.05 → score 1.45 (namjerni pod, ne 0).
            quality = 0.05
        method = "no_data_in_reach" if measured_out_of_reach else "no_data"
    elif is_neg:
        quality = _negative_quality(scored, p, is_noise=_is_noise_category(cat))
        method = "negative_inverse_decay"
    elif p["cumul"]:
        quality = _cumulative_score(scored, p)
        # Naziv mora biti ISTI kao u C#-u (`ScienceBasedScoring.ScoreCategory`):
        # `method` je zapisan u `category_scores` i jedino je po njemu moguće iz
        # baze vidjeti koja je verzija formule doista računala. Dok je ovdje
        # stajao stari naziv, dijagnostika nad hexom nije mogla razlikovati
        # staru mjeru (koja je ignorirala udaljenost) od nove.
        method = "cumulative_opportunity_decayed"
    else:
        ai = 0.0
        s = sorted(scored)
        for i, d in enumerate(s):
            if d > p["max"]:
                break
            ai += _get_decay(d, p) * _diminishing_weight(i + 1, p["sat"])
        max_possible = sum(_diminishing_weight(n, p["sat"]) for n in range(1, p["sat"] + 1))
        quality = max(0.0, min(1.0, ai / max(max_possible, 0.01)))
        method = f"gravity_{p['decay']}_diminishing"

    score = round(1.0 + quality * 9.0, 2)
    nearest = round(min(distances_km), 4) if distances_km else None

    return {
        "category_id": cat["id"],
        "category_name": cat.get("name", ""),
        "score": score,
        "quality": round(quality, 4),
        "is_negative": is_neg,
        "nearest_km": nearest,
        "count": len(scored),
        "method": method,
    }


def _normalize_scoring_profile(profile: str | None) -> str:
    p = (profile or SCORING_LEGACY).strip().lower()
    if p in (SCORING_15MIN_CITY, "15min", "v2", "2", "2.0"):
        return SCORING_15MIN_CITY
    return SCORING_LEGACY


def toolkit_load_category_map() -> dict[int, str]:
    """Učitaj categoryId → macro group; JSON override + DEFAULT_TOOLKIT_CAT_TO_MACRO."""
    global _TOOLKIT_CAT_MAP_CACHE
    if _TOOLKIT_CAT_MAP_CACHE is not None:
        return _TOOLKIT_CAT_MAP_CACHE

    merged: dict[int, str] = dict(DEFAULT_TOOLKIT_CAT_TO_MACRO)
    path = os.environ.get("TOOLKIT_MACRO_MAP_JSON", "").strip()
    if not path:
        here = os.path.dirname(os.path.abspath(__file__))
        candidate = os.path.join(here, "toolkit_macro_map.json")
        if os.path.isfile(candidate):
            path = candidate
    if path and os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
        for k, v in raw.items():
            merged[int(k)] = str(v).strip()
        log.info("Toolkit macro map: nakon JSON ukupno %s unosa (%s)", len(merged), path)

    _TOOLKIT_CAT_MAP_CACHE = merged
    return merged


def toolkit_reset_category_map_cache() -> None:
    """Za testove / ponovno učitavanje mape."""
    global _TOOLKIT_CAT_MAP_CACHE
    _TOOLKIT_CAT_MAP_CACHE = None


def _toolkit_dist_has_macro_coverage(dist_by_cat: dict[int, list[float]]) -> bool:
    """True ako postoji barem jedan POI u kategoriji koja mapira u jednu od 8 makrogrupa (kao u compute_toolkit_15min_total)."""
    if not dist_by_cat:
        return False
    cmap = toolkit_load_category_map()
    for cid, ds in dist_by_cat.items():
        if not ds:
            continue
        if cmap.get(cid) in TOOLKIT_MACRO_ORDER:
            return True
    return False


def _toolkit_walk_time_minutes(d_km: float) -> float:
    if d_km <= 0:
        return 0.0
    return (d_km / _FIFTEEN_MIN_WALK_SPEED_KMH) * 60.0


def _toolkit_exp_weight_from_time_min(t_min: float) -> float:
    return math.exp(-_TOOLKIT_EXP_LAMBDA * max(0.0, t_min))


def compute_toolkit_15min_total(
    dist_by_cat: dict[int, list[float]],
    categories: dict[int, dict],
    *,
    time_minutes_by_cat: dict[int, list[float]] | None = None,
) -> dict:
    """
    1:1 Transform Transport 15min City Score (članak):
    - 8 makrokategorija, jednaka važnost; po grupi najbliži POI (min udaljenost).
    - Težina w_i = exp(-λ · t_i), t_i = pješačko vrijeme (min) do najbližeg.
    - Ako je time_minutes_by_cat postavljen (Valhalla matrix time), t_i iz mreže; inače km/brzina.
    - Zbroj S ∈ [0,8], score_0_100 = (S/8)*100; API total_score = 1..10 mapiranje.
    - Negativne kategorije: legacy score_category + ista penalizacija kao compute_total_score.
    """
    cat_map = toolkit_load_category_map()
    macro_pairs: dict[str, list[tuple[float, float]]] = {m: [] for m in TOOLKIT_MACRO_ORDER}

    for cat_id, dists in dist_by_cat.items():
        cat = categories.get(cat_id)
        if cat is None:
            if not (1001 <= cat_id <= 1008):
                continue
        elif cat.get("is_negative"):
            continue
        macro = cat_map.get(cat_id)
        if not macro or macro not in macro_pairs:
            continue
        tms = time_minutes_by_cat.get(cat_id) if time_minutes_by_cat else None
        if tms is not None and len(tms) == len(dists):
            for d, t in zip(dists, tms):
                macro_pairs[macro].append((float(d), float(t)))
        else:
            for d in dists:
                macro_pairs[macro].append((float(d), _toolkit_walk_time_minutes(float(d))))

    time_source = "valhalla_matrix" if (
        time_minutes_by_cat and any(time_minutes_by_cat.values())
    ) else "derived_km_over_walk_speed"

    macro_detail: dict[str, dict] = {}
    for m in TOOLKIT_MACRO_ORDER:
        pairs = macro_pairs.get(m) or []
        if not pairs:
            macro_detail[m] = {
                "weight": 0.0,
                "nearest_km": None,
                "t_min": None,
            }
            continue
        best_d, t_min = min(pairs, key=lambda x: x[1])
        w = _toolkit_exp_weight_from_time_min(t_min)
        macro_detail[m] = {
            "weight": round(w, 6),
            "nearest_km": round(best_d, 4),
            "t_min": round(t_min, 4),
        }

    sum0_8 = sum(float(macro_detail[m]["weight"]) for m in TOOLKIT_MACRO_ORDER)
    score0_100 = (sum0_8 / 8.0) * 100.0
    base_1_10 = 1.0 + (score0_100 / 100.0) * 9.0

    neg_results: list[dict] = []
    for cat_id, dists in dist_by_cat.items():
        cat = categories.get(cat_id)
        if cat and cat.get("is_negative") and dists:
            neg_results.append(score_category(cat, dists))

    final_1_10, penalty_reason = _apply_negative_penalty_cap(base_1_10, neg_results, categories)

    cat_scores: dict[str, dict] = {
        "toolkit": {
            "method": "transform_transport_15min_toolkit",
            "timeSource": time_source,
            "walkSpeedKmh": _FIFTEEN_MIN_WALK_SPEED_KMH,
            "decayLambdaPerMin": round(_TOOLKIT_EXP_LAMBDA, 6),
            "sum0_8": round(sum0_8, 6),
            "score0_100": round(score0_100, 2),
            "macroGroups": macro_detail,
        }
    }
    for r in neg_results:
        cat_scores[str(r["category_id"])] = {
            "category_name": r.get("category_name", ""),
            "score": r["score"],
            "count": r["count"],
            "nearest_km": r["nearest_km"],
            "quality": r["quality"],
            "method": r["method"],
            "is_negative": True,
        }

    return {
        "total_score": final_1_10,
        "penalty_applied": penalty_reason,
        "category_scores": cat_scores,
    }


def _fmt_km_opt(km: float | None) -> str:
    if km is None:
        return "?"
    return f"{km:.2f}"


def _category_total_weight(cat: dict) -> float:
    """total_score_weight iz DB ako je stupac postavljen (uključujući 0); inače default_weight. ``or`` ne smije pojesti 0."""
    tsw = cat.get("total_score_weight")
    if tsw is not None:
        return float(tsw)
    return float(cat.get("default_weight", 1.0))


def _negative_penalty_cap_from_neg_results(
    base_1_10: float,
    neg_results: list[dict],
    categories: dict[int, dict],
) -> tuple[float, str | None]:
    """Zajednička kapa za negativne kategorije (compute_total_score + toolkit)."""
    penalty_reason = None
    penalty_cap = 10.0
    for r in neg_results:
        cat = categories.get(r["category_id"], {})
        cw = abs(_category_total_weight(cat))
        if cw < 6:
            continue
        nk = _fmt_km_opt(r.get("nearest_km"))
        if r["quality"] < 0.2 and 5.5 < penalty_cap:
            penalty_cap = 5.5
            penalty_reason = (
                f"Kritičan negativni faktor: {r['category_name']} "
                f"({nk} km, quality={r['quality']:.2f})"
            )
        elif r["quality"] < 0.4 and 7.0 < penalty_cap:
            penalty_cap = 7.0
            penalty_reason = (
                f"Negativni faktor u blizini: {r['category_name']} "
                f"({nk} km)"
            )
    final = round(max(1.0, min(10.0, min(base_1_10, penalty_cap))), 2)
    return final, penalty_reason


def _apply_negative_penalty_cap(
    base_1_10: float,
    neg_results: list[dict],
    categories: dict[int, dict],
) -> tuple[float, str | None]:
    """Ista logika kapa kao compute_total_score, ali polazni rezultat je toolkit 1–10."""
    return _negative_penalty_cap_from_neg_results(base_1_10, neg_results, categories)


def _merge_toolkit_sample_results(results: list[dict], categories: dict[int, dict]) -> dict:
    """Prosjek više toolkit uzoraka: prosječne w_i po makrogrupi, ponovni sum0_8 i score0_100."""
    if not results:
        return {"total_score": NO_SCORE, "penalty_applied": None, "category_scores": {}}
    if len(results) == 1:
        return results[0]
    n = len(results)

    merged_macros: dict[str, dict] = {}
    for m in TOOLKIT_MACRO_ORDER:
        wts: list[float] = []
        nearests: list[float] = []
        tmins: list[float] = []
        for r in results:
            mg = (r.get("category_scores") or {}).get("toolkit", {}).get("macroGroups", {}).get(m, {})
            wts.append(float(mg.get("weight", 0)))
            if mg.get("nearest_km") is not None:
                nearests.append(float(mg["nearest_km"]))
            if mg.get("t_min") is not None:
                tmins.append(float(mg["t_min"]))
        aw = sum(wts) / n
        merged_macros[m] = {
            "weight": round(aw, 6),
            "nearest_km": round(sum(nearests) / len(nearests), 4) if nearests else None,
            "t_min": round(sum(tmins) / len(tmins), 4) if tmins else None,
        }

    sum0_8 = sum(float(merged_macros[m]["weight"]) for m in TOOLKIT_MACRO_ORDER)
    score0_100 = (sum0_8 / 8.0) * 100.0
    base_1_10 = 1.0 + (score0_100 / 100.0) * 9.0

    worst_neg: dict[int, dict] = {}
    for r in results:
        for cid, payload in (r.get("category_scores") or {}).items():
            if cid == "toolkit" or not isinstance(payload, dict):
                continue
            if not payload.get("is_negative"):
                continue
            cid_i = int(cid)
            q = float(payload.get("quality", 1.0))
            prev = worst_neg.get(cid_i)
            if prev is None or q < float(prev.get("quality", 1.0)):
                worst_neg[cid_i] = {
                    "category_id": cid_i,
                    "category_name": payload.get("category_name", ""),
                    "quality": q,
                    "nearest_km": payload.get("nearest_km"),
                }

    neg_for_penalty = list(worst_neg.values())
    final_1_10, penalty = _apply_negative_penalty_cap(base_1_10, neg_for_penalty, categories)

    merged_cat: dict = {
        "toolkit": {
            "method": "transform_transport_15min_toolkit_hex_multi_mean",
            "walkSpeedKmh": _FIFTEEN_MIN_WALK_SPEED_KMH,
            "decayLambdaPerMin": round(_TOOLKIT_EXP_LAMBDA, 6),
            "sum0_8": round(sum0_8, 6),
            "score0_100": round(score0_100, 2),
            "macroGroups": merged_macros,
        }
    }
    for cid_i, p in worst_neg.items():
        merged_cat[str(cid_i)] = {
            "category_name": p.get("category_name", ""),
            "score": round(1.0 + p["quality"] * 9.0, 2),
            "count": 0,
            "nearest_km": p.get("nearest_km"),
            "quality": round(p["quality"], 4),
            "method": "hex_multi_sample_worst_negative",
            "is_negative": True,
        }

    return {
        "total_score": final_1_10,
        "penalty_applied": penalty,
        "category_scores": merged_cat,
    }


# Heksagon bez ijednog sadržaja NEMA ocjenu (NULL u bazi), a ne 5,0.
#
# Dosad je prazan rezultat bio 5,0 — „prosječna" ocjena za polje ili šumu. Takvih
# je u mreži 3.5 bilo 170 135 od 533 543, svi točno na 5,00, i ulazili su u
# percentil: lokacija s 4,9 bila je „bolja od 63 %", a s 5,1 „bolja od 95 %".
# Prazan heksagon nije lokacija s osrednjom ponudom nego mjesto gdje nema što
# mjeriti, pa ne ulazi ni u ocjenu ni u postotak (`update_percentiles`,
# `update_zone_ranks` preskaču NULL).
NO_SCORE = None


def compute_total_score(cat_results: list[dict], categories: dict[int, dict]) -> dict:
    if not cat_results:
        return {"total_score": NO_SCORE, "penalty_applied": None, "category_scores": {}}

    weighted_sum = 0.0
    weight_total = 0.0
    for r in cat_results:
        cat = categories.get(r["category_id"], {})
        # min 0.1: namjerni pod — čak eksplicitno 0 u DB daje minimalni doprinos u prosjeku.
        w = max(0.1, abs(_category_total_weight(cat)))
        weighted_sum += r["score"] * w
        weight_total += w

    raw = weighted_sum / weight_total if weight_total > 0 else 5.0

    neg_for_cap = [r for r in cat_results if r["is_negative"]]
    final, penalty_reason = _negative_penalty_cap_from_neg_results(raw, neg_for_cap, categories)

    cat_scores = {}
    for r in cat_results:
        cat_scores[str(r["category_id"])] = {
            "category_name": r.get("category_name", ""),
            "score": r["score"],
            "count": r["count"],
            "nearest_km": r["nearest_km"],
            "quality": r["quality"],
            "method": r["method"],
            "is_negative": r["is_negative"],
        }

    return {
        "total_score": final,
        "penalty_applied": penalty_reason,
        "category_scores": cat_scores,
    }


def _merge_sample_results(results: list[dict], categories: dict[int, dict]) -> dict:
    """Prosjek više compute_total_score rezultata (više uzoraka u istom hexu)."""
    if not results:
        return {"total_score": NO_SCORE, "penalty_applied": None, "category_scores": {}}
    if len(results) == 1:
        return results[0]
    # Prazan uzorak (vrh heksa bez ičega u dohvatu) nema ocjenu — ne smije ući
    # u prosjek kao 5,0, inače rub heksa diže ili spušta ocjenu centra.
    scored_totals = [r["total_score"] for r in results if r.get("total_score") is not None]
    avg_total = round(sum(scored_totals) / len(scored_totals), 2) if scored_totals else NO_SCORE
    penalty = next((r.get("penalty_applied") for r in results if r.get("penalty_applied")), None)
    merged_cats: dict = {}
    all_keys: set[str] = set()
    for r in results:
        for k in r.get("category_scores") or {}:
            if k != "__meta__":
                all_keys.add(k)
    for k in all_keys:
        scores: list[float] = []
        qualities: list[float] = []
        nearests: list[float] = []
        counts: list[int] = []
        name = ""
        is_neg = False
        for r in results:
            c = (r.get("category_scores") or {}).get(k)
            if not c:
                continue
            scores.append(float(c["score"]))
            qualities.append(float(c["quality"]))
            if c.get("nearest_km") is not None:
                nearests.append(float(c["nearest_km"]))
            counts.append(int(c.get("count", 0)))
            name = c.get("category_name", name)
            is_neg = bool(c.get("is_negative", is_neg))
        if not scores:
            continue
        merged_cats[k] = {
            "category_name": name,
            "score": round(sum(scores) / len(scores), 2),
            "quality": round(sum(qualities) / len(qualities), 4),
            "nearest_km": round(sum(nearests) / len(nearests), 4) if nearests else None,
            "count": max(counts) if counts else 0,
            "method": "hex_multi_sample_mean",
            "is_negative": categories.get(int(k), {}).get("is_negative", is_neg),
        }
    return {
        "total_score": avg_total,
        "penalty_applied": penalty,
        "category_scores": merged_cats,
    }


def build_cat_results(
    dist_by_cat: dict[int, list[float]],
    categories: dict[int, dict],
) -> list[dict]:
    """Gradi listu rezultata po kategoriji iz POI udaljenosti (legacy profil)."""
    out = []
    for cat_id, dists in dist_by_cat.items():
        cat = categories.get(cat_id)
        if cat is None:
            continue
        out.append(score_category(cat, dists))
    return out


def _cell_to_parent_at_res(hex_id: str, target_res: int) -> str | None:
    """Vraća H3 ID roditelja na traženoj rezoluciji (h3-py 4.x / 3.x)."""
    try:
        if hasattr(h3, "cell_to_parent"):
            return h3.cell_to_parent(hex_id, target_res)
        if hasattr(h3, "h3_to_parent"):
            return h3.h3_to_parent(hex_id, target_res)
    except Exception:
        return None
    return None


def _score_at_point(
    *,
    profile: str,
    all_pois: dict[int, np.ndarray],
    plat: float,
    plon: float,
    categories: dict[int, dict],
    routing_mode: str,
    detour_factor: float,
    valhalla_url: str,
) -> tuple[bool, dict]:
    """Jedna lokacija: udaljenosti → ukupni rezultat. ``profile`` mora biti normaliziran (legacy | 15min_city)."""
    if profile == SCORING_15MIN_CITY:
        dist_by_cat, tmin_by_cat = get_poi_distances_with_toolkit_times(
            all_pois,
            plat,
            plon,
            routing_mode=routing_mode,
            detour_factor=detour_factor,
            valhalla_url=valhalla_url,
            scoring_profile=profile,
        )
        has_any = _toolkit_dist_has_macro_coverage(dist_by_cat)
        return has_any, compute_toolkit_15min_total(
            dist_by_cat, categories, time_minutes_by_cat=tmin_by_cat
        )

    dist_by_cat = get_poi_distances(
        all_pois,
        plat,
        plon,
        routing_mode=routing_mode,
        detour_factor=detour_factor,
        valhalla_url=valhalla_url,
    )
    cat_results = build_cat_results(dist_by_cat, categories)
    has_any = bool(cat_results)
    return has_any, compute_total_score(cat_results, categories)


def compute_hex_score_with_fallback(
    hex_id: str,
    resolution: int,
    all_pois: dict[int, np.ndarray],
    categories: dict[int, dict],
    *,
    parent_fallback_enabled: bool,
    parent_max_depth: int,
    parent_min_res: int,
    routing_mode: str = ROUTING_EUCLIDEAN,
    detour_factor: float = DEFAULT_DETOUR_FACTOR,
    valhalla_url: str = DEFAULT_VALHALLA_URL,
    hex_samples: int = 1,
    scoring_profile: str = SCORING_LEGACY,
) -> tuple[dict, dict | None]:
    """
    Računa score za hex koristeći in-memory POI cache.
    hex_samples > 1: više točaka (centar + rub) → prosjek ocjena (realnije za velike ćelije).
    routing_mode: euclidean / detour / valhalla.
    scoring_profile: legacy (science decay) | 15min_city (Transform Transport 8-stupaca, vidi HEX_SCORE_V2_REFERENCE.md).
    Ako nema POI-ja ni na jednom uzorku, roditeljski H3 fallback (jedna točka = centar parenta).
    """
    hex_samples = max(1, min(int(hex_samples), 7))
    sample_points = _hex_sample_latlons(hex_id, hex_samples)
    prof = _normalize_scoring_profile(scoring_profile)

    sample_results: list[dict] = []
    any_cat_results = False

    for plat, plon in sample_points:
        has_any, one = _score_at_point(
            profile=prof,
            all_pois=all_pois,
            plat=plat,
            plon=plon,
            categories=categories,
            routing_mode=routing_mode,
            detour_factor=detour_factor,
            valhalla_url=valhalla_url,
        )
        if has_any:
            any_cat_results = True
        sample_results.append(one)

    merge_fn = (
        _merge_toolkit_sample_results if prof == SCORING_15MIN_CITY else _merge_sample_results
    )
    result = sample_results[0] if len(sample_results) == 1 else merge_fn(sample_results, categories)

    meta_ms: dict | None = None
    if hex_samples > 1:
        meta_ms = {
            "hexMultiSample": True,
            "sampleCount": len(sample_points),
            "routingMode": routing_mode,
            "scoringProfile": prof,
        }
    elif prof == SCORING_15MIN_CITY:
        meta_ms = {"scoringProfile": prof}

    if prof == SCORING_15MIN_CITY:
        if meta_ms is None:
            meta_ms = {}
        tk = (result.get("category_scores") or {}).get("toolkit", {})
        meta_ms["toolkitScore0_100"] = tk.get("score0_100")
        meta_ms["toolkitDecayLambdaPerMin"] = round(_TOOLKIT_EXP_LAMBDA, 6)

    if any_cat_results:
        return result, meta_ms

    if not parent_fallback_enabled or resolution <= parent_min_res:
        return result, meta_ms

    depth = min(parent_max_depth, resolution - parent_min_res)
    for step in range(1, depth + 1):
        parent_res = resolution - step
        if parent_res < parent_min_res:
            break
        parent_id = _cell_to_parent_at_res(hex_id, parent_res)
        if not parent_id:
            break
        plat, plon = _cell_to_latlng(parent_id)
        has_any_p, result_p = _score_at_point(
            profile=prof,
            all_pois=all_pois,
            plat=plat,
            plon=plon,
            categories=categories,
            routing_mode=routing_mode,
            detour_factor=detour_factor,
            valhalla_url=valhalla_url,
        )
        if not has_any_p:
            continue
        meta = {
            "imputedFromParent": True,
            "parentH3": parent_id,
            "parentResolution": parent_res,
            "childResolution": resolution,
            "stepsUp": step,
            "method": "parent_h3_fallback",
        }
        if meta_ms:
            meta = {**meta_ms, **meta}
        return result_p, meta

    return result, meta_ms


# ══════════════════════════════════════════════════════════════
#  H3 HELPERS
# ══════════════════════════════════════════════════════════════

def _cell_to_latlng(hex_id: str) -> tuple[float, float]:
    if hasattr(h3, "cell_to_latlng"):
        return h3.cell_to_latlng(hex_id)
    return h3.h3_to_geo(hex_id)


def _hex_sample_latlons(hex_id: str, n: int) -> list[tuple[float, float]]:
    """
    Točke unutar H3 ćelije za prosječni score.
    n=1: samo centar. n=7: centar + 6 vrhova heksagona. Ostalo: centar + ravnomjerno s ruba.
    """
    n = max(1, min(n, 7))
    center = _cell_to_latlng(hex_id)
    if n <= 1:
        return [center]
    try:
        boundary = list(h3.cell_to_boundary(hex_id))
    except Exception:
        return [center] * n
    if n == 7:
        return [center] + boundary[:6]
    pts: list[tuple[float, float]] = [center]
    need = n - 1
    if need <= len(boundary):
        step = max(1.0, len(boundary) / need)
        for i in range(need):
            idx = min(int(i * step), len(boundary) - 1)
            pts.append(boundary[idx])
    else:
        pts.extend(boundary[:need])
    return pts[:n]


def _cells_for_bbox(bbox: dict[str, float], resolution: int) -> list[str]:
    polygon_coords = [
        (bbox["north"], bbox["west"]),
        (bbox["north"], bbox["east"]),
        (bbox["south"], bbox["east"]),
        (bbox["south"], bbox["west"]),
    ]
    if hasattr(h3, "polygon_to_cells") and hasattr(h3, "LatLngPoly"):
        return list(h3.polygon_to_cells(h3.LatLngPoly(polygon_coords), resolution))
    if hasattr(h3, "polyfill_geojson"):
        geojson = {
            "type": "Polygon",
            "coordinates": [[
                [bbox["west"], bbox["north"]],
                [bbox["east"], bbox["north"]],
                [bbox["east"], bbox["south"]],
                [bbox["west"], bbox["south"]],
                [bbox["west"], bbox["north"]],
            ]],
        }
        return list(h3.polyfill_geojson(geojson, resolution))
    raise RuntimeError("Instaliraj h3 >= 4.0 (pip install h3)")


def _haversine(lat1, lon1, lat2, lon2) -> float:
    r_km = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(
        math.radians(lat2)
    ) * math.sin(dlon / 2) ** 2
    return r_km * 2 * math.asin(math.sqrt(a))


def _nearby_points(
    pts: np.ndarray, lat: float, lon: float, radius_km: float
) -> tuple[np.ndarray, np.ndarray]:
    """Bbox pre-filter + euklidska udaljenost (km) za svaki kandidat; prazan drugi array ako nema točaka."""
    cos_lat = math.cos(math.radians(lat))
    lat_d = radius_km / 111.0
    lon_d = radius_km / (111.0 * cos_lat) if cos_lat > 1e-6 else lat_d
    mask = (
        (pts[:, 0] >= lat - lat_d)
        & (pts[:, 0] <= lat + lat_d)
        & (pts[:, 1] >= lon - lon_d)
        & (pts[:, 1] <= lon + lon_d)
    )
    cands = pts[mask]
    if len(cands) == 0:
        return cands, np.empty(0)
    dlat = (cands[:, 0] - lat) * 111.0
    dlon = (cands[:, 1] - lon) * 111.0 * cos_lat
    return cands, np.sqrt(dlat * dlat + dlon * dlon)


# ══════════════════════════════════════════════════════════════
#  DB: BBOX, CATEGORIES, POI CONFIGS
# ══════════════════════════════════════════════════════════════

def fetch_bbox_from_zagreb_boundary(conn) -> dict[str, float]:
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT
                ST_YMin(env::geometry)::double precision AS south,
                ST_XMin(env::geometry)::double precision AS west,
                ST_YMax(env::geometry)::double precision AS north,
                ST_XMax(env::geometry)::double precision AS east
            FROM (
                SELECT ST_Envelope(ST_Transform(ST_Collect(geom), 4326)) AS env
                FROM "Zagreb_boundary"
            ) sub
        """)
        row = cur.fetchone()
        if not row or row[0] is None:
            raise ValueError("Prazan rezultat za Zagreb_boundary")
        south, west, north, east = float(row[0]), float(row[1]), float(row[2]), float(row[3])
        log.info("Bbox iz Zagreb_boundary (WGS84): S=%.5f W=%.5f N=%.5f E=%.5f", south, west, north, east)
        return {"south": south, "west": west, "north": north, "east": east}
    finally:
        cur.close()


def fetch_bbox_from_admin_area(conn, area_key: str) -> dict[str, float]:
    """Izvlači WGS84 bounding box iz Admin_areas tablice (geom je u SRID 3765)."""
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT
                ST_YMin(ST_Transform(geom::geometry, 4326)) AS south,
                ST_XMin(ST_Transform(geom::geometry, 4326)) AS west,
                ST_YMax(ST_Transform(geom::geometry, 4326)) AS north,
                ST_XMax(ST_Transform(geom::geometry, 4326)) AS east
            FROM "Admin_areas"
            WHERE area_key = %s
            LIMIT 1
            """,
            (area_key,),
        )
        row = cur.fetchone()
        if not row or any(v is None for v in row):
            raise ValueError(f"area_key '{area_key}' nije pronađen ili nema geometry")
        south, west, north, east = map(float, row)
        log.info("Bbox iz Admin_areas[%s] (WGS84): S=%.5f W=%.5f N=%.5f E=%.5f", area_key, south, west, north, east)
        return {"south": south, "west": west, "north": north, "east": east}
    finally:
        cur.close()


def resolve_bbox(conn, area_key: str | None = None) -> dict[str, float]:
    # Explicit --area-key iz CLI-a (najviši prioritet)
    if area_key:
        try:
            return fetch_bbox_from_admin_area(conn, area_key)
        except Exception as e:
            log.error("Ne mogu dohvatiti bbox za area_key='%s': %s — prekidam.", area_key, e)
            raise

    if os.environ.get("USE_ZAGREB_BBOX", "1").strip() in ("0", "false", "no"):
        log.info("USE_ZAGREB_BBOX=0 — koristim DEFAULT_BBOX")
        return dict(DEFAULT_BBOX)

    keys = ("BBOX_SOUTH", "BBOX_WEST", "BBOX_NORTH", "BBOX_EAST")
    raw = {k: os.environ.get(k, "").strip() for k in keys}
    if all(raw[k] for k in keys):
        log.info("Bbox iz env varijabli (BBOX_*)")
        return {
            "south": float(raw["BBOX_SOUTH"]),
            "west": float(raw["BBOX_WEST"]),
            "north": float(raw["BBOX_NORTH"]),
            "east": float(raw["BBOX_EAST"]),
        }

    try:
        return fetch_bbox_from_zagreb_boundary(conn)
    except Exception as e:
        log.warning("Ne mogu učitati bbox iz Zagreb_boundary (%s) — fallback DEFAULT_BBOX", e)
        return dict(DEFAULT_BBOX)


def load_categories(conn) -> dict[int, dict]:
    """Čita tablicu Categories — za scoring weights i parametre."""
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT
                "Id", "Name", "DefaultWeight", "IsNegative",
                "DistanceDecayFactorKm", "NegativeImpactMaxDistanceKm",
                "TopNPois", "TotalScoreWeight"
            FROM "Categories"
        """)
        cats = {}
        for row in cur.fetchall():
            cats[row[0]] = {
                "id": row[0],
                "name": row[1],
                "default_weight": float(row[2]) if row[2] is not None else 1.0,
                "is_negative": bool(row[3]),
                "distance_decay_factor_km": float(row[4]) if row[4] is not None else None,
                "negative_impact_max_distance_km": float(row[5]) if row[5] is not None else None,
                "top_n_pois": int(row[6]) if row[6] is not None else None,
                "total_score_weight": float(row[7]) if row[7] is not None else None,
            }
        log.info("Učitano %s kategorija iz Categories", len(cats))
        return cats
    finally:
        cur.close()


def _detect_srid(cur, table_name: str, geom_col: str = "geom") -> int:
    try:
        cur.execute(
            "SELECT srid FROM geometry_columns WHERE f_table_name = %s AND f_geometry_column = %s LIMIT 1",
            (table_name, geom_col),
        )
        row = cur.fetchone()
        if row and row[0] and row[0] != 0:
            return int(row[0])
    except Exception:
        pass
    try:
        cur.execute(f'SELECT ST_SRID(geom) FROM "{table_name}" WHERE geom IS NOT NULL LIMIT 1')
        row = cur.fetchone()
        if row and row[0] and row[0] != 0:
            return int(row[0])
    except Exception:
        pass
    return 3765


def load_poi_configs(conn) -> list[dict]:
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT "TableName", "CategoryId", "GeomType", "TypeColumn", "TypeValues",
                   "OverridesGenericFclasses"
            FROM "Configuration"
            WHERE "CategoryId" IS NOT NULL AND "GeomType" = 'Point'
        """)
        rows = cur.fetchall()
        configs = []
        for table_name, cat_id, geom_type, type_col, type_vals, overrides in rows:
            srid = _detect_srid(cur, table_name)
            configs.append({
                "table": table_name,
                "category_id": cat_id,
                "type_column": type_col,
                "type_values": type_vals,
                "overrides_generic_fclasses": overrides,
                "srid": srid,
            })
            log.info("  %s → categoryId=%s, SRID=%s", table_name, cat_id, srid)
    finally:
        cur.close()
    log.info("Učitano %s POI config zapisa iz Configuration", len(configs))
    return configs


# ══════════════════════════════════════════════════════════════
#  IN-MEMORY POI CACHE  (jednom učitaj, beskonačno brzo traži)
# ══════════════════════════════════════════════════════════════

def load_all_pois(conn, poi_configs: list[dict]) -> dict[int, np.ndarray]:
    """
    Učitava SVE POI-e iz baze u memoriju jednom na početku.
    Vraća {cat_id: ndarray shape (N,2) — kolone [lat, lon]}.
    Eliminira N DB upita po hexu.
    """
    log.info("Učitavam sve POI-e u memoriju (jednom)...")

    # Build set of fclass values claimed by authoritative (dedicated) configs.
    # Any other config that would query these fclass values will have them excluded.
    claimed_fclasses: set[str] = set()
    for cfg in poi_configs:
        overrides = cfg.get("overrides_generic_fclasses")
        if overrides:
            for fc in overrides:
                claimed_fclasses.add(fc.lower())
    if claimed_fclasses:
        log.info("Claimed fclasses (authoritative): %s", claimed_fclasses)

    all_pois: dict[int, list[tuple[float, float]]] = {}
    cur = conn.cursor()
    try:
        for cfg in poi_configs:
            table = cfg["table"]
            cat_id = cfg["category_id"]
            srid = cfg.get("srid", 3765)
            type_col = cfg.get("type_column")
            type_vals = cfg.get("type_values")
            overrides = cfg.get("overrides_generic_fclasses")

            # If this config is NOT an authoritative override, remove claimed fclasses
            # from its type_vals so dedicated tables take priority.
            if not overrides and claimed_fclasses:
                if type_vals:
                    original_count = len(type_vals)
                    type_vals = [v for v in type_vals if v.lower() not in claimed_fclasses]
                    if len(type_vals) < original_count:
                        log.info("  %s: filtered %d→%d type_vals (claimed by dedicated config)",
                                 table, original_count, len(type_vals))
                    if not type_vals:
                        log.info("  %s: all type_vals claimed, skipping table entirely", table)
                        continue
                elif type_col:
                    # type_vals is None (no filter = all fclasses) but table has a type column.
                    # Exclude claimed fclasses via NOT IN so dedicated tables take priority.
                    type_vals = None  # keep None so the IN clause below is skipped

            type_filter = ""
            params: list = []
            if type_col and type_vals:
                placeholders = ",".join(["%s"] * len(type_vals))
                type_filter = f'AND "{type_col}" IN ({placeholders})'
                params = list(type_vals)
            elif not overrides and type_col and claimed_fclasses and not type_vals:
                # Generic table with no TypeValues: exclude claimed fclasses via NOT IN
                placeholders = ",".join(["%s"] * len(claimed_fclasses))
                type_filter = f'AND "{type_col}" NOT IN ({placeholders})'
                params = list(claimed_fclasses)

            geom_safe = f"ST_SetSRID(geom, {srid})"
            if srid == 4326:
                lat_expr = f"ST_Y({geom_safe})"
                lon_expr = f"ST_X({geom_safe})"
            else:
                lat_expr = f"ST_Y(ST_Transform({geom_safe}, 4326))"
                lon_expr = f"ST_X(ST_Transform({geom_safe}, 4326))"

            sql = f"""
                SELECT {lat_expr} AS lat, {lon_expr} AS lon
                FROM "{table}"
                WHERE geom IS NOT NULL {type_filter}
            """
            cur.execute(sql, params)
            rows = cur.fetchall()

            pts = all_pois.setdefault(cat_id, [])
            for lat, lon in rows:
                if lat is not None and lon is not None:
                    pts.append((float(lat), float(lon)))
            log.info("  %-30s cat=%-3s  %d POI-a", table, cat_id, len(rows))
    finally:
        cur.close()

    result = {cat_id: np.array(pts, dtype=np.float64)
              for cat_id, pts in all_pois.items() if pts}
    total = sum(len(v) for v in result.values())
    log.info("POI cache gotov: %d kategorija, %d POI-a ukupno", len(result), total)
    return result


def fetch_poi_distances_fast(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    max_distance_km: float = POI_RADIUS_KM,
) -> dict[int, list[float]]:
    """
    Euclidean in-memory (Numpy vektorizacija, ~100× brže od SQL upita).
    """
    distances_by_cat: dict[int, list[float]] = {}
    for cat_id, pts in all_pois.items():
        _, euc = _nearby_points(pts, center_lat, center_lon, max_distance_km)
        if len(euc) == 0:
            continue
        within = euc[euc <= max_distance_km].tolist()
        if within:
            distances_by_cat[cat_id] = within
    return distances_by_cat


# ══════════════════════════════════════════════════════════════
#  ROUTING BACKENDS
# ══════════════════════════════════════════════════════════════

def fetch_poi_distances_detour(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    factor: float = DEFAULT_DETOUR_FACTOR,
    max_distance_km: float = POI_RADIUS_KM,
) -> dict[int, list[float]]:
    """
    Euclidean × detour_factor ≈ pješačka mrežna udaljenost.
    Pre-filter bbox sužen (max_distance_km / factor) da ne uključimo previše.
    """
    pre_radius = max_distance_km / factor
    result: dict[int, list[float]] = {}
    for cat_id, pts in all_pois.items():
        _, euc = _nearby_points(pts, center_lat, center_lon, pre_radius)
        if len(euc) == 0:
            continue
        network = euc * factor
        within = network[network <= max_distance_km].tolist()
        if within:
            result[cat_id] = within
    return result


def _valhalla_collect_candidates(
    center_lat: float,
    center_lon: float,
    all_pois: dict[int, np.ndarray],
    max_distance_km: float,
) -> list[tuple[float, float, float, int]]:
    """(lat, lon, euclidean_km, cat_id) unutar max_distance_km od centra."""
    expanded = max_distance_km * _VALHALLA_BBOX_EXPAND
    _all_cands: list[tuple[float, float, float, int]] = []
    for cat_id, pts in all_pois.items():
        cands, euc = _nearby_points(pts, center_lat, center_lon, expanded)
        if len(cands) == 0:
            continue
        keep = euc <= max_distance_km
        kept = cands[keep]
        kept_euc = euc[keep]
        for i, (lat, lon) in enumerate(kept):
            _all_cands.append((float(lat), float(lon), float(kept_euc[i]), cat_id))
    return _all_cands


def _valhalla_dist_by_idx_to_by_cat(
    dist_by_idx: dict[int, float],
    cat_indices: dict[int, list[int]],
    max_distance_km: float,
) -> dict[int, list[float]]:
    result: dict[int, list[float]] = {}
    for cat_id, indices in cat_indices.items():
        dists = [
            dist_by_idx[i]
            for i in indices
            if i in dist_by_idx and dist_by_idx[i] <= max_distance_km
        ]
        if dists:
            result[cat_id] = dists
    return result


def _valhalla_run_matrix(
    sources: list[dict],
    flat_targets: list[dict],
    valhalla_url: str,
) -> list[dict[int, tuple[float, float | None]]] | None:
    """
    Jedan ili više izvora × batch targeta.
    Vraća [source_idx][global_target_idx] = (km, time_sec | None) ili None pri grešci.
    """
    global _valhalla_warn_count
    if not flat_targets:
        return [{} for _ in sources]

    url = valhalla_url.rstrip("/") + "/sources_to_targets"
    batch_size = _VALHALLA_BATCH_TARGETS
    per_source: list[dict[int, tuple[float, float | None]]] = [dict() for _ in sources]

    for batch_start in range(0, len(flat_targets), batch_size):
        batch_targets = flat_targets[batch_start: batch_start + batch_size]
        payload = json.dumps({
            "sources": sources,
            "targets": batch_targets,
            "costing": "pedestrian",
        }).encode()
        req = _urlrequest.Request(
            url, data=payload, headers={"Content-Type": "application/json"}, method="POST"
        )
        try:
            with _urlrequest.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read())
        except Exception as exc:
            if _valhalla_warn_count < _VALHALLA_WARN_MAX:
                body = ""
                if hasattr(exc, "read"):
                    try:
                        body = exc.read().decode(errors="replace")[:200]
                    except Exception:
                        pass
                log.warning("Valhalla matrix error: %s %s", exc, body)
                _valhalla_warn_count += 1
                if _valhalla_warn_count == _VALHALLA_WARN_MAX:
                    log.warning("Further Valhalla errors suppressed (limit %d).", _VALHALLA_WARN_MAX)
            return None

        rows = data.get("sources_to_targets") or []
        for si in range(len(sources)):
            row = rows[si] if si < len(rows) else []
            for entry in row:
                local_idx = entry.get("to_index")
                dist_km = entry.get("distance")
                if local_idx is None or dist_km is None:
                    continue
                global_idx = batch_start + int(local_idx)
                if float(dist_km) >= _VALHALLA_UNREACHABLE:
                    continue
                t_raw = entry.get("time")
                t_sec = float(t_raw) if t_raw is not None else None
                per_source[si][global_idx] = (float(dist_km), t_sec)
    return per_source


def _valhalla_time_minutes_by_idx_to_by_cat(
    time_sec_by_idx: dict[int, float],
    cat_indices: dict[int, list[int]],
    dist_by_idx: dict[int, float],
    max_distance_km: float,
) -> dict[int, list[float]]:
    """Minute hoda po kategoriji (paralelno s dist listama)."""
    result: dict[int, list[float]] = {}
    for cat_id, indices in cat_indices.items():
        tlist: list[float] = []
        for i in indices:
            if i not in dist_by_idx or dist_by_idx[i] > max_distance_km:
                continue
            if i in time_sec_by_idx:
                tlist.append(time_sec_by_idx[i] / 60.0)
            else:
                tlist.append(_toolkit_walk_time_minutes(dist_by_idx[i]))
        if tlist:
            result[cat_id] = tlist
    return result


def _valhalla_build_dist_and_time(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    valhalla_url: str,
    max_distance_km: float,
) -> tuple[dict[int, list[float]], dict[int, list[float]] | None, bool]:
    """
    Jedan matrix poziv: udaljenosti (km) + opcionalno minute pješke iz Valhalle time polja.
    Treći return: True ako su barem neki time_sec prisutni.
    """
    _all_cands = _valhalla_collect_candidates(center_lat, center_lon, all_pois, max_distance_km)

    if len(_all_cands) > _VALHALLA_MAX_CANDIDATES:
        _all_cands.sort(key=lambda x: x[2])
        _all_cands = _all_cands[:_VALHALLA_MAX_CANDIDATES]

    flat_targets: list[dict] = []
    cat_indices: dict[int, list[int]] = {}
    for lat, lon, _euc, cat_id in _all_cands:
        idx = len(flat_targets)
        flat_targets.append({"lat": round(lat, 6), "lon": round(lon, 6)})
        cat_indices.setdefault(cat_id, []).append(idx)

    if not flat_targets:
        return {}, None, False

    source = {"lat": round(center_lat, 6), "lon": round(center_lon, 6)}
    per_source = _valhalla_run_matrix([source], flat_targets, valhalla_url)
    if per_source is None:
        d0 = fetch_poi_distances_fast(all_pois, center_lat, center_lon, max_distance_km)
        return d0, None, False

    combined = per_source[0]
    dist_by_idx = {i: v[0] for i, v in combined.items()}
    time_sec_by_idx: dict[int, float] = {}
    any_time = False
    for i, v in combined.items():
        if v[1] is not None:
            time_sec_by_idx[i] = v[1]
            any_time = True

    dist_by_cat = _valhalla_dist_by_idx_to_by_cat(dist_by_idx, cat_indices, max_distance_km)
    if not any_time:
        return dist_by_cat, None, False

    tmin_by_cat = _valhalla_time_minutes_by_idx_to_by_cat(
        time_sec_by_idx, cat_indices, dist_by_idx, max_distance_km
    )
    return dist_by_cat, tmin_by_cat, True


def fetch_poi_distances_valhalla(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    valhalla_url: str = DEFAULT_VALHALLA_URL,
    max_distance_km: float = POI_RADIUS_KM,
) -> dict[int, list[float]]:
    """
    Valhalla sources_to_targets (pedestrian costing) — realne pješačke udaljenosti.

    Bbox pre-filter se širi za _VALHALLA_BBOX_EXPAND da uhvati POI-e koje
    routing obilazi (rijeke, željeznice, zgrade). Valhalla vraća udaljenosti
    u km; filtriramo one unutar max_distance_km.

    Fallback na Euclidean ako Valhalla nije dostupna ili vrati grešku.
    """
    d, _, _ = _valhalla_build_dist_and_time(
        all_pois, center_lat, center_lon, valhalla_url, max_distance_km
    )
    return d


def get_poi_distances(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    routing_mode: str = ROUTING_EUCLIDEAN,
    detour_factor: float = DEFAULT_DETOUR_FACTOR,
    valhalla_url: str = DEFAULT_VALHALLA_URL,
    max_distance_km: float = POI_RADIUS_KM,
) -> dict[int, list[float]]:
    """Dispatcher: odabire routing backend prema routing_mode."""
    if routing_mode == ROUTING_VALHALLA:
        return fetch_poi_distances_valhalla(
            all_pois, center_lat, center_lon, valhalla_url, max_distance_km
        )
    if routing_mode == ROUTING_DETOUR:
        return fetch_poi_distances_detour(
            all_pois, center_lat, center_lon, detour_factor, max_distance_km
        )
    return fetch_poi_distances_fast(all_pois, center_lat, center_lon, max_distance_km)


def get_poi_distances_with_toolkit_times(
    all_pois: dict[int, np.ndarray],
    center_lat: float,
    center_lon: float,
    routing_mode: str,
    detour_factor: float,
    valhalla_url: str,
    scoring_profile: str,
) -> tuple[dict[int, list[float]], dict[int, list[float]] | None]:
    """
    Jedan Valhalla matrix kad treba toolkit + network time; inače običan get_poi_distances.
    ``scoring_profile`` mora biti već normaliziran (vidi ``_normalize_scoring_profile``).
    """
    if scoring_profile == SCORING_15MIN_CITY and routing_mode == ROUTING_VALHALLA and _TOOLKIT_USE_NETWORK_TIME:
        dist_by_cat, tmin_by_cat, has_net = _valhalla_build_dist_and_time(
            all_pois, center_lat, center_lon, valhalla_url, POI_RADIUS_KM
        )
        if has_net and tmin_by_cat is not None:
            return dist_by_cat, tmin_by_cat
        return dist_by_cat, None
    d = get_poi_distances(
        all_pois, center_lat, center_lon,
        routing_mode=routing_mode,
        detour_factor=detour_factor,
        valhalla_url=valhalla_url,
    )
    return d, None


# ══════════════════════════════════════════════════════════════
#  FETCH POI + COMPUTE DISTANCES  (legacy — koristi se samo u fallback starom načinu)
# ══════════════════════════════════════════════════════════════

def fetch_poi_distances(
    conn,
    center_lat: float,
    center_lon: float,
    poi_configs: list[dict],
) -> dict[int, list[float]]:
    """
    Za svaki categoryId vraća listu udaljenosti (km) od centra hexa do POI-a.
    """
    lat_d = POI_RADIUS_KM / 111.0
    lon_d = POI_RADIUS_KM / (111.0 * math.cos(math.radians(center_lat)))
    south, north = center_lat - lat_d, center_lat + lat_d
    west, east = center_lon - lon_d, center_lon + lon_d

    cur = conn.cursor()
    distances_by_cat: dict[int, list[float]] = {}

    try:
        for cfg in poi_configs:
            table = cfg["table"]
            cat_id = cfg["category_id"]
            srid = cfg.get("srid", 3765)
            type_col = cfg.get("type_column")
            type_vals = cfg.get("type_values")

            type_filter = ""
            if type_col and type_vals:
                placeholders = ",".join(["%s"] * len(type_vals))
                type_filter = f'AND "{type_col}" IN ({placeholders})'

            geom_safe = f"ST_SetSRID(geom, {srid})"
            bbox_expr = f"ST_Transform(ST_MakeEnvelope({west}, {south}, {east}, {north}, 4326), {srid})"

            if srid == 4326:
                lat_expr = f"ST_Y({geom_safe})"
                lon_expr = f"ST_X({geom_safe})"
            else:
                lat_expr = f"ST_Y(ST_Transform({geom_safe}, 4326))"
                lon_expr = f"ST_X(ST_Transform({geom_safe}, 4326))"

            sql = f"""
                SELECT {lat_expr} AS lat, {lon_expr} AS lon
                FROM "{table}"
                WHERE geom IS NOT NULL
                  AND ST_Intersects({geom_safe}, {bbox_expr})
                  {type_filter}
            """
            params = list(type_vals) if (type_col and type_vals) else []
            cur.execute(sql, params)

            for lat, lon in cur.fetchall():
                if lat is None or lon is None:
                    continue
                d = _haversine(center_lat, center_lon, float(lat), float(lon))
                if d <= POI_RADIUS_KM:
                    if cat_id not in distances_by_cat:
                        distances_by_cat[cat_id] = []
                    distances_by_cat[cat_id].append(d)
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()

    return distances_by_cat


# ══════════════════════════════════════════════════════════════
#  DB: UPSERT + PERCENTILES
# ══════════════════════════════════════════════════════════════

def upsert_batch(conn, batch: list[dict]) -> None:
    old_ac = conn.autocommit
    conn.autocommit = False
    cur = conn.cursor()
    try:
        psycopg2.extras.execute_batch(
            cur,
            """
            INSERT INTO hex_scores (
                h3_index, resolution, center_lat, center_lon,
                total_score, category_scores,
                score_mobility, score_amenities, score_education,
                score_health, score_environment, score_safety,
                computed_at, scoring_version
            ) VALUES (
                %(h3_index)s, %(resolution)s,
                %(center_lat)s, %(center_lon)s,
                %(total_score)s, %(category_scores)s::jsonb,
                %(score_mobility)s, %(score_amenities)s,
                %(score_education)s, %(score_health)s,
                %(score_environment)s, %(score_safety)s,
                %(computed_at)s, %(scoring_version)s
            )
            ON CONFLICT (h3_index) DO UPDATE SET
                total_score       = EXCLUDED.total_score,
                category_scores   = EXCLUDED.category_scores,
                score_mobility    = EXCLUDED.score_mobility,
                score_amenities   = EXCLUDED.score_amenities,
                score_education   = EXCLUDED.score_education,
                score_health      = EXCLUDED.score_health,
                score_environment = EXCLUDED.score_environment,
                score_safety      = EXCLUDED.score_safety,
                computed_at       = EXCLUDED.computed_at,
                scoring_version   = EXCLUDED.scoring_version
            """,
            batch,
            page_size=100,
        )
        conn.commit()
    except Exception as e:
        conn.rollback()
        log.error("Upsert error: %s", e)
        raise
    finally:
        cur.close()
        conn.autocommit = old_ac


def update_percentiles(conn, version: str, resolution: int, bbox: dict[str, float]) -> None:
    log.info("Računam percentile rankove...")
    old_ac = conn.autocommit
    conn.autocommit = False
    cur = conn.cursor()
    try:
        # Samo heksagoni s ocjenom (v. NO_SCORE). Bez `IS NOT NULL` Postgres bi
        # NULL-ove poredao NA KRAJ i dao im percentil 100.
        cur.execute(
            """
            UPDATE hex_scores hs
            SET percentile_rank = subq.pct
            FROM (
                SELECT h3_index,
                       ROUND((PERCENT_RANK() OVER (
                           PARTITION BY resolution, scoring_version
                           ORDER BY total_score
                       ) * 100)::numeric, 1) AS pct
                FROM hex_scores
                WHERE scoring_version = %s AND resolution = %s
                  AND total_score IS NOT NULL
            ) subq
            WHERE hs.h3_index = subq.h3_index AND hs.scoring_version = %s
            """,
            (version, resolution, version),
        )
        # Heksagon bez ocjene nema ni postotak — i ne smije zadržati onaj iz
        # prijašnjeg izračuna, kad je još nosio izmišljenih 5,0.
        cur.execute(
            """
            UPDATE hex_scores SET percentile_rank = NULL
            WHERE scoring_version = %s AND resolution = %s
              AND total_score IS NULL AND percentile_rank IS NOT NULL
            """,
            (version, resolution),
        )
        conn.commit()

        cur.execute(
            """
            INSERT INTO scoring_metadata (
                scoring_version, hex_count, resolution,
                bbox_south, bbox_west, bbox_north, bbox_east,
                avg_score, min_score, max_score, computed_at
            )
            SELECT %s, COUNT(total_score), %s, %s, %s, %s, %s,
                   ROUND(AVG(total_score)::numeric, 2),
                   MIN(total_score), MAX(total_score), NOW()
            FROM hex_scores
            WHERE scoring_version = %s AND resolution = %s
            ON CONFLICT (scoring_version) DO UPDATE SET
                hex_count   = EXCLUDED.hex_count,
                avg_score   = EXCLUDED.avg_score,
                min_score   = EXCLUDED.min_score,
                max_score   = EXCLUDED.max_score,
                computed_at = EXCLUDED.computed_at
            """,
            (version, resolution, bbox["south"], bbox["west"], bbox["north"], bbox["east"], version, resolution),
        )
        conn.commit()
        log.info("Percentile i metadata ažurirani.")
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.autocommit = old_ac


# ══════════════════════════════════════════════════════════════
#  DB: ZONE RANKS (Grad Zagreb vs Županija)
# ══════════════════════════════════════════════════════════════

def update_zone_ranks(conn, version: str, resolution: int) -> None:
    """
    Popunjava hex_zone_ranks za zone:
      - city_zagreb
      - county_zagrebacka
      - county_zagrebacka_wo_city  (ST_Difference)

    Očekuje tablicu "Admin_areas"(area_key text, geom geometry(*,3765)).
    """
    log.info("Računam zone percentile (Admin_areas)...")
    old_ac = conn.autocommit
    conn.autocommit = False
    cur = conn.cursor()
    try:
        cur.execute(
            """
            WITH areas AS (
                SELECT
                    (SELECT geom::geometry FROM "Admin_areas" WHERE area_key = 'city_zagreb'      LIMIT 1) AS city_geom,
                    (SELECT geom::geometry FROM "Admin_areas" WHERE area_key = 'county_zagrebacka' LIMIT 1) AS county_geom
            ),
            scored AS (
                SELECT
                    hs.h3_index,
                    hs.resolution,
                    hs.scoring_version,
                    hs.total_score,
                    ST_Transform(ST_SetSRID(ST_MakePoint(hs.center_lon, hs.center_lat), 4326), 3765) AS pt_3765,
                    a.city_geom,
                    a.county_geom
                FROM hex_scores hs
                CROSS JOIN areas a
                WHERE hs.scoring_version = %s AND hs.resolution = %s
                  AND hs.total_score IS NOT NULL  -- prazni heksagoni nisu konkurencija (v. NO_SCORE)
            ),
            tagged AS (
                SELECT
                    h3_index, resolution, scoring_version, total_score,
                    (city_geom IS NOT NULL AND ST_Intersects(city_geom, pt_3765))   AS in_city,
                    (county_geom IS NOT NULL AND ST_Intersects(county_geom, pt_3765)) AS in_county
                FROM scored
            ),
            county_wo_city AS (
                SELECT
                    t.*,
                    (t.in_county AND NOT t.in_city) AS in_county_wo_city
                FROM tagged t
            ),
            unioned AS (
                SELECT h3_index, resolution, scoring_version, total_score, 'city_zagreb'::text AS zone_key
                FROM county_wo_city
                WHERE in_city
                UNION ALL
                SELECT h3_index, resolution, scoring_version, total_score, 'county_zagrebacka'::text AS zone_key
                FROM county_wo_city
                WHERE in_county
                UNION ALL
                SELECT h3_index, resolution, scoring_version, total_score, 'county_zagrebacka_wo_city'::text AS zone_key
                FROM county_wo_city
                WHERE in_county_wo_city
            ),
            ranked AS (
                SELECT
                    h3_index,
                    resolution,
                    scoring_version,
                    zone_key,
                    ROUND((PERCENT_RANK() OVER (
                        PARTITION BY resolution, scoring_version, zone_key
                        ORDER BY total_score
                    ) * 100)::numeric, 1) AS pct,
                    NTILE(10) OVER (
                        PARTITION BY resolution, scoring_version, zone_key
                        ORDER BY total_score
                    ) AS dec
                FROM unioned
            )
            INSERT INTO hex_zone_ranks (
                h3_index, resolution, scoring_version, zone_key,
                percentile_rank, decile, computed_at
            )
            SELECT
                h3_index, resolution, scoring_version, zone_key,
                pct, dec, NOW()
            FROM ranked
            ON CONFLICT (h3_index, resolution, scoring_version, zone_key) DO UPDATE SET
                percentile_rank = EXCLUDED.percentile_rank,
                decile          = EXCLUDED.decile,
                computed_at     = EXCLUDED.computed_at
            """,
            (version, resolution),
        )
        # Rang koji je heksagon dobio dok je još nosio izmišljenih 5,0 — upsert
        # ga gore ne dira, pa bi ostao i vraćao se uz adresu u tom heksagonu.
        cur.execute(
            """
            DELETE FROM hex_zone_ranks zr
            USING hex_scores hs
            WHERE zr.h3_index = hs.h3_index
              AND zr.resolution = hs.resolution
              AND zr.scoring_version = hs.scoring_version
              AND hs.scoring_version = %s AND hs.resolution = %s
              AND hs.total_score IS NULL
            """,
            (version, resolution),
        )
        conn.commit()
        log.info("Zone percentile ažurirani (hex_zone_ranks).")
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.autocommit = old_ac

# ══════════════════════════════════════════════════════════════
#  MAIN
# ══════════════════════════════════════════════════════════════

def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="dreamdwell-hex-precompute",
        description="Generira H3 hex scoreove u PostgreSQL (hex_scores). "
        "Sve lokalno iz baze — bez HTTP poziva.",
    )
    p.add_argument("--resolution", type=int, default=9, help="H3 resolution (e.g. 9 or 10)")
    p.add_argument("--version", type=str, default="1.0", metavar="VER", help="scoring_version in DB")
    p.add_argument(
        "--no-parent-fallback",
        action="store_true",
        help="Disable parent H3 fallback when hex has no POIs (default: fallback enabled)",
    )
    p.add_argument(
        "--parent-max-depth",
        type=int,
        default=None,
        metavar="N",
        help="How many resolution levels up to try (default: env PARENT_FALLBACK_MAX_DEPTH or 5)",
    )
    p.add_argument(
        "--parent-min-res",
        type=int,
        default=None,
        metavar="R",
        help="Stop parent fallback below this H3 resolution (default: env PARENT_FALLBACK_MIN_RES or 0)",
    )
    p.add_argument(
        "--only-zone-ranks",
        action="store_true",
        help="Skip scoring; only (re)compute zone percentiles in hex_zone_ranks for existing hex_scores",
    )
    p.add_argument(
        "--area-key",
        type=str,
        default=None,
        metavar="KEY",
        help=(
            "Limit generation to Admin_areas bbox for this area_key "
            "(e.g. 'city_zagreb'). If not set, uses full Zagreb_boundary bbox."
        ),
    )
    p.add_argument(
        "--workers",
        type=int,
        default=1,
        metavar="N",
        help=(
            "Number of parallel worker processes (default: 1). "
            "Recommended: CPU cores minus 1 (e.g. --workers 4). "
            "Workers=1 uses single-process loop (no overhead)."
        ),
    )

    # ── Routing backend ──────────────────────────────────────
    p.add_argument(
        "--routing-mode",
        default=DEFAULT_ROUTING_MODE,
        choices=[ROUTING_EUCLIDEAN, ROUTING_DETOUR, ROUTING_VALHALLA],
        metavar="MODE",
        help=(
            "Distance backend: euclidean (straight-line, default), "
            "detour (euclidean * factor), "
            "valhalla (real pedestrian routing via Valhalla). "
            "Env: ROUTING_MODE."
        ),
    )
    p.add_argument(
        "--detour-factor",
        type=float,
        default=DEFAULT_DETOUR_FACTOR,
        metavar="F",
        help=(
            f"Multiplier for 'detour' mode (default: {DEFAULT_DETOUR_FACTOR}). "
            "Euclidean * F ~ network walking distance. Suggested 1.3-1.4 for Zagreb."
        ),
    )
    p.add_argument(
        "--valhalla-url",
        default=DEFAULT_VALHALLA_URL,
        metavar="URL",
        help=(
            f"Valhalla base URL (default: {DEFAULT_VALHALLA_URL}). "
            "Used only with --routing-mode valhalla. Env: VALHALLA_URL."
        ),
    )
    p.add_argument(
        "--hex-samples",
        type=int,
        default=DEFAULT_HEX_SAMPLES,
        metavar="N",
        help=(
            "Points per hex for averaging (1–7): 1=center only; 7=center+6 boundary vertices. "
            "Smoother scores for large H3 cells; slower (×N) with valhalla. Env: HEX_SAMPLES."
        ),
    )
    p.add_argument(
        "--scoring-profile",
        default=_normalize_scoring_profile(os.environ.get("SCORING_PROFILE")),
        choices=[SCORING_LEGACY, SCORING_15MIN_CITY],
        metavar="PROFILE",
        help=(
            f"legacy = DreamDwell decay (default); {SCORING_15MIN_CITY} = Transform Transport "
            f"8-stupaca (vidi HEX_SCORE_V2_REFERENCE.md). Env: SCORING_PROFILE."
        ),
    )
    p.add_argument(
        "--walk-reach-km",
        type=float,
        default=WALK_REACH_KM,
        metavar="KM",
        help=(
            "Doseg pjesacenja za pozitivne kategorije (0 = iskljuceno, staro ponasanje; "
            f"{FIFTEEN_MIN_REACH_KM:.2f} = 15 min hoda). Mora odgovarati postavci "
            "Scoring:WalkReachKm u appsettings.json. Env: WALK_REACH_KM."
        ),
    )
    p.add_argument(
        "--poi-source",
        default=_normalize_poi_source(os.environ.get("POI_SOURCE")),
        choices=[POI_SOURCE_DB, POI_SOURCE_OSM, POI_SOURCE_BOTH],
        metavar="SRC",
        help=(
            "db = POI iz PostgreSQL Configuration (default); "
            "osm = samo OSM preko Overpassa (makro 1001–1008); "
            "both = baza + OSM. Env: POI_SOURCE."
        ),
    )
    return p


def main(argv: list[str] | None = None) -> int:
    global WALK_REACH_KM
    args = build_arg_parser().parse_args(argv)
    t0 = time.time()
    # Radni procesi (spawn) ponovno uvoze modul — vrijednost im stiže kroz
    # okolinu, pa se postavlja PRIJE pokretanja radnika.
    WALK_REACH_KM = _walk_reach_km(args.walk_reach_km)
    os.environ["WALK_REACH_KM"] = str(WALK_REACH_KM)
    if WALK_REACH_KM > 0:
        log.info(
            "Doseg pjesacenja: %.2f km — pozitivne kategorije gledaju samo sadrzaj unutar njega.",
            WALK_REACH_KM,
        )
    pmd = args.parent_max_depth if args.parent_max_depth is not None else _DEFAULT_PARENT_MAX
    pmr = args.parent_min_res if args.parent_min_res is not None else _DEFAULT_PARENT_MIN_RES
    try:
        ok = precompute(
            args.resolution,
            args.version,
            parent_fallback=not args.no_parent_fallback,
            parent_max_depth=pmd,
            parent_min_res=pmr,
            only_zone_ranks=args.only_zone_ranks,
            area_key=args.area_key,
            workers=args.workers,
            routing_mode=args.routing_mode,
            detour_factor=args.detour_factor,
            valhalla_url=args.valhalla_url,
            hex_samples=args.hex_samples,
            scoring_profile=args.scoring_profile,
            poi_source=args.poi_source,
        )
        if not ok:
            return 1
    except KeyboardInterrupt:
        log.warning("Prekinuto od korisnika.")
        return 130
    except Exception:
        log.exception("Neočekivana greška.")
        return 1
    log.info("Ukupno: %.1f min", (time.time() - t0) / 60.0)
    return 0


# ══════════════════════════════════════════════════════════════
#  MULTIPROCESSING WORKER
# ══════════════════════════════════════════════════════════════

# Globals populated once in each worker process via initializer
_W_ALL_POIS: dict[int, np.ndarray] = {}
_W_CATEGORIES: dict[int, dict] = {}
_W_RESOLUTION: int = 9
_W_PARENT_FB: bool = True
_W_PARENT_MAX: int = 5
_W_PARENT_MIN: int = 0
_W_ROUTING_MODE: str = ROUTING_EUCLIDEAN
_W_DETOUR_FACTOR: float = DEFAULT_DETOUR_FACTOR
_W_VALHALLA_URL: str = DEFAULT_VALHALLA_URL
_W_HEX_SAMPLES: int = 1
_W_SCORING_PROFILE: str = SCORING_LEGACY


def _worker_init(
    all_pois, categories, resolution, parent_fb, parent_max, parent_min,
    routing_mode=ROUTING_EUCLIDEAN,
    detour_factor=DEFAULT_DETOUR_FACTOR,
    valhalla_url=DEFAULT_VALHALLA_URL,
    hex_samples: int = 1,
    scoring_profile: str = SCORING_LEGACY,
):
    global _W_ALL_POIS, _W_CATEGORIES, _W_RESOLUTION, _W_PARENT_FB, _W_PARENT_MAX, _W_PARENT_MIN
    global _W_ROUTING_MODE, _W_DETOUR_FACTOR, _W_VALHALLA_URL, _W_HEX_SAMPLES, _W_SCORING_PROFILE
    _W_ALL_POIS = all_pois
    _W_CATEGORIES = categories
    _W_RESOLUTION = resolution
    _W_PARENT_FB = parent_fb
    _W_PARENT_MAX = parent_max
    _W_PARENT_MIN = parent_min
    _W_ROUTING_MODE = routing_mode
    _W_DETOUR_FACTOR = detour_factor
    _W_VALHALLA_URL = valhalla_url
    _W_HEX_SAMPLES = max(1, min(int(hex_samples), 7))
    _W_SCORING_PROFILE = _normalize_scoring_profile(scoring_profile)


def _worker_score(hex_id: str):
    """Izračuna score za jedan hex; koristi globalni POI cache i routing backend."""
    try:
        center_lat, center_lon = _cell_to_latlng(hex_id)
        result, fb_meta = compute_hex_score_with_fallback(
            hex_id, _W_RESOLUTION, _W_ALL_POIS, _W_CATEGORIES,
            parent_fallback_enabled=_W_PARENT_FB,
            parent_max_depth=_W_PARENT_MAX,
            parent_min_res=_W_PARENT_MIN,
            routing_mode=_W_ROUTING_MODE,
            detour_factor=_W_DETOUR_FACTOR,
            valhalla_url=_W_VALHALLA_URL,
            hex_samples=_W_HEX_SAMPLES,
            scoring_profile=_W_SCORING_PROFILE,
        )
        cat_payload = dict(result["category_scores"])
        meta_out = dict(fb_meta) if fb_meta else {}
        if result.get("penalty_applied"):
            meta_out["penaltyApplied"] = result["penalty_applied"]
        if meta_out:
            cat_payload["__meta__"] = meta_out
        return {
            "h3_index": hex_id,
            "center_lat": center_lat,
            "center_lon": center_lon,
            "total_score": result["total_score"],
            "category_scores": json.dumps(cat_payload),
        }
    except Exception as exc:
        return {"_error": str(exc), "h3_index": hex_id}


def precompute(
    resolution: int,
    version: str,
    *,
    parent_fallback: bool = True,
    parent_max_depth: int = 5,
    parent_min_res: int = 0,
    only_zone_ranks: bool = False,
    area_key: str | None = None,
    workers: int = 1,
    routing_mode: str = ROUTING_EUCLIDEAN,
    detour_factor: float = DEFAULT_DETOUR_FACTOR,
    valhalla_url: str = DEFAULT_VALHALLA_URL,
    hex_samples: int = 1,
    scoring_profile: str = SCORING_LEGACY,
    poi_source: str = POI_SOURCE_DB,
) -> bool:
    poi_src = _normalize_poi_source(poi_source)
    if poi_src in (POI_SOURCE_OSM, POI_SOURCE_BOTH):
        from osm_poi_loader import merge_osm_into_all_pois  # fail fast ako modul nedostaje

    conn = psycopg2.connect(**DB_CONFIG)
    conn.autocommit = True

    if only_zone_ranks:
        try:
            update_zone_ranks(conn, version, resolution)
            log.info("OK: zone rankovi ažurirani | resolution=%s | version=%s", resolution, version)
            return True
        finally:
            conn.close()

    bbox = resolve_bbox(conn, area_key=area_key)
    categories = load_categories(conn)
    toolkit_reset_category_map_cache()
    toolkit_load_category_map()
    poi_configs = load_poi_configs(conn)

    if poi_src in (POI_SOURCE_DB, POI_SOURCE_BOTH) and not poi_configs:
        log.error(
            "Nema Configuration zapisa s CategoryId — potrebno za POI_SOURCE=db ili both.",
        )
        conn.close()
        return False

    all_pois: dict[int, np.ndarray] = {}
    if poi_src in (POI_SOURCE_DB, POI_SOURCE_BOTH):
        all_pois = load_all_pois(conn, poi_configs)
    if poi_src in (POI_SOURCE_OSM, POI_SOURCE_BOTH):
        merge_osm_into_all_pois(all_pois, bbox)

    if not all_pois:
        log.error("Nema POI točaka (baza +/ili Overpass) — provjeri bbox i POI_SOURCE.")
        conn.close()
        return False

    hexes = _cells_for_bbox(bbox, resolution)
    total = len(hexes)
    effective_workers = max(1, min(workers, mp.cpu_count()))
    hex_samples = max(1, min(int(hex_samples), 7))
    prof = _normalize_scoring_profile(scoring_profile)
    if hex_samples > 1 and routing_mode == ROUTING_VALHALLA:
        log.warning(
            "hex_samples=%s s Valhallom: ~%s× više HTTP poziva po hexu (sporo).",
            hex_samples,
            hex_samples,
        )
    log.info(
        "Generirano %s hexova | res=%s | ver=%s | workers=%s | routing=%s | hex_samples=%s | "
        "scoring_profile=%s | poi_source=%s | parent_fallback=%s",
        total, resolution, version, effective_workers, routing_mode, hex_samples, prof, poi_src,
        parent_fallback,
    )

    computed_at = datetime.now(timezone.utc)
    batch: list[dict] = []
    ok_count = 0
    err_count = 0

    def _flush(b: list[dict]) -> None:
        rows = []
        for r in b:
            rows.append({
                **r,
                "resolution": resolution,
                "score_mobility": None,
                "score_amenities": None,
                "score_education": None,
                "score_health": None,
                "score_environment": None,
                "score_safety": None,
                "computed_at": computed_at,
                "scoring_version": version,
            })
        upsert_batch(conn, rows)

    try:
        if effective_workers == 1:
            # Single-process: brže nego pool overhead za mali broj hexova
            for hex_id in tqdm(hexes, desc="Hexovi", unit="hex"):
                try:
                    center_lat, center_lon = _cell_to_latlng(hex_id)
                    result, fb_meta = compute_hex_score_with_fallback(
                        hex_id, resolution, all_pois, categories,
                        parent_fallback_enabled=parent_fallback,
                        parent_max_depth=parent_max_depth,
                        parent_min_res=parent_min_res,
                        routing_mode=routing_mode,
                        detour_factor=detour_factor,
                        valhalla_url=valhalla_url,
                        hex_samples=hex_samples,
                        scoring_profile=prof,
                    )
                    cat_payload = dict(result["category_scores"])
                    meta_out = dict(fb_meta) if fb_meta else {}
                    if result.get("penalty_applied"):
                        meta_out["penaltyApplied"] = result["penalty_applied"]
                    if meta_out:
                        cat_payload["__meta__"] = meta_out
                    batch.append({
                        "h3_index": hex_id,
                        "center_lat": center_lat,
                        "center_lon": center_lon,
                        "total_score": result["total_score"],
                        "category_scores": json.dumps(cat_payload),
                    })
                    ok_count += 1
                    if len(batch) >= BATCH_SIZE:
                        _flush(batch)
                        batch.clear()
                except Exception as e:
                    log.warning("Hex %s: %s", hex_id, e)
                    err_count += 1
        else:
            # Multi-process: svaki worker dobiva globalni POI cache jednom (initializer)
            ctx = mp.get_context("spawn")
            with ctx.Pool(
                processes=effective_workers,
                initializer=_worker_init,
                initargs=(
                    all_pois, categories, resolution,
                    parent_fallback, parent_max_depth, parent_min_res,
                    routing_mode, detour_factor, valhalla_url, hex_samples, prof,
                ),
            ) as pool:
                with tqdm(total=total, desc="Hexovi", unit="hex") as pbar:
                    for row in pool.imap_unordered(_worker_score, hexes, chunksize=64):
                        pbar.update(1)
                        if "_error" in row:
                            log.warning("Hex %s: %s", row["h3_index"], row["_error"])
                            err_count += 1
                            continue
                        batch.append(row)
                        ok_count += 1
                        if len(batch) >= BATCH_SIZE:
                            _flush(batch)
                            batch.clear()

        if batch:
            _flush(batch)

        log.info("Završeno: %s OK, %s greška od %s", ok_count, err_count, total)
        update_percentiles(conn, version, resolution, bbox)
        update_zone_ranks(conn, version, resolution)

        cur = conn.cursor()
        cur.execute(
            """
            SELECT COUNT(*), ROUND(AVG(total_score)::numeric,2),
                   MIN(total_score), MAX(total_score)
            FROM hex_scores WHERE scoring_version = %s AND resolution = %s
            """,
            (version, resolution),
        )
        row = cur.fetchone()
        log.info("Rezultat: %s hexova | avg=%s | min=%s | max=%s", row[0], row[1], row[2], row[3])
        cur.close()

    finally:
        conn.close()

    return True


if __name__ == "__main__":
    raise SystemExit(main())
