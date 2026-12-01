"""
DreamDwell – Zagreb Real Estate Price Scraper
==============================================
Scrapes apartment listings from multiple Croatian portals, geocodes
text-only locations, deduplicates, and writes to the MarketPrices table.

Sources:
  1. Njuskalo.hr          (largest classifieds)
  2. Nekretnine.hr        (dedicated real estate portal)
  3. Index Oglasi          (index.hr classifieds – disabled, JS SPA)
  4. Oglasnik.hr           (general classifieds)
  5. GoHome.hr             (meta-aggregator: 85 agencies/portals, indomio/crozilla/opereta/...)
  6. data.zagreb.hr CSV    (official aggregate stats – logged, not inserted)

Usage:
  python price_scraper.py                            # all sources, 10 pages each
  python price_scraper.py --source njuskalo           # single source
  python price_scraper.py --pages 20                  # more pages per source
  python price_scraper.py --dry-run                   # scrape but don't write to DB
  python price_scraper.py --detail-coords             # fetch detail pages for precise GPS
  python price_scraper.py --detail-coords --detail-workers 8   # more parallel workers
  python price_scraper.py --skip-geocoding            # skip geocoding entirely
  python price_scraper.py --no-nominatim              # geocode with Mapbox only
  python price_scraper.py --fix-precision --dry-run   # count mislabelled 'street' rows

Geocoding order: Nominatim (own instance, http://localhost:8080) first, Mapbox
only for what it could not resolve. Every answer is bbox-checked against the
metro area before it is accepted — see `geocode_query`.
"""

import argparse
import os
import concurrent.futures
import csv
import hashlib
import io
import json
import logging
import random
import re
import sys
import threading
import time
from abc import ABC, abstractmethod
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlparse, urlunparse, quote as _url_quote

import psycopg2
import requests
from bs4 import BeautifulSoup
from fake_useragent import UserAgent
# geopy is no longer imported. Nominatim is called over plain HTTP in
# `_geocode_via_nominatim` so that the base URL, the query parameters and the
# throttle are all visible in one place — geopy's RateLimiter enforced 1.1 s
# per call even against our own local instance, where nothing is owed.

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("price_scraper")

# ─────────────────────────────────────────────────────────────────────────────
# Configuration
# ─────────────────────────────────────────────────────────────────────────────
def _load_proj_env() -> None:
    """Učita Proj/.env (ako postoji) u okolinu — isto kao poi_pipeline.py. Već
    postavljene varijable imaju prednost. .env je pisan za kontejnere, pa se
    host.docker.internal na samom računalu čita kao localhost."""
    from pathlib import Path
    env_file = Path(__file__).resolve().parents[3] / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[len("export "):]
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))
    if os.environ.get("APP_DB_HOST") == "host.docker.internal" and not Path("/.dockerenv").exists():
        os.environ["APP_DB_HOST"] = "localhost"


_load_proj_env()

# Vrijednosti iz okoline (Proj/.env) — lozinke se ne pišu u kod.
DB_HOST = os.environ.get("APP_DB_HOST", "localhost")
DB_PORT = int(os.environ.get("APP_DB_PORT", "5432"))
DB_NAME = os.environ.get("APP_DB_NAME", "DreamDwell")
DB_USER = os.environ.get("APP_DB_USER", "postgres")
DB_PASSWORD = os.environ.get("APP_DB_PASSWORD", "")

# ── Geocoding ─────────────────────────────────────────────────────────────────
# ORDER: Nominatim first, Mapbox only for what Nominatim could not resolve.
#
# WHY THAT ORDER, AND NOT "MAPBOX IF A KEY EXISTS"
# ────────────────────────────────────────────────
# This project runs its OWN Nominatim (docker-compose.nominatim.yml, the whole
# Croatia PBF with continuous replication, http://localhost:8080). Three
# reasons it goes first:
#
#   1. It is the same geocoder the rest of DreamDwell uses — the backend's
#      `GeocodingController` points at the same instance. A listing geocoded by
#      Mapbox and an address geocoded by the backend could sit tens of metres
#      apart for the same street, and nothing on screen would show why.
#   2. It is local: no rate limit, no quota, no cost, no third party seeing the
#      addresses we look up.
#   3. It knows Croatian addresses from OSM data, including the small
#      Zagrebačka županija settlements Mapbox tends to snap to the nearest big
#      place.
#
# Mapbox stays as the fallback because it answers things Nominatim does not:
# fuzzy input, misspellings, POI-style names. But it also answers things that
# are not addresses at all (see `clean_location_text`), so it is asked last and
# its answer is bbox-checked like any other.
NOMINATIM_URL = "http://localhost:8080"     # own instance; "" disables Nominatim
NOMINATIM_USER_AGENT = "DreamDwell-PriceScraper/1.0 (+internal use)"

# Public OSM Nominatim requires ≥1 s between requests (usage policy). A local
# instance does not. The delay is therefore derived from the host, not fixed —
# hard-coding 1.1 s made a local run of 1500 listings take 27 minutes for no
# reason, and hard-coding 0 would get us banned from the public one.
_PUBLIC_NOMINATIM_HOSTS = ("nominatim.openstreetmap.org", "nominatim.osm.org")

# Sanity box for the metro area (Grad Zagreb + Zagrebačka županija, with a
# margin). A geocoder answer outside this is wrong for this dataset no matter
# how confident it looks — Mapbox in particular will happily return Zagreb in
# Slovenia or a "Zagreb" street in another country. Checked for BOTH providers.
_SCOPE_BBOX = {
    "zagreb":   (45.65, 15.80, 46.00, 16.20),   # min_lat, min_lon, max_lat, max_lon
    "zupanija": (45.35, 15.35, 46.20, 16.65),
}

# Mapbox token iz okoline (MAPBOX_API_KEY) ili --mapbox-key na naredbenom retku.
# Koristi se samo za ono što Nominatim nije razriješio. Token: https://account.mapbox.com/
MAPBOX_API_KEY = os.environ.get("MAPBOX_API_KEY", "")

# ── Geographic scope ──────────────────────────────────────────────────────────
# "zagreb"   – Grad Zagreb only  (city-county, 641 km²)
# "zupanija" – Grad Zagreb + Zagrebačka županija (full metro area, ~3 600 km²)
SCOPE = "zupanija"           # ← change to "zagreb" for city-only

CACHE_DIR = Path(__file__).parent / "_geocode_cache"
CACHE_DIR.mkdir(exist_ok=True)
GEOCODE_CACHE_FILE = CACHE_DIR / "geocode_cache.json"

DEFAULT_PAGES = 25
MIN_DELAY = 3.0        # seconds between pages within one scraper
MAX_DELAY = 8.0
DETAIL_MIN_DELAY = 3.5  # seconds between detail page fetches per domain
DETAIL_MAX_DELAY = 8.0

ZAGREB_CENTER_LAT = 45.815
ZAGREB_CENTER_LON = 15.982

# Approximate centroids for common Zagreb districts/neighbourhoods.
# Used as fallback when Nominatim geocoding fails.
_DISTRICT_COORDS: dict[str, tuple[float, float]] = {
    "gornji grad":      (45.8167, 15.9750),
    "gornji grad - medveščak": (45.8167, 15.9750),
    "medveščak":        (45.8200, 15.9850),
    "donji grad":       (45.8128, 15.9770),
    "trnje":            (45.7982, 15.9889),
    "maksimir":         (45.8233, 16.0167),
    "peščenica":        (45.7983, 16.0183),
    "peščenica - žitnjak": (45.7983, 16.0183),
    "žitnjak":          (45.7850, 16.0467),
    "trešnjevka":       (45.8000, 15.9600),
    "trešnjevka - sjever": (45.8067, 15.9533),
    "trešnjevka - jug": (45.7933, 15.9567),
    "črnomerec":        (45.8183, 15.9350),
    "stenjevec":        (45.8117, 15.9000),
    "podsused - vrapče": (45.8250, 15.8833),
    "podsused":         (45.8250, 15.8833),
    "vrapče":           (45.8283, 15.9033),
    "botinec":          (45.7567, 15.9183),
    "brezovica":        (45.7483, 15.9167),
    "novi zagreb":      (45.7667, 16.0000),
    "novi zagreb - zapad": (45.7700, 15.9833),
    "novi zagreb - istok": (45.7667, 16.0167),
    "stupnik":          (45.7617, 15.9017),
    "sesvete":          (45.8317, 16.1150),
    "gornja dubrava":   (45.8267, 16.0700),
    "donja dubrava":    (45.8117, 16.0583),
    "dubrava":          (45.8200, 16.0633),
    "susedgrad":        (45.8333, 15.9083),
    "remete":           (45.8450, 16.0067),
    "gračani":          (45.8483, 15.9817),
    "šestine":          (45.8583, 15.9417),
    "markuševec":       (45.8467, 16.0483),
    "resnik":           (45.7733, 15.9833),
    "sloboština":       (45.8017, 16.0350),
    "savica":           (45.8017, 16.0117),
    "špansko":          (45.8133, 15.8967),
    "kajzerica":        (45.7850, 15.9650),
    "jordan":           (45.8050, 16.0100),
    "knežija":          (45.7983, 15.9483),
    "prečko":           (45.8017, 15.9400),
    "dugave":           (45.7750, 16.0033),
    "utrina":           (45.7817, 16.0217),
    "trnsko":           (45.7700, 16.0100),
    "siget":            (45.7833, 16.0317),
    "sopnica":          (45.8133, 16.1217),
    "brestje":          (45.8417, 16.1317),
    "blato":            (45.7983, 15.9267),
    "vrbani":           (45.8033, 15.9133),
    "remetinec":        (45.7717, 15.9750),
    "lanište":          (45.7917, 15.9150),
    "sveta klara":      (45.7567, 15.9933),
    # ── Zagrebačka županija (surrounding county) ─────────────────────────────
    "samobor":          (45.7333, 15.7167),
    "zaprešić":         (45.8583, 15.8083),
    "zaprešić - brdovec": (45.8800, 15.8000),
    "brdovec":          (45.8800, 15.8000),
    "velika gorica":    (45.7167, 16.0667),
    "dugo selo":        (45.8100, 16.2350),
    "sveta nedjelja":   (45.7833, 15.8917),
    "jastrebarsko":     (45.6667, 15.6500),
    "sveti ivan zelina": (45.9517, 16.2567),
    "zelina":           (45.9517, 16.2567),
    "ivanić-grad":      (45.7067, 16.3850),
    "ivanić grad":      (45.7067, 16.3850),
    "vrbovec":          (45.8817, 16.4233),
    "rugvica":          (45.7700, 16.2083),
    "orle":             (45.7050, 16.1733),
    "kravarsko":        (45.6800, 16.0817),
    "pisarovina":       (45.6117, 15.8417),
    "luka":             (45.8567, 15.7900),
    "stupnik":          (45.7617, 15.9017),
    "pušća":            (45.8850, 15.8333),
    "bistra":           (45.8967, 15.8167),
    "marija gorica":    (45.9317, 15.8500),
    "pojatno":          (45.8983, 15.8067),
    "laduč":            (45.8833, 15.7767),
    "razljev":          (45.9083, 15.8017),
    "zdenci brdovečki": (45.8633, 15.7967),
    "gornja stubica":   (46.0517, 15.9317),
    "donja stubica":    (45.9983, 15.9617),
    "stubička slatina": (46.0317, 15.9850),
    "farkaševac":       (45.8833, 16.4567),
    "rakitje":          (45.8200, 15.8633),
    "rakov potok":      (45.8267, 15.8433),
    "klinča sela":      (45.7883, 15.8017),
    "lasinja":          (45.5483, 15.9833),
    "žumberak":         (45.7133, 15.5583),
    "krašić":           (45.6617, 15.5583),
}


# ─────────────────────────────────────────────────────────────────────────────
# Address refinement
# ─────────────────────────────────────────────────────────────────────────────
# Croatian street generics. A listing title like
#   "Prodaja stana, Zagreb, Ulica grada Vukovara 12"
# carries a real address; the district-only extraction used to throw that away
# and geocode "Trnje" instead, which lands on a centroid.
_STREET_GENERICS = (
    "ulica", "cesta", "put", "trg", "avenija", "prilaz", "odvojak",
    "šetalište", "setaliste", "obala", "poljana", "park", "aleja", "vijenac",
)

# ── Why this was rewritten ───────────────────────────────────────────────────
# The previous regex demanded one of the generic words above, and measured
# against real Zagreb listing titles it found an address in roughly a QUARTER
# of them — and some of what it did find was wrong:
#
#   "Stan, Zagreb, Ilica 100, 65 m2"        → ""            (miss)
#   "Zagreb, Maksimirska 120, 3-sobni"      → ""            (miss)
#   "Draškovićeva 25, Donji grad"           → ""            (miss)
#   "Stan na Trgu bana Jelačića 5"          → "Stan na Trg" (wrong)
#
# Three separate defects, each worth naming because each has its own fix:
#
#   1. MOST CROATIAN STREETS CARRY NO GENERIC WORD. Ilica, Vlaška,
#      Draškovićeva, Petrinjska, Maksimirska — the name alone IS the street.
#      Requiring "ulica|cesta|trg|…" throws all of them away.
#   2. `re.IGNORECASE` silently cancelled the `[A-ZŠĐČĆŽ]` capital-letter
#      requirement, so lowercase filler ("stan na") was absorbed into the
#      street name.
#   3. No `\b` after the generic, so "trg" matched inside "Trgu" and the match
#      ended mid-word — which is how the house number 5 got dropped.
#
# A miss is not harmless here: the caller then geocodes the DISTRICT and the
# listing lands on a centroid. Getting it wrong is worse still — the result is
# stamped `geocode_precision = "street"`, which is one of the two precisions
# `MarketPriceController` counts as reliable and lets into per-area medians.
# This is the same failure mode as the "59.6 % in Gornji grad" bug, only
# arriving through a coordinate that looks precise instead of one that looks
# obviously wrong.

def _ci_first(word: str) -> str:
    """`ulica` → `[Uu]lica`. Case-insensitivity for the generic word ONLY.

    A blanket `re.IGNORECASE` (what this used to have) also cancels the
    capital-letter requirement on the surrounding words, which is how "stan na"
    ended up inside a street name.
    """
    return f"[{word[0].upper()}{word[0]}]{re.escape(word[1:])}"


# Generic + up to three letters of Croatian declension: ulica/ulici/ulice,
# cesta/cesti/cestom, trg/trgu, put/putu. The `\b` that closes it is the fix
# for "Trgu" matching as "Trg" and truncating the rest of the name.
_STREET_GENERIC_STEMS = (
    "ulic", "cest", "trg", "put", "avenij", "prilaz", "odvojak",
    "šetališt", "setališt", "setalist", "obal", "poljan", "alej", "vijenac",
    "park",
)
_GEN_ALT = "(?:" + "|".join(_ci_first(w) for w in _STREET_GENERIC_STEMS) + r")[a-zšđčćž]{0,3}\b"

_CAPWORD = r"[A-ZŠĐČĆŽ][\wšđčćž.\-]*"
_LOWLINK = r"(?:grada|grade|bana|kralja|kneza|svetog|sv\.|dr\.|braće|brace|hrvatskih|hrvatske)"

# House number: 1–3 digits + optional letter. Four digits would be a postcode
# (10000) and the unit lookahead keeps "65 m2" / "279.000 €" / "3. kat" out.
_HOUSE_NO = r"(?P<no>\d{1,3}\s?[a-zA-Z]?)\b(?!\s*(?:m2|m²|m\b|€|eur|kn|kat|kata|katu|sob|km))"

# Form A — the street carries a generic word:
#   "Savska cesta 32", "Ulica grada Vukovara 269", "Trgu bana Jelačića 5"
_STREET_GENERIC_RE = re.compile(
    r"(?P<street>"
    r"(?:" + _CAPWORD + r"\s+){0,3}"
    + _GEN_ALT +
    r"(?:\s+(?:" + _CAPWORD + r"|" + _LOWLINK + r")){0,4}"
    r")"
    r"(?:\s+" + _HOUSE_NO + r")?"
)

# Form B — no generic word; the name alone, and then a house number.
# The house number is REQUIRED here: without it "Zagreb, Trešnjevka" would read
# as a street, and a district name stamped "street" is exactly the lie this
# rewrite exists to stop.
_STREET_NAMED_RE = re.compile(
    r"(?P<street>(?:" + _CAPWORD + r"\s+){0,2}" + _CAPWORD + r")"
    r"\s+" + _HOUSE_NO
)

# Words that are never a street name, and never the start of one. Without this
# "Stan 12" and "Zagreb 10" parse as addresses.
_NOT_STREET = {
    "stan", "stana", "stanu", "stanovi", "kuća", "kuca", "kuće", "kuce",
    "zemljište", "zemljiste", "parcela", "poslovni", "prostor", "ured", "lokal",
    "prodaja", "prodaje", "prodajem", "najam", "iznajmljivanje", "zamjena",
    "novogradnja", "nekretnina", "nekretnine", "oglas", "agencija",
    "zagreb", "zagreba", "zagrebu", "hrvatska", "hrvatskoj",
    "lokacija", "adresa", "kvart", "naselje", "cijena", "površina", "povrsina",
    "kat", "katu", "etaža", "etaza", "soba", "sobni", "sobe",
    "garsonijera", "garsonjera", "apartman", "vila", "penthouse", "dvorište",
    "parking", "parkiralište", "parkiraliste", "garaža", "garaza",
}


def _clean_street_candidate(street: str, num: str | None) -> str:
    """Trim a raw regex hit down to a usable street, or "" if it is not one."""
    words = [w for w in " ".join((street or "").split()).split(" ") if w]

    # Drop leading filler ("Stan na Trgu…" → "Trgu…"). Only from the FRONT:
    # "Ulica grada Vukovara" must keep its interior lowercase words.
    while words and words[0].lower().strip(".,") in _NOT_STREET:
        words.pop(0)
    if not words:
        return ""

    cleaned = " ".join(words).strip(" ,.-")
    low = cleaned.lower()

    # A bare generic names nothing — in any case form. "Ulica", "ulici",
    # "Park", "trgu": all of them are the noun without the name. Comparing
    # against the stem list only ("ulic") let the declined form "ulici"
    # through, which is how "u mirnoj ulici" became a street.
    if any(re.fullmatch(_s + r"[a-zšđčćž]{0,3}", low) for _s in _STREET_GENERIC_STEMS):
        return ""
    if low in _NOT_STREET:
        return ""
    if len(cleaned) < 4:
        return ""
    # A single all-caps token is a portal artefact ("ZAGREB", "NOVO"), not a name.
    if len(words) == 1 and cleaned.isupper():
        return ""

    if num:
        return f"{cleaned} {num.replace(' ', '')}"
    return cleaned


def extract_street_address(*texts) -> str:
    """Best-effort street (optionally with house number) from title/description.

    Returns "" when nothing street-like is present — the caller then falls back
    to the district name and records the lower precision that goes with it.

    KNOWN LIMITATION, deliberately not papered over: Croatian declension.
    "Stan u Vlaškoj 12" yields "Vlaškoj 12", not the nominative "Vlaška 12".
    Nominatim usually still resolves it because the house number and city pin
    it down, but not always. Normalising case endings needs a street gazetteer
    (the `Streets` layer already in PostGIS would do it) — that is a separate
    job, and guessing at suffixes here would silently corrupt correct names.
    """
    for t in texts:
        if not t:
            continue
        s = str(t)
        # Form A first: an explicit generic word is stronger evidence than a
        # capitalised word that happens to sit before a number.
        for rx in (_STREET_GENERIC_RE, _STREET_NAMED_RE):
            for m in rx.finditer(s):
                out = _clean_street_candidate(m.group("street"), m.groupdict().get("no"))
                if out:
                    return out
    return ""


# Segments that describe the APARTMENT, not the place. Measured against the
# scraper's own geocode cache (`_geocode_cache/geocode_cache.json`, 1485
# queries actually sent): 765 of them — 51.5 % — were the listing's headline
# rather than an address. Real entries from that file:
#
#   "podsused-vrapče,gajnice,79m2,3s,parking,lođa, croatia"
#   "sesvete! potpuno renoviran trosobni stan!, croatia"
#   "utrina,20.48m2,garsonijera,pogled, croatia"
#
# 764 of those 765 came back WITH a coordinate. Mapbox never answers "that is
# not an address" — it returns its best proximity-biased guess, which for a
# Zagreb-biased query means somewhere near the centre. So the failure left no
# trace anywhere: no error, no miss counter, just a coordinate that looks as
# good as any other and then gets a precision label the report trusts.
_LISTING_NOISE_RE = re.compile(
    r"\d+[.,]?\d*\s*m\s*2|\d+[.,]?\d*\s*m²"          # 79m2, 20.48 m2
    r"|\b\d+\s*[-]?\s*s(?:oban|obna|obni|obno)?\b"    # 3s, 3-soban
    r"|\bgarsonijera|garsonjera|penthouse|potkrovlje"
    r"|\bparking|parkirn|garaž|garaz|lođ|lodj|balkon|terasa|vrt\b|dvorišt"
    r"|\btlocrt|pogled|renovir|adaptir|useljiv|novogradnj|luksuzn|namješten|namjesten"
    r"|\bkat\b|\bkatu\b|\bprizemlj|\bsuteren|\bpodrum|\blift\b"
    r"|\bstan\b|\bstana\b|\bkuć|\bkuc[aeu]\b|\bzemljišt|\bzemljist"
    r"|\bcijena|\bakcij|\bprilika|\bhitno|\bsniženo|\bsnizeno"
    r"|€|eur\b|\bkn\b",
    re.IGNORECASE,
)


def clean_location_text(location_text: str) -> str:
    """Keep only the place-like segments of a listing's location string.

    Splits on commas and slashes (the separators the portals actually use) and
    drops any segment that describes the property rather than where it is.

    Returns "" when nothing place-like survives. That empty string is the
    point: it is the difference between "we do not know where this is" and a
    coordinate at the city centre that reads as a measurement. The caller must
    treat it as unknown — see `geocode_listings`.
    """
    raw = (location_text or "").strip()
    if not raw:
        return ""
    # Separators the portals actually use. `:` and `!` are in the list because
    # of real entries like "sopot: 50.17m2 - trosoban" and "sesvete! potpuno
    # renoviran stan!", where the place name sits glued to the sales pitch.
    #
    # The hyphen is deliberately NOT a separator: Zagreb district names are
    # full of it — "Podsused - Vrapče", "Gornji grad - Medveščak",
    # "Trešnjevka - sjever" — and splitting there would halve them.
    segments = [s.strip(" .!-") for s in re.split(r"[,/;|:!]", raw)]
    kept = []
    for seg in segments:
        if not seg or len(seg) < 2:
            continue
        if _LISTING_NOISE_RE.search(seg):
            continue
        # A segment that is mostly digits is a size, a price or a floor.
        digits = sum(ch.isdigit() for ch in seg)
        if digits and digits >= len(seg.replace(" ", "")) / 2:
            continue
        kept.append(seg)
    return ", ".join(kept)


def build_geocode_query(location_text: str, street: str = "", city: str = "Zagreb") -> str:
    """Compose a geocoding query that always carries city + country context.

    The previous query was f"{loc}, Croatia" while `location_text` had already
    had its ", Zagreb" suffix stripped upstream. That sent bare neighbourhood
    names to the geocoder — and names like "Gornji grad", "Dubrava" or
    "Brezovica" exist in several Croatian towns, so the result was either a
    miss (→ city-centre fallback) or a confident hit in the wrong place.

    Returns "" when neither a street nor a usable place name is left. An empty
    query must NOT be sent: see `clean_location_text`.
    """
    parts = []
    street = (street or "").strip()
    if street:
        parts.append(street)
    loc = clean_location_text(location_text).strip().rstrip(",").strip()
    if not street and not loc:
        # Nothing to search for. Returning a query of just "Zagreb, Croatia"
        # would geocode every such listing to the same city-centre point and
        # label it as if it had been found.
        return ""
    if loc and loc.lower() != (city or "").lower():
        # Drop the pieces of the district string the street already states.
        # `location_text` on Njuškalo is a path ("Zagreb, Trešnjevka, Ilica"),
        # so with a street of "Ilica 100" the naive join produced
        # "Ilica 100, Zagreb, Trešnjevka, Ilica, Zagreb, Croatia" — the street
        # name twice and the city twice. Geocoders read that as a worse query,
        # not a richer one. The old consecutive-duplicate filter below cannot
        # catch it because the repeats are not adjacent.
        street_words = {w.strip(".,").lower() for w in street.split() if len(w) > 2}
        kept = [
            seg.strip()
            for seg in loc.split(",")
            if seg.strip()
            and seg.strip().lower() != (city or "").lower()
            and seg.strip().lower() not in street_words
        ]
        if kept:
            parts.append(", ".join(kept))
    if city:
        parts.append(city)
    parts.append("Croatia")
    # Drop consecutive duplicates ("Zagreb, Zagreb").
    out = []
    for p in parts:
        if not out or out[-1].lower() != p.lower():
            out.append(p)
    return ", ".join(out)


def _district_coords(location_text: str) -> tuple[float | None, float | None]:
    """Return (lat, lon) from _DISTRICT_COORDS based on location_text, or (None, None)."""
    if not location_text:
        return None, None
    loc = location_text.lower().strip()
    # Exact match first
    if loc in _DISTRICT_COORDS:
        return _DISTRICT_COORDS[loc]
    # Strip common suffixes and retry
    for suffix in (", grad zagreb", " grad zagreb", ", zagreb", " zagreb",
                   ", zagrebačka županija", " zagrebačka županija", ",zagreb"):
        if loc.endswith(suffix):
            trimmed = loc[: -len(suffix)].strip().rstrip(",").strip()
            if trimmed in _DISTRICT_COORDS:
                return _DISTRICT_COORDS[trimmed]
    # Loose match, on WHOLE WORDS and longest key first.
    #
    # This used to be `if key in loc or loc in key`. Two problems, both of
    # which put a listing in the wrong district while looking like a hit:
    #
    #   • Bare substring. Twenty of the 87 keys are four to six letters
    #     ("luka", "orle", "blato", "siget", "trnje"), so "Lukavec" matched
    #     "luka" and "Siget u Zagorju" matched "siget".
    #   • `loc in key` matched in the wrong direction entirely: a location of
    #     "grad" satisfied "gornji grad".
    #
    # Dict order then decided which of several matches won — i.e. the answer
    # depended on the order the table happens to be written in.
    for key in sorted(_DISTRICT_COORDS, key=len, reverse=True):
        if re.search(rf"(?<![\w-]){re.escape(key)}(?![\w-])", loc):
            return _DISTRICT_COORDS[key]
    return None, None


def _is_target_area(location_text: str, title: str = "", card_text: str = "") -> bool:
    """Return True if listing is in Grad Zagreb or Zagrebačka županija."""
    combined = f"{location_text} {title} {card_text}".lower()
    return (
        "zagreb" in combined
        or "samobor" in combined
        or "zaprešić" in combined
        or "zapresic" in combined
        or "velika gorica" in combined
        or "dugo selo" in combined
        or "sveta nedjelja" in combined
        or "jastrebarsko" in combined
        or "ivanić" in combined
        or "ivanic" in combined
        or "vrbovec" in combined
        or "zelina" in combined
    )


# ─────────────────────────────────────────────────────────────────────────────
# HTTP helpers
# ─────────────────────────────────────────────────────────────────────────────
_ua = None

def _get_ua():
    global _ua
    if _ua is None:
        try:
            _ua = UserAgent(fallback="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        except Exception:
            _ua = None
    return _ua


_ACCEPT_LANGUAGES = [
    "hr-HR,hr;q=0.9,en-US;q=0.8,en;q=0.7",
    "hr,en-GB;q=0.9,en;q=0.8",
    "hr-HR,hr;q=0.8,en;q=0.6",
    "hr,en;q=0.9,de;q=0.7",
    "hr-HR,hr;q=0.9,en;q=0.5",
]

_ACCEPT_VARIANTS = [
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
]

# Realistic Chrome version profiles (browser + OS combos)
_CHROME_PROFILES = [
    {
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "sec-ch-ua": '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
        "sec-ch-ua-platform": '"Windows"',
    },
    {
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "sec-ch-ua": '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
        "sec-ch-ua-platform": '"Windows"',
    },
    {
        "ua": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "sec-ch-ua": '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
        "sec-ch-ua-platform": '"macOS"',
    },
    {
        "ua": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
        "sec-ch-ua": '"Not A(Brand";v="99", "Google Chrome";v="121", "Chromium";v="121"',
        "sec-ch-ua-platform": '"Linux"',
    },
    {
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36 Edg/119.0.0.0",
        "sec-ch-ua": '"Microsoft Edge";v="119", "Chromium";v="119", "Not?A_Brand";v="24"',
        "sec-ch-ua-platform": '"Windows"',
    },
]


def _random_headers(referer=None, profile=None):
    if profile is None:
        profile = random.choice(_CHROME_PROFILES)
    h = {
        "User-Agent": profile["ua"],
        "Accept": random.choice(_ACCEPT_VARIANTS),
        "Accept-Language": random.choice(_ACCEPT_LANGUAGES),
        "Accept-Encoding": "gzip, deflate, br",
        "Connection": "keep-alive",
        "Upgrade-Insecure-Requests": "1",
        "Sec-CH-UA": profile["sec-ch-ua"],
        "Sec-CH-UA-Mobile": "?0",
        "Sec-CH-UA-Platform": profile["sec-ch-ua-platform"],
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none" if not referer else "same-site",
        "Sec-Fetch-User": "?1",
    }
    if referer:
        h["Referer"] = referer
    if random.random() < 0.35:
        h["DNT"] = "1"
    if random.random() < 0.25:
        h["Cache-Control"] = "max-age=0"
    if random.random() < 0.15:
        h["Pragma"] = "no-cache"
    return h


def _get_session():
    """Create a new session with a consistent Chrome profile and cookie jar."""
    s = requests.Session()
    profile = random.choice(_CHROME_PROFILES)
    s.headers.update(_random_headers(profile=profile))
    # Store profile on session so we can keep UA consistent across requests
    s._chrome_profile = profile
    return s


def _sleep(min_s=None, max_s=None):
    """Human-like delay: bimodal – quick scroll (~70%) vs. reading pause (~30%)."""
    lo = min_s if min_s is not None else MIN_DELAY
    hi = max_s if max_s is not None else MAX_DELAY
    if random.random() < 0.70:
        # Quick browse: uniform in [lo, hi]
        delay = random.uniform(lo, hi)
    else:
        # Reading pause: skewed longer
        delay = random.gauss((lo + hi) / 2 + 6, 3.5)
        delay = max(lo, delay)
    # Rare "went to grab a coffee" pause (~3%)
    if random.random() < 0.03:
        delay += random.uniform(20, 55)
    time.sleep(delay)


# ── Per-domain rate limiter ───────────────────────────────────────────────────
# Prevents concurrent workers from hitting the same hostname too fast.
# Each domain gets its own lock and tracks the time of the last request.

class _DomainThrottle:
    """Thread-safe per-domain rate limiter.

    Enforces a minimum interval between requests to the same hostname,
    regardless of how many threads are running.
    """

    def __init__(self, min_interval: float = DETAIL_MIN_DELAY,
                 max_interval: float = DETAIL_MAX_DELAY):
        self._min = min_interval
        self._max = max_interval
        self._locks: dict[str, threading.Lock] = {}
        self._last: dict[str, float] = {}
        self._meta_lock = threading.Lock()

    def _get_lock(self, host: str) -> threading.Lock:
        with self._meta_lock:
            if host not in self._locks:
                self._locks[host] = threading.Lock()
                self._last[host] = 0.0
            return self._locks[host]

    def wait(self, url: str) -> None:
        """Block until it is safe to fetch *url* without violating the rate limit."""
        try:
            host = urlparse(url).hostname or url
        except Exception:
            host = url

        lock = self._get_lock(host)
        with lock:
            elapsed = time.monotonic() - self._last[host]
            target = random.uniform(self._min, self._max)
            if elapsed < target:
                time.sleep(target - elapsed)
            self._last[host] = time.monotonic()


_domain_throttle = _DomainThrottle()


def _fetch_page(session, url, label="", referer=None):
    """Fetch URL with retries and exponential backoff on rate limiting."""
    profile = getattr(session, "_chrome_profile", None)
    for attempt in range(4):
        try:
            session.headers.update(_random_headers(referer=referer, profile=profile))
            resp = session.get(url, timeout=30)
            if resp.status_code == 404:
                log.warning("  %s 404 Not Found – %s", label, url)
                return None
            if resp.status_code == 403:
                wait = 25 * (attempt + 1) + random.uniform(0, 15)
                log.warning("  %s 403 Forbidden (attempt %d) – backing off %.0fs",
                            label, attempt + 1, wait)
                time.sleep(wait)
                # Rotate profile on 403 — looks like a different browser
                profile = random.choice(_CHROME_PROFILES)
                session._chrome_profile = profile
                continue
            if resp.status_code in (429, 503):
                wait = 60 * (2 ** attempt) + random.uniform(0, 20)
                log.warning("  %s %d rate limited (attempt %d) – waiting %.0fs",
                            label, resp.status_code, attempt + 1, wait)
                time.sleep(wait)
                continue
            resp.raise_for_status()
            return resp
        except requests.RequestException as e:
            wait = 15 * (attempt + 1) + random.uniform(0, 8)
            log.warning("  %s attempt %d failed: %s (retry in %.0fs)",
                        label, attempt + 1, e, wait)
            time.sleep(wait)
    return None


# ─────────────────────────────────────────────────────────────────────────────
# Common listing dict
# ─────────────────────────────────────────────────────────────────────────────
def _make_listing(
    source, price_eur, area_m2=None, rooms=None, floor=None,
    is_new_build=False, location_text="", title="",
    listing_date=None, lat=None, lon=None, url=""
):
    return {
        "source": source,
        "property_type": "stan",
        "price_eur": price_eur,
        "area_m2": area_m2,
        "rooms": rooms,
        "floor": floor,
        "is_new_build": is_new_build,
        "location_text": location_text,
        "title": title,
        "listing_date": listing_date,
        "lat": lat,
        "lon": lon,
        "url": url,
    }


def _parse_listing_date(text_or_soup) -> "date | None":
    """Extract a publication date from card text or a BeautifulSoup element.

    Handles:
      • <time datetime="2026-04-12">          ISO attribute (highest priority)
      • Objavljeno: 12.04.2026.               explicit label (Croatian)
      • Datum objave: 12. 4. 2026.
      • bare dd.mm.yyyy / d.m.yyyy patterns
      • Relative: "danas" → today, "jučer" → yesterday,
                  "prije N dana/sata/tjedna"
    Returns a date object, or None if nothing is found.
    """
    from datetime import date as _date, timedelta as _td
    today = _date.today()

    # ── 1. BeautifulSoup element: look for <time datetime="..."> first ──────
    # BeautifulSoup Tag/element has find_all; plain strings do not.
    soup_obj = text_or_soup if hasattr(text_or_soup, "find_all") else None
    if soup_obj is not None:
        time_el = soup_obj.find("time")
        if time_el:
            dt_attr = time_el.get("datetime", "")
            m = re.match(r"(\d{4})-(\d{2})-(\d{2})", dt_attr)
            if m:
                try:
                    return _date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                except ValueError:
                    pass
        text = soup_obj.get_text(" ", strip=True)
    else:
        text = str(text_or_soup)

    # ── 2. Relative Croatian expressions ────────────────────────────────────
    tl = text.lower()
    if "danas" in tl:
        return today
    if "jučer" in tl or "jucer" in tl:
        return today - _td(days=1)
    # "prije 3 dana / sata / tjedna"
    rel = re.search(r"prije\s+(\d+)\s+(dan|sat|tjedan|tjedna|dana|sati)", tl)
    if rel:
        n = int(rel.group(1))
        unit = rel.group(2)
        if "tjedn" in unit:          # tjedan / tjedna
            return today - _td(weeks=n)
        elif "sat" in unit:
            return today  # same day
        else:
            return today - _td(days=n)

    # ── 3. Explicit label then bare numeric patterns ─────────────────────────
    # Try label-prefixed first (more reliable) then fallback to bare match.
    patterns = [
        # with label
        r"(?:objavljeno|datum\s+objave|datum|dodano|oglašeno)[:\s]*"
        r"(\d{1,2})[.\s/]+(\d{1,2})[.\s/]+(\d{4})",
        # bare dd.mm.yyyy
        r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b",
        # ISO yyyy-mm-dd
        r"\b(\d{4})-(\d{2})-(\d{2})\b",
    ]
    for i, pat in enumerate(patterns):
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            try:
                if i < 2:  # dd mm yyyy order
                    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
                else:       # yyyy mm dd order
                    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if 2000 <= y <= today.year + 1 and 1 <= mo <= 12 and 1 <= d <= 31:
                    return _date(y, mo, d)
            except ValueError:
                pass
    return None


def _parse_price(text):
    """Extract numeric EUR price from messy text."""
    if not text:
        return None
    text = text.replace("\xa0", "").replace(" ", "")
    text = re.sub(r"[€EUReur]", "", text)
    text = text.replace(".", "").replace(",", ".")
    m = re.search(r"[\d]+(?:\.[\d]+)?", text)
    if m:
        val = float(m.group())
        if val < 100:
            return None
        return round(val, 2)
    return None


def _parse_float(text):
    if not text:
        return None
    text = text.strip().replace(",", ".")
    m = re.search(r"[\d]+(?:\.[\d]+)?", text)
    return float(m.group()) if m else None


def _parse_int(text):
    if not text:
        return None
    m = re.search(r"\d+", str(text))
    return int(m.group()) if m else None


def _is_novogradnja(text):
    if not text:
        return False
    return "novogradnja" in text.lower()


# ─────────────────────────────────────────────────────────────────────────────
# Scraper base
# ─────────────────────────────────────────────────────────────────────────────
class BaseScraper(ABC):
    name = "base"

    def __init__(self, max_pages=DEFAULT_PAGES, delay_min=MIN_DELAY, delay_max=MAX_DELAY):
        self.max_pages = max_pages
        self.delay_min = delay_min
        self.delay_max = delay_max
        self.session = _get_session()

    @abstractmethod
    def scrape(self):
        """Return list[dict] of listings."""

    def _sleep(self):
        _sleep(self.delay_min, self.delay_max)

    def _log(self, msg, *args):
        log.info("[%s] " + msg, self.name, *args)


# ─────────────────────────────────────────────────────────────────────────────
# 1. Njuskalo
# ─────────────────────────────────────────────────────────────────────────────
class NjuskaloScraper(BaseScraper):
    name = "njuskalo"
    # Scrape Grad Zagreb; county adds Zagrebačka županija (dedup removes overlaps)
    _LOCATION_SLUGS = ["zagreb", "zagrebacka-zupanija"]

    @classmethod
    def _url(cls, slug, page):
        return f"https://www.njuskalo.hr/prodaja-stanova/{slug}?page={page}"

    def scrape(self):
        slugs = self._LOCATION_SLUGS if SCOPE == "zupanija" else [self._LOCATION_SLUGS[0]]
        listings = []

        for slug in slugs:
            self._log("Location slug: %s", slug)
            # Each slug gets its own dedup set so the county slug collects all
            # its listings independently.  Cross-slug duplicates are removed
            # later by the global deduplicate() call.
            slug_seen: set[str] = set()
            for page in range(1, self.max_pages + 1):
                url = self._url(slug, page)
                self._log("  Page %d/%d", page, self.max_pages)
                resp = _fetch_page(self.session, url, self.name,
                                   referer=f"https://www.njuskalo.hr/prodaja-stanova/{slug}")
                if not resp:
                    continue

                soup = BeautifulSoup(resp.text, "html.parser")
                articles = soup.select("li.EntityList-item--Regular, article.entity-body")
                if not articles:
                    articles = soup.select("li[class*='EntityList-item']")
                if not articles:
                    self._log("  No articles on page %d – stopping slug", page)
                    break

                page_added = 0
                for article in articles:
                    try:
                        listing = self._parse_article(article)
                        if not listing:
                            continue
                        if not listing["price_eur"] or listing["price_eur"] <= 0:
                            continue
                        if not listing.get("area_m2"):
                            continue
                        u = listing.get("url") or ""
                        if u and u in slug_seen:
                            continue
                        if u:
                            slug_seen.add(u)
                        listings.append(listing)
                        page_added += 1
                    except Exception as e:
                        log.debug("  Njuskalo parse error: %s", e)

                self._log("  Page %d: +%d  (total %d)", page, page_added, len(listings))
                self._sleep()

        self._log("Total: %d listings", len(listings))
        return listings

    def _parse_article(self, article):
        title_el = article.select_one("h3.entity-title a, h3.entity-title")
        title = title_el.get_text(strip=True) if title_el else ""
        url = ""
        if title_el and title_el.name == "a":
            url = title_el.get("href", "")
            if url and not url.startswith("http"):
                url = "https://www.njuskalo.hr" + url

        price_el = article.select_one("strong.price, .price--eur, .entity-price .price")
        price = _parse_price(price_el.get_text() if price_el else "")

        desc = article.select_one("div.entity-description-main, .entity-description")
        desc_text = desc.get_text(" ", strip=True) if desc else ""

        area = None
        m = re.search(r"([\d]+[,.]?\d*)\s*m[²2]", desc_text)
        if m:
            area = float(m.group(1).replace(",", "."))

        location_text = ""
        loc_el = desc.select_one("span.entity-description-itemCaption") if desc else None
        if loc_el and "Lokacija" in loc_el.get_text():
            sib = loc_el.next_sibling
            if sib:
                location_text = str(sib).strip().strip(",").strip()
        if not location_text:
            location_text = self._extract_location_from_title(title)

        rooms = None
        rm = re.search(r"(\d+[,.]?\d*)\s*sob", desc_text, re.IGNORECASE)
        if rm:
            rooms = float(rm.group(1).replace(",", "."))

        floor = None
        fm = re.search(r"(\d+)\.\s*kat", desc_text, re.IGNORECASE)
        if fm:
            floor = int(fm.group(1))

        # Date: Njuskalo shows it in a <time> element or as "Objavljeno: dd.mm.yyyy."
        listing_date = _parse_listing_date(article)

        return _make_listing(
            source="njuskalo",
            price_eur=price,
            area_m2=area,
            rooms=rooms,
            floor=floor,
            is_new_build=_is_novogradnja(title + " " + desc_text),
            location_text=location_text,
            title=title,
            listing_date=listing_date,
            url=url,
        )

    @staticmethod
    def _extract_location_from_title(title):
        m = re.search(r"Zagreb\s*[,(]\s*([^)]+)", title, re.IGNORECASE)
        if m:
            return m.group(1).strip().rstrip(",").strip()
        if "Zagreb" in title:
            return "Zagreb"
        return ""


# ─────────────────────────────────────────────────────────────────────────────
# 2. Nekretnine.hr
# ─────────────────────────────────────────────────────────────────────────────
class NekretnineScraper(BaseScraper):
    name = "nekretnine"
    BASE = "https://www.nekretnine.hr"

    # (location-slug, base-url) pairs to scrape
    _LOCATIONS = [
        ("zagreb",              "https://www.nekretnine.hr/prodaja-stanovi/zagreb/"),
        ("zagrebacka-zupanija", "https://www.nekretnine.hr/prodaja-stanovi/zagrebacka-zupanija/"),
    ]

    # URL path patterns that identify individual listing detail pages.
    # Listed most-specific first; the scraper tries them in order per page.
    _LISTING_PATH_PATTERNS = [
        re.compile(r"/oglasi/\d+/"),           # old format: /oglasi/12345/
        re.compile(r"/nekretnina/[^/]+-\d+/"), # slug+id:   /nekretnina/stan-zagreb-12345/
        re.compile(r"/nekretnina/[^/?#]{6,}"), # slug-only: /nekretnina/some-long-slug
        re.compile(r"/oglas/[^/?#]{4,}"),      # /oglas/... variant
        re.compile(r"/stan/[^/?#]{4,}"),       # /stan/... variant
    ]

    # Pagination: the site has used ?pag=N and ?stranica=N historically
    _PAGE_PARAMS = ["pag", "stranica", "page", "str"]

    @staticmethod
    def _is_listing_href(href: str) -> bool:
        """Return True if href looks like a detail-page link."""
        for pat in NekretnineScraper._LISTING_PATH_PATTERNS:
            if pat.search(href):
                return True
        return False

    def _page_url(self, base: str, page: int) -> str:
        if page <= 1:
            return base
        # default pagination param (confirmed working)
        return f"{base}?pag={page}"

    def _detect_pagination(self, soup, base_url: str, current_page: int) -> str | None:
        """Try to find a 'next page' link so we can adapt to changed param names."""
        next_candidates = soup.select("a[rel='next'], a.next, a[aria-label*='ljedeć'], a[aria-label*='next']")
        for a in next_candidates:
            href = a.get("href", "")
            if href and "nekretnine.hr" in href or href.startswith("/"):
                return href if href.startswith("http") else self.BASE + href
        # try common pagination patterns in all links
        for a in soup.find_all("a", href=True):
            href = a.get("href", "")
            for param in self._PAGE_PARAMS:
                m = re.search(rf"[?&]{param}=(\d+)", href)
                if m and int(m.group(1)) == current_page + 1:
                    return href if href.startswith("http") else self.BASE + href
        return None

    def _extract_listing_links(self, soup) -> list[tuple[str, object]]:
        """
        Return a list of (href, anchor_element) for all listing detail links on page.
        Tries URL-pattern matching first, then falls back to card-container discovery.
        """
        found: dict[str, object] = {}  # href -> anchor

        # Strategy 1: URL pattern matching (covers both old and new URL formats)
        for a in soup.find_all("a", href=True):
            href = a.get("href", "")
            if self._is_listing_href(href):
                full = href if href.startswith("http") else self.BASE + href
                if full not in found:
                    found[full] = a

        if found:
            return list(found.items())

        # Strategy 2: structural heuristic — find card-like containers that contain a price
        # and have a single prominent link whose href goes deeper than 2 path segments.
        self._log("  WARNING: URL-pattern matching found nothing — trying structural heuristic")
        for card in soup.select("article, li.property, div.property, div[class*='oglas'], div[class*='listing'], div[class*='card']"):
            price_text = card.get_text()
            if not re.search(r"[\d.]{4,}\s*€|€\s*[\d.]{4,}", price_text):
                continue
            for a in card.find_all("a", href=True):
                href = a.get("href", "")
                if not href or href.startswith("#") or href.startswith("javascript"):
                    continue
                # must be a "deep" path (at least 2 slashes after host)
                path = href if href.startswith("/") else "/" + href.split("/", 3)[-1]
                if path.count("/") >= 2 and len(path) > 10:
                    full = href if href.startswith("http") else self.BASE + href
                    if "nekretnine.hr" in full or full.startswith(self.BASE):
                        if full not in found:
                            found[full] = a
                            break  # one link per card

        return list(found.items())

    def scrape(self):
        locations = self._LOCATIONS if SCOPE == "zupanija" else [self._LOCATIONS[0]]
        listings = []

        for slug, base_url in locations:
            self._log("Location: %s", slug)
            loc_seen: set[str] = set()
            consecutive_empty = 0

            for page in range(1, self.max_pages + 1):
                url = self._page_url(base_url, page)
                self._log("  Page %d/%d  %s", page, self.max_pages, url)
                resp = _fetch_page(self.session, url, self.name, referer=base_url)
                if not resp:
                    consecutive_empty += 1
                    if consecutive_empty >= 3:
                        self._log("  3 consecutive fetch failures – stopping location")
                        break
                    continue
                consecutive_empty = 0

                soup = BeautifulSoup(resp.text, "html.parser")

                # On page 1 log a sample of all hrefs to help diagnose selector drift
                if page == 1:
                    all_hrefs = [a.get("href","") for a in soup.find_all("a", href=True)
                                 if a.get("href","").startswith("/") and len(a.get("href","")) > 5]
                    self._log("  [debug] Sample hrefs on p1: %s", all_hrefs[:15])

                link_pairs = self._extract_listing_links(soup)

                unique_cards = []
                for href, anchor in link_pairs:
                    if href in loc_seen:
                        continue
                    loc_seen.add(href)
                    parent = anchor.find_parent(["article", "li", "div"])
                    container = parent if parent else anchor
                    unique_cards.append((href, container))

                if not unique_cards:
                    self._log("  No listing cards on page %d – stopping location", page)
                    break

                page_added = 0
                for href, card in unique_cards:
                    try:
                        listing = self._parse_card(card, href)
                        if listing and listing["price_eur"] and listing["price_eur"] > 0 and listing.get("area_m2"):
                            listings.append(listing)
                            page_added += 1
                    except Exception as e:
                        log.debug("  Nekretnine parse error: %s", e)

                self._log("  Page %d: +%d  (total %d)", page, page_added, len(listings))
                self._sleep()

        self._log("Total: %d listings", len(listings))
        return listings

    def _parse_card(self, card, href: str = ""):
        """Parse a listing card container. `href` is the already-resolved detail URL."""
        # Build full URL
        url = href if href.startswith("http") else (self.BASE + href if href else "")

        # Try to find the title anchor — any link whose href matches the listing URL
        title_el = None
        for a in card.find_all("a", href=True):
            h = a.get("href", "")
            full_h = h if h.startswith("http") else self.BASE + h
            if full_h == url or self._is_listing_href(h):
                title_el = a
                break

        title = title_el.get_text(strip=True) if title_el else card.get_text(" ", strip=True)[:80]
        text = card.get_text(" ", strip=True)

        # ── Price ──────────────────────────────────────────────────────────────
        price = None
        # Nekretnine formats: "175.000 €" or "€ 175.000" or "175000€"
        for pattern in [
            r"([\d]{2,3}(?:[.\s]\d{3})*(?:,\d{1,2})?)\s*€",   # NNN.NNN €
            r"€\s*([\d]{2,3}(?:[.\s]\d{3})*(?:,\d{1,2})?)",   # € NNN.NNN
        ]:
            pm = re.search(pattern, text)
            if pm:
                raw = pm.group(1).replace(" ", "").replace(".", "").replace(",", ".")
                try:
                    price = float(raw)
                    if price < 1000:   # sanity: no apartment under €1000
                        price = None
                    else:
                        break
                except ValueError:
                    pass
        if price is None:
            price_el = card.select_one("[class*='price'], [class*='cijena'], [class*='kpi'], [class*='iznos']")
            price = _parse_price(price_el.get_text() if price_el else "")

        # ── Area ───────────────────────────────────────────────────────────────
        area = None
        m = re.search(r"([\d]+[,.]?\d*)\s*m[²2]", text)
        if m:
            area = float(m.group(1).replace(",", "."))

        # ── Location ──────────────────────────────────────────────────────────
        location_text = ""
        # 1) from title: "Stan, Trešnjevka, Zagreb" → "Trešnjevka"
        title_text = title_el.get_text(strip=True) if title_el else title
        loc_match = re.search(r",\s*([^,]{3,}?),\s*(?:Zagreb|Samobor|Velika\s+Gorica|Zaprešić|Dugo\s+Selo|Zabok)\s*$",
                              title_text, re.IGNORECASE)
        if loc_match:
            location_text = loc_match.group(1).strip()
        elif re.search(r"Zagreb|Samobor|Velika Gorica|Zaprešić", title_text, re.IGNORECASE):
            parts = [p.strip() for p in title_text.split(",")]
            # last part is city, second-to-last is district
            if len(parts) >= 2 and len(parts[-2]) > 2:
                location_text = parts[-2]
        # 2) dedicated location element
        if not location_text:
            for sel in ["[class*='location']", "[class*='lokacija']", "[class*='adresa']",
                        "[class*='mjesto']", "[itemprop='addressLocality']"]:
                el = card.select_one(sel)
                if el:
                    location_text = el.get_text(strip=True)
                    break
        # 3) strip "Zagreb" suffix if present in location_text
        location_text = re.sub(r",?\s*Zagreb\s*$", "", location_text, flags=re.IGNORECASE).strip()

        # ── Rooms ─────────────────────────────────────────────────────────────
        rooms = None
        room_map = {
            "jednosobni": 1, "dvosobni": 2, "trosobni": 3,
            "četverosobni": 4, "peterosobni": 5, "garsonijera": 1,
        }
        text_lower = text.lower()
        for word, count in room_map.items():
            if word in text_lower:
                rooms = float(count)
                break
        if rooms is None:
            rm = re.search(r"(\d+[,.]?\d*)\s*sob", text, re.IGNORECASE)
            if rm:
                rooms = float(rm.group(1).replace(",", "."))

        # ── Floor ─────────────────────────────────────────────────────────────
        floor = None
        if "prizemlje" in text_lower:
            floor = 0
        elif "suteren" in text_lower or "podrum" in text_lower:
            floor = -1
        else:
            fm = re.search(r"(\d+)[.\s]*kat\b", text, re.IGNORECASE)
            if fm:
                floor = int(fm.group(1))

        is_new = _is_novogradnja(text) or "novogradnja" in text_lower

        # Date: nekretnine.hr shows "Datum objave: 12.04.2026." or a <time> tag
        listing_date = _parse_listing_date(card)

        return _make_listing(
            source="nekretnine",
            price_eur=price,
            area_m2=area,
            rooms=rooms,
            floor=floor,
            is_new_build=is_new,
            location_text=location_text,
            title=title,
            listing_date=listing_date,
            url=url,
        )


# ─────────────────────────────────────────────────────────────────────────────
# 3. Index Oglasi  (JS SPA – scrape individual listing pages from sitemap)
# ─────────────────────────────────────────────────────────────────────────────
class IndexOglasiScraper(BaseScraper):
    """Index Oglasi renders listings client-side (React SPA) so the search
    page HTML contains no listing data.  We scrape individual listing pages
    linked from the sitemap / known detail URL pattern instead."""

    name = "index_oglasi"
    LISTING_SEARCH = "https://www.index.hr/oglasi/nekretnine/prodaja-stanova/oglas/"

    def scrape(self):
        self._log("Index Oglasi is a JavaScript SPA – search pages have no HTML listings")
        self._log("Skipping (requires headless browser which is not available)")
        return []


# ─────────────────────────────────────────────────────────────────────────────
# 4. Oglasnik.hr
# ─────────────────────────────────────────────────────────────────────────────
class OglasnikScraper(BaseScraper):
    name = "oglasnik"
    BASE_URL = "https://www.oglasnik.hr/stanovi-prodaja?page={page}"

    def scrape(self):
        listings = []
        for page in range(1, self.max_pages + 1):
            url = self.BASE_URL.format(page=page)
            self._log("Page %d/%d", page, self.max_pages)
            resp = _fetch_page(self.session, url, self.name)
            if not resp:
                continue

            soup = BeautifulSoup(resp.text, "html.parser")

            cards = []
            for a_tag in soup.find_all("a", href=True):
                href = a_tag.get("href", "")
                if re.search(r"/stanovi-prodaja/.+-oglas-\d+", href):
                    parent = a_tag.find_parent(["div", "li", "article"])
                    container = parent if parent else a_tag
                    if container not in cards:
                        cards.append(container)

            if not cards:
                self._log("  No cards found on page %d – stopping", page)
                break

            page_added = 0
            for card in cards:
                try:
                    listing = self._parse_card(card)
                    if not listing:
                        continue
                    if not listing["price_eur"] or listing["price_eur"] <= 0:
                        continue
                    if not listing.get("area_m2"):
                        continue
                    if not self._is_target(listing, card):
                        continue
                    listings.append(listing)
                    page_added += 1
                except Exception as e:
                    log.debug("  Oglasnik parse error: %s", e)

            self._log("  Page %d: +%d  (total %d)", page, page_added, len(listings))
            self._sleep()

        self._log("Total: %d listings", len(listings))
        return listings

    @staticmethod
    def _is_target(listing, card):
        """Keep listings in Grad Zagreb or Zagrebačka županija."""
        card_text = card.get_text(" ", strip=True)
        return _is_target_area(
            listing.get("location_text", ""),
            listing.get("title", ""),
            card_text,
        )

    def _parse_card(self, card):
        text = card.get_text(" ", strip=True)

        title_el = card.select_one("h3, h2")
        if not title_el:
            title_el = card.find("a", href=re.compile(r"/stanovi-prodaja/.+-oglas-\d+"))
        title = title_el.get_text(strip=True) if title_el else text[:100]

        url = ""
        link_el = card.find("a", href=re.compile(r"/stanovi-prodaja/.+-oglas-\d+"))
        if link_el:
            url = link_el.get("href", "")
            if url and not url.startswith("http"):
                url = "https://www.oglasnik.hr" + url

        price = None
        price_match = re.search(r"([\d.,]+)\s*(?:€|EUR)", text)
        if price_match:
            raw = price_match.group(1).replace(".", "").replace(",", ".")
            try:
                price = float(raw)
                if price < 100:
                    price = None
            except ValueError:
                pass

        area = None
        area_match = re.search(r"[Pp]ovršina[:\s]*([\d.,]+)\s*m", text)
        if area_match:
            area = float(area_match.group(1).replace(",", "."))
        if not area:
            m = re.search(r"([\d]+[,.]?\d*)\s*m[²2]", text)
            if m:
                area = float(m.group(1).replace(",", "."))

        location_text = ""
        loc_match = re.search(r"[Ll]okacija[:\s]*([A-ZČĆŽŠĐa-zčćžšđ\s\-]+)", text)
        if loc_match:
            location_text = loc_match.group(1).strip()
        comma_parts = text.split(",")
        if not location_text or "zagreb" not in location_text.lower():
            for part in comma_parts:
                part = part.strip()
                if re.search(r"Grad Zagreb|Zagreb", part):
                    location_text = part.strip()
                    break

        rooms = None
        rm = re.search(r"(\d+)[,-]?\s*sob", text, re.IGNORECASE)
        if not rm:
            rm = re.search(r"(\d+)[Ss]\+", title)
        if rm:
            rooms = float(rm.group(1))

        floor = None
        fm = re.search(r"(\d+)\.\s*kat", text, re.IGNORECASE)
        if fm:
            floor = int(fm.group(1))
        elif "prizemlje" in text.lower():
            floor = 0

        # Date: oglasnik.hr shows "Datum objave: dd.mm.yyyy." in card text
        listing_date = _parse_listing_date(card)

        return _make_listing(
            source="oglasnik",
            price_eur=price,
            area_m2=area,
            rooms=rooms,
            floor=floor,
            is_new_build=_is_novogradnja(text),
            location_text=location_text,
            title=title,
            listing_date=listing_date,
            url=url,
        )


# ─────────────────────────────────────────────────────────────────────────────
# 5. GoHome.hr  (meta-aggregator: 85 agencies + portals, server-rendered HTML)
# ─────────────────────────────────────────────────────────────────────────────
import base64 as _base64


class GoHomeScraper(BaseScraper):
    """GoHome.hr is a Croatian real estate meta-aggregator covering 85 agencies
    and portals (indomio.hr, crozilla.com, opereta.hr, etc.) — sources that are
    NOT scraped by the other scrapers in this pipeline.

    Key structural advantage: listing titles encode price and area directly:
        "Stan, ZAGREB, Medveščak, 279.000 €, 100,00 m2"

    Redirect links contain base64-encoded JSON with the original portal URL
    in the "Izvor" field, which we decode without following the redirect.
    """

    name = "gohome"
    _BASE = "https://www.gohome.hr/nekretnine.aspx"
    # (query-string, label) pairs — county query broadens results significantly
    _QUERIES = [
        ("stanovi+zagreb+prodaja",              "Grad Zagreb"),
        ("stanovi+zagrebacka+zupanija+prodaja", "Zagrebačka županija"),
    ]

    # Matches "Stan, GRAD, District, price €, area m2"
    # Broadened to capture any Croatian city (ZAGREB, SAMOBOR, VELIKA GORICA, …)
    _TITLE_RE = re.compile(
        r"Stan\s*,\s*([A-ZČĆŽŠĐ][A-ZČĆŽŠĐa-zčćžšđ\s\-]+?)\s*,"
        r"\s*([^,]+?)\s*,\s*([\d.]+(?:,\d+)?)\s*€\s*,\s*([\d.,]+)\s*m",
        re.IGNORECASE,
    )
    # GoHome uses both RedirectTo.aspx and RedirectToReal.aspx with the same ?data= payload
    _REDIRECT_RE = re.compile(
        r"RedirectTo(?:Real)?\.aspx\?data=([A-Za-z0-9+/=_-]+)"
    )

    def scrape(self):
        queries = self._QUERIES if SCOPE == "zupanija" else [self._QUERIES[0]]
        listings = []

        for q_str, label in queries:
            self._log("Query: %s", label)
            base_referer = f"{self._BASE}?q={q_str}"
            # Per-query dedup set — prevents the county query from stopping early
            # because its first pages overlap with the city query results.
            # Cross-query duplicates are removed by global deduplicate() later.
            query_seen: set[str] = set()
            for page in range(1, self.max_pages + 1):
                url = f"{self._BASE}?q={q_str}&page={page}"
                self._log("  Page %d/%d", page, self.max_pages)
                resp = _fetch_page(self.session, url, self.name, referer=base_referer)
                if not resp:
                    continue

                soup = BeautifulSoup(resp.text, "html.parser")
                page_listings = self._parse_page(soup, query_seen)

                if not page_listings:
                    self._log("  No listings on page %d – stopping query", page)
                    break

                listings.extend(page_listings)
                self._log("  Page %d: +%d  (total %d)", page, len(page_listings), len(listings))
                self._sleep()

        self._log("Total: %d listings", len(listings))
        return listings

    def _parse_page(self, soup, seen_hrefs: set | None = None):
        if seen_hrefs is None:
            seen_hrefs = set()
        results = []
        seen_href_local: set[str] = set()
        # Listing rows use RedirectTo.aspx or RedirectToReal.aspx (same base64 payload)
        for a_tag in soup.find_all("a", href=self._REDIRECT_RE):
            href = (a_tag.get("href") or "").strip()
            if not href or href in seen_hrefs or href in seen_href_local:
                continue
            seen_href_local.add(href)
            seen_hrefs.add(href)
            try:
                listing = self._parse_link(a_tag)
                if listing and listing.get("price_eur") and listing.get("area_m2"):
                    results.append(listing)
            except Exception as e:
                log.debug("  GoHome parse error: %s", e)
        return results

    def _parse_link(self, a_tag):
        title = a_tag.get_text(strip=True)
        href = a_tag.get("href", "")

        # Must match structured title format to parse price/area reliably
        m = self._TITLE_RE.search(title)
        if not m:
            return None

        city = m.group(1).strip().title()      # e.g. "Zagreb", "Samobor"
        district = m.group(2).strip()           # e.g. "Medveščak"
        price_raw = m.group(3).replace(".", "").replace(",", ".")
        area_raw = m.group(4).replace(".", "").replace(",", ".")
        try:
            price = float(price_raw)
            area = float(area_raw)
        except ValueError:
            return None

        if price < 1000 or area < 5:
            return None

        # Decode base64 redirect to get original portal URL
        original_url = self._decode_redirect(href)

        # Walk up to find the container block for description / date / rooms
        container = a_tag.find_parent(["li", "div", "article"]) or a_tag
        text = container.get_text(" ", strip=True)

        rooms = None
        room_word_map = {
            "jednosoban": 1, "dvosoban": 2, "trosoban": 3,
            "četverosoban": 4, "peterosoban": 5, "šesterosoban": 6,
        }
        tl = text.lower()
        for word, count in room_word_map.items():
            if word in tl:
                rooms = float(count)
                break
        if rooms is None:
            rm = re.search(r"(\d+)\s*-?\s*sob", text, re.IGNORECASE)
            if not rm:
                rm = re.search(r"(\d+)[Ss]\+", text)
            if rm:
                rooms = float(rm.group(1))

        floor = None
        fm = re.search(r"(\d+)\.\s*kat", text, re.IGNORECASE)
        if fm:
            floor = int(fm.group(1))
        elif "prizemlje" in tl:
            floor = 0

        # Parse date from container text (e.g. "20.03.2026.,")
        listing_date = None
        dm = re.search(r"(\d{1,2})\.(\d{2})\.(\d{4})", text)
        if dm:
            try:
                listing_date = date(int(dm.group(3)), int(dm.group(2)), int(dm.group(1)))
            except ValueError:
                pass

        return _make_listing(
            source="gohome",
            price_eur=price,
            area_m2=area,
            rooms=rooms,
            floor=floor,
            is_new_build=_is_novogradnja(text),
            location_text=f"{district}, {city}",
            title=title,
            listing_date=listing_date,
            url=original_url or href,
        )

    @staticmethod
    def _decode_redirect(href):
        """Decode RedirectTo.aspx / RedirectToReal.aspx ?data=<base64> → original portal URL."""
        m = re.search(
            r"RedirectTo(?:Real)?\.aspx\?data=([A-Za-z0-9+/=_-]+)", href
        )
        if not m:
            return ""
        try:
            # URL-safe base64 variant sometimes used
            b64 = m.group(1).replace("-", "+").replace("_", "/")
            padding = (4 - len(b64) % 4) % 4
            b64 += "=" * padding
            payload = _base64.b64decode(b64).decode("utf-8", errors="replace")
            data = json.loads(payload)
            return data.get("Izvor") or data.get("izvor") or ""
        except Exception:
            return ""


# ─────────────────────────────────────────────────────────────────────────────
# 6. data.zagreb.hr CSV (aggregate stats – logged only)
# ─────────────────────────────────────────────────────────────────────────────
ZAGREB_CSV_URLS = {
    2024: "https://data.zagreb.hr/dataset/6b9455e8-ac67-4dbc-b1ec-58266a9f7495/resource/1fdc8c52-326a-4d30-b494-12681ab07686/download/ukupan-promet-nekretnina-2024.csv",
    2023: "https://data.zagreb.hr/dataset/6b9455e8-ac67-4dbc-b1ec-58266a9f7495/resource/0fc8f986-151f-422e-a385-c72c348c14ae/download/ukupan-promet-nekretnina-2023.csv",
    2022: "https://data.zagreb.hr/dataset/6b9455e8-ac67-4dbc-b1ec-58266a9f7495/resource/b29f751e-4eb4-41e0-b1cb-48d300318442/download/ukupan-promet-nekretnina-2022.csv",
    2021: "https://data.zagreb.hr/dataset/6b9455e8-ac67-4dbc-b1ec-58266a9f7495/resource/f711f3f7-ecfe-4ba7-b1b9-36c2c8492350/download/ukupan-promet-nekretnina-2021.csv",
}


def fetch_zagreb_csv_stats():
    """Download and print aggregate transaction counts from data.zagreb.hr."""
    log.info("[zagreb_csv] Downloading aggregate stats (2021-2024)...")
    for year, url in sorted(ZAGREB_CSV_URLS.items()):
        try:
            resp = requests.get(url, timeout=30)
            resp.raise_for_status()
            content = resp.content.decode("utf-8-sig", errors="replace")
            reader = csv.reader(io.StringIO(content), delimiter=";")
            rows = list(reader)
            if rows:
                log.info("  %d: %d rows in CSV", year, len(rows) - 1)
                header = rows[0] if rows else []
                log.info("    Columns: %s", ", ".join(header[:8]))
                for row in rows[1:4]:
                    log.info("    Sample: %s", " | ".join(row[:8]))
        except Exception as e:
            log.warning("  %d: failed to download: %s", year, e)


# ─────────────────────────────────────────────────────────────────────────────
# Detail page coordinate extraction
# ─────────────────────────────────────────────────────────────────────────────

def _extract_coords_njuskalo(html):
    """Extract GPS coordinates from a Njuskalo.hr listing detail page.

    Tries multiple strategies in order of reliability:
      1. __NEXT_DATA__ JSON blob (Next.js hydration data)
      2. JSON-LD structured data (schema.org/RealEstateListing)
      3. OpenGraph meta tags og:latitude / og:longitude
      4. Inline JS patterns (leaflet, google maps, mapInit)
    """
    # 1. Next.js __NEXT_DATA__
    m = re.search(r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>', html, re.DOTALL)
    if m:
        try:
            data = json.loads(m.group(1))
            # Traverse nested structure looking for lat/lng
            raw = json.dumps(data)
            coord_m = re.search(
                r'"(?:lat|latitude)"\s*:\s*([\d.]+)\s*,\s*"(?:lng|lon|longitude)"\s*:\s*([\d.]+)',
                raw,
            )
            if coord_m:
                lat, lon = float(coord_m.group(1)), float(coord_m.group(2))
                if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                    return lat, lon
        except Exception:
            pass

    soup = BeautifulSoup(html, "html.parser")

    # 2. JSON-LD
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string or "")
            items = data if isinstance(data, list) else [data]
            for item in items:
                geo = item.get("geo") or {}
                if isinstance(geo, dict):
                    lat = geo.get("latitude") or geo.get("lat")
                    lon = geo.get("longitude") or geo.get("lng") or geo.get("lon")
                    if lat and lon:
                        lat, lon = float(lat), float(lon)
                        if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                            return lat, lon
        except Exception:
            pass

    # 3. OpenGraph meta
    lat_meta = soup.find("meta", attrs={"property": "og:latitude"}) or \
               soup.find("meta", attrs={"name": "geo.position"})
    lon_meta = soup.find("meta", attrs={"property": "og:longitude"})
    if lat_meta and lon_meta:
        try:
            return float(lat_meta.get("content")), float(lon_meta.get("content"))
        except Exception:
            pass
    if lat_meta and "geo.position" in (lat_meta.get("name", "")):
        try:
            parts = lat_meta.get("content", "").split(";")
            if len(parts) == 2:
                lat, lon = float(parts[0].strip()), float(parts[1].strip())
                if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                    return lat, lon
        except Exception:
            pass

    # 4. Inline JS patterns
    patterns = [
        r'lat(?:itude)?\s*[=:]\s*([\d.]+)\s*[,;]?\s*(?:.*?\s*)?lon(?:gitude)?\s*[=:]\s*([\d.]+)',
        r'"lat"\s*:\s*([\d.]+)\s*,\s*"(?:lng|lon)"\s*:\s*([\d.]+)',
        r'new\s+(?:L\.)?LatLng\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)',
        r'center\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]',
    ]
    for pat in patterns:
        coord_m = re.search(pat, html, re.IGNORECASE)
        if coord_m:
            try:
                lat, lon = float(coord_m.group(1)), float(coord_m.group(2))
                if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                    return lat, lon
            except Exception:
                pass

    return None, None


def _extract_coords_nekretnine(html):
    """Extract GPS coordinates from a Nekretnine.hr listing detail page.

    Tries multiple strategies in order of reliability:
      1. data-lat / data-lng attributes on map container
      2. JSON-LD structured data
      3. Inline JS variables (mapLat, mapLng, lat, lng)
      4. Leaflet / Google Maps init patterns
    """
    soup = BeautifulSoup(html, "html.parser")

    # 1. data-lat / data-lng on any element
    for el in soup.find_all(attrs={"data-lat": True}):
        try:
            lat = float(el.get("data-lat", ""))
            lon = float(el.get("data-lng") or el.get("data-lon") or el.get("data-longitude", ""))
            if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                return lat, lon
        except Exception:
            pass

    # 2. JSON-LD
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string or "")
            items = data if isinstance(data, list) else [data]
            for item in items:
                geo = item.get("geo") or {}
                if isinstance(geo, dict):
                    lat = geo.get("latitude") or geo.get("lat")
                    lon = geo.get("longitude") or geo.get("lng") or geo.get("lon")
                    if lat and lon:
                        lat, lon = float(lat), float(lon)
                        if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                            return lat, lon
        except Exception:
            pass

    # 3. JS variable assignments
    js_patterns = [
        r'mapLat\s*=\s*([\d.]+)',
        r'mapLng\s*=\s*([\d.]+)',
    ]
    lat_m = re.search(js_patterns[0], html)
    lon_m = re.search(js_patterns[1], html)
    if lat_m and lon_m:
        try:
            lat, lon = float(lat_m.group(1)), float(lon_m.group(1))
            if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                return lat, lon
        except Exception:
            pass

    # 4. Generic inline JS patterns
    patterns = [
        r'"lat"\s*:\s*([\d.]+)\s*,\s*"(?:lng|lon)"\s*:\s*([\d.]+)',
        r'lat(?:itude)?\s*[=:]\s*([\d.]+)\s*[,;]?\s*(?:.*?\s*)?lon(?:gitude)?\s*[=:]\s*([\d.]+)',
        r'new\s+(?:L\.)?LatLng\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)',
    ]
    for pat in patterns:
        coord_m = re.search(pat, html, re.IGNORECASE)
        if coord_m:
            try:
                lat, lon = float(coord_m.group(1)), float(coord_m.group(2))
                if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                    return lat, lon
            except Exception:
                pass

    return None, None


def _extract_coords_oglasnik(html):
    """Extract GPS coordinates from an Oglasnik.hr listing detail page."""
    soup = BeautifulSoup(html, "html.parser")

    for el in soup.find_all(attrs={"data-lat": True}):
        try:
            lat = float(el.get("data-lat", ""))
            lon = float(el.get("data-lng") or el.get("data-lon", ""))
            if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                return lat, lon
        except Exception:
            pass

    patterns = [
        r'"lat"\s*:\s*([\d.]+)\s*,\s*"(?:lng|lon)"\s*:\s*([\d.]+)',
        r'lat(?:itude)?\s*[=:]\s*([\d.]+)\s*[,;]?\s*(?:.*?\s*)?lon(?:gitude)?\s*[=:]\s*([\d.]+)',
        r'new\s+(?:L\.)?LatLng\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)',
    ]
    for pat in patterns:
        coord_m = re.search(pat, html, re.IGNORECASE)
        if coord_m:
            try:
                lat, lon = float(coord_m.group(1)), float(coord_m.group(2))
                if 45.0 < lat < 46.5 and 15.0 < lon < 17.0:
                    return lat, lon
            except Exception:
                pass

    return None, None


_DETAIL_EXTRACTORS = {
    "njuskalo": _extract_coords_njuskalo,
    "nekretnine": _extract_coords_nekretnine,
    "oglasnik": _extract_coords_oglasnik,
}

_detail_coord_cache = {}
_DETAIL_COORD_CACHE_FILE = Path(__file__).parent / "_geocode_cache" / "detail_coord_cache.json"


def _load_detail_coord_cache():
    global _detail_coord_cache
    if _DETAIL_COORD_CACHE_FILE.exists():
        try:
            _detail_coord_cache = json.loads(_DETAIL_COORD_CACHE_FILE.read_text(encoding="utf-8"))
            log.info("Loaded %d detail coord cache entries", len(_detail_coord_cache))
        except Exception:
            _detail_coord_cache = {}


def _save_detail_coord_cache():
    _DETAIL_COORD_CACHE_FILE.write_text(
        json.dumps(_detail_coord_cache, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _fetch_detail_coords_single(args):
    """Worker function for ThreadPoolExecutor: (url, source, referer) -> (url, lat, lon)."""
    url, source, referer = args
    if url in _detail_coord_cache:
        cached = _detail_coord_cache[url]
        return url, cached[0], cached[1]

    extractor = _DETAIL_EXTRACTORS.get(source)
    if not extractor or not url:
        return url, None, None

    # Per-domain throttle: blocks until safe to fetch this hostname
    _domain_throttle.wait(url)

    session = _get_session()
    try:
        resp = _fetch_page(session, url, f"detail/{source}", referer=referer)
        if resp is None:
            return url, None, None
        lat, lon = extractor(resp.text)
        return url, lat, lon
    except Exception as e:
        log.debug("Detail coord fetch failed for %s: %s", url, e)
        return url, None, None


def enrich_with_detail_coords(listings, workers=2):
    """Fetch detail pages for listings that have a URL and no precise coords.

    Replaces Nominatim neighbourhood-centroid coordinates with actual GPS
    coordinates extracted from each listing's detail page.

    Parameters
    ----------
    listings : list[dict]
        All scraped listings (modified in-place).
    workers : int
        Number of concurrent HTTP workers (threads).
    """
    _load_detail_coord_cache()

    # Only sources that we have an extractor for
    eligible = [
        l for l in listings
        if l.get("url") and l.get("source") in _DETAIL_EXTRACTORS
    ]
    if not eligible:
        log.info("No eligible listings for detail coord enrichment")
        return

    log.info(
        "Fetching detail page coordinates for %d listings (%d workers)...",
        len(eligible), workers,
    )

    # Build per-source search page referer so requests look like browser navigation
    _source_referers = {
        "njuskalo": "https://www.njuskalo.hr/prodaja-stanova/zagreb",
        "nekretnine": "https://www.nekretnine.hr/prodaja-stanovi/zagreb/",
        "oglasnik": "https://www.oglasnik.hr/stanovi-prodaja",
    }
    tasks = [
        (l["url"], l["source"], _source_referers.get(l["source"], ""))
        for l in eligible
    ]
    url_to_listing = {l["url"]: l for l in eligible}

    improved = 0
    failed = 0
    cached_hits = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(_fetch_detail_coords_single, t): t for t in tasks}
        for i, future in enumerate(concurrent.futures.as_completed(futures), 1):
            if i % 20 == 0 or i == len(tasks):
                log.info("  Detail coords: %d/%d done (%d improved, %d failed)",
                         i, len(tasks), improved, failed)
            try:
                url, lat, lon = future.result()
                listing = url_to_listing.get(url)
                if listing is None:
                    continue

                if lat and lon:
                    if url in _detail_coord_cache:
                        cached_hits += 1
                    else:
                        _detail_coord_cache[url] = [lat, lon]
                        improved += 1
                    listing["lat"] = lat
                    listing["lon"] = lon
                    listing["_detail_coord"] = True
                else:
                    failed += 1
            except Exception as e:
                log.debug("Detail coord future error: %s", e)
                failed += 1

    _save_detail_coord_cache()
    log.info(
        "Detail coord enrichment done: %d new coords, %d from cache, %d failed",
        improved, cached_hits, failed,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Geocoding
# ─────────────────────────────────────────────────────────────────────────────
_geocode_cache = {}


def _load_geocode_cache():
    global _geocode_cache
    if GEOCODE_CACHE_FILE.exists():
        try:
            _geocode_cache = json.loads(GEOCODE_CACHE_FILE.read_text(encoding="utf-8"))
            log.info("Loaded %d geocode cache entries", len(_geocode_cache))
        except Exception:
            _geocode_cache = {}


def _save_geocode_cache():
    GEOCODE_CACHE_FILE.write_text(
        json.dumps(_geocode_cache, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def coord_in_scope(lat, lon, scope: str = "") -> bool:
    """Is this coordinate inside the metro area we actually scrape?

    Applied to EVERY geocoder answer, from either provider. Without it the
    fallback chain is pointless: Nominatim returning nothing and Mapbox
    returning a confident hit in Slovenia are not "resolved" — the second is
    worse than the first, because it fills the column and stops anyone looking.

    A coordinate outside the box is treated exactly like no answer at all.
    """
    if lat is None or lon is None:
        return False
    try:
        lat = float(lat)
        lon = float(lon)
    except (TypeError, ValueError):
        return False
    box = _SCOPE_BBOX.get((scope or SCOPE).lower()) or _SCOPE_BBOX["zupanija"]
    min_lat, min_lon, max_lat, max_lon = box
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


_nominatim_last_call = 0.0


def _nominatim_is_public(url: str) -> bool:
    host = (urlparse(url or "").hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in _PUBLIC_NOMINATIM_HOSTS)


def _geocode_via_nominatim(query: str, base_url: str = "") -> tuple[float | None, float | None]:
    """Geocode *query* using Nominatim — by default this project's own instance.

    Returns (lat, lon) on success, (None, None) on failure.

    `countrycodes=hr` is not decoration: without it "Dubrava" and "Brezovica"
    match settlements in half a dozen countries, and the caller cannot tell a
    wrong country from a right one by looking at coordinates.

    Talks HTTP directly instead of through geopy's `Nominatim` class so the
    base URL, the parameters and the throttle are all visible here. geopy's
    RateLimiter enforced 1.1 s per call unconditionally, which on a LOCAL
    instance is 27 minutes of sleeping for 1500 listings and buys nothing.
    """
    global _nominatim_last_call
    base = (base_url or NOMINATIM_URL or "").rstrip("/")
    if not base or not query:
        return None, None

    # Politeness only where it is owed. The public instance asks for ≥1 s
    # between requests; our own container does not.
    if _nominatim_is_public(base):
        wait = 1.1 - (time.time() - _nominatim_last_call)
        if wait > 0:
            time.sleep(wait)

    params = {
        "q": query,
        "format": "jsonv2",
        "limit": "1",
        "countrycodes": "hr",
        "addressdetails": "1",
    }
    try:
        resp = requests.get(
            f"{base}/search",
            params=params,
            timeout=10,
            headers={"User-Agent": NOMINATIM_USER_AGENT, "Accept-Language": "hr"},
        )
        _nominatim_last_call = time.time()
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, list) and data:
            return float(data[0]["lat"]), float(data[0]["lon"])
    except Exception as e:
        log.debug("  Nominatim geocode error for '%s': %s", query, e)
        _nominatim_last_call = time.time()
    return None, None


def geocode_query(query: str, mapbox_key: str = "", nominatim_url: str = "",
                  scope: str = "") -> tuple[float | None, float | None, str]:
    """Resolve *query* to a coordinate. Nominatim first, then Mapbox.

    Returns (lat, lon, provider); provider is "" when nothing usable came back.

    Both answers go through `coord_in_scope`. An out-of-area Nominatim hit does
    NOT stop the chain — it is discarded and Mapbox is asked, exactly as if
    Nominatim had returned nothing. Anything else would let one bad match block
    the fallback that exists to catch it.
    """
    lat, lon = _geocode_via_nominatim(query, nominatim_url)
    if coord_in_scope(lat, lon, scope):
        return lat, lon, "nominatim"
    if lat is not None:
        log.debug("  Nominatim answer out of scope for '%s': %s, %s", query, lat, lon)

    key = mapbox_key or MAPBOX_API_KEY
    if not key:
        return None, None, ""

    lat, lon = _geocode_via_mapbox(query, key)
    if coord_in_scope(lat, lon, scope):
        return lat, lon, "mapbox"
    if lat is not None:
        log.debug("  Mapbox answer out of scope for '%s': %s, %s", query, lat, lon)
    return None, None, ""


def _geocode_via_mapbox(query: str, api_key: str) -> tuple[float | None, float | None]:
    """Geocode *query* using the Mapbox Geocoding API.

    Returns (lat, lon) on success, (None, None) on failure.
    Biases results toward the Zagreb metro area via the ``proximity`` parameter.

    Called only for queries Nominatim could not resolve — see `geocode_query`.
    """
    endpoint = f"https://api.mapbox.com/geocoding/v5/mapbox.places/{_url_quote(query)}.json"
    params = {
        "access_token": api_key,
        "country":      "HR",
        "proximity":    f"{ZAGREB_CENTER_LON},{ZAGREB_CENTER_LAT}",
        "types":        "place,locality,neighborhood,address,poi",
        "limit":        "1",
        "language":     "hr",
    }
    try:
        resp = requests.get(endpoint, params=params, timeout=10)
        resp.raise_for_status()
        features = resp.json().get("features", [])
        if features:
            lon, lat = features[0]["center"]
            return float(lat), float(lon)
    except Exception as e:
        log.debug("  Mapbox geocode error for '%s': %s", query, e)
    return None, None


def geocode_listings(listings, mapbox_key: str = "", nominatim_url: str = ""):
    """Fill in lat/lon for listings that have location_text but no coords.

    Nominatim first (this project's own instance), Mapbox only for what
    Nominatim could not resolve — see `geocode_query` for why that order.
    Every answer is bbox-checked before it is accepted.
    """
    _load_geocode_cache()

    need_geocoding = [l for l in listings if not l.get("lat") and l.get("location_text")]
    if not need_geocoding:
        log.info("No listings need geocoding")
        return

    effective_key = mapbox_key or MAPBOX_API_KEY
    effective_nominatim = nominatim_url or NOMINATIM_URL
    log.info(
        "Geocoding %d listings — Nominatim (%s) → Mapbox (%s)",
        len(need_geocoding),
        effective_nominatim or "disabled",
        "key set" if effective_key else "no key",
    )

    geocoded = 0
    failed = 0
    cached = 0
    unusable = 0
    by_provider = {"nominatim": 0, "mapbox": 0}

    for listing in need_geocoding:
        loc = listing["location_text"].strip()
        if not loc:
            continue

        # City context is mandatory here — see build_geocode_query.
        street = extract_street_address(listing.get("title"), listing.get("location_text"))
        query = build_geocode_query(loc, street=street, city=listing.get("city") or "Zagreb")
        listing["_geocode_query"] = query
        listing["_had_street"] = bool(street)

        if not query:
            # `location_text` held only a description of the flat, nothing about
            # where it is. Sending it anyway is what produced 765 of the 1485
            # cached queries — and Mapbox answered 764 of them with a
            # proximity-biased guess. Skipping leaves the listing without
            # coordinates, so the fallback below gives it "city" precision and
            # the aggregation correctly excludes it.
            unusable += 1
            continue

        # Cache key is provider-independent now that the chain can answer from
        # either one. Keeping the old "mapbox:"/"nominatim:" prefixes would ask
        # Nominatim again for every query Mapbox had already answered, and vice
        # versa. The provider that actually answered is stored IN the entry, so
        # nothing is lost — and the entry says which geocoder to blame.
        cache_key = f"geo:{query.lower().strip()}"

        # Precision follows the QUERY, not the cache.
        #
        # This line used to read `= "street"`, unconditionally, on every cache
        # hit — while the fresh path five lines below correctly wrote
        # "street" or "district" depending on whether a street was found. The
        # cache file persists between runs, so from the second run onward
        # nearly every listing was stamped "street".
        #
        # That is not a cosmetic mislabel. `MarketPriceController` treats
        # 'exact' and 'street' as the reliable set (ReliableCountSql,
        # PrecisionFilterSql), so district centroids were entering per-area
        # medians as if they were real addresses — the "59.6 % in Gornji grad"
        # bug again, this time wearing a precise-looking label.
        precision = "street" if street else "district"

        if cache_key in _geocode_cache:
            coords = _geocode_cache[cache_key]
            # Entries are [lat, lon] (old format) or [lat, lon, provider].
            if coords:
                listing["lat"] = coords[0]
                listing["lon"] = coords[1]
                listing["geocode_precision"] = precision
                if len(coords) > 2 and coords[2] in by_provider:
                    by_provider[coords[2]] += 1
                cached += 1
            else:
                # Negative cache entry: the query is known not to resolve.
                # Counting it as neither cached nor failed made the summary
                # under-report misses and hide a systematically bad query.
                failed += 1
            continue

        lat, lon, used = geocode_query(
            query, mapbox_key=effective_key, nominatim_url=effective_nominatim
        )
        if lat and lon:
            listing["lat"] = lat
            listing["lon"] = lon
            listing["geocode_precision"] = precision
            listing["_geocode_provider"] = used
            _geocode_cache[cache_key] = [lat, lon, used]
            by_provider[used] = by_provider.get(used, 0) + 1
            geocoded += 1
        else:
            # A miss is cached only when both providers were actually asked and
            # both had nothing. `geocode_query` swallows transport errors, so a
            # Nominatim container that is down would otherwise write permanent
            # "this address does not exist" entries for the whole run.
            if effective_key or not effective_nominatim:
                _geocode_cache[cache_key] = None
            failed += 1

    _save_geocode_cache()
    log.info(
        "Geocoding done: %d cached, %d new, %d failed, %d unusable (no place in location_text)",
        cached, geocoded, failed, unusable,
    )
    log.info(
        "  resolved by: Nominatim %d · Mapbox %d",
        by_provider.get("nominatim", 0), by_provider.get("mapbox", 0),
    )
    # A local Nominatim that is down does not error — it just answers nothing,
    # and the chain quietly bills every lookup to Mapbox. That is a silent
    # change of geocoder for the whole dataset, so it gets said out loud.
    if effective_nominatim and geocoded and by_provider.get("nominatim", 0) == 0:
        log.warning(
            "Nominatim resolved NOTHING (%s). Is the container up? "
            "Everything was geocoded by Mapbox instead.",
            effective_nominatim,
        )
    # Loud guard, same reason as the coord-fallback warning further down: the
    # original defect was invisible because every bad query still came back
    # with a coordinate. A high share here is not a crash — it means a source
    # is putting the listing headline into `location_text` and its rows will
    # only ever be city-level.
    considered = cached + geocoded + failed + unusable
    if considered and unusable / considered > 0.25:
        log.warning(
            "%.1f %% of geocode inputs carried no place name (%d/%d). "
            "Check the scraper that fills location_text.",
            unusable / considered * 100, unusable, considered,
        )


# ─────────────────────────────────────────────────────────────────────────────
# Deduplication
# ─────────────────────────────────────────────────────────────────────────────
def normalize_listing_url(url: str) -> str:
    """Match C#/JS: strip fragment, trim trailing slash on path, lowercase host."""
    if not url or not str(url).strip():
        return ""
    s = str(url).strip()
    try:
        p = urlparse(s)
        if not p.scheme or not p.netloc:
            return s
        path = (p.path or "/").rstrip("/") or "/"
        return urlunparse((p.scheme, p.netloc.lower(), path, p.params, p.query, ""))
    except Exception:
        return s


def deduplicate_by_url(listings):
    """Keep first row per normalized listing URL (same batch)."""
    before = len(listings)
    seen = set()
    unique = []
    for l in listings:
        u = l.get("url")
        if not u:
            unique.append(l)
            continue
        n = normalize_listing_url(str(u))
        if not n:
            unique.append(l)
            continue
        if n in seen:
            continue
        seen.add(n)
        unique.append(l)
    removed = before - len(unique)
    if removed:
        log.info("URL dedup: removed %d rows with duplicate link (%d → %d)", removed, before, len(unique))
    return unique


def deduplicate(listings):
    """Remove duplicates: same URL, then same price + similar area + same source."""
    listings = deduplicate_by_url(listings)
    before = len(listings)
    seen = set()
    unique = []

    for l in listings:
        key = _dedup_key(l)
        if key not in seen:
            seen.add(key)
            unique.append(l)

    removed = before - len(unique)
    if removed:
        log.info("Dedup: removed %d duplicates (%d → %d)", removed, before, len(unique))
    return unique


def _dedup_key(listing):
    """Cross-source key: same apartment on different portals is still a duplicate.

    When GPS coords are available we use (price, area, lat, lon) which gives
    ~11 m precision.  When coords are missing we fall back to
    (price, area, location_text, url_hash) so that two different listings that
    happen to share the same price and area don't wrongly collapse into one.
    """
    price = int(listing.get("price_eur") or 0)
    area = int(listing.get("area_m2") or 0)
    lat = listing.get("lat") or 0
    lon = listing.get("lon") or 0

    if lat and lon:
        return (price, area, round(lat, 4), round(lon, 4))

    # No coords — use URL (most reliable) or title+location as tiebreaker
    url = listing.get("url") or ""
    if url:
        url_hash = hashlib.md5(url.encode()).hexdigest()[:8]
        return (price, area, "url", url_hash)

    title = (listing.get("title") or "").strip().lower()[:60]
    loc = (listing.get("location_text") or "").strip().lower()
    return (price, area, "txt", hashlib.md5(f"{title}|{loc}".encode()).hexdigest()[:8])


# ─────────────────────────────────────────────────────────────────────────────
# DB duplicate check
# ─────────────────────────────────────────────────────────────────────────────
DB_DEDUP_RADIUS_M = 50  # two listings within 50 m with same price+area = duplicate

def _load_existing_from_db():
    """Load existing (price, area, lat, lon) from MarketPrices for dedup."""
    try:
        conn = psycopg2.connect(
            host=DB_HOST, port=DB_PORT,
            dbname=DB_NAME, user=DB_USER, password=DB_PASSWORD,
        )
        with conn.cursor() as cur:
            cur.execute("""
                SELECT "PriceEur", "AreaM2", "Latitude", "Longitude"
                FROM "MarketPrices"
            """)
            rows = cur.fetchall()
        conn.close()
        existing = set()
        for price, area, lat, lon in rows:
            existing.add((
                int(price or 0),
                int(area or 0),
                round(float(lat or 0), 4),
                round(float(lon or 0), 4),
            ))
        log.info("Loaded %d existing records from DB for dedup", len(existing))
        return existing
    except Exception as e:
        log.warning("Could not load existing DB records for dedup: %s", e)
        return set()


def _load_existing_urls_from_db():
    """Normalized Sourceurl / SavedListingLinks.Url already in DB."""
    urls = set()
    try:
        conn = psycopg2.connect(
            host=DB_HOST, port=DB_PORT,
            dbname=DB_NAME, user=DB_USER, password=DB_PASSWORD,
        )
        with conn.cursor() as cur:
            cur.execute(
                """SELECT "Sourceurl" FROM "MarketPrices"
                   WHERE "Sourceurl" IS NOT NULL AND trim("Sourceurl") <> ''"""
            )
            for (u,) in cur.fetchall():
                n = normalize_listing_url(u)
                if n:
                    urls.add(n)
            try:
                cur.execute(
                    """SELECT "Url" FROM "SavedListingLinks"
                       WHERE "Url" IS NOT NULL AND trim("Url") <> ''"""
                )
                for (u,) in cur.fetchall():
                    n = normalize_listing_url(u)
                    if n:
                        urls.add(n)
            except Exception as ex:
                log.debug("SavedListingLinks URL dedup skipped: %s", ex)
        conn.close()
        log.info("Loaded %d normalized URLs from DB for link dedup", len(urls))
    except Exception as e:
        log.warning("Could not load existing URLs for dedup: %s", e)
    return urls


def filter_db_duplicates(listings):
    """Remove listings that already exist in the database (spatial key or same URL)."""
    existing = _load_existing_from_db()
    existing_urls = _load_existing_urls_from_db()
    if not existing and not existing_urls:
        return listings

    before = len(listings)
    unique = []
    for l in listings:
        u = l.get("url")
        if u:
            n = normalize_listing_url(str(u))
            if n and n in existing_urls:
                continue
        if existing:
            key = _dedup_key(l)
            if key in existing:
                continue
        unique.append(l)

    removed = before - len(unique)
    if removed:
        log.info("DB dedup: skipped %d listings already in database (%d → %d)",
                 removed, before, len(unique))
    return unique


# ─────────────────────────────────────────────────────────────────────────────
# DB write
# ─────────────────────────────────────────────────────────────────────────────
def write_to_db(listings):
    """Insert listings into MarketPrices table."""
    valid = [l for l in listings if l.get("lat") and l.get("lon") and l.get("price_eur") and l.get("area_m2")]
    skipped = len(listings) - len(valid)
    if skipped:
        log.info("Skipping %d listings without coordinates, price, or area", skipped)

    if not valid:
        log.warning("No valid listings to write")
        return

    log.info("Writing %d listings to MarketPrices...", len(valid))
    conn = psycopg2.connect(
        host=DB_HOST, port=DB_PORT,
        dbname=DB_NAME, user=DB_USER, password=DB_PASSWORD,
    )
    try:
        with conn.cursor() as cur:
            insert_sql = """
                INSERT INTO "MarketPrices"
                    ("PropertyType", "PriceEur", "AreaM2", "Rooms", "Floor",
                     "IsNewBuild", "ListingDate", "Latitude", "Longitude",
                     "Source", "Sourceurl", "LocationText", "GeocodePrecision")
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """
            scrape_date = date.today()   # fallback when listing has no publish date
            batch = []
            for l in valid:
                listing_date = None
                if l.get("listing_date"):
                    try:
                        if isinstance(l["listing_date"], date):
                            listing_date = l["listing_date"]
                        else:
                            listing_date = datetime.strptime(str(l["listing_date"]), "%Y-%m-%d").date()
                    except Exception:
                        listing_date = None
                # If the site didn't publish a date, record the scraping date so
                # the column is never NULL and time-series queries always work.
                if listing_date is None:
                    listing_date = scrape_date

                batch.append((
                    l.get("property_type", "stan"),
                    l["price_eur"],
                    l.get("area_m2"),
                    l.get("rooms"),
                    l.get("floor"),
                    l.get("is_new_build", False),
                    listing_date,
                    l["lat"],
                    l["lon"],
                    l.get("source"),
                    l.get("url") or None,
                    (l.get("location_text") or "").strip() or None,
                    l.get("geocode_precision") or "unknown",
                ))

                if len(batch) >= 500:
                    cur.executemany(insert_sql, batch)
                    batch = []

            if batch:
                cur.executemany(insert_sql, batch)

            conn.commit()
            log.info("MarketPrices: %d rows inserted", len(valid))

            cur.execute('SELECT count(*) FROM "MarketPrices"')
            total = cur.fetchone()[0]
            log.info("MarketPrices total rows: %d", total)
    except Exception as e:
        conn.rollback()
        log.error("DB write failed: %s", e)
        raise
    finally:
        conn.close()


# ─────────────────────────────────────────────────────────────────────────────
# Summary
# ─────────────────────────────────────────────────────────────────────────────
def print_summary(listings):
    log.info("═══ Scraping Summary ═══")
    by_source = {}
    for l in listings:
        src = l.get("source", "unknown")
        by_source.setdefault(src, []).append(l)

    for src, items in sorted(by_source.items()):
        prices = [i["price_eur"] for i in items if i.get("price_eur")]
        with_coords = sum(1 for i in items if i.get("lat"))
        with_area = sum(1 for i in items if i.get("area_m2"))
        avg_price = sum(prices) / len(prices) if prices else 0
        areas = [i["area_m2"] for i in items if i.get("area_m2")]
        avg_area = sum(areas) / len(areas) if areas else 0
        log.info(
            "  %-15s  %4d listings  %4d geocoded  %4d with area  avg €%.0f  avg %.0f m²",
            src, len(items), with_coords, with_area, avg_price, avg_area,
        )

    total_with_coords = sum(1 for l in listings if l.get("lat"))
    log.info("  %-15s  %4d listings  %4d geocoded", "TOTAL", len(listings), total_with_coords)


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────
SCRAPERS = {
    "njuskalo": NjuskaloScraper,
    "nekretnine": NekretnineScraper,
    "index_oglasi": IndexOglasiScraper,
    "oglasnik": OglasnikScraper,
    "gohome": GoHomeScraper,
}


# ─────────────────────────────────────────────────────────────────────────────
# Repairing precision labels written by the cache bug
# ─────────────────────────────────────────────────────────────────────────────
def fix_street_precision_labels(dry_run: bool = False):
    """Demote rows labelled 'street' whose LocationText holds no street.

    WHY THIS EXISTS AND WHY --regeocode CANNOT DO IT
    ────────────────────────────────────────────────
    `geocode_listings` used to write `geocode_precision = "street"`
    unconditionally on every geocode-cache hit, whatever the query had been.
    The cache file persists between runs, so from the second run onward
    district-level results were being stored as street-level.

    `regeocode_existing` only looks at rows in ('city','district','unknown') —
    by design, since those are the visible centroid stand-ins. The rows this
    bug produced are exactly the ones it skips, because they claim to be fine.

    THE TEST IS SELF-VERIFYING, NOT A GUESS
    ───────────────────────────────────────
    A row may call itself 'street' only if a street can actually be read out of
    its own stored `LocationText`. When `extract_street_address` finds nothing
    there, the label had no basis — whatever produced the coordinate, it was
    not a street match. Such a row is demoted to 'district', which is what the
    query supported.

    'exact' is never touched: that comes from GPS published on the detail page,
    not from geocoding, and has nothing to do with this bug.

    The coordinate is NOT changed. This corrects the claim, not the position —
    run --regeocode afterwards to try to improve the demoted rows.
    """
    conn = psycopg2.connect(host=DB_HOST, port=DB_PORT, dbname=DB_NAME,
                            user=DB_USER, password=DB_PASSWORD)
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT "Id", "LocationText"
                  FROM "MarketPrices"
                 WHERE "GeocodePrecision" = 'street'
                 ORDER BY "Id"
            """)
            rows = cur.fetchall()

        total = len(rows)
        demote = [rid for rid, loc in rows if not extract_street_address(loc or "")]
        keep = total - len(demote)

        log.info(
            "Rows labelled 'street': %d — %d keep the label, %d have no street "
            "in their own LocationText",
            total, keep, len(demote),
        )
        if total and len(demote) / total > 0.5:
            log.warning(
                "%.1f %% of 'street' rows cannot justify that label. That is the "
                "signature of the geocode-cache bug, not of bad listings.",
                len(demote) / total * 100,
            )

        if not demote:
            log.info("Nothing to demote.")
            return

        if dry_run:
            log.info("--dry-run: no rows written. First 10 ids: %s", demote[:10])
            return

        with conn.cursor() as cur:
            cur.executemany(
                'UPDATE "MarketPrices" SET "GeocodePrecision" = %s WHERE "Id" = %s',
                [("district", rid) for rid in demote],
            )
        conn.commit()
        log.info("Demoted %d rows to 'district'. Run --regeocode next.", len(demote))
    finally:
        conn.close()


# ─────────────────────────────────────────────────────────────────────────────
# Re-geocoding existing rows
# ─────────────────────────────────────────────────────────────────────────────
def regeocode_existing(mapbox_key: str = "", dry_run: bool = False, limit: int = 0,
                       nominatim_url: str = ""):
    """Re-geocode rows whose coordinate is a centroid stand-in.

    Targets GeocodePrecision in ('city','district','unknown') — the rows that
    piled 59.6 % of the dataset into one Zagreb district. Uses the stored
    LocationText with the corrected query builder (city context + street when
    the title carried one).

    Latitude/Longitude are updated in place; the trg_marketprice_areas trigger
    recomputes SettlementId/OpcinaId automatically, so no further work is needed.

    Rows with no LocationText cannot be improved here — they predate the column.
    Those need a detail-page re-fetch via Sourceurl; the count is reported so
    you know how many are in that state.
    """
    _load_geocode_cache()

    conn = psycopg2.connect(host=DB_HOST, port=DB_PORT, dbname=DB_NAME,
                            user=DB_USER, password=DB_PASSWORD)
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT "Id", "LocationText", "GeocodePrecision"
                  FROM "MarketPrices"
                 WHERE "GeocodePrecision" IN ('city', 'district', 'unknown')
                   AND "LocationText" IS NOT NULL
                   AND btrim("LocationText") <> ''
                 ORDER BY "Id"
            """ + (f" LIMIT {int(limit)}" if limit else ""))
            rows = cur.fetchall()

            cur.execute("""
                SELECT COUNT(*) FROM "MarketPrices"
                 WHERE "GeocodePrecision" IN ('city', 'district', 'unknown')
                   AND ("LocationText" IS NULL OR btrim("LocationText") = '')
            """)
            missing_text = cur.fetchone()[0]

        log.info("Re-geocoding %d rows; %d more have no LocationText and need a "
                 "detail-page re-fetch via Sourceurl", len(rows), missing_text)
        if not rows:
            return

        effective_key = mapbox_key or MAPBOX_API_KEY
        effective_nominatim = nominatim_url or NOMINATIM_URL
        log.info("Re-geocoding via Nominatim (%s) → Mapbox (%s)",
                 effective_nominatim or "disabled",
                 "key set" if effective_key else "no key")

        improved = failed = 0
        by_provider = {"nominatim": 0, "mapbox": 0}
        updates = []
        for row_id, loc_text, _old in rows:
            street = extract_street_address(loc_text)
            query = build_geocode_query(loc_text, street=street)
            if not query:
                # Same rule as in `geocode_listings`: a `location_text` that
                # says nothing about WHERE the flat is must not be sent. Here
                # it matters twice over — an empty query would be cached under
                # the single key "regeocode:" and then reused as the answer for
                # every other placeless row.
                failed += 1
                continue
            # Shares `geo:` with `geocode_listings` on purpose: the same query
            # has the same answer, and a separate "regeocode:" namespace only
            # meant asking the geocoders twice for it.
            cache_key = f"geo:{query.lower().strip()}"

            if cache_key in _geocode_cache:
                coords = _geocode_cache[cache_key]
            else:
                lat, lon, used = geocode_query(
                    query, mapbox_key=effective_key, nominatim_url=effective_nominatim
                )
                coords = [lat, lon, used] if (lat and lon) else None
                # Do not cache a miss while Nominatim may simply be unreachable
                # — see the same reasoning in `geocode_listings`.
                if coords or effective_key or not effective_nominatim:
                    _geocode_cache[cache_key] = coords

            if coords and len(coords) > 2 and coords[2] in by_provider:
                by_provider[coords[2]] += 1

            if not coords:
                failed += 1
                continue

            # A result that lands back on the city centre is not an improvement.
            if (round(coords[0], 3) == round(ZAGREB_CENTER_LAT, 3)
                    and round(coords[1], 3) == round(ZAGREB_CENTER_LON, 3)):
                failed += 1
                continue

            updates.append((coords[0], coords[1],
                            "street" if street else "district", row_id))
            improved += 1

        _save_geocode_cache()
        log.info("Re-geocode result: %d improved, %d unresolved "
                 "(Nominatim %d · Mapbox %d)",
                 improved, failed,
                 by_provider.get("nominatim", 0), by_provider.get("mapbox", 0))

        if dry_run:
            log.info("--dry-run: no rows written")
            for lat, lon, prec, rid in updates[:10]:
                log.info("  would set id=%s → (%.5f, %.5f) [%s]", rid, lat, lon, prec)
            return

        if updates:
            with conn.cursor() as cur:
                cur.executemany(
                    'UPDATE "MarketPrices" '
                    'SET "Latitude" = %s, "Longitude" = %s, "GeocodePrecision" = %s '
                    'WHERE "Id" = %s',
                    updates,
                )
            conn.commit()
            log.info("Updated %d rows (trigger recomputed SettlementId/OpcinaId)", len(updates))
    finally:
        conn.close()


def regeocode_from_detail_pages(workers: int = 2, dry_run: bool = False, limit: int = 0):
    """Recover real coordinates for existing rows by re-fetching their listing page.

    This is the path for rows that predate the LocationText column: all we have
    is Sourceurl. Detail pages are the BEST source we have — njuskalo,
    nekretnine and oglasnik all publish coordinates in JSON-LD or og:latitude
    meta tags, so a hit here is a genuine address, not a geocoder's guess.
    Those rows are therefore marked 'exact'.

    Reuses the existing _DETAIL_EXTRACTORS, the per-domain throttle, the session
    rotation and the on-disk cache — nothing new is scraped that the
    --detail-coords path could not already scrape.

    Only Latitude/Longitude/GeocodePrecision are written; trg_marketprice_areas
    recomputes SettlementId/OpcinaId.
    """
    _load_detail_coord_cache()

    conn = psycopg2.connect(host=DB_HOST, port=DB_PORT, dbname=DB_NAME,
                            user=DB_USER, password=DB_PASSWORD)
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT "Id", "Sourceurl", "Source"
                  FROM "MarketPrices"
                 WHERE "GeocodePrecision" IN ('city', 'district', 'unknown')
                   AND "Sourceurl" IS NOT NULL
                   AND btrim("Sourceurl") <> ''
                 ORDER BY "Id"
            """ + (f" LIMIT {int(limit)}" if limit else ""))
            rows = cur.fetchall()

            cur.execute("""
                SELECT COUNT(*) FROM "MarketPrices"
                 WHERE "GeocodePrecision" IN ('city', 'district', 'unknown')
                   AND ("Sourceurl" IS NULL OR btrim("Sourceurl") = '')
            """)
            no_url = cur.fetchone()[0]

        supported = [r for r in rows if (r[2] or "").lower() in _DETAIL_EXTRACTORS]
        unsupported = len(rows) - len(supported)
        log.info(
            "Detail re-fetch: %d rows with a usable source, %d from sources without "
            "an extractor, %d with no URL at all",
            len(supported), unsupported, no_url,
        )
        if not supported:
            return

        tasks = [(url, (src or "").lower(), None) for _id, url, src in supported]
        id_by_url = {url: _id for _id, url, _src in supported}

        updates = []
        hits = misses = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(_fetch_detail_coords_single, t): t for t in tasks}
            for fut in concurrent.futures.as_completed(futures):
                try:
                    url, lat, lon = fut.result()
                except Exception:
                    misses += 1
                    continue
                if not (lat and lon):
                    misses += 1
                    continue
                # Sanity box around the Zagreb metro area — a stray coordinate
                # from a mis-parsed page must not be written as fact.
                if not (45.0 < lat < 46.5 and 15.0 < lon < 17.0):
                    misses += 1
                    continue
                _detail_coord_cache[url] = [lat, lon]
                updates.append((lat, lon, "exact", id_by_url[url]))
                hits += 1

        _save_detail_coord_cache()
        log.info("Detail re-fetch result: %d recovered, %d unresolved", hits, misses)

        if dry_run:
            log.info("--dry-run: no rows written")
            for lat, lon, prec, rid in updates[:10]:
                log.info("  would set id=%s → (%.5f, %.5f) [%s]", rid, lat, lon, prec)
            return

        if updates:
            with conn.cursor() as cur:
                cur.executemany(
                    'UPDATE "MarketPrices" '
                    'SET "Latitude" = %s, "Longitude" = %s, "GeocodePrecision" = %s '
                    'WHERE "Id" = %s',
                    updates,
                )
            conn.commit()
            log.info("Updated %d rows (trigger recomputed SettlementId/OpcinaId)", len(updates))
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description="DreamDwell Price Scraper")
    parser.add_argument("--source", choices=list(SCRAPERS.keys()), help="Scrape a single source")
    parser.add_argument("--pages", type=int, default=DEFAULT_PAGES, help="Pages per source")
    parser.add_argument("--dry-run", action="store_true", help="Scrape but don't write to DB")
    parser.add_argument("--skip-geocoding", action="store_true", help="Skip Nominatim geocoding")
    parser.add_argument("--detail-coords", action="store_true",
                        help="Fetch each listing detail page to extract precise GPS coordinates")
    parser.add_argument("--detail-workers", type=int, default=2,
                        help="Concurrent workers for detail page fetching (default: 2)")
    parser.add_argument("--delay-min", type=float, default=MIN_DELAY,
                        help=f"Min seconds between page requests (default: {MIN_DELAY})")
    parser.add_argument("--delay-max", type=float, default=MAX_DELAY,
                        help=f"Max seconds between page requests (default: {MAX_DELAY})")
    parser.add_argument("--skip-njuskalo", action="store_true")
    parser.add_argument("--skip-nekretnine", action="store_true")
    parser.add_argument("--skip-index", action="store_true")
    parser.add_argument("--skip-oglasnik", action="store_true")
    parser.add_argument("--skip-gohome", action="store_true")
    parser.add_argument("--skip-zagreb-csv", action="store_true")
    parser.add_argument(
        "--mapbox-key",
        default="",
        metavar="TOKEN",
        help="Mapbox access token (pk.eyJ1…) for precise geocoding. "
             "Overrides the MAPBOX_API_KEY environment variable.",
    )
    parser.add_argument(
        "--nominatim-url",
        default="",
        metavar="URL",
        help="Nominatim base URL, tried BEFORE Mapbox. Defaults to the "
             f"NOMINATIM_URL constant ({NOMINATIM_URL or 'unset'}) — this "
             "project's own instance from docker-compose.nominatim.yml. "
             "Pass an empty value via --no-nominatim to go straight to Mapbox.",
    )
    parser.add_argument(
        "--no-nominatim",
        action="store_true",
        help="Skip Nominatim and geocode with Mapbox only.",
    )
    parser.add_argument(
        "--fix-precision",
        action="store_true",
        help="Do not scrape. Demote MarketPrices rows labelled 'street' whose "
             "stored LocationText contains no street — the mislabel written by "
             "the geocode-cache bug. Changes only the label, never the "
             "coordinate. Combine with --dry-run to see the count first.",
    )
    parser.add_argument(
        "--regeocode",
        action="store_true",
        help="Do not scrape. Re-geocode existing MarketPrices rows whose "
             "GeocodePrecision is city/district/unknown, using the stored "
             "LocationText and the corrected query builder.",
    )
    parser.add_argument(
        "--regeocode-detail",
        action="store_true",
        help="Do not scrape. Re-fetch the listing page (Sourceurl) for existing "
             "rows with an unreliable coordinate and read the real GPS from it. "
             "This is the path for rows that predate the LocationText column.",
    )
    parser.add_argument(
        "--regeocode-limit",
        type=int,
        default=0,
        help="Cap the number of rows processed by --regeocode (0 = all).",
    )
    parser.add_argument(
        "--scope",
        choices=["zagreb", "zupanija"],
        default=None,
        help="Geographic scope: 'zagreb' (city only) or 'zupanija' (full metro area). "
             "Overrides the SCOPE constant in the source file.",
    )
    args = parser.parse_args()

    # "" means disabled, and --no-nominatim is the only way to say that on the
    # CLI: an argparse default of "" cannot be told apart from "not passed".
    nominatim_url = "" if args.no_nominatim else (args.nominatim_url or NOMINATIM_URL)

    if args.regeocode_detail:
        _sys_mod = __import__("sys").modules[__name__]
        _sys_mod.MIN_DELAY = args.delay_min
        _sys_mod.MAX_DELAY = args.delay_max
        regeocode_from_detail_pages(workers=args.detail_workers,
                                    dry_run=args.dry_run,
                                    limit=args.regeocode_limit)
        return

    if args.fix_precision:
        # Runs BEFORE --regeocode on purpose: demoting first is what puts the
        # mislabelled rows into the set --regeocode actually looks at.
        fix_street_precision_labels(dry_run=args.dry_run)
        if not args.regeocode:
            return

    if args.regeocode:
        regeocode_existing(nominatim_url=nominatim_url,
                           mapbox_key=args.mapbox_key,
                           dry_run=args.dry_run,
                           limit=args.regeocode_limit)
        return

    # Apply CLI overrides to module-level config constants
    import sys as _sys
    _sys.modules[__name__].MIN_DELAY = args.delay_min
    _sys.modules[__name__].MAX_DELAY = args.delay_max
    if args.scope:
        _sys.modules[__name__].SCOPE = args.scope

    effective_mapbox_key = args.mapbox_key or MAPBOX_API_KEY

    log.info(
        "DreamDwell Price Scraper – scope=%s  |  %d pages/source  |  delay %.0f–%.0fs  |  geocoder=%s",
        SCOPE, args.pages, MIN_DELAY, MAX_DELAY,
        "Mapbox" if effective_mapbox_key else "Nominatim",
    )

    # Zagreb CSV stats (aggregate only, no DB insert)
    if not args.skip_zagreb_csv and not args.source:
        fetch_zagreb_csv_stats()

    # Determine which scrapers to run
    all_listings = []
    if args.source:
        scrapers_to_run = {args.source: SCRAPERS[args.source]}
    else:
        scrapers_to_run = dict(SCRAPERS)
        if args.skip_njuskalo:
            scrapers_to_run.pop("njuskalo", None)
        if args.skip_nekretnine:
            scrapers_to_run.pop("nekretnine", None)
        if args.skip_index:
            scrapers_to_run.pop("index_oglasi", None)
        if args.skip_oglasnik:
            scrapers_to_run.pop("oglasnik", None)
        if args.skip_gohome:
            scrapers_to_run.pop("gohome", None)

    for name, cls in scrapers_to_run.items():
        log.info("─── Starting %s ───", name)
        try:
            scraper = cls(max_pages=args.pages,
                          delay_min=args.delay_min,
                          delay_max=args.delay_max)
            listings = scraper.scrape()
            all_listings.extend(listings)
        except Exception as e:
            log.error("Scraper %s failed: %s", name, e)

    if not all_listings:
        log.warning("No listings collected from any source")
        sys.exit(0)

    # Deduplicate
    all_listings = deduplicate(all_listings)

    # Detail page coordinate extraction (precise GPS from listing pages)
    if args.detail_coords:
        enrich_with_detail_coords(all_listings, workers=args.detail_workers)
    else:
        log.info("Detail coord extraction skipped (use --detail-coords to enable)")

    # Geocoding for listings that still lack coordinates
    if not args.skip_geocoding:
        geocode_listings(all_listings, mapbox_key=effective_mapbox_key,
                         nominatim_url=nominatim_url)
    else:
        log.info("Geocoding skipped (--skip-geocoding)")

    # For listings without geocoded coords, try district centroid first, then
    # fall back to Zagreb city center.  All scrapers in this file target Zagreb
    # exclusively, so every listing deserves at least a city-level coordinate.
    fallback_district = 0
    fallback_center = 0
    for l in all_listings:
        if l.get("lat") and l.get("lon"):
            # Already positioned: either published by the listing itself or
            # resolved by the geocoder above (which tags itself "street").
            l.setdefault("geocode_precision", "exact")
            continue
        lat, lon = _district_coords(l.get("location_text", ""))
        if lat and lon:
            l["lat"] = lat
            l["lon"] = lon
            l["geocode_precision"] = "district"
            fallback_district += 1
        else:
            # City-centre stand-in for an unknown address. This line is why
            # 59.6 % of all listings ended up inside Gornji grad - Medveščak:
            # (45.815, 15.982) is the cathedral, and the aggregation counted
            # every one of them as a real address in that district.
            # The coordinate is kept so the row is still usable for city-wide
            # figures, but "city" precision excludes it from per-area stats.
            l["lat"] = ZAGREB_CENTER_LAT
            l["lon"] = ZAGREB_CENTER_LON
            l["geocode_precision"] = "city"
            fallback_center += 1
    if fallback_district or fallback_center:
        log.info(
            "Coord fallback: %d district centroids, %d Zagreb center",
            fallback_district, fallback_center,
        )
        # Loud guard. The original bug was invisible precisely because this was
        # an INFO line among hundreds: 59.6 % of the dataset ended up on the
        # cathedral and nothing complained. Centroid-positioned listings are
        # excluded from per-area statistics, so a high share here means the run
        # produced little usable district data — worth knowing before it ships.
        total = len(all_listings) or 1
        share = (fallback_district + fallback_center) / total
        if share >= 0.25:
            log.warning(
                "%.0f %% of listings (%d/%d) have no real address and fall back to a "
                "centroid. They will NOT count toward settlement/općina statistics. "
                "Check the location extraction and the geocoding query before trusting "
                "this run.",
                share * 100, fallback_district + fallback_center, total,
            )
        if fallback_center and fallback_center / total >= 0.10:
            log.warning(
                "%d listings (%.0f %%) fell back to the city centre (%.3f, %.3f). "
                "That coordinate sits inside one city district, so counting them as "
                "real addresses is what skewed the whole dataset historically.",
                fallback_center, fallback_center / total * 100,
                ZAGREB_CENTER_LAT, ZAGREB_CENTER_LON,
            )

    # Summary
    print_summary(all_listings)

    # Filter out listings that already exist in the database
    if not args.dry_run:
        all_listings = filter_db_duplicates(all_listings)

    # Write to DB
    if args.dry_run:
        log.info("Dry run – not writing to database")
    else:
        write_to_db(all_listings)

    log.info("Done!")


if __name__ == "__main__":
    main()
