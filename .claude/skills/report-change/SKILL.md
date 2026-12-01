---
name: report-change
description: Guide for changing anything in a DreamDwell report — Word (DOCX), PDF, or the shared web link. Use when adding a section, changing a figure, fixing wording, renaming a heading, or when a report shows a wrong, missing or duplicated value. Also for "promijeni izvještaj", "dodaj sekciju u report", "u Wordu piše krivo", "PDF i web se ne slažu", "nedostaje podatak u izvještaju".
---

# Mijenjanje izvještaja

Tri formata — DOCX, PDF, dijeljeni web link — **renderiraju isti model**. Ako
mijenjaš sadržaj u samo jednom, upravo si ih razišao. To se već dogodilo i
koštalo je cijele sesije.

## Pravilo

```
podatak / logika  →  model    (utils/reportModel.js → buildShareReportSnapshot.js)
izgled            →  render   (DOCX / PDF / SharedReportView)
```

Render **ne smije** dohvaćati s mreže niti izvoditi brojku. Ako renderu treba
podatak kojeg nema — dodaj ga u model, ne izračunaj lokalno.

## Gdje što živi

| Datoteka | Uloga |
|---|---|
| `utils/reportModel.js` | `buildReportModel()` — jedina async ulazna točka; razriješi tržišni kontekst pa sagradi snapshot |
| `utils/buildShareReportSnapshot.js` | sam model (sinkroni). Sva nova polja idu ovdje |
| `utils/reportConclusion.js` | sekcija 4: verdikt, walkability verdikt, profili, SWOT, za koga jest/nije |
| `utils/reportCompare.js` | usporedba konteksta, usporedba A/B/C, zaključna rečenica |
| `utils/walkReachTable.js` | JEDINI izračun „N sadržaja u 15 min hoda" (1.4, 4.1, komentar, web) — v. `AI_CONTEXT.md` §2.9b |
| `utils/cityConnections.js` | JEDINI dohvat ruta za izvještaj (sekcija 2, centar, vožnja u komentaru); vrijeme = zidni sat — v. §2.9c |
| `utils/detailsDocxGenerator.js` | Word render |
| `utils/detailsPdfGenerator.js` | PDF render (jsPDF) |
| `components/SharedReportView.js` | web render |
| `utils/reportSync.test.js` | čuva da se tri formata slažu |

Struktura je u sva tri ista: **1 (1.1–1.x) · 2 · 3 · 4 (4.1–4.x) · 5**.

## Postupak za novo polje

1. **Izračunaj u modelu** — čista funkcija u `reportConclusion.js` /
   `reportCompare.js`, ili inline u `buildShareReportSnapshot.js` ako je trivijalno.
2. **Izloži ga u snapshotu.** `mapOverlays` mora ostati **zadnji ključ** — to je
   golema geometrija i sve iza njega se odreže pri inspekciji.
3. **Renderiraj u sva tri.** Ako namjerno ide samo u jedan, napiši u komentaru zašto.
4. **Pokreni provjeru** (dolje).
5. **Ažuriraj `AI_CONTEXT.md`** ako si dirao pravilo, ne samo sadržaj.

## Zamke koje su nas već koštale

### Obrnuta skala rizika — šest puta ista greška

Za `IsNegative` kategorije **10 znači da je opasnost daleko, dakle dobro**.

```js
// NIKAD
if (categoryShowsNegativeImpact(s) && (s.score ?? 0) >= 5)  // ← nabraja NAJSIGURNIJE

// UVIJEK
import { negativeCategoryIsAConcern, riskLevelFromNegativeScore } from './scoreCategoryFlags';
if (negativeCategoryIsAConcern(s)) …
```

Ako pišeš `score >`, `score >=` ili `?? 0) >` blizu kategorije koja bi mogla biti
negativna — stani i pozovi helper. Šest popravaka je bilo točno i lokalno, a bug
se svaki put pojavio drugdje jer se prag pisao iznova.

### `Number(null)` je `0`, i `0` je konačan broj

```js
Number.isFinite(Number(null))  // true  ← zato je "0 €/m²" prošlo kao medijan
```

Nedostajuće polje traži eksplicitnu provjeru na `null` / `undefined` / `''` prije
`Number()`. Vidi `numField` u `marketPrices.js` i uvod u `buildScoreVerdict`.

### Poligoni nisu sadržaji

`groupItemsByCategory()` miješa poligone i točke u iste kante. Zbroj „sadržaja"
mora brojati **samo točke**, inače planske zone, komadi šuma i granice naselja
narastu na 695 ondje gdje stvarnih POI-a ima ~138.

### Rizik koji ocjena uopće ne mjeri

Buka i seizmika nisu score kategorije. U SWOT ulaze preko `extraThreats` iz
snapshota. Bez toga „Prijetnje: nema rizika" stoji pokraj napomene o povišenoj
buci za istu adresu.

### Dijeljeni izvještaj je zamrznuti snapshot

Popravak generatora **ne mijenja već podijeljeni link**. Generiraj novi izvještaj.

## Provjera prije nego kažeš da je gotovo

```bash
cd Fronted/dream-dwell
npx jest src/utils/reportSync.test.js     # unit testovi modela
node --check src/utils/<datoteka>.js      # sintaksa dirnutih datoteka
```

Za stvarnu provjeru da se tri formata slažu, provuci **jedan** model kroz sva tri
renderera i usporedi ključne brojke: medijan €/m², broj oglasa, razina cijene,
n/6 walkability, razina rizika, ukupno sadržaja. Ako harness ne postoji u
okruženju, napiši ga — jeftiniji je od još jednog razilaženja.

Render koji radi `fetch` je **pad testa**, ne detalj. (Logo i font su resursi,
ne podaci — oni su u redu.)

## Što NE raditi

- Ne kopiraj DOCX stil u PDF. Prenosi se sadržaj; PDF ima svoj vizualni sustav.
- Ne dodavaj privatnu kopiju helpera u generator. Treba na dva mjesta → zajednički modul.
- Ne preimenuj „Dostupnost sadržaja" natrag u „Ukupna ocjena" (`AI_CONTEXT.md` §2.9).
- Ne spajaj `buildCategoryEntriesForExport()` i `filterCategoryMapForDisplay()` —
  namjerno su različito strogi.

## Prenosivost — izvještaj mora raditi i za drugi grad

Vidi skill `config-over-code`. Za izvještaje konkretno:

- **Sekcija koja nema podataka se izostavlja, ne prazni.** Drugi grad neće imati
  kartu buke ni planske zone. Render mora podnijeti `null` i prazno polje bez
  „0" i bez „nema podataka" na mjestu gdje sekcija nije ni trebala biti.
- **Tekst koji korisnik čita ne piše se u generatoru.** Popis izvora u sekciji 5
  danas je zakucan u sva tri renderera („Grad Zagreb", „Zagrebačka županija",
  ZET, HŽPP) i za drugu regiju je jednostavno netočan. Novi tekst te vrste ide u
  konfiguraciju ili i18n.
- **Odredišta i centar grada su podatak.** `CITY_CENTER` u PDF-u i
  `ZAGREB_DESTINATIONS` u DOCX-u su zakucani, iako `CenterProximityConfig` u
  bazi već ima `Latitude`/`Longitude`. Kad diraš taj kod, pročitaj konfiguraciju.
- **Kategorije se prepoznaju po semantic tagu**, ne po hrvatskom imenu. Ime je
  fallback za slojeve kojima tag nije postavljen.
