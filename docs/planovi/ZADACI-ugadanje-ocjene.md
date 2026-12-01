# Zadaća: ekran za ugađanje ocjene (slajderi + karta)

**Za AI koji ovo preuzima.** Pisano 6. 9. 2026. **Backend je gotov i testiran —
tvoj je posao sučelje.** Sve tvrdnje o kodu su provjerene čitanjem i
pokretanjem; ako se broj retka ne poklapa, datoteka je mijenjana pa provjeri.

## ⚠ Trajno ograničenje

Kupčev link `https://app.mapzez.com/analiza#t=…` nosi **živi pristupni token**.
**Ne otvaraj ga** — svako pokretanje troši jednu plaćenu analizu.

## ⚠ Podjela posla

Konfiguraciju (`Categories`, `Configuration`) rješavaju vlasnik i drugi AI kroz
Manager i SQL. **Ti radiš kod.** Ako ti se učini da je popravak jedan redak u
konfiguraciji — javi, nemoj napraviti.

---

## Zatečeno stanje — provjereno pokretanjem 6. 9. 2026.

- `dotnet test` → **123/123 zeleno**
- `CI=true npx react-scripts test --watchAll=false` → **780/780 zeleno**
- `npx react-scripts build` → čist

### ⚠ ISPRAVAK STARIH PREDAJA: backend se MOŽE prevoditi

Sve dosadašnje predaje nose rečenicu *„dotnet build nije pokrenut — okruženje
nema pristup NuGetu."* **To više ne vrijedi.** Paketi su keširani; `dotnet build`
i `dotnet test` rade iz `backend/WebApplication1`. Ne prenosi tu tvrdnju dalje.

---

## Što je VEĆ napravljeno — ne radi ponovno

### 1. Preduvjet: spremanje kategorije više ne briše naziv

`ConfigurationRepository.ApplyCategoryUpdate:174` preslikava
`existing.UserFriendlyName = category.UserFriendlyName`, a `CategoryManager.js`
to polje nikad nije slao — pa je **svako spremanje kategorije brisalo kupcu
vidljiv hrvatski naziv na `null`**.

Popravljeno: polje je u stanju obrasca, u `handleEdit`, u oba ogranka payloada i
ima kontrolu („Naziv za kupca"). Tri testa u
`CategoryManager.penalizeAbsence.test.js`, dokazana mutacijom.

> **Pravilo koje iz toga slijedi, i vrijedi za tvoj ekran:** ako repozitorij
> polje PREPISUJE, obrazac ga mora SLATI — inače je spremanje brisanje. Ista
> datoteka nosi komentare o dva ranija slučaja (`NegativeImpactMaxDistanceKm`,
> `PenalizeAbsence`); ovo je bio treći.

### 2. Backend: privremeni parametri po kategoriji

`ScoreCalculationFromDataRequest` (`Controllers/ScoreController.cs:829`) je
dobio:

```csharp
public Dictionary<int, CategoryTuning>? CategoryOverrides { get; set; }
```

`CategoryTuning` (`ScoreController.cs:837`) nosi neobavezno:
`TotalScoreWeight`, `DistanceDecayFactorKm`, `TopNPois`,
`ReferenceAccessibilityA`, `NoPresentWeight`, `NegativeImpactMaxDistanceKm`,
`PenalizeAbsence`. **`null` znači „ne diraj, uzmi iz baze"** — šalje se samo ono
što je dirano.

Primjena: `ScienceScoreCalculator.ApplyTuning` (redak 366), pozvan odmah pri
učitavanju kategorija (redak 71). Sve nizvodno (`ResolveParams`,
`ScoreCategory`, `ComputeTotalScore`) čita kategoriju kao i inače i **ne zna da
override postoji** — nema druge grane koja bi se razišla s glavnom.

Pet testova u `DreamDwell.Tests/ScienceTuningOverrideTests.cs`, dvije mutacije
dokazane.

**Razlika prema postojećem `CategoryImportance`:** ono je MNOŽITELJ (0,1–10×) nad
težinom iz baze i ne dira ostale parametre. `CategoryOverrides` su APSOLUTNE
zamjene. Oba se smiju poslati zajedno; override ide prvi, množitelj nad
rezultatom. **Za tvoj ekran koristi `CategoryOverrides`** — množiteljem se oblik
krivulje ne može ugoditi, samo skalirati.

Usput popravljeno: `m > 0` → `m >= 0` u oba bodovatelja. Klizač ima `min="0"`, a
poslana nula je tiho padala na 1,0 — kategorija koju je operater htio ugasiti
ostajala je na punoj težini.

---

# TVOJ POSAO — ekran `ScoreTuner`

## Zašto postoji

Ugađanje je danas slijepo: težina se mijenja u modalu, pa se ide na `/map`,
klikne lokacija, ručno pokrene analiza i čeka **šest do sedam mrežnih poziva** —
sve za jednu brojku. Ne vidi se ono što je važno: **je li se poredak lokacija
popravio ili se sve samo pomaknulo.**

Odluke vlasnika (ne preispituj ih):

1. **Nacrt, pa „Primijeni"** — u bazu se piše tek na izričit klik.
2. **Više prikvačenih lokacija**, prera­čunavaju se sve odjednom.
3. **`DistanceWeight` i `CountSaturationK` se NE prikazuju** — kod ih ne čita
   (postoje samo u repozitoriju), pa bi bili gumbi koji ne rade.

---

## Korak 1 — izdvoji dohvat POI-ja iz `SearchBox`

`findTypedGenericPoints` (`SearchBox.js:223`) i `findTypedGenericPolygons`
(`SearchBox.js:308`) su danas zapetljani sa `setMarkers`/`addPolygonCallback` i
rade reprojekciju u sebi.

Izdvoji u **`src/utils/fetchLocationPois.js`**:

```js
fetchLocationPois(lat, lon, { buildingGeometry, signal } = {})
  → { pointGroups, polygonGroups }
```

- Tijelo zahtjeva je `{ Lat, Lon, BuildingGeometry? }`, zaglavlja iz
  `apiAuthHeaders()` (`utils/apiAuth.js`).
- **Reprojekcija (`proj4` HTRS96→EPSG:4326) ide u util**, ne u pozivatelja. Dvije
  kopije te transformacije su način na koji su točke jednom već završile na
  ekvatoru.
- Pusti `SearchBox` da zove isti util — jedan izvod, dva pozivatelja.

⚠ Ne mijenjaj oblik podataka koji `SearchBox` prosljeđuje dalje; `ScoreResults`
i `Details` ovise o njemu.

## Korak 2 — novi tab u Manageru

`Manager.js` (79 redaka) — tabovi su deklarativna lista `{ id, label, component }`
na retcima **28–45**. Dodaj `import` i jedan objekt:

```js
{ id: 'score-tuner', label: 'Ugađanje ocjene', component: ScoreTuner }
```

⚠ Za puni prostor karte `id` mora ući i u hardkodirano polje na **retku 71**
(`['price-map', 'hex-scores', 'poi-visualizer']`) — inače nema klase
`manager-content--map`.

## Korak 3 — karta

> ⚠ **NE koristi `AssetMapRefactored`.** Moj prvi plan je to predlagao i bio je
> kriv. Nijedan Manager tab ne montira internu kartu — `HexScoreExplorer` i
> `PoiVisualizer` koriste **`react-map-gl/maplibre` izravno**.
> `AssetMapRefactored` vuče desetke propova, unificirani click flow, klastere i
> solarni sloj; ovdje ti treba karta koja hvata klik.

Uzor: `HexScoreExplorer.js` — `BASEMAPS` (redak 8), `mapStyle` (104),
`<Map initialViewState={{ latitude: 45.815, longitude: 15.9819, zoom: 11 }}>`
(481–485), `onClick` (488).

Klik na kartu **dodaje prikvačenu lokaciju**, ne mijenja globalno stanje.

## Korak 4 — prikvačene lokacije

Stanje: `pins = [{ id, lat, lon, label, pois, baseScore, tunedScore, state }]`.

**⚠ POI-ji se dohvaćaju JEDNOM po prikvačenoj lokaciji.** Pomak klizača ne
mijenja koji su sadržaji u blizini, samo kako se boduju. Dohvat pri prikvačivanju
→ `pois` u stanju → svaki sljedeći izračun ide samo na `calculate-science`.

Po prikvačenoj lokaciji prikaži: naziv, **staru ocjenu**, **novu**, razliku sa
znakom, i **redni broj u poretku**. Poredak je ono što se ugađa — brojka bez
poretka ne kaže je li stvar bolja ili samo drukčija.

## Korak 5 — klizači

Ponovno upotrijebi obrazac iz `ScoreResults.js:1092–1145` i CSS
`ScoreResults.css:542–589` (`.score-importance-slider`, `::-webkit-slider-thumb`,
`::-moz-range-thumb`). Ne piši novi klizač.

| Kontrola | Polje | Raspon | Značenje uz klizač |
|---|---|---|---|
| Težina | `TotalScoreWeight` | 0–10, korak 0,5 | Koliko kategorija vrijedi u ukupnoj ocjeni |
| Doseg | `DistanceDecayFactorKm` | 0,1–3 km, korak 0,1 | Na toj udaljenosti sadržaj vrijedi ~37 % (`exp(-d/L)`) |
| Broj najbližih | `TopNPois` | 1–15, korak 1 | Koliko se najbližih sadržaja uopće broji |
| Strmina | `ReferenceAccessibilityA` | 0,5–8, korak 0,1 | Manje = stroža ocjena za slabu dostupnost |
| Kazna za odsutnost | `NoPresentWeight` | 0–1,5, korak 0,1 | 0 → ocjena ≈4,6; 1 → ≈2,4; 1,5 → ≈1,3 |
| Kažnjavaj odsutnost | `PenalizeAbsence` | kvačica | Bez nje kategorija bez sadržaja **ispada iz prosjeka** |
| Gornja granica dometa | `NegativeImpactMaxDistanceKm` | 0–3 km, korak 0,05 | ⚠ Unatoč nazivu vrijedi za **sve** kategorije, ne samo rizične |

- Svaki klizač pokazuje **staru vrijednost uz novu** — inače se ne vidi što je
  dirano.
- `IsNegative` prikaži kao oznaku, ne kao kontrolu. To je strukturna odluka, ne
  ugađanje.
- Kategorije s težinom 0 (Parking, Planiranje, Prostorni planovi, Nacionalni
  parkovi, Administrativne jedinice, Razno) prikaži odvojeno i prigušeno: one
  ipak ulaze u ocjenu s 0,1 zbog `Math.Max(0.1, …)` u agregaciji.

## Korak 6 — ponašanje

- Pomak klizača → **debounce 250 ms** → jedan `calculate-science` **po
  prikvačenoj lokaciji**, s `CategoryOverrides`.
  ⚠ `ScoreResults` danas **nema debounce uopće** (`categoryImportance` je u dep
  arrayu na retku 496, `onChange` na 1132 bez odgode) — to je jedan zahtjev po
  koraku povlačenja. Ne prepisuj taj obrazac.
- `AbortController` po lokaciji; zastarjeli odgovor se odbacuje.
- **Prisili `api` izvor** bez obzira na globalnu postavku. `hex` je precomputed i
  **ne reagira na težine** — `ScoreResults.js:1097–1101` to i piše korisniku.
  Poziv gradi `ConfigurationManagerService.calculateScoresFromData` (591–714) i
  grana po `getEffectiveScoringConfig().locationScoreSource`; za ovaj ekran
  zaobiđi granu ili joj proslijedi izričit izvor.
- Traka „nespremljeno: N kategorija" + **„Primijeni"** i **„Odbaci"**.

## Korak 7 — spremanje

`PUT ${API_BASE_URL}/category/{id}` (`CategoryController.cs:105`), samo za dirane
kategorije. Payload mora nositi **cijeli** objekt — backend preslikava polje po
polje, pa izostavljeno polje = obrisano polje.

⚠ **Uključi `userFriendlyName`.** Vidi „Preduvjet" gore. Ako ga izostaviš,
ponovno uvodiš kvar koji je upravo popravljen.

⚠ Tijelo mora sadržavati i `id` — `Update` odbija ako `id != category.Id`
(`CategoryController.cs:120–123`).

## Korak 8 — upozorenje nakon spremanja

`hex_scores` je precomputed. Nakon „Primijeni" ekran mora reći da `hex` put i
dalje vraća **stare** ocjene dok se ne pokrene ponovni izračun
(`backend/Scripts/hex_scores/`). Bez toga se `api` i `hex` tiho raziđu, a to je
kvar koji nitko ne primijeti dok kupac ne dobije dvije različite ocjene.

---

## Zamka koju sam platio, pa je zapisujem

Pisao sam backend test „uključena kazna za odsutnost spušta ocjenu" i **pao je**:
`bez: 2, sa: 2`. Kod je bio ispravan — **fixture je bio prerijedak.**

Kvaliteta je `1 - exp(-raw/15)`. Uz **jedan** POI po kategoriji ocjena je ~1,6, a
prosjek padne na ~1,3. Kazna za odsutnost daje 2,35 — dakle **iznad** tog
prosjeka, pa ju je uključivanje total **dizalo**.

Za tebe to znači dvoje:
1. Testovi ugađanja trebaju **gustu** scenu (10 bliskih sadržaja daje ~5,4).
2. Na samom ekranu: ako vlasnik ugađa nad rijetkom lokacijom, brojke će se
   ponašati suprotno očekivanju. Vrijedi to napisati u sučelju uz prikvačenu
   lokaciju sa slabim ocjenama.

---

## Testovi — svaki dokazan mutacijom, i u komentaru piše čime

- Pomak klizača šalje **`CategoryOverrides`**, ne `CategoryImportance`.
  *(Mutacija: pošalji `categoryImportance` — test padne.)*
- Dvije prikvačene lokacije → **dva** zahtjeva po pomaku, oba s **istim**
  overrideom.
- **Debounce**: tri brza pomaka daju **jedan** zahtjev po lokaciji.
  *(Mutacija: makni debounce — padne.)*
- POI-ji se dohvaćaju **jednom** po prikvačenoj lokaciji; pomak klizača ne
  pokreće `get-points`. *(Ovo je test koji čuva brzinu ekrana.)*
- „Primijeni" šalje **`userFriendlyName`** i **`id`** u payloadu.
  *(Mutacija: izostavi `userFriendlyName` — padne.)*
- „Primijeni" šalje **samo dirane** kategorije.
- „Odbaci" vraća sve klizače na vrijednosti iz baze.
- Ekran radi na `api` izvoru i kad je globalna postavka `hex`.
  *(Mutacija: pusti globalnu granu — padne.)*

Cijeli paket, uvijek oba:
```
CI=true npx react-scripts test --watchAll=false
npx react-scripts build
```
Nikad goli `npx jest` — Babel konfiguraciju drži CRA.

Backend se sada MOŽE provjeriti:
```
cd backend/WebApplication1 && dotnet test DreamDwell.Tests/DreamDwell.Tests.csproj
```

---

## Nasljeđena pravila

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Ovaj ekran je iznimka koju
   opravdava „nacrt": dok se ne klikne „Primijeni", ništa se ne mijenja ni za
   koga osim za tebe na ekranu.
2. **„Jedan model, više renderera."**
3. **„Prazno ≠ nepoznato."** `Number(null) === 0` je zamka koju je ovaj projekt
   platio pet puta.
4. **Test se mora dokazati mutacijom**, i u komentaru mora pisati čime.
   ⚠ Kod `useMemo`/`useEffect` mutacija mora obuhvatiti **i listu ovisnosti** —
   izmjena samo tijela ne obori test ako se memo nikad ne preračuna. Ta je zamka
   već jednom propustila pokvaren kod kroz zeleni test.
5. **Ne piši novi helper prije nego provjeriš postoji li** (`grep` po `utils/`).
   Konkretno ovdje već postoje: klizač i njegov CSS, `calculateScoresFromData`,
   `formatNearestDistanceKm`, `getScoreCategoryDisplayName`, `apiAuthHeaders`.
6. **Zeleni testovi nisu dokaz.** Otvori Manager i ugodi nešto stvarno prije nego
   javiš da je gotovo.

## Kako znati da je gotovo

- Klik po karti dodaje lokaciju i pokazuje joj ocjenu.
- Pomak klizača mijenja ocjene **svih** prikvačenih lokacija odjednom, i vidi se
  mijenja li se **poredak**.
- Ništa se ne sprema dok se ne klikne „Primijeni".
- Nakon „Primijeni" nova analiza na `/map` daje istu ocjenu kao tuner.
- Kategorije nakon spremanja i dalje imaju hrvatske nazive.
