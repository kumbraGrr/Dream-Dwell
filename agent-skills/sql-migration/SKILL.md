---
name: sql-migration
description: Guide for writing DreamDwell SQL migrations in backend/Commands. Use when adding a column, index, table, trigger or backfill, when a migration reports success but nothing changed, or when checking whether a migration has been applied. Also for "napiši migraciju", "dodaj stupac", "SQL skripta", "je li migracija prošla", "column does not exist".
---

# SQL migracije

Migracije se pišu ručno u `backend/Commands/*.sql` i pokreću se rukom (pgAdmin
ili `psql`). Nema alata koji će te uhvatiti — skripta mora uhvatiti samu sebe.

## Obavezno u svakoj skripti

### 1. Pribij shemu

```sql
SET LOCAL search_path TO public;
```

Bez ovoga skripta radi u shemi koju zatekne, a `check` skripta gleda `public` —
pa dobiješ „migracija prošla, stupca nema".

### 2. Kvalificiraj sve s `public.`

```sql
ALTER TABLE public."MarketPrices" ADD COLUMN IF NOT EXISTS "GeocodePrecision" text;
```

Ne `"MarketPrices"` golo. Imena stupaca i tablica su **case-sensitive** i idu u
dvostrukim navodnicima — to je EF Core konvencija u ovoj bazi.

### 3. Idempotentno

`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP … IF EXISTS` prije `CREATE`.
Skripta se mora smjeti pokrenuti dvaput.

### 4. Samoprovjera koja **puca**, ne izvještava

```sql
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'MarketPrices'
       AND column_name  = 'GeocodePrecision'
  ) THEN
    RAISE EXCEPTION 'Migracija nije primijenjena: nedostaje GeocodePrecision';
  END IF;
END
$verify$;
```

`RAISE NOTICE` na kraju skripte je **šuplji uspjeh** — ispiše „gotovo" i kad
ništa nije napravljeno. Uvijek `RAISE EXCEPTION`.

## Obrasci

### Novi stupac s backfillom

```sql
ALTER TABLE public."X" ADD COLUMN IF NOT EXISTS "Y" text;
UPDATE public."X" SET "Y" = 'unknown' WHERE "Y" IS NULL;
ALTER TABLE public."X" ALTER COLUMN "Y" SET DEFAULT 'unknown';
ALTER TABLE public."X" ALTER COLUMN "Y" SET NOT NULL;
```

Redoslijed je bitan: backfill **prije** `NOT NULL`, inače puca na postojećim redcima.

### Denormalizirani FK + trigger umjesto živog spatial joina

Point-in-polygon preko milijuna kombinacija je bio ~27 M testova po upitu.
Rješenje: `geom_4326` generirani stupac + GiST indeks + FK stupci
(`SettlementId`, `OpcinaId`) koje trigger popuni pri INSERT/UPDATE. Upit onda
radi equi-join.

Ako dodaješ generirani `STORED` stupac, izraz mora biti **IMMUTABLE** —
`ST_SetSRID(ST_MakePoint("Lon","Lat"), 4326)` jest, `ST_Transform` nije.

### Konfiguracijska tablica umjesto konstanti u kodu

Vidi `add-marketprice-levels-config.sql`. Kad bi inače pisao prag ili
redoslijed u JS — napravi tablicu i Manager tab.

## Nakon pisanja

1. **Pokreni protiv baze koju koristi backend**, ne one koju misliš da koristi:

```bash
docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
```

2. **Provjeri stanje** postojećom skriptom:

```
backend/Commands/check-marketprice-migrations.sql
```

Ispisuje očekivanu vrijednost pokraj stvarne, pa se ne moraš sjećati kako
„točno" izgleda.

3. **Backend treba rebuild** ako se promijenio oblik podataka — vidi skill
   `verify-deploy`. Migracija u bazi + stara slika u containeru = i dalje ne radi.

## Zamke

- **`42703: column X does not exist` nije nužno baza.** Prvo provjeri **svoj
  SQL**: CTE koji ne projicira stupac, a vanjski `SELECT` ga referencira, daje
  identičnu poruku. Jedna sesija je potrošena na migracije i usporedbe baza dok
  je uzrok bio alias u upitu.
- **`host.docker.internal` se razrješava samo unutar containera.** U pgAdminu na
  hostu → `localhost`.
- **PowerShell ne voli `<`.** Za `psql -f` koristi `-f putanja`, ne `< datoteka`.
- **Široki `replace` po SQL datoteci** ume tiho pokvariti drugi upit. Nakon
  masovne zamjene ispiši sve pogođene upite i pročitaj ih.

## Prenosivost

- **Konfiguracijska tablica umjesto konstante.** Ako bi vrijednost inače bila
  prag ili redoslijed u kodu, napravi tablicu i Manager tab.
  `MarketPriceLevels` je uzor.
- **Ne pretpostavljaj hrvatsku administrativnu podjelu u shemi.** Stupci tipa
  `SettlementId` / `OpcinaId` su konkretni; ako dodaješ novu razinu, razmisli je
  li generička tablica razina bolja od još jednog FK stupca.
- **Seed podaci su hrvatski primjer, ne pravilo.** Kad seedaš razine, kategorije
  ili napomene, napiši u komentaru da je riječ o početnim vrijednostima za
  Zagreb koje drugi grad smije zamijeniti.
- **Bez zakucanih imena gradova u `WHERE`.** Filtar po `'Zagreb'` u migraciji
  postaje tiha greška čim se pojavi drugi grad.
