---
name: frontend
description: Guide for React work in the DreamDwell frontend (Fronted/dream-dwell) — API calls and auth, category labels, i18n, adding a Manager tab, map and isochrone handling, CSS. Use when adding a component, wiring an API call, fixing a label, adding a Manager screen, or when something renders differently at a given window width. Also for "dodaj tab u Manager", "poziv na API", "prijevod", "naziv kategorije", "izokrone se ne prikazuju".
---

# Frontend konvencije

React (CRA 5). Mapa je `Fronted/dream-dwell` — **greška u imenu je namjerna, ne
preimenuj.**

## API pozivi i autentikacija

`AuthContext.js` instalira **globalni `window.fetch` wrapper** koji kači bearer
token na svaki `/api` poziv.

```js
// Unutar Reacta — dovoljno:
const res = await fetch(`${API_BASE_URL}/MarketPrice/levels`);
```

Ne dodavaj ručno headere po modulima. Tri modula su nekad imala privatne kopije
te logike; sada postoji `utils/apiAuth.js` → `apiAuthHeaders()` za slučajeve
**izvan** Reacta (Node testovi, skripte), gdje wrapper ne postoji.

Base URL: `process.env.REACT_APP_API_URL || 'http://localhost:5212/api'`.

Svi pozivi prema backendu idealno idu kroz `services/ConfigurationManagerService.js`.

## Nazivi kategorija — nikad inline

Hex scoring backend ne vraća user-friendly imena, pa `score.categoryName` zna
biti tehnički naziv tablice.

```js
import { getScoreCategoryDisplayName, getCategoryEntryDisplayLabel } from '../utils/categoryLabel';

getScoreCategoryDisplayName(score, categoryMetaById)  // redak ocjene
getCategoryEntryDisplayLabel(entry)                   // grupa s items[]
polygonCoverageLabels(polygon, categoryMetaById)      // pokrivenost po konfiguracijama
```

`categoryMetaById` se prosljeđuje kroz cijeli lanac — Details → generatori →
snapshot. Ako ga negdje nema, dodaj ga umjesto da posegneš za sirovim imenom.

## i18n

`src/locales/{hr,en}/translation.json`.

```js
t('scoreResults.totalLabel', 'Dostupnost sadržaja')
```

**Fallback je uvijek hrvatski tekst** — izvještaj se mora renderirati i kad
prijevod nedostaje. Hrvatski u svemu što korisnik vidi, engleski u kodu i
komentarima.

## Novi Manager tab

`components/Manager.js` drži ravan popis:

```js
const tabs = [
  { id: 'price-levels', label: 'Razine cijena', component: MarketPriceLevelsManager },
  …
];
```

Dodaj komponentu i redak. Za konfiguraciju koja mijenja ponašanje analize, tab je
**bolje rješenje od konstante u kodu** — vidi skill `config-over-code`.

## Mapa i izokrone

- Frontend čita `feature.properties.minutes`, **ne** indeks u polju. Valhalla
  vraća konture u proizvoljnom redoslijedu; oslanjanje na redoslijed daje krive
  prstenove.
- Područje pretrage je 15-minutna pješačka izokrona, ne radijus — vidi
  `config-over-code`.
- Stanje karte i pretrage mora preživjeti resize. Jedno JSX stablo za sve širine;
  dva paralelna stabla (mobile/desktop) uzrokuju remount i gubitak stanja.

## Filtri koji izgledaju isto, a nisu

```
buildCategoryEntriesForExport()   → za izvještaje: UVIJEK uključuje info-only
filterCategoryMapForDisplay()     → za UI: info-only samo kad je kontekstualno relevantan
```

**Ne spajaj ih.** Namjerno su različito strogi.

## CSS

Klase su prefiksirane po komponenti (`sr-` za SharedReportView). Prije nego
upotrijebiš klasu, provjeri da postoji:

```bash
grep -rn "\.sr-nova-klasa" src --include=*.css
```

Klasa koja ne postoji ne ruši build — samo se tiho ne primijeni.

## Build

`Dockerfile` postavlja `ENV CI=false` prije `npm run build`. Bez toga CRA 5 u
Alpineu detektira CI i pretvara ESLint upozorenja u greške; kodna baza ih ima
dosta. Ne miči to dok se upozorenja ne počiste.

## Provjera

```bash
node --check src/utils/<datoteka>.js       # sintaksa
npx jest src/utils/<datoteka>.test.js      # ciljani testovi
```

`react-scripts build` i puni `jest` znaju visjeti u ograničenim okruženjima. Ako
je tako, napiši mali Node harness koji uvozi modul i provjeri ponašanje — bolje
nego ništa i brže od pogađanja.

## Prenosivost

- **Nijedan tekst koji korisnik vidi ne piše se u komponenti.** i18n
  (`t(key, fallback)`) ili vrijednost iz baze (`UserFriendlyName`,
  `DisplayLabel`). Hrvatska rečenica zakucana u JSX-u ne može se prevesti.
- **Kategorije po semantic tagu**, ne po imenu. Ključne riječi u
  `categoryKeywordMatch.js` i `walkability.js` su hrvatske i to je fallback, ne
  uzor — za novi grad se postavlja tag.
- **Prazan sloj mora proći bez ružnog ispisa.** Drugi grad neće imati kartu buke
  ni planske zone; komponenta se tada jednostavno ne renderira.
- **Koordinate i granice grada nisu konstante u komponenti.** Provjera tipa
  `isInZagrebArea` je granica značajke, ne opća logika — drži je uz sloj na koji
  se odnosi i izloži ju kao konfiguraciju kad se pojavi drugi grad.
