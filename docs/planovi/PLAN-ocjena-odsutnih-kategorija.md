# Zadaća: odsutna kategorija ne ulazi u ocjenu

Za AI koji nastavlja. Uz ovaj dokument ide `ocjena-odsutne-kategorije.html` —
dijagram istog mehanizma, otvori ga prvi.

**Sve brojke ovdje dobivene su pokretanjem produkcijskog koda**
(`ScienceBasedScoring.ScoreCategory` i `ComputeTotalScore`, izolirano
kompajlirano s ubodnim `Categories`), ne procjenom. Ako ti se neka ne slaže s
onim što vidiš, prvo provjeri konfiguraciju kategorije, pa tek onda mene.

---

## Pravila koja vrijede i za ovaj posao

Nasljeđuju se iz `PLAN-analiza-v5.md` i `PLAN-ponavljanje-i-ostatak.md`:

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Sekcija koju kupac nije
   platio i dalje ulazi u ocjenu. Ovaj zadatak dira upravo taj sloj — pazi da
   ga ne pretvoriš u „ocjenjuje se ono što se prikazuje".
2. **„Jedan model, više renderera."** Ekran, DOCX i PDF crtaju isti snapshot.
3. **„Prazno ≠ nepoznato."** U ovom zadatku to je i doslovno pitanje: je li
   odsutnost sadržaja mjerenje o lokaciji ili izostanak podatka. Odgovor nije
   isti za svaku kategoriju — v. B2.
4. **Test se mora dokazati.** Svaki novi test mora pasti kad mutiraš kod koji
   testira, i u komentaru mora pisati čime si to dokazao. U ovom projektu su
   zeleni-a-šuplji testovi prošli **četiri puta**, a jednom su čuvari bili
   napisani naopako pa ih je razotkrio samo ispravno napisan test.
5. **Backend:** `bash /tmp/build.sh` ili `dotnet build`. **Frontend, uvijek
   cijeli paket:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   Nikad goli `npx jest` — Babel konfiguraciju drži CRA.
6. Zatečeno stanje: **678/678 frontend testova zeleno**, build čist.

---

# A. Nalaz

## A1. Kategorija bez sadržaja se ne ocjenjuje — nestane

`Services/ScienceScoreCalculator.cs`, u `CalculateAsync`:

```csharp
var categoriesToScore = allCategories.Where(c =>
    (pointByCat.TryGetValue(c.Id, out var pd) && pd.Count > 0) ||
    (polyByCat.TryGetValue(c.Id, out var pg) && pg.Count > 0)).ToList();
```

Kategorija bez ijednog sadržaja u krugu **ne postaje redak**. Ne dobiva ocjenu
1, ne dobiva 0 — ne postoji. Posljedično:

- ne ulazi u `scienceResults`, dakle ni u ponderirani prosjek
- ne ulazi u popis kategorija koji kupac vidi
- ne može biti ni „Nedostatak" ni „Slabost" u SWOT-u

Isti filtar, uz isti komentar `// Only score categories that have data in
context`, stoji i u starijem putu — `Controllers/ScoreController.cs:187`.
Dakle **oba** puta se ponašaju jednako; nema grane u kojoj bi se odsutnost
kaznila.

## A2. Grana koja bi kaznila odsutnost je mrtav kod

`Services/ScienceBasedScoring.cs:148`, u `ScoreCategory`:

```csharp
if (distancesKm.Count == 0)
{
    if (category.IsNegative) { quality = 1.0; }
    else
    {
        double noPresentWeight = category.NoPresentWeight * categoryImportance;
        double absencePenalty  = Math.Clamp(noPresentWeight, 0.0, 1.5);
        quality = Math.Max(0.03, 0.40 - 0.25 * absencePenalty);
    }
    method = "no_data";
}
```

Izmjereno pokretanjem:

| `NoPresentWeight` | ocjena | metoda |
|---|---|---|
| 0,0 | 4,60 | `no_data` |
| 1,0 | 2,35 | `no_data` |
| 1,5 | 1,27 | `no_data` |

Grana radi, kalibrirana je i ima **konfiguracijski parametar koji je izložen
operateru** (`Categories.NoPresentWeight`, čita ga i
`ConfigurationTypedController`). Filtar iz A1 stoji korak prije nje, pa se
nikad ne pozove. Operater može mijenjati tu vrijednost koliko hoće i ništa se
neće promijeniti — bez ijedne poruke.

## A3. Posljedica: odsutnost je bolja od prisutnosti

Ista lokacija, tri kategorije nepromijenjene, mijenja se samo tržnica:

| slučaj | kategorija u zbroju | ukupna ocjena |
|---|---|---|
| tržnica na 2,5 km | 4 | **5,35** |
| tržnica na 0,3 km | 4 | **5,80** |
| **nema tržnice u krugu** | 3 | **6,80** |

Poredak je obrnut od onoga što izvještaj tvrdi da mjeri. Uzrok nije
zaokruživanje nego aritmetika prosjeka: izbacivanje niske ocjene iz
ponderiranog prosjeka **podiže** prosjek.

**Time je odgovoreno i na pitanje iz kojeg je ovaj zadatak nastao:** analiza
na kojoj je tržnica „davala lošu ocjenu" imala je tržnicu negdje u krugu;
analiza na kojoj tržnica „nije bila navedena" nije je imala uopće. Oba prikaza
su točna i oba dolaze iz istog kvara.

## A4. Zaseban nalaz: i prisutna tržnica dobiva lošu ocjenu

Kvaliteta je udio zasićenja — zbroj doprinosa podijeljen s najboljim mogućim
zbrojem za `SaturationCount` sadržaja (`TopNPois` u konfiguraciji). Jedna
tržnica na 300 m:

| `TopNPois` | ocjena |
|---|---|
| zadano (fallback 5) | **2,80** |
| 1 | 10,00 |
| 2 | 5,50 |
| 3 | 4,00 |
| 10 | 1,90 |

Uz zadanu vrijednost treba **pet tržnica na 300 m** za ocjenu 10,0. Zato se
„Tržnice" pojavljuju među nedostacima i kad tržnica postoji.

Ovo je **konfiguracijski**, ne kodni nalaz: kategorije koje su po prirodi
rijetke (tržnica, bolnica, pošta, vatrogasci, knjižnica) moraju imati
`TopNPois` 1–2. S petorkom su strukturno osuđene na nisku ocjenu.

---

# B. Što napraviti

Radi ovim redom. **B0 prije svega ostalog** — bez njega popravak ne možeš ni
izmjeriti.

## B0. Mjerni alat prije popravka

Napiši test koji nad **stvarnim** `ScienceBasedScoring` provjerava poredak iz
A3: ista lokacija, tržnica prisutna daleko / prisutna blizu / odsutna. Test
mora tvrditi da odsutnost **nije** bolja od prisutnosti.

Danas taj test **pada** — to je i poanta. Napiši ga crvenog, i neka ostane
crven dok B1 ne bude gotov. U `DreamDwell.Tests` već postoje testovi nad
ovim servisom, pogledaj kako su složeni.

Bez ovog testa svaka izmjena u B1 je pogađanje: ukupna ocjena ovisi o desetak
parametara i lako je „popraviti" je u krivom smjeru.

## B1. Odluči koje odsutnosti su nalaz — pa tek onda diraj filtar

**Nemoj samo obrisati filtar.** Ako se odjednom ocjenjuju sve kategorije,
svaka lokacija dobiva desetke redaka s niskim ocjenama za sadržaje koje nitko
ne traži, sve ukupne ocjene padaju, a kupčev popis „Nedostaci" postaje popis
svega čega u gradu nema. To je zamjena jednog kvara drugim.

Pitanje je proizvodno: **koja odsutnost je tvrdnja o lokaciji.** Nedostatak
škole u krugu od 15 minuta jest nalaz. Nedostatak zoološkog vrta nije.

Tri moguća smjera, po rastućoj cijeni:

1. **Zastavica na kategoriji** — `Categories.PenalizeAbsence` (ili ponovna
   upotreba `NoPresentWeight > 0` kao zastavice). Filtar tada propušta
   kategoriju bez sadržaja **samo ako je tako označena**. Najmanja izmjena,
   operater odlučuje, mrtva grana oživi bez prepisivanja.
2. **Prag po semantičkoj oznaci** — kazniti odsutnost samo za
   `walkability-*` obitelj (esencijali 15-minutne četvrti), jer je za njih
   odsutnost već proizvodno definirana kao nalaz. Ne traži novu konfiguraciju,
   ali veže odluku uz vokabular oznaka.
3. **Odvojiti „nema" od „daleko" u prikazu** — ostaviti ocjenu kakva jest, a
   kupcu izrijekom napisati koje kategorije nisu pronađene. Ne popravlja
   aritmetiku, ali uklanja tihu prednost odsutnosti u onome što kupac čita.

**Preporuka: (1), i to tako da zadano bude „ne kažnjavaj".** Time se ništa ne
mijenja dok operater ne odluči — a odluku donosi netko tko zna proizvod.
Migracija koja uključi kazne za esencijale je zaseban, vidljiv korak.

Što god odabereš, mora vrijediti:

- **ukupna ocjena se ne smije tiho pomaknuti za sve postojeće analize.**
  Izmjeri prije i poslije na barem tri stvarne adrese i zapiši brojke.
- **kategorija koja se kažnjava mora se i PRIKAZATI** kao redak s ocjenom.
  Kazna koja se vidi samo u ukupnoj ocjeni je neobjašnjiva brojka.
- ako ostane i jedna kategorija koja se tiho izbacuje, u log ide zapis —
  isti obrazac kao `ConfigurationPointFilter` kad filtar sloj svede na nulu.

## B2. „Prazno ≠ nepoznato" ovdje ima treći slučaj

Pazi na razliku koju kod danas uopće ne razlikuje:

| stanje | značenje | kako se danas ponaša |
|---|---|---|
| sadržaj postoji u krugu | mjerenje | ocjenjuje se |
| sadržaja **nema** u krugu | mjerenje o lokaciji | nestaje |
| sloj **nije dohvaćen** (nije plaćen, upit pao) | izostanak podatka | nestaje |

Druga i treća vrsta danas izgledaju identično, a znače suprotno. Popravak koji
kazni obje pretvorit će neplaćenu sekciju u nedostatak lokacije — kupac koji
je uzeo jeftiniji paket dobit će lošiju ocjenu za istu adresu. **To je
regresija koju je najlakše napraviti i najteže primijetiti**, jer se vidi tek
usporedbom dvaju paketa nad istom adresom.

Napravi taj test: ista adresa, dva `enabledSections` skupa, **ista ukupna
ocjena**.

## B3. Konfiguracija (bez koda)

Neovisno o B1, provjeri i javi:

```sql
SELECT "Id", "UserFriendlyName", "TopNPois", "NoPresentWeight",
       "TotalScoreWeight", "IsNegative"
FROM "Categories"
WHERE "TopNPois" IS NULL OR "TopNPois" >= 4
ORDER BY "UserFriendlyName";
```

Kategorije koje su po prirodi rijetke, a imaju `TopNPois` 4+ ili `NULL`,
strukturno ne mogu proći 3–4/10 (v. A4). Kandidati na Ilici: Tržnice, Pošte,
Praonica rublja, Hitne službe, Knjižnica.

To nije popravak koda nego operaterska odluka — ali dok se ne napravi, dio
onoga što izvještaj zove „nedostatkom lokacije" zapravo je posljedica postavke.

---

# Kako provjeriti da je gotovo

- Test iz B0 je zelen, i **dokazano pada** kad vratiš stari filtar.
- Ista adresa s dva različita paketa daje **istu ukupnu ocjenu** (B2).
- Nijedna kategorija se ne izbacuje iz izračuna bez zapisa u logu.
- Za tri stvarne adrese zapisane su ukupne ocjene prije i poslije, i svaka
  promjena se može objasniti rečenicom.
- `NoPresentWeight` u sučelju **doista nešto mijenja** — promijeni ga i vidi
  da se ocjena pomakne. Ako se ne pomakne, mrtva grana je i dalje mrtva.

I posljednje, jer se u ovom projektu dogodilo pet puta: **zeleni testovi nisu
dokaz.** Pokreni analizu na stvarnoj adresi i pogledaj popis kategorija.

---

# Stanje izvedbe (30. 8. 2026.)

Plan je **izveden**, u dva navrata i s prekidom. Ovo je zapis dokle je došlo,
jer je prekid ostavio stanje koje izgleda gotovo, a nije bilo.

## Što je napravio prvi AI

| Mjesto | Što |
|---|---|
| `Core/Infrastructure/Data/Models/Categories.cs` | `bool PenalizeAbsence` uz dokumentaciju zašto je zadano „ne kažnjavaj" |
| `Services/ScienceScoreCalculator.cs` | dvostruki filtar `HasData(c) \|\| (c.PenalizeAbsence && !c.IsNegative && LayerQueried(c))`, uz `Log.Information` za kategorije koje i dalje ispadaju |
| `Controllers/ScoreController.cs` | isti filtar u starijem putu + `QueriedCategoryIds` na `ScoreCalculationFromDataRequest` |
| `Services/Customer/CustomerScoreService.cs` | provlači skup stvarno upitanih slojeva (B2 — „prazno ≠ nepoznato" treći slučaj) |
| `Controllers/ConfigurationTypedController.cs` | vraća `PenalizeAbsence` |
| `backend/Commands/add-category-penalize-absence.sql` | `ADD COLUMN IF NOT EXISTS … DEFAULT FALSE` |
| `DreamDwell.Tests/ScienceAbsencePenaltyTests.cs` | 5 testova: odsutnost < prisutnost, upitano/neupitano, paritet kad je zastavica ugašena, točna `no_data` ocjena, neovisnost o paketu |

Bodovanje je time točno i pokriveno testovima.

## Gdje je stalo — i zašto se to nije vidjelo

Zastavica **nije bila spremljiva ni postavljiva**. Tri rupe:

1. **`ConfigurationRepository.ApplyCategoryUpdate` nije prepisivao
   `PenalizeAbsence`.** GET ju je vraćao, PUT ju je tiho odbacivao. Operater
   stavi kvačicu, spremi, kvačica se vrati na staro — bez ijedne greške.
   Točno isti oblik kvara kao `NoPresentWeight`: kontrola koja izgleda da radi.
2. **`CategoryManager.js` nije imao nikakvu kontrolu za nju.** Ni polje, ni
   stupac u tablici.
3. **Zaseban, stariji kvar u istoj metodi:**
   ```csharp
   existing.NegativeImpactMaxDistanceKm = category.IsNegative ? … : null;
   ```
   Kolona se zove „Negative…", ali je `ScienceBasedScoring.ResolveParams` čita
   za **sve** kategorije kao `maxKm`. Vrijednost pozitivne kategorije brisala
   se pri svakom spremanju, pa se domet pozitivne kategorije nikad nije dao
   postaviti — uvijek se koristio ugrađeni fallback iz koda. Sučelje je isti
   kvar imalo dvaput: `negMaxPayload` je za pozitivne slao `null`, a polje je
   bilo `disabled` i brisalo se pri isključivanju „Is Negative".

   Provjereno na stvarnim podacima: danas nijedna pozitivna kategorija nema
   upisanu vrijednost (jedina koja ju ima je Id 34 Klizišta, negativna), pa
   ispravak ne mijenja nijednu postojeću ocjenu — samo otvara postavku.

## Što je dovršeno

- `ApplyCategoryUpdate` prepisuje `PenalizeAbsence` i više ne briše
  `NegativeImpactMaxDistanceKm` pozitivnim kategorijama.
- Dokumentacija na modelu ispravljena — kolona više ne tvrdi da je hazard-only.
- `ConfigurationRepositoryCategoryTests.cs` prepisan. Glavni test
  (`CopiesEveryWritableField`) prolazi **kroz sva javna svojstva modela
  refleksijom**, pa novo polje koje se zaboravi prepisati pada samo od sebe —
  bez toga se ovaj kvar ponavlja pri sljedećem dodanom polju.
- `CategoryManager.js`: kvačica „Kažnjavaj odsutnost" odmah ispod
  `No Present Weight` (jer imaju smisla samo zajedno), onemogućena za negativne
  kategorije, sortabilan stupac u tablici, i ispravljen tekst pomoći uz
  `No Present Weight` — dosad je tvrdio da polje kažnjava odsutnost, a
  filtar prije njega kategoriju uopće nije puštao do njega.
- `CategoryManager.penalizeAbsence.test.js`: 8 testova preko cijelog puta
  (prikaz → učitavanje → tijelo PUT-a), svaki dokazan mutacijom.

Frontend: **686/686 zeleno** (bilo 678), build čist.

## Dokazi mutacijom

Backend (pokrenuto nad **doslovnim tijelom** metode izvučenim iz datoteke, jer
`dotnet test` u ovom okruženju nema pristup NuGetu):

| Mutacija | Pada |
|---|---|
| uklonjen `existing.PenalizeAbsence = …` | `CopiesEveryWritableField`, `PersistsPenalizeAbsence` |
| vraćen `IsNegative ? … : null` | `KeepsDistanceCutoffForPositiveCategoryToo` |

Frontend:

| Mutacija | Pada |
|---|---|
| uklonjen `penalizeAbsence` iz oba payloada | 2 testa |
| uklonjeno učitavanje u `handleEdit` | 3 testa |
| vraćen `negMaxPayload` uvjet + `disabled` | 2 testa |
| vraćeno brisanje praga pri gašenju „Is Negative" | 1 test |

`KeepsDistanceCutoffForPositiveCategoryToo` mora ostati zaseban test:
`CopiesEveryWritableField` tu mutaciju **ne hvata**, jer ondje svako `bool`
polje dobiva `true` pa je i `IsNegative` true i stari uvjet prođe.

## Što još nije napravljeno

1. **Migracija nije pokrenuta.** `backend/Commands/add-category-penalize-absence.sql`
   treba izvršiti prije nego kod dođe u produkciju — inače PUT puca na
   nepostojećoj koloni.
2. **Nijedna kategorija još nema `PenalizeAbsence = true`.** Kod je spreman,
   ponašanje je nepromijenjeno dok operater ne odluči **koje** odsutnosti su
   nalaz (B1). Prijedlog za prvu rundu: obrazovanje, dućani, javni prijevoz,
   zdravstvo. Protiv: turizam, noćni život, smještaj, vjerski sadržaji.
3. **`dotnet test` nije pokrenut nad cijelim paketom** — u ovom okruženju nema
   NuGeta. Pokreni ga kod sebe prije objave; provjeri
   `ScienceAbsencePenaltyTests` i `ConfigurationRepositoryCategoryTests`.
4. Provjera iz „Kako provjeriti da je gotovo" na **stvarnoj adresi** i dalje
   stoji. Zeleni testovi ovdje nisu bili dokaz ni prošlih pet puta.
