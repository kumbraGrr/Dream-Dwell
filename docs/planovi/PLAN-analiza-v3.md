# PLAN — /analiza v3: izvještaj kao web report, karta kao /map

Namijenjeno modelu koji nastavlja rad. Nastavak na `PLAN-analiza-v2.md` (blokovi
1 i 2 gotovi i provjereni, faza E gotova, karta i poligoni na karti gotovi).

**Prije prve izmjene pročitaj:** `AGENTS.md` (tvrda pravila), `AI_CONTEXT.md`
(arhitektura izvještaja, „jedan model, više renderera"), `PLAN-analiza-v2.md`
(stanje i dug), `ROADMAP-customer-portal.md` (povijest odluka).

---

## Odakle ovaj plan dolazi

Vlasnik je prvi put **otvorio kupčevu stranicu i pogledao je**. Ovo nisu ideje
nego nalazi s ekrana:

1. **Izokrone se ne vide.** Kod postoji, prikaz izostaje.
2. **Vide se SVE podloge, a to je pogrešno** — trebaju samo relevantne, i uz
   svaku mora pisati koja je.
3. Izvještaj na `/analiza` treba izgledati **kao web report** (`/report/:id`).
4. Karta treba izgledati **kao na `/map`**.
5. Nedostaje **javni prijevoz**.

Nalaz 2 nije kozmetika. Vidi BLOK B — isti problem je jednom već uništio
povjerenje u cijeli dokument, i rješenje već postoji u modelu.

---

## Redoslijed

```
A. izokrone — DIJAGNOZA         ← prvo, i to bez ijedne izmjene koda
B. relevantne podloge + legenda ← najveća šteta po povjerenje
C. paritet s web reportom
D. javni prijevoz
E. ostatak karte
```

A je prvi jer je jeftin i jer ne znaš uzrok. B je odmah drugi jer kupac koji
vidi sedam zona preko svoje zgrade prestaje vjerovati i brojkama.

---

## STANJE — 19.08., nakon prvog prolaza

| Blok | Stanje |
|---|---|
| A — izokrone | **dijagnostički popravak napravljen**, uzrok na živoj stranici još nije potvrđen |
| B — relevantne podloge + legenda | **napravljeno** (`utils/relevantPolygons.js`, zove ga i karta i izvještaj) |
| C — paritet s web reportom | **glavne sekcije napravljene** (v. STANJE 19.08. popodne) |
| D — javni prijevoz | **D1 i D2 napravljeni**, D3 je odluka |
| E — ostatak karte | nije počet |

`featuresToContours` sada broji odbačene značajke i vraća `failed` kad ih
nijedna ne preživi — dakle tihog gubitka iz A3 više nema. **Ali A1–A6 nad živom
stranicom nitko nije prošao**, pa se ne zna vidi li vlasnik izokrone sada.
To je prvo što treba napraviti.

### Što je pregled našao

**`relevantPolygons.js` se nije parsirao.** Višak `}` na retku 300. Rušio je
pet suiteova — vlastiti test tog modula, `ReadOnlyMap`, `buildShareReportSnapshot`,
`reportSync` i `App`. Napisano 13 KB koda, nijednom pokrenuto. Nakon jednog
znaka: 338/338.

**Testovi karte za poligone bili su zastarjeli, i to na opasan način.** Fixture
je bio 1,8 km od lokacije, a test je tvrdio da se MORA nacrtati — dakle
kodificirao je točno ono ponašanje na koje se vlasnik požalio. Zamijenjen s tri
slučaja (sadrži / u blizini / daleko) i dopunjen testom da daleka zona **ne**
izlazi. Fixture je usput imao izmišljen oblik `columnValues`; s backenda je
`List<string>`, pa je funkcija bila ispravna a test kriv.

Provjereno nakon popravaka: `npm run build` prolazi bez ijednog upozorenja u
dirnutim datotekama, **338/338 testova**, 25 suiteova.

### Pravilo koje se i dalje krši

Plan ima pravilo 6: *„Pokretanje jednog testa nije provjera."* Ovaj put nije
pokrenut ni jedan. Prije nego išta proglasiš gotovim: `CI=true npm test` nad
**svime**, pa `npm run build`.

---

## STANJE — 19.08. popodne, blokovi C, D1 i D2

Provjereno nad **svime**: `CI=true npm test` → **401/401**, 28 suiteova;
`npm run build` prolazi. Svaki novi test dokazano pada kad se popravak makne
(pravilo 5) — kako je dokazan, piše u komentaru testa.

### Blok C — što je preneseno na `/analiza`

Četiri sekcije izvučene su iz `SharedReportView` u zajedničke komponente i
uključene na kupčev ekran iza vlastitog ključa iz kataloga:

| Komponenta | Sekcija | Ključ |
|---|---|---|
| `ProsConsColumns` | Što to znači u praksi | `practice_meaning` |
| `AudienceFit` | Za koga je ova lokacija | `who_is_it_for` |
| `ZonePercentiles` | Pozicija u širem kontekstu | `wider_context` |
| `SourcesNote` | Izvori podataka | `sources` |

`SharedReportView` sada crta ISTE komponente — nije ostavljena kopija. To je
bio cijeli smisao: dvije verzije iste tablice već su jednom razišle kupčev
ekran od prodanog dokumenta.

`ZonePercentiles` se za sada uvijek sam sakrije: kupčeve ocjene
(`/customer/score`) nemaju percentile. Komponenta je ipak tu, jer je posao bio
u izvlačenju, a ne u podacima — kad backend počne slati percentile, sekcija
proradi bez ijedne izmjene prikaza.

**Ostaje u bloku C:** `zones_membership`, najbliže usluge, `parks_greenery`,
`info_layers`, sažetak.

### Blok D1 — najbliža stajališta

Bez ijedne izmjene backenda, kako plan i traži.

- `utils/transitStops.js` — izbor kategorija prijevoza (semantička oznaka
  `transport`, uz rezervni put po nazivu za stare konfiguracije), udaljenost,
  minute hoda i ime stajališta iz para `columnNames` × `columnValues`.
- `components/report/TransitStops.js` — tablica: stajalište, vrsta, zračna
  udaljenost, procjena hoda.
- `ReadOnlyMap` — stajališta su ZASEBAN sloj: fiksna boja izvan palete
  kategorija, vlastiti prekidač („Javni prijevoz"), crtaju se iznad ostalih
  sadržaja, klik otvara ime stajališta.

Dvije odluke koje ne treba mijenjati bez razloga:

1. **Minute hoda su `udaljenost / 80`** — doslovno prepisano iz
   `ConfigController.GetClosestServices`. Bolja pretpostavka samo ovdje
   značila bi da isto stajalište u prodanom izvještaju i na `/analiza` ima
   različit broj minuta.
2. **Karta ne pogađa što je prijevoz.** Skup `categoryId`-jeva joj se predaje
   (`transitCategoryIds`), i to samo kad je `public_transport` plaćen — inače
   bi ugašena sekcija dobila istaknut sloj na karti, a tablicu ne bi imala.

Usput popravljeno: `categoryEntryLooksTransport` očekuje oblik
`{ category, items }` iz internog izvještaja, a `get-points` šalje
`categoryName` / `userFriendlyName` / `pointGenericModel`. Bez prijevoda
(`groupAsCategoryEntry`) rezervni put po nazivu NIKAD ne bi našao ime i stara
konfiguracija bez semantičkih oznaka tiho bi ostala bez javnog prijevoza.
Zajednička funkcija namjerno NIJE proširena — hrani i PDF i DOCX i snimku
izvještaja, pa bi izmjena ondje mijenjala već prodane dokumente.

### Blok D2 — vozni red prema odredištu

Kad kupac s plaćenim `commute_jobs` **i** `public_transport` upiše odredište, uz
auto i pješke dobiva i tablicu javnog prijevoza po dobu dana. Ista tablica,
ista komponenta i isti izračun kao u prodanom izvještaju.

- `utils/otpSchedules.js` — termini (08/16/20/00), izvod datuma iz termina, oba
  smjera, oba tipa dana. **Izvučeno doslovno iz `Details.js`**, koji sada zove
  ovo; ondje su te funkcije bile lokalne komponenti od nekoliko tisuća redaka,
  pa ih kupčeva stranica nije mogla pozvati.
- `utils/otpItineraries.js` — čitanje OTP odgovora (`getOtpPreferredAndRailOption`,
  `getOtpModeSummary`, `itineraryUsesRail`). Izašlo iz `detailsPdfGenerator.js`,
  gdje je bilo samo zato što je PDF bio prvi pozivatelj — posljedica je bila da
  svatko tko čita OTP odgovor povuče `jspdf` u snop. `detailsPdfGenerator` ih
  re-eksportira, pa nijedan postojeći pozivatelj nije dirnut.
- `components/report/TransitScheduleTable.js` — tablica izvučena iz
  `SharedReportView`; obje stranice sada crtaju NJU.
- `customerSession.fetchCustomerTripPlan` — `POST /otp2/trip-plan` s kupčevim
  zaglavljima. (Ruta je `api/otp2/trip-plan`, ne `/otp/trip-plan` kako je gore
  u planu pisalo.)

Tri odluke:

1. **Mrežni poziv se PREDAJE izračunu** (`planTrip`), pa `otpSchedules` ne zna
   ni za Keycloak ni za propusnicu — i testira se bez ijednog mocka mreže.
2. **Vozni red kreće TEK nakon što backend prihvati odredište.** Odbijeno
   odredište (nepoznata adresa, potrošena kvota) ne smije pokrenuti šesnaest
   upita OTP-u.
3. **Prazna tablica ≠ tablica puna crtica.** Kad nijedan termin ne uspije,
   `buildOtpSchedules` vraća prazno i tablice nema — osam redaka „—" izgleda
   kao tvrdnja da javnog prijevoza nema, a znači da OTP nije odgovorio.

### Rupa koju D2 nije zatvorio, i točan popravak

`OpenTripPlannerController` nema `[EnableRateLimiting]`. Kroz sučelje to nije
iskoristivo — kupčeva stranica zove `trip-plan` samo za odredišta koja su prošla
`POST /customer/commute`, a ono troši mjesto iz `Customer:MaxCommuteDestinations`
— ali tko endpoint zove izravno, nije omeđen ničim. Rupa je postojala i prije
D2; D2 ju je samo učinio vidljivom.

Popravak je jedan atribut, uz politiku koja već postoji i već je registrirana u
`Program.cs`:

```csharp
// Controllers/OpenTripPlannerController.cs
using Microsoft.AspNetCore.RateLimiting;
using DreamDwell.Services.Customer;

[EnableRateLimiting(CustomerRateLimit.CommutePolicyName)]   // uz postojeće atribute
public class OpenTripPlannerController : ControllerBase
```

**Prije nego se to primijeni, provjeri brojku:** jedno odredište je 16 poziva
`trip-plan`. Uz `CommutesPerHour = 60` i zajednički brojač s `/customer/commute`
to je ~3 odredišta na sat, što je blizu `MaxCommuteDestinations`, ali ovisi o
konfiguraciji. Ako se pokaže pretijesno, ispravan potez je ZASEBNA politika
(`CustomerTripPlan`), ne dizanje `CommutesPerHour` — jer taj brojač štiti
TomTomov račun, a ovaj štiti vlastiti OTP.

**Sljedeće: D3** je i dalje odluka, ne zadatak (polasci sa stajališta bez
odredišta traže novi OTP upit). Prije njega ide ostatak bloka C i blok E.

---

# BLOK A — Izokrone se ne vide

## Ne popravljaj ništa dok ne znaš zašto

Lanac ima šest mjesta na kojima se izokrona može izgubiti, i **svako od njih
gubi tiho**. Prođi ih redom i zapiši gdje puca. Ako počneš mijenjati kod prije
ovoga, popravljat ćeš nasumično.

**A1. Je li sekcija uopće uključena tom tokenu?**
U DevTools → Network, odgovor na `POST /api/customer/analysis`. Sadrži li
`enabledSections` ključ `iso_maps`? Ako ne — nije kvar nego brava radi. Uključi
sekciju na tokenu (ili globalno u Manageru, tab „Izvještaj") i ponovi.

**A2. Vraća li backend podatke?**
`GET /api/Contours/pedestrian-contours?lat=…&lon=…` i `car-contours`. Očekuj
200. Ako je **403 `section_disabled`** → vrati se na A1. Ako je **403
`analysis_expired`** → propusnica traje 15 minuta, pokreni novu analizu. Ako je
**200 s praznim `features`** → problem je Valhalla, ne frontend.

**A3. Preživljavaju li značajke pretvorbu?**
`utils/customerSession.js#featuresToContours`. Ovdje je **najvjerojatniji tihi
gubitak**:

```js
const m = feat?.properties?.minutes;
const timeMinutes = typeof m === 'number' ? m : fallback[i];
if (!Array.isArray(coordinates) || timeMinutes == null) return;   // ← tiho ispada
```

Ako backend ne vrati `properties.minutes`, a značajki ima **više nego elemenata
u `PED_FALLBACK_MINUTES` / `CAR_FALLBACK_MINUTES`**, `fallback[i]` je
`undefined` i značajka nestaje bez traga. Provjeri u konzoli koliko značajki
uđe, a koliko izađe.

**A4. Je li stanje `ready`?**
`CustomerResultScreen`: `contoursState`. Ako je `omitted` → A1. Ako je `failed`
→ oba poziva pala, A2. Ako je `ready` a `contours.length === 0` → A3.

**A5. Stiže li do karte?**
`ReadOnlyMap` prima `showContours={can.isochrones && contoursState === 'ready'}`.
Oba uvjeta moraju biti istinita. Zatim filtar:

```js
.filter((c) => Array.isArray(c?.coordinates) && c.coordinates.length > 2)
```

Prsten s manje od tri točke ispada — i to je namjerno, ali provjeri da nije
pojeo sve.

**A6. Crta li se, ali nevidljivo?**
`components/map/ContourLayer.js` animira `reveal` od 0 preko
`requestAnimationFrame`. Dok je `reveal === 0`, `fill-opacity` je **0**. Ako
animacija iz nekog razloga ne krene (karta montirana u skrivenom spremniku,
`staggerIndex` prevelik), sloj postoji a ne vidi se. Provjeri u maplibre
inspektoru postoji li sloj `ro-contour-*` i koja mu je `fill-opacity`.

## Popravak koji radiš BEZ OBZIRA na nalaz

Neovisno o tome što je uzrok, A3 mora prestati gutati tiho:

- U `featuresToContours` prebroji koliko je značajki odbačeno i zašto.
- Ako su **sve** odbačene, `fetchCustomerContours` mora vratiti `{ failed: true }`,
  ne `{ data: [] }`. Prazan niz je tvrdnja („nema dosega"), a ovo je kvar.
- `CustomerResultScreen` za `contoursState === 'failed'` već ima poruku — dobit
  će je i ovaj slučaj.

**Test:** `customerSession.test.js` — značajka bez `properties.minutes` i bez
odgovarajućeg fallbacka daje `failed`, ne prazan uspjeh. Dokaži da pada kad
popravak makneš.

---

# BLOK B — Samo relevantne podloge, i uz svaku ime

## Zašto je ovo najhitnije

`ReadOnlyMap` danas crta **svaki poligon koji `get-polygons` vrati**. To je
točno greška koju je izvještaj već jednom napravio i iz koje je izvučena pouka —
citat iz `buildShareReportSnapshot.js`:

> *„the reference report put one building inside 7 settlements and a long list of
> planning zones, which is spatially impossible and destroyed trust in the rest
> of the document."*

Zgrada ne može biti u sedam naselja. Kupac koji to vidi ne pomisli „prikaz je
nespretan" nego „ovi ne znaju što rade", i prestane vjerovati i cijeni i ocjeni.

## Pravilo se NE izmišlja — postoji u modelu

`utils/buildShareReportSnapshot.js` već ima sve:

| Što | Gdje | Pravilo |
|---|---|---|
| Sadrži li poligon lokaciju | `containsSearchedLocation` | osnovni filtar relevantnosti |
| „U blizini" | `ZONE_NEARBY_MAX_KM = 0.5` | udaljenost do RUBA poligona, 0 kad je unutra |
| Koliko ih smije biti | `resolveLayerKind` + `collapsePolygonInfoLayer` | naselje: **točno jedno**; namjena: više samo uz `AllowMultipleContaining`, s postotkom preklapanja |
| Planske zone | `planPolygons` + `planByTable` | samo one koje sadrže točku, sažete **po tablici** (po razini plana) |

**Izvuci taj izbor u čistu funkciju i zovi je iz oba mjesta.** Prijedlog:
`utils/relevantPolygons.js`, bez Reacta i bez dohvata, s testom. Onda je
`ReadOnlyMap` samo prikazuje.

Ako se uhvatiš da u karti pišeš vlastiti uvjet relevantnosti — stani. To je
druga definicija istog pojma, a dvije definicije znače da karta i tekst
izvještaja govore različito o istoj adresi.

## Što se crta

1. **Poligoni koji sadrže lokaciju** — uvijek, sažeti po gornjim pravilima.
2. **Poligoni bliži od 0,5 km** — tanjom linijom i slabijom ispunom, jer su
   kontekst, ne činjenica o adresi.
3. **Sve ostalo — ne.**

## Legenda mora imenovati podlogu

Zahtjev „treba info koja je koja podloga" je obavezan dio, ne dodatak. Za svaku
nacrtanu podlogu:

- **naziv**: `userFriendlyName || categoryName || tableName` (tim redom —
  `tableName` je zadnja linija obrane i ne smije biti ono što kupac čita);
- **odnos prema lokaciji**: „lokacija je unutar" / „150 m";
- **boja**, ista koja je na karti.

Klik na poligon otvara isti naziv (`ReadOnlyMap` već ima popup za točke —
proširi ga na poligone preko `interactiveLayerIds`).

**Kriterij:** na adresi u Zagrebu karta pokazuje najviše nekoliko podloga, svaka
ima ime u legendi, i **nijedna zgrada nije u dva naselja**.

**Test:** `relevantPolygons.test.js` — ulaz s tri preklapajuća naselja daje
jedno; dvije namjene s `AllowMultipleContaining` daju obje; poligon na 2 km
ispada. Dokaži da pada bez filtra.

---

# BLOK C — Izvještaj kao web report

Cilj: ono što kupac vidi na `/analiza` je isto što piše u `/report/:id`, u istom
redoslijedu i s istim tekstom. Faza E je dala komponente; sad ide sadržaj.

Popis sekcija `SharedReportView`-a i stanje na `/analiza`:

| Sekcija web reporta | Ključ | Na `/analiza` |
|---|---|---|
| Sažetak analize | — | **nema** |
| 1.1 Prostor pješice i automobilom | `iso_maps` | BLOK A |
| 1.2 Važni objekti u 15 min hoda | `objects_in_reach` | djelomično (tablica) |
| Najbliže javne usluge | `objects_in_reach` | **nema** |
| 1.4 Pokrivenost parkovima i drvećem | `parks_greenery` | **nema** |
| 1.5 Teritorijalna pripadnost i rizici | `zones_membership` | **nema** — vidi BLOK B |
| 1.6 Buka | `noise` | ✅ |
| 1.7 Informativni slojevi | `info_layers` | **nema** |
| 2. Prometna povezanost | `public_transport` | BLOK D |
| 3. Tržišna procjena | `market_prices` | ✅ |
| 4. Zaključak, SWOT, profili | više ključeva | ✅ |
| Pozicija u širem kontekstu | `wider_context` | **nema** |
| Što to znači u praksi | `practice_meaning` | **nema** |
| 15-minutna četvrt | `walkability_15min` | ✅ |
| Okolina u 3D | `map_3d` | ✅ |
| Za koga je ova lokacija | `who_is_it_for` | **nema** |
| Usporedba lokacija | `location_comparison` | ✅ |
| 5. Izvori podataka | `sources` | **nema** |

**Najvrjednije prvo, po ovom redu:** `sources` (najjeftinije, a jedino što
razlikuje tvoj izvještaj od teksta koji generira bilo koji AI — izvor i datum uz
svaku brojku), pa `zones_membership`, pa `wider_context` + `practice_meaning` +
`who_is_it_for` (sve troje već postoji u modelu, samo se ne renderira), pa
ostalo.

**Postupak za svaku:** izvuci iz `SharedReportView.js` u
`src/components/report/`, isti markup i `sr-*` klase, uvezi na oba mjesta,
zaključaj ključem u `can`, dopuni `CustomerResultScreen.test.js`. Točno kako je
rađena faza E.

**Zamka:** sve te sekcije već postoje u `model` objektu. Ako negdje počneš
računati vlastitu vrijednost umjesto da je pročitaš iz modela — stani i pitaj.

---

# BLOK D — Javni prijevoz

## Što postoji, i jedna dobra vijest

`OpenTripPlannerController` ima **jedan** endpoint: `POST /otp/trip-plan`, s
`[RequiresSection("public_transport", "commute_jobs")]` i kupčevom shemom.
`TripPlanRequest` nosi `FromLat/FromLon/ToLat/ToLon`.

Dobra vijest, i provjerena: `CustomerAnalysisGuard.ExtractCoordinates` u popisu
imena **ima `fromlat` i `fromlon`**, pa `RequiresAnalysis` ishodište stvarno
prikuje uz plaćenu lokaciju. Za razliku od `RoutingController` (lista) i
`ScoreController` (POI lista), ovdje rupe nema.

Odredište (`ToLat/ToLon`) nije ograničeno. OTP je vlastiti, pa nema troška po
pozivu kao TomTom — ali **broj odredišta po analizi ograniči isto kao
`Customer:MaxCommuteDestinations`**, da jedna propusnica ne postane besplatan
planer za cijeli grad.

## Tri koraka, po cijeni

**D1 — Najbliža stajališta (bez ijedne izmjene backenda).**
Stajališta već dolaze kroz `get-points` kao kategorije sa semantičkom oznakom
`transport`. Prikaži ih na karti u vlastitoj boji i u tablici: naziv, vrsta,
udaljenost zračno, procjena hoda. To je ono što kupac prvo želi znati i dobiva
se odmah.

**D2 — Vozni redovi prema odredištu (postoji, samo se ne prikazuje).**
Web report već crta `job.transitSchedules` (dan/sat × odlazak/povratak/linije).
Kupčev put do posla već postoji. Poveži ih: kad kupac unese odredište, uz auto i
pješke ponudi i javni prijevoz kroz `trip-plan`, i renderiraj **istom
komponentom** koju izvučeš iz `SharedReportView` (`DataTable`).

**D3 — Polasci sa stajališta bez odredišta.**
Ovo `trip-plan` ne može — traži odredište. Zahtijeva novi OTP put. **To je
odluka, ne zadatak**; ne radi je dok D1 i D2 ne stoje.

**Kriterij:** kupac s uključenim `public_transport` vidi najbliža stajališta i
koliko mu treba pješice do njih; s uključenim i `commute_jobs` dobiva i vozni
red prema svom odredištu.

---

# BLOK E — Ostatak karte

Nakon B, karta ima lokaciju, sadržaje, izokrone i relevantne zone. Za „kao na
`/map`" ostaje:

- **Prebacivanje slojeva** — ali samo prikaz, nikad podatak. Ako se doda,
  `ReadOnlyMap.test.js` mora i dalje prolaziti: nijedan handler osim `onLoad` i
  `onClick`.
- **Ikone umjesto krugova** za kategorije — `get-points` vraća `Image`. Ljepše,
  ali sporije; odgodi dok netko ne zatraži.
- **Osunčanost kao sloj** — čeka podatke o visinama (vidi niže).

**Ne montiraj `AssetMapRefactored` na `/analiza`, ni pod kojim uvjetima.**
Razlog je u zaglavlju `ReadOnlyMap.js`.

---

## Tvrda pravila

1. **Migracije** — idempotentna `.sql` u `backend/Commands/`, kompletan SQL
   ispisan u chatu. Bez `EnsureCreated` i automatskih EF migracija.
2. **Jedan model, više renderera** — ako pišeš drugi izračun ocjene, teksta,
   cijene ili **relevantnosti**, stao si na krivom mjestu.
3. **Brava prije otvaranja** — filtriraj, testiraj, pa otvori shemu. Nikad
   obrnuto.
4. **Ulaz ne bira kupac** — koordinate iz evidencije analize, ne iz tijela
   zahtjeva. `reportSections.gate.test.js` provodi to za liste koordinata i za
   POI liste; poštuj isto pravilo i za sve novo.
5. **Zeleni test s rupom gori je od nepostojećeg.** Za svaki novi test dokaži da
   pada kad popravak makneš, i zapiši u komentar da si to provjerio.
6. **Pokretanje jednog testa nije provjera.** Pet testova je nedavno prolazilo
   izdvojeno i padalo u punom suiteu. Uvijek `npm test` nad svime.

## Kako se ovo provjerava

Nema `dotnet` ni na razvojnom stroju; postupak prevođenja u sandboxu zapisan je
u `PLAN-analiza-v2.md`, odjeljak o stanju. Frontend: `npm run build` i
`CI=true npm test` (zadnje poznato stanje: build prolazi, **401/401**,
28 suiteova).

## Kriterij „gotovo"

- Izokrone se **vide** na `/analiza`, ili se glasno javi zašto ih nema.
- Nijedna zgrada nije prikazana u dvije podloge iste vrste, a svaka nacrtana
  podloga ima ime u legendi.
- Ista adresa daje isti tekst i iste brojke na `/report/:id` i na `/analiza`.
- Kupac s `public_transport` vidi stajališta i vrijeme hoda do njih.
- `/analiza` i dalje nema nijednu kontrolu koja mijenja podatke — dokazano
  testom koji nabraja gumbe.

## Što NE raditi

Ne dodavati AI tekst, ne uljepšavati, ne graditi samoposlužnu kupnju, ne raditi
paritet radi pariteta. Ako sekcija ne mijenja ničiju odluku o plaćanju, ide na
kraj reda.

Jedan posao izvan ovog plana ima veću vrijednost od svega u njemu: **vlastita
tablica zgrada s visinama iz DGU LiDAR-a (DMP − DMR)**. Ona istovremeno gasi
tehnički dug (`FETCH_RADIUS_M = 250` je manji od stvarnih sjena — `ROADMAP`
6a), uklanja ovisnost o javnom Overpassu, i popravlja točnost osunčanosti, koja
je najjača stavka cijelog proizvoda. Ako biraš između te tablice i još jedne
sekcije na ekranu — uzmi tablicu.
