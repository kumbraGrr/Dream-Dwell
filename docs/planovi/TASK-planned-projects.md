# ZADAĆA — Planirani gradski projekti, faza A + B

Predaja drugim agentima. Sve odluke su donesene; ovo je specifikacija, ne rasprava.

**Prije početka pročitaj:** `AI_CONTEXT.md` (cijeli), pa skillove
`config-over-code`, `sql-migration`, `backend`, `frontend` u `agent-skills/`.
Kontekst i izvidnica izvora su u `PLAN-planned-projects.md` §6a.

---

## 0. Opseg — što JEST i što NIJE u ovoj zadaći

**JEST:**

1. Dvije nove tablice: izvori za scraper + kandidati (predloženi projekti).
2. Backend: uvoz s izvora, CRUD, pokretanje uvoza.
3. Dva Manager taba: „Izvori projekata" i „Predloženi projekti".

**NIJE — ne raditi u ovoj fazi:**

- ❌ Nikakav utjecaj na **ocjenu lokacije**. Ništa se ne dodaje u scoring.
- ❌ Nikakav prikaz u **izvještaju** (DOCX / PDF / web). Ni jedan redak.
- ❌ Nikakav novi zapis u `Categories` / `Configuration`.
- ❌ Nikakav LLM, nikakva ekstrakcija iz proze, nikakvo geokodiranje.
- ❌ `PlannedProjectLevels` iz plana — dolazi tek s fazom E.

Razlog za ovu granicu: dijeljeni izvještaji su zamrznuti snapshoti. Sve što
jednom uđe u ocjenu ostaje u već izdanim dokumentima. Prvo želimo vidjeti kakvi
podaci stvarno stižu.

---

## 1. Tablica 1 — `PlannedProjectSources` (konfiguracija scrapera)

Gdje tražimo, kako mapiramo i kad smo zadnji put išli.

```sql
CREATE TABLE IF NOT EXISTS public."PlannedProjectSources" (
    "Id"              bigserial PRIMARY KEY,
    "Name"            text        NOT NULL,
    "SourceType"      text        NOT NULL DEFAULT 'arcgis',   -- arcgis | html | manual
    "Url"             text        NOT NULL,
    "QueryParams"     jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "FieldMapping"    jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "CategoryMapping" jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "StatusMapping"   jsonb       NOT NULL DEFAULT '{}'::jsonb,
    "DefaultConfidence" text      NOT NULL DEFAULT 'medium',
    "IsEnabled"       boolean     NOT NULL DEFAULT true,
    "Notes"           text,
    -- rezultat zadnjeg pokretanja
    "LastRunAt"       timestamp,
    "LastRunStatus"   text,        -- ok | error | partial
    "LastRunMessage"  text,
    "LastRunFound"    integer,     -- koliko zapisa vratio izvor
    "LastRunNew"      integer,     -- koliko novih kandidata
    "LastRunChanged"  integer,     -- koliko postojećih se promijenilo
    "CreatedAt"       timestamp   NOT NULL DEFAULT now(),
    "UpdatedAt"       timestamp   NOT NULL DEFAULT now()
);
```

### Zašto mapiranje ide u `jsonb`, a ne u kod

Ovo je srž prenosivosti (vidi skill `config-over-code`). Drugi grad ima druga
imena polja i druge nazive kategorija. Ako mapiranje živi u tablici, novi izvor
je **redak**, ne deploy.

`FieldMapping` — naše ime ← ime u izvoru:

```json
{
  "ExternalId":        "OBJECTID",
  "Title":             "naziv",
  "LocationText":      "Adresa",
  "Description":       "Opis_radova",
  "RawCategory":       "Vrsta_objekta",
  "EstimatedValueEur": "plan24"
}
```

`CategoryMapping` — vrijednost iz izvora → naš `CategoryKey`:

```json
{
  "PREDŠKOLSKE USTANOVE":  "planned-education",
  "ŠKOLSKI OBJEKTI":       "planned-education",
  "ZDRAVSTVENI OBJEKTI":   "planned-health",
  "SPORTSKI OBJEKTI":      "planned-sport",
  "USTANOVE KULTURE":      "planned-culture",
  "OBJEKTI SOCIJALNE SKRBI":"planned-social",
  "*":                     "planned-other"
}
```

`"*"` je fallback. Vrijednost koja nije u mapi **ne smije pasti u kod** — ide u
`planned-other` i vidi se u Manageru kao nemapirana.

`StatusMapping` — isto, iz izvornog teksta u naš status.

---

## 2. Tablica 2 — `PlannedProjectCandidates` (predloženi projekti)

```sql
CREATE TABLE IF NOT EXISTS public."PlannedProjectCandidates" (
    "Id"               bigserial PRIMARY KEY,
    "SourceId"         bigint      NOT NULL REFERENCES public."PlannedProjectSources"("Id"),
    "ExternalId"       text        NOT NULL,   -- stabilan id iz izvora
    "ContentHash"      text        NOT NULL,   -- hash mapiranog sadržaja

    "Title"            text        NOT NULL,
    "Description"      text,
    "CategoryKey"      text        NOT NULL DEFAULT 'planned-other',
    "RawCategory"      text,
    "Status"           text        NOT NULL DEFAULT 'unknown',
    "RawStatus"        text,

    "LocationText"     text,
    "Lat"              double precision,
    "Lon"              double precision,
    "geom_4326"        geometry(Geometry, 4326),
    "LocationPrecision" text       NOT NULL DEFAULT 'unknown',
    "SettlementId"     bigint,
    "OpcinaId"         bigint,

    "PlannedYear"      integer,
    "EstimatedValueEur" numeric,

    "SourceUrl"        text,
    "SourceDate"       date,
    "RawJson"          jsonb       NOT NULL,   -- izvorni zapis, za reviziju

    -- pregled
    "ReviewStatus"     text        NOT NULL DEFAULT 'novo',
    "ReviewedBy"       text,
    "ReviewedAt"       timestamp,
    "ReviewNote"       text,
    "IsNegativeOverride" boolean,              -- NULL = koristi default kategorije

    "FirstSeenAt"      timestamp   NOT NULL DEFAULT now(),
    "LastSeenAt"       timestamp   NOT NULL DEFAULT now(),

    CONSTRAINT uq_candidate_source_external UNIQUE ("SourceId", "ExternalId")
);
```

### `ReviewStatus` — ovo rješava „da ne pišemo isto pri svakom runu"

| Vrijednost | Značenje | Sljedeći run |
|---|---|---|
| `novo` | tek pronađeno, čeka pregled | ažurira se ako se izvor promijenio |
| `prihvaceno` | operater potvrdio | **preskače se** |
| `odbijeno` | nije projekt / greška u podatku | **preskače se** |
| `ignorirano` | ne zanima nas (npr. sitni popravak) | **preskače se** |
| `promijenjeno` | već pregledano, ali se izvor u međuvremenu promijenio | traži ponovni pregled |

**Ključno pravilo uvoza:**

```
UNIQUE (SourceId, ExternalId)  →  isti zapis se nikad ne duplicira.

Ako redak postoji:
    ažuriraj LastSeenAt uvijek
    ako je ContentHash isti           → ne diraj ništa drugo
    ako se ContentHash promijenio:
        osvježi polja uvijek
        ako je ReviewStatus = 'novo'      → ostaje 'novo'
        inače ako je promjena SADRŽAJNA   → 'promijenjeno'
        inače (dotjeran naziv/opis)       → zadrži postojeću odluku
```

„Sadržajna" je promjena lokacije, kategorije, statusa, godine ili iznosa — dakle
onoga na temelju čega je operater odlučio. Prepravljena interpunkcija u nazivu
nije. Bez te razlike operater se nauči ignorirati `promijenjeno` i mehanizam
gubi smisao. Vidi `IsMaterialChange` u servisu uvoza.

Time operater nikad ne vidi isto dvaput, ali **vidi kad se nešto promijenilo** —
a to je bitno, jer izvor može promijeniti iznos, status ili lokaciju nakon što
je stavka već potvrđena. Tiho zadržati staru odluku bilo bi pogrešno.

### Preciznost lokacije — obavezno

`LocationPrecision` ∈ `exact · street · area · district · unknown`,
`NOT NULL DEFAULT 'unknown'`.

Za ArcGIS izvore geometrija dolazi gotova → `exact`.
**Nikad ne postavljaj koordinatu na centar grada ni centar četvrti kad
geometrije nema.** Bolje `NULL` i `unknown`. Vidi skill `market-price` — taj
fallback je jednom dao 59,6 % oglasa krivu gradsku četvrt.

### Geometrija, indeksi, FK

Isti obrazac kao `MarketPrices` (vidi `add-marketprice-spatial-and-provenance.sql`):

- `geom_4326` popunjava trigger iz `Lat`/`Lon`, ili se preuzima izravno kad
  izvor daje geometriju.
- **Izvor vraća SRID 3765** — transformiraj u 4326 pri uvozu, ili spremi oboje.
  Ne pretpostavljaj da je već 4326.
- GiST indeks na `geom_4326`.
- `SettlementId` / `OpcinaId` popunjava trigger — **ne** živi point-in-polygon
  pri čitanju.
- Indeksi i na `("SourceId","ReviewStatus")` te `("ReviewStatus")` — Manager
  filtrira po tome.

---

## 3. Seed — tri izvora provjerena 9. 8. 2026.

Svi vraćaju podatke; upiti su testirani. Geometrija je u **SRID 3765**.
Odgovor nosi `exceededTransferLimit: true` → **obavezna paginacija** preko
`resultOffset` / `resultRecordCount`.

| Name | Url | Napomena |
|---|---|---|
| Kapitalna ulaganja 2024. | `https://services8.arcgis.com/Usi0jGQwMmBUpFjr/arcgis/rest/services/KapitalnaUlaganja2024_novo/FeatureServer/0/query` | 161 zapis. Polja: `Vrsta_objekta`, `naziv`, `Adresa`, `Opis_radova`, `plan24` |
| Kapitalna ulaganja 2023. | `.../KapitalnaUlaganja2023/FeatureServer/0/query` | ista struktura, polje iznosa se zove drukčije — zato `FieldMapping` po izvoru |
| Javni natječaji | `.../javni_natjecaj/FeatureServer/0/query` | 2003–2025. `STATUS_` = NEIZGRAĐENO / IZGRAĐENO, `NAMJENA_OB`, `IME_GC`, `PUNI_NAZIV` |

`QueryParams` za sve tri:

```json
{"where":"1=1","outFields":"*","returnGeometry":true,"f":"json","outSR":4326}
```

> `outSR=4326` traži od servisa da sam transformira — jeftinije i pouzdanije
> nego transformirati kod nas. **Provjeri da stvarno vraća 4326** prije nego se
> osloniš na to.

Za „Javni natječaji" preporučeni `where` je uži, jer nas zanima ono što nije
izgrađeno:

```
STATUS_ = 'NEIZGRAĐENO' AND CAST(GODINA_ AS INTEGER) >= 2015
```

Seed **mora biti u komentaru označen kao početne vrijednosti za Zagreb** koje
drugi grad smije zamijeniti (vidi skill `sql-migration`).

---

## 4. Backend

### 4.1 Servis uvoza

`Business/Services/PlannedProjects/PlannedProjectImportService.cs`

- Čita `PlannedProjectSources` gdje je `IsEnabled = true` (ili jedan po `Id`).
- Za `SourceType = 'arcgis'`: HTTP GET s paginacijom dok `exceededTransferLimit`.
- Mapira polja preko `FieldMapping` / `CategoryMapping` / `StatusMapping`.
- Računa `ContentHash` nad **mapiranim** poljima (ne nad sirovim JSON-om — inače
  svaka promjena reda polja izgleda kao promjena sadržaja).
- Upsert po `(SourceId, ExternalId)` prema pravilu iz §2.
- Zapisuje `LastRun*` na izvor.
- Serilog, ne `Console.WriteLine`. Nikad ne gutati `catch`.

**Zašto C#, a ne Python:** ArcGIS je običan HTTP + JSON, nema parsiranja HTML-a
ni PDF-a. Radeći u backendu izbjegavamo pokretanje procesa iz web zahtjeva,
dijelimo konfiguraciju baze i dobivamo Serilog besplatno. Postojeći
`price_scraper.py` ostaje netaknut.

### 4.2 Endpointi

`Controllers/PlannedProjectController.cs` — **bez `[AllowAnonymous]`**.
`FallbackPolicy` ih zatvara automatski; ne otvarati (skill `backend`).

| Metoda | Ruta | Što |
|---|---|---|
| GET | `/api/PlannedProject/sources` | popis izvora sa statusom zadnjeg runa |
| POST | `/api/PlannedProject/sources` | novi izvor |
| PUT | `/api/PlannedProject/sources/{id}` | izmjena, uključujući mapiranja |
| DELETE | `/api/PlannedProject/sources/{id}` | brisanje (samo ako nema kandidata) |
| POST | `/api/PlannedProject/sources/{id}/run` | pokreni uvoz za jedan izvor |
| POST | `/api/PlannedProject/run-all` | pokreni sve uključene |
| GET | `/api/PlannedProject/candidates` | filtri: `reviewStatus`, `sourceId`, `categoryKey`, `q`, paginacija |
| GET | `/api/PlannedProject/candidates/{id}` | detalj + `RawJson` |
| PUT | `/api/PlannedProject/candidates/{id}` | uređivanje (naziv, kategorija, lokacija, predznak) |
| POST | `/api/PlannedProject/candidates/{id}/review` | `{ reviewStatus, note }` |
| POST | `/api/PlannedProject/candidates/bulk-review` | `{ ids[], reviewStatus, note }` |
| GET | `/api/PlannedProject/summary` | brojevi po `ReviewStatus` i po izvoru |

**Tipovi u DTO-ima:** `timestamp` → `DateTime?`, nikad `DateOnly?`
(skill `backend`).

Uvoz može trajati; vrati rezultat sinkrono ako je ispod nekoliko sekundi, inače
vrati odmah i ažuriraj `LastRun*`. Ne uvoditi novi job sustav zbog ovoga.

---

## 5. Manager — dva taba

Dodaju se u `Fronted/dream-dwell/src/components/Manager.js`, u postojeći popis
`tabs` (skill `frontend`).

### 5.1 Tab „Izvori projekata" (`id: 'project-sources'`)

Tablica izvora:

| Naziv | Tip | Uključen | Zadnji run | Nađeno | Novo | Promijenjeno | Status |

- Prekidač `IsEnabled` inline.
- **„Pokreni"** po retku i **„Pokreni sve"** iznad tablice. Za vrijeme
  izvođenja gumb je onemogućen i vidi se spinner.
- Nakon runa prikaži rezultat: nađeno / novo / promijenjeno / preskočeno, i
  poruku greške ako je bilo.
- Uređivanje izvora: `Name`, `Url`, `QueryParams`, `FieldMapping`,
  `CategoryMapping`, `StatusMapping`, `Notes`. JSON polja u `textarea` s
  **validacijom prije spremanja** — neispravan JSON se ne smije spremiti.
- Prikaži upozorenje kad izvor ima kandidate s `RawCategory` koji **nije** u
  `CategoryMapping` — to je znak da mapiranje treba dopuniti. Ovo je najkorisniji
  detalj cijelog taba; bez njega nemapirane kategorije tiho padaju u
  `planned-other`.

### 5.2 Tab „Predloženi projekti" (`id: 'project-candidates'`)

Red za pregled.

- Filtri: `ReviewStatus` (zadano `novo` + `promijenjeno`), izvor, kategorija,
  tekstualna pretraga.
- Brojači po statusu na vrhu.
- Tablica: naziv, kategorija, status, lokacija (tekst), godina, iznos, izvor,
  `LocationPrecision`, kad je prvi put viđeno.
- **Karta** s kandidatima trenutnog filtra. Klik na redak centrira; klik na
  kartu odabire redak. Kandidat bez geometrije prikazuje se u popisu s jasnom
  oznakom „bez lokacije" — **ne** stavljati ga na kartu na nasumično mjesto.
- Detalj: sva polja + `RawJson` u sklopivom bloku + `SourceUrl` kao poveznica.
  Operater mora moći vidjeti izvornu tvrdnju pored naše interpretacije.
- Akcije: **Prihvati · Odbij · Ignoriraj**, pojedinačno i skupno, uz opcionalnu
  bilješku.
- Uređivanje prije prihvaćanja: naziv, kategorija, status, predznak
  (`IsNegativeOverride`: zadano po kategoriji / plus / minus).

Sav tekst koji korisnik vidi ide kroz `t(key, fallback)` s hrvatskim fallbackom
(skill `frontend`).

---

## 6. Pravila koja se ne smiju prekršiti

1. **Ništa ne ulazi u ocjenu ni u izvještaj.** Ako se pojavi potreba da se dira
   `buildShareReportSnapshot.js` ili bilo koji generator — stani, to je izvan
   opsega.
2. **Bez fallbacka na centar grada.** Nema geometrije → `NULL` + `unknown`.
3. **Bez zakucanih imena polja i kategorija u kodu.** Sve kroz `jsonb` mapiranja.
   Ako se nađeš u situaciji da pišeš `if (vrsta === 'ŠKOLSKI OBJEKTI')` — to ide
   u `CategoryMapping`.
4. **Bez `[AllowAnonymous]`.**
5. **Migracija po pravilima iz skilla `sql-migration`:** `SET LOCAL search_path
   TO public`, sve `public.`-kvalificirano, idempotentno, i samoprovjera koja
   **puca** (`RAISE EXCEPTION`), a ne `RAISE NOTICE`.
6. **Napiši i `check-plannedprojects-migrations.sql`** po uzoru na
   `check-marketprice-migrations.sql` — očekivano pokraj stvarnog.
7. **Preduvjet:** trigger joina na `Settlements.geom_4326` i
   `Admin_opcine.geom_4326`, koje dodaje
   `add-marketprice-spatial-and-provenance.sql`. Migracija to provjerava i puca
   s jasnom porukom ako nisu prisutni — inače bi pukla tek pri prvom uvozu,
   daleko od uzroka.

---

## 7. Kriteriji prihvaćanja

- [ ] Migracija prolazi dvaput zaredom bez greške (idempotentna).
- [ ] `check-plannedprojects-migrations.sql` javlja sve OK.
- [ ] Seed ubacuje tri izvora; sva tri su `IsEnabled = true`.
- [ ] „Pokreni sve" u Manageru dovuče kandidate iz sva tri izvora.
- [ ] **Drugi run ne stvara nijedan duplikat** i ne mijenja `ReviewStatus`
      retcima koji su `prihvaceno` / `odbijeno` / `ignorirano`.
- [ ] Ručna izmjena `ContentHash` u bazi na jednom prihvaćenom retku → sljedeći
      run ga prebaci u `promijenjeno`. (Ovo je najvažniji test cijele zadaće.)
- [ ] Kandidat bez geometrije ima `LocationPrecision = 'unknown'` i **ne**
      pojavljuje se na karti.
- [ ] Kategorija koja nije u `CategoryMapping` završi u `planned-other` i
      Manager to prijavi kao upozorenje.
- [ ] `dotnet build` i `dotnet test` prolaze.
- [ ] Nijedan izvještaj ni ocjena se nisu promijenili — provjeri
      `npx jest src/utils/reportSync.test.js`.

---

## 8. Kad završiš

1. Ažuriraj `AI_CONTEXT.md`: nove tablice u §3 (code map), pravilo o
   `ReviewStatus` ako smatraš da spada u §2, i datum na vrhu.
2. Ažuriraj `PLAN-planned-projects.md` — označi faze A, B, C kao izvršene i
   zapiši što se pokazalo drukčijim od očekivanog.
3. Dodaj u `agent-skills/` kratak skill `planned-projects` ako se pokaže da
   postoje zamke vrijedne zapisivanja.
4. **Ne commitaj automatski.**

---

## 9. Otvoreno pitanje koje NE rješavaš sam

Predznak (plus/minus) po kategoriji naspram po projektu je odlučeno ovako:
**zadano po kategoriji, uz `IsNegativeOverride` po projektu.** Kategorije se
još ne stvaraju u `Categories` — u ovoj fazi `CategoryKey` je samo tekst.
Povezivanje sa `Categories` i `SemanticTags` dolazi s fazom D/E.
