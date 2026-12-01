import { polygonCoverageLabels } from './categoryLabel';
import { getSemanticTagsForCategoryId } from './categorySemantics';

/**
 * Pokrivenost prostora po konfiguriranom sloju — koliko posto kruga oko adrese
 * zauzima taj sloj.
 *
 * ODAKLE JE OVO DOŠLO
 * ───────────────────
 * Živjelo je kao `useMemo` unutar `Details.js`. Kupčeva stranica ga zato nije
 * mogla pozvati, pa je model dobivao `coverageByConfiguration: []` — a iz njega
 * se izvodi CIJELA sekcija 1.4 („Pokrivenost parkovima i drvećem") plus
 * `greenCoveragePercent`, koji ulazi u stručni komentar i u zaključak. Kupcu je
 * dakle nedostajala i tablica i jedna od ulaznih veličina teksta koji čita.
 *
 * NE TREBA NOVI ENDPOINT, i to je vrijedilo provjeriti prije nego se išta piše:
 * `coveragePercent` i `analysisRadiusMeters` backend već šalje na grupi u
 * `get-polygons`. Sve što je trebalo je ne baciti ih.
 *
 * SAŽIMANJE PO (tablica, kategorija, radijus)
 * ──────────────────────────────────────────
 * Isti sloj vraća više poligona (fragmenti šume, dijelovi zone), a pokrivenost
 * je već izračunata NA RAZINI SLOJA — jednaka je na svakom fragmentu. Bez
 * sažimanja bi tablica imala trideset redaka s istim postotkom, što izgleda kao
 * da je nešto pobrojano trideset puta.
 */
export function buildCoverageByConfiguration(configPolygons, categoryMetaById) {
  const seen = new Set();
  const out = [];

  (configPolygons || []).forEach((p) => {
    // Isto pravilo kao drugdje: sloj izvan zbroja se preskače, osim ako je
    // izričito informativan.
    const infoOnly = p?.isInformationOnly === true || p?.IsInformationOnly === true;
    if (p?.includeInTotals === false && !infoOnly) return;
    // Bez postotka ILI bez radijusa redak ne znači ništa: „pokrivenost 12%" bez
    // navedenog kruga je brojka bez mjerila.
    if (p?.coveragePercent == null || p?.analysisRadiusMeters == null) return;

    const tableName = p.tableName || 'Unknown table';
    const categoryName = p.categoryName || 'Ostalo';
    const { displayName, userFriendlyName } = polygonCoverageLabels(p, categoryMetaById);
    const key = `${tableName}-${categoryName}-${p.analysisRadiusMeters}`;
    if (seen.has(key)) return;
    seen.add(key);

    out.push({
      configKey: key,
      tableName,
      categoryName,
      categoryId: p.categoryId ?? p.CategoryId ?? null,
      userFriendlyName,
      displayName,
      coveragePercent: p.coveragePercent,
      analysisRadiusMeters: p.analysisRadiusMeters,
    });
  });

  /* Poredak: prvo uži krugovi, pa abecedno. Čitatelj tako ide od „što je oko
     same zgrade" prema „što je u širem krugu"; abecedni poredak bez toga
     miješa 300 m i 2 km u istoj tablici. */
  return out.sort((a, b) => {
    if (a.analysisRadiusMeters !== b.analysisRadiusMeters) {
      return a.analysisRadiusMeters - b.analysisRadiusMeters;
    }
    return a.displayName.localeCompare(b.displayName);
  });
}

/**
 * Koji slojevi pokrivenosti su ZELENILO — jedan izbor za model i oba generatora.
 *
 * ZAŠTO
 * ─────
 * DOCX i PDF imali su svaki svoj, uži popis ključnih riječi ('green', 'park',
 * 'zelen' …) bez „trav". Model je imao širi. Posljedica na Korajca 37:
 * tablica 1.6 prikazala je samo visoko rastinje (21,4 %), a stručni komentar u
 * istom dokumentu računao je prosjek s travnjacima (20,7 %) — travnate
 * površine su „nestale" iz tablice, ali ne i iz teksta.
 *
 * Semantička oznaka pobjeđuje; ključne riječi su rezerva za slojeve bez nje.
 * Parkirališta (`park`) i vrtići (`vrt`) izričito nisu zelenilo.
 */
const GREEN_KEYWORDS = [
  'green', 'park', 'zelen', 'forest', 'wood', 'tree', 'sum', 'drvo', 'drvec',
  'grass', 'trav', 'meadow', 'livad', 'vegetation', 'rastinj', 'vrt', 'garden',
  'krajobraz',
];
const NOT_GREEN = /parking|parkiral|garaz|vrtic|kindergar/;
const foldHr = (v) => String(v || '')
  .toLocaleLowerCase('hr-HR')
  .replace(/[čć]/g, 'c').replace(/đ/g, 'd').replace(/š/g, 's').replace(/ž/g, 'z');

export function selectGreenCoverage(coverageByConfiguration, categoryMetaById = null) {
  return (coverageByConfiguration || []).filter((c) => {
    const tags = getSemanticTagsForCategoryId(c?.categoryId, categoryMetaById);
    if (tags.includes('green') || tags.includes('walkability-parks')) return true;
    return [c?.categoryName, c?.tableName, c?.userFriendlyName, c?.displayName].some((t) => {
      const f = foldHr(t);
      return f && !NOT_GREEN.test(f) && GREEN_KEYWORDS.some((kw) => f.includes(kw));
    });
  });
}
