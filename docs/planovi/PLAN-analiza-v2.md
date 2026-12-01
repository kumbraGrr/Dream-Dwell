# PLAN — /analiza v2: pristupni linkovi, paritet s kartom, jedna ocjena

Namijenjeno modelu koji nastavlja rad. Nastavak je na `ROADMAP-customer-portal.md`
(koraci 1–3 gotovi, korak 4 „faza E" nije). Ovaj dokument ga ne zamjenjuje nego
dodaje tri bloka i mijenja im redoslijed.

**Prije prve izmjene pročitaj:** `AGENTS.md` (tvrda pravila — migracije, gating,
struktura projekata), `AI_CONTEXT.md` (arhitektura izvještaja, „jedan model, više
renderera"), `HANDOFF-customer-portal.md`, `ROADMAP-customer-portal.md`.

---

## Odluke koje su već donesene — ne preispituj ih

| Pitanje | Odluka | Zašto |
|---|---|---|
| Vidljivost URL-a | **AES-GCM šifrat uz sažetak**, ključ iz konfiguracije | Admin mora moći ponovno vidjeti link; dump baze bez ključa ostaje bezvrijedan |
| Brisanje linka | **Trajno, uz potvrdu** | Traženo izričito; `ON DELETE CASCADE` već postoji u shemi |
| Ocjena po paketu | **Ocjenjuje se nad svime, prikazuje filtrirano** | Postojeće pravilo iz koraka 2; ovaj plan ga popravlja tamo gdje je prekršeno |

---

## STANJE — 18.08., nakon pregleda

Blokove 1 i 2 napisao je jedan model, pregledao ih i dopunio drugi. Blok 3 nije
počet. Ovo je jedino mjesto na kojem piše dokle se stiglo — dopuni ga.

| Blok | Stanje | Napomena |
|---|---|---|
| 1 — linkovi (brisanje + URL) | **napisano** | `CustomerTokenCipher`, `{id}/link`, `DELETE {id}`, Manager UI, migracija |
| 2 — jedna ocjena | **napisano** | `CustomerScoreService` + `POST /api/customer/score`; frontend prebačen |
| 3 — paritet s kartom | **karta gotova** | Faza E + `ReadOnlyMap`; ostaju poligoni, osunčanost, zone, planovi |

### Što je provjereno, a što nije

Prošlo: `backendUsings.test.js` (2/2), `reportSections.gate.test.js` (8/8, s
novim pravilom niže), `CustomerAnalysis.test.js`, `CustomerResultScreen.test.js`,
`customerSession.test.js`, `reportSections.cache.test.js` — **51 test**.

**C# JE PREVEDEN I TESTOVI PROLAZE — 89/89.** Sva četiri projekta (Core,
Infrastructure, Business, DreamDwell) i testni projekt prevode se bez greške.

Kako je to izvedeno, jer `dotnet` nema ni na razvojnom stroju ni u sandboxu, a
nuget.org je ondje blokiran: .NET SDK 8 iz Ubuntu repozitorija, izvor prenesen
kao arhiva, a ovisnosti uzete iz **već prevedenog `bin/Debug/net8.0`** s
razvojnog stroja (94 DLL-a). Prevodi se `csc`-om, projekt po projekt, istim
redoslijedom kojim ide MSBuild, uz prave `*.GlobalUsings.g.cs` iz `obj/`
umjesto pogađanja implicitnih usinga. Skripta je bila privremena i nije ostala
u repou; postupak je zapisan ovdje da se ne izmišlja ponovno.

To NIJE zamjena za `dotnet build` na stroju s NuGetom: ovisnosti su od 9.8. i
ako se doda novi paket, ovaj postupak ga neće imati.

**Nađeno tim prevođenjem:** oba `CustomerScoreParityTests` — jedina koja dokazuju
da paket ne mijenja ukupnu ocjenu — **nikad nisu prošla**. Testni kontekst
ignorira jsonb stupce koje InMemory ne zna, ali je popis bio pogođen napamet i
promašio `PlannedProjectCandidate.RawJson`, pa je padala već validacija modela.
Testovi su bili napisani, ne pokrenuti. Popravljeno jednim retkom; sada prolaze
i tvrde ono zbog čega postoje: isti `TotalScore`, različit broj redaka.

**`npm run build` PROLAZI, a cijeli frontend suite je 320/320** (tri uzastopna
pokretanja, bez nestabilnosti). Build ima dva upozorenja, oba starija od ovog
posla; u nijednoj dirnutoj datoteci nema nijednog.

Izvedeno u sandboxu: `npm install` iz npm registryja (`npm ci` ne prolazi jer
`package-lock.json` i `package.json` **nisu usklađeni** — zatečeno stanje,
neovisno o ovom poslu, ali vrijedi ga popraviti). Verzije paketa zato mogu
odstupati od onih na razvojnom stroju.

**Nađeno punim suiteom:** `CustomerResultScreen.test.js` je bio NESTABILAN —
pet testova je padalo u punom pokretanju, a prolazilo izdvojeno. Uzrok: sidro
čekanja moglo je ispasti tablica ocjena, koja se otkad ulaz gradi backend
(`/customer/score`, BLOK 2) pojavljuje PRIJE nego model završi. Čekanje bi
završilo prerano i sljedeća provjera pala bi na sekciji koja samo kasni. Sidro
sada mora biti sekcija IZ MODELA — zastavica u `SECTION_MARKER`.

Pouka koja vrijedi šire: pokretanje jednog testa nije provjera. Isti test u
punom suiteu ima drukčiji raspored i drukčije vrijeme.

**JOŠ NIJE provjereno:** mjerenje iz koraka 2a nad živom bazom (treba pokrenut
backend i baza), migracija `add-customer-token-ciphertext.sql` (treba baza), i
izgled `/report/:id` nakon faze E (treba oko).

**Migracija `add-customer-token-ciphertext.sql` nije pokrenuta** nad bazom
(nitko je nije mogao pokrenuti odavde). Dok se ne pokrene, `TokenCipher` ne
postoji i „Prikaži link" vraća `link_unavailable` za sve.

### Nađeno i popravljeno u pregledu

1. **`ScoreController` je ostao otvoren kupcu.** Blok 2 je kupca preselio na
   `/customer/score`, ali je stara vrata ostavio otključana: klasa je i dalje
   nosila `CustomerAuth.Scheme`, a njezin `ScoreCalculationFromDataRequest` nosi
   VEZANE liste `PointPois`/`PolygonPois`. Kupac je time mogao poslati vlastiti
   popis POI-ja i dobiti ocjenu nad skupom koji sam bira — točno ono što je blok
   2 zatvarao. Filtriranje redaka tu ne pomaže: ono čisti izlaz, a problem je
   ulaz. Ista greška i isti popravak kao kod `RoutingController`.
   → `ScoreController` je sada samo interni JWT.
   → Novo pravilo u `reportSections.gate.test.js`: vezana lista POI-ja i kupčeva
   shema ne smiju stajati na istom kontroleru. **Provjereno da pada** kad se
   shema vrati (prijavi `ScoreController.cs`).

2. **Ključ za šifrat nigdje nije bio dokumentiran ni proslijeđen.**
   `docker-compose` prosljeđuje varijable pojedinačno, pa `Customer__TokenCipherKey`
   ne bi stigao u kontejner ni da ga netko upiše u `.env`. Kako šifriranje
   namjerno pada tiho, „Prikaži link" nikad ne bi proradio i nigdje ne bi pisala
   greška. → `.env.example` + oba composea (`CUSTOMER_TOKEN_CIPHER_KEY`,
   `CUSTOMER_TOKEN_CIPHER_KEY_ID`).

3. **Zapis u log lagao je pri neuspjehu.** `{id}/link` je pisao „link otkriven"
   prije nego što je znao je li otključavanje uspjelo. Trag koji laže gori je od
   traga kojeg nema. → Zapis ide nakon uspjeha.

4. **Test se raspao na promjeni koja je ispravna.** Ocjene više ne čekaju POI-je,
   pa se kartica s ocjenama pojavi prije nego model završi;
   `CustomerResultScreen.test.js` je to koristio kao sidro. → Sidro je sada
   sekcija iz modela.

### Faza E — izvedeno

`src/components/report/`: `SubSection`, `ScoreGrid`, `WalkabilityTable`,
`SwotGrid`, `ProfilesTable`, `SolarMonthlyBars`, `scoreScale`. Oba potrošača su
prebačena — `SharedReportView.js` i `CustomerResultScreen.js` crtaju iste
komponente. Markup i `sr-*` klase prepisani su doslovno, pa javni izvještaj
izgleda kao prije.

Kupčeva je stranica time dobila ono što je izvještaj oduvijek imao: ocjene kao
kartice s trakom i najbližom udaljenošću (prije dva stupca), profile s četiri
stupca (prije dva — ocjena bez „Što traži" je brojka bez mjerila) i SWOT sa sva
četiri kvadranta i kad je koji prazan (prije su prazni ispadali, pa je izgledalo
kao da prijetnje nisu ni gledane).

Izvršni kriteriji, oba zelena: `grep -rn "fetch|API_BASE_URL"
src/components/report/` vraća 0, a `report.purity.test.js` provjerava isto nad
kodom bez komentara. `report.render.test.js` zaključava ono što se tiho gubi:
broj stupaca, prag na kojem se sekcija uopće crta, PascalCase iz starih snimaka.

**Dvije stvari koje sljedeći mora znati.** `report.css` nosi KOPIJU `sr-*`
pravila iz `SharedReportView.css` — rezanje pravila iz datoteke s `@media print`
blokovima, bez vizualne provjere, nije se isplatilo. Kopija je zaključana testom
koji uspoređuje oba popisa po selektoru i pada na prvom razilaženju; kad se
ekstrakcija dovrši, blokovi izlaze iz `SharedReportView.css`, a on ih dobiva
`@import`-om. I: `SharedReportView.js` **nema nijedan test** — provjeren je samo
prevođenjem i time da nijedan maknuti simbol nije ostao u upotrebi. Kako
izgleda nakon ove izmjene, nitko još nije vidio.

### Karta na `/analiza` — izvedeno

`report/ReadOnlyMap.js`. Ne montira `AssetMapRefactored` i nikad neće: interna
karta je alat čije se kontrole ne mogu pouzdano „sakriti" — prva sljedeća izmjena
vratila bi neku od njih na kupčev ekran a da nitko ne primijeti. Zasebna
komponenta fizički nema nijedan takav handler.

Što crta: lokaciju, sadržaje u okolici (jedan GeoJSON sloj s krugovima, ne marker
po točki — kategorija zna nositi stotine točaka i toliko DOM markera zaledi
mobitel), legendu s brojem po kategoriji, i izokrone preko `map/ContourLayer` —
**istog** koji crta internu kartu, pa isti raspon pješačenja ima istu boju na oba
ekrana.

Dvije stavke ponude, ne jedna: `map_overview` daje kartu, `iso_maps` obojane
pojaseve dosega. Kupac može dobiti jedno bez drugog; spajanje bi prodalo jedno,
a dalo oboje.

`ReadOnlyMap.test.js` gleda ŠTO JE PROSLIJEĐENO karti, ne kako izgleda:
nabraja handlere i pada ako se pojavi ijedan osim `onLoad` (kadar) i `onClick`
(naziv sadržaja). Odabir lokacije klikom bi se ovdje odmah vidio.

**Test je odmah zaradio svoj trošak.** `import Map from 'react-map-gl/maplibre'`
zasjenio je ugrađeni `Map`, pa je `new Map()` u istoj datoteci pokušao
instancirati React komponentu i srušio render. Pregledom se to ne vidi — izgleda
kao svaki drugi uvoz u ovom repou.

### Što na karti još nedostaje

Poligoni pokrivenosti (`polygon_coverage`): `get-polygons` je kupcu otvoren i
filtriran, ali kupčeva ga stranica još ne dohvaća. To je sljedeći, i najmanji,
korak — dohvat u `customerSession.js` plus jedan `Source`/`Layer` u
`ReadOnlyMap`. Poslije toga: osunčanost, zone, prostorni planovi, javni prijevoz.

### Dug koji je pregled ostavio svjesno

`CustomerScoreService` je **ručno zrcalo** lanca `ConfigController.GetPoints/GetPolygons`
→ `SearchBox.js` → `ScoreResults.js`. To je drugi izvor istine za isti upit i
prekršaj pravila „jedan model, više renderera" — prihvaćen jer je ulaz morao
prestati putovati kroz preglednik, a spajanje tih putova traži refaktor
`ConfigController`-a kakav se ne radi bez prevodioca.

Zna se čime se plaća: promjena u `GetPoints` koja se ne prenese ovamo tiho
razilazi ocjenu karte i kupčeve stranice, a nijedan test to danas ne hvata.
**Prvi zadatak nakon što `dotnet build` prođe**: izvući zajednički upit u servis
koji zovu oba puta, ili napisati test koji uspoređuje njihove izlaze nad istom
točkom. Dok toga nema, komentar u datoteci je jedino što drži paritet.

---

## Redoslijed — i zašto baš takav

```
BLOK 2 (ocjena)   ← PRVI. Paritet koji stoji na krivoj brojci je paritet u krivo.
BLOK 1 (linkovi)  ← Samostalan, ne ovisi ni o čemu. Može i paralelno.
BLOK 3 (paritet)  ← ZADNJI, i tek nakon faze E.
```

Blok 3 je najveći i jedini koji se može napraviti loše na način koji se poslije
teško vraća. Ako ga počneš prije bloka 2, kupčev ekran će pokazivati brojku koja
se razlikuje od karte, a ti ćeš tu razliku pripisati novom kodu.

---

# BLOK 1 — Pristupni linkovi: brisanje i vidljiv URL

## Zašto uopće postoji problem

`CustomerTokenService.HashToken` sprema samo SHA-256 sažetak. Plaintext postoji
točno jednom, u odgovoru na izdavanje. To je bila ispravna odluka za lozinku, ali
token nije lozinka: on već putuje kupcu e-poštom u čitljivom obliku i sjedi u
njegovoj adresnoj traci. Prijetnja od koje se branimo nije „admin vidi token"
nego „dump baze daje radne linkove".

Zato: **sažetak ostaje** (po njemu radi provjera, brzo i s jedinstvenim
indeksom), a **uz njega ide reverzibilan šifrat** kojem ključ nije u bazi.

## 1a. Migracija

Nova datoteka `backend/Commands/add-customer-token-ciphertext.sql`, idempotentna.

```sql
BEGIN;
SET LOCAL search_path TO public;

-- Šifrirani token (AES-GCM), base64: nonce(12) || ciphertext || tag(16).
-- Sažetak OSTAJE i dalje je jedino po čemu se token provjerava.
-- NULL = token izdan prije ove migracije; njemu se URL ne može prikazati.
ALTER TABLE "CustomerAccessTokens"
    ADD COLUMN IF NOT EXISTS "TokenCipher" text NULL;

-- Kojim je ključem šifrirano — da rotacija ključa ne znači gubitak svih linkova.
ALTER TABLE "CustomerAccessTokens"
    ADD COLUMN IF NOT EXISTS "TokenCipherKeyId" text NULL;

COMMIT;
```

**Po `AGENTS.md`: ispiši kompletan SQL u chatu.** Korisnik ga pokreće ručno
(pgAdmin/psql). Ne pretpostavljaj da je izvršen — `TokenCipher` mora biti
nullable upravo zato što kod mora raditi i prije migracije.

## 1b. Servis za šifriranje

Nova datoteka: `backend/WebApplication1/Services/Customer/CustomerTokenCipher.cs`
(u korijenu `WebApplication1/`, **ne** u `Infrastructure/` — vidi `AGENTS.md`).

```csharp
public interface ICustomerTokenCipher
{
    bool IsConfigured { get; }
    string KeyId { get; }
    string? Protect(string plainToken);          // null kad ključ nije postavljen
    string? Unprotect(string cipher, string? keyId);  // null kad se ne da otključati
}
```

Zahtjevi:

- `AesGcm`, nonce **12 bajtova iz `RandomNumberGenerator`, nikad fiksan**. Isti
  nonce s istim ključem kod GCM-a ruši cijelu shemu, a ne samo jednu poruku.
- Ključ iz konfiguracije: `Customer:TokenCipherKey` (base64, 32 bajta) i
  `Customer:TokenCipherKeyId` (npr. `k1`). Nikad iz koda, nikad iz baze.
- **Ključ nije postavljen → `IsConfigured == false`, `Protect` vraća `null`.**
  Izdavanje tokena mora i dalje raditi; samo se URL poslije ne može prikazati.
  Padati ovdje bi značilo da kriva konfiguracija ruši prodaju.
- `Unprotect` s krivim `keyId` vraća `null`, ne baca. Rotacija ključa ne smije
  srušiti popis linkova — smije samo sakriti URL starijih.

Registracija u `Program.cs` uz ostale customer servise (~redak 364):
`builder.Services.AddSingleton<ICustomerTokenCipher, CustomerTokenCipher>();`

**Test** (`DreamDwell.Tests/CustomerTokenCipherTests.cs`): round-trip vraća
original; dva šifriranja istog tokena daju **različit** izlaz (dokaz da je nonce
slučajan); `Unprotect` s drugim ključem vraća `null`; bez ključa `Protect` vraća
`null`, a ne iznimku.

## 1c. Backend — dva nova endpointa

`Controllers/CustomerTokensController.cs` (ostaje `[Authorize]`, interni JWT):

**Šifriranje pri izdavanju.** U `Create`, uz `TokenHash`, upiši i
`TokenCipher = _cipher.Protect(plain)` te `TokenCipherKeyId = _cipher.KeyId`.

**`GET /api/customer-tokens/{id}/link`**

```
200 { "url": "https://…/analiza#t=…" }
404 { "error": "link_unavailable" }   // nema šifrata (stari token) ili nema ključa
```

- `baseUrl` iz query parametra, kao kod izdavanja (`window.location.origin`).
  Ne oslanjaj se na `Host` — iza dva nginxa nije pouzdan.
- **Zabilježi svako otkrivanje.** `_logger.LogInformation` s korisnikom iz
  `CurrentUser()` i `tokenId`. Vjerodajnica koja se može ponovno pročitati traži
  trag tko ju je čitao; bez toga se zloupotreba ne razlikuje od normalnog rada.
- Vrati URL, **ne goli token**. Manager treba link, a golim tokenom se lakše
  slučajno rukuje krivo.

**`DELETE /api/customer-tokens/{id}`**

```
200 { "deletedAnalyses": 12 }
404 kad ne postoji
```

- Prije brisanja prebroji `CustomerAnalysisLog` za taj token i vrati broj —
  sučelje ga pokazuje u potvrdi.
- Brisanje je `Remove` + `SaveChanges`; FK `ON DELETE CASCADE` počisti evidenciju.
- **Ne diraj `Revoke`.** Povlačenje i brisanje su dvije radnje: povučeni token
  ostaje kao dokaz da je pristup postojao, obrisani nestaje. Obje moraju
  postojati.

**Zamka:** ne dodavaj `[AllowAnonymous]` ni kupčevu shemu na ovaj kontroler.
Token koji može pročitati token može sam sebi izdati pristup.

## 1d. Manager — `CustomerTokensManager.js` + `config/customerTokens.js`

U API sloj dodaj `fetchCustomerTokenLink(id, baseUrl)` i `deleteCustomerToken(id)`.

U tablicu, u stupac s radnjama:

- **„Prikaži link"** — dohvati URL, prikaži ga u istom `ctm-issued` okviru koji
  već postoji za novoizdani token (ne izmišljaj drugi), s gumbom „Kopiraj".
  Kad backend vrati `link_unavailable`, poruka mora biti konkretna: *„Ovaj link je
  izdan prije nego što je uključeno spremanje URL-a. Izdaj novi link za tog
  kupca."* — a ne „greška".
- **„Obriši"** — `window.confirm` koji izričito piše što nestaje:
  *„Trajno obrisati link za „X"? Nestaje i N zabilježenih analiza. Nepovratno."*
  Broj `N` dohvati prije potvrde (`{id}/usage` već postoji) ili ga uzmi iz
  odgovora i prikaži nakon brisanja — prvo je bolje.

**Kriterij prihvaćanja:**
- Izdaj link → zatvori okvir → „Prikaži link" vrati **isti** URL koji je
  prikazan pri izdavanju, i taj URL otvara `/analiza` kao aktivan.
- Obriši link → nestaje s popisa; `SELECT count(*) FROM "CustomerAnalysisLog"
  WHERE "TokenId" = …` vrati 0.
- U bazi: `SELECT "TokenHash", "TokenCipher" FROM "CustomerAccessTokens"` —
  `TokenCipher` **nije** jednak plaintext tokenu ni njegovom base64 zapisu.
- Bez `Customer:TokenCipherKey` u konfiguraciji: izdavanje i dalje radi,
  „Prikaži link" javlja da nije dostupno.

---

# BLOK 2 — Jedna adresa, jedna ocjena

## Što je utvrđeno čitanjem koda

Postoje **tri** puta do ukupne ocjene i jedan od njih dokazano dobiva drukčiji
ULAZ.

**Karta (`/map`)** — `components/ScoreResults.js` gradi zahtjev za
`POST /Score/calculate-science` i šalje:
`pointPois` (iz `genericMarkers` + `genericTypedMarkers`, bez `isInformationOnly`),
`polygonPois` (iz `configPolygons`, s `containsLocation`, `onlyCountWhenContainsLocation`,
`analysisRadiusMeters`), `distanceDecayFactor` i `categoryImportance`.

**DOCX/PDF/shared** — `utils/reportContext.js` prosljeđuje **isti**
`scoresData` objekt koji je karta već dobila; `buildShareReportSnapshot.js:653`
uzima `scoresData.totalLocationScore` i **ništa ne preračunava**. Generatori ga
samo formatiraju (`detailsPdfGenerator.js:359`, `detailsDocxGenerator.js:768`).
**Po konstrukciji su karta i izvještaj ista brojka.**

**Kupčeva stranica (`/analiza`)** — `utils/customerSession.js#fetchCustomerScores`
šalje na isti endpoint:
- `polygonPois: []` — **nijedan poligon**,
- **bez** `distanceDecayFactor`,
- **bez** `categoryImportance`,
- a `pointPois` gradi iz odgovora `Config/get-points` koji je **već filtriran po
  sekcijama** (`ICustomerCategoryFilter`).

`ScoreController.cs:559` računa total preko `ComputeTotalScore(scienceResults,
allCategories, …)` — dakle nad **svim kategorijama iz baze**, a kategorija bez
poslanih POI-ja ulazi kao odsutna. Zato kupcu kojem je ugašen `education` škole
ne samo da ne uđu u prikaz nego **ne uđu ni u izračun**, i ista adresa dobiva
drugu ocjenu ovisno o paketu.

To je izravno kršenje pravila zapisanog u `CustomerCategoryFilter.cs:12`
(„OCJENJUJE SE NAD SVIME, PRIKAZUJE FILTRIRANO"). Brava je stavljena na izlaz
`ScoreController`-a, ali ne i na to da kupčev **ulaz** dolazi kroz filtrirani
`get-points`.

## 2a. Prvo izmjeri — ne popravljaj naslijepo

Prije ijedne izmjene, na **jednoj istoj adresi**:

1. `/map` → zabilježi ukupnu ocjenu i popis kategorija s ocjenama.
2. Iz istog stanja generiraj DOCX **i** PDF → zabilježi obje.
3. Otvori `/analiza` s tokenom **bez ijednog suženja** → zabilježi.
4. Otvori `/analiza` s tokenom kojem je ugašen `education` → zabilježi.

Zapiši sve četiri u komentar zadatka. Očekivanje iz analize koda: **1 = 2**,
**3 ≠ 1** (poligoni), **4 ≠ 3** (filtrirani ulaz).

**Ako 1 ≠ 2** — dakle karta i izvještaj se stvarno razilaze — analiza gore je
nepotpuna i moraš stati i tražiti uzrok prije nego išta mijenjaš. Tri mjesta na
kojima gledaj prvo: je li izvještaj generiran prije nego su ocjene stigle
(`scoresData.totalLocationScore === null`), je li `scoringMode.source` u
međuvremenu promijenjen (`localStorage` `dreamdwell.locationScoreSource`,
`config/scoringConfig.js`), i filtrira li `buildCategoryEntries()` kategorije
drukčije nego `keepCategory = count > 0` u `ScoreResults.js`.

## 2b. Ulaz u ocjenjivanje mora biti nefiltriran

Ovo je pravi popravak i **ne smije** se izvesti tako da kupcu procure podaci.

**Odabrani pristup: kupac ne šalje POI-je za ocjenjivanje.**

Danas frontend šalje POI-je koje je sam dohvatio. Za internog korisnika to ima
smisla — ocjenjuje se točno ono što je na karti. Za kupca nema: on ne smije
vidjeti sve POI-je, a ocjena mora biti nad svima. Dvije stvari koje se ne mogu
istovremeno zadovoljiti dok ulaz putuje kroz preglednik.

Zato: **novi endpoint koji ulaz uzima iz baze, ne iz zahtjeva.**

`POST /api/customer/score` (`CustomerAnalysisController` ili novi
`CustomerScoreController`):
- Tijelo: **prazno**. Lokacija se čita iz `CustomerAnalysisLog` po
  `X-Analysis-Id`, isto kao što `CustomerCommuteController` čita ishodište.
  (Vidi `ROADMAP-customer-portal.md`, „Put do posla — i rupa koju je otkrio":
  ishodište iz zahtjeva je vektor, ishodište iz evidencije nije.)
- Backend sam dohvati POI-je i poligone oko te točke — **isti upit koji
  `Config/get-points` i `get-polygons` rade prije filtriranja**.
- Izračuna total nad svime.
- Na izlazu filtrira **retke** kroz `ICustomerCategoryFilter`, kao i sada.
- `[RequiresAnalysis]`, `[RequiresSection("category_scores")]`? **Ne** — vidi
  zamku niže.

**Zamka koja poništava cijeli posao:** ne stavljaj `[RequiresSection("category_scores")]`
na taj endpoint. Zaključak, SWOT i profili hrane se ocjenama; kupcu koji je kupio
SWOT a ne i tablicu ocjena, gašenje endpointa ubilo bi ono što JEST platio.
Prikaz tablice već je zaključan u `CustomerResultScreen.js` (`can.scores`).
Ista logika kao za POI kategorije: računaj nad svime, prikaži plaćeno.

**Frontend:** `fetchCustomerScores` više ne gradi `pointPois` iz `points` nego
zove novi endpoint s praznim tijelom. Time nestaje i cijela pretvorba
`pointGeometryToWgs84` za potrebe ocjena — ostaje samo za prikaz.

**Zamka:** `groupItemsFromPoints` i `categoryMetaFromGroups` i dalje trebaju
`get-points` (za „Sadržaji u okolici", 15-minutnu četvrt i semantičke oznake).
Ne briši te pozive.

## 2c. Poligoni, decay i importance

Nakon 2b poligoni dolaze s backenda pa `polygonPois: []` više nije problem.
Ostaju dva:

- **`distanceDecayFactor`** — karta ga šalje iz svojih postavki. Za kupca uzmi
  vrijednost iz konfiguracije (`ClientScoring:*`), **ne** iz zahtjeva: kupac ne
  smije podešavati krivulju kojom se računa ono što kupuje.
- **`categoryImportance`** — na karti su to klizači internog analitičara. Kupcu
  se **ne** šalje. Zapiši to u komentar da netko ne „popravi" paritet tako da
  otvori kupcu podešavanje ocjene.

Posljedica koju treba svjesno prihvatiti i napisati: kupčeva ocjena bit će
jednaka ocjeni s karte **kad analitičar nije mijenjao importance klizače**. Ako
ih mijenja, karta je „što ja mislim", a izvještaj i kupčeva stranica su „što
sustav kaže". Ako to nije prihvatljivo, importance mora izaći iz preglednika u
konfiguraciju — ali to je zaseban zadatak, ne rješavaj ga usput.

## 2d. Test koji drži pravilo

`DreamDwell.Tests/CustomerScoreParityTests.cs`: isti ulaz, dva tokena (jedan bez
suženja, jedan s ugašenim `education`) → **isti `totalScore`**, različit broj
redaka u odgovoru. To je cijelo pravilo u jednoj tvrdnji.

Frontend: dopuni `utils/customerSession.test.js` tvrdnjom da tijelo poziva za
ocjene **ne sadrži nijedan ključ** (broji ključeve, ne provjerava imena — isto
načelo kao postojeći test za ishodište puta do posla).

---

# BLOK 3 — `/analiza` s mogućnostima karte

## Pravilo koje nadjačava sve ostalo u ovom bloku

`ROADMAP-customer-portal.md`, korak 3: *„ako se uhvatiš da pišeš paralelni
izračun ocjena ili teksta za kupca — stani i pitaj."* Isto vrijedi za prikaz.
`/report/:id` i `/analiza` već prikazuju isti sadržaj iz dva koda. Dodavanjem
karte i slojeva na `/analiza` bez zajedničkih komponenti dobio bi **treći**.

**Zato je faza E (korak 4) preduvjet, ne opcija.** Prvo izvuci iz
`SharedReportView.js` u `src/components/report/`: `SubSection`, tablicu ocjena,
walkability tablicu, SWOT, profile, mjesečne stupce osunčanosti. Tvrdo pravilo
odande vrijedi i ovdje: **komponente su čisto prikazne**, dohvat ostaje u
stranici. Kriterij: `grep -rn "fetch\|API_BASE_URL" src/components/report/` ne
vraća ništa.

## Što „kao map endpoint" konkretno znači

`/map` je interni alat: karta + Details panel + kontrole koje mijenjaju podatke i
postavke. Kupcu ide **samo gledanje**. Prevedeno u stavke, s postojećim ključem
sekcije uz svaku:

| Mogućnost karte | Ključ sekcije | Stanje | Napomena |
|---|---|---|---|
| Karta s lokacijom i POI markerima | `map_overview` | ✅ | `report/ReadOnlyMap.js` |
| Izokrone pješice/autom na karti | `iso_maps` | ✅ | Crta `map/ContourLayer`, isti kao interna karta |
| Config poligoni / pokrivenost | `polygon_coverage` | ✗ | `get-polygons` je otvoren i filtriran |
| Klasteri i popis POI po kategoriji | `objects_in_reach` | tablica ✅, karta ✗ | |
| 3D sjene | `map_3d` | ✅ | Radi |
| Osunčanost (sati po mjesecima) | `solar` | ✗ | Računa se u pregledniku (`solarMath.js`) |
| Buka | `noise` | ✅ | |
| Ocjene po kategorijama | `category_scores` | ✅ | Nakon bloka 2 |
| 15-minutna četvrt | `walkability_15min` | ✅ | |
| Tržišna cijena | `market_prices` | ✅ | |
| Udaljenost do centra | `center_distance` | ✗ | `CenterProximityConfig` gated |
| Put do posla | `commute_jobs` | ✅ | |
| Javni prijevoz po dobu dana | `public_transport` | ✗ | OTP gated |
| Prometne prognoze | `traffic_forecasts` | ✗ | |
| Prostorni planovi | `planned_projects` | ✗ | |
| Zone / teritorijalna pripadnost | `zones_membership` | ✗ | |
| Kriminal, potres | `crime`, `earthquake` | ✗ | `CRIME_UNIT_VERIFIED = false` — obavezna ograda |
| AI tumačenje | `ai_insight` | ✗ | Gated, plaća se po pozivu |
| Usporedba lokacija | `location_comparison` | ✅ | |

Radi ih **po jednu**, redom po vrijednosti za kupca, i svaku dovedi do kraja
(dohvat → brava → prikaz → test) prije sljedeće. Popis nije obveza da se sve
napravi u jednom prolazu.

## Karta na `/analiza` — jedini dio koji traži novu odluku

`AssetMapRefactored.js` je „jedina karta" i puna je kontrola koje kupcu ne smiju
postojati. **Ne montiraj je na `/analiza`.**

Umjesto toga: nova `src/components/report/ReadOnlyMap.js` — maplibre s markerima,
izokronama i poligonima kao **props**, bez ijednog handlera koji mijenja podatke.
Dopušteno: pan, zoom, klik na marker koji otvara popis (gledanje). Zabranjeno:
odabir lokacije klikom, uređivanje, prebacivanje izvora ocjene, bilo koja
poveznica na `/map` ili `/manager`.

`CustomerAnalysis.test.js` već ima blok *„bez ijedne kontrole za uređivanje"*
koji nabraja svaki gumb na ekranu. **Proširi ga na `CustomerResultScreen`**, ne
zaobiđi ga — taj test je jedino što stvarno drži to pravilo.

## Ograničen broj pretraga — što već postoji, a što ne

Postoji i radi: kvota po tokenu (`MaxAnalyses`, atomski `ExecuteUpdate`),
propusnica na 15 min vezana uz jednu lokaciju (`RequiresAnalysis`), rate limit po
tokenu (`AnalysesPerHour` 30, `CommutesPerHour` 60, `DataReadsPerHour` 240),
istek i povlačenje tokena.

Što treba dodati kako `/analiza` raste:

- **Svaka nova skupa mogućnost dobiva svoj rate limit**, ne dijeli tuđi. Već
  jednom naučeno na putu do posla: odredišta su jela kvotu analiza i kupac je
  dobivao „previše pretraga" usred posla koji je platio.
- **AI tumačenje i TomTom se plaćaju po pozivu** — njima limit po **analizi**, ne
  po satu, kao `MaxCommuteDestinations`.
- `DataReadsPerHour` stoji u `Program.cs` s defaultom 240, ali **nije u
  `appsettings.json`**. Dodaj ga da bude vidljiv i podesiv bez ponovnog prevođenja.

## Povlačenje mogućnosti

Već postoji cijeli lanac: globalno u Manageru (tab „Izvještaj"), po tokenu
(`SectionOverride`, samo suženje), presjek u `ICustomerSectionGate` (keš 60 s).
Ostaje neriješeno iz `ROADMAP` koraka 5a: **sučelje nudi sekcije samo pri
izdavanju**, pa se paket mijenja izdavanjem novog linka. Dodaj uređivanje sekcija
na postojećem retku — backend to već podržava (`UpdateTokenRequest.SectionOverride`;
prazan objekt `{}` briše sva suženja).

**Kriterij:** ugasi sekciju postojećem tokenu → kupac je gubi za najviše minutu,
bez restarta backenda i bez novog linka.

---

## Tvrda pravila za izvođača

1. **Migracije** — svaka izmjena baze ima idempotentnu `.sql` u
   `backend/Commands/`, a **kompletan SQL se ispisuje u chatu**. `EnsureCreated`
   i automatske EF migracije se ne koriste.
2. **Jedan model, više renderera** — ako pišeš drugi izračun ocjene, teksta ili
   cijene za kupca, stao si na krivom mjestu.
3. **Brava prije otvaranja** — nikad ne dodaj `CustomerAuth.Scheme` na kontroler
   prije nego filtriranje radi. Redoslijed je uvijek: filtriraj → testiraj →
   otvori.
4. **Koordinate u listi** — `RequiresAnalysis` ih ne vidi. Endpoint s vezanim
   `List<CoordinateModel>` ne smije nositi kupčevu shemu; `reportSections.gate.test.js`
   to provodi. Ako trebaš više točaka, uzmi ih iz evidencije, ne iz zahtjeva.
5. **Zeleni test s rupom je gori od nepostojećeg.** Za svaki novi test dokaži da
   pada kad se popravak makne, i zapiši u komentar da si to provjerio.
6. **C# se stvarno provjerava tek prevodiocem.** `backendUsings.test.js` hvata
   samo nedostajuće usinge. Prije nego kažeš da je gotovo, `dotnet build` i
   `dotnet test` moraju proći.

## Kriterij „gotovo" za cijeli plan

- Ista adresa daje **istu ukupnu ocjenu** na `/map`, u DOCX-u, u PDF-u, na
  `/report/:id` i na `/analiza` — provjereno usporedbom brojki, ne dojmom.
- Token s ugašenom sekcijom daje **istu ukupnu ocjenu** kao token bez suženja.
- Admin može za bilo koji link izdan nakon migracije vidjeti URL i obrisati link.
- Sekcija ugašena postojećem tokenu nestaje kupcu za najviše minutu.
- Na `/analiza` nema nijedne kontrole koja mijenja podatke — dokazano testom koji
  nabraja gumbe, ne pravilom u komentaru.
