# Zadaća: kupčeva stranica (`/analiza`)

Prati **`PLAN-customer-portal.md`** — pročitaj ga prije nego napišeš ijedan
redak. Ovdje je razrada po fazama, sa SQL-om, kriterijima prihvaćanja i
zamkama koje su već jednom nekoga koštale.

Obavezno pročitaj i `AGENTS.md` i `AI_CONTEXT.md`. Ako se sudare, AGENTS.md
je jači.

---

## Faza A — tablice i tokeni

### A1. Migracija

Datoteka: `backend/Commands/add-customer-access-tokens.sql`.
Idempotentna. **Korisnik je pokreće ručno** (pgAdmin/psql) — ispiši mu cijeli
SQL u chatu, nikad ne pretpostavljaj da je izvršena.

```sql
-- Kupčevi pristupni tokeni za /analiza.
-- Idempotentno: sigurno je pokrenuti više puta.

CREATE TABLE IF NOT EXISTS "CustomerAccessTokens" (
    "Id"              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- SHA-256 sažetak, NIKAD plaintext. Dump baze ne smije dati upotrebljiv link.
    "TokenHash"       text        NOT NULL,
    "Label"           text        NOT NULL DEFAULT '',
    "CreatedAt"       timestamptz NOT NULL DEFAULT now(),
    "ExpiresAt"       timestamptz NULL,
    "MaxAnalyses"     integer     NULL,
    "UsedAnalyses"    integer     NOT NULL DEFAULT 0,
    "IsRevoked"       boolean     NOT NULL DEFAULT false,
    -- Smije samo SUZITI globalnu konfiguraciju, nikad proširiti. Presjek, ne unija.
    "SectionOverride" jsonb       NULL,
    -- Pravo po kupcu. Ispis mora proći kroz istu bravu kao ekran, inače je to
    -- rupa kroz koju izlazi sve što je sakriveno.
    "AllowPdfExport"  boolean     NOT NULL DEFAULT false,
    "LastUsedAt"      timestamptz NULL,
    "Notes"           text        NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_CustomerAccessTokens_TokenHash"
    ON "CustomerAccessTokens" ("TokenHash");

-- Evidencija: bez nje se zloupotreba ne može ni primijetiti ni dokazati.
CREATE TABLE IF NOT EXISTS "CustomerAnalysisLog" (
    "Id"           bigserial PRIMARY KEY,
    "TokenId"      uuid        NOT NULL REFERENCES "CustomerAccessTokens"("Id") ON DELETE CASCADE,
    "AnalysisId"   uuid        NOT NULL,
    "Address"      text        NULL,
    "Latitude"     double precision NULL,
    "Longitude"    double precision NULL,
    "RequestedAt"  timestamptz NOT NULL DEFAULT now(),
    "ClientIp"     text        NULL
);

CREATE INDEX IF NOT EXISTS "IX_CustomerAnalysisLog_TokenId_RequestedAt"
    ON "CustomerAnalysisLog" ("TokenId", "RequestedAt" DESC);

CREATE INDEX IF NOT EXISTS "IX_CustomerAnalysisLog_AnalysisId"
    ON "CustomerAnalysisLog" ("AnalysisId");
```

Prije `gen_random_uuid()` provjeri da `pgcrypto` postoji; na PG13+ je ugrađen.
Ako nije: `CREATE EXTENSION IF NOT EXISTS pgcrypto;`

### A2. EF model i kontekst

`Core/Infrastructure/Data/Models/CustomerAccessToken.cs`,
`CustomerAnalysisLogEntry.cs`, registracija u `DreamDwellContext.cs`.

**Zamka:** `SectionOverride` je `jsonb` → `Dictionary<string,bool>`. Npgsql 8 je
maknuo refleksijski JSON; bez `dataSourceBuilder.EnableDynamicJson()` u
`Program.cs` puca s `UnsupportedTypeInfoResolver`. To je već riješeno za
`PlannedProjects` — provjeri da je poziv i dalje ondje prije nego dodaš tip.

### A3. Izdavanje tokena

Zadana kvota dolazi iz konfiguracije, ne iz koda:
`Customer:DefaultMaxAnalyses` u `appsettings` (prijedlog 25). Manager to nudi
kao predloženu vrijednost, a operater je po tokenu mijenja.

Novi tab u Manageru („Kupci" ili „Pristupni linkovi"):
popis, izdavanje, povlačenje, iskorištenost.

- Plaintext token vidljiv **jednom, odmah nakon izdavanja**. Poslije se ne može
  pokazati jer ga ni mi nemamo.
- Gumb kopira gotov link: `https<origin>/analiza#t=<token>`.
- Endpointi `CustomerTokensController`, `[Authorize]` (interni JWT), nikad
  dostupni kupčevoj shemi.

**Kriterij prihvaćanja A:** migracija prolazi dvaput bez greške; token izdan u
Manageru vidi se u bazi samo kao sažetak; ponovno otvaranje tab-a ne prikazuje
plaintext.

---

## Faza B — shema i brava

### B1. Autentikacijska shema `Customer`

`WebApplication1/Auth/CustomerTokenAuthentication.cs`.

**Ne u `Infrastructure/`.** To je zaseban projekt koji `DreamDwell.csproj`
isključuje; datoteka ondje ne vidi `DreamDwell.Services` ni Web SDK implicitne
usinge. Prvi pokušaj je bio ondje i nije se preveo.

- Čita `X-Customer-Token`.
- SHA-256 → traži po `TokenHash`.
- Odbija: nepostojeći, `IsRevoked`, `ExpiresAt < now()`.
- Uspjeh → `ClaimsPrincipal` s `customer_token_id` i `customer_label`.
- Ažurira `LastUsedAt` (throttlano, ne na svaki poziv — dovoljno jednom u minuti
  po tokenu, inače je to pisanje u bazu na svaki dohvat pločice podataka).

Registracija u `Program.cs` uz postojeći JWT. **Ne diraj `FallbackPolicy`** —
ostaje `RequireAuthenticatedUser()`.

**Zamka:** ne rješavaj ovo s `[AllowAnonymous]` + ručnom provjerom u tijelu
metode. Na sljedećem endpointu se to zaboravi i nastane rupa. Shema je jedini
oblik koji se ne zaboravlja.

### B2. `ICustomerSectionGate`

```csharp
bool IsEnabled(string sectionKey, Guid? customerTokenId);
```

- `customerTokenId == null` (interni JWT) → **uvijek true**.
- Inače: globalna `ReportSectionSettings` **∩** `SectionOverride` tokena.
  Presjek. Token nikad ne smije dobiti više od globalne konfiguracije.
- Keš ~60 s (`IMemoryCache`). Promjena u Manageru se vidi bez restarta, a baza
  se ne udara na svaki poziv.
- Ključ koji nije u tablici = **uključen** (isto pravilo kao generatori).

### B3. Atribut `RequiresSection`

```csharp
[RequiresSection("market_prices")]
```

`IAsyncActionFilter`. Kad je zatvoreno za tog kupca → `403` s tijelom:

```json
{ "error": "section_disabled", "sectionKey": "market_prices" }
```

### B4. Mapa ključ → endpoint

Postavi atribute na endpointe. Početni prijedlog (provjeri svaki, ne prepisuj
naslijepo):

| sectionKey | kontroler / akcija |
|---|---|
| `market_prices` | `MarketPriceController` — sve `stats-*` i `levels` |
| `noise` | `WmsZagrebController.SkbFeatureInfo` |
| `iso_maps` | `ContoursController` |
| `commute_jobs` | `OpenTripPlannerController`, `RoutingController` |
| `public_transport` | `OpenTripPlannerController` |
| `planned_projects` | `PlannedProjectController` (javni dio) |
| `ai_insight` | `AiInsightController` |
| `center_distance` | `CenterProximityConfigController` |
| `map_3d` | `Buildings/*` (tlocrti za 3D scenu) |

**Kategorije POI-ja su iznimka.** Jedan endpoint vraća više kategorija, pa se ne
gasi endpoint nego se **filtriraju retci** po semantičkim oznakama
(`education` → `education`/`walkability-edu`, `parks_greenery` → `green`/
`walkability-parks`). Vidi `getSemanticTagsForCategoryId` u frontendu za popis
oznaka koje već postoje — nemoj izmišljati nove.

### B5. REDOSLIJED KOJI SE NE SMIJE PREOKRENUTI

`[RequiresSection]` na kontroleru **ne otvara** endpoint kupcu. Endpointi i
dalje primaju samo `Bearer` shemu, pa kupčev token do njih uopće ne dolazi.

Da bi kupac prošao, treba dodati:

```csharp
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
```

**To se NE smije napraviti prije faze C.** Bez provjere `X-Analysis-Id` token
bi mogao vući podatke za proizvoljne koordinate, bez trošenja kvote i bez
zapisa u evidenciji — dakle neograničeno i nevidljivo. Shema se otvara tek
zajedno s filterom koji veže poziv na plaćenu analizu.

Stanje nakon faze B bilo je namjerno „brava postavljena, vrata još zaključana".

**Vrata su otvorena u fazi C**, i to na svih osam kontrolera zajedno s
`[RequiresAnalysis]`. Provjera koja to čuva: nijedan kontroler ne smije imati
`CustomerAuth.Scheme` bez `[RequiresAnalysis]` — jedine iznimke su
`CustomerSessionController` (vraća samo stanje tokena) i
`CustomerAnalysisController` (on propusnicu izdaje).

**Kriterij prihvaćanja B:** s tokenom kojem je `market_prices` ugašen,
`GET /api/MarketPrice/stats-by-settlement` vraća 403; isti poziv s internim JWT
vraća 200. Manager i dalje radi u cijelosti. Do faze C kupčev token na tim
endpointima dobiva 401, ne 403 — to je očekivano.

---

## Faza C — analiza i kvota

**STANJE: napravljeno.** Ovaj odjeljak opisuje što je izvedeno; ostavljen je kao
zapis odluka, ne kao popis zadataka.

Datoteke:
`Controllers/CustomerAnalysisController.cs`, `Auth/RequiresAnalysisAttribute.cs`,
`Services/Customer/CustomerAnalysisGuard.cs`, `CustomerAnalysisOptions.cs`,
`CustomerRateLimit.cs`. Granice su u `appsettings` pod `Customer`.

Tri odluke koje nisu očite iz koda:

1. **Kvota se troši TEK nakon uspješnog geokodiranja.** Naplatiti pa ne naći
   adresu znači da kupac plaća našu grešku.
2. **Zahtjev bez koordinata prolazi propusnicu.** To nije rupa: takvi endpointi
   (konfiguracija, razine cijena, katalozi) ne vraćaju ništa vezano uz jednu
   lokaciju, pa se njima grad ne može „pomesti", a odbijanje bi srušilo pola
   izvještaja.
3. **Istekla propusnica ima svoju poruku** (`analysis_expired`), odvojenu od
   `analysis_invalid`. Prva nije prijevara nego kupac koji je predugo gledao —
   frontend na nju pokreće novu analizu; na drugu prikazuje „link nije važeći".


### C1. `POST /api/customer/analysis`

Ulaz: `{ address }` ili `{ lat, lon }`.
Shema: `Customer` (i `Bearer`, da se može testirati iznutra).

Redoslijed:

1. Provjeri istek i `IsRevoked` (shema je već napravila, ali provjeri i kvotu).
2. `MaxAnalyses != null && UsedAnalyses >= MaxAnalyses` → `402` ili `403` s
   `{ "error": "quota_exhausted" }`.
3. Geokodiraj (`GeocodingController` interno).
4. `UsedAnalyses++`, upiši `CustomerAnalysisLog`.
5. Vrati `{ analysisId, lat, lon, resolvedAddress, enabledSections: [...] }`.

`enabledSections` frontend koristi da ni ne pokušava dohvat onoga što ne smije —
to štedi krug 403-ica. **Ali brava na endpointima ostaje** — popis je udobnost,
ne obrana.

### C2. `X-Analysis-Id`

Podatkovni endpointi u kupčevoj shemi traže i `X-Analysis-Id`:

- mora postojati u `CustomerAnalysisLog`,
- mora pripadati istom tokenu,
- ne stariji od 15 min,
- koordinate zahtjeva moraju biti unutar ~2 km od zabilježenih.

Zadnja stavka je bitna: bez nje jedan plaćeni `analysisId` postaje ključ za
neograničeno vučenje podataka po cijelom gradu.

### C3. Rate limiting

Nova politika u `Program.cs`, po uzoru na postojeću `AiInsight` (20/h):

- particija = `customer_token_id` (fallback IP),
- prijedlog 30 analiza/h,
- poruka na hrvatskom, kao i postojeća.

**Kriterij prihvaćanja C:** token s `MaxAnalyses = 1` uspije jednom pa dobije
`quota_exhausted`; podatkovni poziv s tuđim `analysisId` dobije 403; poziv s
koordinatama 10 km od analize dobije 403.

---

## Faza D — frontend

### D0. STANJE: vratar, tražilica i ekran s rezultatima su napravljeni

Radi cijeli lanac: link → provjera → pretraga adrese → analiza (troši kvotu) →
zaseban ekran s rezultatom. Datoteke: `components/CustomerAnalysis.js`,
`CustomerResultScreen.js`, `utils/customerSession.js`.

**ŠTO U REZULTATU JOŠ NEDOSTAJE — i zašto**

Ocjene po kategorijama, sadržaji u okolici, promet i cijene **nisu** na ekranu
jer `ScoreController` i `ConfigController` kupčevoj shemi nisu otvoreni. To
nije previd nego posao koji je namjerno ostavljen za kraj: ta dva endpointa
vraćaju SVE kategorije u jednom odgovoru, pa se ne mogu gasiti cijeli —
`education`, `parks_greenery` i `objects_in_reach` traže **filtriranje redaka**
po semantičkim oznakama. Dok se to ne napravi, otvaranje sheme na njima
poslalo bi kupcu i ono što nije platio.

Ekran to kaže naglas („uključuje se u sljedećem koraku") umjesto da ostavi
prazninu koja izgleda kao kvar.

**Gate na `map_3d` je prikazni, ne stvarni.** Tlocrti za 3D scenu dolaze iz
javnog Overpassa u pregledniku, ne s našeg endpointa, pa gašenje te sekcije
sakriva prikaz, ali ne i podatak. Isto vrijedi za SWOT i profile — vidi popis u
PLAN §1. Ako `map_3d` ikad postane naplatna stavka koju treba stvarno zaštititi,
scena mora ići preko `BuildingsController` (koji već ima bravu).

### D-staro. Vratar (prvi korak)

`/analiza` postoji i radi kao vratar (`components/CustomerAnalysis.js`):
čita token iz fragmenta, zove `GET /api/customer/session` i prikazuje jedno od
stanja — provjera, nevažeći link, mreža/poslužitelj nedostupan, ili aktivan link
s preostalom kvotom i pravima.

Napravljeno izvan reda jer je Manager već izdavao linkove prema ruti koje nema,
pa je kupac dobivao „no routes match location".

`GET /api/customer/session` je **jedini** endpoint otvoren kupčevoj shemi prije
faze C. Sigurno je jer vraća isključivo stanje samog tokena — naziv, kvotu,
pravo na PDF, dopuštene sekcije. Nijedan podatak o lokaciji ne prolazi ovuda, pa
nema što vezati uz `X-Analysis-Id`.

Ostaje: tražilica, karta i ekran s rezultatima — sve to čeka fazu C.

### D1. Ruta

`/analiza` u `App.js`, **bez `ProtectedRoute`**.

Token iz `window.location.hash` (`#t=...`), ne iz query stringa — fragment ne
ide u access logove ni u `Referer`.

**Hash se NE briše.** Prva verzija plana je tražila čišćenje preko
`history.replaceState`. To je pogrešno: osvježavanje stranice tada gubi pristup
i kupac nakon običnog F5 vidi „link nije važeći" — kvar koji izgleda kao
prijevara. Link je ionako njegov i stigao mu je e-poštom; skrivanje iz adresne
trake ne dodaje sigurnost, samo lomi osvježavanje.

Bez tokena / nevažeći / istekao / povučen → **isti** miran ekran s kontaktom.
Nikad ne otkrivaj koji je od ta četiri razloga.

### D2. Ekran

- Karta preko prikaza, tražilica adrese kao jedina kontrola.
- Nakon analize: rezultati na **zasebnom ekranu** preko karte (mobitel: cijeli
  zaslon; desktop: desna ploča ili modal).
- **Nijedne kontrole koje mijenjaju podatke.** Nema Manager linkova, postavki,
  A/B/C dodavanja, izvoza konfiguracije, uređivanja napomena.
- Dopušteno jer je prikaz, ne uređivanje: skrolanje, otvaranje sekcija, ispis,
  3D karta i klizači vremena.

Provjeri se grepom prije predaje — u `SharedReportView` je isto pravilo i drži
se.

### D3. Ponašanje na 403

`{ "error": "section_disabled" }` → sekcija se **tiho izostavi**. Bez poruke
„nemate pristup": ona kupcu kaže što postoji a on nema.

Svaki drugi 403/401 → ekran „link nije važeći".

### D4. PDF za kupca

Gumb za ispis se prikazuje samo kad `POST /api/customer/analysis` vrati
`allowPdfExport: true`. **Ali to je samo udobnost** — sam izvoz mora proći kroz
istu bravu: PDF se generira iz istog modela koji je već filtriran time što
podaci isključenih sekcija nisu ni stigli. Nikad ne graditi PDF iz zasebnog,
nefiltriranog dohvata.

**Kriterij prihvaćanja D:** s tokenom kojem je `market_prices` ugašen, sekcija
cijena ne postoji na stranici I ne postoji u mrežnom prometu. U DOM-u nema
nijednog gumba koji šalje PUT/POST osim same analize.

---

## Faza E — zajedničke prikazne komponente

Izvuci iz `SharedReportView` ono što `/analiza` treba, u
`components/report/` — **čisto prikazne, bez ijednog dohvata podatka**.

Kandidati: `SubSection`, tablica ocjena, walkability tablica, SWOT, profili,
mjesečni stupci osunčanosti, `Report3DMap`.

`/report/:id` i `/analiza` tada dijele prikaz, a razlikuju se samo u dohvatu.

**Zamka:** čim jedna od tih komponenti sama nešto dohvati, dvije stranice
prestaju biti usporedive i brava se može zaobići iz komponente. Dohvat ostaje u
stranici.

**Kriterij prihvaćanja E:** `grep -rn "fetch\|API_BASE_URL" src/components/report/`
ne vraća ništa.

---

## Što NE dirati

- `/report/:id` — javan, zamrznut, **ne** poštuje konfiguraciju sekcija. To je
  namjerno: nema tokena, a snimku je svjesno podijelio interni korisnik.
- `/map`, `/manager` — iza Keycloaka, vide sve.
- Model izvještaja u JS-u — ostaje jedini. Ako se uhvatiš da portaš
  `reportConclusion.js` u C#, stani i pitaj.

---

## Prije predaje

1. Migracija pokrenuta ručno i pokrenuta **dvaput** (idempotentnost).
2. `npm run build` u `Fronted/dream-dwell` prolazi.
3. Testovi: brava (uključeno/isključeno/interni bypass), presjek
   `SectionOverride`, kvota, `analysisId` izvan dosega.
4. Provjera curenja: s ugašenom sekcijom snimi mrežni promet i potvrdi da
   sadržaja nema **nigdje** u odgovorima, ne samo na ekranu.
