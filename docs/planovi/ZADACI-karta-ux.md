# Zadaci: UX/UI kupčeve karte i stranice `/analiza`

**Za AI koji ovo preuzima.** Pregled je napravljen 5. 9. 2026. čitanjem koda —
nijedan nalaz nije procjena „izgleda loše", svaki ima datoteku i redak. Ako se
broj retka ne poklapa, datoteka je u međuvremenu mijenjana: provjeri, pa tek
onda vjeruj ovom tekstu.

## ⚠ Trajno ograničenje

Kupčev link `https://app.mapzez.com/analiza#t=…` nosi **živi pristupni token**.
**Ne otvaraj ga i ne šalji nikamo** — svako pokretanje troši jednu plaćenu
analizu. Sve se radi iz izvornog koda.

## Zatečeno stanje (provjereno)

- `CI=true npx react-scripts test --watchAll=false` → **761/761 zeleno**
- `npx react-scripts build` → čist
- Sva tri zadatka iz `PLAN-karta-oblacici-i-slojevi.md` su **izvedena**:
  oblačići nose ime / kategoriju / „zračno", doseg je razdvojen na pješice i
  autom (uz `visibleContours` odvojen od `contourData`, pa se `maxBounds` ne
  mijenja pri gašenju), a slojevi su jedan popis sa sekcijama umjesto dvije
  trake. **Ne radi ih ponovno.**
- **Svih pet zadataka opisanih niže je od 5. 9. IZVEDENO.** Nalazi su ostavljeni
  cijeli jer objašnjavaju ZAŠTO je nešto tako riješeno i što se pri diranju ne
  smije razbiti; što je točno napravljeno stoji pod „STANJE: SVIH PET ZADATAKA
  JE IZVEDENO".

## Konfiguracija — provjerena, ispravna

Provjereno je jer je `ShowToClient` filtar na frontendu bezvrijedan ako ga
backend ne šalje — takav kvar se ne vidi, sve ostalo izgleda ispravno.

| Zastavica | Šalje se kupcu? | Gdje |
|---|---|---|
| `ShowToClient` (točke) | **da** | `ConfigController.cs:442` |
| `ShowToClient` (poligoni) | **da** | `ConfigController.cs:845` |
| `SemanticTags` | **da**, na obje rute | `ConfigController.cs:439, 838` |
| `Color` grupe poligona | **da** | `ConfigController.cs:841` |
| Brava po sekcijama | **da**, na retcima | `_categoryFilter.FilterAsync` na kraju oba endpointa |

Frontend to i poštuje: `isDrawableForClient` (`ReadOnlyMap.js:207`) filtrira i
točke i poligone, javni prijevoz se prepoznaje po **semantičkoj oznaci**
(`categoryEntryLooksTransport`), ne po hrvatskom nazivu kategorije, a pravo i
prikaz su svugdje odvojeni (`showPolygons && layerOn.polygons`).

**Zaključak: konfiguracijski put je ispravan. Ne dira se.**

---

# ZADATAK 1 — Cijeli zaslon guta popis slojeva ⚠ najveći kvar

## Nalaz

`ReadOnlyMap.js:786` — `<FullscreenControl position="top-right" />` **bez
`containerId`**. Maplibre tada u cijeli zaslon šalje svoj vlastiti spremnik,
dakle sadržaj `.ro-map`. Popis slojeva `.ro-layers` je njegov **brat**, ne
dijete (`ReadOnlyMap.js:965`, oboje unutar `.ro-map-wrap`).

Posljedica: čim kupac uđe u cijeli zaslon, nestanu mu **svi prekidači slojeva,
legenda, boje i brojevi** — ostane karta s krugovima bez ijednog objašnjenja. A
cijeli zaslon je upravo ono mjesto gdje mu najviše trebaju: u okviru od 380 px
na mobitelu ne stane nijedna izokrona (to piše i u komentaru uz samu kontrolu).

Pilula podloge preživi, jer je unutar `.ro-map` (`ReadOnlyMap.js:723`). Nesklad
je time gori: podloga ostaje, slojevi nestanu.

## Što napraviti

Dvije mogućnosti, obje legitimne — odaberi jednu i obrazloži u commitu:

1. **`containerId` na `.ro-map-wrap`** — u cijeli zaslon ide i karta i popis.
   Traži `id` na omotaču i CSS za slučaj „omotač je cijeli zaslon": popis mora
   dobiti visinu, inače pojede pola ekrana.
2. **Popis kao plutajući panel unutar `.ro-map`** na uskim zaslonima. Veći
   zahvat, ali rješava i Zadatak 2.

⚠ Ne rješavaj skrivanjem gumba za cijeli zaslon — to je gubitak, ne popravak.

## Testovi

- `FullscreenControl` dobiva `containerId` koji odgovara `id` omotača.
  *(Mutacija: makni prop — test padne.)*
- Popis slojeva je i dalje u dokumentu kad je omotač u cijelom zaslonu.

---

# ZADATAK 2 — Popis slojeva na širokom zaslonu

## Nalaz

`PLAN-karta-oblacici-i-slojevi.md`, točka 3.4, tražio je: *„Na širokom ekranu
popis desno od karte, na uskom ispod nje."* Izvedena je **samo druga polovica**.

`report.css:573` — `.ro-layers` je uvijek ispod karte, uvijek s
`max-height: 340px` i vlastitim klizanjem. U cijeloj `report.css` postoji
**jedan** `@media` blok, i taj je za `prefers-reduced-motion` (`report.css:737`).
Prijelomne točke nema.

Posljedica na desktopu: karta visoka 380 px, ispod nje uski stupac s dvadeset
redaka koji se skrola, a s obje strane prazan prostor. Kupac gleda kartu i popis
naizmjence umjesto istovremeno — a popis nosi brojeve zbog kojih se u njega i
gleda.

## Što napraviti

- `@media (min-width: 900px)`: `.ro-map-wrap` u dva stupca (karta ~1fr, popis
  ~260–300 px), `max-height` popisa jednak visini karte.
- Ispod te širine ostaje današnje ponašanje — ne diraj ga.
- Razmisli i o visini karte: 380 px je mobilna mjera koja na 1600 px izgleda kao
  sličica. `height` je **već prop** (`ReadOnlyMap.js:235`), pa se mijenja u
  `CustomerResultScreen.js:846`, ne u komponenti.

## Testovi

CSS se ne dokazuje jedinicama. Dokaz je **snimka zaslona na obje širine**, u
opisu commita. Ne javljaj gotovo bez nje.

---

# ZADATAK 3 — Ime točke zna biti smeće, a stoji kao naslov oblačića

## Nalaz

`ReadOnlyMap.js:353` puni ime svake točke s `stopNameFrom(g, p)`. To je bilo
ispravno (pravilo 6: ne piši drugi birač imena). Ali `stopNameFrom`
(`utils/transitStops.js:78`) je pisan **za stajališta**: kad nijedan stupac ne
odgovara natuknicama `['naziv','name','ime','stajal','stop','station','stanic']`
(`transitStops.js:36`), pada na **prvu upotrebljivu vrijednost bilo kojeg
stupca**.

Za stajališta je to bezopasno. Za proizvoljan POI sloj prva vrijednost može biti
vrsta objekta, oznaka ili status — pa oblačić kupcu kao **podebljani naslov**
ponudi „javna zelena površina", „ostalo" ili „da". Odbacuju se samo čisti brojevi
i ostaci geometrije (`usableValue`, `transitStops.js:64`).

Ovo je nalaz o **riziku**, ne potvrđen kvar: koje stupce koji sloj nosi ovisi o
`ColumnDisplayNames` u konfiguraciji, a to nije pročitano iz baze.

## Što napraviti — prvo IZMJERI, pa odluči

1. Upit nad `Configuration`: `TableName`, `ColumnDisplayNames`, `CategoryId` za
   slojeve koji izlaze kupcu. Ispiši **prvi** stupac svakog sloja.
2. Tek onda odluči. Ako većina slojeva nema imenski stupac, rezervni put ne
   pomaže nego laže — bolje **nema imena** (oblačić tada pokaže samo kategoriju,
   što je već ispravno podržano i pokriveno testom) nego krivo ime.
3. Ako se popravlja: **ne piši drugi birač imena**. Ili proširi
   `NAME_COLUMN_HINTS`, ili dodaj `stopNameFrom`-u zastavicu „bez rezervnog
   puta" i uključi je na kupčevoj karti. Popravi oba pozivatelja.

⚠ Ovo je prije svega **konfiguracijsko** pitanje. Ako sloj ima imenski stupac pod
čudnim imenom, ispravak je **preimenovati stupac u Manageru**, ne dodati granu u
`.js`. Grana rješava jedan grad, redak u konfiguraciji rješava sve.

## Testovi

- Sloj bez imenskog stupca i s vrijednošću „da" u prvom stupcu → ime je `null`.
  *(Mutacija: vrati rezervni put — test padne.)*
- Stajališta i dalje dobiju ime (postojeći test ne smije pasti).

---

# ZADATAK 4 — Zasjenjenje terena visi o vanjskom servisu bez nadzora

## Nalaz

`ReadOnlyMap.js:117` — `TERRAIN_TILES` pokazuje na
`s3.amazonaws.com/elevation-tiles-prod`. Otvoreni podaci, bez ključa, i to je
bila svjesna odluka (OpenTopoMap je odbijen zbog licence). Ali:

- pločice se učitavaju na **svakoj** kupčevoj karti sa svijetlom ili tamnom
  podlogom (`HILLSHADE_ON`, `ReadOnlyMap.js:127`);
- ako servis padne ili uspori, karta radi bez zasjenjenja i **nitko to ne sazna**
  — zapisano kao otvoreno još u `PREDAJA-trazilica-i-karta.md`;
- u plaćenom proizvodu stoji ovisnost bez ugovora i bez mjerenja.

## Što napraviti

- URL u konfiguraciju (`REACT_APP_*` ili sloj konfiguracije), ne konstanta u
  komponenti — drugi grad i druga država trebaju drugi izvor ili nijedan. Ovo je
  izravno pravilo 2.1 iz `AI_CONTEXT.md`.
- Zabilježi neuspjeh učitavanja (maplibre `error` na izvoru) barem u konzolu, da
  se pad uopće vidi.
- Odluči i **zapiši**: je li zasjenjenje nužno ili ukras. Ako je ukras, pad ne
  treba ništa osim tišine — ali to mora biti odluka, ne slučaj.

---

# ZADATAK 5 — Kupčeva stranica je dvadeset kartica bez navigacije

## Nalaz

`CustomerResultScreen.js` slaže ~20 `<section className="crs-card">` u jedan
stupac (retci 817–1278). Nema sadržaja, sidara ni „natrag na vrh". Kupac koji
traži „koliko je do posla" skrola kroz sve.

Karta je namjerno druga po redu (odmah iza adrese) i to je dobra odluka — **ne
diraj redoslijed**. Nedostaje put do ostalog.

## Što napraviti

- Ljepljiv sadržaj (sidra na `h2`) ili barem gumb „na vrh".
- Naslovi već postoje kao `h2`; treba im `id` izveden iz **ključa sekcije**
  (`src/config/reportSections.js`), ne iz teksta naslova: tekst se mijenja u
  konfiguraciji, ključevi su stabilni.
- ⚠ Sadržaj se gradi iz **stvarno prikazanih** sekcija (`can.*`), nikad iz
  kataloga: stavka koja vodi na sekciju koju kupac nije platio je obećanje koje
  puca na klik.

---

## STANJE: PET ZADATAKA IZVEDENO, DVA NOVA OTVORENA (5. 9. 2026.)

`CI=true npx react-scripts test --watchAll=false` → **761/761 zeleno**
(zatečeno 733), `npx react-scripts build` → čist.

| Zadatak | Stanje | Gdje |
|---|---|---|
| 1 — cijeli zaslon guta popis slojeva | **gotovo** | `containerId={wrapId}` + `useId`, CSS `:fullscreen` |
| 2 — popis slojeva na širokom zaslonu | **gotovo** | `@media (min-width: 900px)` na kraju `report.css` |
| 3 — ime točke zna biti smeće | **gotovo** | `stopNameFrom(…, { strict: true })` na POI sloju |
| 4 — DEM bez konfiguracije i nadzora | **gotovo** | `config/terrainConfig.js`, `onError` na karti |
| 5 — stranica bez navigacije | **gotovo** | traka sadržaja u `CustomerResultScreen` |

### Što je ostalo za tebe

- **Ništa od ovoga nije viđeno na STVARNOJ analizi.** Raspored je provjeren na
  zasebnom ispitnom HTML-u s pravim CSS-om (mjere niže), ali kupčev link troši
  plaćenu analizu pa nije otvaran. Traži da se pogleda uživo.
- **Cijeli zaslon na širokom zaslonu nije viđen na ekranu.** Pregled ga ne da
  pokrenuti (traži gestu korisnika u nesandboxiranom okviru). Provjeren je
  posredno: sva su `:fullscreen` pravila u kaskadi, i ona iz media upita dolaze
  IZA osnovnih, pa na ≥900 px pobjeđuje rešetka.
- **`audit-poi-name-columns.sql` je pokrenut i RIJEŠEN (5. 9. 2026.):** 49 od 55
  slojeva ima imenski stupac, 6 nema, a nijedan od tih 6 nema ime pod krivim
  nazivom — sve su vrste i šifre. **Ne dira se ništa**; v. „Mjerenje" i „ODLUKA"
  uz Zadatak 3. Zadatak 3 je time zatvoren u cijelosti.
- **Iz tog mjerenja su izašla DVA nova zadatka**, oba nezapočeta:
  - **ZADATAK 6** — oblačić na slojevima bez imena; jedini koji traži izmjenu
    backenda (`TypeColumn` se ne šalje kupcu).
  - **ZADATAK 7** — popis slojeva sažima po natpisu, a crta i gasi po kategoriji.
    Nađen u izlazu upita 2: natpisi se ponavljaju („Javni sadržaji" pod DVIJE
    kategorije, „Bankomat ili banka" / „Pošte" / „Restorani i kafići" po dvaput).
    Mjerenje: `backend/Commands/audit-duplicate-layer-labels.sql`.
    ⚠ Provjeri je li to kvar KONFIGURACIJE prije nego dirneš prikaz.

  (Prva verzija upita pala je na `ERROR: function unaccent(...) does not exist`;
  proširenje je maknuto — `translate` umjesto `unaccent`, bez ijedne instalacije —
  i upit je prije slanja provjeren na praznom PostgreSQL 16 s lažnom shemom
  prepisanom iz EF snapshota.)
- `dotnet build` i dalje nije pokrenut (okruženje nema NuGet). Ništa u ovom
  prolazu ne dira backend kod; dodan je samo `audit-*.sql`.

---

## Detaljno — što je napravljeno i zašto

### Oblačići (prethodni prolaz)

1. **Gase se kad ono o čemu govore prestane biti nacrtano.** Klik na trgovinu pa
   gašenje te kategorije ostavljalo je oblačić da visi nad praznom kartom i
   dalje tvrdi „Konzum · 320 m". Vezano uz **pravo na prikaz** (`kind` +
   `categoryId` u značajki), ne uz pretragu popisa točaka. Nepoznata vrsta se
   namjerno **ne** gasi: oblačić koji nestane bez razloga je gori kvar.
2. **Sidro maknuto** — `anchor="bottom"` je isključivao maplibreovo automatsko
   biranje strane, pa je na karti od 380 px klik pri gornjem rubu davao odrezan
   pravokutnik. Uz `offset={14}`, da oblačić ne sjedne na svoju točku.
3. **`maxWidth="264px"`** — zadanih 240 px bilo je uže od `.ro-map-popup` (220)
   plus ispune (2×12).
4. **Escape zatvara.**
5. **Poligon nosi i ime sloja** („Črnomerec" / „Gradske četvrti"); kad su ime
   zone i ime sloja jednaki, drugi redak otpada.

### Zadatak 1 — cijeli zaslon (izveo prethodni AI)

`containerId={wrapId}` s `useId` (dvije karte na stranici ne targiraju jedna
drugoj omotač) + `.ro-map-wrap:fullscreen` pravila. Dva testa.

### Zadatak 3 — striktno imenovanje

`stopNameFrom` je dobio `{ strict }`; kupčeva karta ga na POI sloju zove
striktno, pa sloj bez imenskog stupca više ne dobiva „javna zelena površina"
kao podebljani naslov.

⚠ **Prethodni AI je ovo ostavio nasred dokazivanja mutacijom:** u `poiFeatures`
je stajalo `stopNameFrom(g, p), // MUTACIJA: strict maknut` i jedan je test bio
crven. Mutacija je vraćena.

⚠ **Prijevoz je vraćen na NEstriktno.** Bio je i on prebačen na striktno, a to
je kvar: `selectTransitStops` (tablica „Javni prijevoz u blizini" na istoj
stranici) zove nestriktno, pa bi stajalište sa stupcima `Šifra` / `Oznaka`
imalo ime u tablici, a na karti ne. Razlika u imenu iste stvari na istoj
stranici čita se kao kvar u podacima — i baš zbog nje se ime uopće čita
zajedničkom funkcijom. Asimetriju sada čuva test koji kartu uspoređuje s
`selectTransitStops`, a ne s prepisanim očekivanjem.

Uz to: `backend/Commands/audit-poi-name-columns.sql` — koji slojevi vidljivi
kupcu nemaju imenski stupac. **Samo čita, nije migracija.**

#### Mjerenje (5. 9. 2026., produkcijska baza)

```
slojeva_s_imenom | slojeva_bez_imena | ukupno_vidljivih_kupcu
              49 |                 6 |                     55
```

**Što to znači — i što NE znači:**

- **Popis natuknica nije preuzak.** To je bila glavna bojazan: da striktnost
  pokosi većinu slojeva i da je pravi kvar u `NAME_COLUMN_HINTS`. 49/55 (89 %)
  se poklopi, pa izbor 2 iz „Što napraviti" (dodavanje natuknice) **otpada** —
  nema natuknice koja bi popravila mnogo slojeva odjednom.
- **Striktnost je bila ispravna odluka, i jeftina.** Prije nje su ta 6 slojeva
  kupcu prikazivala prvu vrijednost bilo kojeg stupca kao podebljani naslov
  oblačića. Sada pokazuju samo kategoriju — što je točno.
- **Ne znači da je 6 slojeva pokvareno.** Dio njih vjerojatno uopće nema ime u
  podacima (izbor 3: ne radi ništa). Tek popis iz upita 1 kaže koji su i kakav
  im je prvi stupac.

#### Popis tih 6 slojeva (upit 1, ista skripta)

| Sloj | Prvi stupac | Svi konfigurirani stupci |
|---|---|---|
| Landslide Risk Points | `Godina prijave` | `Godina prijave` |
| Natural Hazards | `OBJECTID` | `OBJECTID, POJAVA, TIP_POKREN, LR, IZRAZAJ_KL, GEOMETRIJA, SMJESTAJ_N, TIP_KLIZAN, STADIJ_KLI, STAROST, DUB_KLIZ_P` |
| Recreational Facilities | `Vrsta objekta` | `Vrsta objekta` |
| Traffic noise | `VRSTA` | `VRSTA, KATEGORIJA, PODKATEGOR, OPIS` |
| Traffic noise | `Type` | `Type` |
| Waste Management Facilities | `Vrsta` | `Vrsta` |

#### ODLUKA: ne raditi ništa (izbor 3)

**Nijedan od tih 6 slojeva nema ime pod čudnim nazivom stupca.** Svaki
konfigurirani stupac je vrsta, kategorija, šifra ili datum — `Vrsta`, `VRSTA`,
`Type`, `Vrsta objekta`, `POJAVA`, `TIP_KLIZAN`, `Godina prijave`, `OBJECTID`.
Ni jedan objekt u tim slojevima nema vlastito ime u podacima.

Dakle:

- **izbor 1 (preimenovati stupac u Manageru) otpada** — nema što preimenovati;
- **izbor 2 (proširiti `NAME_COLUMN_HINTS`) otpada** — dodavanjem „vrsta" ili
  „type" u natuknice imena vratili bismo TOČNO onu grešku zbog koje je
  striktnost i uvedena, samo kroz glavni put umjesto kroz rezervni;
- **izbor 3 vrijedi: ne dirati.** Oblačić na tim slojevima pokazuje kategoriju i
  ta je tvrdnja točna.

**Zadatak 3 je time zatvoren.** Striktnost nije koštala nijedno stvarno ime.

⚠ Usput viđeno, nije popravljeno: **„Traffic noise" se pojavljuje DVAPUT**, s
različitim skupovima stupaca (`VRSTA, KATEGORIJA, PODKATEGOR, OPIS` i `Type`).
Dvije konfiguracije pod istim natpisom kupcu su dva sloja s istim imenom u
legendi. Provjeri jesu li obje namjerne — to je isto pitanje koje otvara
`audit-shared-tables.sql`, v. „Otvoreno od ranije".

---

# ZADATAK 6 — Oblačić na slojevima bez imena ne kaže ništa osim kategorije

Ovo je posljedica Zadatka 3, otkrivena tek njegovim mjerenjem. **Nije regresija
koju treba vratiti** — nego mjesto na kojem se podatak koji već postoji prikazuje
u krivoj rubrici ili nikako.

## Nalaz

Šest slojeva iz mjerenja gore (`Vrsta`, `VRSTA`, `Type`, `POJAVA`, …) nema ime,
pa im oblačić sada pokazuje samo kategoriju i zračnu udaljenost.

Prije striktnosti je prva vrijednost tih stupaca stajala kao **podebljani naslov**
oblačića: „klizište", „javna zelena površina", „reciklažno dvorište". To je bilo
krivo — naslov je mjesto za IME, a ono što je ondje stajalo je vrsta — ali je
bila informacija. Sada je nema nigdje.

Za rizične slojeve to najviše boli: „Natural Hazards" nosi `POJAVA` i
`TIP_KLIZAN`, a kupcu koji klikne crvenu točku najvažnije je pitanje **kakva je
to opasnost**. Danas dobiva samo naziv kategorije.

## Zašto ovo NIJE „vrati kako je bilo"

Vrsta u rubrici imena je tvrdnja da se objekt tako zove. „Klizište" podebljano
iznad retka „Klizišta" je i ponavljanje i laž o tome što je pročitano. Rješenje
je **vlastita rubrika**, ne posuđena.

## Što napraviti

Konfiguracija za ovo **već postoji i ne treba je izmišljati**:
`Configuration.TypeColumn` (`Core/Infrastructure/Data/Models/ConfigurationModel.cs:10`)
imenuje stupac koji nosi vrstu — backend ga već koristi za filtriranje
(`ConfigController.cs:341`, `BuildTypedQuery`).

⚠ **Ali se NE šalje kupcu**: `PointGenericTypedViewModel` ga nema. To je jedina
prava prepreka, i ona je na backendu.

1. Dodaj `TypeColumn` u `PointGenericTypedViewModel` i napuni ga u `GetPoints`
   (uz `ShowToClient`, `SemanticTags` — redak ~442).
2. Na karti: kad točka NEMA ime, uzmi vrijednost stupca koji `TypeColumn`
   imenuje i prikaži je kao **treći redak** oblačića, ispod kategorije, sitnije —
   nikad kao naslov.
3. Kad točka IMA ime, vrsta je manje važna od imena; odluči jedno i zapiši
   zašto. (Prijedlog: prikaži oboje, ime kao naslov, vrsta uz kategoriju.)

⚠ Ne čitaj vrstu pogađanjem po nazivu stupca (`/vrsta|type/i`). To je isti
obrazac zbog kojeg je `stopNameFrom` i pogriješio, samo u drugom smjeru:
zakucani hrvatski nazivi ne rade za Graz ni Ljubljanu. `TypeColumn` je
konfiguracija i postoji baš zato.

## Testovi

- Točka bez imena, sa `TypeColumn` → oblačić pokaže vrstu, i to NE kao naslov.
  *(Mutacija: prikaži je u rubrici imena — test padne.)*
- Točka bez imena i bez `TypeColumn` → oblačić kao danas, bez praznog retka.
- Vrsta se ne ispisuje kad je jednaka nazivu kategorije — ista zamka
  ponavljanja koju već čuvaju testovi za ime i za ime sloja poligona.


### Zadatak 2 — široki zaslon

`@media (min-width: 900px)`: `.ro-map-wrap` postaje rešetka `1fr / 288px`.

- **Visina je dijeljena varijabla `--ro-map-h`**, koju `ReadOnlyMap` postavlja
  iz propa `height`. Broj 380 više ne postoji na dva mjesta, a popis slojeva je
  točno visok koliko i karta.
- **Karta prestaje biti sličica**: na ≥900 px visina je `max(prop, 52vh)`. Prop
  ostaje donja granica, pa pozivatelj koji traži nižu kartu je i dobije. Zbog
  toga je inline `style={{ height }}` maknut s `.ro-map` — inline stil nadjačava
  svako pravilo iz datoteke.
- **Blok stoji NA KRAJU `report.css`, iza pravila za cijeli zaslon.** Ista
  specifičnost → odlučuje redoslijed; premješten iznad, cijeli zaslon na širokom
  zaslonu ostaje u jednom stupcu.
- **Prefiksirani `:-webkit-full-screen` je razdvojen u vlastita pravila.** Bio
  je u popisu sa zarezom uz `:fullscreen`; po specifikaciji jedan nepoznat
  selektor u popisu obara CIJELO pravilo, pa bi preglednik koji ga ne zna
  odbacio i neprefiksirani dio.

Izmjereno u pregledniku na pravom CSS-u (1280×800): `display: grid`,
`948px 288px`, visina karte 416 px, `max-height` popisa 416 px. Na 420 px jedan
stupac, nepromijenjeno.

### Zadatak 4 — DEM u konfiguraciju

`src/config/terrainConfig.js` + tri varijable u `.env.example`:
`REACT_APP_TERRAIN_TILES_URL`, `_ENCODING`, `_MAXZOOM`.

- **Prazna vrijednost GASI zasjenjenje** — podržan izbor, ne kvar. Zato se
  razlikuje nepostavljeno (zadano) od praznog (`null`); `||` bi to progutao.
- **`maxzoom` ne smije biti `NaN`**: maplibre tada prestane tražiti pločice bez
  ijedne poruke i zasjenjenje tiho nestane.
- **Pad izvora se bilježi** (`onError` na karti, `console.warn`). Namjerno ne
  kupcu: zasjenjenje je kontekst i njegov izostanak ne mijenja nijednu tvrdnju
  izvještaja.

⚠ Test „karti se ne predaje nijedan handler osim gledanja" pao je na novom
`onError` i to je ispravno — popis je namjerno iscrpan. Dopunjen je uz
obrazloženje zašto je `onError` gledanje, a ne uređivanje.

### Zadatak 5 — traka sadržaja

Vodoravna traka natpisa između zaglavlja i tijela; klik skoči na sekciju.

- **Popis se izvodi iz RENDERIRANOG DOM-a**, ne iz kataloga ni iz `can.*`. Svaka
  sekcija ima svoj uvjet prikaza; prepisani u drugi popis razišli bi se prvom
  izmjenom i traka bi nudila sekciju koju kupac nije platio. Test to i čuva.
- **`id` je izveden iz KLJUČA** (`crs-sec-<key>`), ne iz teksta naslova.
- **Traka je IZVAN klizišta.** Prva izvedba ju je stavila u `.crs-body` kao
  `position: sticky`; na ekranu se vidjelo da kroz `padding: 16px` tijela iznad
  trake prolazi tekst kartica. Zakrpe (negativna margina, sjena iste boje) su
  ili rasle traku ili nisu pokrivale prazninu. Kao redak `.crs` flexa problema
  nema odakle biti.
- **`flex: none`** — bez toga flex stisne traku na visinu ispune i natpisi
  postanu vodoravne crtice. Ni ovo ni prethodno nijedan test ne može vidjeti:
  jsdom nema raspored.

Izmjereno: traka 44 px, natpis 27 px, bez vodoravnog preljeva tijela; klik na
„Tržišna cijena" pomakne klizište na 1561 px i sekcija sjedne 8 px od vrha.

### Dvije tvrdnje koje su pale na vlastitoj mutaciji

Zapisano jer je poučno, i jer je pravilo „test se mora dokazati mutacijom"
ovdje spasilo dvije neistinite tvrdnje:

1. `if (!revealed) { setToc([]); return; }` u izvodu trake bio je **mrtav kod** —
   uklonjen bez ijednog crvenog testa. Sekcije žive unutar `{revealed && …}`, pa
   ih upit ionako ne nađe. Provjera je maknuta, a komentar testa sada kaže što
   ponašanje STVARNO čuva.
2. Test „svaka stavka ima svoju sekciju" tvrdio je da čuva vezu `id` ↔ ključ, a
   uspoređivao je samo natpise s naslovima — preživio je mutaciju koja je `id`
   posve promijenila. Dodan je test koji traži `section#crs-sec-<key>` doslovno.

---

# ZADATAK 7 — Popis slojeva sažima po natpisu, a crta i gasi po kategoriji

Nađeno 5. 9. 2026. čitanjem izlaza `audit-poi-name-columns.sql` (upit 2). Traženo
je nešto drugo — imenski stupci — a u popisu od 49 slojeva vidjelo se da se
**natpisi ponavljaju**. Ostalo je provjereno u kodu.

## Nalaz: tri različita ključa za istu stvar

`ReadOnlyMap.js`, `legend`:

```js
const label = g?.userFriendlyName || g?.categoryName || g?.tableName;
const count = (g?.pointGenericModel || []).length;
if (!label || count === 0 || seen.has(label)) return;
```

- **popis se sažima po NATPISU** (`seen.has(label)`) — druga konfiguracija s
  istim natpisom tiho ispada iz popisa;
- **točke se crtaju po GRUPI** (`poiFeatures` ne sažima ništa) — ispale
  konfiguracije se i dalje vide na karti;
- **prekidač i boja idu po `categoryId`** (`categoryVisible`, `colorForCategory`).

Tri ključa daju tri kvara, ovisno o tome kako se konfiguracije preklapaju.

### A) Isti natpis, različite kategorije ⚠ najgore — POTVRĐENO U PODACIMA

**„Javni sadržaji" postoji pod „Community & Social Services" I pod
„Public Services".** Različit `categoryId` znači različitu boju
(`colorForCategory`), a jedan natpis znači jedan redak u popisu. Posljedica:

- na karti su DVIJE boje, u popisu JEDAN natpis — druga hrpa točaka je u boji
  koju legenda ne objašnjava;
- prekidač uz taj redak nosi `categoryId` PRVE konfiguracije, pa gasi samo
  polovicu točaka. Prekidač koji ostavi pola sloja izgleda kao kvar u podacima.

### B) Isti natpis, ista kategorija — POTVRĐENO U PODACIMA

**„Bankomat ili banka", „Pošte", „Restorani i kafići" i „ATMs and Banks"
pojavljuju se po dvaput**, svaki put pod istom kategorijom.

Boja i prekidač su ovdje ispravni (isti `categoryId`), ali **brojka desno broji
samo prvu konfiguraciju**, a nacrtane su obje. Popis kaže „12", na karti je 20
točaka. To je izravno protiv onoga zbog čega brojka postoji — plan
„karta, oblačići i slojevi" (3.2) ju je tražio riječima *„Broj sadržaja desno,
poravnat — to je pola razloga zašto se u popis gleda."*

### C) Različiti natpisi, ista kategorija — ČESTO I UGLAVNOM NORMALNO

Osam kulturnih slojeva („Galerija", „Kazališta", „Muzeji i zbirke", …) stoji pod
„Cultural and Historical Sites". Popis pokaže osam redaka, ali prekidač je po
`categoryId` — **jedan klik gasi svih osam**.

Sučelje pritom ostaje samo sebi dosljedno (svih osam redaka se zajedno prigušе,
jer `off` također čita `categoryId`), pa ovo nije laž nego iznenađenje: kupac
ugasi „Galerija", a nestanu i kazališta i muzeji.

## Mjerenje prije popravka

`backend/Commands/audit-duplicate-layer-labels.sql` — tri upita, A/B/C.
**Samo čita, nije migracija, ne treba proširenje.** Provjeren 5. 9. 2026. na
praznom PostgreSQL 16 s lažnom shemom; sva tri slučaja ispravno pronađena, a
`ShowToClient = false` ispada iz svih.

Pokreni ga PRIJE nego bilo što mijenjaš: A je jedini koji je sigurno kvar, B je
brojka, a C je možda željeno ponašanje.

## Što napraviti

⚠ **Prvo odluči je li ovo kvar PRIKAZA ili kvar KONFIGURACIJE.** Dvije
konfiguracije nad istom tablicom nisu same po sebi kvar — to je namjerna
arhitektura (v. `audit-shared-tables.sql`). Ali „Javni sadržaji" pod dvije
kategorije vjerojatno JEST konfiguracijska pogreška, i tada je popravak jedan
redak u Manageru, ne izmjena koda. **Provjeri to prije nego dirneš `legend`.**

Ako se popravlja prikaz:

1. **Sažimaj po istom ključu kojim crtaš.** Ako popis sažima po natpisu, onda i
   crtanje i prekidač moraju ići po natpisu — ili obrnuto, ali jedan ključ.
2. **Zbroji ono što si sažeo.** Kad dvije konfiguracije daju jedan redak, brojka
   mora biti zbroj, ne prva vrijednost.
3. **Boja mora slijediti redak, ne konfiguraciju.** Jedan redak u popisu = jedna
   boja na karti; inače natpis objašnjava polovicu onoga što se vidi.
4. Za C: ako se traži nezavisno gašenje, prekidač ide po KONFIGURACIJI, a ne po
   kategoriji — ali tada `toggleableIds` i „Sakrij sve" moraju raditi nad tim
   istim skupom, inače „Sakrij sve" ostavi nešto na karti (za to već postoji
   test, ne obriši ga).

## Testovi

- Dvije grupe s istim natpisom i istim `categoryId` → JEDAN redak, brojka je
  ZBROJ obiju. *(Mutacija: vrati `count` prve grupe — test padne.)*
- Dvije grupe s istim natpisom i RAZLIČITIM `categoryId` → prekidač gasi točke
  obiju, ne samo prve. *(Mutacija: veži prekidač uz `categoryId` prve grupe.)*
- Postojeći testovi za „ugašena kategorija ostaje u popisu" i „Sakrij sve
  isprazni sadržaje" NE SMIJU se obrisati da bi novi ključ prošao.

## Nasljeđena pravila (vrijede za svaki zadatak gore)

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Prekidači i oblačići su
   PRIKAZ — ne smiju dirati ocjenu ni brojke u tablici.
2. **„Jedan model, više renderera."** Novi izvedeni podatak koji treba i
   izvještaju ide u `buildShareReportSnapshot`, ne izvodi se triput.
3. **„Prazno ≠ nepoznato."** `Number(null) === 0` je zamka koju je ovaj projekt
   platio pet puta.
4. **Test se mora dokazati mutacijom**, i u komentaru mora pisati čime.
5. **Frontend uvijek cijeli paket:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   Nikad goli `npx jest` — Babel konfiguraciju drži CRA.
6. **Ne piši novi helper prije nego provjeriš postoji li** (`grep` po `utils/`).
7. Novi stupac = migracija u `backend/Commands/` + EF snapshot. Nijedan zadatak
   gore ne dodaje stupce.
8. **Zeleni testovi nisu dokaz.** Testovi ovdje čuvaju ugovor — koji sloj, koje
   svojstvo, koji prekidač — a ne izgled. Otvori stvarnu analizu i pogledaj kartu
   prije nego javiš da je gotovo.

## Commitanje

Zadaci su izvedeni, ali **nisu commitani** — radno stablo nosi sve izmjene
odjednom. Prije commita ih razdvoji po zadatku (1–5 su nezavisni), jer spojeni
u jedan commit znače da prvi kvar u bilo kojem ruši sve.

Nakon svakog: cijeli paket + build.

```
CI=true npx react-scripts test --watchAll=false
npx react-scripts build
```

## Otvoreno od ranije (naslijeđeno, nije riješeno u ovom prolazu)

- Obje migracije od 30. 8. treba pokrenuti: `backend/Commands/migracije-30-08-raw.sql`.
  Aplikacija se **ne migrira sama**.
- `dotnet build` nije pokrenut otkad je dodan `CustomerSuggestController` —
  okruženje nema pristup NuGetu.
- `set-scoring-target-state.sql` još čeka `COMMIT`.
- Izlazi upita 1 i 2 iz `audit-shared-tables.sql` nisu stigli.
- Odluka koje kategorije dobivaju `PenalizeAbsence = true` nije donesena.
