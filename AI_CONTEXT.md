# DreamDwell / Mapzez — kontekst za AI alate

> **Jedini opći kontekst projekta.** Pročitaj prije bilo kakvog rada i ažuriraj
> kad završiš smisleni komad posla. Vrijedi za svaki alat — Claude, GLM, Cursor,
> Copilot. Detaljni planovi pojedinih zahvata su u `PLAN-*.md`; ovdje je ono što
> mora znati svatko tko dira kod.
>
> _Ažuriranje 21. listopada 2026. — **planirani gradski zahvati u izvještaju
> (faza D, informativno, bez ocjene).** `GET /api/PlannedProject/near` →
> `snapshot.plannedProjects[].text` („Oko 920 m istočno: … (Kapitalna
> ulaganja Grada Zagreba 2024.)") u Wordu, PDF-u, webu i plaćenoj `/analiza`.
> Samo prihvaćeni kandidati; radijus i navod izvora su novi stupci
> `PlannedProjectSources.ReportRadiusMeters` / `ReportCitation` (SQL
> `add-plannedproject-source-report-fields.sql` + EF migracija + snapshot,
> Manager „Izvori projekata" → Uredi). Detalji u §5._
>
> _Prethodno ažuriranje: 20. listopada 2026. — **izvještaj „iz kutije" kao ručno
> sređena pitch verzija.** Model nosi `keyFindings` (naslovnica Word/PDF, web
> „Sažetak analize", `/analiza`; stavka samo kad podatak postoji i kad je
> njezina sekcija vidljiva), `practiceCons` (Nedostaci kao rečenice s dokazom,
> `reportConclusion.buildPracticeCons`), `categoryDisplay`
> (`hiddenCategoryIds` + najjače/slabije) i `widerContext` (4.2 bez zone koju
> 4.1 već izgovara). Nova zastavica `Categories.ShowInReport` (Manager →
> Categories; `add-category-show-in-report.sql` + EF migracija + snapshot) —
> samo prikaz, ocjena se ne mijenja; putuje na retku ocjene
> (`ScienceCategoryResult.ShowInReport`). Podnožje bez „H3 … · ver. …".
> Brojke u izvještaju kroz `utils/hrFormat.js` (decimalni zarez, „21,4 %").
> Word font = `reportTheme.DOCX_FONT` (Tahoma); PDF ostaje Noto Sans._
>
> _Ažuriranje 10. rujna 2026. — **prijedlog adrese = ono što analiza
> nađe; samo Grad Zagreb i Zagrebačka županija.** Kupčeva stranica tekst u točku
> pretvara SAMO kroz `ICustomerAddressResolver` (prijedlozi, analiza, odredište).
> Odabrani prijedlog šalje koordinatu (`lat`/`lon` za analizu,
> `destinationLat`/`destinationLon` za odredište — nikad golo, jer se ishodište ne
> smije slati); ispis prijedloga se više ne pretražuje ponovno s dopisanim
> „, Zagreb, Croatia", što je davalo „Adresu nismo pronašli" za adresu koju smo
> SAMI predložili. Područje je unija poligona iz `Admin_areas` po
> `Customer:ServiceArea:AreaKeys` (`IServiceArea`); geokoder dobiva samo omeđujući
> pravokutnik (`RawForwardGeocodeBounded`, bez dopisanog grada), a filtar ide PRIJE
> rezanja na pet prijedloga. Izvan područja → 422 `outside_service_area` s nazivom
> iz konfiguracije, bez naplate, `Outcome = outside_area`; bez poligona → 503, bez
> naplate i bez zapisa. Geometriju provjerava `backend/Commands/check-service-area.sql`
> (PostGIS se ne da unit-testirati)._
>
> _Ažuriranje 10. rujna 2026. — **beta obavijest po linku, povijest
> pretraga, laptop kao poslužitelj.** Novi stupac
> `CustomerAccessTokens.ShowBetaNotice` (pravilo 7: `add-customer-token-beta-notice.sql`
> + EF migracija + snapshot, koji je tek sad dobio CIJELI blok `CustomerAccessToken`).
> Tekst je u `Customer:BetaNoticeText`, do kupca stiže kao `SessionDto.BetaNotice`
> (null = ne prikazuj); traka stoji na `/analiza` I na ekranima rezultata/usporedbe,
> jer su oni `position: fixed` preko cijelog prozora. Manager „Povijest" pokazuje
> UPISANO i ISHOD; retci se ključaju po `id`, ne `analysisId` (neuspjesi dijele
> prazni GUID). Poslužitelj i redoslijed migracije: §6.1b._
>
> _Ažuriranje 9. rujna 2026. — **jedna ocjena za `/map`, `/analiza` i
> ugađanje**. Ulaz za izračun sastavlja SAMO server
> (`CustomerScoreService.BuildRequestAsync` → `POST /api/Score/for-location`);
> `ScoreResults.js` više ne slaže POI-je i ne šalje ih u tijelu. Kad pozivatelj
> ne pošalje tlocrt zgrade, nađe ga `IBuildingFootprintResolver` (zastavica
> `Scoring:ResolveBuildingFootprintWhenMissing`), pa sadržavanje zone svugdje
> ide preklapanjem ≥ 50 % umjesto po točki. Odgovor nosi `FootprintSource`
> (`client`/`resolved`/`none`), snimka podijeljenog izvještaja ga zamrzne u
> `scoreCalc`. Prikaz ocjene ujednačen kroz `report/scoreScale.js`
> (`getScoreColor` + novi `formatScore`; ne-broj je crtica, ne „0.0").
> Sastavljeni ulaz se KEŠIRA po koordinati (`Scoring:InputCacheSeconds`, 300 s):
> ekran za ugađanje preračunava sve prikvačene lokacije na svaki pomak klizača,
> a bez keša je jedan pomak značio N punih prostornih sastavljanja — iscrpljen
> pool veza (100) i zahtjevi od 50 s. **Težine se ne keširaju** (čitaju se svježe,
> „Primijeni" djeluje odmah); zastarjeti mogu samo promjene konfiguracije
> SLOJEVA, najviše 5 min. Ocjena se na `/map` traži tek nakon „Pokreni analizu",
> ne na svaki odabir adrese.
> Testovi: `FootprintParityTests.cs`, `ScoreResults.contract.test.js`._
>
> _Prethodno ažuriranje (30. kolovoza 2026.) — analitika pretraga na kupčevim
> linkovima (`CustomerAnalysisLog.RawQuery`/`Outcome`/`Charged`,
> `GET /api/customer-tokens/analytics`, rok čuvanja IP-a 12 mj. —
> `CustomerAnalyticsRetentionJob`) i sažetak „provjereno, nema" u izvještaju
> (`CheckedEmpty` kroz bravu vidljivosti + A5 filtar ponavljanja; formulacija u
> `formatCheckedEmptyNote`). Zadano NE-kaznjavanje odsutnih kategorija
> (`Categories.PenalizeAbsence`). **Napomena: novi stupac sada znači EF
> migracija + snapshot unos (pravilo 7, pad produkcije 30.8.).**_

---

> **Prvo pročitaj `AGENTS.md`.** Kratak je i nabraja tvrda pravila i zabrane
> (uloge dijelova proizvoda, obvezne migracije, gating sekcija izvještaja,
> zabranu konveksnog omotača u sjenama). Kad se ovaj dokument i AGENTS.md
> sudare, AGENTS.md je jači.

## 0. Skillovi — dublji vodiči po području

Ovaj dokument je opći kontekst. Za konkretan zadatak postoji vodič u
**[`agent-skills/`](agent-skills/)** (instalirani i u `.claude/skills/`):

| Skill | Kad |
|---|---|
| `report-change` | bilo kakva promjena u izvještaju (DOCX / PDF / web) |
| `scoring` | ocjena lokacije — formula, težine, hex vs api |
| `market-price` | cijene €/m², razine, preciznost geokodiranja |
| `config-over-code` | novi sloj, sloj vraća krivo, prije hardkodiranja |
| `frontend` | React: API pozivi, labeli, i18n, Manager, karta |
| `backend` | .NET: endpointi, autorizacija, PostGIS, performanse |
| `sql-migration` | migracije u `backend/Commands` |
| `verify-deploy` | prije dijagnoze bilo kojeg „ne radi na produkciji" |
| `diagnose` | kad prva dva pokušaja nisu uspjela |

---

## 1. Što je DreamDwell

Aplikacija za **analizu lokacije nekretnine**. Korisnik unese adresu; sustav
prikaže kartu, POI-e (škole, trgovine, parkove, rizike), ocjenu dostupnosti
sadržaja 1–10, tržišnu cijenu €/m² i generira izvještaj (Word / PDF / dijeljeni
web link).

- **Frontend:** React — `Fronted/dream-dwell` (**greška u imenu je namjerna, ne preimenuj**)
- **Backend:** .NET 8 — `backend/WebApplication1`
- **Baza:** PostgreSQL + PostGIS
- **Auth:** Keycloak (JWT)
- **Vanjski servisi:** Nominatim (geocoding), Valhalla (pješačke rute + izokrone),
  TomTom (auto rute s prometom), OpenTripPlanner (JPP), opcionalno Ollama (AI komentar)
- **Produkcija:** `https://app.mapzez.com` / `https://auth.mapzez.com`,
  `docker-compose.mapzez.yml` + nginx
- **Lokalni dev:** `docker-compose.local.yml` (project `dreamdwell-local`)
- **Radni direktorij:** `C:/Users/Korisnik/Desktop/DreamDwell/Proj` — ne worktree

**Tajne:** nikad u appsettings ni compose. `.env` (gitignored) + `dotnet user-secrets`.
Vidi `docs/postavljanje/SECRETS_ROTATION.md`.

---

## 2. Kritična pravila — ovo se najčešće lomi

### 2.1 Konfiguracija umjesto koda — glavno pravilo

**Prije nego promijeniš kod da popraviš ponašanje, provjeri postoji li već
konfiguracijska zastavica. Uvijek radije zastavica.**

Cilj nije uredniji kod nego **prenosivost**. Isti sustav mora raditi za drugi
grad, drugu županiju i drugu državu, gdje se razlikuju:

- **imena tablica i stupaca** — izvor podataka se zove drugačije, ili je na
  drugom jeziku;
- **nazivi kategorija** — „Dućani" negdje drugdje nisu „Dućani";
- **administrativna podjela** — naselje / gradska četvrt / općina nije
  univerzalna hijerarhija;
- **dostupnost slojeva** — negdje nema karte buke, negdje nema planskih zona,
  negdje ima nečega što mi nemamo;
- **jedinice i skale** — intenzitet potresa, stopa kriminala, valuta.

Svaka od tih razlika mora biti **podatak, ne grana u kodu**. Grana u `.js` ili
`.cs` datoteci rješava jedan grad; redak u `Configuration` / `Categories`
rješava sve. Sve što varira po gradu ili sloju uređuje se kroz Manager.

Praktični test prije nego zakucaš vrijednost ili ime: *„Što se dogodi kad netko
učita Split, Graz ili Ljubljanu?"* Ako je odgovor „ovo prestaje raditi ili tiho
laže" — ide u konfiguraciju.

| Zastavica | Što radi |
|---|---|
| `OnlyCountWhenContainsLocation` | Zadrži SAMO poligone koji sadrže adresu/zgradu; sve ostalo u području pretrage otpada |
| `AllowMultipleContaining` | Smije li točka/zgrada biti u više poligona istog sloja odjednom |
| `AnalysisRadiusMeters` | Radijus **samo** za krug pokrivenosti u %. Ne ograničava koji se poligoni vraćaju |
| `IncludeInTotals` | Ulazi li sloj u zbrojeve i ocjenu |
| `IsInformationOnly` | Sloj je kontekst, nikad se ne ocjenjuje |
| `ShowToClient` | Vidljivo u izlazu prema klijentu |
| `NoteWhenContainsLocation` / `NoteWhenNotContainsLocation` | Statični tekst napomene. **Bez placeholdera** — ne može umetnuti vrijednost stupca |
| `IsNegative`, `NegativeImpactMaxDistanceKm` | Rizična kategorija i udaljenost preko koje rizik prestaje vrijediti |
| `SemanticTags` | `education-primary`, `walkability-shops`, … — kako kod prepoznaje sloj bez hardkodiranja imena |
| `ShowInReport` (Categories) | Prikazuje li se kategorija u izvještaju (4.1, najjače/slabije, prednosti/nedostaci). Samo prikaz — ukupna ocjena i tablica dosega 1.x je i dalje sadrže |

Kad kod treba znati „kakav je ovo sloj?", čitaj semantic tag ili zastavicu.
Ne matchaj hrvatsko ime tablice. Postojeći regexi na imena tablica
(`resolveLayerKind`, `ZONE_PATTERNS`) su legacy fallback za slojeve kojima
zastavice još nisu postavljene — nisu uzor.

### 2.2 Područje pretrage poligona

Česta zabuna:

- Područje pretrage za **svaki** poligonski sloj je **15-minutna pješačka
  izokrona** (`ConfigController.GetPolygons` → `ResolveSearchPolygonAsync(location, "pedestrian", 15)`).
  Nije 500 m, i `AnalysisRadiusMeters` to ne mijenja.
- `AnalysisRadiusMeters` gradi krug koji služi *samo* za `coveragePercent`.
- Dakle planski sloj vraća svaku zonu u cijeloj izokroni — stotine njih — osim
  ako je `OnlyCountWhenContainsLocation` uključen.
- S tom zastavicom `PolygonContainsLocation` zadržava poligon samo ako ga
  **tlocrt zgrade preklapa ≥ 50 %** (`SubstantialOverlapThreshold`), uz centroid
  zgrade kao rezervu i kliknutu točku kao zadnju opciju. Tlocrt stiže do backenda
  samo ako je korisnik odabrao zgradu prije analize.

### 2.2a Poznati dug prenosivosti — ne dodavaj mu

Ovo je danas vezano uz Zagreb/Hrvatsku. Ne popravlja se odjednom, ali **ne smije
rasti**, i kad dirneš okolni kod prvi izbor je prebaciti u konfiguraciju:

| Gdje | Što je zakucano | Već postoji konfiguracija? |
|---|---|---|
| `detailsPdfGenerator.js` (`CITY_CENTER`) i `detailsDocxGenerator.js` (`ZAGREB_DESTINATIONS`) | Trg bana Jelačića, 45.8131 / 15.9775, i 4 fiksna smjera | **Da** — `CenterProximityConfig` ima `Latitude`/`Longitude`. Generatori ju ignoriraju |
| Sekcija 5 („Izvori podataka") u sva tri renderera | Grad Zagreb, Zavod Zagrebačke županije, ZET, HŽPP — kao fiksni tekst | Ne. Treba po gradu/regiji |
| `walkability.js`, `categoryKeywordMatch.js`, `educationBuckets.js` | hrvatske ključne riječi (`škol`, `duća`, `trgovin`) | Djelomično — `SemanticTags` su rješenje, ključne riječi su fallback |
| `resolveLayerKind`, `ZONE_PATTERNS`, ekstraktori za policiju i potres | regexi na hrvatska imena tablica | Djelomično — vidi `SemanticTags` |
| `wmsSkbFetch.js` | karta buke samo za Zagreb | Ne |
| `hex_scores` | precomputed samo za Zagreb (`ClientScoring:_TODO_`) | Ne — treba dogovor o shemi |
| `GeoCodingClient.RawForwardGeocode` / `ForwardGeocode` | `", Zagreb, Croatia"` dopisan upitu + `viewbox` GRADA | **Djelomično** — kupčeva stranica koristi `Customer:ServiceArea` (poligoni iz `Admin_areas`) i `RawForwardGeocodeBounded`; interna tražilica na `/map` (`GeocodingController`) još je zakucana na grad |
| SRID 3765 | HTRS96, hrvatski projekcijski sustav | Ne — po državi |
| Format datuma, `hr` locale | `d.m.yyyy.` | Djelomično — i18n postoji |

### 2.3 Negativne kategorije imaju OBRNUTU skalu — 10 je DOBRO

Za `IsNegative` kategorije `ScienceBasedScoring.NegativeCategoryQuality` vraća
kvalitetu 1.0 kad je najbliža opasnost na/preko MaxDistanceKm, pa je
`score = 1 + quality * 9`:

```
ocjena 10 → opasnost daleko / nema je → NAJMANJI rizik
ocjena 1  → opasnost tu               → NAJVEĆI rizik
```

**Nikad ne bandiraj rizik inline.** Koristi
`scoreCategoryFlags.riskLevelFromNegativeScore(s)` i
`negativeCategoryIsAConcern(s)`. Drugi poštuje i `negativeImpactApplies`, koji
backend postavlja na false kad je opasnost izvan `NegativeImpactMaxDistanceKm`.

Ova greška je napravljena **šest puta** na šest mjesta (razine rizika u
snapshotu, nedostaci u snapshotu, razine rizika u DOCX-u, SWOT prijetnje u
DOCX-u, nedostaci u DOCX-u, nedostaci u PDF-u). Svaki popravak je bio točan i
lokalan, a bug se jednostavno pojavio drugdje, jer se prag svaki put pisao
iznova. Ako pišeš `score >`, `score >=` ili `?? 0) >` blizu kategorije koja bi
mogla biti negativna — stani i pozovi helper. `reportSync.test.js` pokriva svih
šest oblika.

### 2.4 Renderi čitaju model, ne računaju

`utils/reportModel.js` → `buildReportModel()` je jedina async ulazna točka.
Razriješi tržišni kontekst i vrati snapshot. DOCX, PDF i web izvještaj svi ga
primaju kao `reportModel` i **samo renderiraju**.

Render ne smije dohvaćati s mreže niti izvoditi brojku. DOCX je nekad radio tri
vlastita dohvata i printao nefiltrirani **prosjek** €/m² dok je ekran pokazivao
**medijan** filtriran po preciznosti kroz `MarketPriceLevels` lanac — dva
dokumenta o istoj adresi s dvije cijene, oba pisala „prosječne cijene". Ako
renderu treba brojka, dodaj je u model.

Zajednička logika zaključka: `utils/reportConclusion.js` (verdikt, walkability
verdikt, profili korisnika, SWOT, za koga jest/nije) i `utils/reportCompare.js`
(usporedba konteksta, usporedba A/B/C, zaključna rečenica).

Sva tri formata imaju istu strukturu: **1 (1.1–1.x), 2, 3, 4 (4.1–4.x), 5**.

**Primjer kako se to radi ispravno — osunčanost.** Karta (`SolarLayer`) izračuna
profil jednom, `utils/solarReport.js` ga pretvori u snimku, snimka putuje
`AssetMap → App → Details → buildReportModel` i sjeda u `model.solar`. Sva tri
renderera zovu `solarSectionTitle / solarHeadline / solarMonthlyRows /
solarNotes` iz istog modula — nijedan ne broji korake profila sam. Kad korisnik
ne stavi kvačicu, `model.solar` je `null` i sekcija **izostaje**; nikad se ne
prikazuju krovne brojke kao da vrijede za stan (krov ljeti 15 h, sjeverna soba
6 h — ta razlika je cijeli smisao značajke).

### 2.4a Osunčanost: strana zgrade nije kozmetika

`utils/facades.js` izvodi pročelja iz OSM tlocrta i vraća vanjsku normalu. Dvije
zamke koje su već jednom ugrizle:

- **Normala se tiho invertira.** Za CCW prsten vanjska je `(dy, -dx)`, za CW
  obrnuto. Zamijenjene grane ne ruše ništa — samo svaki stan dobije suprotnu
  stranu svijeta. Test koji to hvata provjerava da uzorkovna točka padne
  **ispred** pročelja (`facades.test.js`).
- **`excludeId` isključuje vlastitu zgradu iz sjenčanja.** Za krov je to točno,
  za stan nije: sjevernu sobu zasjenjuje vlastita zgrada. Zato
  `computeDayProfile` prima `facadeAzimuth` i Sunce iza pročelja broji kao
  sjenu. Bez toga svi stanovi u zgradi dobiju identičnu, najbolju izloženost.

Poznato ograničenje: kod L-tlocrta jedno krilo ne zasjenjuje drugo.

### 2.4b Zamrznuta 3D scena u podijeljenom izvještaju

`utils/reportScene.js` sprema tlocrte okolnih zgrada U SNIMKU pri dijeljenju;
`components/Report3DMap.js` ih samo čita. Nikad se ne dohvaća iz Overpassa u
trenutku gledanja — link bi se mijenjao sam od sebe i pucao kad je Overpass
mrtav, što nije rijetko.

Tri stvari koje se ne smiju izgubiti pri izmjeni:

- **Proračun veličine.** Scena putuje u bazu unutar `scoreDataJson`. RDP s
  tolerancijom u METRIMA, 6 decimala, tvrda granica bajtova. Test
  `reportScene.test.js` čuva granicu od 300 KB za gustu gradsku lokaciju.
- **Predmet analize ide prvi.** Zgrada koju izvještaj opisuje sortira se
  ispred svih, inače je proračun odsiječe i karta pokazuje susjede oko rupe.
- **Kamera je zaključana.** `dragPan={false}`, `keyboard={false}`, `maxBounds`.
  Ne iz estetike: scena pokriva samo krug oko lokacije, pa bi pomicanje odvelo
  na prazninu koja izgleda kao kvar.

### 2.4c Vrijeme u izvještaju je vrijeme LOKACIJE

`makeLocalDate` gradi datum u zoni preglednika. Na karti to prolazi; u
podijeljenom izvještaju ne — isti link otvoren u Londonu pokazao bi zagrebačke
sjene pomaknute za sat, a Sunce prijeđe ~15° azimuta po satu.

Zato: zona se zamrzne u scenu (`scene.timeZone`), a prikaz koristi
`makeZonedDateMs(y, m, d, minutes, timeZone)`. Ljetno računanje vremena rješava
se u dva prolaza — jednoprolazni izračun promaši za sat blizu prijelaza.

Isto vrijedi za testove: `facades.test.js` je jednom tvrdio „u 19 h ima sunca",
što je padalo uz `TZ=UTC`. Tvrdnje o Suncu pišu se preko AZIMUTA i ELEVACIJE,
ne preko sata na zidu. Pazi i na dva praga: dan počinje na 0.8°
(`DAY_ELEVATION`), a ispod 2° (`SHADOW_MIN_ELEVATION`) je sve `shade` bez
obzira na orijentaciju.

### 2.5 SRID 3765 (geometrija)

Sva hrvatska geometrija je u PostGIS-u kao **HTRS96 / SRID 3765**. WKT round-trip
gubi SRID, pa ga uvijek vrati eksplicitno:

```csharp
geom.SRID = 3765;
```

`Infrastructure/Data/Repositories/GenericPointWithConfigRepository.cs`, 4 mjesta.
Ovo je bio uzrok da `Polygon.Contains(point)` vraća false za svaku zagrebačku
adresu. Ne poništavaj.

### 2.6 Preciznost geokodiranja — zatvori po defaultu

`MarketPrices.GeocodePrecision` ∈ `exact · street · district · city · unknown`.
Samo `exact` i `street` smiju ući u statistiku **po području** (naselje/općina).

Zašto postoji: 59,6 % svih oglasa (2 408 / 4 040) sjedilo je u *Gornjem gradu -
Medveščaku* jer je `price_scraper.py` dodjeljivao `ZAGREB_CENTER`
(45.815, 15.982) svakom oglasu koji nije uspio geokodirati — a ta točka je
katedrala, unutar te četvrti. Svaki medijan po četvrti je zbog toga bio kriv.

- `NULL` **nije** pouzdan. Baza tjera `NOT NULL DEFAULT 'unknown'`. Pisac koji
  zaboravi stupac proizvede redak koji je *isključen*, nikad tiho *vjerovan*.
  Podbrojena četvrt je vidljiva; krivo brojena nije.
- `stats-overall` namjerno **ne** filtrira po preciznosti — gradska brojka ne
  ovisi o smještaju unutar grada. To je razina na kojoj su stari redci pošteni.
- Stari redci se **ne** geokodiraju ponovno (odluka: adrese su nestale).
- `price_scraper.py` upozorava kad ≥25 % jednog prolaza padne na centroid.

### 2.7 Autorizacija je zatvorena po defaultu

`Program.cs` postavlja `FallbackPolicy` koji traži autentificiranog korisnika.
Sve bez eksplicitnog atributa je zatvoreno. Jedine iznimke:

- `SharedReportController` GET `/api/report/{id}` — link prema klijentu
- `MapHealthChecks("/health")` / `("/ready")` — mapirani izvan controller
  pipelinea, pa im treba `.AllowAnonymous()` inače container dobije 401

`MarketPriceController` je `[Authorize]` na razini klase. Prije je imao deset
`[AllowAnonymous]` endpointa, uključujući goli `GET /api/MarketPrice` koji je
vraćao svaki scrapean oglas sa `SourceUrl`. Ne otvaraj ponovno.

**Frontend:** `AuthContext.js` instalira **globalni `window.fetch` wrapper** koji
kači bearer token na svaki `/api` poziv. Moduli zato ne trebaju eksplicitne
headere — ali ne oslanjaj se na to izvan Reacta (npr. Node testovi). Za
eksplicitan slučaj postoji `utils/apiAuth.js` → `apiAuthHeaders()`.

### 2.8 Tržišna cijena uvijek ide s kvalifikacijom

`marketPrices.resolveMarketContext` hoda naselje → općina/četvrt → cijeli skup i
vraća na kojoj je razini stao. Izvještaj **mora** ispisati tu razinu:
nekvalificiran gradski medijan čita se kao da opisuje ulicu. Lanac razina je
konfigurabilan kroz tablicu `MarketPriceLevels` i Manager tab „Razine cijena".

Dvije već upaljene zamke:

- `Number(field(row, 'X'))` gdje polje nedostaje → `Number(null)` je `0`, što
  **jest** konačan broj. To je renderiralo „0 €/m²" s oznakom medijana. Koristi
  `numField`. Isti oblik greške pojavio se i u `buildScoreVerdict`.
- Medijan je poželjniji, ali stariji backend nema `MedianPricePerM2`. Pasti na
  prosjek je u redu; **nazvati ga medijanom nije**. `statLabel` nosi istinu.

Nikad ne prosljeđuj sirovi Nominatim `address.city_district` — za zagrebačke
adrese vraća „Zagreb". Koristi `resolveAdministrativeUnits()`.

### 2.9 Glavna ocjena se zove „Dostupnost sadržaja", ne „Ukupna ocjena"

Algoritam mjeri gustoću i blizinu POI-a. Ne modelira prestiž, mir, zelenilo,
pogled ni kvalitetu gradnje. Posljedica: guste stambene četvrti (Špansko 9/10)
nadmašuju tražene mirne (Pantovčak), što svakome tko poznaje Zagreb izgleda kao
pokvarena ocjena i diskreditira svaku drugu brojku u izvještaju.

Dok se negativni faktori ne uključe u total, naziv mora reći što se stvarno
mjeri. Ne vraćaj staro ime. Sve četiri površine se moraju slagati:
`detailsDocxGenerator.js`, `detailsPdfGenerator.js`, `buildShareReportSnapshot.js`,
`SharedReportView.js`, plus `scoreResults.totalLabel` u oba jezika.

### 2.9a Broj sadržaja uz ocjenu je iz kruga od 15 min hoda

Ocjena kategorije (hex/api) broji POI-e u krugu ~2,5 km (≈ 30 min hoda) — to
je ulaz algoritma i ne dira se. Ali BROJ i NAJBLIŽI koji izvještaj ispisuje uz
ocjenu (sekcija 4.1, SWOT dokaz, stručni komentar) dolaze iz modela:
`scoreReach` (`utils/walkReach15.js`) čita redak iste kategorije (po
`categoryId`) iz `walkReachTable` — v. 2.9b. „639 dućana" uz 149 u tablici 1.4
bilo je napuhano i proturječno. Kategorija koju karta ne pokriva nije „0 u 15
min" — prikazuje se samo najbliži. Ne vraćaj `s.count` iz ocjene u tekst sekcije 4.

### 2.9b „N u 15 min hoda" računa SAMO model — `walkReachTable`

Isto pitanje („koliko čega ima u 15 min hoda") izvještaj postavlja na šest
mjesta: tablica 1.4 (DOCX), 2.1 (PDF), 1.2 (web), linija uz ocjenu u 4.1,
stručni komentar i 1.5 obrazovanje. Svako je imalo svoj brojač nad malo drukčije
filtriranim ulazom, pa su se brojke razilazile jedna po jedna (Dućani 149/140,
Osnovne 2+2/2+1, Vrtići 7/4 — Korajca 37). Pravilo sada:

- **Jedan izračun:** `buildWalkReachTable` (`utils/walkReachTable.js`) u
  `buildShareReportSnapshot` → `snapshot.walkReachTable`. DOCX, PDF i web ga
  ISPISUJU; `scoreReach`, `pedestrianReach15Min` i brojke stručnog komentara su
  IZVEDENI iz njegovih redaka. Generator koji pozove `summarizeCategoryEntries(`
  ili `bucketEntriesByCategory(` pada `reportGenerators.purity.test.js`.
- **Jedno pravilo „što je jedna obrazovna ustanova":**
  `dropDuplicateEducationItems` (`educationBuckets.js`) na ULAZU modela radi oba
  koraka — iste koordinate I ista ustanova na više zapisa („Sunčana (4
  objekta)"). Sažimanje u `buildEducationBuckets` je idempotentno i na ulazu
  izvještaja više ništa ne mijenja. Ne dodaj pravilo deduplikacije samo u jednu
  sekciju — dodaj ga na ulaz.
- **Što se broji:** različite točke, bez poligona, bez `includeInTotals === false`,
  retci po kategoriji, bez planskih slojeva.
- „Obrazovne ustanove (N)" u stručnom komentaru = zbroj razina iz 1.5, ne prva
  obrazovna kategorija.
- „Različitih stajališta (7)" uz „Javni prijevoz 15" NIJE proturječje: tablica
  broji perone (točke), komentar stajališta po imenu — zato riječ „različitih".
- Test koji provlači jedan model kroz sva mjesta: `walkReachTable.test.js`.

### 2.9c Prometna povezanost (sekcija 2) — dohvat JEDNOM, u modelu; vrijeme = zidni sat

- **Dohvat:** `fetchCityConnections` (`utils/cityConnections.js`) u
  `buildReportModel` → `snapshot.cityConnections`. Word 2.1–2.4, PDF 2.2, web
  (`components/report/CityConnections.js`), „Udaljenost do centra" i vožnja u
  stručnom komentaru čitaju isto (`centerConnection`). Rendereri NE zovu
  `getTomTomCarRoute` / `getOtpTripPlan` / `getPedestrianRoute` — čuva
  `reportGenerators.purity.test.js`. Kupčev put šalje `cityConnections: null`
  (interne rute traže Keycloak).
- **Vrijeme polaska je ZIDNI SAT bez zone** (`2026-09-29T08:00:00`). TomTom ga
  tumači u zoni ishodišta. Backend ga NE SMIJE pretvarati: prije je
  `DateTimeOffset` dobivao zonu servera (UTC kontejner) i sve prognoze su bile
  pomaknute za 2 h („jutarnja gužva" = 10 h). Tip je `DepartureTime` (Core);
  `RoutingController` prima string. Kupčev put bira DATUM u
  `Customer:LocalTimeZone` (zadano `Europe/Zagreb`), sat šalje kao zidni sat.
- **Glavna brojka „Automobil"** je prognoza za tipičan termin (radni dan 12:00)
  i to piše uz nju — NIKAD poziv bez `departAt` (= promet u trenutku izrade).
- **Termini su budući:** radni dan = prvi radni dan u kojem nijedan radni termin
  još nije prošao (svi isti dan); subota = prva subota prije 11:00.
- Isti izvoz PDF-a i Worda dijeli dohvat (cache 30 min po adresi i datumima).

I SAMA OCJENA može gledati 15 min hoda — prekidač `Scoring:WalkReachKm`
(zadano 0 = isključeno). Uključuje se U PARU s ponovnim izračunom `hex_scores`
(`precompute.py --walk-reach-km`) i podizanjem `ClientScoring:HexScoringVersion`,
jer kategorije dolaze iz živog izračuna, a ukupna ocjena i percentili iz hexa.
Pravila (izmjerena odsutnost pada na 1,0, najbliži se mjeri bez granice, rizici
se ne diraju) su u `SCORING_ALGORITHM.md` → „Doseg pješačenja".

### 2.10 Ostale konvencije koje se lako prekrše

- **Udaljenost je medijan 5 najbližih, ne prosjek.** Prosjek preko svih POI-a u
  radijusu mjeri *radijus*: u stvarnom izvještaju svaka kategorija je ispala
  560–790 m i stupac nije rangirao ništa. Polje se i dalje zove
  `avgDistance`/`avgDistanceM` zbog kompatibilnosti snapshota.
- **Nazivi kategorija:** uvijek `getScoreCategoryDisplayName(score, categoryMetaById)`
  za retke ocjena. Nikad inline `score.categoryName` — hex backend ne nosi
  user-friendly imena. Za grupe s `items[]` → `getCategoryEntryDisplayLabel(entry)`.
  Sve u `utils/categoryLabel.js`.
- **Izokrone:** Valhalla ih vraća u proizvoljnom redoslijedu. Backend čita
  `properties.contour` i sortira uzlazno; frontend čita `feature.properties.minutes`,
  **ne** indeks u polju.
- **Hrvatski format datuma:** `${d}.${m}.${y}.` — bez razmaka između mjeseca i godine.
- **Brand tokeni** su u `utils/reportTheme.js` (`BRAND`, `PDF_LOOK`); hex bez `#`
  (zahtjev docx biblioteke). Pragovi boje: ≥7 zeleno, ≥4 jantar, <4 crveno.
  Pri dodavanju u PDF/SharedReport — preslikaj, ne izmišljaj.
- **Izgled Worda = izgled PDF-a.** PDF je vizualni uzor: naslovnica s poljima i
  okvirom ocjene, navy crta IZNAD naslova sekcije, 9pt tablice s obojenim
  zaglavljem i zebrom od prvog retka, trake ocjena u 4.1, podnožje s adresom i
  brojem stranice (bez retka „H3 … · ver. …" — podrijetlo je u `scoreCalc`).
  `PDF_LOOK` u `reportTheme.js` drži PDF-ove RGB vrijednosti kao hex — mijenjaj
  oboje zajedno. Font u Wordu je `reportTheme.DOCX_FONT` (Tahoma, izbor
  vlasnika); PDF ugrađuje Noto Sans — Tahoma se bez licence ne smije ugraditi.
- **Brojke se pišu hrvatski** kroz `utils/hrFormat.js` (`decHr`, `pctHr`,
  `scoreHr`, `distanceHr`): „8,2 / 10", „21,4 %", „1,13 km". Ne piši novi
  `toFixed(1)` u renderer — vlasnik je točku ručno ispravljao u svakom Wordu.
- **Naslovnica i Nedostaci su iz modela.** `keyFindings` (Rang, Pješice,
  Osunčanost, Promet, Tržište, Na što pripaziti) i `practiceCons` slaže
  `reportConclusion.js`; rendereri ih samo ispisuju. Nova stavka mora imati
  `sections` (ključevi iz `reportSections.js`) — inače procuri na naslovnicu
  sekcija koju je operater ugasio ili kupac nije platio.
- **Prostorni filtar slojeva ide kroz `ConfigurationService.SpatialPredicate`.**
  Nikad `ST_SetSRID(geom, 3765)` nad stupcem: funkcija nad stupcem ubija GiST
  indeks (POI_fresh: trošak 1,77 M → 34). Traženi poligon dobiva SRID tablice
  kroz `(SELECT Find_SRID(…))` — podupit namjerno, gol poziv se računa po retku.
  Indekse za sve tablice iz `Configuration` daje `add-gist-index-config-tables.sql`.
  Pokrivenost u % računa `PolygonCoverageCalculator` (izreži krugom pa jedna
  unija), ne iterativna unija cijelih poligona. Čuva `GetPolygonsPerformanceTests`.
- **Docker na laptopu ima 1 CPU** (`~/.wslconfig` `processors=1`, stroj ih ima
  16): cijela produkcija dijeli jednu jezgru, pa istodobni teški zahtjevi
  (`get-polygons`, OTP pri pokretanju) rastu na desetke sekundi.
- **Info-only slojevi:** `buildCategoryEntriesForExport()` u `Details.js` uvijek
  ih uključuje (za sekciju „Informativni slojevi"), a `filterCategoryMapForDisplay()`
  je stroži i prikazuje ih samo kad su kontekstualno relevantni. **Ne spajaj ta
  dva filtra.**

---

## 3. Struktura i gdje što živi

```
Proj/
├── Fronted/dream-dwell/          # React
│   └── src/
│       ├── App.js                # Routing, MapPage, AssetDetails, Manager
│       ├── components/           # SearchBox, Details, AssetMapRefactored, ScoreResults, Manager…
│       ├── services/             # ConfigurationManagerService.js (svi API pozivi)
│       ├── contexts/             # AuthContext (globalni fetch wrapper)
│       └── utils/                # model izvještaja + generatori (dolje)
├── backend/WebApplication1/
│   ├── Controllers/
│   ├── Business/Services/
│   ├── Core/Infrastructure/Data/Models/
│   └── Infrastructure/Data/Database/DreamDwellContext.cs
├── backend/Commands/             # SQL za ručne migracije
└── backend/Scripts/              # hex_scores precompute, screaper/price_scraper.py
```

### Model izvještaja i generatori

| Datoteka | Što |
|---|---|
| `utils/reportModel.js` | **`buildReportModel()`** — jedina ulazna točka; razriješi tržišni kontekst pa sagradi snapshot |
| `utils/reportContext.js` | `buildReportContext(inputs)` — jedan model + arg-bag za PDF i DOCX (nekad duplo u Details.js) |
| `utils/buildShareReportSnapshot.js` | sam model (sinkroni). Izvozi i `resolveAdministrativeUnits` |
| `utils/reportConclusion.js` | sekcija 4: verdikt, walkability verdikt, profili, SWOT, za koga |
| `utils/reportCompare.js` | usporedba konteksta (3 dimenzije), usporedba A/B/C, zaključna rečenica |
| `utils/detailsDocxGenerator.js` | Word, u PDF izgledu. Helperi `para`, `sectionHeading`, `subHeading`, `tertiaryHeading`, `caption`, `tableFromData`, `scoreBarBlock`, `buildCoverPage`, `buildFooter`. Podsekcije se numeriraju redom pisanja (bez rupa kad je blok ugašen) |
| `utils/detailsPdfGenerator.js` | PDF (jsPDF) — vizualni uzor za Word (smjer je PDF → Word, ne obrnuto) |
| `components/SharedReportView.js` | React render dijeljenog linka; čita `snapshot.*` |
| `utils/reportSync.test.js` | čuva da se sva tri formata slažu; pokriva svih šest oblika obrnute skale |

**Zaključci (sekcija 4) su podatkovno vođeni i raznoliki, ne fiksni.**
`reportConclusion.buildScoreVerdict` uz bend vraća i `highlight` (najjača
kategorija, ili par najjača + najslabija) — dvije lokacije istog benda više ne
zvuče identično. `buildSwot` prilike uključuju betonske signale (prijevoz ≥ 8,
zelenilo ≥ 15 % ili park ≥ 8, obrazovanje ≥ 8) uz generičke. `buildSwot`
prijetnje (`extraThreats`) uključuju i signale koje ocjena ne nosi — buku
(napomena „povišen nivo buke" ili WMS SKB ≥ 65 dB) i potres (intenzitet ≥ VII
MSK/MCS) — jer bi „nema znatnih okolišnih rizika" inače sjedilo uz tablicu koja
prikazuje povišenu buku za istu lokaciju.
`reportCompare.buildClosingSummary(totalScore, ctx)` kombinira bend s
holističkim signalima (prijevoz, zelenilo, pješačka dostupnost, rizici, tržišni
uzorak) umjesto tri fiksne rečenice. Sve je **deterministično** — snapshot mora
biti reproducibilan (raznolikost dolazi iz ulaza, nikad iz slučajnosti). Rizici
se i dalje bandiraju isključno preko helpera (`negativeCategoryIsAConcern`,
`riskLevelFromNegativeScore`) — inverzna skala. **PDF sekcija 4 zrcali DOCX/web
(4.1–4.10)** sa zasebnim „Pozicija u širem kontekstu" (4.2) i „Što to znači u
praksi" (4.3); pros/cons su izvučeni iz 4.1 (sada „Ocjene po kategorijama i
tumačenje").

### Zajednički moduli (ne raditi privatne kopije)

`utils/scoreCategoryFlags.js` (semantika rizika) · `utils/marketPrices.js`
(dohvat cijena, `resolveMarketContext`, `buildMarketSnapshot`) ·
`utils/educationBuckets.js` (obrazovanje po razinama, `toTitleCaseHr`) ·
`utils/reportContent.js` (kriminal + potres ekstraktori, `CRIME_UNIT_VERIFIED`) ·
`utils/walkability.js` · `utils/infoLayerCollapse.js` ·
`utils/categoryKeywordMatch.js` · `utils/categoryLabel.js` · `utils/apiAuth.js` ·
`utils/wmsSkbFetch.js` (WMS buka za Zagreb) ·
`utils/reportCharts.js` (grafikoni izvještaja: JEDAN opis — retci, serije,
tekst uz traku — koji crtaju DOCX tablicom bez rubova, PDF vektorima i web
`report/ReportBarChart` / `PriceRangeChart`; boje u `reportTheme.CHART`.
Renderer ne bira retke ni termin sam. Grafikon ne smije pokazati ono što je u
Manageru ugašeno — npr. `cityConnectionsChart({ includeTransit: secOn('public_transport') })`)

### Backend — ključne točke

| Putanja | Što |
|---|---|
| `Program.cs` | Serilog, JWT, CORS iz env, `/health` `/ready`, `FallbackPolicy` |
| `Middleware/GlobalExceptionMiddleware.cs` | hvata sve, vraća ProblemDetails s traceId |
| `Controllers/ConfigController.cs` | `get-points`, `get-polygons`, `get-polygon-wkt`, `ResolveSearchPolygonAsync` |
| `Controllers/MarketPriceController.cs` | statistike po naselju/općini, `/levels`, `/stats-overall`, `/precision-summary` |
| `Business/Services/Geom/IsochroneService.cs` | `GetPedestrianIsochroneContours` |
| `Infrastructure/Data/Repositories/GenericPointWithConfigRepository.cs` | WKT parse + `SRID = 3765` |

**Prijevodi:** `src/locales/{hr,en}/translation.json`.

---

## 4. Glavni tokovi

1. **Pretraga adrese** (SearchBox) → Nominatim → odabrana lokacija
2. **Mapa** (AssetMapRefactored) → POI-i i poligoni unutar izokrone, prikaz izokrona (Valhalla)
3. **Detalji** (Details) → scoring, sadržaji, generiranje izvještaja
4. **Scoring** (ScoreResults) → **`POST /api/Score/for-location`**. ULAZ SASTAVLJA
   SERVER (`CustomerScoreService.BuildRequestAsync`) — isti kod za `/map`,
   `/analiza` i ugađanje. U `hybrid` načinu ocjena i dalje dolazi iz tog poziva,
   a `GET /api/hexscore/location` daje SAMO percentile i zonu. Izvor `hex`
   (čisti precomputed indeks) postoji i dalje, ali je drugi algoritam
5. **Manager** (`/manager`) → Configuration, Categories, Icons, Tržišne cijene,
   Razine cijena, Blizina centru, **Izvori projekata**, **Predloženi projekti**

### API (base `/api`)

| Controller | Što |
|---|---|
| Category | CRUD kategorija |
| Configuration / ConfigurationTyped | POI i poligoni po konfiguraciji |
| Score | **`for-location` (glavni scoring — server sastavlja ulaz)**, `calculate-science` (ulaz iz zahtjeva; testovi pariteta i „što ako"), `calculate-from-data` + `location-score-from-data` (legacy, druge formule — v. §5) |
| HexScore | `location`, `heatmap` — precomputed H3 ocjene |
| ClientScoringConfig | `locationScoreSource` (hex/api), hex rezolucija i verzija |
| MarketPrice | statistike, `levels` (GET/PUT), `stats-overall`, `precision-summary`, CRUD |
| CenterProximityConfig | konfiguracija blizine centru |
| PlannedProject | izvori (`/sources`), uvoz (`/sources/{id}/run`, `/run-all`), kandidati + pregled (`/candidates*`, `/summary`). **Zatvoreno**, samo interni. `GET /near` (zaseban `PlannedProjectReportController`): prihvaćeni zahvati u radijusu izvora za izvještaj — i kupac uz plaćeni `planned_projects`. Izvan ocjene |
| Routing | `car-route-tomtom`, `pedestrian-route` |
| Geocoding | `forward`, `raw-reverse` |
| Contours | izokrone |
| OpenTripPlanner | `trip-plan` |
| SharedReport | `GET /report/{id}` — jedini javni endpoint |

### Scoring algoritam

- Ocjene 1–10 po kategorijama
- Pristupačnost `A = sum(exp(-d/L))` za 5 najbližih POI-a
- Per-kategorija decay: transport 0,5 km, trgovine 0,8 km, škole 1,5 km (`DistanceDecayFactorKm`)
- Saturacija broja `1 - exp(-k*count)`
- Normalizacija `quality = 1 - exp(-raw/15)`
- Ukupno: ponderirani prosjek (`DefaultWeight` / `TotalScoreWeight`)
- Blizina centru opcionalno: `factor = exp(-distance_km / DecayKm)`
- Detaljno: `backend/WebApplication1/SCORING_ALGORITHM.md`

### Ključne tablice

| Tablica | Opis |
|---|---|
| `Categories` | DefaultWeight, CountWeight, DistanceWeight, IsNegative, DistanceDecayFactorKm, CountSaturationK, TotalScoreWeight, SemanticTags |
| `Configuration` | poveznica na tablicu POI/poligona, CategoryId, radijus, zastavice iz §2.1 |
| `MarketPrices` | oglasi (PropertyType, PriceEur, PricePerM2, Rooms, Floor, IsNewBuild, ListingDate, Lat, Lon, **GeocodePrecision**, LocationText, SettlementId, OpcinaId, geom_4326) |
| `MarketPriceLevels` | konfigurabilan lanac razina cijene (SortOrder, LevelKey, DisplayLabel, MinListings, AllowedPrecisions, IsEnabled) |
| `CenterProximityConfig` | singleton (Id=1) |
| `hex_scores` | precomputed H3 ocjene (**samo Zagreb**) |
| `PlannedProjectSources` | izvori za uvoz (ArcGIS URL, QueryParams, FieldMapping/CategoryMapping/StatusMapping kao jsonb, LastRun*), **ReportRadiusMeters** (doseg u izvještaju, 50–5000, zadano 1000) i **ReportCitation** (navod uz stavku; NULL = Name). **Zagreb seed** |
| `PlannedProjectCandidates` | red za pregled (UNIQUE SourceId+ExternalId, ContentHash, ReviewStatus, geom_4326+trigger). Izvan ocjene; prihvaćeni ulaze u informativni blok izvještaja (§5) |

Ostale konvencije: API URL `process.env.REACT_APP_API_URL || 'http://localhost:5212/api'`;
koordinate WGS84 (lat, lon), PostGIS 3765; centar Zagreba 45.8131, 15.9775.

---

## 5. Namjerno nedovršeno — ne „popravljaj" bez razgovora

- **Kriminal je namjerno skriven.** `reportContent.CRIME_UNIT_VERIFIED = false`
  gasi ga u svim generatorima odjednom. Viđena vrijednost (60,8) ne odgovara
  MUP-ovim brojkama na 100 000 (one su četveroznamenkaste) i pada točno u raspon
  MUP-ove *stope razriješenosti* — što bi značilo da je skala **obrnuta** i da je
  60,8 dobra vijest. Objaviti rizik s možda obrnutim predznakom gore je nego ne
  objaviti ništa.
- **Agregati cijena po području su trenutno prazni po dizajnu.** Svi postojeći
  redci su `unknown`/`city`/`district` (§2.6) i isključeni su. Izvještaji zato
  padaju na „šire područje". Popravlja se samo od sebe kako stižu novi scrapeovi
  s `exact`/`street`. Ne „rješavaj" ponovnim puštanjem `unknown`.
- **Poslužitelj je laptop.** Postgres, Docker i tunel žive na jednom stroju
  (§6.1b) — svjesna odluka zbog troška, primjerena beti i demu. Nije provjereno
  postoji li sigurnosna kopija baze IZVAN stroja; prije plaćenih kupaca treba
  barem noćni `pg_dump` na drugi disk ili u oblak.
- **Dva legacy scoring endpointa su još živa, i to su DRUGE formule.**
  `POST /api/Score/calculate-from-data` (`ScoreController.cs`) nema hedonic cap,
  ima `countBonus` i decay pogađa po IMENU kategorije; `POST
  /api/Score/location-score-from-data` + `LocationScoringService` je linearni
  model bez ijednog pozivatelja u `src/`. Nijedan više nije na putu nijednog
  ekrana — ostavljeni su namjerno dok se ne potvrdi da paritet stoji u
  produkciji. Micanje je backlog stavka, ne usputni posao.
- **`precompute.py` se razišao s C#-om**: quality bez podataka je `0.05`, a C#
  ima `max(0.03, 0.40 − 0.25·NoPresentWeight)`. Nakon prelaska na `for-location`
  hex više ne daje ukupnu ocjenu (samo percentile i heatmapu), pa to ne ulazi u
  brojku na ekranu — ali ostaje razlog zašto heatmapa i ocjena ne izgledaju
  usklađeno.
- **`hex_scores` je samo Zagreb** — `appsettings.json:ClientScoring:_TODO_`.
  Ne širi tiho, treba dogovor o shemi.
- **`hex-opcina-cross` još radi živi prostorni join** — zadnji korisnik `pt_3765`
  i razlog zašto je `HeavySpatialQueryCommandTimeoutSeconds` još 120 s. Samo
  Manager dijagnostika, nije na putu izvještaja ni mape.
- **`--regeocode-detail` postoji, ali se namjerno ne koristi.** Odluka: ne
  dohvaćamo ponovno stare stranice oglasa.
- **Numeracija sekcije 2 preskoči** kad nema odredišta putovanja.
- **`ScoreController` ima 825 redaka**, neizmijenjen. Refaktor u `ScoringCalculator`
  je u backlogu.
- **ESLint upozorenja** su prigušena s `ENV CI=false` u frontend Dockerfileu.
- **Kategorija bez semantičke oznake nikad ne može biti naslovna rečenica**
  verdikta („Najizrazitija strana je …"). `HEADLINE_SEMANTIC_TAGS` u
  `reportConclusion.js` pušta samo `walkability-*`/`transport`/`education`/`green`.
  Tihi gubitak za stare konfiguracije je NAMJERAN (radije nijedna rečenica nego
  „najizrazitija strana je koncertna dvorana"); dugoročno rješenje je
  operaterska zastavica na `Configuration` (opcija (c) u `docs/planovi/PLAN-narativ-ocjene.md`).
- **Planirani projekti su u izvještaju SAMO kao informativni blok (faza D),
  izvan ocjene.** Blok „Planirani gradski zahvati u blizini" (ključ
  `planned_projects`, u 1.5) u Wordu, PDF-u, na `/report/:id` i na `/analiza`
  kad je sekcija plaćena. Izvor: `GET /api/PlannedProject/near`
  (`PlannedProjectReportController` — Keycloak ILI kupac uz
  `RequiresSection("planned_projects")` + `RequiresAnalysis`). U izvještaj ide
  samo `ReviewStatus = 'prihvaceno'` (ne `novo`, ne `promijenjeno`),
  preciznost `exact`/`street`, bez statusa `gotovo`/`otkazano`, unutar
  `PlannedProjectSources.ReportRadiusMeters` (po izvoru, Manager). Udaljenost i
  smjer računa `PlannedProjectGeo` (najbliža točka geometrije, lokalna
  ravnina); REČENICU slaže model (`utils/plannedProjects.js` →
  `snapshot.plannedProjects[].text`, izvor s godinom uvijek uz stavku, navod iz
  `ReportCitation` ili `Name`), rendereri je samo ispisuju — čuva
  `report.purity.test.js` (odjeljci 8 i 9). Scoring (faza E, `PlannedProjectLevels`),
  SWOT „Prilike/Prijetnje" i GUP prometnice (faza F) još NISU uključeni.
  Uvoz je idempotentan: `UNIQUE (SourceId, ExternalId)` +
  `ContentHash` nad **mapiranim** poljima. Isti hash → dira se samo `LastSeenAt`;
  promijenjen hash → osvježi polja i prebaci već pregledano u `ReviewStatus =
  'promijenjeno'` (odluka se čuva, samo se označi za ponovni pregled). Bez
  geometrije → `LocationPrecision = 'unknown'` i NULL koordinata — **bez
  fallbacka na centar grada** (isto pravilo kao §2.6). Migracije i check:
  `backend/Commands/{add-plannedprojects-tables,seed-plannedprojects-sources,add-plannedproject-source-report-fields,check-plannedprojects-migrations}.sql`.

---

## 6. Operativno

### 6.1 Provjeri je li deploy stvarno prošao — ne pretpostavljaj

Dvaput u jednoj sesiji promjena je dijagnosticirana kao „ne radi", a pravi odgovor
je bio da container još vrti prethodni build.

```bash
# Backend deployan? Mora biti 401 (FallbackPolicy + [Authorize]), ne JSON.
curl -s -o /dev/null -w '%{http_code}\n' \
  https://app.mapzez.com/api/MarketPrice/stats-by-opcina

# Najnoviji backend? stats-overall je NOVA ruta — 404/prazno znači stari build.
curl -s https://app.mapzez.com/api/MarketPrice/stats-overall?propertyType=stan
```

Anoniman 200 s JSON-om, ili odgovor bez `medianPricePerM2`, znači da radi stara
slika. Rebuild eksplicitno — compose će rado iskoristiti keširanu:

```bash
docker compose -f docker-compose.mapzez.yml build --no-cache backend && \
docker compose -f docker-compose.mapzez.yml up -d backend
```

**Dijeljeni izvještaj je spremljeni snapshot** — popravak koda u generatoru ne
mijenja već podijeljeni link. Generiraj novi izvještaj da vidiš promjenu.

### 6.1a GTFS / OTP — graf se ne osvježava sam

OTP se pokreće s `--load --serve`: čita **samo `graph.obj`**, a .zip datoteke u
`data/otp/` ignorira. Novi GTFS + restart ne mijenja ništa; graf treba
izgraditi (`--build --save`).

I ne vjeruj `feed_info.feed_end_date`. ZET-ov feed je u kolovozu 2026. tvrdio
valjanost do **2030.**, a stvarno je stao **14. 6. 2026.** — svi dani vožnje su
mu u `calendar_dates.txt`, ne u `calendar.txt`. Mjeri horizont, ne deklaraciju:

```bash
python3 backend/Scripts/gtfs/check-gtfs-horizon.py data/otp/*.zip
./backend/Scripts/gtfs/refresh-otp.sh            # preuzmi → provjeri → izgradi → zamijeni
```

Na Windowsu/Git Bashu Docker ne razumije `/c/Users/...` — mount ode u prazno i
OTP javi „no transit nor OSM data available", što zvuči kao problem s podacima,
a nije. Skripta to rješava kroz `cygpath -m` + `MSYS_NO_PATHCONV=1`.

Pješačke rute idu kroz **Valhalla**, ne OTP — GTFS ih ne može popraviti. Ali
pješačke dionice *unutar* JPP itinerere nestanu kad GTFS umre, pa izgleda kao
da je pješačko routiranje u kvaru. Detalji: `backend/Scripts/gtfs/README.md`.

### 6.1b Laptop kao poslužitelj

Produkcija (`app.mapzez.com`, `auth.mapzez.com`) radi s laptopa (ASUS ROG Strix
G513) preko Cloudflare tunela → `localhost:3000` → nginx. Živa je samo kad vrijede
SVI uvjeti istodobno:

| Uvjet | Zašto | Gdje |
|---|---|---|
| Na struji: poklopac = ništa, spavanje i hibernacija = nikad | standby ovog stroja je „S0 Low Power Idle — Network **Disconnected**": zaspao = offline | `backend/Scripts/laptop-server/setup-laptop-server.ps1`, na SVIM shemama (Armoury Crate ih mijenja po načinu rada) |
| `cloudflared` kao Windows servis, s `--config` | pokrenut ručno umire s terminalom; kao LocalSystem bez `--config` ne nađe `~\.cloudflared\config.yml` | isti skript |
| Docker Desktop „Start when you sign in" + automatska prijava | Docker Desktop ne radi bez prijavljenog korisnika — nakon Windows Update restarta stranica stoji dok se netko ne prijavi | ručno (Sysinternals Autologon) |
| `restart: unless-stopped` na svim servisima | bez toga kontejner ostaje ugašen nakon restarta Dockera | `docker-compose.mapzez.yml` — vrijedi tek nakon `up -d` |

Prije slanja linka kupcu: `check-laptop-server.ps1` (samo čita, izlazni kod = broj
padova).

**Migracija PRIJE backenda.** Kupčev token provjerava se učitavanjem CIJELOG retka
`CustomerAccessTokens` (`CustomerTokenAuthentication`), pa backend s novim stupcem
na bazi bez njega ne ruši samo novu značajku nego SVAKI kupčev link.

### 6.2 Env na produkcijskom hostu

Produkcija koristi **`.env`** u korijenu projekta; compose ga pokupi sam. **Ne**
prosljeđuj `--env-file .env.mapzez` — to ime je iz starijih bilješki i pogrešno je.

```bash
docker compose -f docker-compose.mapzez.yml up -d
```

Backend treba `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_NAME`, `APP_DB_USER`,
`APP_DB_PASSWORD` (vidi `.env.example`). Postgres radi na hostu, ne u composeu —
lokalno `APP_DB_HOST=host.docker.internal`. Napomena: `host.docker.internal` se
razrješava **samo unutar containera** — u pgAdminu na hostu koristi `localhost`.

### 6.3 Referentni PDF

`C:/Users/Korisnik/Desktop/Analiza-Ulica-Josipa-Strganca.pdf` — ručno dotjeran
izvještaj prema kojem se ravnamo. 134 stranice, stvarnog sadržaja ~12.
`pdftotext -layout -f X -l Y` (pdftoppm nije dostupan).

Cjenovni orijentir: ručni izvještaj ~€80–150 za privatne, €40–80 za agencije.
Ocjena na naslovnici ide na skali **0–10**, ne 0–100.

---

## 7. Stil

- **Komentari objašnjavaju *zašto*, ne *što*** — uključujući koja je alternativa
  odbačena i zbog čega.
- **Helper umjesto copy-paste**: kad se isti obrazac pojavi 3+ puta, izdvoji ga.
- **Hrvatski u tekstu koji korisnik vidi**, engleski u kodu i komentarima.
- **i18n kroz `t(key, fallback)`** — fallback je uvijek hrvatski tekst.
- **Optional chaining i nullish coalescing** slobodno — oblici odgovora backenda
  variraju po hex/api/typed putu.
- **Nikad tiho ne briši `try { } catch { }`** — logiraj (Serilog / `console.warn`).

---

## 8. Backlog (po poluzi)

1. **Sprint 1 — multi-tenant za agencije (B2B)**: entitet `Agency`, `tenant_id`
   stupci, Keycloak role `agency_admin`/`agent`, izolacijski middleware,
   samostalna registracija, white-label PDF (BRAND tokeni su već centralizirani —
   dovoljno je ubaciti boje agencije u runtimeu). 3–5 dana.
2. **Multi-dest commute, persona i zone percentile u SharedReportView** — model
   ih već nosi, treba ih samo renderirati.
3. **Površiti `IsFallback`** klijentu (`ResolveSearchPolygonAsync` ga danas baca)
   + upozorenje u sučelju kad Valhalla padne na krug od 1 km.
4. **Migrirati `hex-opcina-cross` na FK stupce**, pa spustiti timeout sa 120 s.
5. **Refaktor `ScoreController`** u zaseban `ScoringCalculator`.
5a. **Maknuti `calculate-from-data` i `location-score-from-data`** (+
    `LocationScoringService`) kad paritet `/map` = `/analiza` = ugađanje bude
    potvrđen na produkciji. To je stvarni kraj priče o „četiri ocjene"; do tada
    su to dvije žive formule koje nitko ne zove.
6. **Potvrditi jedinicu za kriminal** pa upaliti `CRIME_UNIT_VERIFIED`.
7. **Čišćenje ESLint upozorenja** — tehnički dug, ne blokira.
8. **Jedan izvor verdikta u PDF-u.** Sekcija 4 još ima dva: PDF-nativni
   `computeVerdictKey` blok (gap note, top/weak kategorije, overall percentile)
   unutar 4.1, te modelov `conclusion.verdict.text` (sada s `highlight`). DOCX
   i web koriste samo model. Najčistije: model verdikt upije `computeVerdictKey`
   bogatstvo, PDF baci svoj blok.
9. **Rastaviti PDF 4.1 (nizak prioritet, kozmetika).** Jedno potpoglavlje danas
   nosi ocjene + tumačenje + AI komentar + buku + veliki rezultat; DOCX/web to
   razdvajaju u zasebne blokove.
10. **SWOT slabosti simetrično (nizak prioritet).** Obogaćene su prilike
    (prijevoz/zelenilo/obrazovanje), slabosti još dolaze samo s `cons` liste;
    mogle bi nositi i signal „rijetko zelenilo / slab prijevoz" (bez preklapanja
    s `buildAudienceFit`).
11. **Operaterska zastavica za naslovne kategorije** (`IsHeadlineCategory` na
    `Configuration` + polje u Manageru) — zamjenjuje heuristiku po oznakama
    (`HEADLINE_SEMANTIC_TAGS`); opcija (c) u `docs/planovi/PLAN-narativ-ocjene.md`.

---

## 9. Kad završiš komad posla

1. Ažuriraj §5 (ako si nešto namjerno ostavio nedovršeno) i §8 (backlog).
2. Ažuriraj datum na vrhu ovog dokumenta.
3. Pokreni `node --check` na dirnutim JS datotekama i `dotnet build` na backendu.
4. **Ne commitaj automatski** — korisnik pregleda i commita.

---

_Detaljni planovi pojedinih zahvata: `docs/planovi/PLAN-report-sync.md` (ujednačavanje tri
izvještaja), `docs/planovi/PLAN-report-v3.md` (ispravnost izvještaja), `docs/planovi/PLAN-marketprices-perf.md`
(prostorne performanse i podrijetlo geokodiranja). `docs/postavljanje/SECRETS_ROTATION.md` za tajne._
