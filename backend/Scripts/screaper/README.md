# Price Scraper – `price_scraper.py`

Scrapes apartment listings from multiple Croatian real estate portals,
extracts precise GPS coordinates from detail pages, geocodes text locations,
deduplicates, and writes results to the `MarketPrices` table in PostgreSQL.

---

## Data Sources

| # | Source | URL pattern | Listings | Notes |
|---|--------|-------------|----------|-------|
| 1 | **Njuskalo.hr** | `/prodaja-stanova/zagreb?page=N` | ~200/page | Largest Croatian classifieds |
| 2 | **Nekretnine.hr** | `/prodaja-stanovi/zagreb/?pag=N` | ~20/page | Dedicated real estate portal |
| 3 | **Index Oglasi** | — | *disabled* | JS SPA – requires headless browser |
| 4 | **Oglasnik.hr** | `/stanovi-prodaja?page=N` | ~20/page | General classifieds, filtered to Grad Zagreb |
| 5 | **GoHome.hr** | `/nekretnine.aspx?q=stanovi+zagreb+prodaja&page=N` | ~10/page | Meta-aggregator: 85 agencies (indomio.hr, crozilla.com, opereta.hr, agencije...) |
| — | **data.zagreb.hr CSV** | CSV download | — | Official aggregate stats 2021–2024 (logged only, not inserted) |

> **GoHome.hr** aggregira portale koji se NE preklapaju s Njuškalom/Nekretninama – to je dodatni izvor,
> ne duplikat. Naslovi su u formatu `"Stan, ZAGREB, Kvart, 279.000 €, 100,00 m2"` pa se cijena
> i površina parsiraju direktno iz naslova. Originalni URL se dekodira iz base64 redirecta.

---

## Prerequisites

1. **Python 3.10+**

2. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

3. **PostgreSQL** running on `localhost:5432`, database `DreamDwell`.
   Connection comes from environment variables (same names as `Proj/.env`):
   ```powershell
   $env:APP_DB_HOST     = "localhost"
   $env:APP_DB_PORT     = "5432"
   $env:APP_DB_NAME     = "DreamDwell"
   $env:APP_DB_USER     = "postgres"
   $env:APP_DB_PASSWORD = "<lozinka iz Proj/.env>"
   $env:MAPBOX_API_KEY  = "<neobavezno, Mapbox token>"
   ```

4. **MarketPrices table** must exist. Run migrations in order:
   ```
   Proj/backend/Commands/create-market-prices-table.sql
   Proj/backend/Commands/add-market-price-source-url.sql
   ```

---

## CLI Parameters – complete reference

### Core options

| Parameter | Default | Description |
|-----------|---------|-------------|
| `--pages N` | `10` | How many listing pages to fetch per source |
| `--source NAME` | *(all)* | Run only one source: `njuskalo`, `nekretnine`, `oglasnik`, `gohome`, `index_oglasi` |
| `--dry-run` | off | Scrape + geocode but **do not** write to the database |

### Skip individual sources

| Parameter | Skips |
|-----------|-------|
| `--skip-njuskalo` | Njuškalo.hr |
| `--skip-nekretnine` | Nekretnine.hr |
| `--skip-index` | Index Oglasi (already disabled, but excludes it from the run) |
| `--skip-oglasnik` | Oglasnik.hr |
| `--skip-gohome` | GoHome.hr |
| `--skip-zagreb-csv` | data.zagreb.hr aggregate CSV stats |

### Coordinate extraction

| Parameter | Default | Description |
|-----------|---------|-------------|
| `--detail-coords` | off | Fetch each listing's detail page to extract **precise GPS coordinates** instead of relying only on Nominatim neighbourhood geocoding |
| `--detail-workers N` | `2` | Concurrent threads for detail page fetching. Per-domain throttle still applies so increasing this beyond 3–4 won't speed things up much and risks detection |

How `--detail-coords` works:
1. For each listing that has a URL and a supported source (`njuskalo`, `nekretnine`, `oglasnik`), fetches the detail page
2. Tries multiple extraction strategies in order: JSON-LD schema.org geo, `__NEXT_DATA__` blob, `data-lat`/`data-lng` attributes, OpenGraph meta tags, inline JS Leaflet/Google Maps init
3. Results are cached to `_geocode_cache/detail_coord_cache.json` so re-runs skip already-fetched URLs
4. Listings that still lack coords after this step fall through to Nominatim geocoding

### Rate limiting / stealth

| Parameter | Default | Description |
|-----------|---------|-------------|
| `--delay-min SEC` | `4.0` | Minimum seconds to wait between page requests within each scraper |
| `--delay-max SEC` | `10.0` | Maximum seconds (uniform random between min and max) |

> Additional automatic jitter: ~15% of pauses get an extra 5–15s "reading" pause.
> On 429/503 responses: exponential backoff starting at 45s.

### Geocoding

Redoslijed: **Nominatim → Mapbox**. Detalji i razlozi u odjeljku
„Pronalazak adrese" niže.

| Parameter | Description |
|-----------|-------------|
| `--nominatim-url URL` | Nominatim koji se pita PRVI. Zadano `NOMINATIM_URL` (`http://localhost:8080`, vlastita instanca) |
| `--no-nominatim` | Preskoči Nominatim, geokodiraj samo Mapboxom |
| `--mapbox-key TOKEN` | Mapbox token; koristi se samo za ono što Nominatim nije riješio |
| `--skip-geocoding` | Ne geokodiraj uopće (bez `--detail-coords` takvi oglasi ostaju bez koordinata) |
| `--fix-precision` | Ne skrejpa. Spusti etiketu redcima koji lažno tvrde `street` |
| `--regeocode` | Ne skrejpa. Ponovno geokodiraj `city`/`district`/`unknown` redke |

---

## Usage examples

```bash
# Full run – all sources, 10 pages each, geocode, write to DB
python price_scraper.py

# More pages (more listings)
python price_scraper.py --pages 30

# Samo GoHome.hr (preporuka za test)
python price_scraper.py --source gohome --pages 15 --dry-run

# Isti izvor, upis u bazu (bez dry-run)
python price_scraper.py --source gohome --pages 15

# Full run with precise GPS coordinates from detail pages (slower)
python price_scraper.py --detail-coords

# Detail coords with more workers (per-domain throttle still limits speed)
python price_scraper.py --detail-coords --detail-workers 4

# Very polite – extra slow delays
python price_scraper.py --delay-min 8 --delay-max 20

# Skip geocoding – fast insert, only listings where detail-coords worked
python price_scraper.py --detail-coords --skip-geocoding

# Skip GoHome + Oglasnik, just the main two sources
python price_scraper.py --skip-gohome --skip-oglasnik --pages 20

# Run only njuskalo, 50 pages, very polite
python price_scraper.py --source njuskalo --pages 50 --delay-min 6 --delay-max 15
```

---

## What It Does (step by step)

1. **Downloads Zagreb CSV stats** – aggregate transaction data from data.zagreb.hr (2021–2024), logged to console only
2. **Scrapes each portal** – fetches listing pages, parses price / area / rooms / floor / location / new-build status / listing URL
3. **Deduplicates** – removes exact duplicates by source + price + area + location hash; also checks against existing DB rows
4. **Detail coord extraction** *(if `--detail-coords`)* – fetches each listing page to get exact GPS from the map embed
5. **Geocoding** – `location_text` se očisti od opisa stana, pa se pita Nominatim, pa Mapbox za ostatak; svaki odgovor prolazi provjeru okvira. Rezultati u `_geocode_cache/`
6. **Fallback coords** – oglasi bez koordinate dobiju centroid kvarta, pa centar Zagreba, uz preciznost `district` / `city` koja ih isključuje iz statistike po području
7. **Writes to DB** – inserts valid listings (must have coords + price) into `MarketPrices`

---

## Output Table: `MarketPrices`

| Column | Type | Description |
|--------|------|-------------|
| `Id` | SERIAL | Primary key |
| `PropertyType` | VARCHAR(50) | `stan`, `kuca`, `zemljiste`, `poslovni_prostor` |
| `PriceEur` | DECIMAL(12,2) | Listing price in EUR |
| `AreaM2` | DECIMAL(10,2) | Size in m² |
| `PricePerM2` | DECIMAL(12,2) | Auto-computed generated column: `PriceEur / AreaM2` |
| `Rooms` | DECIMAL(3,1) | Number of rooms (e.g. 2.0, 3.5) |
| `Floor` | INTEGER | Floor number (0 = prizemlje, -1 = suteren) |
| `IsNewBuild` | BOOLEAN | `true` = novogradnja |
| `ListingDate` | DATE | Ad publish date (if available) |
| `Latitude` | DOUBLE PRECISION | WGS84 latitude |
| `Longitude` | DOUBLE PRECISION | WGS84 longitude |
| `Source` | VARCHAR(50) | Portal name: `njuskalo`, `nekretnine`, `oglasnik`, `gohome` |
| `SourceUrl` | TEXT | Direct URL to the original listing page |
| `CreatedAt` | TIMESTAMP | When the row was inserted |

---

## Caches

Both cache files live in `_geocode_cache/` and persist across runs:

| File | Contents | When populated |
|------|----------|----------------|
| `geocode_cache.json` | `"geo:trešnjevka, zagreb, croatia" → [lat, lon, "nominatim"]` | Geokodiranje (oba davatelja, jedan ključ) |
| `detail_coord_cache.json` | `"https://njuskalo.hr/..." → [lat, lon]` | `--detail-coords` runs |

Delete these files to force a full re-geocode / re-fetch.

---

## Pronalazak adrese — što je bilo pokvareno (kolovoz 2026)

Tri kvara u lancu „tekst oglasa → upit geokoderu → koordinata → preciznost".
Sva tri su bila **tiha**: nijedan nije davao grešku, svaki je davao koordinatu
koja izgleda jednako dobro kao ispravna.

### 1. Polovica upita nikad nije bila adresa

Mjereno nad `_geocode_cache/geocode_cache.json` — dakle nad upitima koje je
scraper stvarno poslao, ne nad pretpostavkom. Od **1485 upita, 765 (51,5 %)**
bio je oglasni naslov, ne lokacija:

```
podsused-vrapče,gajnice,79m2,3s,parking,lođa
sesvete! potpuno renoviran trosobni stan!
utrina,20.48m2,garsonijera,pogled
```

**764 od tih 765 dobilo je natrag koordinatu.** Mapbox nikad ne kaže „ovo nije
adresa" — vrati najbolji pogodak pristran prema zadanoj blizini, a ona je
centar Zagreba.

Popravak: `clean_location_text()` zadržava samo dijelove koji govore o mjestu.
Nad istih 1485 zapisa: **44 % očišćeno, 24 % odbijeno, 32 % nepromijenjeno.**
Odbijeno znači **prazan upit** — a prazan upit se ne šalje. To je razlika
između „ne znamo gdje je" i koordinate u centru koja se čita kao mjerenje.

Crtica namjerno **nije** separator: `Podsused - Vrapče`, `Trešnjevka - sjever`.

### 2. Ulica se nalazila u ~četvrtini oglasa

Stari izraz je tražio generičku riječ (`ulica|cesta|trg|…`). Većina zagrebačkih
ulica je nema — Ilica, Vlaška, Draškovićeva, Petrinjska, Maksimirska. Uz to je
`re.IGNORECASE` poništio uvjet velikog početnog slova, a nedostatak `\b` iza
generika rezao je usred riječi:

```
"Stan, Zagreb, Ilica 100, 65 m2"   → ""              (promašaj)
"Stan na Trgu bana Jelačića 5"     → "Stan na Trg"   (kriv, i bez broja)
```

Popravak: dva izraza — s generičkom riječi (uz deklinaciju i `\b`) i bez nje
(ime + kućni broj, broj obavezan). Mjereno: 3 od 12 → 12 od 12 na istom skupu.

> Poznato ograničenje, svjesno neriješeno: deklinacija. „u Vlaškoj 12" daje
> `Vlaškoj 12`, ne `Vlaška 12`. Za normalizaciju treba gazetteer ulica (sloj
> `Streets` u PostGIS-u), a nagađanje nastavaka tiho bi kvarilo ispravna imena.

### 3. Preciznost se upisivala iz predmemorije, ne iz upita

```python
if cache_key in _geocode_cache:
    ...
    listing["geocode_precision"] = "street"   # bezuvjetno
```

Svježi put je ispravno pisao `"street" if street else "district"`. Predmemorija
preživljava između pokretanja, pa je **od drugog pokretanja nadalje gotovo sve
bilo označeno kao `street`**.

To nije kozmetika: `MarketPriceController` pušta u medijane po području samo
`exact` i `street` (`ReliableCountSql`, `PrecisionFilterSql`). Centroidi kvarta
ulazili su u statistiku kao prave adrese — isti kvar kao „59,6 % u Gornjem
gradu", samo s etiketom koja izgleda precizno.

### 4. Redoslijed geokodera: Nominatim → Mapbox

Prije je bio izbor JEDNOG davatelja: „ako postoji Mapbox ključ, Mapbox; inače
Nominatim". Kako ključ stoji upisan u izvornom kodu, u praksi je uvijek išao
Mapbox — a projekt vrti **vlastiti Nominatim** (`docker-compose.nominatim.yml`,
cijeli hrvatski PBF s kontinuiranom replikacijom, `http://localhost:8080`).

Sada je lanac:

1. **Nominatim** — ista instanca koju koristi backendov `GeocodingController`.
   Besplatna, bez ograničenja, bez slanja adresa trećoj strani, i zna hrvatske
   adrese iz OSM-a uključujući mala naselja Zagrebačke županije.
2. **Mapbox** — samo za ono što Nominatim nije riješio. Bolji je na
   nepreciznom unosu i tipfelerima, ali zato i odgovara na stvari koje uopće
   nisu adrese, pa ide zadnji.

Nusprodukt koji je jednako važan: dosad je oglas geokodirao Mapbox, a adresu
koju korisnik upiše backendov Nominatim. Za istu ulicu to su bile dvije
koordinate, i ništa na ekranu ne bi pokazalo zašto.

**Svaki odgovor prolazi provjeru okvira** (`coord_in_scope`), i to od oba
davatelja. Geokoder koji vrati „Zagreb" u Sloveniji nije riješio upit nego ga
je zatrpao. Pogodak izvan okvira **ne prekida lanac** — odbaci se i pita se
sljedeći, jer bi inače jedan krivi pogodak blokirao baš onaj rezervni put koji
postoji zbog njega.

| CLI | Značenje |
|-----|----------|
| *(ništa)* | Nominatim s `NOMINATIM_URL` pa Mapbox — zadano |
| `--nominatim-url URL` | druga instanca (npr. javni OSM ili staging) |
| `--no-nominatim` | preskoči Nominatim, samo Mapbox |
| `--skip-geocoding` | ne geokodiraj uopće |

Ograničenje od 1 s po upitu primjenjuje se **samo na javni** OSM
(`nominatim.openstreetmap.org`), jer to traži njihova politika. Nad vlastitom
instancom ne — fiksnih 1,1 s značilo je 27 minuta spavanja na 1500 oglasa ni
za što.

Promašaj se **ne pamti** u predmemoriji dok Nominatim može biti samo
nedostupan. Inače bi ugašen kontejner upisao trajno „ova adresa ne postoji" za
cijeli run. Ako Nominatim ne riješi baš ništa, u logu stoji upozorenje —
tiho prebacivanje cijelog skupa na Mapbox je promjena geokodera, ne detalj.

Predmemorija je sada pod ključem `geo:` umjesto `mapbox:` / `nominatim:` /
`regeocode:`, a davatelj koji je odgovorio zapisan je u samom zapisu
(`[lat, lon, "nominatim"]`). Stari zapisi se čitaju i dalje. Isti upit više se
ne postavlja dvaput samo zato što ga je prošli put riješio drugi davatelj.

> `geopy` više nije ovisnost — Nominatim se zove izravno preko `requests`, da
> osnovni URL, parametri i throttle budu na jednom vidljivom mjestu.

### Popravak zatečenih redaka u bazi

`--regeocode` gleda samo `city/district/unknown`, pa **redke koje je ovaj kvar
označio kao `street` ne dira** — oni tvrde da su u redu. Za njih je dodan
`--fix-precision`:

```bat
python price_scraper.py --fix-precision --dry-run    :: prvo prebroji
python price_scraper.py --fix-precision              :: pa spusti etiketu
python price_scraper.py --regeocode                  :: pa pokušaj popraviti položaj
```

Kriterij je samoprovjerljiv, ne procjena: redak smije nositi `street` samo ako
se iz njegova vlastitog `LocationText` doista može pročitati ulica. Mijenja se
**samo etiketa**, nikad koordinata. `exact` se ne dira — to je GPS s detaljne
stranice i s ovim kvarom nema veze.

### Testovi

```bash
python3 test_address.py      # bez pytesta i bez ovisnosti
```

17 testova. Svaki je **dokazan mutacijom**: `test_legacy_actually_failed` i
`test_legacy_sent_the_noise_to_the_geocoder` drže doslovnu kopiju starog koda i
provjeravaju da on na tim ulazima doista pada. Gdje test prolazi i sa starim
kodom (`test_rejects_non_addresses`), to u njemu i piše — ondje je riječ o
zaštiti od regresije, ne o dokazu popravka.

Podaci za testove nisu izmišljeni: primjeri „šuma" prepisani su iz
`geocode_cache.json`.

Lanac geokodera testira se sa **zamijenjena oba davatelja**, pa testovi ne
diraju mrežu — provjerava se redoslijed (tko je pitan, i je li drugi uopće
pitan) i provjera okvira, a ne odgovor servisa.

---

## Anti-Bot / Polite Crawling

The scraper is designed to behave like a human browser:

- **Rotating User-Agents** via `fake-useragent` (different browser fingerprint per request)
- **Varied headers**: randomised `Accept-Language` (5 hr-HR variants), `DNT`, `Cache-Control`, `Sec-Fetch-*`, `Referer`
- **Human-like delays**: 4–10s between pages + occasional 5–15s "reading" extra pause (15% probability)
- **Per-domain rate limiter**: even with multiple workers, the same hostname is never hit faster than `--delay-min` seconds — regardless of how many threads are running
- **Exponential backoff**: on 429/503 — 45s → 90s → 180s; on 403 — 20s → 40s → 60s
- **No retry on 404** (avoids hammering dead URLs)

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| 403 Forbidden on all pages | IP may be temporarily blocked; wait 10–15 min, try `--delay-min 10 --delay-max 25` |
| 429 on Njuškalo | Increase `--delay-min`; the scraper auto-backs off but slowing down helps prevent it |
| 0 listings from a source | Site HTML structure may have changed; check selectors in the parser class |
| GoHome malo oglasa po stranici | GoHome koristi i `RedirectToReal.aspx` (ne samo `RedirectTo.aspx`); scraper mora hvatati oba; naslov može biti `STAN` vs `Stan` — regex je case-insensitive |
| Geocoding very slow | Normal – Nominatim enforces 1 req/sec; use `--skip-geocoding` or `--detail-coords` instead |
| Many listings without coords | Run with `--detail-coords`; or check `_geocode_cache/geocode_cache.json` for `null` entries |
| DB write fails – column missing | Run `add-market-price-source-url.sql` to add the `Source`/`SourceUrl` columns |
| `fake-useragent` warning on first run | Normal; it downloads a UA database on first use |

---

## Viewing Results in DreamDwell

Scraped data is surfaced in two places in the frontend:

1. **Manager → Tržišne cijene** – Table view with sorting, CRUD, source filter
2. **Manager → Karta cijena** – Interactive map with colour-coded markers (by €/m²), price range filters, stats panel, and clickable popups with `SourceUrl` link
