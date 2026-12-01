# Zadaća: oblačići, razdvojeni doseg, slojevi kao popis

Za AI koji ovo preuzima. Tri zahtjeva, jedna datoteka u težištu
(`components/report/ReadOnlyMap.js`) — ali **rade se odvojeno i odvojeno
commitaju**, jer prvi je sadržaj, drugi je podatak, treći je preslagivanje
sučelja. Spojeni u jedan commit, prvi kvar u bilo kojem ruši sva tri.

Sve tvrdnje o kodu su provjerene čitanjem datoteka 31. 8. 2026. Ako se broj
retka ne poklapa, datoteka je u međuvremenu mijenjana — provjeri, pa tek onda
vjeruj ovom tekstu.

---

## Što je korisnik tražio (doslovno)

> „popravi popup-e. Ocajni su. Razdvoji prikaz pjesacke i auto dostupnosti.
> Takodjer kategorije prikazi u malo intuitivnijoj semi. Kao listu ili nesto"

## ⚠ Trajno ograničenje

Kupčev link `https://app.mapzez.com/analiza#t=…` nosi **živi pristupni token**.
**Ne otvaraj ga i ne šalji nikamo.** Svako pokretanje `/analiza` troši jednu
plaćenu analizu. Sve se radi iz izvornog koda.

## Nasljeđena pravila

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Prekidači i oblačići su
   PRIKAZ — ne smiju dirati ocjenu ni brojke u tablici.
2. **„Jedan model, više renderera."** Ako izvedeš novi podatak koji treba i
   izvještaju, ide u `buildShareReportSnapshot`, ne izvodi se triput.
3. **„Prazno ≠ nepoznato."**
4. **Test se mora dokazati** mutacijom, i u komentaru mora pisati čime.
5. **Frontend uvijek cijeli paket:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   Nikad goli `npx jest` — Babel konfiguraciju drži CRA.
6. Zatečeno: **719/719 zeleno**, build čist.

### 7. ⚠ NE PIŠI NOVI HELPER PRIJE NEGO PROVJERIŠ POSTOJI LI

Ovo pravilo je zapisano jer sam se **upravo na njemu spotaknuo** pripremajući
ovaj zadatak: napisao sam `utils/mapPointLabel.js` s vlastitim biračem imena i
vlastitim haversineom, pa otkrio da oba već postoje. Datoteka je obrisana.
Prije nego napišeš ijedan `formatX`/`pickX`/`distanceX`, `grep`-aj `utils/`.

Konkretno za ovaj zadatak, **sve tri stvari koje ti trebaju već postoje**:

| Trebaš | Postoji | Gdje |
|---|---|---|
| ime pojedine točke iz `columnNames`/`columnValues` | `stopNameFrom(group, point)` | `utils/transitStops.js` |
| udaljenost točka–točka | `haversineKm(lat1, lon1, lat2, lon2)` | `utils/geoDistance.js` |
| ispis udaljenosti („320 m", „1,20 km") | `formatNearestDistanceKm(km)` | `utils/locationScoreFormat.js` |

`stopNameFrom` se ne zove tako slučajno — nastao je za stajališta, ali radi nad
bilo kojim slojem: traži stupac čije ime sadrži naznaku imena, pa pada na prvu
upotrebljivu vrijednost. **Koristi ga za sve točke, ne samo za prijevoz.** Ako
ti se ime ne sviđa, preimenuj ga i popravi oba pozivatelja — ali nemoj napisati
drugi.

---

# ZADATAK 1 — Oblačići

## 1.1 Nalaz: oblačić ne kaže ništa što boja već ne kaže

`ReadOnlyMap.js` ~728–741, cijeli sadržaj oblačića:

```jsx
<span className="ro-map-popup">{popup.label}</span>
{popup.relation && <span className="ro-map-popup-relation"> · {popup.relation}</span>}
```

A `handleClick` (~490) puni `label` ovako:

```js
label: f.properties?.name || f.properties?.category || 'Sadržaj',
```

Sad pogledaj što točke UOPĆE nose. `poiFeatures` (~296):

```js
properties: { category, color }
```

**Nema `name`.** Dakle za svaki obični POI `f.properties?.name` je `undefined`
i oblačić ispiše naziv KATEGORIJE — „Dućani i svakodnevna opskrba". To je
jedina informacija u oblačiću, a kupac ju je već pročitao iz boje i legende.
Klik dakle ne daje ništa. Otud „očajni su".

Iznimka: `transitFeatures` (~323) **već** nosi `name: stopNameFrom(g, p)`. Zato
stajališta imaju smislen oblačić, a ostalo nema — nedosljednost koju kupac vidi
kao slučajnost.

CSS je isto siromašan (`report.css`, `.ro-map-popup`): `font-size` i
`font-weight`, ništa drugo. Nema strukture, nema razmaka, nema širine.

## 1.2 Što napraviti

**a) Točke moraju nositi ime i udaljenost.** U `poiFeatures` dodaj:

```js
properties: {
  category,
  color,
  name: stopNameFrom(g, p),                    // može biti null — v. niže
  distanceKm: haversineKm(location.lat, location.lon, c.lat, c.lon),
}
```

⚠ `name` smije ostati `null`. **Nemoj ga popuniti nazivom kategorije** — tada
oblačić ispiše istu riječ dvaput (naslov „Parkovi", ispod „Parkovi"). Prikaz
neka izostavi redak kojeg nema. Isti razlog zašto `formatCategoryCountAndNearestHr`
izostavlja klauzulu umjesto da napiše „najbliže —".

⚠ `distanceKm` računaj i za tranzit, radi dosljednosti — ondje već imaš `name`.

**b) Oblačić dobiva strukturu.** Tri retka, po važnosti:

```
● Konzum                     ← ime (podebljano); ako ga nema, ovaj redak otpada
  Dućani i svakodnevna opskrba ← kategorija (sitnije, prigušeno)
  zračno 320 m od adrese      ← udaljenost
```

Za poligon: ime + `relation` (već postoji), bez udaljenosti — poligon nema
jednu točku.

**c) ⚠ UDALJENOST MORA PISATI „ZRAČNO".** Na istoj karti stoje izokrone dosega
**pješice**. Gola brojka „320 m" uz njih se čita kao „toliko se hoda", a to je
uvijek manje od stvarnog puta — pogotovo preko pruge, rijeke ili ograde. Ovo
nije sitnica u formulaciji nego razlika između podatka i krive tvrdnje, u
proizvodu koji se plaća.

Koristi `formatNearestDistanceKm` da se ispis slaže s tablicom ocjena; ondje
gdje tablica piše „najbliže 320 m", oblačić ne smije pisati „0,32 km".

**d) CSS.** `.ro-map-popup` u `report.css`: `max-width` (~220 px), razmaci,
hijerarhija veličina, točka u boji kategorije uz ime. Provjeri i
`.maplibregl-popup-content` — zadani stil ima usku ispunu.

## 1.3 Testovi (svaki dokazan mutacijom)

- POI s imenom u `columnValues` → oblačić pokaže ime **i** kategoriju.
- POI bez imena → **samo** kategorija, bez praznog retka i bez ponovljene riječi.
- Udaljenost sadrži riječ „zračno". *(Mutacija: makni riječ — test padne. Ovo
  je jedini test koji čuva istinitost, ne izgled.)*
- 0 m se ne izostavlja kao lažna vrijednost — točka može biti na adresi.
  `Number(null) === 0` je zamka koju je ovaj projekt platio pet puta.
- Poligon i dalje pokazuje `relation`.

---

# ZADATAK 2 — Razdvojeni pješački i automobilski doseg

## 2.1 Nalaz

Jedan prekidač za oboje, `ReadOnlyMap.js` ~542–551:

```jsx
{showContours && contourData.length > 0 && (
  <button … aria-pressed={layerOn.contours} onClick={() => toggle('contours')}>
    Doseg pješice i autom
  </button>
)}
```

Podatak je **već razdvojen** — `ContourLayer.js:16–17`:

```js
const isPedestrian = contourData.type === 'pedestrian';
const isCar = contourData.type === 'car';
```

i `customerSession.js:324–338` dohvaća dva odvojena poziva pa ih spaja u jednu
listu. Dakle nema što razdvajati u podacima, samo u prikazu.

## 2.2 Što napraviti

- `layerOn.contours` → `layerOn.contoursWalk` i `layerOn.contoursCar`.
- Dva gumba: „Doseg pješice" i „Doseg autom". Svaki se prikazuje samo ako
  `contourData` sadrži taj tip — prekidač za doseg kojeg nema je obećanje koje
  puca na klik.
- Renderiraj filtrirano po tipu.

## 2.3 ⚠ Jedina prava zamka: kadar ne smije skakati

`maxBounds` (~442–461) i `handleLoad` (~467) računaju se **iz `contourData`**.
Ako filtriraš `contourData` po vidljivosti, gašenje automobilskog dosega
**suzi granice kretanja** i karta odjednom odbije pomicanje ondje gdje je
maloprije radilo. Izgleda kao kvar, a nastalo je iz „malog" prekidača.

Zato: `contourData` ostaje **svi** doseg, a uvedi zasebnu izvedenu vrijednost
(npr. `visibleContours`) koja se koristi **samo za crtanje**. Test:

> gašenje automobilskog dosega ne mijenja `maxBounds` proslijeđen karti

Mutacija koja ga obara: filtriraj `contourData` umjesto da uvedeš drugu
vrijednost.

## 2.4 Ostali testovi

- Oba prekidača postoje kad postoje oba tipa.
- Prekidač se ne nudi za tip kojeg nema.
- Gašenje pješačkog ostavlja automobilski nacrtan (i obrnuto).
- Legenda/opis prati stanje, bez proturječja.

---

# ZADATAK 3 — Kategorije kao popis

## 3.1 Nalaz: DVIJE kontrole koje se preklapaju

Danas na ekranu stoje odvojeno:

1. **Traka prekidača** (`ro-map-layers`, ~511–552) — četiri gumba: Sadržaji,
   Podloge, Javni prijevoz, Doseg.
2. **Legenda** (~692–780) — od jučer klikabilna po kategoriji, uz „Prikaži sve /
   Sakrij sve".

Dvije skupine prekidača na istom ekranu, s različitim izgledom, a rade istu
vrstu stvari. To je ono što korisnik zove neintuitivnim — i pošteno je reći da
je nastalo mojim jučerašnjim dodavanjem legende-prekidača **iznad** postojeće
trake, umjesto da sam ih spojio.

## 3.2 Što napraviti: JEDAN panel „Slojevi"

Vertikalni popis s natuknicama, jedan redak = jedan sloj:

```
Slojevi                                   [Prikaži sve] [Sakrij sve]
──────────────────────────────────────────────────────────────────
SADRŽAJI
  ☑ ●  Dućani i svakodnevna opskrba              12
  ☑ ●  Parkovi                                    3
  ☐ ●  Restorani i kafići                        24
JAVNI PRIJEVOZ
  ☑ ●  Stajališta                                 6
PODLOGE
  ☑ ▭  Črnomerec                        sadrži lokaciju
  ☑ ▭  Zona buke                        280 m
DOSEG
  ☑ ▬  Pješice
  ☐ ▬  Autom
```

- Redak je `<button>` (ili `<input type="checkbox">` + `<label>`), **nikad
  `onClick` na `<li>`** — tipkovnica i čitač ekrana.
- `aria-pressed` (ili `checked`) nosi stanje; boja teksta ne smije biti jedina
  razlika između upaljenog i ugašenog.
- Broj sadržaja desno, poravnat — to je pola razloga zašto se u popis gleda.
- **Ugašena kategorija OSTAJE u popisu.** Ako nestane, gašenje je nepovratno bez
  ponovnog učitavanja. Za to već postoji test — ne obriši ga pri preslagivanju.
- Naslovi sekcija se prikazuju samo ako sekcija ima redaka.

## 3.3 Što se NE smije izgubiti pri preslagivanju

Ovo je refaktor sučelja nad kodom koji je jučer dobio dvanaest testova. Prije
nego dirneš markup, pokreni `ReadOnlyMap.test.js` i zapamti broj. **Nijedan
postojeći test ne smije biti obrisan da bi novi markup prošao** — ako neki
padne, ili je našao pravu regresiju, ili se selektor promijenio i mijenja se
selektor, ne tvrdnja.

Posebno pripazi:

- „pravo i prikaz su dvije stvari": svugdje `showPolygons && layerOn.polygons`,
  nikad samo prekidač. Prekidač smije **sakriti** ono što kupac ionako smije
  vidjeti, nikad **otkriti** ono što ne smije. Ako pri preslagivanju negdje
  ostane goli `layerOn.x`, plaćena sekcija procuri.
- Javni prijevoz ima **jedan** prekidač (grupni). Ne daj mu i redak u
  „Sadržajima" — dva prekidača za istu stvar znače dva stanja koja se raziđu.
- „Prikaži sve / Sakrij sve" mora raditi nad **istim** skupom nad kojim rade
  pojedinačni prekidači (`toggleableIds`), inače „Sakrij sve" ostavi nešto na
  karti.

## 3.4 Razmještaj

Na širokom ekranu popis desno od karte, na uskom ispod nje. Karta je
`height={380}` iz `CustomerResultScreen`; popis od dvadeset redaka ispod nje
gura sve ostalo — daj mu `max-height` i vlastito klizanje.

---

# Redoslijed i završetak

1. **Zadatak 1** (oblačići) — najveća korist po retku koda, ne dira prekidače.
2. **Zadatak 2** (doseg) — mali, ali ima zamku s kadrom; napravi ga svjež.
3. **Zadatak 3** (popis) — refaktor sučelja, radi ga zadnji, kad su prva dva
   zelena i commitana. Tako pri padu znaš je li kriv sadržaj ili razmještaj.

Nakon svakog: cijeli paket + build, pa commit.

## Kako znati da je gotovo

- Klik na običan POI kaže **ime objekta**, ne naziv kategorije.
- Uz udaljenost stoji „zračno" — i to je jedina brojka koju oblačić tvrdi.
- Doseg pješice i doseg autom pale se odvojeno, a **granice kretanja se ne
  mijenjaju** pri gašenju.
- Na ekranu je **jedan** popis slojeva, ne dvije trake.
- Ugašena kategorija se može upaliti natrag bez ponovnog učitavanja.

I posljednje, jer se u ovom projektu dogodilo sedam puta: **zeleni testovi nisu
dokaz.** Testovi ovdje čuvaju ugovor — koji sloj, koje svojstvo, koji prekidač —
a ne izgled. Otvori stvarnu analizu i pogledaj kartu prije nego javiš da je
gotovo.

---

## Otvoreno od ranije (ne zaboravi pri predaji)

- Obje migracije od 30. 8. treba pokrenuti:
  `backend/Commands/migracije-30-08-raw.sql`. Aplikacija se **ne migrira sama**.
- `dotnet build` nije pokrenut otkad je dodan `CustomerSuggestController` —
  okruženje nema pristup NuGetu.
- `set-scoring-target-state.sql` još čeka `COMMIT`.
- Izlazi upita 1 i 2 iz `audit-shared-tables.sql` nisu stigli.
- Odluka koje kategorije dobivaju `PenalizeAbsence = true` nije donesena.
- Poligoni: ako se i dalje ne vide, provjeri **prvo** ima li token plaćenu
  sekciju `polygon_coverage` (`CustomerResultScreen.js:247`) — pojačane
  prozirnosti ondje ne mogu pomoći.
