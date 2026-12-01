# Algoritam ocjenjivanja lokacija (Accessibility-based scoring)

Ocjene lokacija (1–10) računaju se **algoritmom pristupačnosti s eksponencijalnim raspadom** (exponential distance decay), standardnim pristupom u urbanističkim i transportnim studijama.

## Ideja

- Za svaku kategoriju (škole, trgovine, parkovi, itd.) računamo **indeks pristupačnosti** A:
  - Za svaki POI doprinos = **exp(-d / L)**
  - **d** = udaljenost u km (Haversine)
  - **L** = **per-category** `DistanceDecayFactorKm` (transport: 0.5, trgovine: 0.8, škole/parkovi: 1.5 km)
  - **A** = zbroj doprinosa **TOP-5 najbližih** POI-a (izbjegava razvodnjavanje od dalekih)

- Što je POI **bliže** i što ih je **više** među najbližih 5, to je A veći.

## Mapiranje na ocjenu 1–10

- **Pozitivne kategorije** (škole, trgovine, …):
  - **quality = 1 − exp(−A / A₀)**  
  - A₀ = 3 (referentna pristupačnost; tipično „dovoljno blizu“ nekoliko POI-a)
  - **score = 1 + 9 · quality** → raspon 1–10

- **Negativne kategorije** (npr. **prometna buka**, opasnosti):
  - **quality = exp(−A / A₀)**  
  - više/bliže negativnih POI-a → manji quality → manja ocjena
  - **score = 1 + 9 · quality**  
  - Nema negativnih POI-a → A = 0 → quality = 1 → **score = 10** (najbolje).

### Kako prometna buka utječe na ocjenu

Ako je kategorija označena kao **negativna** (npr. „Traffic noise“ s `IsNegative = true` u bazi):
- **Što je više izvora buke blizu lokacije**, to je indeks A veći → **quality** je manji → **ocjena te kategorije** pada (bliže 1).
- **Što je buka dalje ili je nema**, to je A manji → quality veći → ocjena te kategorije raste (bliže 10).
- Ukupna ocjena lokacije je ponderirani prosjek svih kategorija; niska ocjena buke **snižava** ukupnu ocjenu.

- **Pozitivna kategorija bez POI-a** (nema sadržaja):
  - Korišten je `NoPresentWeight`: manja ocjena kad kategorija „nedostaje“.

## Ukupna ocjena lokacije

- Ukupna ocjena = **ponderirani prosjek** ocjena po kategorijama.
- Težine = `TotalScoreWeight` ili `DefaultWeight` (škola > kafić, hazard > park).

## Kumulativna mjera (transport, obrazovanje) — v3.2

Dvije kategorije ne idu gravitacijskom granom nego **kumulativnom mjerom**
(El-Geneidy & Levinson 2006): javni prijevoz (`19`) i obrazovanje (`24`).

Do v3.1 je glasila:

```
quality = min(1, count / saturation)          ← udaljenost NE ULAZI
```

Brojila je koliko ih je unutar praga, ne koliko su blizu. Za obrazovanje
(saturacija 2, prag 1,25 km uz doseg od 15 min) to je značilo da **bilo koje
dvije ustanove u dosegu daju quality 1,0, dakle ocjenu točno 10,0** — jednako
za vrtić na 100 m i za onaj na 1,2 km. Adresa s vrtićem na 564 m, osnovnom
školom na 771 m i srednjom na 869 m dobivala je 10,0/10, što je čitatelju s
pravom izgledalo neistinito.

Od v3.2 svaki sadržaj doprinosi svojim decay faktorom:

```
quality = min(1, Σ decay(dᵢ) / saturation)    za sve dᵢ ≤ max
```

„Dvije škole pod nosom" i dalje je blizu maksimuma; „dvije škole na rubu
dosega" je bitno manje. Saturacija zadržava značenje: koliko sadržaja **na
idealnoj udaljenosti** treba za maksimum.

Uz to je **saturacija obrazovanja podignuta s 2 na 4**. Dvije obrazovne
ustanove bilo koje razine bile su prenizak prag za najvišu ocjenu — vrtić i
osnovna škola davali su 10,0/10 i za četvrt bez srednje škole i bez fakulteta.

Primjer (Ulica Vilima Korajca 37, Špansko — vrtić 564 m, OŠ 771 m, SŠ 869 m):

| | v3.1 | v3.2 |
|---|---|---|
| quality | 1,000 | 0,698 |
| ocjena | **10,00** | **7,28** |

⚠ **Formula živi na dva mjesta i mora biti ista u oba:**
`ScienceBasedScoring.CumulativeScore` (C#, živi izračun) i
`backend/Scripts/hex_scores/precompute.py::_cumulative_score` (hex). Test
`ScoreCategory_Cumulative_RealAddressNoLongerScoresTen` fiksira zajedničku
brojku 7,28.

### Redoslijed uvođenja

Promjena formule mijenja ocjenu svakoj lokaciji, a hex i živi izračun moraju
gledati istu verziju:

1. Deploy backenda s novom formulom.
2. Preračunaj hex u **novu** verziju:
   `dreamdwell-hex-precompute --resolution 10 --version 3.2 --area-key city_zagreb --walk-reach-km 1.25`
3. Tek onda u `appsettings.json`: `ClientScoring:HexScoringVersion = "3.2"`.

Između koraka 1 i 3 ocjene kategorija dolaze po novoj formuli, a ukupna ocjena
i percentili po staroj — zato korak 3 ne smije zaostati.

Već podijeljeni izvještaji su **zamrznute snimke** i ostaju na staroj ocjeni.

## Poboljšanja (v2)

| Problem | Fix |
|---------|-----|
| ln(count+1) – 20 vs 200 skoro isto | **1 − exp(−k·count)** s k=0.1 (saturacija) |
| Average distance factor – razvodnjava signal | **Top-5 najbližih** – sum(distanceFactor) |
| Min-max normalizacija – nestabilno | **Fiksna skala**: quality = 1−exp(−raw/15), score = 1+9·quality |
| Prost prosjek kategorija | **Ponderirani prosjek** (DefaultWeight/TotalScoreWeight) |
| Jedan decay 5 km za sve | **Per-category**: transport 0.5, trgovine 0.8, škole 1.5 km |

### „Only when contains location” (samo ako je lokacija u poligonu)

Za konfiguracije poligona s uključenom opcijom **Only when contains location**:
- U ocjenu (pozitivno ili negativno) ulaze **samo** poligoni koji **sadrže** točku pretraživanja (adresu).
- Poligoni koji ne sadrže lokaciju se u scoringu **ne računaju**.
- Na get-polygons backend već vraća samo poligone koji sadrže lokaciju; pri pozivu calculate-from-data klijent šalje `onlyCountWhenContainsLocation: true` i `containsLocation: true` samo za te poligone, a scoring ih filtrira prema tome.

## Doseg pješačenja — ocjena za 15 minuta hoda

Prekidač: `Scoring:WalkReachKm` u `appsettings.json` (0 = isključeno, zadano;
1.25 = 15 min hoda pri 5 km/h). Kad je uključen, **pozitivne** kategorije u
ocjenu uzimaju **samo sadržaj unutar dosega**:

- `ResolveParams` spušta `MaxDistanceKm` na doseg (gornja granica — kategorija
  koju je operater postavio strože ostaje stroža), a `IdealDistanceKm` na pola
  granice da krivulja ima pad unutar dosega.
- **Najbliži sadržaj se i dalje mjeri bez granice.** Izvještaj ispisuje „nema u
  15 min hoda · najbliže 1.70 km"; bez toga bi kategorija izgledala neistražena.
- **Izmjerena odsutnost ≠ izostanak podatka.** Kategorija koja ima sadržaj, ali
  sav izvan dosega → `no_data_in_reach`, quality 0 → **ocjena 1,0**. Kategorija
  bez ijednog sadržaja u dohvatu → stara, ublažena grana `no_data`. Da izmjerena
  odsutnost pada u ublaženu granu, granica bi **dizala** ocjene: dvije trgovine
  na 1,5 km daju 3,27 bez granice, a 4,6 (odsutnost) s njom.
- **Negativne kategorije se ne diraju.** Opasnost na 2 km i dalje je opasnost;
  njihov doseg je `NegativeImpactMaxDistanceKm`.
- Broj sadržaja uz ocjenu broji se istim dosegom, inače bi uz ocjenu za 15 min
  stajao broj iz cijelog radijusa dohvata.

**Dva motora moraju imati isti doseg.** Kategorije dolaze iz živog izračuna
(`ScienceBasedScoring`), a ukupna ocjena i percentili iz `hex_scores`. Uključuje
se u paru:

```powershell
dreamdwell-hex-precompute --resolution 10 --version <nova> --area-key city_zagreb --walk-reach-km 1.25
# pa u appsettings.json: Scoring:WalkReachKm = 1.25 i ClientScoring:HexScoringVersion = <nova>
```

Dok hex nije preračunat, ukupna ocjena i percentili ostaju po starom radijusu —
zato je prekidač zadano isključen.

## Percentili — prazni heksagoni i naslovni postotak

**Prazan heksagon nema ocjenu.** Heksagon bez ijednog sadržaja u dohvatu
upisuje se s `total_score = NULL` (`precompute.py`, `NO_SCORE`), a ne s 5,0
kao prije. U mreži 3.5 takvih je bilo 170 135 od 533 543 i svi su ulazili u
postotak: ocjena 4,9 bila je „bolja od 63 %", a 5,1 „od 95 %". Globalni i
zonski postotak računaju se samo nad heksagonima s ocjenom; backend ih ne
vraća (`total_score IS NOT NULL` u `H3ScoreService`), a postotak koji ne
postoji je `null`, nikad 50. Postojeća mreža popravlja se skriptom
`backend/Commands/fix-hex-prazni-heksagoni-percentil.sql`, bez ponovnog
izračuna ocjena.

**Naslovni postotak je zonski.** I bez praznih heksagona mreža je većinom
polja izvan grada, pa ukupni postotak (`percentile_rank`) napuhuje: ocjena 6,0
je ukupno „bolja od 95 %", a u gradu „od 74 %". Svi prikazi zato koriste
`preferredPercentile` (zona adrese, ukupni samo kad zone nema): model ga nosi
kao `headlinePercentile`, a karta (`ScoreResults`) i razred zaključka
(`computeVerdictKey`) biraju isto.

## Parametri (request)

| Parametar | Značenje | Tipično |
|-----------|----------|---------|
| `DistanceDecayFactor` | L (km); koliko brzo doprinos pada s udaljenošću | 5 = brži pad, 1–2 = više naglašena blizina |
| `ConstantC` | Trenutno se ne koristi u novoj formuli | - |

## Literatura

- Geurs, K. T., & van Wee, B. (2004). Accessibility evaluation of land-use and transport strategies. *Journal of Transport Geography*.
- Gravity model / cumulative opportunities with decay – standard u analizi pristupačnosti i lokacijskih ocjena.
