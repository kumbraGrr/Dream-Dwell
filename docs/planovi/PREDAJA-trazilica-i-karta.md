# Predaja: prijedlozi adresa + karta na `/analiza`

**Za AI koji preuzima usred posla.** Ovo se piše DOK posao traje, pa je dio
označen kao „u tijeku" možda već gotov — provjeri po datotekama, ne po ovom
tekstu. Zadnje ažuriranje: 31. 8. 2026.

---

## Što je korisnik tražio (doslovno)

> „vidi za pretragu da damo prijedloge u /analyse (i za posao) i malo kartu
> uredi po ugledu na /map. Ali moze biti i nesto ljepse ako imas prijedloge.
> Recimo neka default podloga bude reljef i malo preglednija mapa. Dodatno na
> mapi adresa unesena treba biti izrazenija. Tesko je zakljuciti u masi poi-ja.
> Dodatno se ne vide poligoni. Bilo bi dobro po kategorijama da se moze
> paliti/gasiti."

## Odluke koje je korisnik već donio (ne preispituj ih)

Pitao sam ga s tri opcije po pitanju; odabrao je:

1. **Podloga: svijetla + hillshade**, NE OpenTopoMap kao zadano.
   Obrazloženje koje je prihvatio: „Reljef" danas znači OpenTopoMap, čije su
   pločice volonterski servis bez licence pisane za komercijalni proizvod, a
   vizualno su bučne — što se bije sa zahtjevom „preglednija mapa". Zato:
   mirna svijetla podloga (Positron) + zasjenjenje terena ispod. „Reljef"
   ostaje kao izbor u prekidaču, samo nije zadan.
2. **Slojevi: po kategoriji, legenda klikabilna**, uz „sve/ništa". Postojeća
   četiri grupna prekidača ostaju iznad. NE grupiranje po sekcijama.
3. **Izvedba: sve implementira AI**, ne plan pa drugi.

## ⚠ Trajno ograničenje sesije

Kupčev link `https://app.mapzez.com/analiza#t=…` nosi **živi pristupni token**.
**Ne otvaraj ga i ne šalji trećim stranama.** Svako pokretanje `/analiza` troši
jednu plaćenu analizu tog kupca. Sav rad ide iz izvornog koda.

---

## Zatečeno stanje — provjereni nalazi, ne pretpostavke

Ovo sam čitao u kodu; brojevi redaka vrijede za verziju od 31. 8.

### Tražilice na `/analiza` (`components/CustomerAnalysis.js`)

- Dva polja, **oba obična `<input>` bez ikakvih prijedloga**: `#ca-address`
  (adresa analize, u `<form>`) i `#ca-gravitate` (odredište putovanja, izvan
  obrasca). Jedina pomoć je `autoComplete="street-address"` preglednika.
- `#ca-gravitate` se **ne šalje** u analizu; predaje se kao `initialDestination`
  ekranu rezultata, koji ga šalje na `/customer/commute`.

### ⚠ Ključni nalaz: kupac ne smije na postojeći geokoder

`Controllers/GeocodingController.cs:12` je `[Authorize]` **bez kupčeve sheme** —
traži Keycloak račun, kojeg kupac nema. `SearchBox` na `/map` ga zove jer je
ondje operater prijavljen. Zato prijedlozi na `/analiza` **traže novi endpoint**;
nije bilo dovoljno pozvati postojeći.

### Karta kod kupca (`components/report/ReadOnlyMap.js`)

Korisnikova percepcija i kod se razilaze na dva mjesta — provjeri prije nego
išta „popraviš":

| Tvrdnja | Stvarno stanje |
|---|---|
| „ne vide se poligoni" | **Poligoni SE crtaju** — `fill` + `line` sloj, retci 526–546. Problem je vidljivost i prava, ne nepostojanje. |
| „nema paljenja/gašenja" | **Postoje ČETIRI grupna prekidača** (retci 425–466): Sadržaji / Podloge / Javni prijevoz / Doseg. Nedostaje po-kategoriji. |
| — | Prekidač podloge **već postoji** (471–486), zadano `streets` (redak 106). |

Zašto poligoni izgledaju nevidljivo — tri kandidata, svi stvarni:

1. **`showPolygons={can.polygons}`** (`CustomerResultScreen.js:864`) —
   `polygon_coverage` je zasebno plaćena sekcija (`CustomerResultScreen.js:247`).
   Ako token nema tu sekciju, poligona **nema uopće**, i to je ispravno.
   ⚠ Provjeri OVO PRVO na konkretnom tokenu prije nego diraš crtanje.
2. **`fill-opacity` 0.07 za „nearby", 0.18 za „containing"** (redak 532), uz
   `line-width` 0.8/1.4 i `line-opacity` 0.45/0.75. Na svijetloj podlozi ispod
   mase POI krugova to je praktički nevidljivo.
3. `isDrawableForClient` (132): `showToClient !== false` — operaterska
   zastavica; i `selectRelevantPolygonGroups` koji zadržava samo „sadržavajuće"
   i „u blizini" (`ZONE_NEARBY_MAX_KM`).

Marker analizirane adrese (redci 582–584, CSS `report.css:241–248`):
`div.ro-map-pin`, 16 px, **`#2563eb`** — a to je **točno `CATEGORY_COLORS[0]`**
(redak 65). Dakle ista boja kao prva kategorija POI-ja, bez aureole, bez
natpisa, uz POI krugove od 5 px i tranzit od 6.5 px. Otud „teško je zaključiti
u masi POI-ja" — nalaz je točan i uzrok je konkretan.

---

## Napravljeno (provjeri postoji li na disku)

### Backend — GOTOVO

| Datoteka | Što |
|---|---|
| `Controllers/CustomerSuggestController.cs` **(nova)** | `GET /api/customer/suggest?q=` — kupčeva shema, vlastiti rate limit, keš 10 min, min 3 znaka, max 5 rezultata, max 120 znakova upita |
| `Services/Customer/CustomerRateLimit.cs` | `SuggestPolicyName` |
| `Services/Customer/CustomerAnalysisOptions.cs` | `SuggestionsPerHour = 300` |
| `Program.cs` | politika `CustomerSuggest`, particija po Id-u tokena |

Bitno i namjerno:

- **NEMA `[RequiresAnalysis]`** — propusnica postoji tek nakon pokretanja
  analize, a prijedlozi trebaju prije toga. **Prijedlog ne troši kvotu.**
- **NEMA `[RequiresSection]`** — tražilica je ulaz u proizvod, ne sekcija
  izvještaja.
- **Zaseban brojač**: dijeliti ga s analizama značilo bi da tipkanje troši ono
  što je kupac platio; dijeliti s odredištima da tražilica jede TomTomov račun.
- Promašaj se **ne kešira** — da pad geokodera ne zaključa prazan odgovor na 10
  minuta.

### Frontend — U TIJEKU

| Datoteka | Stanje |
|---|---|
| `utils/addressSuggestions.js` **(nova)** | gotovo: `fetchAddressSuggestions`, `shouldQuery`, `suggestionCacheKey`, `shortLabel`, `DEBOUNCE_MS=300`, `MIN_QUERY_LENGTH=3` |
| `components/AddressAutocomplete.js` **(nova)** | gotovo: prigušenje, `AbortController`, keš u sesiji, tipkovnica (↑↓/Enter/Esc), ARIA combobox |
| `components/CustomerAnalysis.js` | gotovo: oba polja zamijenjena komponentom |
| `CustomerAnalysis.css` | gotovo: `.addr-ac*`, popis s `z-index: 1200` iznad karte |
| `utils/addressSuggestions.test.js` **(nova)** | gotovo: 14 testova, tri dokazana mutacijom |
| `components/report/ReadOnlyMap.js` | gotovo: hillshade, poligoni, marker, prekidači po kategoriji |
| `components/report/report.css` | gotovo: `.ro-map-subject*`, `.ro-map-legend-*` |
| `components/report/ReadOnlyMap.test.js` | gotovo: +12 testova, četiri dokazana mutacijom |

---

## ⚠ NAPOMENA: dio ispod je IZVEDEN

Koraci 1–7 su odrađeni; ostavljeni su kao zapis odluka i zamki. Stanje na kraju:
**719/719 zeleno** (bilo 693), build čist. Ostaje samo ono pod „Nije provjereno".

### Nije provjereno (traži od korisnika)

- **Ništa od ovoga nije viđeno na stvarnom ekranu.** Testovi provjeravaju
  ugovor (koji sloj, koja boja, koji prekidač), ne izgled. Konkretno traži da
  se pogleda: guši li zasjenjenje krugove u gustom centru, i jesu li poligoni
  sad prejaki.
- **`dotnet build` / `dotnet test` nisu pokrenuti** — okruženje nema NuGet.
  Novi `CustomerSuggestController` nije preveden ni jednom.
- **Poligoni**: ako je uzrok bio `can.polygons` (neplaćena sekcija
  `polygon_coverage` na tom tokenu), pojačane prozirnosti neće promijeniti
  ništa — provjeri to prije nego dalje diraš crtanje.
- DEM pločice (`elevation-tiles-prod`) su vanjska ovisnost; ako padnu, karta
  radi bez zasjenjenja, ali to nitko ne prati.

## Kako je izvedeno — redom

### 1. CSS za padajući popis
`.addr-ac` (position: relative), `.addr-ac-list` (apsolutni popis ispod polja,
`z-index` iznad karte, sjena, `max-height` + `overflow-y`), `.addr-ac-item`,
`.is-active`. Ide u `CustomerAnalysis.css` (provjeri točan naziv).
⚠ Popis mora biti IZNAD karte — inače ga MapLibre canvas prekrije.

### 2. Podloga: svijetla + hillshade
- `components/map/MapConstants.js:62–83` drži `BASEMAP_OPTIONS`.
- Dodaj `raster-dem` izvor i `hillshade` sloj ISPOD oznaka; ako se koristi
  gotov DEM servis, provjeri licencu prije nego uđe u plaćeni proizvod — to je
  bio cijeli razlog zašto OpenTopoMap nije zadan.
- `DEFAULT_BASEMAP` (`ReadOnlyMap.js:106`) ostaje `streets`; hillshade se dodaje
  preko njega, ne umjesto.

### 3. Marker adrese mora dominirati
Ne diraj samo boju — `#2563eb` je isti kao `CATEGORY_COLORS[0]`, pa ga izbaci iz
palete ILI daj markeru oblik koji nijedan POI nema. Preporuka: veća kap/pin s
bijelom aureolom + tanki prsten (npr. 40 m) oko točke i trajni natpis adrese.
POI krugovi neka ostanu 5 px.

### 4. Poligoni vidljivi
- Podigni `fill-opacity` (npr. 0.18 → 0.28 za „containing", 0.07 → 0.14 za
  „nearby") i `line-width` (1.4 → 2, 0.8 → 1.2), zadrži razliku između razina.
- ⚠ Ne pretjeraj: poligoni su ISPOD POI-ja i pojačana ispuna lako proguta
  krugove. Provjeri na gustom centru.
- Ako je uzrok bio `can.polygons`, ovo neće ništa promijeniti — reci to
  korisniku umjesto da tražiš dalje.

### 5. Legenda kao prekidač po kategorijama
- Legenda već postoji (`ReadOnlyMap.js:604–625`) i **nijema je** — nema
  `onClick`. Stavke već nose kategoriju i boju.
- Dodaj `useState` skup ugašenih `categoryId`, filtriraj `poiFeatures` po njemu,
  i „sve/ništa".
- ⚠ Stavke legende su `<li>` — pretvori ih u `<button>` unutar `<li>`, ne
  `onClick` na `<li>`, zbog tipkovnice i čitača ekrana.
- ⚠ Grupni prekidač „Sadržaji" i po-kategorijski moraju se slagati: gašenje
  svih kategorija ne smije ostaviti grupni prekidač da tvrdi da je sloj upaljen.

### 6. Testovi — svaki dokazan mutacijom
Obavezno pokrij:
- `shouldQuery('  a  ')` je `false` (duljina po normalizaciji, ne sirova);
- `fetchAddressSuggestions` vraća `[]` na 500 i na `AbortError`;
- **koordinata 0,0 se ne odbacuje** kao „prazna" — `Number(null)===0` je zamka
  koju je ovaj projekt već platio pet puta; filtar mora gledati `Number.isFinite`;
- odabir prijedloga **ne poziva** `startCustomerAnalysis`;
- gašenje kategorije makne baš njezine točke s karte.

### 7. Zaključno
```
CI=true npx react-scripts test --watchAll=false
npx react-scripts build
```
Nikad goli `npx jest` — Babel drži CRA. Zatečeno prije ovog posla:
**693/693 zeleno, build čist.**

Backend `dotnet test` se u ovoj sesiji NE MOŽE pokrenuti (nema pristupa
NuGetu) — piše to u opisu commita i traži od korisnika da pokrene kod sebe.

---

## Nasljeđena pravila (vrijede i ovdje)

1. „Ocjenjuje se nad svime, prikazuje filtrirano." Prekidači na karti su
   PRIKAZ — ne smiju dirati ocjenu ni brojeve u tablici.
2. „Jedan model, više renderera." Ako novi podatak treba i izvještaju, ide u
   `buildShareReportSnapshot`, ne izvodi se triput.
3. „Prazno ≠ nepoznato."
4. **Test se mora dokazati** mutacijom, i u komentaru mora pisati čime.
5. **Novi stupac = migracija + snapshot.** (Ovaj posao ne dodaje stupce.)

## Otvoreno od ranije (ne zaboravi pri predaji korisniku)

- `set-scoring-target-state.sql` još čeka `COMMIT`.
- Izlazi upita 1 i 2 iz `audit-shared-tables.sql` nisu stigli.
- Obje migracije od 30. 8. treba pokrenuti
  (`backend/Commands/migracije-30-08-raw.sql`) — aplikacija se ne migrira sama.
- Odluka koje kategorije dobivaju `PenalizeAbsence = true` još nije donesena.
