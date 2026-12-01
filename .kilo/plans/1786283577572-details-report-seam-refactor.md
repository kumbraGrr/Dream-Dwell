# Plan — Details.js: izvještajni šav (refaktor, behavior-preserving)

> Tema: **kvaliteta koda / refactor** (odabrano). Fokus: prvi, najčišći šav u
> `Details.js` (3845 linija, jedna komponenta, bez testova). Cilj je **smanjenje
> i deduplikacija bez promjene ponašanja** — ne perf, ne lazy-load (vidi „Izvan
> opsega").

## Kontekst / zašto baš ovo

`Details.js` je 3845-linijska komponenta bez testova. Izvještajni šav je čist i
**tripliciran**: `generatePdf` (l. 406), `generateDocx` (l. 464) i share-handler
(~l. 1612) grade **isti** `reportModel` s **istih ~13 argumenata**, pa pozivaju
generator. `generatePdf` i `generateDocx` su gotovo identične (razlikuje se samo
generator + `*Generating` flag). To je ~150+ linija duplog ljepila.

### Utvrđeno u kodu (dokaz)
- `generatePdf`/`generateDocx`: iste 3 faze — `buildCategoryEntriesForExport()`
  → `getEffectiveScoringConfig()` + `ensureNoiseDataForReport()` →
  `buildReportModel({...})` → `generateDetails{Pdf,Docx}({...})`. Args identični.
- **Treći** poziv `buildReportModel` istog oblika je oko l. 1612 (dijeljeni web
  report) — dakle 3 mjesta za deduplikaciju.
- Izvedena `useMemo`/fn polja su **zajednička (report + UI)** → OSTAJU u Details,
  predaju se hooku kao inputi:
  - `coverageByConfiguration` — report + JSX l. 3027/3043
  - `locationNotesByEntity` — report + JSX l. 3052/3065
  - `groupItemsByCategoryFilteredForDisplay` — report + UI l. 330/602/1369/3126/3229/3311
  - `reportPropertyType` — report + `<select>` l. 2127
- `buildCategoryEntriesForExport` (def l. 381) — korišten **samo** u reportu
  (l. 410/468) → kandidat za pomicanje, ALI ovisi o internim podacima → najmanji
  rizik: ostaviti u Details i predati hooku kao `buildCategoryEntries` fn.

## Odluke

1. Nova datoteka **`src/hooks/useReportGeneration.js`** — hook koji drži
   `pdfGenerating`/`docxGenerating` stanje i `generatePdf`/`generateDocx`.
2. Nova datoteka **`src/utils/reportContext.js`** — `export async function
   buildReportContext(inputs)` → `{ reportModel, generatorArgs, categoryEntries }`.
   Deduplicira sva 3 pozivatelja modela.
3. Zajednička izvedena polja **ostaju u Details** (hrane UI); hook prima jedan
   `inputs` objekt.
4. **Behavior-preserving**: identični argumenti, redoslijed, UI. Statički importi
   generatora ostaju (lazy-load je izvan opsega).
5. Validacija: `reportSync.test.js` 22/22 (model netaknut) + **ručna regresija**
   (PDF/DOCX/web prije i poslije). Nema unit-testa za ljepak (mrežni fetch unutar).

## Zadaci (poredano)

1. **Referenca (prije):** na jednoj poznatoj adresi generiraj PDF i DOCX (i
   dijeljeni web snapshot ako je dostupan); spremi kao „before" za usporedbu.
   *(Ručno.)*
2. **`src/utils/reportContext.js`:** `buildReportContext(inputs)` prima sve
   zajedničke inpute (selectedLocation/Address/AddressDetails, configPolygons,
   scoresData, coverageByConfiguration, locationNotesByEntity, commuteJobs,
   groupItemsByCategory, totalItems, contours, zagrebSkbWmsInfo, categoryMetaById,
   reportPropertyType, compareA/B/C, mapInstance, showPedestrianContours,
   showCarContours, includeMapInPdf, t, buildCategoryEntries). Unutra:
   `cfg = await getEffectiveScoringConfig();`
   `noise = await ensureNoiseDataForReport(...);`
   `categoryEntries = buildCategoryEntries();`
   `reportModel = await buildReportModel({...})` (s `zagrebSkbWmsInfo: noise`,
   `propertyType: reportPropertyType`, …);
   `generatorArgs = {...točno kao danas..., zagrebSkbWmsInfo: noise,
   zoneRanking: cfg?.zoneRanking ?? null}`;
   `return { reportModel, generatorArgs, categoryEntries };`
3. **`src/hooks/useReportGeneration.js`:** `useReportGeneration(inputs)` s dva
   `useState`-a; `generatePdf` = `setPdfGenerating(true) → buildReportContext →
   generateDetailsPdf(ctx.generatorArgs) → finally setPdfGenerating(false)`;
   `generateDocx` analogno s `generateDetailsDocx`. Import generatora ide ovamo
   (statički). Vraća `{ generatePdf, generateDocx, pdfGenerating, docxGenerating }`.
   `inputs` predaj kao jedan objekt; handleri se rebildaju po renderu (OK za
   `onClick`) ili `useCallback` s `inputs` u deps.
4. **`Details.js`:** ukloniti lokalne `generatePdf`/`generateDocx` (l. 406–522) i
   `pdfGenerating`/`docxGenerating` state; `const report = useReportGeneration({
   ...svi inputi..., buildCategoryEntries: buildCategoryEntriesForExport });`;
   JSX: `onClick={report.generatePdf}`, `report.pdfGenerating`, analogno docx.
   Share-handler (~l. 1612): `const ctx = await buildReportContext(inputs);`
   koristi `ctx.reportModel` (isti oblik). Ukloniti statički import
   `generateDetailsPdf`/`generateDetailsDocx` iz Details **samo ako** se više nigdje
   ne koriste (provjeri; vjerojatno se ne koriste izvan generiranja).
5. `node --check` na `Details.js` + obje nove datoteke.
6. `npx jest src/utils/reportSync.test.js` → **22/22**.
7. **Ručna regresija:** generiraj PDF + DOCX na adresi iz koraka 1; usporedi s
   „before" (tekst, brojevi, broj stranica, ključni iskazi). Aparat za web:
   usporedi snapshot JSON prije/poslije ako je dostupan.
8. `npm run build` prolazi (`ENV CI=false` se ne dira — ESLint je zasebna tema).

## Rizici / zamke

- **Stale closure u hooku** → predaj cijeli `inputs` objekt; handleri vide svježe
  vrijednosti.
- **Treći poziv (share)** mora ostati ekvivalentan: `buildReportContext` vraća
  identičan `reportModel`/`generatorArgs` kao danas — sve 3 lokacije predaju iste
  ključeve (potvrđeno grepom; verificirati u koraku 7).
- **`buildCategoryEntriesForExport`** ovisi o internim podacima → ostavi fn u
  Details, predaj kao `buildCategoryEntries` input (niži rizik od pomicanja).
- **`ensureNoiseDataForReport` / `getEffectiveScoringConfig`** su fetch → bez
  jediničnog testa; oslanjamo se na ručnu regresiju.
- **Centralna komponenta bez testova** → mali koraci, provjera nakon svakog;
   ništa se ne mijenja izvan šava.

## Izvan opsega (eksplicitno)

- **Lazy-load** teških generatora (jspdf/docx/html2canvas): traži cijepanje
  `detailsPdfGenerator` (helperi npr. `formatMinutes` za UI vs jspdf generacija),
  jer se `formatMinutes` uvozi statički. Zasebno, perf-tema.
- ESLint trijaža, virtualizacija lista, puna raščlamba JSX-a `Details.js`.
- Bilo kakva promjena argumenata / ponašanja / UI.

## Prihvaćanje (validation checklist)

- [ ] `reportSync.test.js` 22/22 nepromijenjeno.
- [ ] `node --check` svih dirnutih `.js`.
- [ ] `npm run build` zeleno.
- [ ] Ručno: PDF i DOCX na referentnoj adresi bitno identični „before".
- [ ] `Details.js` smanjen ~150+ linija; `generatePdf`/`generateDocx` više nisu u
      komponenti; model se gradi na jednom mjestu (`buildReportContext`).

## Bilješka o dokumentaciji

- Nakon izvedbe: kratka napomena u `AI_CONTEXT.md` §3 (novi `hooks/useReportGeneration`
  + `utils/reportContext`) i datum na vrhu — po pravilu §9.
