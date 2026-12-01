# Plan: kupčeva stranica (treći prikaz)

Status: **prijedlog za pregled**. Nitko još nije pisao kod.

Odluke koje su već donesene (kumbra, ova sesija):

| Pitanje | Odluka |
|---|---|
| Pristup | Link s tokenom, bez računa |
| Lokacija | Kupac sam traži adresu, analiza se radi uživo |
| Filtriranje sekcija | Na backendu — isključeno ne smije napustiti server |
| Postojeći `/report/:id` | Ostaje netaknut, nova stranica je odvojena |
| Brava | Na podatkovnim endpointima, ne port modela na C# |
| Izdavanje tokena | Tab u Manageru |
| Broj analiza | Konfiguracija, po tokenu |
| 3D karta | Sekcija koja se pali/gasi kao i ostale (`map_3d`) |
| Ispis PDF-a | Pravo po kupcu, u konfiguraciji tokena |

---

## 1. Zašto brava ide na endpointe, a ne u jedan „report" endpoint

Backend danas **ne vodi analizu**. `ScoreController` nudi `calculate-from-data` i
`location-score-from-data` — frontend prikupi podatke pa ih pošalje na
ocjenjivanje. Model izvještaja (`buildShareReportSnapshot`, `reportConclusion`,
`reportCompare`, `walkability`, `reportContent`) je ~2.700 linija JS-a i postoji
samo u pregledniku.

Da bismo dobili jedan backend endpoint koji vraća gotov izvještaj, trebalo bi
port cijele te logike u C#. Time bi nastale **dvije izvedbe istog izvještaja** —
JS za DOCX/PDF/dijeljenje, C# za kupce — koje se neizbježno raziđu. To je točno
ono što pravilo „jedan model, tri renderera" (AI_CONTEXT §2.4) sprječava.

Umjesto toga: **model ostaje jedan, a brava se seli na podatke**. Kupčev
preglednik i dalje slaže izvještaj, ali od servera dobiva samo ono na što ima
pravo. Što nije poslano, ne može se prikazati ni pročitati iz mrežnog prometa.

### Ograničenje koje mora biti zapisano

Od 29 ključeva u `reportSections.js`, brava može stvarno sakriti samo one koji
imaju **vlastiti podatak**. Ostali su izvedeni iz ocjena koje kupac ionako mora
dobiti.

**Ključevi koje brava stvarno štiti** (imaju svoj izvor):

`market_prices`, `center_distance`, `noise`, `crime`, `earthquake`, `solar`,
`map_3d`, `planned_projects`, `commute_jobs`, `public_transport`,
`traffic_forecasts`, `iso_maps`, `education`, `parks_greenery`,
`objects_in_reach`, `polygon_coverage`, `info_layers`, `spatial_notes`,
`zones_membership`, `ai_insight`, `map_overview`

**Ključevi koji su samo prikaz** (izvedeni iz `category_scores`):

`impression`, `wider_context`, `practice_meaning`, `walkability_15min`,
`lifestyle_profile`, `swot`, `who_is_it_for`, `location_comparison`,
`expert_comment`, `context_comparison`, `sources`

Za drugu skupinu gašenje znači „ne prikazuj", ne „ne može doći do toga".
Nema što procuriti — sve je izvedeno iz ocjena koje kupac legitimno ima — ali
**nitko ne smije kasnije pretpostaviti da je SWOT osiguran**. Ako neki od tih
ključeva ikad postane komercijalno osjetljiv, mora prijeći u prvu skupinu, a to
znači da se njegov izračun seli na server.

---

## 2. Token

### Oblik i prijenos

- Token je 32 slučajna bajta, base64url (~43 znaka).
- **U bazi se čuva samo SHA-256 sažetak.** Dump baze ne smije nikome dati
  upotrebljiv link.
- U URL-u ide kao **fragment**: `https://app.mapzez.com/analiza#t=<token>`.
  Fragment se ne šalje serveru, pa ne završi u access logovima ni u `Referer`
  zaglavlju kad kupac klikne vanjski link. Query parametar bi završio u oboje.
- Frontend ga čita iz `window.location.hash` i šalje u zaglavlju
  `X-Customer-Token`.

### Tablica

```
CustomerAccessTokens
  Id              uuid PK
  TokenHash       text UNIQUE      -- SHA-256, nikad plaintext
  Label           text             -- „Agencija X, ponuda 2026-03"
  CreatedAt       timestamptz
  ExpiresAt       timestamptz NULL -- NULL = bez isteka
  MaxAnalyses     int NULL         -- NULL = bez ograničenja
  UsedAnalyses    int  DEFAULT 0
  IsRevoked       bool DEFAULT false
  SectionOverride jsonb NULL       -- po potrebi uže od globalne konfiguracije
  AllowPdfExport  bool DEFAULT false -- pravo po kupcu, ne globalno
  LastUsedAt      timestamptz NULL
  Notes           text NULL
```

`SectionOverride` postoji da se pojedinom kupcu može dati manje nego što je
globalno uključeno. Nikad **više** — presjek, ne unija. Bez tog pravila bi
token mogao zaobići Manager.

### Autentikacijska shema

`Program.cs` ima `FallbackPolicy = RequireAuthenticatedUser()` — sve traži
prijavu osim onoga s `[AllowAnonymous]`. Kupčev token zato **ne smije** biti
`[AllowAnonymous]` s ručnom provjerom u tijelu metode; to se prije ili kasnije
zaboravi na nekom novom endpointu.

Umjesto toga: nova `AuthenticationHandler` shema `"Customer"`. Endpointi koje
kupac treba dobivaju:

```csharp
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},Customer")]
```

Interni korisnik (Keycloak JWT) prolazi kao i dosad. Kupac prolazi po tokenu i
dobiva claim `customer_token_id`, po kojem rade brava i kvota.

---

## 3. Brava na sekcijama

### Servis

`ICustomerSectionGate`:

```csharp
bool IsEnabled(string sectionKey, Guid? customerTokenId);
```

- Interni JWT zahtjev (`customerTokenId == null`) → **uvijek true**. Interni alat
  mora vidjeti sve; bez ovog izuzetka Manager sam sebi odsiječe podatke.
- Kupac → globalna konfiguracija iz `ReportSectionSettings` ∩ `SectionOverride`.
- Rezultat se kešira ~60 s. Promjena u Manageru ne smije tražiti restart, ali ni
  udarati bazu na svaki poziv.

### Atribut

```csharp
[RequiresSection("market_prices")]
```

Filter koji za kupčev zahtjev vraća **403** s tijelom
`{ "error": "section_disabled", "sectionKey": "market_prices" }`.

Frontend na 403 s tim tijelom **tiho izostavi sekciju** — bez poruke „nemate
pristup". Poruka bi kupcu rekla što postoji a on nema, što je i marketinški loše
i nepotrebno otkriva strukturu proizvoda. (Ovo je proizvodna odluka; ako se
poslije poželi „nadogradi paket" poruka, mjesto je isto.)

### Mapa ključ → endpoint

Ovo je **konfiguracija, ne kod** — drugi grad ili drugi paket mijenja tablicu,
ne C#. Prijedlog početnog sadržaja u zadaći (TASK), ovdje samo oblik:

| sectionKey | endpoint(i) |
|---|---|
| `market_prices` | `MarketPrice/*` |
| `noise` | `WmsZagreb/skb-feature-info` |
| `iso_maps` | `Contours/*` |
| `commute_jobs`, `public_transport` | `OpenTripPlanner/*`, `Routing/*` |
| `planned_projects` | `PlannedProject/*` |
| `objects_in_reach`, `education`, `parks_greenery` | `Config/closest-services`, kategorije |
| `ai_insight` | `AiInsight/*` |

Kategorije POI-ja su poseban slučaj: jedan endpoint vraća više kategorija, pa se
tu ne gasi endpoint nego se **filtriraju retci** prema semantičkim oznakama.

---

## 4. Kvota i zloupotreba

Token se može proslijediti dalje — tko ga ima, ima i pristup. Zato:

**Brojanje analiza, ne poziva.** Jedna analiza je desetak poziva; brojati svaki
bilo bi besmisleno. Zato:

1. `POST /api/customer/analysis` s adresom → provjeri token, kvotu i istek,
   uveća `UsedAnalyses`, vrati `analysisId` i geokodiranu lokaciju.
2. Svi kasniji podatkovni pozivi nose `X-Analysis-Id`. Ne broje se, ali vrijede
   samo za tu lokaciju i isteknu za ~15 min.

Time se sprječava i tiha zloupotreba: token bez `analysisId` ne može vući
podatke za proizvoljne koordinate.

**Rate limiting** po tokenu — isti uzorak kao postojeća `AiInsight` politika
(`Program.cs`, 20/h). Prijedlog: 30 analiza po satu po tokenu, neovisno o
`MaxAnalyses`.

**Evidencija.** Tablica `CustomerAnalysisLog` (token, adresa, lat/lon, vrijeme,
IP). Bez nje se zloupotreba ne može ni primijetiti ni dokazati.

---

## 5. Frontend

### Ruta

`/analiza` — **bez** `ProtectedRoute`. Token iz fragmenta.

Bez tokena, s isteklim ili povučenim: jedan miran ekran („Link nije važeći ili
je istekao") s kontaktom. Nikad detalj zašto — istekao, povučen i nepostojeći
izgledaju isto prema van.

### Raspored

Kupac vidi kartu, ali **rezultati su na zasebnom ekranu**:

- Karta zauzima prikaz, s tražilicom adrese kao jedinom kontrolom.
- Nakon analize klizi preko nje panel/ekran s rezultatima (na mobitelu preko
  cijelog zaslona, na desktopu s desne strane ili kao modal).
- U tom ekranu **nema nijedne kontrole koja mijenja podatke** — nema Manager
  linkova, nema postavki, nema A/B/C dodavanja, nema izvoza konfiguracije.
  Dopušteno: skrolanje, otvaranje/zatvaranje sekcija, ispis, 3D karta sa
  sjenama (klizači su prikaz, ne uređivanje).

### Ponovna upotreba

Prikazne komponente iz `SharedReportView` treba **izvući u zajedničke**, ne
kopirati. `/report/:id` i `/analiza` razlikuju se u dohvatu (zamrznuta snimka
vs. živa analiza) i u tome što `/analiza` poštuje bravu — sam prikaz je isti.

Rizik koji ide s tim: izmjena prikaza vidi se na oba mjesta. Zato zajedničke
komponente moraju ostati **čisto prikazne**, bez ijednog dohvata podatka.

---

## 6. Što se NE mijenja

- `/report/:id` — netaknut. Ostaje javan, zamrznut, i **ne** poštuje
  konfiguraciju sekcija (nema tokena, nema po čemu filtrirati). To je i dalje
  ispravno: tu snimku je namjerno podijelio interni korisnik.
- `/map`, `/manager` — netaknuti, i dalje iza Keycloaka, i dalje vide sve.
- Model izvještaja u JS-u — ostaje jedini.

---

## 7. Faze

| Faza | Sadržaj | Ovisi o |
|---|---|---|
| **A** | Tablice tokena i evidencije, SQL migracija, generiranje tokena u Manageru | — |
| **B** | Shema `Customer`, `ICustomerSectionGate`, atribut `RequiresSection`, mapa ključ→endpoint | A |
| **C** | `POST /api/customer/analysis`, `analysisId`, kvota, rate limiting, log | A, B |
| **D** | Ruta `/analiza`, tražilica, karta, ekran s rezultatima bez edita | C |
| **E** | Izvlačenje zajedničkih prikaznih komponenti iz `SharedReportView` | D |

Faze A–C su backend i mogu ići paralelno s D ako se D radi na lažnim podacima.

---

## 8. Riješena pitanja

Sva četiri otvorena pitanja iz prve verzije plana su odgovorena (kumbra):

1. **Tokene izdaje Manager** — novi tab, ne ručni SQL.
2. **Broj analiza je konfiguracija**, po tokenu (`MaxAnalyses`). Globalna zadana
   vrijednost u konfiguraciji, pojedinom kupcu se može promijeniti.
3. **3D karta je sekcija** — novi ključ `map_3d` u katalogu. Pali se i gasi kao
   svaka druga, i za kupce i za DOCX/PDF.
4. **PDF je pravo po kupcu** — `AllowPdfExport` na tokenu. Ispis mora proći kroz
   istu bravu kao ekran; inače je to rupa kroz koju izlazi sve sakriveno.

### Posljedica za 3D kartu koju treba imati na umu

Na `/report/:id` scena je **zamrznuta** u snimci. Na `/analiza` analiza je
živa, pa scene nema — mora se sagraditi u trenutku, što znači jedan Overpass
poziv po analizi. Overpass zna biti spor i zna pasti. Pravilo: ako scena ne
uspije, sekcija izostane, a analiza se **ne** prekida.
