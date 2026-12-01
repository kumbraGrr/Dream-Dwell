# Zadaća: ponavljanje podataka na kupčevom nalazu + ostatak popravaka

Za AI koji nastavlja. Sve navedeno je **provjereno u kodu i na živom
ekranu** (`/analiza`, Ilica 100, ocjena 8,8/10) — nije pretpostavka. Uz svaku
stavku stoji točna datoteka i linija, da ne moraš tražiti.

Dvije neovisne cjeline:

- **A. Ponavljanje podataka** — ista tvrdnja izgovorena više puta na istoj
  stranici. Ovo je ono što je naručeno.
- **B. Ostatak nepopravljenog** — proturječja i praznine zatečene pri zadnjem
  pregledu žive stranice.

Redoslijed rada je na kraju dokumenta. Dvije stavke su izrijekom naručene i
obje su u dijelu A: **A1** (SWOT prepisuje Prednosti/Nedostatke) i **A7**
(buka — šest mjesta, četiri skale, tri različita zapisa istog broja).

---

## STANJE — 30. kolovoza, 678/678 testova zeleno, build čist

| | Stavka | Stanje |
|---|---|---|
| A1 | SWOT = Prednosti/Nedostaci | **gotovo** — Snage/Slabosti su sad rečenice s dokazom; `ProsConsColumns` uklonjen |
| A2 | „Za koga" dvaput | **gotovo** — razlog seli u redak tablice profila (`mergeAudienceIntoProfiles`) |
| A3 | ocjena tri puta | **gotovo** — komentar ima verziju bez brojke (`scoreAlreadyStated`) |
| A4 · A5 | prilike prepričavaju vidljive sekcije | **gotovo** — `sectionHidden` čuvari |
| A6 | tri brojke za istu stvar | **gotovo** — `summarizeCategoryEntries` je jedini brojač |
| A7.2 · A7.3 | zapis dB i popis razreda | **gotovo** — `formatSkbDbCell` svugdje, konstante iz `MapConstants` |
| A7.5 | prag po pokazatelju | **gotovo** — `NOISE_LIMITS_DB`, Lnight 50 |
| A7.6 | četiri izvora → jedan nalaz | **gotovo** — `utils/noiseFinding.js`; neslaganje se piše |
| A8 | zastario komentar | **gotovo** |
| B1 | komentar proturječi SWOT-u | **gotovo** — `extraThreats` ide i u komentar |
| B2 | zimsko sunce 0,0 h | **gotovo, ali drukčije nego što ovaj dokument tvrdi** — v. ispravak |
| B3 | „0 m", „Grad Zagreb", tablica crtica | **gotovo** |
| B4 | generatori ponovno izvode slojeve | **bilo je već spojeno**; dodana brava (`reportGenerators.purity.test.js`) |
| A7.4 | razred umjesto decimale | **otvoreno** — treba pogledati sirovi GetFeatureInfo |
| — | pet slojeva vraća nulu; „Javni sadržaji" dvaput | **otvoreno — KONFIGURACIJA, ne kod** |

### Ispravak dviju tvrdnji iz ovog dokumenta

1. **B2 nije bila regresija u DGU visinama.** Napisao sam da je „moguća
   regresija"; provjereno je i nije. Backend šalje `ZDelta = ZMax − ZMin`,
   dakle relativnu visinu, a `subjectId` se poklapa. Račun je pokrenut nad
   sintetičkom gustom ulicom:

   ```
   prizemlje  0,0 0,0 0,0 4,5 4,5 5,0 4,5 4,5 0,0 0,0 0,0 0,0
   6. kat     7,0 8,0 9,5 11,5 12,5 13,5 12,5 11,5 10,0 9,0 7,0 6,5
   ```

   Nula je **točna**: zimi je sunce u Zagrebu u podne na dvadesetak stupnjeva
   pa zgrada preko puta zakloni prizemlje po cijele dane. Problem je bio da se
   ploča otvara na prizemlju, pa kupac najgori slučaj čita kao odgovor o svom
   stanu. Zadani kat nije promijenjen — to bi značilo izmisliti na kojem je
   katu stan — nego uz prizemlje stoji izračunata usporedba s najvišim katom.

2. **B4 je već bio napravljen.** Oba generatora čitaju
   `reportModel.informationLayers` i vlastiti izvod drže u `else` grani.
   Stavka je nastala iz `PLAN-analiza-v5` Z1, koji je zastario prije nego što
   je ovaj dokument napisan. Dodana je brava koja to drži.

### Usput nađeno i popravljeno (nije bilo u planu)

`Number(null) === 0` — ista zamka, **pet mjesta**. Tri su nađena tek pisanjem
testova za nešto drugo:

- `locationExpertComment`: lokacija bez ocjene dobivala je *„Ocjena 0.0/10
  ukazuje na lokaciju s izraženijim ograničenjima"*, a razred `unknown`,
  napisan točno za taj slučaj, bio je nedostižan
- `topPercentFromPercentile`: lokacija bez percentila dobivala je *„top 100%
  lokacija"* — ne znači ništa, a čita se kao mjerenje
- `formatCategoryCountAndNearestHr`: *„najbliže 0 m"*
- `noiseFinding` (moj vlastiti novi kod, uhvatio vlastiti test)

U svima nula ostaje valjana kad je STVARNO izmjerena — lokacija lošija od svih
legitimno ima percentil 0 i to se mora smjeti reći.

---

## Pravila koja vrijede i za ovaj posao

Nasljeđuju se iz `PLAN-analiza-v5.md` i vrijede bez iznimke:

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Ako se nešto ne
   prikazuje, to ne znači da nije ušlo u ocjenu.
2. **„Jedan model, više renderera."** Ekran, DOCX i PDF crtaju **isti**
   `snapshot`. Ako popravljaš samo ekran, popravio si trećinu.
3. **„Prazno ≠ nepoznato."** Izostanak podatka se piše kao izostanak, nikad kao
   nula ili kao „nema".
4. **Test se mora dokazati.** Svaki novi test mora **pasti** kad mutiraš kod
   koji testira, i u komentaru testa mora pisati **čime si to dokazao**. Test
   koji nikad nije bio crven ne dokazuje ništa — u ovom projektu se to dogodilo
   **četiri puta**, a peti je slučaj bio obrnut: čuvari sekcija u `buildSwot`
   bili su napisani NAOPAKO (`visible(key)` je puštao priliku upravo kad je
   sekcija vidljiva), a jedino su ih ispravno napisani testovi razotkrili.
   Ranije: `CustomerResultScreen.test.js` je mockao `customerSession` bez
   `fetchCustomerBuildingHeights`, pa je 530 testova bilo zeleno dok DB-put
   nikad nije bio izvršen.
5. **Cijeli paket testova, uvijek:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   **Nikad goli `npx jest`** — Babel konfiguraciju drži CRA, pa goli jest puca u
   24 datoteke i to nije tvoj kvar.
6. Trenutno stanje: **678/678 zeleno**, build čist. Ako ti padne broj, pao je
   zbog tebe.

---

# A. Ponavljanje podataka

Zajednički uzrok kod svih: **jedan te isti izvor (`scores`) prolazi kroz
nekoliko generatora teksta, a svaki od njih ne zna za ostale.** Nitko ne laže —
samo svi govore istu stvar. Kupac to čita kao „nemaju što reći, pa ponavljaju".

## A1. SWOT Snage/Slabosti = Prednosti/Nedostaci — **doslovno isti niz** ⚠️ NARUČENO

**Ovo je primjer koji je naveo naručitelj.** Nije sličnost, nego identičnost.

`utils/reportConclusion.js:400-401`, u `buildSwot`:

```js
const strengths = pros.slice(0, 4).map(name);
const weaknesses = cons.slice(0, 4).map(name);
```

`components/report/ProsConsColumns.js:24,31` renderira **iste te `pros`/`cons`**,
također `slice(0, limit)` s `limit = 4`.

A `CustomerResultScreen.js` ih crta **pet redaka jedan od drugoga**:

```
903:  {can.swot && <SwotGrid swot={model.conclusion?.swot} />}
907:  <h3 className="crs-h3">Što to znači u praksi</h3>
908:  <ProsConsColumns pros={model.pros} cons={model.cons} />
```

Na živoj stranici je ispalo doslovno isto, oba puta:

> Snage / Prednosti: Dućani i komercijalne građevine · Restorani i kafići ·
> Smještajni sadržaji · Osobna njega
> Slabosti / Nedostaci: Tržnice · Pošte · Praonica rublja

**Popravak — SWOT prestaje prepisivati, počinje govoriti drugo.**

SWOT ima smisla samo ako su četiri kvadranta četiri **različite vrste** tvrdnje.
Prilike i Prijetnje to već jesu (`opportunities`/`threats` su rečenice izvedene
iz walkabilityja, tržišta, percentila, buke, potresa — v. `reportConclusion.js:402-460`).
Snage i Slabosti su jedini koji su ostali goli popis kategorija.

Preporučeni smjer, po prioritetu:

1. **Prvi izbor:** ukloni `ProsConsColumns` iz kupčevog ekrana i **SWOT nosi
   sve**, ali sa Snagama/Slabostima pretvorenima u rečenicu s brojkom, ne u
   naziv kategorije:
   `„Dućani i komercijalne građevine — 42 sadržaja, najbliži 90 m (9,4/10)"`.
   Brojke već postoje u `snapshot.amenitiesByCategory`
   (`buildShareReportSnapshot.js:808-828`: `count`, `minDistanceM`,
   `avgDistanceM`) i u `scores`. Time SWOT prestaje biti ukras i postaje jedino
   mjesto gdje piše **zašto** je nešto snaga.
2. **Ako se `ProsConsColumns` mora zadržati** (npr. jer ga traži DOCX predložak):
   neka SWOT **ne smije** ponoviti nijedno ime koje je već u
   `pros`/`cons` — Snage nek uzmu kategorije **s dokazom** (najveći `count`
   ili najmanji `minDistanceM`), Slabosti neka budu **rizik + praznine**
   (kategorije s nula sadržaja u dometu), a ne dno ljestvice ocjena.

**Nemoj** samo promijeniti `slice(0, 4)` u `slice(4, 8)`. To ne uklanja
ponavljanje, nego ga zamjenjuje gorim: druga četvorka su kategorije koje model
sam smatra manje relevantnima, pa bi „Snage" postale slabiji popis od
„Prednosti" tri retka niže.

**Test koji mora postojati:** presjek `swot.strengths` i prvih `limit`
`pros`-ova mora biti prazan. Dokaži ga vraćanjem starog `pros.slice(0, 4)` — test
mora pocrvenjeti.

---

## A2. „Za koga je ova lokacija" i „Kome ova lokacija najviše odgovara" — isto pitanje, dva puta, dvadeset redaka razmaka

`CustomerResultScreen.js`:

```
916:  <h3>Za koga je ova lokacija</h3>
918:  <AudienceFit audience={model.conclusion?.audience} />
934:  <h3>Kome ova lokacija najviše odgovara</h3>
938:  <ProfilesTable profiles={model.conclusion.profiles} />
```

Oba su izvedena iz **istog** `scores`, istom tehnikom (prosjek po ključnim
riječima):

- `buildAudienceFit` (`reportConclusion.js:477`) — `avgScoreByKeywords` po
  domenama, pa rečenice: *„Obitelji s djecom — dobra pokrivenost obrazovnim
  ustanovama i zelenim površinama."*
- `computeLifestyleProfiles` (`reportConclusion.js:196`) — težinski prosjek po
  grupama, pa tablica s ocjenom po profilu.

Živa stranica pokazuje ista tri profila dvaput:

> Obitelji s djecom / Mlade profesionalce / Starije osobe
> **pa odmah ispod:** Mladi profesionalci 10,0 · Obitelj s djecom 9,9 · Stariji 9,7

**Popravak:** zadrži **`ProfilesTable`** (ima brojku, dakle nosi informaciju) i
ugasi `AudienceFit` — ILI spoji: rečenica iz `AudienceFit` postaje **objašnjenje
u retku tablice**, jedan redak po profilu:

| Profil | Ocjena | Zašto |
|---|---|---|
| Mladi profesionalci | 10,0 | jak javni prijevoz uz razvijenu ugostiteljsku ponudu |

`notIdealFor` **nemoj izgubiti** — to je jedina negativna tvrdnja u cijeloj
sekciji i jedino što je razlikuje od reklame. Ide ispod tablice kao zasebna
rečenica.

Pazi: `computeLifestyleProfiles` filtrira `groupsHit >= 2`, a `buildAudienceFit`
nema takav prag — pa spajanje smije izgubiti profil, ali **ne smije izmisliti**
onaj koji tablica nije potvrdila.

---

## A3. Ocjena 8,8 izgovorena tri puta u tri rečenice

1. Kartica ocjene (`ScoreGrid`, `CustomerResultScreen.js:876`) — brojka.
2. Verdikt (`buildScoreVerdict`, `reportConclusion.js:349`):
   *„Prema dostupnosti sadržaja ovo je vrlo dobra lokacija (8.8/10)."*
3. Stručni komentar (`locationExpertComment.js:16`):
   *„S ukupnom ocjenom 8.8/10, lokacija pokazuje iznadprosječnu kvalitetu…"*

**Popravak:** brojku smije izgovoriti **jedno** mjesto. Verdikt je pravo mjesto
jer je uz nju i tumačenje. Stručni komentar neka počne od **onoga što verdikt
nije rekao** — konkretnih brojki (`concreteParts`) — a ne od ponovljene ocjene.
To je izmjena u `COMMENT_TEMPLATES` (`locationExpertComment.js:13-42`): predlošci
`exceptional`/`strong`/`balanced`/`constrained` svi počinju ocjenom.

---

## A4. „15-minutna četvrt, 6/6" četiri puta

1. Tablica (`WalkabilityTable`, `CustomerResultScreen.js:947`).
2. Rečenica ispod tablice (`buildWalkabilityVerdict`, `reportConclusion.js:361`):
   *„Lokacija ispunjava svih 6/6 kriterija…"*
3. SWOT Prilika (`reportConclusion.js:406`):
   *„Sve dnevne potrebe pješice (15 min)…"* — pali se **na istom uvjetu**
   `walkability.satisfiedAt15 === walkability.total`.
4. Verdikt/zaključni sažetak.

**Popravak:** SWOT prilika (3) **izlazi** kad walkability sekcija postoji na
ekranu. To je uvjet nad `can.walkability`, ne nad podacima — prilika ima smisla
samo u DOCX-u/PDF-u ako ondje tablice nema. Ovdje se vidi zašto pravilo
„jedan model, više renderera" traži da model nosi **činjenicu**, a renderer
odlučuje **gdje je izgovoriti**.

---

## A5. Javni prijevoz pohvaljen tri puta

- SWOT prilika (`reportConclusion.js:420`, prag `transportScore >= 8`)
- `buildAudienceFit` → „Mlade profesionalce — jak javni prijevoz…"
- `buildShortSummary` (`buildShareReportSnapshot.js:474`) → „Dostupnost javnog
  prijevoza je zadovoljavajuća."
- (+ zasebna sekcija „Javni prijevoz u blizini" s tablicom stajališta)

Isto vrijedi za **zelenilo** (SWOT prilika `:425` + `buildShortSummary` +
sekcija „Pokrivenost parkovima") i za **tržišnu cijenu** (SWOT prilika `:442` +
zasebna kartica „Tržišna cijena").

**Popravak, jednim potezom za sve tri:** `buildSwot` mora znati **koje sekcije
kupac vidi**. Dodaj mu ulaz `visibleSections` (već postoji kao `can` u
`CustomerResultScreen.js:229-233`) i pravilo: *prilika koja samo prepričava
vidljivu sekciju se ne dodaje*. Prilike su tada ono što im je i namjena — ono
što se **nigdje drugdje ne vidi**.

`buildShortSummary` (`buildShareReportSnapshot.js:463-486`) je najstariji sloj i
najgori kandidat za zadržavanje: rečenice su mu generičke
(*„Dostupnost javnog prijevoza je zadovoljavajuća"* pali se samo na tome da
kategorija **postoji**, bez ijedne brojke). Preporuka: **ugasi ga na kupčevom
ekranu** i ostavi samo ondje gdje je jedini tekst.

---

## A6. Tablica sadržaja i tablica ocjena broje isto različito

Tri brojke za istu stvar, iz tri različita izvoda:

| Gdje | Izvor | Obrazovanje |
|---|---|---|
| Ocjena kategorije | `scores` (backend) | 33 |
| „Sadržaji u okolici" | `summarizePointGroups` — **različite točke** | 37 |
| Stručni komentar | `categoryEntries[].count` — **svi retci** | 42 |

Uzroci su poznati i različiti:

- `categoryEntries` (`buildShareReportSnapshot.js:715`) broji **sve stavke**, bez
  deduplikacije; ista točka iz dvije konfiguracije broji se dvaput.
- `summarizePointGroups` (`utils/pointGroupSummary.js:84`) broji **različite
  točke** po zaokruženim koordinatama — to je jedini ispravan izvod.
- Stručni komentar uz to uzima **`.find()`, dakle PRVU** kategoriju koja
  odgovara (`:867` `eduCatForComment`, `:806` `transportCategory`) — a
  obrazovnih kategorija ima više, pa citira jednu i predstavlja je kao sve.

**Popravak:** `summarizePointGroups` postaje **jedini** brojač sadržaja;
`categoryEntries[].count` prestaje ići u tekst. Za prijevoz koristi
`snapshot.transitStops` (već je dedupliciran po `stopBaseName`,
`utils/transitStops.js`), ne `transportCategory.count` — otud i 82 naspram 49.

---

## A7. Buka — **šest mjesta, četiri skale, tri različita zapisa istog broja** ⚠️

Ovo je najgori slučaj u cijelom dokumentu, jer se ne samo ponavlja nego se i
**proturječi**. Traženo je izrijekom: *„vidi od kud to dolazi da se različito
zapisuju podaci. Ne smijemo imati suprotne informacije."*

### A7.1 Gdje se sve buka izgovara

| # | Gdje | Izvor podatka | Kako je zapisana |
|---|---|---|---|
| 1 | Sekcija „Buka" | WMS SKB (strategijska karta) | tablica dB, promet × doba dana |
| 2 | SWOT → Prijetnje | isti WMS **ili** napomena | rečenica bez brojke |
| 3 | Stručni komentar | **samo bodovane kategorije** | *„nije izdvojila rizike"* |
| 4 | Zone → „Područje ugroženo bukom" | **poligon iz plana grada** | Unutar / U blizini / Izvan |
| 5 | Lokacijske napomene | `LocationNote`, slobodan tekst | *„Registriran povišen nivo buke"* |
| 6 | Legenda ocjena | — | *„Kod rizika (buka, poplave…)"* |

**To su četiri neovisna skupa podataka o istoj stvari** (WMS karta buke,
planski poligon, ručna napomena, bodovana kategorija), na četiri skale
(kontinuirani dB, binarno unutar/izvan, tekst, obrnuta ocjena 0–10), i **nitko
ih ne usklađuje.** Otud proturječje: SWOT javlja buku, stručni komentar u istom
dokumentu tvrdi da rizika nema.

Broj 6 je zaseban previd: legenda ispod tablice ocjena
(`CustomerResultScreen.js:880`) kupcu obećava da je buka bodovana kategorija s
obrnutom skalom — a na Ilici u `environmentalRisks` stoji samo „Odron". Legenda
opisuje nešto što tablica nema.

### A7.2 Isti broj, tri različita zapisa — ovo je doslovni odgovor na pitanje

`utils/wmsSkbFormat.js:24` postoji **upravo zato** da zapis bude jedan:

```js
export function formatSkbDbCell(value, locale = 'hr-HR') {
  if (value == null || Number.isNaN(value)) return '—';
  return `${Number(value).toLocaleString(locale, { maximumFractionDigits: 1 })} dB`;
}
```

Koristi ga **dvoje od petero**:

| Renderer | Kod | Ispis |
|---|---|---|
| Interni alat (`SkbNoiseSection`) | `formatSkbDbCell` | `75 dB` |
| Dijeljeni izvještaj (`SharedReportView.js:712`) | `formatSkbDbCell` | `75 dB` |
| **Kupčev ekran** (`CustomerResultScreen.js:1272`) | `Number(v).toFixed(1)` | **`75.0 dB`** |
| **DOCX** (`detailsDocxGenerator.js:1534`) | `Number(v).toFixed(1)` | **`75.0 dB`** |
| **PDF** (`detailsPdfGenerator.js:1263`) | `Number(v).toFixed(1)` | **`75.0 dB`** |

Dvije razlike, obje vidljive kupcu:

1. **Decimalna točka umjesto zareza.** `toFixed` je uvijek engleski. Na
   hrvatskoj stranici, gdje sve ostalo piše `8,8/10`, buka piše `75.0`.
2. **Prisilna decimala.** Podatak je cijeli broj; `.0` **izmišlja preciznost**
   koje u izvoru nema (v. A7.3).

Bonus, isti obrazac: prazna ćelija je `—` (em-crtica) u tri renderera, a u
PDF-u `-` (obični minus, `detailsPdfGenerator.js:1263`).

I naslov sekcije je četiri puta drugačiji: „Buka" (kupac) · „Buka" (dijeljeni) ·
„Buka (strategijska karta — razina, dB)" (PDF) · „1.6 Posebna tabela buke na
lokaciji" (DOCX).

**Popravak:** `formatSkbDbCell` je jedini zapis. Zamijeni sva tri `toFixed(1)`.
U PDF-u proslijedi `'hr-HR'` eksplicitno. Naslov sekcije stavi u konstantu uz
`ZAGREB_SKB_TRANSPORT_LABELS_HR`.

**Test:** ista `noiseRazinaDb` kroz sva tri renderera daje **isti niz znakova**.
Dokaži vraćanjem `toFixed(1)` u bilo koji od njih.

### A7.3 Peta kopija: popis razreda

`NOISE_SLOTS` je u `CustomerResultScreen.js:103` prepisan ručno:

```js
const NOISE_SLOTS = ['Lday', 'Lden', 'Leve', 'Lnight'];
```

Isti popis već postoji kao `ZAGREB_SKB_TIME_SLOT_VALUES`
(`MapConstants.js:94`), a PDF (`:1258`) i DOCX (`:1527`) imaju **svaki svoju
treću i četvrtu kopiju**. Doda li netko razred u `MapConstants`, kupčev ekran ga
tiho neće imati. Uvezi konstantu na sva tri mjesta.

### A7.4 `Lday = Lden = Leve = 75.0` — provjeri prije nego popravljaš

Tri različita pokazatelja s identičnom vrijednošću. **Ne pretpostavljaj kvar** —
provjeri ovim redom:

1. **Najvjerojatnije nije kvar, nego razred.** SKB objavljuje **klasificirane
   poligone** (55–59, 60–64, 65–69, 70–74, ≥75), a `extractSkbRazinaDb`
   (`wmsSkbFormat.js:13`) čita atribut `razina` prvog featurea — to je **donja
   granica razreda**, ne izmjerena vrijednost. Na prometnom koridoru sva tri
   pokazatelja legitimno padnu u najviši, otvoreni razred → svi daju 75.
   Ako je tako, brojka nije kriva — **kriv je zapis**: `75.0 dB` tvrdi mjerenje
   na desetinku, a podatak je „≥ 75 dB". Piši razred, ne decimalu.
2. **Ako to nije to**, provjeri odgovor servera: `layer` i `QUERY_LAYERS` se u
   proxyju prosljeđuju ispravno (`WmsZagrebController.cs:84-85`), pa isti broj
   iz različitih slojeva znači da server vraća isti feature. Usporedi sirovi
   GetFeatureInfo za `SKB_R4_Cestovni_promet_Lday` i `..._Lnight`.
   Pazi: `STYLES` je fiksan (`strateska_karta_buke_r4`, `:57`) za sve slojeve.
3. **Provjeri i `FEATURE_COUNT=10` uz „prvi feature".** Proxy traži do deset
   featurea, `extractSkbRazinaDb` uzima **`features[0]`**. Kad se u pikselu
   preklapa više razreda, uzima se onaj koji je server slučajno stavio prvi — a
   ne najviši. Za tvrdnju o buci mora se uzeti **maksimum**, jer je pitanje
   „koliko je glasno", a ne „koji je razred server naveo prvi".

Napiši u testu **koju si od tri potvrdio**.

### A7.5 Prag od 65 dB primijenjen i na noć

`detectNoiseThreat` (`buildShareReportSnapshot.js:570-587`):

```js
const HIGH_DB = 65;
… Object.values(slots).some((v) => Number(v) >= HIGH_DB)
```

Jedan prag preko **svih** pokazatelja, uključujući `Lnight`. To nije isto
mjerilo: za noć je granica bitno niža, pa lokacija s `Lnight` 60 dB — noću
glasna — ne pokreće upozorenje, dok `Lden` 65 ga pokreće. Prag mora biti **po
pokazatelju**, a ne jedan za sve.

Uz to rečenica koju vraća ne kaže **ni brojku ni izvor**:

> „Povišena buka na lokaciji (vidi stratešku kartu buke i napomene)."

Kupac dobije upozorenje bez podatka, tri retka iznad tablice punih brojki.
Rečenica mora nositi pokazatelj i vrijednost: *„Cestovni promet, Lden ≥ 75 dB
(strategijska karta buke)."* — i time prestaje biti ponavljanje, jer kaže ono
što tablica ne kaže: **da je to previše**.

### A7.6 Redoslijed popravaka za buku

1. **Jedan zapis** (A7.2) — mehanički, bez rizika, odmah vidljivo.
2. **Jedna konstanta razreda** (A7.3) — isto.
3. **Stručni komentar prestaje proturječiti** (B1b) — `extraThreats` mora
   stići i do njega.
4. **Prag po pokazatelju + rečenica s brojkom** (A7.5).
5. **Razred umjesto decimale** (A7.4) — tek nakon što potvrdiš točku 1 iz A7.4.
6. **Četiri izvora, jedna tvrdnja** — najveći posao: WMS, planski poligon,
   napomena i bodovana kategorija moraju se sliti u **jedan** nalaz o buci u
   modelu (`snapshot.noise`), koji renderer samo ispisuje. Dok to ne postoji,
   svaki novi prikaz buke je peti izvor.

**Pravilo za točku 6:** ako se dva izvora ne slažu, to se **piše**, ne bira.
„Strateška karta: ≥75 dB · Planski sloj: izvan područja ugroženog bukom" je
pošten nalaz. Tiho odabrati jedan je isti previd zbog kojeg stručni komentar
danas tvrdi da rizika nema.

---

## A8. Zastario komentar u `pointGroupSummary.js`

`utils/pointGroupSummary.js:1-38` još opisuje dijagnozu koja je **opovrgnuta**:
piše da uzrok leži u konfiguraciji („sedam kategorija gađa isti skup", „NE
RJEŠAVA UZROK"). Uzrok je bio **backend upit** i **popravljen je** — v.
`Core/Configuration/ConfigurationPointFilter.cs` i `KONFIGURACIJA-kultura.md`.
Potvrđeno nakon deploya: Koncertna dvorana 81 → 2.

Prepiši doc-blok. Kriv komentar je gori od nikakvog jer sljedeći čitatelj po
njemu radi.

---

# B. Ostatak nepopravljenog

## B1. Stručni komentar proturječi vlastitom izvještaju

Dva odvojena kvara u istom odlomku:

**(a) Brojke se ne slažu** — v. A6. Obrazovanje 42/33/37, prijevoz 82/49.

**(b) Rizici.** Komentar završava s
*„Analiza nije izdvojila povećane okolišne rizike među obrađenim kategorijama."*
(`locationExpertComment.js:82`) — a SWOT na istoj stranici prijavljuje
**75 dB buke**.

Uzrok: `riskNames` u `buildExpertComment` (`buildShareReportSnapshot.js:524-527`)
gleda **samo `riskCategories`**, dakle bodovane kategorije. Buka i potres
**nisu** bodovane kategorije — za njih postoji zaseban put
(`detectNoiseThreat` `:566`, `detectEarthquakeThreat` `:596`) koji ide u
`extraThreats` → SWOT, ali **ne** u stručni komentar.

**Popravak:** proslijedi `extraThreats` i u `buildExpertComment`. Rečenica
„nije izdvojila rizike" smije se izgovoriti tek kad su **oba** izvora prazna.

**Test:** buka 75 dB + nula rizičnih kategorija ⇒ komentar **ne** smije
sadržavati „nije izdvojila". Dokaži vraćanjem starog ulaza.

## B2. Zimsko sunce 0,0 h šest mjeseci zaredom

Živi ekran: `SunExposurePanel` daje 0,0 h za studeni–travanj. To je fizički
moguće za sjevernu fasadu u dnu ulice, ali **šest mjeseci ravne nule** je
sumnjivo — a poklapa se s prelaskom na DGU visine
(`utils/buildingSources.js`, `fetchBuildingsForScene`).

**Provjeri prije nego popravljaš:**
1. Vrati scenu na OSM (`source: 'osm'`) za istu adresu i usporedi mjesečne sate.
   Ako se OSM razlikuje, kvar je u DGU putu.
2. Sumnja broj jedan: **visine u DGU tablici su apsolutne (nadmorske), ne relativne
   na teren.** Zgrada od 20 m na 120 m nadmorske visine tada ima „visinu" 140 m i
   baca sjenu preko pola scene. Provjeri raspon:
   `SELECT min(visina), max(visina), avg(visina) FROM <tablica_visina>;`
   Ako je prosjek u stotinama, to je to.
3. Sumnja broj dva: `excludeId` ne pogađa subjekt jer se `id` iz DGU izvora ne
   podudara sa `scene.subjectId` — pa zgrada sjenči samu sebe.

Napiši u testu **koju si od dvije potvrdio**, ne obje.

## B3. Sitni, ali vidljivi kvarovi

| Što se vidi | Gdje | Napomena |
|---|---|---|
| „Grad Zagreb" umjesto „Zagreb" u adresi | `utils/addressLabel.js` | Nominatim vraća `city: "Grad Zagreb"`. Skini prefiks „Grad ", ali **samo** kad je ostatak neprazan. |
| „Hitne službe · 1 sadržaj · najbliže 0 m · 5,5/10" | konfiguracija | Pet konfiguracija vraća nulu: Gradski vrt, Reciklažno dvorište, Policijske postaje, Skladištenje otpada, Turizam. Zato „Hitne službe" imaju samo vatrogasce. **Provjeri konfiguraciju prije koda** — v. `KONFIGURACIJA-kultura.md`, zadnji odjeljak. |
| „najbliže **0 m**" | — | Nula metara je „nepoznato" zapisano kao mjerenje. Klasičan „prazno ≠ nepoznato". |
| `Lday = Lden = Leve = 75,0 dB` | `buildNoiseSkbSnapshot` | Tri različita pokazatelja s identičnom vrijednošću znače da WMS vraća jedan sloj triput, ili da se čita krivi ključ. Tri ista broja nisu podatak. |
| Tablica prometne prognoze skoro sva „—" | `TrafficForecastTable.js` | Tablica u kojoj je 90 % ćelija prazno ne smije se crtati. Isto pravilo koje već primjenjuje `WalkabilityTable` (`:15`) i `zoneCardHasFindings`. |
| „Javni sadržaji" postoji dvaput | konfiguracija | Pod `4 Javne usluge` (2 sadržaja) i `6 Zajednica i socijalne usluge` (21). Isto ime, dvije stvari — kupac vidi dva ista retka. |

## B4. DOCX i PDF ponovno izvode ono što snapshot već ima

Iz `PLAN-analiza-v5.md`, blok Z1, **još nije napravljeno**:
`detailsDocxGenerator.js` i `detailsPdfGenerator.js` sami sažimaju informativne
slojeve umjesto da čitaju `snapshot.informationLayers`.

**Napravi to prije** nego dodaš `multiZoneSummary`/`overlapPercent` — inače
dodaješ isto polje na tri mjesta, a to je upravo kako je nastalo sve iz dijela A.

---

# Redoslijed rada

1. **A7.2 + A7.3** — jedan zapis buke i jedna konstanta razreda. Mehanički,
   bez rizika, a uklanja `75.0` naspram `75` na četiri mjesta. Počni ovdje jer
   je najbrže gotovo i odmah se vidi.
2. **A1** — naručeno, najvidljivije, samo u sebi zatvoreno.
3. **A6 + B1 + A7.5** — svi su isti kvar: tekst čita drugi izvor od tablice.
   `extraThreats` mora doći do stručnog komentara, brojke moraju doći iz jednog
   brojača, prag buke mora biti po pokazatelju.
4. **A5 + A4** — oboje traže `visibleSections` u `buildSwot`; jedna izmjena.
5. **A2, A3, A8** — neovisni, bilo kojim redom.
6. **A7.4** — prvo dijagnoza (razred vs kvar), pa tek onda zapis.
7. **B2** — prvo dijagnoza (OSM vs DGU), pa tek onda kod.
8. **B3** — sitno, ali kupac to vidi prije svega ostaloga.
9. **A7.6 t. 6 + B4** — najveći: jedan nalaz o buci u modelu, i generatori koji
   prestaju sami izvoditi ono što snapshot ima. Nema smisla dok se ostalo ne
   slegne.

Nakon svakog bloka: puni paket testova + build. Ne skupljaj pet blokova pa
jedno pokretanje.

---

# Kako provjeriti da je gotovo

Nije gotovo dok se na **živom** nalazu ne može reći:

- Nijedan naziv kategorije ne pojavljuje se u dva popisa iste sekcije.
- Ukupna ocjena je izgovorena **jednom**.
- Ista brojka sadržaja stoji u tablici sadržaja, u ocjeni i u stručnom
  komentaru — ili se nigdje ne ponavlja.
- Stručni komentar ne tvrdi da nema rizika dok SWOT prijavljuje buku.
- **Razina buke je zapisana isto** na kupčevom ekranu, u dijeljenom izvještaju,
  u DOCX-u, u PDF-u i u internom alatu — znak po znak, s hrvatskim zarezom.
- **Nijedan izvor o buci ne proturječi drugome bez da to piše.** Ako se
  strateška karta i planski poligon ne slažu, nalaz kaže oboje.
- Svaka tablica koja se crta ima barem jedan popunjen redak.

I posljednje, jer se u ovom projektu dogodilo četiri puta: **zeleni testovi nisu
dokaz.** Otvori stranicu i pogledaj je.
