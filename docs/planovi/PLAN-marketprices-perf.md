# MarketPrices — brzina agregacije i kvaliteta geokodiranja

Analiza koda + mjerenja na produkcijskim endpointima, 4.8.2026.

**Status: OPCIJA B IMPLEMENTIRANA.** Vidi §6 na kraju za popis izmjena i
korake za primjenu.

---

## 0. Prvo ono što nije brzina

Zbroj oglasa iz `stats-by-opcina` na produkciji:

| Jedinica | Oglasa | Udio |
|---|---:|---:|
| **Gornji grad - Medveščak** | **2 408** | **59,6 %** |
| Sesvete | 140 | 3,5 % |
| Maksimir | 128 | 3,2 % |
| Grad Velika Gorica | 126 | 3,1 % |
| Grad Samobor | 125 | 3,1 % |
| Novi Zagreb - zapad | 125 | 3,1 % |
| ostalih 37 jedinica | 988 | 24,5 % |
| **ukupno** | **4 040** | |

**Šezdeset posto svih oglasa sjedi u jednoj gradskoj četvrti.** To nije tržišna
stvarnost — Gornji grad je mala, rijetko naseljena četvrt. To je potpis
**neuspjelog geokodiranja koje pada na centar Zagreba**, a centar Zagreba
geometrijski leži u Gornjem gradu - Medveščaku.

Posljedice, obje ozbiljne:

1. Medijan za Gornji grad je besmislen — sastavljen je od oglasa iz cijelog grada.
2. Sve ostale četvrti imaju **premali uzorak** jer im nedostaju oglasi koji su
   završili u toj hrpi. „Podsused - Vrapče: 56 oglasa" je vjerojatno trebalo
   biti znatno više.

Potvrda iz istog odgovora: u toj grupi `minPriceEur` je **100,00 €**, a
`maxPriceEur` 1 750 000 €. Oglas od 100 € nije nekretnina.

**Zato bih ovo stavio ispred optimizacije.** Brz upit nad krivo raspoređenim
podacima samo brže daje krivi broj. Konkretno treba:

```sql
-- Koliko oglasa dijeli identičnu koordinatu (potpis fallbacka na centroid)?
SELECT "Latitude", "Longitude", COUNT(*) AS n
FROM "MarketPrices"
GROUP BY 1, 2 HAVING COUNT(*) > 5
ORDER BY n DESC LIMIT 20;

-- Očita smeća
SELECT COUNT(*) FROM "MarketPrices" WHERE "PriceEur" < 10000 OR "AreaM2" <= 0;
```

Ako se prva grupa vrati s jednom koordinatom i ~2 400 redaka, dijagnoza je
potvrđena i rješenje je u scraperu (`backend/Scripts/screaper`,
`_geocode_cache`): neuspjelo geokodiranje mora ostaviti `NULL` koordinate i
oglas izuzeti iz agregacije, a ne upisati centar grada.

---

## 1. Zašto agregacija po naseljima traje minutama

Tri uzroka koja se množe.

### 1.1 Točka oglasa se računa po retku, na svaki zahtjev

`MarketPrices` nema geometrijski stupac. Upit ga gradi u letu:

```sql
ST_Transform(ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326), 3765) AS pt_3765
```

📍 `MarketPriceController.GetStatsBySettlement`

Jedini indeks koji bi mogao pomoći je

```csharp
entity.HasIndex(e => new { e.Latitude, e.Longitude });   // DreamDwellContext.cs
```

— **btree nad dva `double`**. Za prostorno sadržavanje je bezvrijedan.

### 1.2 Geometrija naselja je omotana u `CASE`, što gasi njezin indeks

```sql
CASE
  WHEN COALESCE(ST_SRID(s.geom), 0) = 4326 THEN ST_Transform(s.geom, 3765)
  WHEN COALESCE(ST_SRID(s.geom), 0) = 3765 THEN s.geom
  ...
END
```

📍 `MarketPriceController.SqlSettlementGeomHtrs96`

Čim je indeksirani stupac argument funkcije, planer **ne može** koristiti GiST
indeks na `Settlements.geom`. Omotač postoji zato što se ne zna u kojem su
SRID-u poligoni — problem koji se rješava jednom, u podacima, a ne pri svakom
upitu.

### 1.3 Rezultat: nested loop bez indeksa s obje strane

| Sloj | Poligona | Testova po zahtjevu | Opaženo |
|---|---:|---:|---|
| `Admin_opcine` | 43 | ~174 000 | odgovara odmah |
| `Settlements` | ~6 700 (sva naselja RH) | **~27 000 000** | timeout |

Backend si za to sam diže timeout na 120 s
(`HeavySpatialQueryCommandTimeoutSeconds`). To je zaobilaženje simptoma.

I sve se prekopava iznova na svaki poziv — za podatak koji se za dani oglas
**nikad ne mijenja**.

---

## 2. Opcije

### Opcija A — geometrija + GiST indeks (temelj)

Ne dira semantiku ni scraper. Samo omogućuje indekse.

```sql
-- 1. Točka oglasa kao stvarni stupac. 4326 jer su ST_MakePoint i ST_SetSRID
--    IMMUTABLE, pa GENERATED ... STORED prolazi na svakoj verziji PostGIS-a.
--    (ST_Transform je deklariran IMMUTABLE ali to je poznata "laž" i ovisi o
--    spatial_ref_sys — ne oslanjamo se na njega u generiranom stupcu.)
ALTER TABLE "MarketPrices"
  ADD COLUMN geom_4326 geometry(Point, 4326)
  GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint("Longitude", "Latitude"), 4326)
  ) STORED;

CREATE INDEX ix_marketprices_geom_4326
  ON "MarketPrices" USING GIST (geom_4326);

-- 2. Referentni slojevi u istom SRID-u, jednom.
ALTER TABLE "Settlements"
  ADD COLUMN geom_4326 geometry(MultiPolygon, 4326);
UPDATE "Settlements" SET geom_4326 =
  ST_Transform(ST_SetSRID(geom, COALESCE(NULLIF(ST_SRID(geom), 0), 3765)), 4326);
CREATE INDEX ix_settlements_geom_4326 ON "Settlements" USING GIST (geom_4326);

-- isto za "Admin_opcine"
```

Upit tad postaje, bez ijednog omotača:

```sql
INNER JOIN public."Settlements" s ON ST_Within(mp.geom_4326, s.geom_4326)
```

Sadržavanje u 4326 je topološki ispravno — projekcija utječe na udaljenosti i
površine, ne na „je li točka unutar poligona".

**Efekt:** sa ~27 M testova na ~4 000 pretraga po indeksu. Očekivano **ispod
sekunde**.
**Cijena:** dva nova stupca. Poligoni se smiju mijenjati bez ikakvog
ponovnog računanja.

### Opcija B — A + denormalizirana pripadnost (preporuka)

Povrh A, pripadnost se izračuna jednom i spremi:

```sql
ALTER TABLE "MarketPrices"
  ADD COLUMN "SettlementId" bigint NULL,
  ADD COLUMN "OpcinaId"     integer NULL;

CREATE INDEX ix_marketprices_settlement ON "MarketPrices" ("SettlementId");
CREATE INDEX ix_marketprices_opcina     ON "MarketPrices" ("OpcinaId");
```

Održava ih trigger u bazi, ne aplikacija:

```sql
CREATE OR REPLACE FUNCTION assign_marketprice_areas() RETURNS trigger AS $$
BEGIN
  SELECT s.id INTO NEW."SettlementId"
    FROM "Settlements" s
   WHERE ST_Within(ST_SetSRID(ST_MakePoint(NEW."Longitude", NEW."Latitude"), 4326), s.geom_4326)
   LIMIT 1;
  SELECT o.id INTO NEW."OpcinaId"
    FROM "Admin_opcine" o
   WHERE ST_Within(ST_SetSRID(ST_MakePoint(NEW."Longitude", NEW."Latitude"), 4326), o.geom_4326)
   LIMIT 1;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_marketprice_areas
  BEFORE INSERT OR UPDATE OF "Latitude", "Longitude" ON "MarketPrices"
  FOR EACH ROW EXECUTE FUNCTION assign_marketprice_areas();
```

Agregacija tad više uopće nije prostorna:

```sql
SELECT "SettlementId", COUNT(*),
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY "PricePerM2")
FROM "MarketPrices"
WHERE (@PropertyType IS NULL OR "PropertyType" = @PropertyType)
GROUP BY "SettlementId";
```

**Efekt:** obični `GROUP BY` po int indeksu — jedinice milisekundi.
**Zašto trigger, a ne scraper:** vrijedi i za ručni unos i za SQL import, i
scraper ne mora znati ništa o poligonima. Ako se granice ikad promijene, jedan
`UPDATE` prepiše pripadnost.

### Opcija C — materijalizirani pogled

```sql
CREATE MATERIALIZED VIEW mv_market_stats_by_opcina AS SELECT ...;
REFRESH MATERIALIZED VIEW CONCURRENTLY mv_market_stats_by_opcina;
```

**Efekt:** najbrže čitanje.
**Cijena:** podaci su stari do sljedećeg `REFRESH`, i netko ga mora zvati
nakon svakog scrapea. Uvodi operativnu obavezu koju A i B ne traže.

### Usporedba

| | A | B (preporuka) | C |
|---|---|---|---|
| Očekivano vrijeme | < 1 s | ~ms | ~ms |
| Dira scraper | ne | ne | ne |
| Dira write path | ne | trigger | ne |
| Podaci uvijek svježi | da | da | ne |
| Promjena granica | odmah | jedan UPDATE | REFRESH |
| Nova operativna obaveza | ne | ne | da |

---

## 3. Backfill — preporuka

**Radi ga u migraciji, jednokratno.**

Razlog je veličina: tablica ima **oko 4 000 redaka**. To je sitno. Uz GiST
indekse iz koraka A, backfill oba FK-a je jedan `UPDATE` koji traje sekundu-dvije:

```sql
UPDATE "MarketPrices" mp
   SET "SettlementId" = s.id
  FROM "Settlements" s
 WHERE ST_Within(mp.geom_4326, s.geom_4326);
```

Redoslijed u migraciji je bitan — **indeksi prije backfilla**, inače se vraćamo
na isti nested loop:

1. `geom_4326` stupci (`MarketPrices`, `Settlements`, `Admin_opcine`)
2. GiST indeksi
3. FK stupci + btree indeksi
4. `UPDATE` backfill
5. trigger

Odvojeni backfill bi imao smisla tek na stotinama tisuća redaka. Ovdje bi samo
ostavio prozor u kojem agregacija po naseljima ne radi, bez ikakve dobiti.

---

## 4. Redoslijed rada

1. **Provjeriti geokodiranje** (§0). Ovo je preduvjet — bez toga optimiziramo
   dohvat krivih brojeva.
2. **Opcija A** — stupci i indeksi, plus micanje `CASE` omotača iz upita.
   Samostalno rješava problem brzine.
3. **Izmjeriti.** `EXPLAIN (ANALYZE, BUFFERS)` na `stats-by-settlement` prije i
   poslije. Ako je ispod sekunde, B je opcionalan.
4. **Opcija B** ako želimo agregacije u milisekundama i pripremu za veći skup.
5. **Spustiti `HeavySpatialQueryCommandTimeoutSeconds`** sa 120 s natrag na
   nešto razumno. Dok stoji na 120 s, sljedeća ovakva regresija opet će se
   sakriti umjesto da padne.

---

## 6. Što je implementirano

### Pronađen točan uzrok hrpe u Gornjem gradu

`price_scraper.py`, u dijelu koji popunjava koordinate nakon geokodiranja:

```python
else:
    l["lat"] = ZAGREB_CENTER_LAT   # 45.815
    l["lon"] = ZAGREB_CENTER_LON   # 15.982
```

Komentar iznad glasi *„every listing deserves at least a city-level
coordinate"*. Ta točka je zagrebačka katedrala, a katedrala leži u
**Gornjem gradu - Medveščaku**. Svaki oglas kojem geokodiranje nije uspjelo
upisan je kao stvarna adresa u toj četvrti.

### Odgovor na „imamo li drugi način prepoznati lokaciju"

**Da.** `location_text` se scrape-a za svaki oglas
(`price_scraper.py:664` i `:911`) i koristi za geokodiranje — a onda se
**baci**, jer ga `INSERT` nije uključivao. Sad se sprema, pa se loša
koordinata može naknadno ponovno izvesti bez novog scrapea. Uz to postoji i
`Sourceurl`.

### Izmjene

| Datoteka | Što |
|---|---|
| `backend/Commands/add-marketprice-spatial-and-provenance.sql` | **novo** — geometrija, GiST indeksi, `SettlementId`/`OpcinaId`, trigger, backfill |
| `Core/.../MarketPrice.cs` | `LocationText`, `GeocodePrecision`, `SettlementId`, `OpcinaId` + `GeocodePrecisionValues` |
| `DreamDwellContext.cs` | mapiranje i indeksi za nove stupce |
| `MarketPriceController.cs` | sve četiri agregacije: `ST_Within` → equi-join po FK, uz filtriranje nepouzdanih koordinata |
| `price_scraper.py` | bilježi `geocode_precision` (`exact`/`street`/`district`/`city`) i sprema `location_text` |

Razine preciznosti i tko ih smije koristiti:

| Vrijednost | Odakle | U statistici po području? |
|---|---|---|
| `exact` | koordinate iz samog oglasa | da |
| `street` | geokodirano iz adrese | da |
| `district` | centroid četvrti (`_DISTRICT_COORDS`) | **ne** |
| `city` | centar grada — lokacija nepoznata | **ne** |
| `unknown` | stari redovi bez podatka | privremeno da |

`unknown` je zasad dopušten da stari podaci ne nestanu preko noći. Kad scraper
jednom prođe cijeli skup, izbaci ga iz `ReliableGeocodeSql`.

### Odluka o starim podacima

**Stari oglasi se ne dohvaćaju ponovno.** Njihove adrese nisu spremljene i nisu
povratne. Umjesto da ih se pokušava spasiti, oni služe **razini grada** —
razini na kojoj su pošteni — i izlaze iz statistike po naseljima i općinama.

Posljedica koju treba očekivati: nakon deploya su **agregati po područjima
prazni**, jer su svi postojeći redovi `unknown`/`city`/`district`. Izvještaj će
zbog toga koristiti „šire područje" i to izrijekom pisati. Prazna četvrt je
bolja od četvrti čiji je medijan složen od oglasa koji u njoj nisu.

Same se popune čim prvi scrape s popravljenim geokoderom upiše retke s
`exact`/`street` — bez ikakve daljnje intervencije.

### Kako je onemogućeno da se greška ponovi

| Sloj | Mjera |
|---|---|
| Baza | `GeocodePrecision` je `NOT NULL DEFAULT 'unknown'` uz `CHECK` — insert koji zaboravi stupac završi kao *isključen*, nikad kao tiho *pouzdan* |
| API | `ReliableGeocodeSql` više ne prihvaća `NULL` ni `unknown`; samo `exact` i `street` |
| API | `stats-overall` namjerno **ne** filtrira po preciznosti, ali odbacuje očito smeće (`PriceEur < 10000`, `AreaM2 <= 0`) |
| Scraper | upit za geokodiranje uvijek nosi grad i državu; ulica se traži u naslovu |
| Scraper | `log.warning` kad ≥ 25 % oglasa padne na centroid ili ≥ 10 % na centar grada |

Načelo je *fail closed*: podbrojana četvrt je vidljiv problem, krivo brojana nije.

### Popravak postojećih koordinata (nije korišteno — ostaje kao alat)

Nakon primjene SQL-a, `--regeocode` je javio:

```
Re-geocoding 0 rows; 4408 more have no LocationText and need a
detail-page re-fetch via Sourceurl
```

Očekivano — `LocationText` je nov stupac, stari redovi ga nemaju. Za njih
postoji `--regeocode-detail`, koji ide na `Sourceurl` i čita **prave
koordinate** iz JSON-LD / `og:latitude` detaljne stranice. To nije procjena
geokodera nego adresa koju je oglas sam objavio, pa se ti redovi označavaju
kao `exact`.

```bash
# 1. Proba na 50 oglasa, bez pisanja
python price_scraper.py --regeocode-detail --regeocode-limit 50 --dry-run

# 2. Puni prolaz (poštuje throttle po domeni — traje)
python price_scraper.py --regeocode-detail --detail-workers 4

# 3. Za retke koji nakon toga imaju LocationText a još su neprecizni
python price_scraper.py --regeocode
```

Koristi postojeće `_DETAIL_EXTRACTORS`, throttle po domeni, rotaciju sesija i
disk cache — ne dohvaća ništa što `--detail-coords` već ne bi dohvatio.
Koordinate izvan okvira Zagreba (45,0–46,5 / 15,0–17,0) se odbacuju umjesto da
se upišu kao činjenica.

### Primjena

1. ✅ `psql -f backend/Commands/add-marketprice-spatial-and-provenance.sql`
2. `psql -f backend/Commands/harden-marketprice-geocode-precision.sql`
3. **Deploy backenda** — bez ovoga ništa od gornjeg ne vrijedi. Provjera da je
   prošlo: `GET /api/MarketPrice/stats-by-opcina` bez tokena mora vratiti
   **401**, a s tokenom mora sadržavati `medianPricePerM2`.
4. Pokreni scraper da novi oglasi dobiju `location_text` i preciznost

**Nije migrirano:** `hex-opcina-cross` još radi prostorni join. To je
dijagnostički alat u Manageru, ne dira izvještaj ni kartu, pa nisam htio
proširivati opseg. `HeavySpatialQueryCommandTimeoutSeconds` ostaje na 120 s
zbog njega — spusti ga kad i to prijeđe na FK.

---

## 5. Što se usput mijenja u izvještaju

Ništa nužno. `resolveMarketContext` već ide naselje → četvrt → šire područje i
naselju daje 8 sekundi prije nego odustane. Kad agregacija po naseljima
postane brza, izvještaj **sam od sebe** počne koristiti precizniju razinu i
pisati „(naselje)" umjesto „(gradska četvrt / općina)". Bez izmjene koda.
