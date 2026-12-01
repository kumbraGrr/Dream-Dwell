---
name: config-over-code
description: Guide for DreamDwell's configuration-over-code rule and portability to other cities, regions and countries with different data, different table names and different administrative divisions. Use when adding or fixing a spatial layer, before hardcoding any table name, coordinate, radius, keyword or city-specific branch, or when asking whether something should be config instead of code. Also for "sloj vraća previše poligona", "novi sloj podataka", "zašto je zgrada u 5 naselja", "drugi grad", "drugi nazivi tablica", "prenosivost", "semantic tag".
---

# Konfiguracija umjesto koda (prenosivost)

**Prije nego promijeniš kod da popraviš ponašanje sloja, provjeri postoji li već
zastavica. Uvijek radije zastavica.**

Cilj nije uredniji kod nego **prenosivost**. Isti sustav mora raditi za drugi
grad, drugu županiju i drugu državu, gdje se razlikuju:

- **imena tablica i stupaca** — izvor se zove drugačije ili je na drugom jeziku
- **nazivi kategorija** — „Dućani" negdje drugdje nisu „Dućani"
- **administrativna podjela** — naselje / gradska četvrt / općina nije univerzalna
- **dostupnost slojeva** — negdje nema karte buke, negdje nema planskih zona,
  negdje ima nečega što mi nemamo
- **jedinice i skale** — intenzitet potresa, stopa kriminala, valuta

Svaka od tih razlika mora biti **podatak, ne grana u kodu**.

## Test prije nego išta zakucaš

> *„Što se dogodi kad netko učita Split, Graz ili Ljubljanu?"*

- „Radi isto" → u redu.
- „Ne prikaže se taj dio" → u redu ako se **elegantno izostavi**, a ne sruši.
- „Prestane raditi" ili — gore — **„tiho pokaže krivo"** → ide u konfiguraciju.

Najgori ishod nije pad nego tiha laž: fallback na centar Zagreba dao je 59,6 %
oglasa krivu gradsku četvrt, a nijedna brojka nije izgledala sumnjivo.

## Zastavice koje već postoje

Po sloju, u `Configuration` (uz fallback na `Categories` kad je vrijednost null):

| Zastavica | Što radi |
|---|---|
| `OnlyCountWhenContainsLocation` | Zadrži SAMO poligone koji sadrže adresu/zgradu |
| `AllowMultipleContaining` | Smije li objekt biti u više poligona istog sloja odjednom |
| `AnalysisRadiusMeters` | Radijus **samo** za krug pokrivenosti u %. Ne ograničava koji se poligoni vraćaju |
| `IncludeInTotals` | Ulazi li sloj u zbrojeve i ocjenu |
| `IsInformationOnly` | Sloj je kontekst, nikad se ne ocjenjuje |
| `ShowToClient` | Vidljivo u izlazu prema klijentu |
| `NoteWhenContainsLocation` / `NoteWhenNotContainsLocation` | Statični tekst napomene. **Bez placeholdera** — ne umeće vrijednost stupca |
| `IsNegative`, `NegativeImpactMaxDistanceKm` | Rizična kategorija i udaljenost preko koje rizik prestaje |
| `SemanticTags` | `education-primary`, `walkability-shops`, … — kako kod prepoznaje sloj bez imena tablice |

## Područje pretrage — najčešća zabuna

Područje pretrage za **svaki** poligonski sloj je **15-minutna pješačka izokrona**
(`ConfigController.GetPolygons` → `ResolveSearchPolygonAsync(location, "pedestrian", 15)`).

- Nije 500 m. `AnalysisRadiusMeters` to **ne mijenja** — on gradi krug samo za `coveragePercent`.
- Zato planski sloj vraća svaku zonu u cijeloj izokroni, stotine njih, osim ako
  je `OnlyCountWhenContainsLocation` uključen.
- S tom zastavicom `PolygonContainsLocation` zadržava poligon samo ako ga
  **tlocrt zgrade preklapa ≥ 50 %** (`SubstantialOverlapThreshold`), uz centroid
  zgrade kao rezervu i kliknutu točku kao zadnju opciju.
- Tlocrt stiže do backenda **samo ako je korisnik odabrao zgradu** prije analize;
  inače degradira na point-in-polygon.

Simptom „jedna zgrada je u 5 naselja i 40 planskih zona" = nedostaje
`OnlyCountWhenContainsLocation`, ne treba popravak koda.

## Prepoznavanje sloja u kodu

```js
// NIKAD
if (/koristenje_povrsina|namjena/i.test(tableName)) …

// UVIJEK
import { getSemanticTagsForCategoryId } from './categorySemantics';
if (tags.includes('green')) …
```

Postojeći regexi na imena tablica (`resolveLayerKind`, `ZONE_PATTERNS`) su
**legacy fallback** za slojeve kojima zastavice još nisu postavljene. Nisu uzor.

Kad naiđeš na takav regex: prvi izbor je postaviti tag u Manageru i maknuti
granu, ne dodati još jedan uzorak.

## Dodavanje novog sloja

1. Tablica u bazi (SQL u `backend/Commands/`, vidi skill `sql-migration`).
2. Entity + `DbSet` u `DreamDwellContext`.
3. Redak u `Categories` — težine, `IsNegative`, `SemanticTags`.
4. Redak u `Configuration` — poveznica na tablicu, zastavice iz gornje tablice.
5. Ikona u `Icons`, ako treba.
6. **Bez promjene koda izvještaja** ako si dobro postavio semantic tag.

Ako si morao dirati kod izvještaja da bi se sloj ispravno prikazao — to je znak
da nedostaje zastavica ili tag. Reci to naglas prije nego zakucaš iznimku.

## Poznati dug — ne dodavaj mu

Ovo je danas vezano uz Zagreb/Hrvatsku. Ne popravlja se odjednom, ali **ne smije
rasti**. Kad dirneš okolni kod, prvi izbor je prebaciti u konfiguraciju:

| Gdje | Zakucano | Konfiguracija već postoji? |
|---|---|---|
| `detailsPdfGenerator.js` `CITY_CENTER`, `detailsDocxGenerator.js` `ZAGREB_DESTINATIONS` | 45.8131 / 15.9775 i 4 fiksna smjera | **Da** — `CenterProximityConfig.Latitude/Longitude`. Generatori ju ignoriraju |
| Sekcija 5 „Izvori podataka" u sva tri renderera | Grad Zagreb, Zagrebačka županija, ZET, HŽPP kao fiksni tekst | Ne |
| `walkability.js`, `categoryKeywordMatch.js`, `educationBuckets.js` | hrvatske ključne riječi | Djelomično — `SemanticTags` |
| `resolveLayerKind`, `ZONE_PATTERNS`, ekstraktori policije i potresa | regexi na hrvatska imena tablica | Djelomično — `SemanticTags` |
| `wmsSkbFetch.js` | karta buke samo Zagreb | Ne |
| `hex_scores` | precomputed samo Zagreb | Ne — treba dogovor o shemi |
| SRID 3765 | hrvatski projekcijski sustav | Ne — po državi |

Prvi red je najlakša pobjeda: konfiguracija postoji, samo ju treba pročitati.

## Obrasci koji čine stvar prenosivom

**Semantic tag umjesto imena.** Sloj se prepoznaje po tome *što jest*, ne kako
se zove. Novi grad doda svoje tablice s istim tagovima i izvještaj radi bez
ijedne izmjene koda.

**Prazan skup je valjan odgovor.** Ako grad nema neki sloj, sekcija se izostavi
— ne prikazuje se „0" ni „nema podataka" tamo gdje nije ni trebalo biti. Provjeri
da render podnosi `null` i prazno polje.

**Nazivi u podacima, ne u kodu.** `DisplayLabel`, `UserFriendlyName`,
`NoteWhenContainsLocation` — sve što korisnik pročita dolazi iz baze ili i18n
datoteke. Hrvatski tekst zakucan u generatoru ne može se prevesti ni zamijeniti.

**Lanac razina umjesto fiksne hijerarhije.** `MarketPriceLevels` je uzor: gdje
druga zemlja ima drugačiju administrativnu podjelu, promijeni se redak u tablici,
a ne `if (cityDistrict) … else if (city) …`.

**Prag i jedinica su podatak.** Ako uspoređuješ vrijednost s brojem, taj broj
vjerojatno vrijedi za jedan skup podataka. `MinListings`, `DistanceDecayFactorKm`,
`NegativeImpactMaxDistanceKm` su svi u bazi upravo zato.

## Kad zastavica stvarno ne postoji

Onda predloži **novu zastavicu**, ne granu u kodu. Zastavica ide u
`Configuration` / `Categories` (ili vlastitu konfiguracijsku tablicu, kao
`MarketPriceLevels`), izloži se u Manageru i dokumentira u `AI_CONTEXT.md` §2.1.

Grana u `.js` datoteci rješava jedan grad; zastavica rješava sve.

Ako baš moraš privremeno zakucati vrijednost — napiši u komentaru **što bi
trebalo biti konfiguracija i zašto još nije**, i dodaj redak u tablicu duga
gore. Nedokumentirana iznimka za mjesec dana izgleda kao namjera.
