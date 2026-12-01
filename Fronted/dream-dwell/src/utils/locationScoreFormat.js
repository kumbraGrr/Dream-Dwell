import { decHr } from './hrFormat';

/**
 * Formatiranje broja sadržaja i najbliže udaljenosti za ocjene kategorija
 * (isti smisao kao u ScoreResults / izvještaj / PDF).
 */

export function formatNearestDistanceKm(km) {
  if (km == null || Number.isNaN(Number(km))) return '—';
  const k = Number(km);
  if (k < 1) return `${Math.round(k * 1000)} m`;
  // Hrvatski zarez („2,03 km") — vlasnik ga je ručno ispravljao u svakom izvještaju.
  return `${decHr(k, k < 10 ? 2 : 1)} km`;
}

/** Hrvatski: "1 sadržaj", "2 sadržaja", "11 sadržaja" */
export function formatSadrzajCountHr(n) {
  const c = typeof n === 'number' ? n : parseInt(n, 10);
  if (!Number.isFinite(c) || c < 0) return '0 sadržaja';
  if (c === 1) return '1 sadržaj';
  return `${c} sadržaja`;
}

/**
 * Je li udaljenost do najbližeg sadržaja UOPĆE izmjerena.
 *
 * NULA NIJE MJERENJE (B3, zadaća „ponavljanje podataka").
 * Na živoj stranici je stajalo: „Hitne službe · 1 sadržaj · najbliže 0 m ·
 * 5,5/10". Nula metara znači da bi vatrogasni dom bio u istoj točki kao stan —
 * na metarskoj preciznosti to se ne događa. Vrijednost dolazi iz izostanka
 * podatka koji je `Number(null) → 0` pretvorio u broj: ista zamka koja je već
 * popravljena u `buildScoreVerdict`, `marketPrices` i `locationExpertComment`.
 *
 * Zaokruživanje je namjerno UNUTAR provjere: 0,0004 km je 0 m nakon
 * zaokruživanja, dakle jednako neupotrebljivo za prikaz.
 */
export function hasUsableNearestDistance(km) {
  if (km == null || km === '') return false;
  const k = Number(km);
  if (!Number.isFinite(k) || k <= 0) return false;
  return Math.round(k * 1000) > 0;
}

/**
 * Jedna linija za karticu ocjene / PDF (hr): broj sadržaja u kategoriji i
 * najbliža udaljenost (zrakom).
 *
 * Klauzula o najbližem se IZOSTAVLJA kad udaljenost nije izmjerena, umjesto da
 * se ispiše „najbliže 0 m" ili „najbliže —". Izostanak klauzule čita se kao
 * izostanak podatka; „0 m" se čita kao nalaz, i to nalaz koji nije istinit.
 * Kategorija bez ijednog sadržaja je isti slučaj: „0 sadržaja · najbliže —"
 * dodaje samo šum.
 */
export function formatCategoryCountAndNearestHr(n, nearestKm) {
  const cnt = formatSadrzajCountHr(n);
  const count = typeof n === 'number' ? n : parseInt(n, 10);
  if (!Number.isFinite(count) || count <= 0) return cnt;
  if (!hasUsableNearestDistance(nearestKm)) return cnt;
  return `${cnt} · najbliže ${formatNearestDistanceKm(nearestKm)}`;
}

/**
 * Linija ispod ocjene kategorije kad model nosi doseg od 15 min hoda
 * (`utils/walkReach15.js`). Broj je SAMO iz izokrone; najbliži sadržaj izvan
 * nje uzima se iz ocjene, jer najbliži ostaje najbliži bez obzira na radijus.
 *
 *   „149 sadržaja u 15 min hoda · najbliže 9 m"
 *   „nema u 15 min hoda · najbliže 1.70 km"
 *   „najbliže 761 m"            ← kategorija za koju karta nema stavki
 */
export function formatReach15LineHr(reach, fallbackNearestKm) {
  const nearestClause = (km) =>
    hasUsableNearestDistance(km) ? `najbliže ${formatNearestDistanceKm(km)}` : '';
  if (!reach || !reach.measured) return nearestClause(fallbackNearestKm);
  if (reach.count > 0) {
    const near = nearestClause(reach.nearestKm);
    return `${formatSadrzajCountHr(reach.count)} u 15 min hoda${near ? ` · ${near}` : ''}`;
  }
  const near = nearestClause(fallbackNearestKm);
  return `nema u 15 min hoda${near ? ` · ${near}` : ''}`;
}

/**
 * Jedan ulaz za sva tri renderera: s dosegom iz modela piše 15-minutnu
 * liniju, bez njega (stare snimke, nema izokrone) staru liniju iz ocjene.
 */
export function formatScoreCategoryMetaHr(s, scoreReach) {
  const nearestKm = s?.nearestDistanceKm ?? s?.NearestDistanceKm;
  if (scoreReach && scoreReach.byCategoryId) {
    const cid = s?.categoryId ?? s?.CategoryId;
    const reach = cid != null ? scoreReach.byCategoryId[String(cid)] : undefined;
    return formatReach15LineHr(reach, nearestKm);
  }
  return formatCategoryCountAndNearestHr(s?.count ?? s?.Count ?? 0, nearestKm);
}
