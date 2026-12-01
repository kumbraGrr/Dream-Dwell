---
name: scoring
description: Guide for the DreamDwell location score — how it is computed, where weights live, hex vs live scoring, and what the score deliberately does not measure. Use when changing the algorithm or weights, when a score looks wrong or surprising, when a category is over- or under-weighted, or when working with hex_scores. Also for "ocjena je kriva", "promijeni težine", "hex ili api scoring", "zašto Špansko ima 9", "percentil".
---

# Scoring

## Što ocjena zapravo mjeri

**Gustoću i blizinu POI-a. Ništa drugo.**

Ne modelira prestiž, mir, zelenilo, pogled ni kvalitetu gradnje. Posljedica:
guste stambene četvrti (Špansko 9/10) nadmašuju tražene mirne (Pantovčak). To
nije bug u formuli — to je granica onoga što formula gleda.

Zato se glavna ocjena zove **„Dostupnost sadržaja"**, ne „Ukupna ocjena".
Kad netko prijavi „ocjena je kriva jer je Pantovčak bolji od Španskog", odgovor
je objasniti što se mjeri, a ne prilagoditi težine dok se ne dobije očekivani
poredak. Preimenovanje natrag u „Ukupnu ocjenu" je zabranjeno — sve četiri
površine moraju se slagati (DOCX, PDF, snapshot, SharedReportView, plus
`scoreResults.totalLabel` u oba jezika).

## Formula

```
A          = Σ exp(-d / L)          za 5 najbližih POI-a
saturacija = 1 - exp(-k · count)
quality    = 1 - exp(-raw / 15)
ocjena     = 1 + quality · 9        → skala 1–10
ukupno     = ponderirani prosjek    (DefaultWeight / TotalScoreWeight)
```

Detaljno: `backend/WebApplication1/SCORING_ALGORITHM.md`.
Implementacija: `Business/Services/LocationScoringService.cs`,
testovi `DreamDwell.Tests/ScienceBasedScoringTests.cs`.

Per-kategorija decay (`DistanceDecayFactorKm`): transport 0,5 km ·
trgovine 0,8 km · škole 1,5 km. Blizina centru je opcionalna
(`CenterProximityConfig`): `factor = exp(-distance_km / DecayKm)`.

## Negativne kategorije imaju OBRNUTU skalu

```
ocjena 10 → opasnost daleko / nema je → NAJMANJI rizik
ocjena 1  → opasnost tu               → NAJVEĆI rizik
```

`NegativeCategoryQuality` vraća kvalitetu 1.0 kad je najbliža opasnost na ili
preko `NegativeImpactMaxDistanceKm`. **Nikad ne bandiraj rizik inline** — koristi
`riskLevelFromNegativeScore` / `negativeCategoryIsAConcern`. Ta greška je
napravljena šest puta; detalji u skillu `report-change`.

## Dva izvora ocjene

`ClientScoringConfig.locationScoreSource`:

| Vrijednost | Put | Napomena |
|---|---|---|
| `hex` | `GET /api/hexscore/location` | precomputed iz tablice `hex_scores` — brzo, ali **samo Zagreb** |
| `api` | `POST /api/Score/calculate-science` | POI s klijenta, živi C# izračun |

**Score retci iz hex puta ne nose user-friendly imena kategorija.** Zato svaki
prikaz mora ići kroz `getScoreCategoryDisplayName(score, categoryMetaById)`, a ne
kroz `score.categoryName`.

`hex_scores` je Zagreb-only i to je zapisano u `appsettings.json`
(`ClientScoring:_TODO_`). Ne širi tiho na druge gradove — treba dogovor o shemi.

## Doseg pješačenja (ocjena za 15 min hoda)

`Scoring:WalkReachKm` (appsettings, zadano 0 = isključeno). Kad je > 0,
pozitivne kategorije ocjenjuju samo sadržaj unutar dosega; rizici se ne diraju,
a najbliži sadržaj se i dalje mjeri bez granice (izvještaj ga ispisuje).
Kategorija sa sadržajem SAMO izvan dosega pada na 1,0 (`no_data_in_reach`) — ne
u ublaženu granu odsutnosti, inače granica diže ocjene.

Mijenja se na DVA mjesta ili nigdje: `ScienceBasedScoring.ResolveParams` /
`ScoreCategory` (živi izračun) i `precompute.py` (`--walk-reach-km`, hex). Uz
hex ide nova `--version` i `ClientScoring:HexScoringVersion`.

## Gdje se mijenjaju težine

**U bazi, kroz Manager → Categories.** Ne u kodu.

`DefaultWeight` · `CountWeight` · `DistanceWeight` · `NoPresentWeight` ·
`DistanceDecayFactorKm` · `CountSaturationK` · `TotalScoreWeight` ·
`IsNegative` · `NegativeImpactMaxDistanceKm`

Ako mijenjaš formulu (ne težine), promjena ide u `LocationScoringService` **i** u
`SCORING_ALGORITHM.md` — dokument koji se razišao s kodom gori je od nikakvog.

## Percentili

`percentileRank` (ukupno) i `zonePercentiles` (po zoni, npr. `city_zagreb`)
dolaze iz precomputed `hex_scores`. Prikazuju se kao „bolja od X %".

Ne izračunavaj ih u frontendu. Ako ih nema, izvještaj ih **izostavi**, ne
procijeni — vidi `buildScoreVerdict`, koji vraća `null` bez ocjene umjesto da
izmisli sud.

## Što uzeti u obzir prije promjene

1. **Je li problem u težinama ili u očekivanju?** Ocjena mjeri dostupnost. Ako
   korisnik očekuje „kvalitetu lokacije", težine to neće riješiti.
2. **Mijenja li promjena postojeće izvještaje?** Dijeljeni linkovi su zamrznuti
   snapshoti — stari ostaju na staroj ocjeni. To je značajka, ne bug, ali ju
   treba spomenuti.
3. **`hex_scores` treba ponovni izračun** nakon promjene težina, inače `hex` put
   vraća stare ocjene, a `api` put nove. Skripte: `backend/Scripts/hex_scores/`.
4. **Testovi:** `DreamDwell.Tests/ScienceBasedScoringTests.cs` prije i poslije.

## Prenosivost

Formula je neutralna — sve što je specifično za grad su **podaci**:

- **Težine, decay i saturacija su u `Categories`**, po kategoriji. Drugi grad
  smije imati druge vrijednosti bez ijedne izmjene koda.
- **Centar grada je u `CenterProximityConfig`** (`Latitude`, `Longitude`,
  `DecayKm`, `Weight`), a ne konstanta. Zadana vrijednost u modelu je Trg bana
  Jelačića — to je *default*, ne pretpostavka.
- **`hex_scores` je Zagreb-only** i to je jedina stvarna prepreka za drugi grad
  na `hex` putu. `api` put radi svugdje gdje ima POI podataka. Ne širi hex tiho —
  `appsettings.json:ClientScoring:_TODO_` opisuje blokadu.
- **Percentili su relativni prema zoni** iz koje su izračunati. „Bolja od 93 %"
  bez imenovane zone je besmislena tvrdnja; zona uvijek ide uz brojku.
