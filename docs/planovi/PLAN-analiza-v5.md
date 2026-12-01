# PLAN — /analiza v5: predaja sljedećem modelu

Ovo je nastavak `PLAN-analiza-v4.md`. **Pročitaj v4 prije ovoga** — ondje su
zapisani razlozi zbog kojih pojedine stvari izgledaju čudno, i tri zamke koje
su me već stajale vremena. Ovaj dokument NE ponavlja v4; nabraja samo ono što
je od tada napravljeno i ono što je ostalo.

---

## Stanje na dan predaje

Frontend: **530/530 testova, 32 suitea**, `npx react-scripts build` prolazi
(jedino upozorenje je otprije: source-map `@turf/jsts`).

Backend: prevodi se čisto (Core, Infrastructure, Business, DreamDwell).
**ALI — backend NIJE deployan.** Sve niže navedene backend izmjene stoje u
izvoru na disku i nisu u kontejneru. Dok se ne presloži, dio onoga što piše u
ovom planu kao „napravljeno" na produkciji ne postoji.

Pokretanje testova: `CI=true npx react-scripts test --watchAll=false`.
**Ne `npx jest`** — CRA drži Babel konfiguraciju, pa goli jest pada s 24
suitea na parse errorima koji nemaju veze s kodom.

Podaci o visinama zgrada (DGU 2022) su **uvezeni** (357.683 objekta), a **Z2 je
napisan i pod testovima**. Ostaje presložiti backend i pogledati `/analiza` —
dok se to ne napravi, endpoint u kontejneru ne postoji, lanac izvora to uhvati i
sve i dalje radi preko OpenStreetMapa. Ništa nije pokvareno, ali nijedna
izmjerena visina se još ne koristi.

---

# ŠTO JE NAPRAVLJENO OD v4

## 1. `TransitStops` u prodani izvještaj — riješeno

v4 je ovo ostavio kao odluku („dodavanje sekcije u dokument koji je netko već
platio"). Vlasnik je rekao neka se doda.

Napravljeno kroz **drugi ulaz u isti izračun**, ne kroz drugu funkciju:
`utils/transitStops.js` sada ima jednu jezgru (`pickNearestStops` — poredak,
sažimanje smjerova A/B, rezanje na `limit`) i dva adaptera nad njom:

- `selectTransitStops(pointGroups, …)` — kupčev put, grupe iz `get-points`,
  koordinate u HTRS96 pa se **reprojiciraju**;
- `selectTransitStopsFromEntries(categoryEntries, …)` — put snimke izvještaja,
  koordinate su već WGS84 (`reprojectedX/Y`) pa se **NE reprojiciraju**.

Dvostruka reprojekcija je greška koja je jednom poslala stajališta na ekvator;
udaljenosti su ispale u tisućama kilometara, a poredak je i dalje izgledao
ispravno. Ako ikad dodaješ treći ulaz, drži se istog pravila: adapter donosi
retke, jezgra bira.

`buildShareReportSnapshot` sada nosi `transitStops`, pa ista tablica ide i u
web izvještaj.

## 2. `multiZoneSummary` + `overlapRatio` — napravljeno na dva od četiri mjesta

v4 je zapisao da je `multiZoneSummary` **uvijek `null`** jer backend ne šalje
`overlapRatio`. To je sada popravljeno:

- `ConfigController` je omjer preklapanja **već računao** unutar
  `PolygonContainsLocation` i **bacao ga**. Sada se pridružuje svakom poligonu
  (`PolygonOverlapRatio`), a `PolygonGenericConfigTypedModel` ima
  `double? OverlapRatio`.
- `InfoLayers.js` prikazuje „Podjela po zonama: 60 % M1, 40 % Z1", i to na
  **oba** React ekrana (`/analiza` i `/report/:id`).

**Ovdje je ostala rupa i ona je stvarna — vidi zadatak Z1 niže.**

## 3. Prometne prognoze (`traffic_forecasts`) — napravljeno

Vlasnik je potvrdio da se sekcija naplaćuje dovoljno da pokrije TomTom.

Ključna odluka: **računa ih BACKEND, ne preglednik.** TomTom se plaća po
pozivu, pa je gornja granica troška ovako poznata unaprijed (3 odredišta ×
4 termina × 2 tipa dana × 2 smjera). `CustomerCommuteController` ima
`BuildCarSchedulesAsync` i vraća `null` (ne prazan niz) kad sekcija nije
plaćena — prazan niz bi se čitao kao „nema gužve".

`Customer:TrafficForecastSlots` u C# **mora ostati identičan** `OTP_TIME_SLOTS`
u JS-u. Postoji test koji uspoređuje ta dva popisa preko granice jezika
(`config/reportSections.gate.test.js`); ako ga slomiš, nisi slomio test nego
si napravio izvještaj u kojem vozni red i gužva govore o različitim satima.

## 4. Rate limit na `trip-plan` — napravljeno

Zasebna politika `CustomerRateLimit.TripPlanPolicyName`, **ne** dijeljena s
`commute`. Račun: 1 odredište = 16 poziva OTP-u; 3 odredišta = 48. Da dijele
brojač od 60/h, sljedeća analiza bi ostala bez putovanja.

## 5. Pet kupčevih endpointa bez rate limita — vlasnik je odlučio ostaviti

Popis je i dalje u `RATE_LIMIT_GAPS_KNOWN` u `reportSections.gate.test.js`.
Ne diraj ga bez nove odluke; popis nije zaborav nego evidencija.

## 6. C4 percentili — vlasnik je odlučio NE raditi

Obrazloženje vlasnika: ocjena već postoji, ne treba druga skala uz nju.
Sve tri opcije i zamka („ocjena 6,2" pokraj „bolje od 91 % lokacija" iz drugog
izračuna) opisane su u v4. **Ne pokušavaj ovo „dovršiti".**

## 7. „Prikaži link" je prestao lagati

Poruka je tvrdila JEDAN od tri moguća uzroka bez ijedne provjere — a za link
izdan minutu ranije bila je jednostavno neistinita, i slala vlasnika da izda
još neispravnih linkova. Sada su tri odvojena ishoda:

| kod | znači |
|---|---|
| `cipher_not_configured` | nema ključa; `reason` kaže koji točno od četiri razloga |
| `link_unavailable` | link je izdan prije nego je šifriranje uključeno |
| `key_rotated` | ključ je promijenjen, `storedKeyId` kaže kojim je šifriran |

Uz to: `GET defaults` vraća `linkDisplayEnabled` + `linkDisplayReason` (banner u
sučelju), a `Program.cs` na startu zapisuje je li šifra uključena.

**Nauk, i vrijedi šire od ovog slučaja:** poruka koja pogađa uzrok gora je od
poruke koja kaže „ne znam". Ova je koštala nekoliko krugova traženja greške na
krivom mjestu.

## 8. `showToClient` na kupčevoj karti

Interna karta je tu oznaku oduvijek poštovala, kupčeva nije — pa je operater
mogao maknuti sloj s karte, a on je i dalje stajao na `/analiza`. Filtar je u
`ReadOnlyMap` i ide **prije** `selectRelevantPolygonGroups` (koji dijeli s
izvještajem — izvještaj legitimno nabraja zone koje na karti nisu nacrtane).

Nije brava po sekcijama: `RequiresSection` briše retke na serveru, ovo samo ne
crta. Ocjena se i dalje računa nad svime.

## 9. Vrtuljak do kraja učitavanja

`CustomerResultScreen` čeka da se **svi** dohvati slegnu pa prikaže rezultat
odjednom. Prije je svaka sekcija ulazila čim njezin dohvat stigne: ocjena se
mijenjala pod prstom, a naslov „Javni prijevoz u blizini" je sekundu stajao nad
prazninom — što se čita kao nalaz („nema stajališta"), ne kao čekanje.

Mehanika: `feeds` mapa (`'loading'` → `'done'`) i izričit popis
`REQUIRED_FEEDS`. **Svaki ključ javlja `done` i kad se preskače** (sekcija nije
plaćena) — ono što se ne dohvaća ne smije se ni čekati.

Uz to ide tvrda granica `REVEAL_TIMEOUT_MS = 20000`. Razlog je konkretan: čim
netko doda novi dohvat i zaboravi ga prijaviti, plaćena analiza ostaje zauvijek
pod vrtuljkom — na kupčevu ekranu, ne u testu. Granica to pretvara u kašnjenje
umjesto u kvar. **Ako dodaješ dohvat, dodaj ga i u `REQUIRED_FEEDS`.**

Otkriveno **ostaje** otkriveno: model se pregrađuje i kasnije (novo odredište),
a vrtuljak preko već pročitanog teksta izgleda kao da se analiza ponavlja.

## 10. Podloge i kontrole na kupčevoj karti

Izbor podloge (Karta / Satelit / Reljef / Tamna) uzet iz **istog**
`BASEMAP_OPTIONS` koji hrani `/map` — prevode se samo natpisi. Podloga dodana
internoj karti sama se pojavi i ovdje; podloga bez hrvatskog prijevoda zadrži
izvorni natpis umjesto da nestane s izbornika.

`mapStyle` mora biti **stabilna referenca** (satelit i reljef su objekti stila,
ne URL-ovi). Nova referenca po renderu tjera maplibre na `setStyle()`, karta
trepće i ponovno slaže slojeve. Test to čuva.

Dodano i: zum s kompasom, cijeli zaslon, mjerilo. Sve je gledanje — granica je
i dalje **„ostaje li išta promijenjeno kad kupac ode"**, ne „ima li kontrola".

## 11. 3D okolina javlja ŠTO je pošlo po zlu

Vidi otvoreno pitanje **O1** niže — ovo je pola posla, ne cijeli.

---

# ŠTO JE OSTALO

## Z0 — narativ nad ocjenama („Najizrazitija strana je koncertna dvorana")

Vlasnikova prijava, i **prvi po redu**: rečenica koja kupcu izgleda neozbiljno u
dokumentu koji je platio. Uzrok NIJE ocjenjivanje — ocjena je točna — nego to
što narativni sloj bira kategoriju samo po visini ocjene, bez pojma o tome je li
kategorija uopće kriterij za kupnju stana.

**Puna analiza i plan: `PLAN-narativ-ocjene.md`.** Ondje je i nalaz da isti kvar
postoji u TRI kopije (`buildShareReportSnapshot`, PDF i DOCX generator), pa se
popravak u jednoj vidi na dva ekrana, a u dokumentima ne.

## Z1 — `multiZoneSummary` i `overlapPercent` ne postoje u DOCX-u ni PDF-u

**Ovo je jedini pravi paritetni kvar koji trenutno znam, i sam sam ga uveo.**

`buildShareReportSnapshot` računa dva polja koja rendereri ne prikazuju svi:

| polje | `/analiza` | `/report/:id` | DOCX | PDF |
|---|---|---|---|---|
| `multiZoneSummary` | ✅ | ✅ | ❌ | ❌ |
| `overlapPercent` (po stavci) | ❌ | ❌ | ❌ | ❌ |

Dakle: kupac na ekranu čita „Podjela po zonama: 60 % M1, 40 % Z1", a u
dokumentu koji je platio te rečenice nema. To je točno ona vrsta razlike zbog
koje cijeli `PLAN-analiza` postoji.

**Zadatak:** dodaj `multiZoneSummary` u `detailsDocxGenerator.js` i
`detailsPdfGenerator.js`, u sekciju „Informativni slojevi" (oba je već crtaju —
traži `informationLayers.title`). Za `overlapPercent` odluči: prikazati ga uz
naslov stavke na sva četiri mjesta, ili ga izbaciti iz modela. Polje koje nitko
ne prikazuje je dug, ne značajka.

**Zamka:** `report.purity.test.js` ima čuvara pariteta, ali on gleda **samo dva
React renderera**. DOCX i PDF nisu pod njim — zato ova rupa i postoji.

**DOPUNA nakon provjere:** nije riječ o jednom zaboravljenom polju. Generatori
**ne čitaju `snapshot.informationLayers` nego si sami iznova izvode sažimanje**
(`detailsDocxGenerator.js` ~1745, `detailsPdfGenerator.js` ~790), dok
`buildShareReportSnapshot` koristi `collapsePolygonInfoLayer` +
`formatMultiZoneSummary`. Dakle druga implementacija istog izvoda.

Zato: **prvo spoji izvod, pa tek onda dodaj polje.** Svako novo polje ubačeno u
obje kopije udvostručuje posao kasnijeg spajanja. Ako
imaš vremena, proširi čuvara na generatore; ako nemaš, barem upiši razliku u
komentar testa umjesto da šuti o njoj.

## Z2 — 3D scena iz naše baze, s OSM-om kao rezervom — NAPISANO

**Kod je gotov i pod testovima; čeka provjeru na produkciji.** Ostalo je samo
presložiti backend i pogledati `/analiza`.

Napravljeno: `GET /api/Buildings/heights-near`, entitet `BuildingHeight`,
`utils/buildingSources.js` (lanac baza → OSM), izvor zamrznut u snimku,
napomena ispod karte prati izvor, i sva tri pozivatelja prebačena
(`CustomerResultScreen`, `Details`, `map/SolarLayer`).

Provjereno nad 500 nasumičnih objekata iz pravog izvoza: svi prsteni zatvoreni,
prosječno 10,7 točaka (6,9 nakon pojednostavljenja), 300 zgrada = 53 KB snimke
prema granici od 260 KB — dakle proračun bajtova neće grristi, samo
`maxBuildings: 300`, a to se kupcu ionako ispisuje kao „+N izostavljeno".

Ispod je izvorna specifikacija; ostaje kao zapis zašto je što tako.

### Pravilo u jednoj rečenici

Za traženi krug oko lokacije **prvo pitaj našu bazu**. Ako ondje ima građevina —
uzmi njih i stani. Ako ih nema (nula redaka) ili upit padne — tek tada Overpass.

**Nikad oboje.** Ne spajaj izvore i ne dopunjuj jedan drugim: DGU tlocrti i OSM
tlocrti su dva odvojena mjerenja iste ulice i preklopili bi se u dvostruke
zgrade s dvije različite visine. Jedna scena, jedan izvor.

### Zašto uopće rezerva, kad imamo podatke

Jer DGU pokriva Zagreb, a proizvod se ne zove Zagreb. Prva adresa izvan pokrivenog
područja inače bi dobila praznu 3D sekciju — a to je danas jedina stvar koju
vlasnik prijavljuje (O1). Rezerva je zato dio funkcije, ne zakrpa.

### Backend

Novi `GET /api/Buildings/heights-near?lat=&lon=&radiusMeters=` u postojećem
`BuildingsController`. Kontroler već nosi `[RequiresSection("map_3d")]` i
`[RequiresAnalysis]`, pa akcija **ne smije** dodavati vlastite provjere prava —
naslijedi ih i ne piši drugu bravu.

Upit **prepiši iz postojećeg `GetNear`**, ne izmišljaj drugi: isti
`TransformService.CreateCircleHtrs96`, isti `Intersects(disk)`, isti
`OrderBy(Distance)`. Dvije verzije „što je u krugu" znače da `at-location` i
`heights-near` znaju ne naći istu zgradu.

Odgovor po građevini — **oblik mora biti onaj koji `buildSceneSnapshot` već
prima**, da postoji jedan gradilac scene, a ne dva:

| polje | izvor | napomena |
|---|---|---|
| `id` | `id` | |
| `ring` | `ST_Transform(geom, 4326)` | WGS84, vanjski prsten |
| `height` | `z_delta` | visina objekta u metrima |
| `baseElevationM` | `z_min` | apsolutna visina najniže točke; **treba za sjene na kosini, poslije** |
| `areaM2` | `ST_Area(geom)` | **ne** `s_area` — v. komentar u migraciji |
| `heightIsEstimated` | `false` | izmjereno, ne procijenjeno |

Potreban je i EF entitet `BuildingHeight` + `DbSet<BuildingHeight> BuildingHeights`
s `HasColumnType("geometry(MultiPolygon,3765)")`. Naziv `DbSet`-a se poklapa s
imenom tablice, pa `ToTable` ne treba.

**Rate limit:** `BuildingsController` je na popisu `RATE_LIMIT_GAPS_KNOWN`.
Upit je indeksiran i jeftin, ali ovo je novi kupčev endpoint — napravi istu
računicu kao za `trip-plan` i ili ga omeđi ili upiši odluku u popis. Ne ostavljaj
ga nespomenutog.

### Frontend

Novi `utils/buildingSources.js` s jednom funkcijom:

```js
fetchBuildingsForScene({ lat, lon, radiusM, fetchFromDb })
  → { buildings, source: 'dgu' | 'osm' }
```

`fetchFromDb` se **predaje kao argument**, kao `planTrip` u `buildOtpSchedules` —
tako funkcija ne zna ni za propusnicu ni za Keycloak i može je zvati i kupčeva
stranica i interni alat.

Zovu je **sva tri mjesta** koja danas zovu `fetchOsmBuildings`:
`CustomerResultScreen.js`, `Details.js` (zamrzavanje snimke) i
`map/SolarLayer.js` (interna karta). Ako `SolarLayer` ostane na Overpassu, ista
adresa dobiva jednu visinu na `/map`, a drugu na `/analiza` — točno ona vrsta
razlike zbog koje `report.purity.test.js` postoji.

### Izvor mora pisati na ekranu

`Report3DMap` danas bezuvjetno tvrdi *„Zgrade i visine … (OpenStreetMap)"*.
Čim izvor postane promjenjiv, ta rečenica je neistinita u polovici slučajeva —
a stoji u dokumentu koji je netko platio.

Zato `buildSceneSnapshot` upisuje `source` u snimku, a napomena se mijenja:

- `dgu` → „Visine izmjerene zračnim snimanjem (DGU, 2022)."
- `osm` → „Visine iz OpenStreetMapa; gdje ih nema, procijenjene iz broja katova."

**Zamka sa starim linkovima:** snimke izdane prije ove izmjene nemaju `source`.
Njima se **mora** pretpostaviti `'osm'` — jer to i jesu. Pretpostaviti `'dgu'`
ili „nepoznato" značilo bi promijeniti tvrdnju u već prodanom dokumentu.
`scene.v` je već tu za ovo; iskoristi ga.

### Poznato ograničenje koje treba zapisati, ne riješiti

Djelomična pokrivenost. Ako DGU pokriva pola kruga, baza vrati redke, rezerva se
ne aktivira, i scena tiho prikaže pola zgrada kao da su sve. Ne gradi detekciju
pokrivenosti sada — to je zaseban posao. Ali **napiši to u zaglavlje
`buildingSources.js`**, jer je to jedini tihi način na koji ova značajka može
lagati.

### Testovi (svaki dokazano pada kad popravak makneš)

1. Baza vrati zgrade → Overpass se **NE zove** (inače plaćamo oba puta).
2. Baza vrati prazno → Overpass se zove, scena se složi.
3. Baza padne (500/mreža) → Overpass se zove, scena se složi.
4. Oba prazna → `sceneState === 'empty'`, poruka „nema upisanih tlocrta".
5. `source` iz baze je `'dgu'`, iz Overpassa `'osm'`.
6. Snimka **bez** `source` (stari link) čita se kao `'osm'`.
7. Napomena ispod karte odgovara izvoru.

## Z3 — `FETCH_RADIUS_M = 250` je manji od stvarnih sjena

Otprije, iz `ROADMAP` 6a. Zimsko podne u Zagrebu daje sjenu ~3× visine zgrade;
za deveterokatnicu je to preko 80 m, za neboder 170 m — a susjedne visoke
zgrade izvan kruga od 250 m i dalje bacaju sjenu na lokaciju. Prikaz je zato
optimističan na način koji se ne vidi.

Nakon Z2 je povećanje jeftino nad bazom (indeksirani upit), ali skupo i lomljivo
nad Overpassom.

**Ne radi to u istom koraku kao Z2, i ne uzimaj različit radijus po izvoru.**
Različit radijus znači da ista adresa izgleda drukčije ovisno o tome tko je
odgovorio — a to je razlika koju nitko neće povezati s izvorom podataka.
Povećaj OBA, jednim brojem, tek kad izmjeriš koliko Overpass izdrži.

---

# ODLUKE I OTVORENA PITANJA

## O1 — 3D karta se ne vidi (vlasnikova prijava, NERIJEŠENO)

Vlasnik je javio: *„ne vidim 3d mape"*.

**Nisam našao grešku u kodu.** Provjereno: ključ sekcije (`map_3d`) je isti u
katalogu, u `CustomerResultScreen`, u `BuildingsController` i u odgovoru
`/customer/analysis`; `buildSceneSnapshot` vraća `null` samo kad zgrada nema;
`Report3DMap` vraća `null` samo kad je scena prazna, što se ne može poklopiti
sa stanjem `ready`; maplibre CSS je uvezen; kontejner ima visinu.

Ono što **jest** bio kvar: pad dohvata hvatao je goli `catch {}` i ispisivao
istu rečenicu kao „nema zgrada" — *„nisu dostupni za ovu lokaciju"*. Za pad
Overpassa je to bila **neistina** (podaci postoje, izvor je bio zauzet), pa je
vlasnik dobio krivu pouku, a mi nijedan trag u konzoli. Sada su to dvije
različite rečenice plus `console.warn` s pravom greškom.

**Prvi korak za tebe je dijagnoza, ne popravak.** Traži od vlasnika što vidi na
`/analiza`:

| što piše | uzrok |
|---|---|
| „…izvor je zauzet" | Overpass — vodi na Z2/D1 |
| „…nema upisanih tlocrta" | u krugu 250 m nema zgrada u OSM-u |
| **ni sekcije ni naslova „Okolina i sjene"** | `map_3d` nije uključen na tom tokenu — najvjerojatnije |

Ne kreći u popravak dok ne znaš koje od to troje. Sva tri traže različit posao.

## O2 — Sekcija `map_3d` na tokenima

Ako je O1 zapravo „sekcija nije uključena", vrijedi razmisliti treba li
Manager negdje pokazati **zašto** sekcije nema. Trenutno je izostanak potpuno
tih, i to je namjerno (v4: „bez poruke ‚nemate pristup', jer bi ona kupcu rekla
što postoji a on nema"). Ali to pravilo vrijedi za KUPCA — operater koji u
Manageru gleda vlastiti test-link zaslužuje znati.

**Odluka o proizvodu, ne zadatak.**

---

# D1 — Podaci o visinama: NABAVLJENI

Stajalo je u planu od v3 kao „najvrjednija stavka". Podatak je sada tu: DGU
multisenzorsko snimanje 2022, GeoJSON s tlocrtom i visinom po objektu.

Migracija `backend/Commands/create-building-heights.sql` je napisana i
**provjerena na pravom PostGIS-u** s uzorkom iz izvora. Radi tablicu
`"BuildingHeights"` (`geometry(MultiPolygon,3765)` + `z_delta`, `z_min`,
`z_max`, `s_area`, `volume`). Ima četiri samoprovjere i za svaku je dokazano da
puca: nema staging tablice; visine u krivim jedinicama (medijan izvan 1–100 m);
prazan rezultat unatoč punom stagingu; SRID nije 3765.

Ostatak posla je **Z2**.

## Uvoz — postupak (OSGeo4W Shell; baza je na localhostu)

```bat
set PGPASSWORD=<lozinka>

:: 1. što je u fajlu — ne dira bazu
ogrinfo -so -al "...\Proj\data\zgrade3d.geojson"

:: 2. probni uvoz 1000 objekata (dodaj -limit 1000 na naredbu iz koraka 3)

:: 3. uvoz u staging
ogr2ogr -f PostgreSQL "PG:host=localhost port=5432 dbname=DreamDwell user=postgres" "...\Proj\data\zgrade3d.geojson" -nln dgu_buildings_raw -overwrite -lco GEOMETRY_NAME=geom -lco FID=fid -lco SPATIAL_INDEX=NONE -nlt PROMOTE_TO_MULTI -dim XY -s_srs EPSG:4326 -t_srs EPSG:3765 --config PG_USE_COPY YES -gt 65536 -progress

:: 4. migracija
psql -h localhost -U postgres -d DreamDwell -v ON_ERROR_STOP=1 -f "...\Proj\backend\Commands\create-building-heights.sql"
```

Zašto baš te zastavice — svaka rješava konkretan problem, ne stil:

- **`-dim XY`** — koordinate u izvoru imaju treću vrijednost i ona je **svugdje
  0**. Bez ovoga dobiješ `geometry(PolygonZ,…)`, EF mapiranje na
  `geometry(MultiPolygon,3765)` ne sjedne, a visina ionako nije ondje nego u
  `Z_Delta`.
- **`-t_srs EPSG:3765`** — sve ostalo u bazi je HTRS96. Ostaviti 4326 znači
  reprojekciju u letu pri svakom `Intersects` i prostorni indeks koji ne radi.
  Provjereno da je pretvorba točna: 1249,8 m² u HTRS96 prema 1250,0 m² preko
  `geography` nad izvornim WGS84.
- **`-nlt PROMOTE_TO_MULTI`** — dio objekata je `Polygon`, dio `MultiPolygon`;
  bez ovoga stupac ispadne mješovit i EF ga ne može mapirati.
- **`--config PG_USE_COPY YES` + `-gt 65536`** — razlika između minuta i sati.
- **`SPATIAL_INDEX=NONE`** — staging se baca, indeks bi bio čisto trošenje
  vremena.

Staging tablica `dgu_buildings_raw` se briše **ručno**, tek nakon provjere
brojki. Automatski `DROP` bi značio da ponovno pokretanje migracije traži i
ponovni ogr2ogr uvoz.

## Što se time dobiva

- **Z2** — gasi jedinu vanjsku ovisnost na plaćenom ekranu;
- **Z3** — dopušta veći radijus bez straha od sporog dohvata;
- **O1** — najčešći uzrok „ne vidim 3D karte" nestaje;
- **točnost osunčanosti** — najjača stavka proizvoda, jedina brojka koju
  konkurencija ne prepisuje iz OSM-a.

Za usporedbu, ovako se visina dobiva **danas**: OSM tag `height`, pa
`building:levels × 3`, pa `est_height`, a ako ničega nema — **10 m fiksno**
(`DEFAULT_HEIGHT_M` u `utils/osmBuildings.js`). U Zagrebu velik dio zgrada nema
nijedan od tih tagova, dakle sjene crtamo od pretpostavljene trokatnice, bez
ijedne napomene čitatelju. Zato je i „izvor mora pisati na ekranu" iz Z2 dio
zadatka, a ne ukras.

## Tri stvari o samom podatku koje treba znati prije nego brojka dođe do kupca

1. **`z_delta` = `z_max − z_min`** je visina objekta i to je broj za ekstruziju.
2. **Na kosom terenu `z_delta` precjenjuje visinu** gledano s uzbrdne strane,
   jer je `z_min` najniža točka objekta. Za sjene je to na strani sigurnosti,
   pa se NE ispravlja.
3. **`SArea` NIJE tlocrtna površina** — provjereno: 3127,8 iz izvora prema
   1249,8 m² koliko daje `ST_Area(geom)`. To je 3D površina plašta. Za svaki
   filtar po veličini koristi `ST_Area(geom)`; `s_area` bi promašio 2,5×.

---

# TVRDA PRAVILA (iz v4, nepromijenjena)

1. **Migracije** — idempotentna `.sql` u `backend/Commands/`, kompletan SQL
   ispisan u chatu. Bez `EnsureCreated` i automatskih EF migracija.
2. **Jedan model, više renderera** — ako pišeš drugi izračun ocjene, teksta,
   cijene, relevantnosti ili vremena hoda, stao si na krivom mjestu. Izvuci u
   `src/components/report/` ili `src/utils/`, uvezi na SVA mjesta, obriši
   original. Nikad „kopiraj pa prilagodi".
3. **Brava prije otvaranja** — filtriraj, testiraj, pa otvori shemu.
4. **Ulaz ne bira kupac** — koordinate iz evidencije analize, ne iz tijela
   zahtjeva.
5. **Zeleni test s rupom gori je od nepostojećeg.** Za svaki novi test dokaži
   da pada kad popravak makneš, i **zapiši u komentar kako si to dokazao.**
6. **Pokretanje jednog testa nije provjera.** Uvijek cijeli suite, pa build.
7. **Prazno ≠ nepoznato.** Prazna tablica je TVRDNJA o lokaciji; kvar dohvata
   nije. Kupac inače čita naš kvar kao činjenicu o adresi.
8. **Ne montiraj `AssetMapRefactored` na `/analiza`**, ni pod kojim uvjetima.
   Razlog je u zaglavlju `ReadOnlyMap.js`.

## Tri zamke koje su me stvarno koštale — pročitaj ih

**Zeleni test koji ništa ne provjerava.** Test brave za `traffic_forecasts`
prolazio je i kad sam `can.traffic` nasilu postavio na `true`. Prvi popravak
(`toHaveBeenCalledTimes(2)`) pao je jer React spoji dvije gradnje modela; drugi
(gledanje `mock.calls`) jer se poziv dogodi prije rendera. Radi tek sidro na
nepovezanoj sekciji iz modela (`await screen.findByText(/Stručni komentar/i)`).
**Ovo je bio treći put da zeleni test s rupom uhvati samo namjerno lomljenje
koda.** Ne preskači to.

**Fixture koji laže uvjerljivije od koda.** Više puta: WGS84 brojevi u fixtureu
koji `pointGeometryToWgs84` reprojicira **kao metre** (točke odu na ekvator, a
poredak i dalje izgleda ispravan); `columnValues` krivog oblika; izostavljeni
`categoryName` na stavci, koji i `SearchBox` i `groupItemsFromPoints` uvijek
postave. Kad test padne — **prvo posumnjaj u fixture, pa tek onda u kod.**

**Mock cijelog modula kad ti treba jedna funkcija.**
`jest.mock('../utils/reportScene', () => ({ buildSceneSnapshot: … }))` uzeo je
i `sceneToBuildings`, koji treba `SunExposurePanel` — pa je test 3D karte pao
na poruci koja s 3D kartom nema veze. Koristi
`{ ...jest.requireActual(…), jednaFunkcija: jest.fn() }`.

---

# KAKO SE PROVJERAVA

**Frontend** (iz `Proj/Fronted/dream-dwell`):

```
npm install          # NE npm ci — package-lock je razišao s package.json, otprije
CI=true npx react-scripts test --watchAll=false
npx react-scripts build
```

Zadnje poznato stanje: **509/509, 31 suite**, build prolazi.

**Backend:** na razvojnom stroju nema `dotnet`; postupak prevođenja u sandboxu
opisan je u `PLAN-analiza-v2.md`.

---

# OPERATIVNO — na strani vlasnika, NIJE zadatak za model

1. **Presloži backend.** Sve backend izmjene iz ovog plana (rate limit na
   `trip-plan`, prometne prognoze, `OverlapRatio`, dijagnostika šifre) stoje u
   izvoru i **nisu u kontejneru**:
   `docker compose -f docker-compose.mapzez.yml up -d --build backend`
   (`docker compose restart` **ne** čita `.env` ponovno — mora `up -d`).
2. **Ključ šifre.** `CUSTOMER_TOKEN_CIPHER_KEY` (32 bajta, base64 — 44 znaka,
   završava na `=`; provjera: `base64 -d | wc -c` mora dati 32) i
   `CUSTOMER_TOKEN_CIPHER_KEY_ID` (npr. `k1`) u `Proj/.env`.
   **Ključ nikad ne ide kroz chat.** Nakon preslagivanja u logu backenda mora
   pisati „Šifra pristupnih linkova je uključena".
   Linkovi izdani dok je šifra bila isključena **nikad** neće moći prikazati
   URL — za njih treba izdati nove.
3. Provjeri je li `backend/Commands/add-customer-token-ciphertext.sql`
   pokrenut.
4. Obriši `Proj/_to_delete/`.
5. Za **O1**: otvori `/analiza` na tokenu s uključenim `map_3d` i javi koja od
   tri rečenice iz tablice u O1 se pojavi (ili da sekcije nema uopće).
6. **Uvezi visine zgrada** (D1) — postupak je ondje. Nakon migracije javi
   dvije brojke: koliko je redaka ušlo i koliki je medijan visine. Ako je
   medijan izvan 1–100 m, migracija će sama puknuti; ako je unutra, ali čudan
   (npr. 25 m), vrijedi pogledati prije nego se na tome gradi Z2.

---

# ŠTO NE RADITI

Ne dodavati AI tekst. Ne uljepšavati. Ne graditi samoposlužnu kupnju. Ne raditi
paritet radi pariteta — ako sekcija ne mijenja ničiju odluku o plaćanju, ide na
kraj reda.

I posebno: **ne „dovršavati" C4 percentile i ne dodavati karticu „Sažetak"**.
Oba su ispitana, oba imaju krivu premisu, obrazloženja su u v4. Model koji ih
pokuša napraviti bez tog konteksta potrošit će dan i pogoršati ekran.
