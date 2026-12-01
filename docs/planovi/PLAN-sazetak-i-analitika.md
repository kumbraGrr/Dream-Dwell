# Zadaća: „provjereno, nema" u izvještaju + analitika pretraga

Za AI koji ovo preuzima. Dva odvojena zadatka, A i B. Rade se **redom** i
**odvojeno se commitaju** — nemaju ništa zajedničko osim što su oba tražena
istog dana.

Sve tvrdnje o kodu ovdje su provjerene čitanjem datoteka, s brojevima redaka.
Ako ti se nešto ne slaže, prvo provjeri jesi li na istoj verziji, pa tek onda
vjeruj meni.

---

## Pravila koja vrijede za oba zadatka

Nasljeđuju se iz `PLAN-analiza-v5.md`, `PLAN-ponavljanje-i-ostatak.md` i
`PLAN-ocjena-odsutnih-kategorija.md`:

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Ocjena ne smije ovisiti
   o kupčevu paketu. Prikaz smije.
2. **„Jedan model, više renderera."** Ekran, DOCX i PDF crtaju ISTI snapshot.
   Nikad ne izvodi isti zaključak triput.
3. **„Prazno ≠ nepoznato."** U zadatku A to je cijela poanta — vidi A2.
4. **Test se mora dokazati.** Svaki novi test mora **pasti** kad mutiraš kod
   koji testira, a u komentaru testa mora pisati **čime si to dokazao**. U ovom
   projektu su zeleni-a-šuplji testovi prošli pet puta.
5. **Frontend, uvijek cijeli paket:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   Nikad goli `npx jest` — Babel konfiguraciju drži CRA.
6. Zatečeno stanje: **686/686 frontend testova zeleno**, build čist.

### 7. ⚠ NOVI STUPAC = MIGRACIJA + SNAPSHOT. Bez iznimke.

Ovo je pravilo napisano **danas, nakon pada produkcije**, i oba zadatka ispod
dodaju stupce — pa ga pročitaj do kraja.

`Categories.PenalizeAbsence` dodan je na model, a migracija nije napisana
(postojala je samo ručna skripta u `backend/Commands/`, i nije bila pokrenuta).
EF svejedno upisuje svaki stupac iz modela u **svaki** `SELECT`:

```
SELECT c."Id", …, c."PenalizeAbsence" FROM "Categories" AS c
→ 42703 column c.PenalizeAbsence does not exist
```

Palo je čitanje kategorija, a s njim **lijepa imena, cijeli scoring i popis
sadržaja** („nije pronađeno nijedno stajalište" iako stajališta postoje).
Jedan nedostajući stupac, tri naizgled nepovezana kvara.

Dakle za svaki stupac koji dodaš:

- migracija u `Infrastructure/Migrations/` — koristi
  `migrationBuilder.Sql("ALTER TABLE … ADD COLUMN IF NOT EXISTS …")`, ne
  `AddColumn`, da baza na kojoj je ručna skripta već pokrenuta ne padne;
- unos u `DreamDwellContextModelSnapshot.cs`, **unutar bloka te entitete**;
- provjeri se s `backend/Commands/HITNO-provjeri-i-popravi.sql` — uspoređuje
  cijelu shemu (224 stupca, 19 tablica) s modelom. Pokreni ga prije i poslije.

Aplikacija se **ne migrira sama** — nema `Database.Migrate()` nigdje u
`Program.cs`. Netko mora pokrenuti migraciju rukom. Napiši to u opis commita.

---

# ZADATAK A — „provjereno, a nema" u izvještaju

## A1. Nalaz: popis već postoji, ali umire u logu

`Services/ScienceScoreCalculator.cs`, oko retka 128:

```csharp
var excluded = allCategories
    .Where(c => !HasData(c) && !(c.PenalizeAbsence && !c.IsNegative && LayerQueried(c)))
    .Select(c => CategoryDisplay.GetDisplayName(c))
    .ToList();
if (excluded.Count > 0)
    Log.Information("score: {Count} kategorija bez sadržaja ne ulazi u ocjenu ({Names}{More})", …);
```

Izračun je gotov i točan. Ide **samo u Serilog**. Ne ulazi u
`ScienceScoreResponse` (`Controllers/ScoreController.cs:694`):

```csharp
public sealed record ScienceScoreResponse(
    double TotalScore,
    string? PenaltyApplied,
    IReadOnlyList<ScienceCategoryResult> Categories);
```

Zato izvještaj ne može reći „provjerili smo, ondje toga nema". Posao u ovom
zadatku je **prijenos te liste do kupca**, ne novi izračun.

## A2. Tri stanja, ne dva — ovo je cijeli zadatak

Ovo je jedino mjesto gdje se ovaj zadatak može ozbiljno pokvariti, pa ga
napravi prvo i provjeri ga prije nego napišeš ijedan redak prikaza.

Kategorija koja nije u rezultatu može biti u **tri** različita stanja:

| stanje | značenje | smije li u sažetak |
|---|---|---|
| upitana, vratila nula redaka | **nalaz o lokaciji** — ondje doista nema | **DA** |
| nije upitana (paket, pao upit) | **izostanak podatka** — nismo ni gledali | **NE** |
| nema konfiguraciju | sloj ne postoji u sustavu | **NE** |

Gornji `excluded` **miješa sva tri**. `LayerQueried(c)` je u njemu iskorišten
samo da odluči smije li se kazniti — ne da odvoji „provjereno" od
„neprovjereno". Ako ga proslijediš takvog, izvještaj će tvrditi da na lokaciji
nema bolnice zato što kupac nije platio zdravstvenu sekciju. To nije netočno
formulirano — to je **neistina o lokaciji**, i gore je od šutnje.

Zato razdvoji na dvije liste:

```csharp
// „Provjereno, nema" — sloj je STVARNO upitan i vratio nula redaka.
// Samo ovo je nalaz o lokaciji.
var checkedEmpty = allCategories
    .Where(c => !HasData(c) && LayerQueried(c) && HasConfiguration(c) && !c.IsNegative)
    .ToList();

// „Nije provjereno" — nikad ne ide kupcu, ide u log kao i dosad.
var notChecked = allCategories
    .Where(c => !HasData(c) && !LayerQueried(c))
    .ToList();
```

`HasConfiguration(c)` još ne postoji — trebaš ga. Kategorija bez ijedne
konfiguracije ne može ništa vratiti, pa „provjereno, nema" za nju nije nalaz
nego naša rupa u postavkama. Na tvojim podacima takva je danas **Tržnice**
(vidi `data1788089000573.csv`, status „nema konfiguraciju"). Popis dobiješ iz
istih struktura iz kojih se grade `pointByCat` / `polyByCat`, ili proslijedi
skup `CategoryId` iz konfiguracija — pogledaj kako `CustomerScoreService`
gradi `queriedCategoryIds`, isti obrazac.

**Negativne kategorije izostavi.** „Nema klizišta" i „nema zatvora" je dobra
vijest; popis pod naslovom „nije pronađeno" koji nabraja opasnosti čita se kao
mana. Ako ih baš želiš pokazati, idu u zaseban, drugačije naslovljen blok — ali
to nije ovaj zadatak.

## A3. Filtar vidljivosti — obavezan

`ScienceScoreCalculator.cs:193`:

```csharp
var visibleCategories = await _categoryFilter.FilterAsync(
    total.Categories,
    c => scienceById.TryGetValue(c.CategoryId, out var cat) ? cat.SemanticTags : null,
    customerTokenId, ct);
```

Novi popis **mora proći kroz isti `FilterAsync`**, s istim izvorom
`SemanticTags`. Inače popis „nema toga u blizini" postaje popis onoga što kupac
nije platio — procuri sadržaj paketa, i to na najgluplji mogući način.

Napiši test baš za ovo: dva različita paketa na istoj adresi, popis odsutnih
mora se razlikovati po vidljivosti, a **ukupna ocjena mora ostati identična**.
Postoji uzor — `DreamDwell.Tests/ScienceAbsencePenaltyTests.cs`, test
neovisnosti o paketu.

## A4. Prijenos do izvještaja

**Backend.** Dodaj četvrti član s pretpostavljenom vrijednošću, da postojeći
pozivi i dalje prevode:

```csharp
public sealed record ScienceScoreResponse(
    double TotalScore,
    string? PenaltyApplied,
    IReadOnlyList<ScienceCategoryResult> Categories,
    IReadOnlyList<AbsentCategory>? CheckedEmpty = null);

/// <summary>Kategorija koja je provjerena i nije vratila nijedan sadržaj.</summary>
public sealed record AbsentCategory(int CategoryId, string Name, string? Section);
```

Vrati `CategoryId` i `Section`, ne samo ime: prikaz ih treba za grupiranje i za
spajanje s onim što već postoji na ekranu (v. A5). Ime uzmi kroz
`CategoryDisplay.GetDisplayName(c)`, kao i postojeći kod — ne slaži novi
prioritet imena.

**Frontend.** Ulazi u `utils/buildShareReportSnapshot.js`, jednom, kao polje
snapshota. Ekran, DOCX (`utils/detailsDocxGenerator.js`) i PDF
(`utils/detailsPdfGenerator.js`) ga **čitaju**, ne izvode. Uzor je
`reportModel?.informationLayers` — `detailsPdfGenerator.js:787`; oba generatora
ga čitaju iz modela i imaju vlastito izvođenje samo u `else` grani. Postoji i
čuvar te discipline: `utils/reportGenerators.purity.test.js`. Napiši isti takav
za novo polje.

## A5. ⚠ Zamka: ovo je novi izvor ponavljanja

Cijela prethodna sesija bila je uklanjanje ponavljanja s ekrana. Ovaj zadatak
ga vrlo lako **vraća**.

`components/report/TransitStops.js:35` već piše:

> U dohvaćenom krugu oko lokacije nije pronađeno nijedno stajalište javnog
> prijevoza.

Ako sažetak nabroji i „Javni prijevoz", kupac istu činjenicu čita dvaput, na
dva mjesta, drugim riječima. To je točno ono što smo uklanjali.

Zato: **kategorija koja već ima vlastitu rečenicu „nema" na ekranu ne smije se
ponoviti u sažetku.** Obrazac je već razrađen — `utils/reportConclusion.js`,
funkcija `sectionHidden(key)`. Pogledaj je prije nego napišeš svoju; prvotna
verzija tog čuvara bila je **napisana naopako** (propuštala je nalaz točno kad
je sekcija bila vidljiva) i to je otkrio tek ispravno napisan test, ne čitanje.

Napravi jedan popis parova `kategorija → sekcija koja već govori o njoj`, na
jednom mjestu, i sažetak filtriraj kroz njega. Test: sekcija javnog prijevoza
vidljiva → „Javni prijevoz" nije u sažetku; sekcija sakrivena → jest.

## A6. Formulacija

Rečenica mora reći **što je provjereno**, ne samo što nedostaje. Razlika je
između korisnog nalaza i optužbe:

- ✅ „U krugu analize provjereni su i nisu pronađeni: tržnice, knjižnice."
- ❌ „Nedostaje: tržnice, knjižnice."

Drugo tvrdi da bi ih trebalo biti. To je prosudba, a mi mjerimo.

Ako je popis dulji od ~6 stavki, skrati ga i dodaj broj („i još 4"). Popis od
petnaest imena nitko ne čita, a izvještaj izgleda kao da je lokacija pustinja —
što najčešće nije, nego smo samo mnogo toga tražili.

## A7. Isplati li se uopće

Da, uz A2, A3 i A5. Bez A2 je izvještaj koji laže; bez A3 curi paket; bez A5
ponavlja ono što smo upravo počistili. S njima trojim, sažetak zatvara pravu
rupu: danas odsutnost **nestane bez traga**, pa kupac ne zna razlikuje li se
„nema" od „nismo gledali". To je ista rupa koju smo popravili u ocjeni
(`PenalizeAbsence`); ovo je njezina strana prema kupcu.

---

# ZADATAK B — analitika: tko je preko kojeg linka što tražio

## B1. Nalaz: većina toga već postoji

Ne gradi ovo iznova. Postoji tablica `CustomerAnalysisLog`
(`Core/Infrastructure/Data/Models/CustomerAnalysisLogEntry.cs`):

| stupac | sadržaj |
|---|---|
| `TokenId` | **koji pristupni link** — točno ono što je traženo |
| `AnalysisId` | propusnica za tu jednu analizu |
| `Address` | adresa |
| `Latitude`, `Longitude` | koordinate |
| `RequestedAt` | kad |
| `ClientIp` | s koje adrese |

Piše se u `Controllers/CustomerAnalysisController.cs:191`, čita se preko
`GET /api/CustomerTokens/{id}/usage` (`CustomerTokensController.cs:271`) —
zadnjih 100 zapisa po tokenu, plus ukupan broj.

Pitanje „preko kojeg linka je netko što tražio" dakle **već ima odgovor u
bazi**. Prvo pokreni taj endpoint i pogledaj podatke; moguće je da ti za dio
onoga što želiš ne treba nikakav novi kod.

## B2. Prava rupa: neuspjele pretrage se ne bilježe

`CustomerAnalysisController.cs:156`:

```csharp
var hit = await GeocodeFirstAsync(request.Address!);
if (hit == null) return NotFound(new { error = "address_not_found" });
```

Vraća se **prije** zapisa u log. Dakle:

> Ako je netko upisao nešto što nismo našli, toga nema nigdje.

A upravo to je „što ljudi upisuju" — i najvrjedniji podatak koji ovdje možeš
dobiti. Uspješne pretrage govore da proizvod radi. **Neuspjele govore gdje ne
radi**: koje formulacije adresa geokoder ne razumije, koje gradove ljudi
očekuju a mi ih ne pokrivamo, gdje se ljudi odustanu.

Iz iskustva sa scraperom u ovom istom projektu: kad smo izmjerili 1485 stvarnih
upita iz njegovog cachea, **51,5 % njih nije bila adresa nego oglasni tekst**.
Nitko to nije slutio dok se nije izmjerilo. Očekuj slično iznenađenje ovdje.

## B3. Druga rupa: sirovi upis se gubi

Isti redak, 191:

```csharp
Address = resolved ?? request.Address,
```

`resolved` je ono što je **geokoder vratio**, ne ono što je čovjek **upisao**.
Netko upiše „ilica 5 zg", u bazi stoji „Ilica 5, 10000 Zagreb". Za analitiku je
zanimljivo baš ono prvo — kako ljudi pišu.

## B4. Što napraviti

Tri nova stupca na `CustomerAnalysisLog` (uz pravilo 7 — migracija **i**
snapshot):

| stupac | tip | zašto |
|---|---|---|
| `RawQuery` | `text NULL` | doslovno ono što je upisano, prije geokodiranja |
| `Outcome` | `text NOT NULL DEFAULT 'ok'` | `ok` / `not_found` / `invalid` |
| `Charged` | `boolean NOT NULL DEFAULT true` | je li ova pretraga potrošila analizu |

`Outcome` neka bude tekst, ne bool: trećа vrijednost se uvijek pojavi, a
`IsSuccess` se tada ne da proširiti bez migracije. `Charged` treba jer bez njega
ne možeš razlikovati „kupac je iskoristio 40 analiza" od „kupac je 40 puta
pokušao" — a to su vrlo različite priče kad se javi da mu je kvota nestala.

**Zapiši i neuspjeli pokušaj**, prije `return NotFound(...)`:

```csharp
if (hit == null)
{
    _context.CustomerAnalysisLog.Add(new CustomerAnalysisLogEntry
    {
        TokenId    = token.Id,
        AnalysisId = Guid.Empty,          // nema propusnice — analiza nije počela
        RawQuery   = request.Address,
        Address    = null,                // ništa nije razriješeno; ne izmišljaj
        Outcome    = "not_found",
        Charged    = false,
        RequestedAt = DateTime.UtcNow,
        ClientIp   = HttpContext.Connection.RemoteIpAddress?.ToString(),
    });
    await _context.SaveChangesAsync(cancellationToken);
    return NotFound(new { error = "address_not_found" });
}
```

### ⚠ Ne naplaćuj neuspjeli pokušaj

Postojeći komentar u kodu (redak ~161) glasi:

> *Naplatiti pa ne naći adresu znači da kupac plaća našu grešku.*

To pravilo ostaje. Zapisivanje neuspjeha **ne smije** pomaknuti
`ExecuteUpdateAsync` koji uvećava `UsedAnalyses` iznad provjere geokodiranja.
Ako se zateknеš kako premještaš naplatu da bi lakše zapisao log — stani, to je
znak da ideš krivim putem. Log je jeftin, kvota je kupčev novac.

Isto vrijedi za `token == null` (interni put): danas se tada ne zapisuje ništa.
Neka tako i ostane — ovo je analitika kupčevih linkova, a interne pretrage bi
je samo zamutile.

## B5. Pregled: skupno, ne po tokenu

Postojeći `/usage` je „zadnjih 100 za JEDAN token" i služi provjeri
zloupotrebe. Za pitanje „gdje i što ljudi upisuju" treba pogled **preko svih
tokena**. Novi endpoint, npr. `GET /api/CustomerTokens/analytics`, s
parametrima `from`, `to`, `outcome`, i tri odgovora:

1. **po linku** — broj pretraga, uspješnih/neuspjelih, prva i zadnja;
2. **najčešći neuspjeli upisi** — `RawQuery` grupiran, sortiran po broju;
   ovo je popis koji se stvarno čita i po kojem se odlučuje;
3. **po području** — grupiranje po naselju iz razriješene adrese ili po
   zaokruženim koordinatama; „gdje" iz pitanja.

Sve `AsNoTracking()`, sve stranično. Prije nego dodaš indeks, izmjeri — tablica
je vjerojatno mala i indeks na `RequestedAt` je jedini koji će se isplatiti.

## B6. ⚠ Osobni podaci — pročitaj prije nego kreneš

Ovo nije formalnost i ne odlučuje se u kodu.

`ClientIp` + upisana adresa + vrijeme je **osobni podatak** po GDPR-u, a
kombinacija je jača od svakog dijela zasebno: IP adresa plus „tražio Ilica 5 u
14:32" je vrlo blizu identifikaciji osobe. Tablica već danas sadrži IP, ali dok
je služila samo evidenciji zloupotrebe imala je jasnu i usku svrhu. Čim postane
analitika, svrha se širi — a to je točno ono što GDPR traži da bude
obrazloženo.

Konkretno, prije nego ovo pusti u rad:

- **Rok čuvanja.** Odluči broj (npr. 12 mjeseci) i napiši posao koji starije
  zapise briše ili im briše IP. Zapis bez roka je zapis zauvijek.
- **Ne dodaj ništa identifikacijskije.** Bez `User-Agent`, bez kolačića, bez
  otiska preglednika. Za „gdje i što ljudi upisuju" ništa od toga ne treba, a
  svako povećava izloženost.
- **Razmisli treba li IP uopće u analitičkom pogledu.** Za evidenciju
  zloupotrebe treba. Za pitanje koje je postavljeno — ne treba. Novi endpoint
  ga ne mora vraćati; neka ostane u tablici, izvan pogleda.
- Ako imate politiku privatnosti ili uvjete korištenja, ovo je vjerojatno
  trenutak da se u njima spomene. **Nisam pravnik i ovo nije pravni savjet** —
  ako je proizvod u prodaji u EU, provjeri s nekim tko to jest.

Napiši ovu odluku u kod, uz model, kao komentar. Za godinu dana nitko se neće
sjećati je li rok čuvanja bio odluka ili previd.

## B7. Testovi za B

- Neuspjela pretraga **zapiše redak** i **ne poveća** `UsedAnalyses`.
  Dokaži mutacijom: makni `Charged = false` ili pomakni inkrement iznad
  provjere — test mora pasti.
- Uspješna pretraga zapiše i `RawQuery` (upisano) i `Address` (razriješeno), i
  ta se dva **razlikuju** kad geokoder normalizira unos.
- Interni put (`token == null`) ne zapisuje ništa.
- Skupni endpoint ne vraća `ClientIp` (ako tako odlučite u B6).

---

# Redoslijed

1. Pokreni `HITNO-provjeri-i-popravi.sql`, dio 1. Shema mora biti čista prije
   nego išta dodaješ.
2. **Zadatak B prvi.** Manji je, ne dira ocjenu, i svaki dan bez njega je dan
   izgubljenih podataka o neuspjelim pretragama.
3. Zadatak A. Najprije A2 (tri stanja) i A3 (filtar), pa tek onda prikaz.
4. Nakon svakog: cijeli frontend paket + build, i `dotnet test`.

# Kako znati da je gotovo

- Neuspjela pretraga se vidi u bazi, a kvota je nepromijenjena.
- Skupni pregled pokazuje najčešće **neuspjele** upise — i ondje piše nešto što
  niste očekivali. Ako ne piše, provjeri filtrira li upit slučajno neuspjehe.
- Ista adresa s dva različita paketa: **ista ukupna ocjena**, različit popis
  odsutnih kategorija.
- Sekcija javnog prijevoza vidljiva → „Javni prijevoz" se **ne** pojavljuje u
  sažetku odsutnih. Nijedna činjenica dvaput.
- Rok čuvanja zapisan i posao koji ga provodi postoji.

I posljednje, jer se u ovom projektu dogodilo šest puta: **zeleni testovi nisu
dokaz.** Pokreni stvarnu analizu na stvarnoj adresi i pogledaj ekran.

---

# Stanje izvedbe (30. 8. 2026., večer)

## ZADATAK B — izveden, uz tri dopune

Drugi AI je napravio B u cijelosti i dobro:

| Mjesto | Što |
|---|---|
| `CustomerAnalysisLogEntry.cs` | `RawQuery`, `Outcome`, `Charged` + zapis odluke o roku čuvanja |
| `20260830130000_AddAnalyticsColumnsToCustomerAnalysisLog.cs` | tri stupca, sve `IF NOT EXISTS`; **djelomični** unique indeks na `AnalysisId` (izuzima `Guid.Empty`) |
| `DreamDwellContextModelSnapshot.cs` | blok za `CustomerAnalysisLogEntry` (dosad ga uopće nije bilo — tablicu je stvarala ručna skripta) |
| `CustomerAnalysisController.cs` | neuspjela pretraga se **zapisuje**, `Charged=false`, `Address=null`; naplata ostala **ispod** provjere geokodiranja |
| `CustomerTokensController.cs` | `GET /api/CustomerTokens/analytics` — po linku, najčešći neuspjeli upisi, po području; **bez `ClientIp`** |
| `CustomerAnalyticsRetentionJob.cs` + `Program.cs` | dnevni posao koji nakon 12 mj. briše IP (redak ostaje) |
| `CustomerAnalysisAnalyticsTests.cs` | 4 testa (B7) |

Pravilo 7 je poštovano — migracija **i** snapshot, oba postoje.

### Rupa 1 (prava): model i snapshot su se razilazili

`DreamDwellContext.cs:547` je i dalje glasio:

```csharp
entity.HasIndex(e => e.AnalysisId).IsUnique();
```

— **puni** unique indeks, bez filtra. Snapshot je imao `HasFilter(...)`, migracija je
stvorila djelomični indeks, a `OnModelCreating` je tvrdio suprotno.

Snapshot je zrcalo `OnModelCreating`, ne migracije. Dok se razlikuju, sljedeći
`dotnet ef migrations add` usporedi živi model (bez filtra) sa snapshotom (s
filtrom) i generira migraciju koja **vraća puni unique indeks** — a on ruši
**drugi** neuspjeli pokušaj istog tokena, jer oba nose `AnalysisId = Guid.Empty`.

Isti oblik kvara kao `PenalizeAbsence` ujutro: dva mjesta koja se moraju
slagati, a slagalo se samo jedno. **Popravljeno** — filtar je sada i u
`DreamDwellContext`, uz komentar zašto.

### Rupa 2: rok čuvanja bio je obveza bez ijednog testa

`CustomerAnalyticsRetentionJob` je jedino što provodi obećanje da IP nakon 12
mjeseci nestaje. Nije imao test. Dovoljno je da netko obrne predznak u
`AddMonths(-n)` ili da konfiguracija dobije prazan string i posao mirno radi
ništa — a nema ekrana koji bi to pokazao.

Dodano: `DreamDwell.Tests/CustomerAnalyticsRetentionTests.cs`, 8 testova
(isključen rok, negativan rok, četiri neispravne konfiguracije, ispravna
konfiguracija, smjer granice). Uz to je na poslu izložen
`public int RetentionMonths` — bez njega se „konfiguracija je pala na zadano"
nije dalo provjeriti drukčije nego preko **tipa tuđe iznimke**, a takav test
pada iz krivih razloga.

⚠ **Sam `ExecuteUpdateAsync` NIJE pokriven.** Testni projekt ima samo
`Microsoft.EntityFrameworkCore.InMemory`, a `ExecuteUpdateAsync` je relacijski
API. U zaglavlju testa piše točno koji test dopisati kad se doda SQLite. Do
tada brisanje IP-a **nije dokazano da radi** — provjeri to jednom ručno na
kopiji baze.

### Rupa 3 (sitna): `Outcome = "invalid"` nitko ne piše

Vrijednost je bila dokumentirana kao da postoji. Grana `invalid_coordinates`
vraća `BadRequest` bez zapisa — i **tako treba ostati**: koordinate šalje naš
frontend, ne čovjek, pa je neispravna koordinata naš kvar, a ne pretraga, i
zapis bi zamutio odgovor na „što ljudi upisuju". Dokumentacija je ispravljena
da to kaže, kako idući čitatelj ne bi tražio granu koje nema.

### Provjereno / nije provjereno

- Sintaksa svih dirnutih datoteka: provjerena Roslynom (`csc` parse) — čisto.
  Tako je uhvaćena i jedna moja greška: hrvatski navodnik u poruci asercije bio
  je ASCII `"` i zatvarao string.
- **`dotnet test` NIJE pokrenut** — okruženje nema pristup NuGetu. Pokreni ga
  kod sebe: `CustomerAnalysisAnalyticsTests` (4) i
  `CustomerAnalyticsRetentionTests` (8).
- **Migracija nije pokrenuta.** Aplikacija se ne migrira sama.

## ZADATAK A — nije započet

Nijedna datoteka nije dirnuta. Frontend je netaknut (686/686 zeleno, kao i
prije). Kreni od A2 i A3 prije ijednog retka prikaza.
