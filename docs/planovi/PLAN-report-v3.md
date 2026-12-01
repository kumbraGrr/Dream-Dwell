# Plan popravaka izvještaja — v3

Izvor: analiza koda + stvarni JSON snapshota
`b25784f0-62f1-408a-958c-f11ef4141151` (Gospodska ulica 32, 4.8.2026.)

**Status: IMPLEMENTIRANO** (osim §15 — kriminal, blokiran do potvrde jedinice).

Sažetak izmjena na kraju dokumenta, §7.

---

## 0. Zašto se ovo dogodilo — jedan uzrok, mnogo simptoma

Postoje **tri odvojene implementacije izvještaja** i samo je jedna održavana:

| Generator | Stanje |
|---|---|
| `detailsDocxGenerator.js` | ✅ ima `AllowMultipleContaining`, `classifyEduItem`, `computeWalkability`, crime/potres ekstraktore |
| `detailsPdfGenerator.js` | ⚠️ djelomično (`allowMultipleContaining` da, ostalo ne) |
| `buildShareReportSnapshot.js` + `SharedReportView.js` | ❌ ne uvozi nijedan od tih modula |

Web-report koji si poslao ide kroz treću granu. `infoLayerCollapse.js` i
`educationClassifier.js` **postoje i implementirani su** — samo ih snapshot
builder nikad ne pozove.

**Odluka (dogovoreno): izvlačimo zajednički modul.** `reportContent.js` je već
započeti korak u tom smjeru; dovršavamo ga i sva tri generatora čitaju iz njega.

---

## 1. Blokeri — netočni podaci, ne kozmetika

### 1.1 Klizišta su prikazana obrnuto ⚠️ NAJVAŽNIJE

Isti dokument tvrdi dvije suprotne stvari:

```json
"environmentalRisks": [{"categoryName":"Klizišta","level":"Visok","score":10}]
"locationNotes": [{"note":"Područje nije označeno kao rizično zbog
                           mogućnosti klizišta ili odrona"}]
```

Uzrok: metoda bodovanja je `negative_inverse_decay` — **10 = daleko od
klizišta = dobro**. Snapshot to mapira kao `score >= 7 → "Visok"`.

📍 `buildShareReportSnapshot.js:640` — `environmentalRisks` mapiranje

Popravak: za kategorije s `isNegative === true` invertirati skalu, ili
koristiti `negativeImpactApplies` (u ovom slučaju `false` — rizik se ne
primjenjuje). Isto vrijedi za `cons`, gdje se „Klizišta (rizik) 10"
pojavljuje kao mana iako je zapravo prednost.

### 1.2 `zoneChecks` status je praktički uvijek „U blizini"

```js
const nearby = matching.length > 0;   // ← istinito čim sloj uopće postoji
```

📍 `buildShareReportSnapshot.js` — `buildZoneChecks()`

Zato piše „Nestabilna područja: U blizini" iako `locationNotes` u istom
dokumentu kaže da je lokacija van nestabilnog područja. Treba stvarna
udaljenost s pragom (prijedlog: `U blizini` samo ako je najbliži poligon
unutar 500 m, inače `Nije u blizini`).

### 1.3 Poligoni se broje kao sadržaji

`overview.totalItems = 695`. Unutra:

| Kategorija | Broj | Što je to zapravo |
|---|---|---|
| Planiranje i ograničenja | **516** | poligoni namjene |
| Šume | 12 | poligoni |
| Prirodne opasnosti | 18 | poligoni |
| Naselja | 7 | poligoni |
| Policijska područja | 3 | poligoni |
| Razno | 1 | poligon potresa |

Bez njih ostaje ~138 stvarnih točkastih POI-jeva. `pedestrianReach15Min`
tvrdi **340 šuma u 15 minuta hoda** — to su fragmenti poligona.

📍 `Details.js:1236` `groupItemsByCategory()` — poligoni ulaze u iste
kategorije kao točke
📍 `Details.js:1409` `calculateTotalItems()` — `+= configPolygons.length`

Pravilo: **sadržaji = samo `type === 'point'`.** Poligoni idu u 1.4
(pokrivenost) i 1.5 (pripadnost), nikad u zbroj.

### 1.4 Jedna zgrada u pet naselja / u masi planskih zona

`amenitiesByCategory` ima „Naselja: 7". Semantički je moguće samo jedno.

Rješenje već postoji i samo ga treba spojiti:
`collapsePolygonInfoLayer({ items, layerKind, addressSettlement })` iz
`infoLayerCollapse.js`.

- `layerKind: 'settlements'` → 1 poligon (match na adresu → najveći overlap → najbliži)
- `layerKind: 'landuse'` → više zona **samo** ako zgrada stvarno straddla,
  s postotkom (`70 % Stambena, 30 % Park`), prag overlapa 10 %
- `other` → 1 poligon

Backend već računa `OverlapRatio` (`Core/Geo/PolygonOverlap.cs`,
`MinimumOverlapRatio = 0.10`) — treba provjeriti stiže li do frontenda.

### 1.5 Cijene nema jer je tekst hardkodiran

```js
marketNote: 'Podaci o prosječnim cijenama nekretnina po četvrtima bit će
             dostupni u sljedećoj verziji sustava.'
```

📍 `buildShareReportSnapshot.js:664`

Podaci **postoje** (njuškalo scrape → `MarketPrice`: `PropertyType`,
`PricePerM2`, `ListingDate`, `Source`) i endpoint postoji
(`GET /api/MarketPrice/stats-by-settlement?propertyType=`).

Dvije stvari nedostaju:
1. Endpoint vraća `AvgPricePerM2` (aritmetička sredina). Treba **medijan** —
   `percentile_cont(0.5) WITHIN GROUP (ORDER BY "PricePerM2")`. Sredina je
   osjetljiva na penthouse outliere.
2. Snapshot ga ne zove.

Uz brojku **obavezno**: `tražena cijena` (ne ostvarena), broj oglasa,
razdoblje, raspon (P25–P75). Bez toga agent ne vjeruje brojci.

---

## 2. Struktura izvještaja

### 2.1 Naselje se ponavlja tri puta

| Gdje | Vrijednost |
|---|---|
| Naslovnica `cover.settlement` | `Stenjevec - sjever` |
| `zoneChecks` zadnji redak | `Naselje: Stenjevec - sjever` — **maknuti** |
| `locationNotes[0]` | `Administrativne jedinice: Lokacija pripada naselju` — **maknuti** |

- `zoneChecks` redak: `buildZoneChecks()`, zadnji `push`
- `locationNotes` redak: **konfiguracijski tekst**, briše se u Manageru
  (`Settlements` → `NoteWhenContainsLocation`), bez koda

### 2.2 Naslovnica ima krivu gradsku četvrt

```json
"cityDistrict": "Zagreb"
"settlement":   "Stenjevec - sjever"
"locationLabel": "…Mjesni odbor Stenjevec - sjever,
                  Gradska četvrt Podsused - Vrapče, Zagreb…"
```

Ispravna četvrt (**Podsused - Vrapče**) doslovno stoji u adresi iz baze, a
polje kaže „Zagreb". Uz to, „Stenjevec - sjever" je **mjesni odbor**, ne
naselje — polje je krivo nazvano.

Prijedlog: naslovnica prikazuje `Gradska četvrt` + `Mjesni odbor`, bez
izmišljenog „naselja".

### 2.3 Šume i travnate površine dva puta

| Gdje | Šume | Travnate |
|---|---|---|
| `amenitiesByCategory` | 12 | — |
| `greenCoverage` | 14,6 % | 5,7 % |
| `pedestrianReach15Min` | 340 | — |

Ostaje **samo `greenCoverage` u 1.4** (postotak pokrivenosti u 500 m). Iz
`amenitiesByCategory` i `pedestrianReach15Min` izlaze zajedno s ostalim
poligonima (§1.3).

---

## 3. Obrazovanje

Trenutno **jedan jedini bucket**:

```json
"education": {
  "summary": [{"category":"Osnovna škola","count":48}],
  "topByCategory": [{"category":"Osnovna škola","rows":[
    {"name":"OSNOVNA ŠKOLA DRAGUTINA TADIJANOVIĆA","distanceM":273},
    {"name":"KUĆICA","distanceM":289},          ← vrtić
    {"name":"OSNOVNA ŠKOLA STENJEVEC","distanceM":371},
    {"name":"VRAPČE","distanceM":398},          ← vrtić
    {"name":"VRAPČE","distanceM":556}           ← vrtić
  ]}]
}
```

Zasebne tablice (`Kindergarden`, `High_school`, `University`) **postoje u
bazi** — mapirane su na kategoriju „Osnovna škola".

**Zato je ovo primarno konfiguracijski popravak, ne kod:**

1. U Manageru: nove kategorije `Vrtići`, `Srednje škole`, `Fakulteti`,
   `Ostale obrazovne ustanove`
2. Premapirati konfiguracije tablica na te kategorije
3. Postaviti `semanticTags` (`education`, `walkability-edu`) da `categoryKeywordMatch`
   i dalje ih hvata

Kod treba samo:
- Spojiti `classifyEduItem` na snapshot (već radi u DOCX-u, `detailsDocxGenerator.js:1591`)
- `48` je previše za stvarni doseg — filtrirati na 500 m
- Title Case umjesto CAPS LOCK-a
- Nepoznati `school` → „Ostale obrazovne ustanove", nikad u „Osnovne škole"

---

## 4. Kriminal i potres — prazne vrijednosti

```json
{"note": "Stopa kriminala na području:"}   ← dvotočka, pa ništa
{"note": "Najveći intenzitet potresa"}     ← nema broja
```

**Uzrok nije bug nego dizajn:** `LocationNote` je **statični tekst iz
konfiguracije**, bez mehanizma za umetanje vrijednosti.

📍 `ConfigController.cs:398` i `:777`
```csharp
string? locationNote = containsSearchedLocation
    ? (entity.NoteWhenContainsLocation ?? category?.NoteWhenContainsLocation)
    : (entity.NoteWhenNotContainsLocation ?? category?.NoteWhenNotContainsLocation);
```

Vrijednosti **postoje** u `polygonGenericModel[].columnValues` — DOCX ih vadi
preko `extractCrimeFromPoliceAreas()` / potresnog ekstraktora u
`reportContent.js`. Web ih ne vadi.

Dvije opcije:

- **A (uže):** snapshot koristi iste ekstraktore kao DOCX. Brzo, ali svaki
  novi sloj traži novi ekstraktor.
- **B (šire, preporuka):** `LocationNote` dobiva podršku za placeholdere —
  `"Stopa kriminala na području: {crime_rate}"`. Rješava se u Manageru za
  bilo koji budući sloj, bez koda.

### ⚠️ Prije nego kriminal uopće uđe u izvještaj

MUP objavljuje kaznena djela **na 100 000 stanovnika** — to su četveroznamenkasti
brojevi, ne `60.8`. `60.8` je sumnjivo blizu MUP-ovoj **stopi razriješenosti
kaznenih djela** (RH je zadnjih godina u rasponu ~60–70 %).

**Ako je to razriješenost, skala je obrnuta — 60,8 je dobro, ne loše**, i
trenutna formulacija „srednje visok indeks kriminala" bi bila druga inverzija
istog tipa kao klizišta (§1.1).

Prijedlog prije bilo kakvog prikaza:
1. Izvući sve vrijednosti `crime_rate` po svim PU područjima iz baze
2. Usporediti raspon i redoslijed s MUP-ovim tablicama za tu godinu
3. Tek kad znamo jedinicu i razdoblje — prikazati, s izvorom i skalom

Do tada redak ostaje skriven (bolje ništa nego pogrešan predznak).

### Potres

`najveci_intenzitet_potresa_poligoni` je pod kategorijom **„Razno"** i
prikazuje se u „Informativnim slojevima". Premjestiti u **1.5**, uz
vrijednost `intenzitet` i točnu ljestvicu (**MSK-64** ili **EMS-98** — ne
„MSC", to ne postoji; provjeriti u izvornom sloju HGI-ja).

---

## 5. Redoslijed rada

**Faza 1 — netočni podaci** *(blokira slanje agencijama)*

1. Klizišta / inverzija negativnih kategorija (§1.1)
2. `zoneChecks` prag udaljenosti (§1.2)
3. Poligoni van zbroja sadržaja (§1.3)
4. Gradska četvrt na naslovnici (§2.2)

**Faza 2 — konfiguracija, bez koda** *(može paralelno)*

5. Obrisati `NoteWhenContainsLocation` na `Settlements` (§2.1)
6. Nove kategorije za obrazovanje + premapiranje tablica (§3)
7. Provjeriti `AllowMultipleContaining` po sloju (naselja `false`, namjena `true`)

**Faza 3 — zajednički modul**

8. Dovršiti `reportContent.js`; snapshot + PDF čitaju iz njega
9. Spojiti `collapsePolygonInfoLayer` i `classifyEduItem` (§1.4, §3)
10. Šume/travnate samo u 1.4 (§2.3)
11. Potres u 1.5 s ispravnom ljestvicom (§4)

**Faza 4 — cijena**

12. Medijan (`percentile_cont`) u `stats-by-settlement`
13. Izbor tipa nekretnine u UI
14. Prikaz: medijan €/m², broj oglasa, razdoblje, P25–P75, „tražena cijena"

**Blokirano do razjašnjenja**

15. Kriminal — čeka potvrdu jedinice i predznaka (§4)

---

## 6. Napomene

- Postojeći izvještaj je **spremljeni snapshot** (`scoreDataJson` u bazi) —
  neće se sam popraviti. Nakon implementacije treba generirati novi.
- Snapshot `version` je `"1.7"`; kad se struktura promijeni, podići na `1.8`
  i zadržati čitanje starih verzija u `SharedReportView`.
- `informationLayers`, `noiseSkb` i `closestServices` nisam mogao provjeriti —
  API odgovor je odrezan na 70 000 znakova prije tih polja. Treba pogledati
  direktno iz baze prije nego zaključimo išta o njima.
- Testovi iz commita `4efd5d4` (68 crvenih) pokrivaju točno §1.4, §3 i
  walkability — koristiti ih kao prihvatnu provjeru.

---

## 7. Što je napravljeno

### Novi zajednički moduli

| Datoteka | Uloga |
|---|---|
| `utils/educationBuckets.js` | klasifikacija obrazovanja + Title Case; koriste ga DOCX i web |
| `utils/marketPrices.js` | dohvat i formatiranje tržišne cijene (medijan, uzorak, razdoblje) |
| `utils/scoreCategoryFlags.js` *(prošireno)* | `riskLevelFromNegativeScore`, `negativeCategoryIsAConcern`, `negativeImpactApplies` |
| `utils/reportContent.js` *(prošireno)* | `CRIME_UNIT_VERIFIED`; DOCX više nema privatne kopije ekstraktora |

### Izmjene po nalazu

| Nalaz | Prije | Sada |
|---|---|---|
| Klizišta | „Visok", 10/10, u manama | „Nema utjecaja", izvan mana |
| Nestabilna područja | „U blizini" | „Nije u blizini" + udaljenost |
| Broj sadržaja | 695 | samo točkasti POI-jevi |
| Planiranje i ograničenja | 516 „sadržaja" | van zbroja |
| Šume | 12 + 340 + 14,6 % | samo 14,6 % u 1.4 |
| Gradska četvrt | „Zagreb" | „Podsused - Vrapče" |
| Naselje | 3 puta u dokumentu | samo na naslovnici, s točnom oznakom |
| Naselja (poligoni) | 7 istovremeno | 1 |
| Planske zone | sve odjednom | 1 po razini plana, ili više s postotkom preklapanja |
| Vrtići | u „Osnovna škola: 48" | „Vrtići: 2", „Osnovne škole: 2" |
| Srednje škole | nema ih nigdje | izrijekom: „u krugu od 500 m nema" |
| Nazivi ustanova | „OSNOVNA ŠKOLA STENJEVEC" | „Osnovna škola Stenjevec" |
| Potres | prazna oznaka u „Razno" | „VII" + opis, u 1.5 |
| Kriminal | „Stopa kriminala na području:" | skriveno (§4) |
| Cijena | „bit će u sljedećoj verziji" | medijan €/m² + uzorak + razdoblje + P25–P75 |

### Usput pronađeno i popravljeno

- **Inverzija rizika postojala je u sva tri generatora**, ne samo u web verziji.
  DOCX (2 mjesta + `riskNames`) i PDF (bojanje trake + tablica + `riskNames`)
  imali su isti obrnuti predznak.
- **`categoryEntryMatchesKeywords` nije postojao.** DOCX ga je pozivao u
  klasifikaciji obrazovanja, a `categoryKeywordMatch.js` ga nikad nije izvezao
  niti ga je DOCX uvezao — svaki obrazovni POI bez prepoznate tablice bacao bi
  `ReferenceError` i srušio izvoz u Word. Zamijenjeno s `entryHasAnySemanticTag`.

### Backend

`MarketPriceController.stats-by-settlement` sada vraća i
`MedianPricePerM2`, `P25PricePerM2`, `P75PricePerM2`, `FirstListingDate`,
`LastListingDate` (`PERCENTILE_CONT`). Prosjek je zadržan radi kompatibilnosti,
ali ga izvještaj više ne citira.

### Provjera

15 tvrdnji na izoliranim modulima + 22 tvrdnje na cijelom snapshot builderu,
pokrenute nad rekonstrukcijom stvarnih podataka iz reporta `b25784f0`
(7 naselja, 516 planskih poligona, KUĆICA/VRAPČE kao osnovne škole,
klizišta 10/`negativeImpactApplies=false`). Sve prolazi. Svih 11 izmijenjenih
datoteka parsira se ispravno.

Jest i `react-scripts build` nisu se mogli pokrenuti u ovom okruženju
(procesi ne prežive), pa **prije deploya treba pokrenuti puni build i test lokalno.**

### Preostalo

1. **Kriminal** — usporediti raspon `crime_rate` po svim PU područjima s MUP-ovim
   tablicama, pa postaviti `CRIME_UNIT_VERIFIED = true` (i ispraviti smjer skale
   ako se pokaže da je razriješenost).
2. **Konfiguracija u Manageru** — kategorije `Vrtići` / `Srednje škole` /
   `Fakulteti`, premapiranje tablica, `semanticTags`, te `AllowMultipleContaining`
   po sloju. Kod sada radi ispravno i bez toga, ali s ispravnom konfiguracijom
   radi bolje.
3. **Novi izvještaj** — postojeći je spremljeni snapshot i neće se sam popraviti.
