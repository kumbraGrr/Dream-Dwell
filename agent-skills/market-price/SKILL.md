---
name: market-price
description: Guide for DreamDwell market prices (€/m²) and geocode precision. Use when a price is missing, wrong, or falls back to the wrong area; when editing the MarketPriceLevels chain, the price scraper, MarketPriceController, or the Manager price map; when listings cluster in one district. Also for "nema cijene u izvještaju", "cijena je za šire područje", "razine cijena", "geokodiranje oglasa", "medijan po četvrti".
---

# Tržišne cijene i preciznost geokodiranja

Cijena je jedini broj u izvještaju koji korisnik može provjeriti na tržištu.
Ako je kriva ili nekvalificirana, diskreditira sve ostalo.

## Dva pravila koja se ne pregovaraju

1. **Cijena uvijek ide s razinom na kojoj je nađena.** Gradski medijan bez
   kvalifikacije čita se kao da opisuje ulicu.
2. **Prosjek se ne smije zvati medijanom.** `statLabel` nosi istinu; ako
   backend nema `MedianPricePerM2`, pad na prosjek je u redu — prešutjeti to nije.

## Lanac razina (konfigurabilan)

`marketPrices.resolveMarketContext` hoda: **naselje → gradska četvrt / općina →
šire područje**, i vraća gdje je stao.

Lanac je u tablici `MarketPriceLevels`, uredivo kroz Manager → „Razine cijena":

| Stupac | Značenje |
|---|---|
| `SortOrder` | redoslijed pokušaja |
| `LevelKey` | `settlement` · `district` · `overall` |
| `DisplayLabel` | tekst koji ide u izvještaj („gradska četvrt") |
| `MinListings` | najmanji uzorak da razina uopće vrijedi |
| `AllowedPrecisions` | koje `GeocodePrecision` vrijednosti smiju ući |
| `IsEnabled` | isključi razinu bez deploya |

**Ne hardkodiraj razine ni pragove u JS.** Ako treba nova razina — redak u
tablici, ne `if`.

## Preciznost geokodiranja — zatvori po defaultu

`MarketPrices.GeocodePrecision` ∈ `exact · street · district · city · unknown`.
U statistiku **po području** smiju samo `exact` i `street`.

Zašto: 59,6 % oglasa (2 408 / 4 040) sjedilo je u *Gornjem gradu - Medveščaku*
jer je scraper svakom neuspjelom geokodiranju dodijelio `ZAGREB_CENTER`
(45.815, 15.982) — katedralu, unutar te četvrti. Svaki medijan po četvrti bio je
kriv, a nijedna brojka nije izgledala sumnjivo.

- `NULL` **nije** pouzdan. Baza tjera `NOT NULL DEFAULT 'unknown'`. Pisac koji
  zaboravi stupac proizvede redak koji je *isključen*, nikad tiho *vjerovan*.
  Podbrojena četvrt je vidljiva; krivo brojena nije.
- `stats-overall` namjerno **ne** filtrira po preciznosti — gradska brojka ne
  ovisi o smještaju unutar grada.
- **Karta u Manageru namjerno prikazuje sve** (LEFT JOIN, bez strogog filtra) uz
  `ReliableListingCount`. Karta pokazuje stvarnost; izvještaj pokazuje ono čemu
  se može vjerovati. Ne izjednačavaj ih.
- Stari redci se **ne** geokodiraju ponovno — adrese su nestale. `--regeocode-detail`
  postoji, ali se namjerno ne koristi.

## Zamke

### `Number(null)` je `0`

```js
Number.isFinite(Number(null))  // true → "0 €/m²" prikazano kao medijan
```

Koristi `numField` iz `marketPrices.js`, nikad goli `Number(field(row, 'X'))`.

### Nominatim `city_district` za Zagreb vraća „Zagreb"

To ne matcha ništa u sloju cijena i tiho se čita kao „nema podataka".
Uvijek `resolveAdministrativeUnits()`.

### Naselje mora doći iz istog sloja koji cijene joinaju

Nominatim vraća mjesni odbor („Stenjevec - sjever") u `suburb`. Sloj cijena
joina na `Settlements`. Nepodudaranje imena izgleda identično kao prazno
područje. Uzmi ime iz `configPolygons` gdje je `tableName === 'settlements'` i
`containsSearchedLocation === true`.

### Datumski stupci su `timestamp`, ne `date`

DTO polja moraju biti `DateTime?`. `DateOnly?` ruši endpoint s
`Invalid cast from 'System.DateTime' to 'System.DateOnly'`.

### Prazni agregati po području su trenutno očekivani

Svi postojeći redci su `unknown`/`city`/`district` i isključeni su, pa izvještaj
pada na „šire područje". Popravlja se samo kako stižu novi scrapeovi. **Ne
rješavaj to ponovnim puštanjem `unknown`.**

## Dijagnostika

```sql
-- Stanje migracija, kvaliteta geokodiranja i aktivni lanac razina
\i backend/Commands/check-marketprice-migrations.sql
```

Skripta ispisuje očekivanu vrijednost pokraj stvarne, raspodjelu
`GeocodePrecision` i što bi svaka razina stvarno našla po području.

Pokreni je protiv baze koju koristi **backend**, ne one koju misliš da koristi:

```bash
docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
```

## Sigurnost

`MarketPriceController` je `[Authorize]` na razini klase. Prije je imao deset
`[AllowAnonymous]` endpointa, uključujući goli `GET /api/MarketPrice` koji je
vraćao svaki scrapean oglas sa `SourceUrl`. **Ne otvaraj ponovno** — ako treba
javni widget, napravi zaseban usko ograničen endpoint.

## Prenosivost

Lanac cijena je namjerno napravljen tako da preživi drugu administrativnu podjelu:

- **Razine su redci u `MarketPriceLevels`**, ne `if`-ovi. Zemlja bez „gradskih
  četvrti" doda ili makne razinu u tablici i ništa se u kodu ne mijenja.
- **`DisplayLabel` je tekst koji ide u izvještaj** — dolazi iz baze, pa se
  prevodi i preimenuje bez deploya.
- **`MinListings` i `AllowedPrecisions` su po razini**, jer se kvaliteta
  geokodiranja razlikuje po izvoru i po gradu.
- **Fallback koordinata je zamka, ne rješenje.** Scraper koji neuspjelo
  geokodiranje zamijeni centrom grada proizvodi podatke koji izgledaju ispravno,
  a nisu — upravo to je dalo 59,6 % oglasa u jednoj četvrti. Za novi izvor
  podataka: radije `unknown` nego pogođena točka.
- **Valuta i mjerna jedinica** su danas fiksno €/m². Ako se pojavi drugo
  tržište, to je konfiguracija, ne `replace` po stringu.
