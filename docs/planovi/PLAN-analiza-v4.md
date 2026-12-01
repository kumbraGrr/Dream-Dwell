# PLAN — /analiza v4: dovršetak pariteta i čišćenje duga

Namijenjeno modelu koji nastavlja rad. Nastavak na `PLAN-analiza-v3.md`
(blokovi A, B, C-glavnina, D1 i D2 gotovi i provjereni).

**Prije prve izmjene pročitaj:** `AGENTS.md`, `AI_CONTEXT.md`,
`PLAN-analiza-v3.md` (osobito odjeljke STANJE — ondje piše ŠTO je napravljeno i
ZAŠTO tako), `ROADMAP-customer-portal.md`.

---

## Stanje na dan predaje

`CI=true npm test` → **490/490**, 31 suite. `npm run build` prolazi bez
ijednog novog upozorenja. Backend preveden u sandboxu (postupak u
`PLAN-analiza-v2.md`); sva četiri projekta prolaze.

> **Blokovi 0, C2, C1, C3 i C5 su NAPRAVLJENI.** **C4 i C6 su ISPITANI i
> NAMJERNO NISU NAPRAVLJENI** — oba počivaju na krivoj pretpostavci ovog plana;
> obrazloženje na kraju dokumenta. Ostale su tri ODLUKE, ne zadatka.

Što `/analiza` sada ima:

| Sekcija | Ključ | Stanje |
|---|---|---|
| Lokacija (adresa, ukupna ocjena) | — | ✅ |
| Karta (POI, izokrone, relevantne zone, prijevoz) | `map_overview`, `iso_maps`, `polygon_coverage` | ✅ |
| Ocjene po kategorijama | `category_scores` | ✅ |
| Zaključak / SWOT / profili | `impression`, `swot`, `lifestyle_profile` | ✅ |
| Što to znači u praksi | `practice_meaning` | ✅ |
| Za koga je ova lokacija | `who_is_it_for` | ✅ |
| Pozicija u širem kontekstu | `wider_context` | ✅ komponenta, **bez podataka** (v. C4) |
| 15-minutna četvrt | `walkability_15min` | ✅ |
| Javni prijevoz u blizini | `public_transport` | ✅ (D1) |
| Vozni red prema odredištu | `public_transport` + `commute_jobs` | ✅ (D2) |
| Tržišna cijena | `market_prices` | ✅ |
| Put do posla | `commute_jobs` | ✅ |
| Stručni komentar | `expert_comment` | ✅ |
| Okolina i sjene (3D + osunčanost) | `map_3d` | ✅ |
| Sadržaji u okolici | `objects_in_reach` | ✅ |
| Buka | `noise` | ✅ |
| Izvori podataka | `sources` | ✅ |
| Najbliže javne usluge | `objects_in_reach` | ✅ (C1) |
| Teritorijalna pripadnost i rizici | `zones_membership` | ✅ (C2) |
| Pokrivenost parkovima i zelenilom | `parks_greenery` | ✅ (C3) |
| Informativni slojevi / napomene | `info_layers` | ✅ (C5) |
| **Sažetak analize** | — | **nema** → C6 |
| **Prometne prognoze za automobil** | `traffic_forecasts` | **nema** → D-ostatak |

---

## Redoslijed, i zašto baš taj

```
0. BACKEND — rate limit na trip-plan       ← NAPRAVLJENO
1. C2 zones_membership                     ← NAPRAVLJENO
2. C1 najbliže javne usluge                ← NAPRAVLJENO
3. C3 parkovi + C5 info slojevi            ← NAPRAVLJENO
4. C4 percentili (traži backend)           ← ISPITANO, premisa kriva → odluka
5. C6 sažetak                              ← ISPITANO, dupliralo bi → odbačeno
6. E ostatak karte                         ← kozmetika, ne mijenja odluku o plaćanju
```

Blok 0 je prvi jer je jedini koji nije kozmetika, a traje pet minuta.
C2 je odmah drugi jer je **jedini gdje su podaci već dohvaćeni** — `/analiza`
već povlači `get-polygons` za kartu i tek ih baca pri gradnji modela.

---

# BLOK 0 — Backend: rate limit na `trip-plan`

`OpenTripPlannerController` nema `[EnableRateLimiting]`. Kroz sučelje to nije
iskoristivo (kupčeva stranica zove `trip-plan` samo za odredišta koja su prošla
`POST /customer/commute`, a ono troši mjesto iz `Customer:MaxCommuteDestinations`),
ali tko endpoint zove izravno, nije omeđen ničim. Rupa postoji od prije D2.

```csharp
// Controllers/OpenTripPlannerController.cs
using Microsoft.AspNetCore.RateLimiting;      // dodaj
using DreamDwell.Services.Customer;           // dodaj

[Route("api/otp2")]
[ApiController]
[RequiresSection("public_transport", "commute_jobs")]
[RequiresAnalysis]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[EnableRateLimiting(CustomerRateLimit.CommutePolicyName)]   // ← ovo
public class OpenTripPlannerController : ControllerBase
```

**Prije nego to primijeniš, izračunaj.** Jedno odredište je **16** poziva
`trip-plan` (2 tipa dana × 4 termina × 2 smjera). Uz `CommutesPerHour = 60` i
brojač koji dijeli s `/customer/commute`, to je ~3 odredišta na sat.

- Ako je `Customer:MaxCommuteDestinations` ≤ 3, gornje je dovoljno.
- Ako je veći, napravi **zasebnu politiku** `CustomerTripPlan` u `Program.cs`
  (prepiši blok `CommutePolicyName`, promijeni ključ i limit).
  **Ne diži `CommutesPerHour`** — taj brojač štiti TomTomov račun, a ovaj
  vlastiti OTP. Spajanje bi značilo da vozni redovi jedu odredišta.

Provjera: `dotnet` ne postoji na razvojnom stroju; postupak prevođenja u
sandboxu opisan je u `PLAN-analiza-v2.md`, odjeljak o stanju.

---

# BLOK C2 — Teritorijalna pripadnost i rizici

**Ovo je najveći dobitak za najmanje posla u cijelom planu.**

## Zašto je sada prazno

`CustomerResultScreen` zove `buildReportModel({ … configPolygons: [] … })`.
Prazno. A pet redaka iznad u istoj komponenti stoji `polygons` — poligoni koje
je ista stranica već dohvatila kroz `fetchCustomerPolygons` i već crta na karti.

`buildShareReportSnapshot` iz `configPolygons` gradi `plannedZones` preko
`selectPlanZonesUnique` — **iste funkcije** koju karta već koristi (BLOK B).
Dakle: karta zna u kojoj je zoni zgrada, a tekst ne zna, jer mu se ne kaže.

## Što napraviti

1. U `CustomerResultScreen`, proslijedi `configPolygons: polygons ?? []`
   umjesto `[]`.
2. Provjeri oblik. `get-polygons` vraća grupe s `polygonGenericModel`, a
   `selectPlanZonesUnique` očekuje ono što interni alat drži u
   `configPolygons`. **Ako se oblici razlikuju, prevedi na pozivnom mjestu**
   (kao `groupAsCategoryEntry` u `utils/transitStops.js`) — ne mijenjaj
   `selectPlanZonesUnique`, jer nju čitaju i PDF i DOCX i već prodane snimke.
3. Izvuci prikaz iz `SharedReportView` (blok „Planned zones", oko retka 792) u
   `src/components/report/ZoneMembership.js`, uvezi na oba mjesta.
4. Zaključaj s `zones_membership` u `can`.
5. Rizici (`environmentalRisks`) dolaze iz ocjena i **već su dostupni** — idu u
   istu sekciju.

## Zamka koju moraš provjeriti

`environmentalRisks` ima **obrnutu skalu**: kategorija rizika s ocjenom ≥ 7 je
SIGURNA, ne rizična. `buildExpertComment` je na tome već jednom pao i izvještaj
je nabrajao opasnosti kojima je lokacija bila NAJDALJE. Koristi
`negativeCategoryIsAConcern`, ne vlastiti prag.

## Test koji mora pasti bez popravka

Fixture s jednom zonom koja SADRŽI lokaciju i jednom na 2 km; sekcija smije
navesti samo prvu. Vrati `configPolygons: []` i test mora pasti.

---

# BLOK C1 — Najbliže javne usluge

## Dobra vijest, provjerena

`POST /api/Config/closest-services` je kupcu **već otvoren**: `ConfigController`
nosi `[Authorize(… Jwt, CustomerAuth)]` i `[RequiresAnalysis]` na razini klase.
Ishodište je vezano — `latitude`/`longitude` su na popisu imena u
`CustomerAnalysisGuard.ExtractCoordinates`. Brava na retcima je
`_categoryFilter.FilterAsync` (hitne službe nemaju semantičke oznake pa padaju
pod `objects_in_reach`).

## Što nedostaje

`utils/fetchClosestServices.js` šalje samo `Authorization: Bearer` — dakle
Keycloak. S `/analiza` bi to bio 401.

## Što napraviti

1. Dopuni `fetchClosestServices` da prima **zaglavlja**, a ne samo token
   (`headers` parametar), pa interni put šalje `Authorization`, a kupčev
   `customerHeaders(token, analysisId)`. Ne radi drugu funkciju — dva dohvata
   iste liste znače dvije liste.
2. U `CustomerResultScreen` dohvati je iza `objects_in_reach` i proslijedi
   `closestServices` u `buildReportModel`.
3. Izvuci `ClosestServicesPanel` iz `SharedReportView` (redak ~162) u
   `src/components/report/ClosestServices.js`, uvezi na oba mjesta.

**Minute hoda već računa server** (`distM / 80.0`). Ne računaj ih ponovo —
`utils/transitStops.js` je prepisao istu pretpostavku upravo zato.

---

# BLOK C3 + C5 — Parkovi/zelenilo i informativni slojevi

Radi se zajedno jer im je uzrok isti kao C2: `/analiza` prosljeđuje prazno.

- `greenCoverage` ← `coverageByConfiguration` (sada `[]`).
- `locationNotes` ← `locationNotesByEntity` (sada `[]`).

## `locationNotes` je lakši i vrjedniji

`get-points` **već vraća `locationNote` po grupi** (`ConfigController`,
`NoteWhenContainsLocation` / `NoteWhenNotContainsLocation`). To je tekst koji je
operater ručno napisao za slučaj „lokacija je unutar ove zone" — dakle najbolji
sadržaj u cijelom izvještaju, i trenutno se baca. Presloži ga iz `points` u
oblik koji `buildShareReportSnapshot` očekuje pod `locationNotesByEntity` i
proslijedi.

## `coverageByConfiguration` je teži — provjeri prije nego kreneš

Interni alat ga računa nad podacima koje kupac možda ne dohvaća. **Prvo utvrdi
odakle dolazi u `Details.js`**, pa tek onda odluči: ako traži novi endpoint,
to je odluka, ne zadatak — zapiši je i idi dalje. Ako se da izvesti iz
`polygons` koje stranica već ima, izvedi.

Ne izmišljaj postotak pokrivenosti zelenilom. Kriva brojka o zelenilu je gora
od izostale sekcije: nitko je ne provjerava, a ulazi u stručni komentar.

---

# BLOK C4 — Percentili (`wider_context`)

`ZonePercentiles` je već na ekranu i **uvijek se sam sakrije**, jer
`POST /api/customer/score` ne vraća `zonePercentiles`. Komponenta je ispravna;
nedostaje podatak.

Zadatak je backend: `CustomerScoreService` mora vratiti isto što interni put
stavlja u `scoresData.zonePercentiles` i `percentileRank`. Prije nego kreneš,
pročitaj zaglavlje `CustomerScoreService.cs` — ondje piše zašto ta duplikacija
`ConfigController` logike postoji i da je svjesna.

**Dok to nije napravljeno, sekcija se ne smije „popuniti" ničim izmišljenim.**
Prazna komponenta koja se sakrije je točno ponašanje.

---

# BLOK C6 — Sažetak analize

Zadnji, jer sažima sve gore. `SharedReportView` ga crta iz `snapshot.overview`,
`snapshot.shortSummary` i `sr-summary-badges`. Sve troje već postoji u modelu
koji `/analiza` gradi.

Ako ga radiš prije C1–C3, sažetak će govoriti o izvještaju kojemu fale sekcije,
i to na način koji izgleda ispravno.

---

# BLOK D-ostatak — Prometne prognoze (`traffic_forecasts`)

`carTomTomSchedules` u `Details.js` radi 16 poziva TomTomu po odredištu, **a
TomTom se plaća po pozivu**. Za kupca to je drukčija računica nego OTP (koji je
vlastiti i besplatan).

**Ovo je odluka, ne zadatak.** Prije ijednog retka koda odgovori: koliko košta
jedno odredište, i naplaćuje li se `traffic_forecasts` dovoljno da to pokrije.
Ako je odgovor „ne znam" — ne radi ga.

Na `/analiza` trenutno stoji poštena napomena („uključuje se u sljedećem
koraku") koja se prikazuje SAMO ako je sekcija plaćena. To je prihvatljivo
stanje i ne mora se hitno mijenjati.

---

# BLOK E — Ostatak karte

Prepisano iz v3, uz ono što je u međuvremenu napravljeno:

- ~~Prebacivanje slojeva~~ — **napravljeno** (BLOK D1/karta): prekidači za
  sadržaje, podloge, izokrone i javni prijevoz. Pravilo i dalje vrijedi:
  prekidač smije samo SAKRITI ono što kupac ionako smije vidjeti, nikad
  otkriti ono što ne smije. Zato svugdje `pravo && prekidač`.
- **Ikone umjesto krugova** — `get-points` vraća `Image`. Ljepše, sporije.
  Odgodi dok netko ne zatraži.
- **Osunčanost kao sloj** — čeka podatke o visinama (v. niže).

**Ne montiraj `AssetMapRefactored` na `/analiza`, ni pod kojim uvjetima.**
Razlog je u zaglavlju `ReadOnlyMap.js`.

---

## Tvrda pravila (nepromijenjena — prekršiti ih znači vratiti posao unatrag)

1. **Migracije** — idempotentna `.sql` u `backend/Commands/`, kompletan SQL
   ispisan u chatu. Bez `EnsureCreated` i automatskih EF migracija.
2. **Jedan model, više renderera** — ako pišeš drugi izračun ocjene, teksta,
   cijene, relevantnosti ili **vremena hoda**, stao si na krivom mjestu.
   Postupak je: izvuci iz `SharedReportView` u `src/components/report/`, uvezi
   na OBA mjesta, obriši original. Nikad „kopiraj pa prilagodi".
3. **Brava prije otvaranja** — filtriraj, testiraj, pa otvori shemu.
4. **Ulaz ne bira kupac** — koordinate iz evidencije analize, ne iz tijela
   zahtjeva. `reportSections.gate.test.js` to provodi izvršno; poštuj isto
   pravilo za sve novo.
5. **Zeleni test s rupom gori je od nepostojećeg.** Za svaki novi test dokaži
   da pada kad popravak makneš, i **zapiši u komentar testa kako si to
   dokazao**. Postojeći testovi to rade — vidi zaglavlja
   `utils/otpSchedules.test.js` i `utils/transitStops.test.js`.
6. **Pokretanje jednog testa nije provjera.** Uvijek `CI=true npm test` nad
   svime, pa `npm run build`.
7. **Prazno ≠ nepoznato.** Prazna tablica je TVRDNJA o lokaciji („nema
   ničega"); kvar dohvata nije. Ako ih ne razlikuješ, kupac čita naš kvar kao
   činjenicu o adresi. `featuresToContours` i `buildOtpSchedules` već rade tu
   razliku — kopiraj obrazac.

## Kako se ovo provjerava

Frontend: `npm install` (**ne** `npm ci` — `package-lock.json` je razišao s
`package.json`, otprije), `npm run build`, `CI=true npm test`.
Zadnje poznato stanje: **401/401**, 28 suiteova, build prolazi.

Backend: nema `dotnet` na razvojnom stroju; postupak u sandboxu je u
`PLAN-analiza-v2.md`.

## Kriterij „gotovo" za ovaj plan

- `/analiza` nema nijednu sekciju koja je plaćena, a prazna bez objašnjenja.
- Ista adresa daje isti tekst i iste brojke na `/report/:id` i na `/analiza` —
  provjereno usporedbom dvaju ekrana, ne čitanjem koda.
- `trip-plan` je omeđen.
- `/analiza` i dalje nema nijednu kontrolu koja mijenja podatke — dokazano
  testom koji nabraja predane handlere.

## Što NE raditi

Ne dodavati AI tekst, ne uljepšavati, ne graditi samoposlužnu kupnju, ne raditi
paritet radi pariteta. Ako sekcija ne mijenja ničiju odluku o plaćanju, ide na
kraj reda.

---

## Operativno, na strani vlasnika (nije zadatak za model)

Stoji od ranije i **blokira značajku koja je već napisana**: „Prikaži link" i
dalje vraća „Ovaj link je izdan prije nego što je uključeno spremanje URL-a",
jer u `.env` nema ključa šifre.

1. Pokreni `backend/Commands/add-customer-token-ciphertext.sql`.
2. Generiraj ključ: `openssl rand -base64 32` (**ključ nikad ne ide kroz
   chat**), upiši ga u `.env` kao `CUSTOMER_TOKEN_CIPHER_KEY`, i postavi
   `CUSTOMER_TOKEN_CIPHER_KEY_ID` na nešto poput `k1`.
3. Presloži backend kontejner i provjeri: `printenv | grep Customer__`.
4. Izdaj **novi** link — stari su izdani bez šifrirane kopije i za njih poruka
   ostaje točna.
5. Obriši `Proj/_to_delete/`.

Usput: poruka o pogrešci tvrdi JEDAN od tri moguća uzroka (link stariji od
značajke / nema ključa / ključ je promijenjen) bez provjere kojeg. Kad se gornje
sredi, vrijedi je razdvojiti — ali tek tada, jer bez ključa je ionako svaki link
u istom stanju.

---

## Jedan posao vrjedniji od svega u ovom planu

**Vlastita tablica zgrada s visinama iz DGU LiDAR-a (DMP − DMR).**

Istovremeno: gasi tehnički dug (`FETCH_RADIUS_M = 250` je manji od stvarnih
sjena — `ROADMAP` 6a), uklanja ovisnost o javnom Overpassu, i popravlja točnost
osunčanosti — a osunčanost je najjača stavka cijelog proizvoda, jer je jedina
brojka koju konkurencija ne prepisuje iz OSM-a.

Ako biraš između te tablice i još jedne sekcije na ekranu — **uzmi tablicu.**


---

# NAPRAVLJENO — 19.08., blokovi 0, C2, C1, C3 i C5

Provjereno nad **svime**: `CI=true npm test` → **470/470**, 31 suite;
`npm run build` prolazi; backend preveden (Core, Infrastructure, Business,
DreamDwell). Svaki novi test dokazano pada kad se popravak makne.

## Blok 0 — rate limit, i zašto NIJE onaj koji je plan predlagao

Plan je predlagao `CommutePolicyName` uz upozorenje „provjeri brojku prije nego
primijeniš". Brojka ne prolazi:

`MaxCommuteDestinations = 3`, a jedno odredište je 16 upita OTP-u → **48 upita
po analizi**. Uz `CommutesPerHour = 60` i zajednički brojač, jedna jedina
analiza s tri odredišta pojede 51 od 60 mjesta, a sljedeća analiza istog kupca
dobije „previše zahtjeva" — usred posla koji je platio.

Zato je napravljena **zasebna politika**, kako je plan i predviđao kao
alternativu:

- `CustomerRateLimit.TripPlanPolicyName` = `"CustomerTripPlan"`
- `CustomerAnalysisOptions.TripPlansPerHour` = **240** (= 16 × 3 × 5 analiza;
  namjerno nije 16 × 3 × `AnalysesPerHour` = 1440, jer ta granica pretpostavlja
  da svaka analiza iscrpi sva odredišta)
- registracija u `Program.cs`, uz postojeće politike
- `[EnableRateLimiting(...)]` na `OpenTripPlannerController`

Podesivo je s `Customer__TripPlansPerHour` ako zatreba.

**Prava brava ovdje nije brojka nego `RequiresAnalysis`:** ishodište
(`fromLat`/`fromLon`) je pribijeno uz plaćenu adresu, pa ovaj endpoint ni bez
ograničenja nije mogao postati planer za cijeli grad — samo planer IZ JEDNE
adrese. Rate limit ograničava obujam, ne pravo.

### Usput nađeno: još pet kupčevih endpointa bez ograničenja

`BuildingsController`, `CenterProximityConfigController`, `ConfigController`,
`ContoursController`, `WmsZagrebController` — svi dostupni kupčevoj shemi, svi
bez `[EnableRateLimiting]`. **Nisu popravljeni**: za svaki treba ista računica
(koliko poziva izazove jedna kupčeva radnja i troši li se tuđi račun ili naš
procesor), a `ConfigController` usto teško koristi i interni alat.

Umjesto tihog previda, stanje je **izvršno zapisano**:
`reportSections.gate.test.js` drži popis poznatih rupa i pada čim se pojavi
NOVA. Tko doda kupčev kontroler bez ograničenja mora ili staviti politiku ili
svjesno upisati ime u popis. Popis nije odobrenje — to je sljedeći backend
zadatak nakon C1.

## Blok C2 — teritorijalna pripadnost

Točno kako je plan predviđao: podaci su bili na ekranu, samo se nisu
prosljeđivali. `configPolygons: []` zamijenjen je poligonima koje je karta
ionako dohvatila.

- `utils/customerPolygons.js` — `flattenPolygonGroups` (grupe → ravan popis,
  oblik prepisan iz `SearchBox`) i `locationNotesFromGroups` (napomene
  operatera, pravila i `key` prepisani iz `Details.js`).
- `components/report/ZonesAndRisks.js` — pet tablica izvučenih iz
  `SharedReportView`: pripadnost, okolišni rizici, napomene, potres, planirane
  zone. **Obje stranice sada crtaju NJU**; inline verzija je obrisana.
- `CustomerResultScreen` — `configPolygons` i `locationNotesByEntity` se stvarno
  prosljeđuju; sekcija iza ključa `zones_membership`.

### Dvije stvari popravljene usput, obje iste vrste

**1. `allowMultipleContaining` se gubio u `SearchBox`.** Backend ga šalje otkad
postoji, ali ga interni prijevod nije prepisivao — pa je `selectPlanZonesUnique`
svaki sloj tretirao kao „samo jedna zona može sadržavati točku" i zgradi koja
stvarno leži preko dvije namjene prikazivao samo jednu. Dodano na OBA mjesta
odjednom; da je dodano samo na kupčevo, dva ekrana bi za istu adresu navela
različit broj zona.

**2. Filtar napomena bio je samo u `SharedReportView`.** On izbacuje „Lokacija
pripada naselju …" (već piše na naslovnici) i etikete bez vrijednosti
(„Stopa kriminala na području:"). Preseljen je U komponentu, pa ga obje
stranice dobivaju bez da se itko mora sjetiti. To je razlika između pravila i
navike.

### Što C2 NIJE riješio

`greenCoverage` (parkovi, C3) i dalje je prazan — hrani ga
`coverageByConfiguration`, a ne `configPolygons`. To je i dalje otvoreno pitanje
iz C3: **prvo utvrdi odakle dolazi u `Details.js`**, pa tek onda odluči.


## Blok C1 — najbliže javne usluge

Točno kako je plan opisao: endpoint je kupcu bio otvoren, stranica ga nije
zvala.

- `utils/fetchClosestServices.js` prima **zaglavlja**, ne samo token. Interni
  put i dalje šalje `token` (nepromijenjen poziv u `Details.js`); kupčev šalje
  `customerHeaders`. Jedna funkcija, jedna lista.
- `customerSession.fetchCustomerClosestServices` — omotač koji hvata neuspjeh,
  jer je ovo dodatak uz sadržaje, ne razlog da se ekran prekine.
- `components/report/ClosestServices.js` — tablica izvučena iz
  `SharedReportView`; ondje je ostao samo omotač s naslovom, jer se podsekcija
  numerira u nizu s ostalima.
- Poziv se šalje samo uz `objects_in_reach`. Brava je na retku pa bi poziv bez
  prava vratio prazno — ali bi se svejedno dogodio, a to je potrošeno čitanje.

### `headers` ZAMJENJUJE, ne nadopunjuje

Da se spajaju, kupčev poziv bi nosio i propusnicu i Keycloak bearer, backend bi
birao shemu, i kupčev ekran bi radio **samo dok je netko usput prijavljen u
internom alatu**. Na razvojnom stroju savršeno, kod kupca 401. Test to drži.

### Usput nađen pravi kvar u staroj provjeri koordinata

`Number(null)` i `Number('')` su **0**, a nula je konačan broj — pa je
`Number.isFinite(Number(latitude))` propuštala poziv s koordinatom (0, 0),
dakle točkom u Gvinejskom zaljevu. To se stvarno događa dok geokodiranje još
nije razriješilo adresu. Popravljeno; test je bio taj koji je to našao.


## Blok C3 — pokrivenost parkovima i zelenilom

Plan je ovdje ostavio otvoreno pitanje („prvo utvrdi odakle
`coverageByConfiguration` dolazi"). **Odgovor: iz `configPolygons`, i ni iz
čega drugoga.** Novi endpoint ne treba — `coveragePercent` i
`analysisRadiusMeters` backend već šalje na grupi u `get-polygons`. Trebalo ih
je samo ne baciti.

- `utils/polygonCoverage.js` — `buildCoverageByConfiguration`, izvučeno iz
  `useMemo`-a u `Details.js`; obje stranice sada zovu isto.
- `components/report/GreenCoverage.js` — tablica izvučena iz `SharedReportView`.
- Zaključano ključem `parks_greenery`.

Ovo nije bila samo tablica: `greenCoveragePercent` ulazi u **stručni komentar**
i u prag na kojem zaključak lokaciju naziva zelenom. Dok je kupčeva stranica
slala prazno, isti je stan u prodanom dokumentu mogao biti „zelen", a na
`/analiza` ne — s istim naslovom i jednako uvjerljivim tekstom.

## Blok C5 — informativni slojevi

Ovo je tražilo više od prosljeđivanja: `buildInformationLayers` čita
`groupItemsByCategory()`, a kupčeva verzija (`groupItemsFromPoints`) vraćala je
**samo točke**. Poligoni u te kante nikad nisu ulazili.

- `utils/geoDistance.js` — haversine izvučen iz `Details.js` (bio lokalna
  funkcija komponente, pa ga kupčeva stranica nije mogla pozvati).
- `utils/customerPolygons.polygonCategoryItems` — poligoni kao stavke
  kategorija: težište iz prstena, udaljenost, `type: 'polygon'`, pa se prsten
  odbaci. Poredak po udaljenosti, kao na internom putu.
- `components/report/InfoLayers.js` — prikaz izvučen iz `SharedReportView`.
- Zaključano ključem `info_layers`.

**Zašto se poligoni smiju ubaciti u iste kante:** snimka iz njih izvodi dvije
stvari i one se razlikuju — „Sadržaji" broje SAMO točke (`pointOnlyCategories`,
filtrira `type !== 'polygon'`), a informativni slojevi gledaju cijele kante.
Provjereno da `rawCategories` nema trećeg čitatelja; da ima, zone bi ušle u broj
sadržaja i vratile onu grešku od „695 sadržaja" gdje ih je stvarno 138.

**Udaljenost je od TEŽIŠTA, ne od ruba.** To nije isto što radi
`polygonDistanceKm` koji rabi karta (udaljenost do ruba, 0 unutar). Namjerno se
ne miješa: karta odgovara na „je li ovo blizu mene", ovaj poredak na „koji je
fragment sloja najreprezentativniji". Preslikan je interni put, jer isti sloj
mora imati isti redoslijed na oba ekrana.

### Nađeno, NIJE popravljeno — odluka za tebe

`buildInformationLayers` računa `layer.multiZoneSummary`, a **nijedan renderer
ga ne prikazuje** — ni web izvještaj, ni PDF, ni DOCX. Prvo sam ga bio dodao u
novu komponentu, pa maknuo: prikazati ga samo ondje značilo bi da kupčeva
stranica ima rečenicu koje u plaćenom dokumentu nema.

Uz to je danas **uvijek `null`**, jer ovisi o `overlapRatio`, a to polje backend
uopće ne šalje (`PolygonGenericTypedViewModel` ga nema). Dakle: ili se doda na
backend pa prikaže na sva tri mjesta, ili se izbaci iz modela. Kako god — to je
odluka o proizvodu, ne zadatak.


---

# ISPITANO I NIJE NAPRAVLJENO — C4 i C6

Oba su bila u planu kao zadaci. Provjera je pokazala da im je premisa kriva.
Zapisano ovdje da ih sljedeći model ne pokuša „dovršiti" bez ovog konteksta.

## C4 — percentili: plan je pogriješio gdje oni nastaju

Plan kaže: *„`CustomerScoreService` mora vratiti isto što interni put stavlja u
`scoresData.zonePercentiles`."* Interni put ih ondje **nema** u načinu rada koji
kupčev endpoint zrcali.

Provjereno u `ScoreResults.js`: `percentileRank`, `zonePercentiles` i
`primaryZoneKey` postoje **samo** kad je `scoringMode.source` `hex` ili
`hybrid`. U čistom `api` (science) načinu kod izričito radi
`setZoneInfo({ primaryZoneKey: null, zonePercentiles: null })`. Kupčev
`POST /api/customer/score` ide kroz `IScienceScoreCalculator` — dakle science.
Percentila ondje nema ni za analitičara.

Percentili dolaze iz tablice `hex_zone_ranks`, po H3 ćeliji
(`H3ScoreService.GetByCoordinates`), i **neovisni su o tome kako su izračunate
ocjene po kategorijama**. Zato ih je tehnički lako prikvačiti na kupčev
odgovor — i zato to nisam napravio.

**Zamka:** ukupna ocjena bi tada dolazila iz science izračuna, a rang iz hex
izračuna. Ta dva mogu proturječiti — „ocjena 6,2" pokraj „bolje od 91% lokacija".
Kupac koji to primijeti ne zaključi da su to dvije metodologije, nego da mu
lažemo. Interni alat tu proturječnost nema jer u `hybrid` načinu obje brojke
dolaze iz istog izvora.

**Odluka koja se traži (nije tehnička):**
1. Kupčeva ocjena ide kroz isti način rada koji je operater konfigurirao
   (hex/hybrid/science) — tada percentili dolaze sami i koherentni su. Veći
   zahvat, ali jedini bez proturječja.
2. Percentil se prikvači kao zaseban podatak, uz izričitu rečenicu da je iz
   drugog izračuna (kao što `/report/:id` već piše „prema usporednom hex
   izračunu"). Jeftino, ali kupcu treba objasniti dvije skale.
3. Ostaje kako jest: `ZonePercentiles` se sama sakrije. **Trenutno stanje, i
   nije loše** — sekcija koje nema ne laže.

Dok se ne odluči: **ne popunjavati je ničim izvedenim.** Komponenta je ispravna,
podatak legitimno ne postoji.

## C6 — sažetak: sadržaj je već na ekranu, samo drugdje

Plan ga je stavio zadnjeg „jer sažima ono što je gore". Nakon C1–C5 ispada da
`/analiza` **već ima sve iz tog bloka**, samo raspoređeno drukčije:

| Dio „Sažetka analize" | Gdje je na `/analiza` |
|---|---|
| Ukupna ocjena (badge) | kartica „Lokacija" |
| Prednosti / nedostaci (top 3) | „Zaključak" → `ProsConsColumns` |
| Tablica ocjena | „Ocjena lokacije" |
| Okolišni rizici | „Teritorijalna pripadnost i rizici" (C2) |
| Rang u Zagrebu (percentil) | **nema** → C4 |
| `shortSummary` | **nema** |

Ostaje dakle jedna rečenica — `shortSummary`. Pogledaj `buildShortSummary`:
to je predložak s pragovima („Lokacija ima dobru dostupnost sadržaja i povoljan
položaj."). Dodati karticu „Sažetak" koja ponavlja četiri već prikazana bloka
zbog jedne generičke rečenice **pogoršalo bi ekran**, a plan sam kaže: ako
sekcija ne mijenja ničiju odluku o plaćanju, ide na kraj reda.

**Preporuka:** ne raditi zasebnu karticu. Ako se ikad zaželi, jedini smisleni
oblik je `shortSummary` kao prva rečenica postojeće kartice „Zaključak" — i to
tek kad prestane biti predložak.

---

# NOVO — izvršni čuvar pariteta dvaju ekrana

Plan ima kriterij: *„Ista adresa daje isti tekst i iste brojke na `/report/:id`
i na `/analiza`."* Do sada ga **ništa nije provodilo** — bio je namjera.

`report.purity.test.js` sada ima treće pravilo: svaku zajedničku komponentu
mora uvoziti **oba** renderera. Izuzeci se upisuju RUČNO, s razlogom; test pada
na svakoj novoj sekciji koju netko doda samo na jedan ekran.

**Odmah je našao stvarnu razliku, i to moju.** `TransitStops` (najbliža
stajališta, BLOK D1) crta samo `/analiza`. Prodani izvještaj tu tablicu nema.

Nisam to popravio tiho, jer nije popravak nego **dodavanje sekcije u dokument
koji je netko već platio**: `selectTransitStops` traži grupe iz `get-points`
(`pointGenericModel` + `columnNames`), a `/report/:id` crta iz zamrznute snimke
koja ih ne nosi. Da bi tablica bila i ondje, stajališta se moraju izračunati u
trenutku dijeljenja i spremiti u `buildShareReportSnapshot`.

To je **odluka, ne zadatak**. Do tada izuzetak stoji imenovan u testu, umjesto
da test šuti o razlici koju je našao.

---

# STANJE POPISA — što je stvarno ostalo

Zadaci: **nema ih.** Sve iz plana je ili napravljeno ili se pokazalo kao odluka.

Odluke koje čekaju tebe, po vrijednosti:

1. **`TransitStops` u prodani izvještaj** (gore). Najkonkretnija — kupac na
   `/analiza` vidi nešto što u dokumentu ne dobije.
2. **C4 percentili** — koja od tri opcije gore.
3. **`multiZoneSummary`** — model ga računa, nijedan renderer ne prikazuje, a
   uvijek je `null` jer `overlapRatio` ne dolazi s backenda. Prikazati svugdje
   ili izbaciti iz modela.
4. **`traffic_forecasts`** — TomTom se plaća po pozivu, 16 poziva po odredištu.
   Naplaćuje li se ta sekcija dovoljno?
5. **Pet kupčevih endpointa bez rate limita** — popis je u
   `reportSections.gate.test.js`. Za svaki ista računica kao za `trip-plan`.

I dalje vrijedi ono s kraja: **DGU LiDAR tablica visina vrijedi više od svega
gore.**


---

# ODLUKE VLASNIKA — 19.08. navečer, i što je iz njih napravljeno

Popis od pet odluka s kraja prethodnog odjeljka je odlučen. Ovako:

| # | Odluka | Ishod |
|---|---|---|
| 1 | `TransitStops` u prodani izvještaj | **dodati** → napravljeno |
| 2 | C4 percentili | **ostaviti kako jest** — „ne dodaj kad već imamo ocjenu" |
| 3 | `multiZoneSummary` | **dodati** → napravljeno |
| 4 | `traffic_forecasts` | **naplaćuje se** → napravljeno |
| 5 | Pet endpointa bez rate limita | **ostaje kako jest** |

Uz to: **najviše tri odredišta** za put do posla — `MaxCommuteDestinations` je
već bio 3, pa je posao bio učiniti granicu VIDLJIVOM.

## 4. Prometne prognoze za automobil — napravljeno

Sekcija `traffic_forecasts` je naplaćena, a kupac je dobivao samo napomenu da
stiže „u sljedećem koraku". Sada dobiva tablicu vremena vožnje po dobu dana, u
oba smjera.

**Računa je BACKEND, za razliku od voznog reda.** Razlog je novac: OTP je naš i
plaća se procesorom, pa ga preglednik smije zvati šesnaest puta. TomTom se plaća
po pozivu. Da ga zove preglednik, trebao bi novi kupčev endpoint koji prima
`departAt` — a takav se ne može omeđiti brojem odredišta, jer odredište ne zna.
Ovako je poziv vezan uz odredište koje je već potrošilo mjesto iz
`MaxCommuteDestinations`, pa je gornja granica troška poznata unaprijed:
**3 odredišta × 8 termina × 2 smjera**.

- `CustomerAnalysisOptions.TrafficForecastSlots` — termini (08/16/20/00).
- `CustomerCommuteController` — `BuildCarSchedulesAsync`, iza
  `_sections.IsEnabledAsync("traffic_forecasts", …)`; računa se TEK nakon što je
  odredište prihvaćeno, pa promašena adresa ne troši TomTomov račun.
- `components/report/TrafficForecastTable.js` — tablica izvučena iz
  `SharedReportView`; obje stranice crtaju nju.
- Napomena „uključuje se u sljedećem koraku" **obrisana** — više nije istinita.

### Novi čuvar: termini moraju biti isti u dva jezika

Vozni red računa preglednik (`OTP_TIME_SLOTS`), prognozu server
(`TrafficForecastSlots`). Tablice stoje jedna ispod druge. Da se raziđu, kupac
uspoređuje „8:00 tramvajem" s „9:00 autom" i ne vidi zašto se ne poklapaju.
Nijedan prevodilac to ne hvata — hvata `reportSections.gate.test.js`.

## 3. Podjela po zonama — napravljeno

`multiZoneSummary` („60 % M1 - mješovita, 40 % Z1 - zaštitno zelenilo") bio je
mrtav s oba kraja: model ga je računao, nijedan renderer nije prikazivao, i
uvijek je bio `null`.

Uzrok je nađen u backendu: **omjer se već računao pa bacao.**
`PolygonContainsLocation` dijeli presjek tlocrta zgrade s površinom tlocrta,
usporedi s pragom od 0,5 i odbaci broj. Sada se zadržava kao
`PolygonGenericConfigTypedModel.OverlapRatio`.

Time je oživio cijeli lanac, ne samo rečenica: `collapsePolygonInfoLayer` bira
zonu s **najvećim** preklapanjem umjesto prve po redu, a za namjenske slojeve
zadržava sve iznad `MIN_OVERLAP_RATIO`.

`OverlapRatio` je `null` kad tlocrt nije poslan (`BuildingGeometry`) — tada
rečenica izostane. To je točno: izmišljen postotak namjene gori je od izostale
rečenice. **Posljedica koju treba znati:** interni put šalje tlocrt, kupčev
`get-polygons` (za sada) ne — pa podjelu vidi prodani izvještaj, a `/analiza`
ne. Nije razlika u kodu nego u ulazu; oba ekrana crtaju istu komponentu.

## Tri odredišta — granica je sada vidljiva

`MaxCommuteDestinations` je već bio 3 i backend ga je provodio. Nedostajalo je
da kupac to zna PRIJE nego potroši zadnje: forma koja bez najave nestane nakon
trećeg unosa izgleda kao kvar.

Sada piše „Možete dodati još 2 odredišta", i to iz **backendova**
`remainingDestinations`, ne iz vlastitog brojanja — inače bi sučelje tvrdilo
jedno, a server radio drugo.

## Nauk iz ovog kruga: test koji je prolazio bez razloga

Prvi test za bravu na prognozama **prolazio je i kad sam bravu isključio.**
Provjeravao je ekran prije nego je model stigao. Ni brojanje poziva
`buildReportModel` nije pomoglo — poziv se dogodi prije nego se rezultat
iscrta.

Popravak: u test se uključi jedna sekcija koja s prognozama nema veze
(`expert_comment`) i čeka se ONA. Njezina pojava dokazuje da je model nacrtan —
tek tada odsutnost tablice prognoza nešto znači.

To je treći put u ovom planu da je „zeleni test s rupom" uhvaćen tek namjernim
kvarenjem koda. Pravilo 5 nije formalnost.

## 1. Najbliža stajališta u prodanom izvještaju — napravljeno

Izuzetak iz `report.purity.test.js` je **obrisan**; stajališta sada crtaju oba
ekrana, kao podsekcija „2.1 Najbliža stajališta javnog prijevoza", prije puta do
posla — prvo „ima li tramvaj", pa tek onda „koliko do posla".

Popravak nije bio prepisivanje tablice nego **premještanje izračuna**. Dok je
računala sama komponenta, stajališta je mogla imati samo stranica koja ima
sirove grupe iz `get-points` — dakle `/analiza`. Sada ih računa **snimka**
(`buildShareReportSnapshot.transitStops`), pa ih iz jednog izračuna dobivaju sva
četiri renderera: web izvještaj, `/analiza`, PDF i DOCX.

- `utils/transitStops.js` — razdvojeno na **jednu jezgru i dva ulaza**:
  `pickNearestStops` (poredak, sažimanje smjerova, rezanje) plus
  `selectTransitStops` (grupe iz `get-points`) i `selectTransitStopsFromEntries`
  (kante kategorija, put kojim ide snimka). Razlika smije biti samo u tome kako
  se dođe do retka, nikad u tome koji redak pobijedi — što test i drži: kad se
  makne sažimanje smjerova, padnu testovi OBA ulaza.
- `groupItemsFromPoints` sada nosi `columnNames`/`columnValues` sa stavkom.
  Bez toga bi kupčev izvještaj imao stajališta **bez imena**, a interni s
  imenima — ista adresa, dvije tablice.
- `TransitStops` je postao čisti prikaz (`stops`), kao i ostale komponente.

### Fixture koji je opet lagao

Prva verzija testa za novi ulaz pala je na „Stajalište" umjesto imena
kategorije. Funkcija je bila ispravna — fixture nije nosio
`categoryName`/`userFriendlyName` na STAVCI, a ondje ih slažu i `SearchBox` i
`groupItemsFromPoints`. Isti obrazac kao ranije s `columnValues` i s HTRS96
koordinatama: kad test padne, prvo provjeri je li fixture stvaran.
