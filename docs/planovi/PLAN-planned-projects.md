# Planirani gradski projekti — plan

Praćenje planiranih i predloženih gradskih zahvata, s lokacijom, kako bi se u
konfiguraciji mogli potvrditi i ući u izvještaj kao **plus ili minus**.

> Status: **odlučeno, čeka izvedbu.** Ovo je pozadina i obrazloženje.
> **Zadaća za izvedbu je u [`TASK-planned-projects.md`](TASK-planned-projects.md)** —
> ondje je opseg, sheme tablica i kriteriji prihvaćanja. Ako radiš na ovome,
> kreni od zadaće; ovaj dokument čitaj za „zašto".

---

## 1. Zašto je ovo izvedivo bez puno novog koda

Planirani projekt je, tehnički, još jedan prostorni sloj. Postojeći stroj već
zna sve o „plus ili minus":

| Postojeća zastavica | Što pokriva za ovaj slučaj |
|---|---|
| `IsNegative` | je li projekt prijetnja (deponij) ili prilika (tramvaj) |
| `NegativeImpactMaxDistanceKm` | do koje udaljenosti uopće utječe |
| `DistanceDecayFactorKm`, težine | koliko blizina mijenja ocjenu |
| `IncludeInTotals` | ulazi li u ocjenu ili je samo prikaz |
| `IsInformationOnly` | kontekst bez utjecaja na ocjenu |
| `ShowToClient` | vidljivo klijentu |
| `SemanticTags` | prepoznavanje bez hardkodiranog imena tablice |
| `AnalysisRadiusMeters` | krug za postotak pokrivenosti |

Dakle: tablica s geometrijom + redak u `Categories` + redak u `Configuration` i
projekt se pojavi na karti, u sekciji 1.5 i u SWOT-u **bez izmjene koda**.
SWOT već prima `extraThreats`, a kvadrant „Prilike" je točno mjesto za odobrenu
tramvajsku prugu.

## 2. Što je stvarno novo

Tri koncepta koja sustav danas nema.

### 2.1 Vrijeme

Svi postojeći slojevi odgovaraju na „što je tu **sada**". Projekt ima životni
ciklus:

```
ideja → u planu → javna rasprava → dozvola izdana → u izgradnji → gotovo → otkazano
```

Gotov projekt više nije plan nego POI. Otkazan ne smije nositi ništa. Istekao
plan (npr. odluka iz 2009. bez pomaka) ne bi smio vrijediti kao aktivan.

Scoring nema vremensku os. Treba ju dodati — **kao konfiguraciju**, ne kao
`if` u kodu.

### 2.2 Pouzdanost

„Spomenuto u medijima" i „izdana građevinska dozvola" ne smiju vrijediti isto.
Ako ih tretiramo jednako, izvještaj tvrdi nešto što ne može podnijeti.

Ovo je isti obrazac kao `GeocodePrecision` kod cijena: **zatvori po defaultu**.

### 2.3 Predznak nije svojstvo projekta nego odnosa

Nova tramvajska pruga je plus — osim ako je 20 m od spavaće sobe. Isti zahvat
može biti oboje: gradilište sada, vrijednost za pet godina.

✅ **Odlučeno:** zadano **po kategoriji**, uz nadjačavanje po projektu
(`IsNegativeOverride`, NULL = koristi default kategorije).

---

## 3. Shema tablice

```sql
public."PlannedProjects"
  Id                  bigserial primary key
  Title               text        not null
  Description         text
  CategoryKey         text        not null   -- veza na Categories preko SemanticTags
  Status              text        not null   -- vidi 2.1
  Confidence          text        not null default 'unknown'  -- vidi 4.2
  LocationPrecision   text        not null default 'unknown'  -- vidi 4.3
  LocationText        text                   -- izvorni opis lokacije, uvijek se čuva
  Lat, Lon            double precision
  geom_4326           geometry(Geometry,4326) generated / trigger
  SettlementId        bigint      -- denormalizirani FK, trigger
  OpcinaId            bigint      -- denormalizirani FK, trigger
  PlannedStartDate    date
  PlannedEndDate      date
  EstimatedValueEur   numeric
  SourceName          text        not null   -- „Službeni glasnik", „EOJN", …
  SourceUrl           text
  SourceDate          date
  IsConfirmed         boolean     not null default false
  ConfirmedBy         text
  ConfirmedAt         timestamp
  LastVerifiedAt      timestamp
  CreatedAt           timestamp   not null default now()
```

Ključno: **`IsConfirmed` i `Confidence` odlučuju smije li redak utjecati na
ocjenu.** Nepotvrđen redak vidljiv je u Manageru, nevidljiv u izvještaju.

Geometrija: točka za većinu, ali `geometry(Geometry)` dopušta i liniju
(tramvajska pruga) ili poligon (zona). Isti obrazac kao `MarketPrices` —
generirani `geom_4326`, GiST indeks, FK stupci preko triggera, jer inače
dobivamo živi point-in-polygon koji nas je već koštao.

---

## 4. Konfiguracija

### 4.1 Kategorije projekata (`Categories` + `SemanticTags`)

Primjeri početnih kategorija — **seed za Zagreb, drugi grad ih smije zamijeniti**:

| Kategorija | Tag | `IsNegative` |
|---|---|---|
| Planirani javni prijevoz | `planned-transit` | ne |
| Planirane škole i vrtići | `planned-education` | ne |
| Planirani parkovi i sportski sadržaji | `planned-green` | ne |
| Planirana zdravstvena infrastruktura | `planned-health` | ne |
| Planirana gospodarska / industrijska zona | `planned-industry` | da |
| Planirana prometnica velike propusnosti | `planned-major-road` | da |
| Planirano gospodarenje otpadom | `planned-waste` | da |

### 4.2 Nova konfiguracijska tablica — razine pouzdanosti

Po uzoru na `MarketPriceLevels`, jer je isti oblik problema:

```sql
public."PlannedProjectLevels"
  SortOrder, StatusKey, DisplayLabel,
  MinConfidence,        -- koja pouzdanost je dovoljna
  AllowedPrecisions,    -- koje LocationPrecision vrijednosti smiju ući
  WeightMultiplier,     -- koliko doprinosi (npr. dozvola 1.0, ideja 0.2)
  MaxYearsAhead,        -- horizont; iza toga ne utječe
  CountsInScore,        -- ili samo prikaz
  IsEnabled
```

Time se sve odluke iz §2 rješavaju **bez deploya**: koji statusi se broje,
koliko unaprijed, koliko jako, i što je samo informacija.

### 4.3 Preciznost lokacije — ista zamka kao kod cijena

`LocationPrecision` ∈ `exact · street · area · district · unknown`.

Većina gradskih planova opisana je **tekstom** („produžetak Branimirove", „nova
škola u Sesvetama"), ne koordinatom. Ako neuspjelo geokodiranje zamijenimo
centrom četvrti, dobit ćemo podatke koji izgledaju točno, a nisu — točno ono što
je dalo 59,6 % oglasa u Gornjem gradu.

Pravila, ista kao za `MarketPrices`:

- `NOT NULL DEFAULT 'unknown'` — pisac koji zaboravi stupac proizvede redak koji
  je *isključen*, nikad tiho *vjerovan*.
- U ocjenu samo preciznosti dopuštene po razini (`AllowedPrecisions`).
- `LocationText` se **uvijek** čuva, i kad geokodiranje uspije — da se kasnije
  može provjeriti.
- Bez fallbacka na centar grada. Radije `unknown`.

---

## 5. Pipeline: otkrivanje → potvrda → ocjena

Ovo je srž prijedloga i odgovor na „u konfiguraciji to potvrditi".

```
   IZVORI                OTKRIVANJE            POTVRDA              UPOTREBA
┌────────────┐        ┌──────────────┐      ┌───────────┐      ┌──────────────┐
│ službeni   │        │  scraper +   │      │  Manager  │      │  karta       │
│ glasnik    │───────▶│  ekstrakcija │─────▶│  red za   │─────▶│  izvještaj   │
│ EOJN       │        │              │      │  potvrdu  │      │  ocjena      │
│ GUP/DPU    │        │ IsConfirmed  │      │           │      │              │
│ mediji     │        │   = false    │      │ operater  │      │ samo         │
└────────────┘        └──────────────┘      │ potvrdi / │      │ IsConfirmed  │
                                            │ odbaci    │      │ = true       │
                                            └───────────┘      └──────────────┘
```

**Scraper nikad ne piše potvrđen redak.** On predlaže. Operater u Manageru
potvrđuje, ispravlja lokaciju, postavlja kategoriju i status. Tek tada redak
postaje vidljiv klijentu.

To je jedina obrana od dvije stvari: krive lokacije i krive tvrdnje.

---

## 6. Izvori — rangirani po pouzdanosti

| Izvor | Struktura | Pouzdanost | Napomena |
|---|---|---|---|
| **GUP / DPU prostorni slojevi** | geometrija | visoka | Vjerojatno najbolji početak — već radiš s planskim poligonima. Daje lokaciju bez geokodiranja |
| **EOJN (javna nabava)** | strukturirano | visoka | Nabava ima predmet, vrijednost, rokove. Objavljena nabava = projekt koji se stvarno događa |
| **Službeni glasnik grada / odluke** | polustrukturirano | visoka | Odluke o donošenju planova, izmjene GUP-a |
| **Proračun i plan razvoja** | tablično | srednja | Stavke kapitalnih ulaganja s iznosima |
| **Mediji, portali** | proza | **niska** | Korisno za *otkrivanje* da nešto postoji; nikad kao potvrda |

❓ **Odluka:** kojim izvorom počinjemo. Preporuka: **GUP/DPU slojevi + EOJN**.
Oboje su strukturirani, oboje imaju provjerljivu lokaciju ili predmet, i oboje
su javni podaci namijenjeni javnosti.

---

---

## 6a. Izvidnica — što sam stvarno našao (9. 8. 2026.)

**Zaključak: ne treba nam scraping proze. Podaci već postoje kao upitljivi
servisi s geometrijom.**

Grad Zagreb objavljuje podatke kroz javne ArcGIS FeatureServere. Geometrija je
**već u SRID 3765** — istom sustavu koji baza koristi. To u jednom potezu
uklanja tri najveća rizika iz §7: geokodiranje, LLM ekstrakciju i preciznost
lokacije.

### Kapitalna ulaganja — 2018. do 2024.

```
https://services8.arcgis.com/Usi0jGQwMmBUpFjr/arcgis/rest/services/
    KapitalnaUlaganja2024_novo/FeatureServer/0/query
    ?where=1=1&outFields=*&returnGeometry=true&f=json
```

**161 zapis za 2024.** Polja: `Vrsta_objekta`, `naziv`, `Adresa`,
`Opis_radova`, `Obveza`, `plan24` (iznos u EUR), plus točkasta geometrija.

Stvarni redak:

```json
{"Vrsta_objekta":"USTANOVE KULTURE",
 "naziv":"Centar za kulturu Novi Zagreb",
 "Adresa":"Trg Narodne zaštite 2",
 "Opis_radova":"izrada projektne dokumentacije",
 "plan24":100000,
 "geometry":{"x":457085.81,"y":5069945.47}}
```

`Opis_radova` nosi fazu („izrada projektne dokumentacije", „izgradnja",
„rekonstrukcija") — to je naš `Status` bez ikakve ekstrakcije.

Kategorije (`Vrsta_objekta`), svega osam, mapiraju se ravno na `Categories`:

`OBJEKTI SOCIJALNE SKRBI` · `OBNOVA OBJEKATA OŠTEĆENIH POTRESOM` ·
`PREDŠKOLSKE USTANOVE` · `ŠKOLSKI OBJEKTI` · `SPORTSKI OBJEKTI` ·
`USTANOVE KULTURE` · `ZAŠTITA SPOMENIKA KULTURE` · `ZDRAVSTVENI OBJEKTI`

⚠️ **Ograničenje:** ovaj sloj pokriva **samo društvene objekte**. Tramvajske
pruge, ceste, otpad i stadioni nisu unutra.

### Javni arhitektonsko-urbanistički natječaji — 2003. do 2025.

```
.../javni_natjecaj/FeatureServer/0/query
```

Ovo je najbliže gotovom registru planiranih zahvata:

| Polje | Vrijednosti |
|---|---|
| `STATUS_` | **NEIZGRAĐENO · IZGRAĐENO · NEPOZNATO** |
| `STATUS_NATJECAJA` | PROVEDEN · U TIJEKU · VERIFICIRAN PROGRAM · OBUSTAVLJEN |
| `NAMJENA_OB` | DRUŠTVENA INFRASTRUKTURA · **INFRASTRUKTURA** · **ZELENA INFRASTRUKTURA** · SPORT I REKREACIJA · GOSPODARSKA · STAMBENA · GROBLJA · MJEŠOVITA |
| `GODINA_` | 2003–2025 |
| `IME_GC` | gradska četvrt, **već dodijeljena** |
| `PUNI_NAZIV`, `KR_NAZ_LOK` | naziv i lokacija |

`STATUS_ = NEIZGRAĐENO` uz noviju godinu je **točno definicija „planirano, još
nije izvedeno"** — i to je gradski podatak, ne naš zaključak.

### GUP kao servisi, uključujući prijedlog u javnoj raspravi

Na istom serveru postoje slojevi s nastavkom `_JR_PJR_swipe`
(`1_namjena_GUP…`, `3a_promet_GUP…`, `3b_energija…`, `3c_voda…`,
`4a_urbana_pravila…`, `4c_zastita…`).

`JR` / `PJR` = važeći plan naspram **prijedloga u javnoj raspravi**. Razlika
između ta dva sloja za konkretnu lokaciju je doslovno „što se planira
promijeniti ovdje" — i to je vjerojatno najvrjedniji, a najmanje očit izvor.

### Ostali korisni slojevi na istom serveru

`Geoportal_planirana_namjena` · `GUP_GZ_planirana_namjena_*` ·
`investicije_lokacija_invest_objekata` · `GranicaPPlanova` ·
`Gospodarenje_otpadom_view`

### zagreb.hr/razvojni-projekti

Osam velikih urbanih transformacija, svaka sa svojom stranicom: **Gredelj ·
Blok Badel · Ciglana · Zagrepčanka · Paromlin/Trešnjevka · Potok Črnomerec ·
Park Novi Zagreb · Klara_Nova**. Malo stavki, velik učinak — kandidati za ručni
unos, ne za scraping.

### Što NIJE pokriveno nijednim od gornjih

Iz proračuna za 2026. poznati veliki zahvati: tramvajska pruga Sarajevska,
tramvaj Heinzelova, nova Branimirova i Kolakova, Centar za gospodarenje
otpadom, stadion Maksimir, stanovi Podbrežje. Za njih zasad nema strukturiranog
sloja — ostaju za ručni unos ili kasniju fazu.

### Tehničke napomene

- Odgovor nosi `exceededTransferLimit: true` → obavezna paginacija
  (`resultOffset` / `resultRecordCount`).
- `returnDistinctValues=true` daje popis kategorija bez povlačenja svih zapisa.
- Servisi su javni i bez autentikacije. Prije produkcijske upotrebe provjeriti
  uvjete korištenja i navesti izvor u izvještaju.
- Slojevi se mijenjaju po godinama (`KapitalnaUlaganja2024_novo`) — imena nisu
  stabilna, pa popis slojeva treba biti **konfiguracija, ne konstanta u kodu**.

## 7. Scraping — što je realno

> **Ažurirano nakon izvidnice (§6a).** Za tri glavna izvora scraping proze
> **otpada** — ArcGIS servisi vraćaju strukturirani JSON s geometrijom. Ono
> ispod vrijedi samo za medije i za velike zahvate iz §6a koji nemaju svoj sloj.

Iskreno: **ovo je bitno teže od scrapinga oglasa**, i vrijedi to reći prije nego
se uloži tjedan dana.

Oglasi su strukturirani: cijena, kvadratura, sobe, na nekoliko portala s
dosljednim HTML-om. Gradski projekti su **proza raspršena po heterogenim
izvorima**, često u PDF-ovima, često bez ijedne koordinate.

Što to znači u praksi:

- **Ekstrakcija je NLP problem, ne parsiranje.** „Što je projekt, gdje je, u
  kojoj je fazi, kad" iz rečenice u odluci gradske skupštine. LLM tu pomaže, ali
  LLM koji čita novinski članak **halucinira detalje** — a ovaj podatak ulazi u
  dokument koji utječe na kupnju nekretnine.
- **Zato LLM smije samo predlagati.** Izvlači kandidata, ostavlja `IsConfirmed
  = false`, obavezno sprema `SourceUrl` i doslovan citat iz kojeg je zaključio.
  Operater vidi tvrdnju i izvor jedno pored drugog.
- **Duplikati su pravilo, ne iznimka.** Isti projekt pojavljuje se u nabavi, u
  odluci i u tri članka. Treba deduplikacija po naslovu + blizini + vremenu.
- **Podaci zastarijevaju.** Projekt otkazan lani, a naš redak ga i dalje broji
  kao plus, gori je od nepostojanja. Otuda `LastVerifiedAt` i periodična
  ponovna provjera.
- **Pravno i reputacijski:** poštovati `robots.txt` i uvjete korištenja, i nikad
  ne prepričavati novinsku tvrdnju kao činjenicu. Svaka stavka u izvještaju nosi
  izvor, datum i status.

Preporučeni redoslijed: **prvo strukturirani izvori** (GUP/DPU, EOJN) gdje
scraping zapravo znači „uvoz". Tek kad to radi, dodati otkrivanje iz medija kao
najniži sloj pouzdanosti.

---

## 8. Kako ulazi u izvještaj

Bez novih sekcija — koristimo postojeće:

- **1.5 Teritorijalna pripadnost i rizici** — popis potvrđenih projekata u
  dohvatu, sa statusom, udaljenošću, rokom i izvorom.
- **SWOT** — odobreni plus-projekti u „Prilike", minus-projekti u „Prijetnje"
  (preko `extraThreats`, koji već postoji).
- **Zaključna rečenica** — može spomenuti da je u tijeku zahvat koji mijenja
  sliku lokacije.

Formulacija mora ostati oprezna: **„planirano", „prema izvoru X od datuma Y"**,
nikad „bit će". Isto načelo kao kod cijene, koja uvijek ide s razinom.

---

## 9. Rizici

| Rizik | Mjera |
|---|---|
| Kriva lokacija iz teksta | `LocationPrecision`, bez fallbacka na centar, potvrda u Manageru |
| Halucinirana tvrdnja iz LLM ekstrakcije | LLM samo predlaže; obavezan citat + `SourceUrl`; ništa bez potvrde |
| Zastarjeli podatak | `LastVerifiedAt`, periodična provjera, status `otkazano` |
| Predznak koji vrijedi za jedne, a ne za druge | Predznak po kategoriji + ručno nadjačavanje |
| Pravna izloženost | Sve označeno kao plan, s izvorom i datumom; nikad kao činjenica |
| Prenosivost | Kategorije, statusi, pragovi i nazivi — sve u tablicama, ništa u kodu |

---

## 10. Faze

> **Izvedba (9. 8. 2026.):** faze A, B i C izvršene prema
> [`TASK-planned-projects.md`](TASK-planned-projects.md). Što se pokazalo
> drukčijim od ovog plana:
>
> - **Imena tablica.** Plan §3 zamišlja jednu `PlannedProjects` +
>   `PlannedProjectLevels`. Zadaća radi s dvije — `PlannedProjectSources`
>   (konfiguracija scrapera) i `PlannedProjectCandidates` (red za pregled) — a
>   `PlannedProjectLevels` je izričito izbačen u fazu E. Tako izvori i kandidati
>   ostanu odvojeni od ocjene.
> - **`ContentHash` se računa nad mapiranim poljima**, ne nad sirovim JSON-om
>   (TASK §4.1) — promjena redoslijeda polja u izvoru onda ne laže kao promjena.
> - **`geom_4326` je običan stupac + trigger**, ne generirani: ArcGIS može dati
>   geometriju izravno (točka/linija/poligon); trigger je gradi iz Lat/Lon samo
>   kad izvor nema geometriju, i nikad ne fallbacka na centar grada.
> - **Uvoz je idempotentan** po `(SourceId, ExternalId)`; operaterova odluka
>   (`ReviewStatus`) se ne mijenja osim u `'promijenjeno'` kad se izvor promijeni.
> - Provjere: `dotnet build` + `dotnet test` (32/32) zeleni; `reportSync` (22/22)
>   nepromijenjen — ništa nije ušlo u ocjenu ni izvještaj.
> - **Nije odradivo bez žive baze + mreže:** primjena migracija, „Pokreni sve" i
>   test drugog runa (bez duplikata / `promijenjeno`) zahtijevaju backend bazu i
>   dohvat ArcGIS servisa — provjeriti nakon deploya `check-plannedprojects-migrations.sql`.

> **Izvedba faze D (21. 10. 2026.):** blok „Planirani gradski zahvati u
> blizini" pod ključem `planned_projects` u Wordu, PDF-u, na `/report/:id` i na
> `/analiza` kad je sekcija plaćena. Drukčije od §8:
>
> - **Ne u SWOT i zaključak, nego samo popis u 1.5.** SWOT „Prilike/Prijetnje"
>   traži predznak po kategoriji — to je povezivanje s `Categories`, dakle
>   faza E. Ocjena se ne mijenja (test: snimka je identična osim polja).
> - **Radijus i navod su po izvoru**, novi stupci
>   `PlannedProjectSources.ReportRadiusMeters` (50–5000, zadano 1000) i
>   `ReportCitation` („Kapitalna ulaganja Grada Zagreba 2024."; NULL = Name) —
>   `add-plannedproject-source-report-fields.sql`, Manager → Uredi izvor.
> - **Samo `prihvaceno`**, preciznost `exact`/`street`, bez statusa
>   `gotovo`/`otkazano`. `promijenjeno` ne ide van dok se ponovno ne potvrdi.
> - **Rečenicu slaže model** (`utils/plannedProjects.js`): „Oko 920 m
>   istočno: … — faza (izvor s godinom)". Izvor bez godine u navodu dobije
>   planiranu godinu ili „preuzeto GGGG.". Isti zahvat u dva proračuna ostaje
>   jednom, iz novijeg.
> - Provjereno na Korajca 37 protiv živog servisa: DV Malešnica ~470 m JI,
>   OŠ i DV Jankomir ~266 m S, DZ Špansko ~923 m I (+ OŠ Ante Kovačića ~772 m I).
>   Na bazi i s operaterovim prihvaćanjem NIJE provjereno (nema žive baze).

| Faza | Sadržaj | Rezultat |
|---|---|---|
| **A** | Migracija: `PlannedProjects` + `PlannedProjectLevels` + geometrija, indeksi, trigger. Seed kategorija | Tablica postoji, prazna |
| **B** | Manager tab „Planirani projekti": unos, uređivanje, potvrda, karta | Ručno punjenje radi. **Ovdje se već vidi vrijednost** |
| **C** | Uvoz s ArcGIS servisa (`KapitalnaUlaganja*`, `javni_natjecaj`) → nepotvrđeni kandidati. Bez geokodiranja, geometrija dolazi gotova u 3765 | Red za potvrdu se puni sam |
| **D** | Prikaz u izvještaju, `IsInformationOnly = true` — vidljivo, **ne ulazi u ocjenu** | Vidimo kako izgleda bez rizika |
| **E** | Tek nakon što D izgleda dobro: uključivanje u scoring preko `PlannedProjectLevels` | Utječe na ocjenu |
| **F** | GUP: razlika važeći ↔ prijedlog u javnoj raspravi (`*_JR_PJR_swipe`) | „Što se planira promijeniti na ovoj lokaciji" |
| **G** | Otkrivanje iz medija kao najniža razina pouzdanosti | Šire pokrivanje |

**Preporuka: ne preskakati D.** Uključiti u ocjenu prije nego vidimo kako
podaci izgledaju u praksi teško je povući — dijeljeni izvještaji su zamrznuti
snapshoti i ostaju s ocjenom koju su dobili.

Faze A i B su same po sebi upotrebljive: i bez ijednog scrapera, ručno unesenih
dvadesetak stvarnih projekata u Zagrebu već je nešto što konkurencija nema.

---

## 11. Otvorena pitanja

1. ✅ Predznak: po kategoriji + `IsNegativeOverride` po projektu (§2.3).
2. ✅ Riješeno izvidnicom: ArcGIS servisi Grada Zagreba (§6a).
3. ✅ Riješeno izvidnicom: nemaš ih u bazi, ali grad ih objavljuje kao servise
   sa statusom (`javni_natjecaj.STATUS_`) — faza C je puno kraća nego što je
   plan pretpostavljao.
4. ❓ Tko potvrđuje? Zasad samo vlasnik. Multi-tenant potvrđivanje je otvoreno
   za Sprint 1 i ne blokira ovu fazu.
