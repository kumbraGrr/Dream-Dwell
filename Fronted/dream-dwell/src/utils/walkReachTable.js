/**
 * Pješačka dostupnost po kategoriji — JEDAN izračun za cijeli izvještaj.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Pitanje „koliko čega ima u 15 minuta hoda" izvještaj postavlja na šest
 * mjesta, i do sada je na svakom imao vlastiti brojač:
 *
 *   DOCX 1.4        vlastiti `summarizeCategoryEntries` nad izokronama
 *   PDF 2.1         vlastita kopija istoga
 *   web 1.2         `buildPedestrian15MinReach` — sirovi broj, po sloju
 *   4.1 (ocjene)    `buildScoreReach15` — po categoryId, sa svojim filtrima
 *   stručni komentar `amenitiesWithinReach` — treći poziv brojača
 *   1.5 obrazovanje `buildEducationBuckets` — s pravilom „ista ustanova"
 *
 * Svaki je bio „točan" za svoj ulaz, a ulazi se nisu slagali (koji filtar,
 * koje pravilo deduplikacije, `includeInTotals` ili ne). Rezultat u izdanom
 * izvještaju za Vilima Korajca 37: „Vrtići 7" u 1.4 i 4.1, „Vrtići 4" u 1.5.
 * Svaka sljedeća razlika bila bi ista greška na novom mjestu.
 *
 * PRAVILO
 * ───────
 * Model ovo računa JEDNOM (`walkReachTable` u snimci). Rendereri ga ispisuju,
 * a `scoreReach` (4.1) i stručni komentar čitaju brojke iz istih redaka.
 * Obrazovne ustanove su već sažete na ulazu modela
 * (`dropDuplicateEducationItems`), pa 1.5 i ova tablica broje isti skup.
 *
 * ŠTO SE BROJI
 * ────────────
 * - RAZLIČITE točke (koordinata na 5 decimala) — `summarizeCategoryEntries`.
 * - Samo točke: poligoni (planske zone, travnjaci) nisu sadržaji.
 * - Bez `includeInTotals === false` — te stavke se prikazuju na karti, ali po
 *   pravilu aplikacije ne ulaze u brojeve.
 * - Retci su KATEGORIJE (`bucketEntriesByCategory`), ne slojevi.
 * - Planski / namjenski slojevi nisu sadržaj do kojeg se hoda.
 */

import * as turf from '@turf/turf';
import { bucketEntriesByCategory, bucketLabel } from './categoryBuckets';
import { summarizeCategoryEntries } from './pointGroupSummary';

/** Stupci izokronske tablice, od najšireg — 15 min je „doseg". */
export const WALK_REACH_TIMES = [15, 10, 5];

/** Bez izokrona: procjena po zračnoj udaljenosti (isti pragovi kao dosad). */
const DISTANCE_COLUMNS = [
  { key: 'm850', label: '~10 min (~850 m)', km: 0.85 },
  { key: 'm400', label: '~5 min (~400 m)', km: 0.4 },
];

/** Informativni planski slojevi nisu sadržaj „u 15 min hoda". */
const NOT_AN_AMENITY = /planiranj|ograničenj|ogranicenj|koristenje_povrsina|land_use/i;

/** Napomena ispod izokronske tablice — jedan tekst, tri formata. */
export const WALK_REACH_TABLE_NOTE =
  'Napomena: broj sadržaja po vremenskim zonama temelji se na stvarnoj mreži putova (izokronski poligoni), a najbliža udaljenost i medijan na zračnoj udaljenosti unutar radijusa pretrage — zato se brojke mogu razlikovati.';

/** Ulazi li stavka u brojeve sadržaja. */
export function isCountableAmenity(item) {
  return !!item && item.type !== 'polygon' && item.includeInTotals !== false;
}

function insidePolygon(poly) {
  return (item) => {
    const x = Number(item?.reprojectedX);
    const y = Number(item?.reprojectedY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    try {
      return turf.booleanPointInPolygon(turf.point([x, y]), poly);
    } catch {
      return false;
    }
  };
}

/**
 * @param {object} p
 * @param {Array} p.categoryEntries kante `{category, items}` iz modela (već
 *        deduplicirane za obrazovanje)
 * @param {object|Map|null} [p.categoryMetaById]
 * @param {Object<string, object>} [p.isochroneMap] turf poligoni po ključu
 *        `pedestrian-<min>`; bez njih tablica pada na zračnu udaljenost
 * @returns {{
 *   basis: 'isochrone'|'distance',
 *   reachKey: string,
 *   columns: Array<{key: string, label: string}>,
 *   rows: Array<{categoryId: number|null, category: string,
 *                counts: Object<string, number>, inReach: number,
 *                nearestInReachM: number|null,
 *                minDistanceM: number|null, avgDistanceM: number|null}>,
 *   totalInReach: number,
 *   categoriesInReach: number,
 *   note: string|null,
 * }}
 *   `counts` je po ključu stupca (`min15`, `min10`, `min5` ili `m850`,
 *   `m400`); `inReach` je broj u najširem stupcu. `minDistanceM` i
 *   `avgDistanceM` (medijan 5 najbližih) računaju se nad svim točkama
 *   kategorije, `nearestInReachM` samo nad onima u dosegu.
 */
export function buildWalkReachTable({ categoryEntries = [], categoryMetaById = null, isochroneMap = {} } = {}) {
  const buckets = bucketEntriesByCategory(categoryEntries, categoryMetaById).filter(
    (b) => !NOT_AN_AMENITY.test(String(bucketLabel(b))) && !NOT_AN_AMENITY.test(String(b.category || ''))
  );

  const isoTimes = WALK_REACH_TIMES.filter((t) => isochroneMap && isochroneMap[`pedestrian-${t}`]);
  const basis = isoTimes.length > 0 ? 'isochrone' : 'distance';
  const columns =
    basis === 'isochrone'
      ? isoTimes.map((t) => ({
          key: `min${t}`,
          label: `${t} min`,
          test: insidePolygon(isochroneMap[`pedestrian-${t}`]),
        }))
      : DISTANCE_COLUMNS.map((c) => ({
          key: c.key,
          label: c.label,
          test: (item) => typeof item?.distance === 'number' && item.distance <= c.km,
        }));
  const reachKey = columns[0].key;

  // Jedan brojač, jedan filtar — za svaki stupac i za „najbliži / medijan".
  const statsFor = (test) =>
    summarizeCategoryEntries(buckets, test ? (i) => isCountableAmenity(i) && test(i) : isCountableAmenity);
  const overall = statsFor(null);
  const perColumn = columns.map((c) => statsFor(c.test));

  const rows = [];
  buckets.forEach((bucket, i) => {
    if ((overall[i]?.count ?? 0) === 0) return;
    const counts = {};
    columns.forEach((c, ci) => {
      counts[c.key] = perColumn[ci][i]?.count ?? 0;
    });
    rows.push({
      categoryId: bucket.categoryId ?? null,
      category: bucketLabel(bucket),
      counts,
      inReach: counts[reachKey],
      nearestInReachM: counts[reachKey] > 0 ? perColumn[0][i]?.minDistanceM ?? null : null,
      minDistanceM: overall[i]?.minDistanceM ?? null,
      // `avgDistanceM` je MEDIJAN 5 NAJBLIŽIH, unatoč imenu — v. pointGroupSummary.
      avgDistanceM: overall[i]?.avgDistanceM ?? null,
    });
  });
  // Najviše u dosegu prvo; jednaki zadržavaju redoslijed kanti (stabilan sort).
  rows.sort((a, b) => b.inReach - a.inReach);

  const inReachRows = rows.filter((r) => r.inReach > 0);
  return {
    basis,
    reachKey,
    columns: columns.map(({ key, label }) => ({ key, label })),
    rows,
    totalInReach: inReachRows.reduce((s, r) => s + r.inReach, 0),
    categoriesInReach: inReachRows.length,
    note: basis === 'isochrone' ? WALK_REACH_TABLE_NOTE : null,
  };
}

/** Redak tablice za kategoriju (po categoryId), ili undefined. */
export function walkReachRowForCategory(table, categoryId) {
  if (!table || categoryId == null) return undefined;
  const cid = Number(categoryId);
  if (!Number.isFinite(cid)) return undefined;
  return (table.rows || []).find((r) => r.categoryId === cid);
}
