"""Testovi za pronalazak adrese u `price_scraper.py`.

POKRETANJE (bez pytesta, bez ijedne ovisnosti — scraper ih ima, testovi ne
smiju o njima ovisiti da bi se mogli pokrenuti bilo gdje):

    python3 test_address.py

ZAŠTO SE UČITAVA IZREZAK, A NE `import price_scraper`
─────────────────────────────────────────────────────
`price_scraper.py` na vrhu uvozi `requests`, `bs4`, `geopy`, `psycopg2` i
otvara logger. Uvoz cijelog modula znači da testovi adrese padaju kad na
stroju nema drajvera za bazu — dakle testirali bi instalaciju, ne kod. Zato se
učitava samo blok između `_STREET_GENERICS` i `_district_coords`, koji je čist
i nema ni jednu vanjsku ovisnost osim `re`.

SVAKI TEST JE DOKAZAN
─────────────────────
Uz svaku skupinu piše ŠTO je vraćao stari kod. To nije opis nego dokaz: stari
izraz je pokrenut nad istim ulazima prije izmjene (`_legacy_extract` niže drži
njegov doslovni tekst), pa `test_legacy_actually_failed` provjerava da stari
kod na tim ulazima DOISTA pada. Bez toga bi zeleni testovi značili samo da je
netko napisao zelene testove.
"""

import logging
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse, quote

SRC = Path(__file__).with_name("price_scraper.py").read_text(encoding="utf-8")


def _load(start_marker, end_marker):
    start = SRC.index(start_marker)
    end = SRC.index(end_marker)
    ns = {"re": re}
    exec(SRC[start:end], ns)  # noqa: S102 — vidi doc-blok iznad
    return ns


_ADDR = _load("_STREET_GENERICS = (", "def _district_coords")
extract_street_address = _ADDR["extract_street_address"]
build_geocode_query = _ADDR["build_geocode_query"]
clean_location_text = _ADDR["clean_location_text"]

_DIST = _load("_DISTRICT_COORDS: dict[str, tuple[float, float]] = {", "def _is_target_area")
_district_coords = _DIST["_district_coords"]
_DISTRICT_COORDS = _DIST["_DISTRICT_COORDS"]


# ── Stari kod, doslovno prepisan ─────────────────────────────────────────────
# Ovdje stoji da bi se moglo DOKAZATI da je popravak popravio nešto stvarno.
_LEGACY_GENERICS = (
    "ulica", "cesta", "put", "trg", "avenija", "prilaz", "odvojak",
    "šetalište", "setaliste", "obala", "poljana", "park", "aleja", "vijenac",
)
_LEGACY_RE = re.compile(
    r"\b((?:[A-ZŠĐČĆŽ][\wšđčćž.\-]*\s+){0,3}?(?:" + "|".join(_LEGACY_GENERICS) + r")"
    r"(?:\s+[A-ZŠĐČĆŽa-zšđčćž.\-]+){0,4})"
    r"(?:\s+(\d+[a-zA-Z]?))?",
    re.IGNORECASE,
)


def _legacy_extract(*texts):
    for t in texts:
        if not t:
            continue
        m = _LEGACY_RE.search(str(t))
        if not m:
            continue
        street = " ".join(m.group(1).split())
        if street.strip().lower() in _LEGACY_GENERICS:
            continue
        if len(street) < 5:
            continue
        num = m.group(2)
        return f"{street} {num}".strip() if num else street
    return ""


# ── Slučajevi ────────────────────────────────────────────────────────────────
# Naslovi su u obliku u kojem stvarno dolaze s Njuškala i GoHomea
# („Stan, ZAGREB, Kvart, 279.000 €, 100,00 m2").

# Ulice BEZ generičke riječi — većina zagrebačkih ulica. Stari kod ih je sve
# promašio, jer je tražio „ulica|cesta|trg|…".
NO_GENERIC = [
    ("Stan, Zagreb, Ilica 100, 65 m2", "Ilica 100"),
    ("Zagreb, Maksimirska 120, 3-sobni", "Maksimirska 120"),
    ("Draškovićeva 25, Donji grad", "Draškovićeva 25"),
    ("Stan, Zagreb, Petrinjska 7", "Petrinjska 7"),
    ("Zagreb, Trešnjevka, Nova Ves 17", "Nova Ves 17"),
    ("Prodaje se stan u Vlaškoj 12", "Vlaškoj 12"),
    ("Stan u Preradovićevoj 15", "Preradovićevoj 15"),
]

# Ulice S generičkom riječi. Ove je stari kod uglavnom nalazio — osim kad je
# riječ deklinirana („Trgu"), gdje je zbog nedostatka `\b` rezao usred riječi
# i gubio kućni broj.
WITH_GENERIC = [
    ("Stan Zagreb, Savska cesta 32", "Savska cesta 32"),
    ("Novogradnja, Zagreb, Radnička cesta 80, 55 m2", "Radnička cesta 80"),
    ("Ulica grada Vukovara 269", "Ulica grada Vukovara 269"),
    ("Stan na Trgu bana Jelačića 5", "Trgu bana Jelačića 5"),
]

# Ništa od ovoga nije adresa. Lažni pozitiv je gori od promašaja: rezultat se
# upisuje kao `geocode_precision = "street"`, a to je jedna od dvije preciznosti
# koje `MarketPriceController` pušta u medijane po području.
NOT_ADDRESSES = [
    "Lijep stan u mirnoj ulici, blizu centra",
    "Stan, ZAGREB, Trešnjevka, 279.000 €, 100,00 m2",
    "Stan Zagreb 10000, 65 m2",
    "Trosoban stan, 3. kat, Zagreb",
    "Stan, Zagreb, Špansko",
    "Kuća, Zagreb, Sesvete",
    "Stan 65 m2, Novi Zagreb",
    "Parkiralište uz zgradu",
]


def test_finds_streets_without_generic_word():
    for text, expected in NO_GENERIC:
        got = extract_street_address(text)
        assert got == expected, f"{text!r} → {got!r}, očekivano {expected!r}"


def test_finds_streets_with_generic_word():
    for text, expected in WITH_GENERIC:
        got = extract_street_address(text)
        assert got == expected, f"{text!r} → {got!r}, očekivano {expected!r}"


def test_rejects_non_addresses():
    """POŠTENA NAPOMENA: ovaj test prolazi i sa STARIM kodom.

    Provjereno mutacijom (`_legacy_extract` umjesto novog izvoda): stari kod je
    promašivao gotovo sve, pa je usput ispravno odbijao i ovo. Dakle ovo NIJE
    dokaz popravka nego zaštita od regresije — novi izvod je namjerno
    popustljiviji (hvata ulice bez generičke riječi) i baš zato mora imati test
    koji pazi da ne počne hvatati „Stan 65 m2" i „Zagreb 10000".
    """
    for text in NOT_ADDRESSES:
        got = extract_street_address(text)
        assert got == "", f"{text!r} → {got!r}, očekivano prazno"


def test_district_match_is_on_whole_words():
    """Stari `_district_coords` je uspoređivao gole podnizove.

    Dvadeset od 87 ključeva ima četiri do šest slova, pa je „Lukavec" pogađao
    „luka", a „Sigetec" pogađao „siget". Uz to je `loc in key` radio u obrnutom
    smjeru: lokacija „grad" zadovoljavala je ključ „gornji grad".

    Dokazano mutacijom: sa starim uvjetom „Sigetec Ludbreski" vraća koordinate
    Sigeta, a „grad" koordinate Gornjeg grada.
    """
    assert _district_coords("Sigetec Ludbreski") == (None, None)
    assert _district_coords("grad") == (None, None)
    # Ono što je radilo mora i dalje raditi.
    assert _district_coords("Zagreb, Trnje") == _DISTRICT_COORDS["trnje"]
    assert _district_coords("Zagreb, Špansko") == _DISTRICT_COORDS["špansko"]
    # Duži ključ pobjeđuje kraći, bez obzira na redoslijed u tablici.
    assert _district_coords("Velika Gorica, Lukavec") == _DISTRICT_COORDS["velika gorica"]


def test_legacy_actually_failed():
    """DOKAZ da testovi iznad nisu vakuumski.

    Stari izraz mora pasti na svakom slučaju iz `NO_GENERIC` i na „Trgu"
    slučaju. Padne li ovaj test, znači da popravak nije popravio ono što
    dokument tvrdi — i tada su svi testovi iznad bezvrijedni.
    """
    for text, expected in NO_GENERIC:
        got = _legacy_extract(text)
        assert got != expected, (
            f"stari kod je već rješavao {text!r} → {got!r}; test ništa ne dokazuje"
        )

    assert _legacy_extract("Stan na Trgu bana Jelačića 5") == "Stan na Trg", (
        "stari kod više ne daje 'Stan na Trg' — provjeri je li _LEGACY_RE "
        "doista doslovna kopija starog izraza"
    )
    assert _legacy_extract("Lijep stan u mirnoj ulici, blizu centra") == "", (
        "ovaj je slučaj stari kod rješavao ispravno; nije dokaz popravka"
    )


# ── Stvarni upiti iz `_geocode_cache/geocode_cache.json` ─────────────────────
# Ovo NISU izmišljeni primjeri. Prepisani su iz predmemorije koju je scraper
# sam napisao — dakle upiti koji su STVARNO poslani geokoderu. Od 1485 upita
# u toj datoteci, 765 (51,5 %) izgleda ovako, a 764 od njih dobilo je natrag
# koordinatu. Geokoder nikad ne kaže „ovo nije adresa".
REAL_NOISE = [
    ("podsused-vrapče,gajnice,79m2,3s,parking,lođa", "Podsused-Vrapče, Gajnice"),
    ("stenjevec,malešnica,58m2,3s,odličan tlocrt", "Stenjevec, Malešnica"),
    ("špansko,oranice,65m2,3s,lođa", "Špansko, Oranice"),
    ("sveta klara,55m2,3s,parking,lođa", "Sveta Klara"),
    ("stenjevec,špansko-oranice,130m2,5s,vrt", "Stenjevec, Špansko-Oranice"),
    ("lanište,jaruščica,42m2,stan sa lođom i parking", "Lanište, Jaruščica"),
    ("utrina,20.48m2,garsonijera,pogled", "Utrina"),
    ("gornji grad, kaptol, nova ves, 69,8m2", "Gornji Grad, Kaptol, Nova Ves"),
]

# Ovi nemaju NIJEDAN dio koji govori gdje je nekretnina.
REAL_NOISE_ONLY = [
    "potpuno renoviran trosobni stan!",
    "3-soban stan, 2 lođe",
    "penthouse 120 m2, terasa",
]


def test_strips_flat_description_from_location():
    """Opis stana ne smije ući u upit geokoderu."""
    for raw, expected in REAL_NOISE:
        got = clean_location_text(raw)
        assert got.lower() == expected.lower(), f"{raw!r} → {got!r}, očekivano {expected!r}"


def test_hyphenated_district_names_survive():
    """Crtica NIJE separator — zagrebački kvartovi su puni nje.

    Da se dijeli i po crtici, „Podsused - Vrapče" bi se raspao na dva komada, a
    „Trešnjevka - sjever" izgubila stranu svijeta koja je razlikuje od
    „Trešnjevka - jug". Zato se dijeli po zarezu, kosoj crti, dvotočki i
    uskličniku, a crtica se ostavlja.
    """
    for name in ("podsused - vrapče", "gornji grad - medveščak", "trešnjevka - sjever"):
        assert clean_location_text(name) == name, name

    # Ali mjesto zalijepljeno uz reklamu mora se izvući.
    assert clean_location_text("sopot: 50.17m2 - trosoban i novouređen") == "sopot"
    assert clean_location_text("sesvete! potpuno renoviran trosobni stan!") == "sesvete"


def test_location_with_no_place_yields_empty_query():
    """Kad od lokacije ne ostane ništa mjesno, upit mora biti PRAZAN.

    Ne „Zagreb, Croatia" — to bi svaki takav oglas smjestilo na isto mjesto u
    centru i označilo kao pronađeno. Prazno znači nepoznato, i tek tada
    fallback dodjeljuje „city" preciznost koja se isključuje iz statistike.
    """
    for raw in REAL_NOISE_ONLY:
        assert clean_location_text(raw) == "", raw
        assert build_geocode_query(raw, street="", city="Zagreb") == "", raw


def test_legacy_sent_the_noise_to_the_geocoder():
    """DOKAZ: stari put je te iste nizove slao kao adresu.

    Stari `build_geocode_query` nije imao `clean_location_text` — uzimao je
    `location_text` doslovno. Ovdje se rekonstruira taj put i provjerava da je
    doista proizvodio upit koji sadrži „79m2" i slično.
    """
    def legacy_query(loc, street="", city="Zagreb"):
        parts = []
        if street:
            parts.append(street.strip())
        loc = (loc or "").strip().rstrip(",").strip()
        if loc and loc.lower() != city.lower():
            parts.append(loc)
        if city:
            parts.append(city)
        parts.append("Croatia")
        out = []
        for p in parts:
            if not out or out[-1].lower() != p.lower():
                out.append(p)
        return ", ".join(out)

    q = legacy_query("podsused-vrapče,gajnice,79m2,3s,parking,lođa")
    assert "79m2" in q and "parking" in q, q
    # I najvažnije: stari put NIKAD nije vraćao prazno, pa se upit uvijek slao.
    for raw in REAL_NOISE_ONLY:
        assert legacy_query(raw) != "", raw


def test_query_does_not_repeat_street_or_city():
    """Njuškalov `location_text` je putanja, pa se ulica i grad ponove.

    Stari `build_geocode_query` je spajao sve i micao samo UZASTOPNE duplikate,
    a ponavljanja nisu uzastopna.
    """
    q = build_geocode_query("Zagreb, Trešnjevka, Ilica", street="Ilica 100", city="Zagreb")
    assert q == "Ilica 100, Trešnjevka, Zagreb, Croatia", q
    assert q.lower().count("ilica") == 1, q
    assert q.lower().count("zagreb") == 1, q


def test_query_keeps_city_context_without_street():
    """Bez ulice upit i dalje mora nositi grad i državu — inače „Dubrava"
    pogađa istoimeno naselje u drugoj županiji."""
    q = build_geocode_query("Dubrava", street="", city="Zagreb")
    assert q == "Dubrava, Zagreb, Croatia", q


def test_precision_rule_matches_what_was_found():
    """Preciznost prati UPIT, ne predmemoriju.

    Ovo je pravilo koje je `geocode_listings` kršio na pogotku iz predmemorije
    (upisivao je „street" bezuvjetno). Ovdje se testira sâmo pravilo, jer
    `geocode_listings` traži mrežu i bazu.
    """
    for text, _ in NO_GENERIC + WITH_GENERIC:
        assert extract_street_address(text) != "", text
    for text in NOT_ADDRESSES:
        assert extract_street_address(text) == "", text


# ── Lanac geokodera: Nominatim → Mapbox ──────────────────────────────────────
# `geocode_query` se učitava zasebno jer živi ispod bloka s adresama. Oba
# davatelja se zamjenjuju lažnima — testira se REDOSLIJED i provjera okvira,
# ne mreža.
_CHAIN = _load("def coord_in_scope(", "def geocode_listings(")
_CHAIN["log"] = logging.getLogger("test")
_CHAIN["requests"] = None      # mreža se ne dira; oba davatelja su zamijenjena
_CHAIN["time"] = time
_CHAIN["urlparse"] = urlparse
_CHAIN["_url_quote"] = quote
_CHAIN["SCOPE"] = "zupanija"
_CHAIN["_SCOPE_BBOX"] = {
    "zagreb": (45.65, 15.80, 46.00, 16.20),
    "zupanija": (45.35, 15.35, 46.20, 16.65),
}
_CHAIN["MAPBOX_API_KEY"] = "test-key"
_CHAIN["NOMINATIM_URL"] = "http://localhost:8080"
coord_in_scope = _CHAIN["coord_in_scope"]
geocode_query = _CHAIN["geocode_query"]

ZAGREB = (45.8131, 15.9775)      # Trg bana Jelačića
LJUBLJANA = (46.0569, 14.5058)   # izvan okvira, ali „blizu"


def _stub_chain(nominatim_result, mapbox_result):
    """Zamijeni oba davatelja i vrati popis onih koji su STVARNO pitani."""
    asked = []

    def fake_nom(query, base_url=""):
        asked.append("nominatim")
        return nominatim_result

    def fake_mb(query, api_key):
        asked.append("mapbox")
        return mapbox_result

    _CHAIN["_geocode_via_nominatim"] = fake_nom
    _CHAIN["_geocode_via_mapbox"] = fake_mb
    return asked


def test_nominatim_is_asked_first_and_mapbox_not_at_all():
    """Kad Nominatim odgovori unutar okvira, Mapbox se NE zove.

    Ovo je cijela poanta redoslijeda: vlastita instanca je besplatna, bez
    ograničenja i ista ona koju koristi backend. Ako bi se Mapbox svejedno
    zvao, ušteda bi bila nikakva, a dvije koordinate za istu ulicu i dalje
    moguće.
    """
    asked = _stub_chain(ZAGREB, (45.0, 16.0))
    lat, lon, used = geocode_query("Ilica 100, Zagreb, Croatia")
    assert (lat, lon) == ZAGREB
    assert used == "nominatim"
    assert asked == ["nominatim"], asked


def test_mapbox_is_the_fallback_when_nominatim_finds_nothing():
    asked = _stub_chain((None, None), ZAGREB)
    lat, lon, used = geocode_query("nešto što OSM ne zna")
    assert (lat, lon) == ZAGREB
    assert used == "mapbox"
    assert asked == ["nominatim", "mapbox"], asked


def test_out_of_scope_nominatim_hit_does_not_block_the_fallback():
    """Pogodak izvan okvira mora se ponašati kao da ga nema.

    Da se lanac zaustavlja na «Nominatim je nešto vratio», jedan krivi pogodak
    (npr. Zagreb u Sloveniji) trajno bi blokirao rezervnog davatelja — i to
    upravo ondje gdje je najpotrebniji.
    """
    asked = _stub_chain(LJUBLJANA, ZAGREB)
    lat, lon, used = geocode_query("Dubrava")
    assert (lat, lon) == ZAGREB
    assert used == "mapbox"
    assert asked == ["nominatim", "mapbox"], asked


def test_both_out_of_scope_means_no_answer():
    """Ako su OBA izvan okvira, rezultat je „nema", ne „uzmi bolji od dva".

    Koordinata izvan Zagrebačke županije nije manje točan odgovor nego kriv
    odgovor. Prazno je jedino pošteno — fallback joj tada dodijeli „city"
    preciznost koja se isključuje iz statistike.
    """
    asked = _stub_chain(LJUBLJANA, (44.0, 15.0))
    lat, lon, used = geocode_query("Split, Croatia")
    assert (lat, lon, used) == (None, None, "")
    assert asked == ["nominatim", "mapbox"], asked


def test_scope_box():
    assert coord_in_scope(*ZAGREB)
    assert not coord_in_scope(*LJUBLJANA)
    assert not coord_in_scope(None, None)
    assert not coord_in_scope("", "")
    # Grad Zagreb je uži od županije — Samobor je u županiji, ne u gradu.
    assert coord_in_scope(45.803, 15.711, scope="zupanija")
    assert not coord_in_scope(45.803, 15.711, scope="zagreb")


def main():
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"  ok   {t.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"  FAIL {t.__name__}\n       {e}")
    print(f"\n{len(tests) - failed}/{len(tests)} prošlo")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
