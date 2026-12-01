# Preostali koraci — kupčeva stranica i stari dugovi

Izvršna lista. Svaki korak je samostalan: cilj, datoteke, postupak, kriterij
prihvaćanja i zamke. Radi ih redom — kasniji ovise o ranijima.

**Prije prve izmjene pročitaj:** `HANDOFF-customer-portal.md` (o čemu se radi),
`AGENTS.md` (tvrda pravila), `PLAN-customer-portal.md` (arhitektura).

---

## Stanje

| Faza | Sadržaj | Stanje |
|---|---|---|
| A | tablice, tokeni, Manager tab | napisano, migracija pokrenuta |
| B | shema `Customer`, brava na sekcijama | napisano |
| C | analiza, kvota, propusnica, rate limit | napisano |
| D | `/analiza`, tražilica, ekran s rezultatom | napisano, rezultat potpun |
| E | zajedničke prikazne komponente | **nije rađeno** |

Uz put do posla zatvorena je i rupa koja s njim nije imala veze:
`RoutingController` je bio otvoren kupcu, a njegova brava koordinate u listi ne
vidi. Detalji u koraku 3.

Sitno gotovo usput: presetovi sjena imaju **Jesen (5.11.)**.

### Korak 0 — potvrdi da deploy stvarno radi

Prije nego išta dodaješ. Ako je koji od ovih redaka crven, sve ostalo čeka.

- [ ] `dotnet build` i `dotnet test` prolaze
- [ ] `npm run build` u `Fronted/dream-dwell` prolazi
- [ ] Manager → „Pristupni linkovi" → izdaj token → link se otvori i pokaže
      **„Link je aktivan"** s kvotom
- [ ] u bazi: `SELECT "TokenHash" FROM "CustomerAccessTokens"` — vidiš samo
      sažetke, nigdje plaintext
- [ ] upiši adresu → analiza prođe → `UsedAnalyses` se poveća za 1 i pojavi se
      redak u `CustomerAnalysisLog`
- [ ] **put do posla**: upiši odredište → dobiješ auto i pješke. Četvrto
      odredište unutar iste analize mora dati „više od 3 nije moguće".
- [ ] **usporedba**: dvije analize → gumb „Usporedi lokacije" → tablica s obje
      adrese. Pusti prvu propusnicu da istekne (>15 min) pa otvori usporedbu —
      **mora i dalje raditi**, jer ne dohvaća ništa.
- [ ] u DevTools mreži: poziv na `customer/commute` **ne sadrži** ishodišne
      koordinate u tijelu

**Što u ovoj sesiji NIJE moglo biti provjereno** (nema dotneta ni baze u
razvojnom okruženju): `dotnet build`, `dotnet test` i `npm run build` do kraja.
Frontend testovi, ESLint, parse i razrješavanje importa jesu.
Sav C# je nepreveden — to je i dalje jedina prava provjera.

### Zašto postoji `backendUsings.test.js`

Jer je build dvaput pao na istoj sitnici:

    ScoreController.cs(646,40): error CS0103:
    The name 'JwtBearerDefaults' does not exist in the current context

Nastaje uvijek isto: atribut se kopira iz drugog kontrolera, u glavi se „prevede"
jer izgleda poznato, a `using` ostane u datoteci iz koje je kopiran. Prevodilac
to hvata — ali tek u Dockeru, tri minute kasnije.

Test čita C# izvor i uspoređuje popis simbola s usinzima, uzimajući u obzir
implicitne usinge Web SDK-a (prepisane iz generiranog `GlobalUsings.g.cs`, jer
`Microsoft.AspNetCore.Mvc` NIJE među njima iako bi se očekivalo). Provjereno da
pada kad se using ukloni, s istom porukom kao prevodilac.

**Najvažnija lekcija — prva verzija testa je bila zelena, a rupa je ostala.**
Striper je bacao cijeli interpolirani niz, a upravo se u njemu simbol najčešće
pojavljuje:

    [Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]

Ono u vitičastim zagradama je pravi kod i traži using, ali za striper je bio
tekst. Test je zato propustio `ConfigController.cs` — datoteku koja bi srušila
build odmah nakon `ScoreController.cs`. Zeleni test s rupom je gori od
nepostojećeg jer zaustavlja daljnju provjeru. Sada se sadržaj rupa `{...}`
zadržava, a literalni tekst odbacuje (`{{` je escape, ne rupa).

Dvije dodatne zamke pri pisanju tog testa, obje uhvaćene i obje poučne:

- Prva verzija je prijavljivala `Program.cs` zbog `System.Text.Json.JsonSerializer`
  — potpuno kvalificiranog imena kojem using ne treba. Lažna uzbuna brzo nauči
  ljude da provjeru preskaču, pa sada postoji pogled unatrag na točku.
- U komentaru sam napisao putanju `obj/*/...` i time zatvorio blok komentara
  usred rečenice. Datoteka se nije ni parsirala.

Kad `dotnet build` uđe u CI, ovaj test postaje suvišan i slobodno ga obriši.

---

## Korak 1 — PDF: maknuti obećanje bez pokrića  ✅ GOTOVO

**Zašto:** `AllowPdfExport` postoji kroz cijeli lanac — kvačica u Manageru,
stupac u bazi, polje u odgovoru sesije, redak na kupčevu ekranu — ali **iza toga
nema ni gumba ni izvoza**. Kupac čita „PDF: uključeno" i to je neistina.

**Datoteke:** `src/components/CustomerAnalysis.js`

**Postupak:** makni redak „Preuzimanje PDF-a" iz `<dl className="ca-facts">`.
Ostavi `AllowPdfExport` u bazi, Manageru i odgovoru sesije — pravo je ispravno
modelirano, samo ga ne treba obećavati dok ne postoji.

**Kriterij:** na kupčevoj stranici nigdje ne piše PDF.

**Kad se PDF bude radio** (nakon koraka 4): generira se iz **istog modela** koji
je već filtriran time što podaci isključenih sekcija nisu ni stigli. Nikad iz
zasebnog dohvata — to bi bila rupa kroz koju izlazi sve sakriveno.

---

## Korak 2 — filtriranje POI kategorija po retku  ✅ GOTOVO

`Services/Customer/CustomerCategoryFilter.cs` + primjena u `ConfigController`
(4 mjesta) i `ScoreController`. Odluka: **ocjenjuje se nad svime, prikazuje
filtrirano** — `totalLocationScore` ostaje izračunat iz svih kategorija pa isti
stan daje istu ocjenu bez obzira na paket.

**Naknadno otkriveno i popravljeno:** `calculate-science` je prvo ostao
interni-only, ali to je **put kojim aplikacija stvarno računa ocjene**
(`scoringConfig.js`, izvor „api"). Da je ostalo tako, kupac bi ocjenu dobivao s
drugog algoritma — druga brojka za istu adresu nego u prodanom izvještaju. Sada
je otvoren i filtriran. `location-score-from-data` i `hexscore` ostaju interni.

Izvor ocjena (`api`/`hex`/`hybrid`) stiže u odgovoru na analizu
(`ScoringSource`), pa se `config/client-scoring` ne mora otvarati kupcu.

**Najveći komad. Bez njega kupčev izvještaj ostaje prazan.**

**Zašto ovako:** `ScoreController` i `ConfigController` vraćaju **sve kategorije
u jednom odgovoru**. Gašenje cijelog endpointa uzelo bi kupcu i ono što je
platio; otvaranje bi mu dalo i ono što nije. Brava zato ide na retke.

### 2a. Servis

**Nova datoteka:** `backend/WebApplication1/Services/Customer/CustomerCategoryFilter.cs`

```csharp
public interface ICustomerCategoryFilter
{
    // Vrati samo kategorije čija je sekcija dopuštena tom pozivatelju.
    Task<List<T>> FilterAsync<T>(
        IEnumerable<T> categories,
        Func<T, string[]?> semanticTagsOf,
        Guid? customerTokenId,
        CancellationToken ct = default);
}
```

Mapa oznaka → sekcija. **Ne izmišljaj nove oznake** — ove već postoje i frontend
ih koristi u `src/utils/categoryKeywordMatch.js`:

| sectionKey | semantičke oznake |
|---|---|
| `education` | `education`, `walkability-edu` |
| `parks_greenery` | `green`, `walkability-parks` |
| `public_transport` | `transport`, `walkability-transit` |
| `objects_in_reach` | **sve ostalo** |

Pravilo za nepoznatu oznaku: kategorija bez ijedne poznate oznake pripada
`objects_in_reach`. Tako nova kategorija ne procuri kupcu kojem je taj ključ
ugašen, a ne nestane onome kojem nije.

Interni JWT (`customerTokenId == null`) → vrati sve, bez filtriranja.

### 2b. Primjena

**Datoteke:** `Controllers/ConfigController.cs` (`get-points`, `get-polygons`,
`closest-services`), `Controllers/ScoreController.cs`

Filtriraj **prije** nego odgovor izađe. Ne poslije, ne u frontendu.

### 2c. Otvaranje

Tek kad 2a i 2b rade, dodaj na oba kontrolera:

```csharp
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[RequiresAnalysis]
```

**Kriterij prihvaćanja:** s tokenom kojem je `education` ugašen, škole se ne
pojavljuju **ni u mrežnom prometu** (snimi promet u DevTools, ne gledaj samo
ekran), a ostale kategorije rade normalno. Interni Manager i dalje vidi sve.

**Zamke:**
- Ne otvaraj shemu prije nego filtriranje radi — poslao bi kupcu sve.
- `SemanticTags` je `string[]?` i može biti `null`.
- Ocjene se računaju iz kategorija; ako filtriraš prije ocjenjivanja, ukupna
  ocjena se mijenja po kupcu. **Odluči svjesno** i zapiši: filtrira li se prikaz
  ili i izračun. Preporuka: ocjenjuj nad svime, prikaži filtrirano — inače isti
  stan dobiva različitu ocjenu ovisno o paketu.

---

## Korak 3 — ekran s rezultatima  ✅ GOTOVO

Napravljeno: **ocjena lokacije s ocjenama po kategorijama**, **sadržaji u
okolici** (`Config/get-points`) i **buka**.

Ocjene idu preko `Score/calculate-science` — **istog endpointa kojim ih računa
interni alat**, pa je brojka ista kao u prodanom izvještaju.

Usput izdvojeno: definicija projekcije HTRS96 → WGS84 bila je lokalna konstanta
u `SearchBox.js`. Kupčeva stranica treba istu pretvorbu, a druga kopija niza s
`+lon_0=16.5 +x_0=500000` bila bi tiha katastrofa — tipfeler u jednoj znamenki
pomakne sve točke za stotine metara, ništa ne pukne, a ocjena postane netočna.
Sada je u `utils/htrs96.js`, s testom na poznatoj točki. Pomoćnik `customerFetch` u `utils/customerSession.js`
razlikuje tri ishoda koje backend vraća kao 403: `section_disabled` (tiho
izostavi — nije greška nego odgovor), `analysis_expired` (treba nova analiza),
ostalo (kvar).

**Zaključak ide kroz `buildReportModel`** — verdikt, SWOT i profili korisnika.
Isti model koji hrani DOCX, PDF i podijeljeni izvještaj, pa kupac čita isti
tekst koji stoji u dokumentu koji je platio.

Da bi to radilo, `get-points` i `get-polygons` sada vraćaju `semanticTags`.
Interni alat ih dohvaća s Manager endpointa koji kupcu nije dostupan; bez njih
bi SWOT i profili prepoznavali kategorije po hrvatskim NAZIVIMA i tiho dali
drukčiji zaključak — a tekst bi i dalje izgledao suvislo.

**15-minutna četvrt, tržišna cijena i stručni komentar** također idu kroz
model. Izokrone se dohvaćaju s `Contours/*`, a `addressDetails` (Nominatimov
`address` objekt) stiže u odgovoru na analizu — bez njega cijena ne razriješi
lanac naselje → gradska četvrt → šire područje, pa bi sekcija ostala prazna
iako je plaćena.

**Put do posla** i **usporedba dviju lokacija** su gotovi. Oboje je otvorilo
pitanje koje prije nije postojalo, pa ih vrijedi pročitati prije diranja.

#### Put do posla — i rupa koju je otkrio

Kupac upisuje odredište; auto (TomTom) i pješke (Valhalla) računa
`CustomerCommuteController`. **Ishodište se ne prima iz zahtjeva** nego čita iz
`CustomerAnalysisLog`.

Zašto: `RoutingController` je bio otvoren kupcu s `[RequiresAnalysis]`, što
izgleda kao zaštita. Ali njegovo tijelo nosi `List<CoordinateModel> Locations`, a
`ExtractCoordinates` gleda samo skalarna svojstva prve razine — liste ne otvara.
Propusnica za jedan stan zato je vrijedila za rutu Osijek→Dubrovnik,
neograničeno. TomTom se plaća po pozivu, pa to nije bilo samo curenje podataka.

`RoutingController` je sada **samo interni**. Popravljati `ExtractCoordinates` da
razumije liste bilo bi krivo: ishodište bi i dalje dolazilo iz zahtjeva, a
napadač ga bira.

Tri brave koje to sada drže, sve tri izvršne:

- `CustomerAnalysisGuardTests.KoordinateUListi_BravaIhNeVidi` — zapisuje da brava
  liste ne vidi, da sljedeći čitatelj zna da smo znali.
- `reportSections.gate.test.js` — nijedan kontroler ne smije kombinirati
  **vezano svojstvo** `List<CoordinateModel>` i kupčevu shemu. Prva verzija tog
  testa gledala je svaku pojavu tipa i prijavila `CustomerCommuteController`,
  koji listu slaže u kodu iz sigurnih izvora — pa razlika između vezanog
  svojstva i lokalne varijable nije sitnica nego cijelo pravilo. Provjereno da
  test pada kad se shema vrati na `RoutingController`.
- `customerSession.test.js` — frontend **ne šalje** ishodište. Broji ključeve
  tijela, jer bi provjera pojedinih imena propustila `origin`, `from`, `homeLat`.

Odredište namjerno **nije** ograničeno radijusom od 2 km — put do posla po
definiciji ide preko grada. Brava je na BROJU odredišta po analizi
(`Customer:MaxCommuteDestinations`, zadano 3), plus rate limit, plus rok
propusnice. Brojač je u `IMemoryCache` s rokom propusnice: restart ga vraća na
nulu, što je svjesno — trajni stupac u bazi za nešto što istekne za 15 minuta ne
bi platio svoju cijenu.

**Zaseban rate limit** (`CustomerCommute`, `Customer:CommutesPerHour`, zadano
60). Prva verzija je koristila politiku analiza; obje dijele isti ključ, pa bi
odredišta jela analize — uz 30 analiza na sat i 3 odredišta po analizi, kupac
koji normalno radi probije granicu na 30. pozivu i dobije „previše pretraga"
usred posla koji je platio. Ograničenje bi kažnjavalo namjensko korištenje.

**Ovaj endpoint traži propusnicu i od internog korisnika**, iznimno od pravila po
kojem `RequiresAnalysis` internog propušta. Razlog: ondje propusnica samo otvara
vrata, a ovdje nosi **jedini podatak o ishodištu** — nema što propustiti. Interni
korisnik ionako ima `RoutingController`, gdje ishodište šalje sam.

#### Usporedba — dvije, ne tri

`CustomerCompareScreen` renderira `buildLocationCompare` iz `reportCompare.js` —
**isti račun koji hrani PDF i DOCX**. Dodan mu je redak s ukupnom ocjenom, ali
samo kad je barem jedna lokacija ima; inače bi svaki PDF dobio prazan redak na
vrhu.

Dvije, ne tri: interni alat nosi A/B/C jer agent uspoređuje ponudu, kupac bira
između dva stana, a svaka lokacija troši analizu iz kvote.

**Usporedba ništa ne dohvaća.** Snimke se čuvaju u `CustomerAnalysis.js`, u
roditelju. Propusnica traje 15 minuta, pa je dok kupac analizira B propusnica za
A odavno mrtva — usporedba koja bi tada zvala backend ili ne bi radila ili bi
naplatila analizu drugi put.

Dvije zamke u tom čuvanju, obje uhvaćene prije isporuke:

- Snimka iste analize javlja se **više puta** (kad stignu ocjene, pa kad kupac
  doda odredište). Zamjenjuje se **na mjestu**; prva verzija je filtrirala pa
  dodavala na kraj, zbog čega bi osvježena snimka lokacije A skočila u stupac B
  i kupcu bi se stupci zamijenili usred gledanja.
- `CustomerResultScreen` ima `key={analysis.analysisId}`. Bez toga React ponovno
  koristi istu instancu i stanje prethodne lokacije (ocjene, odredišta, scena)
  preživi pod novom adresom.

**Zamka koja me dvaput uhvatila:** nazivi polja u modelu nisu ono što se čini.
`conclusion.verdict` je OBJEKT s `.text`, a cijena je `market.hasMedian` +
`market.medianPricePerM2Formatted`, ne `pricePerM2`. Prije renderiranja bilo
čega iz modela — pogledaj kako to čita `SharedReportView.js`. Kriva
pretpostavka o imenu ne puca glasno; sekcija se jednostavno nikad ne prikaže.

### Izvorni opis koraka

**Cilj:** kupac vidi ono zbog čega plaća — ocjene, 15-minutnu četvrt, zaključak,
cijene.

**Datoteke:** `src/components/CustomerResultScreen.js`, `src/utils/reportModel.js`

**Postupak:** kupčev ekran je **četvrti renderer istog modela**. Prikupi podatke
(sada dostupne nakon koraka 2), pozovi `buildReportModel`, renderiraj sekcije
prema `analysis.enabledSections`.

**Zamka koja poništava cijelu sesiju rada:** ako se uhvatiš da pišeš paralelni
izračun ocjena ili teksta za kupca — **stani i pitaj**. Pravilo „jedan model,
više renderera" (AI_CONTEXT §2.4) postoji jer su se DOCX i PDF već jednom
razišli i isti stan je u dva dokumenta imao dvije cijene.

**Kriterij:** ista lokacija daje **iste brojke** na `/map`, u DOCX-u, u PDF-u i
na `/analiza`. Provjeri usporedbom, ne dojmom.

---

## Korak 4 — faza E: zajedničke prikazne komponente

**Zašto:** `/report/:id` i `/analiza` prikazuju isti sadržaj iz dva različita
koda. Razići će se.

**Nova mapa:** `src/components/report/`

Izvuci iz `SharedReportView.js`: `SubSection`, tablicu ocjena, walkability
tablicu, SWOT, profile, mjesečne stupce osunčanosti.

**Tvrdo pravilo:** komponente su **čisto prikazne**. Dohvat podataka ostaje u
stranici. Čim komponenta sama nešto dohvati, dvije stranice prestaju biti
usporedive i brava se može zaobići iz komponente.

**Kriterij:** `grep -rn "fetch\|API_BASE_URL" src/components/report/` ne vraća
ništa.

---

## Korak 5 — sitnije rupe

### 5a. Manager: izmjena sekcija postojećeg tokena
Backend podržava (`UpdateTokenRequest.SectionOverride`), sučelje nudi samo pri
izdavanju. Danas se paket mijenja izdavanjem novog linka.
**Datoteka:** `src/components/CustomerTokensManager.js`

### 5b. Lijeno učitavanje 3D karte
`/report/:id` montira tri WebGL konteksta odmah, a 3D je pri dnu i često se
nikad ne vidi. `IntersectionObserver`, desetak redaka.
**Datoteka:** `src/components/SharedReportView.js`

### 5c. `map_3d` — prikazni gate
Tlocrti dolaze iz javnog Overpassa u pregledniku, pa gašenje sakriva prikaz ali
ne i podatak. Ako postane naplatna stavka, scena mora ići preko
`BuildingsController` (već ima bravu). **Odluka, ne popravak.**

---

## Korak 6 — stari dugovi

### 6a. Radijus sjena — jedini koji utječe na točnost
`FETCH_RADIUS_M = 250` u `SolarLayer.js` kraći je od stvarnih sjena. Zgrada od
20 m pri Suncu na 5° baca sjenu od **229 m**, zimi i preko 500 m. Zgrade izvan
kruga ne ulaze u račun, pa osunčanost zna biti **previsoka**.

Dvije opcije: povećati radijus (skuplji Overpass upit, sporiji račun) ili to
napisati u ogradu. **Trenutna ograda ispod prikaza radijus uopće ne spominje** —
to je minimum koji treba napraviti u svakom slučaju.

### 6b. Ostalo
- `CRIME_UNIT_VERIFIED = false` — ljestvica kriminala nije potvrđena.
- Rupa u numeriranju sekcije 2 kad nema odredišta za put do posla.
- Vremenska zona u `SolarLayer` je zona preglednika. Za internu kartu prolazi;
  za izvještaj je riješeno (`makeZonedDateMs`).

---

## Redoslijed

```
0. potvrdi deploy                       ← ako ovo ne prođe, ostalo je nagađanje
1. PDF: maknuti obećanje                ~30 min
2. filtriranje kategorija po retku      ← najveći komad
3. ekran s rezultatima iz modela
4. faza E: zajedničke komponente
5. sitnice (Manager, lijeno učitavanje)
6. stari dugovi (radijus sjena prvo)
```

Koraci 1 i 6a mogu se napraviti odmah i neovisno o svemu ostalom.
