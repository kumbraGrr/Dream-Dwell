/**
 * 15-minute neighbourhood walkability calculator.
 *
 * SPEC:
 *   • Six essential daily-life categories. An essential is "satisfied at N
 *     minutes" when at least one POI matching its keywords is reachable
 *     within the N-minute pedestrian isochrone (or the straight-line
 *     distance equivalent when isochrones are unavailable).
 *   • Categories must be matched against their display label AND raw key —
 *     because reports come in HR or EN, and the API surface uses both.
 *   • Result is a flat record listing each essential and which of the 5/10/15
 *     minute thresholds it crosses, plus an overall "satisfied at 15 min"
 *     count used by the report's headline verdict.
 *
 * RAZVRSTAVANJE IDE PO KATEGORIJI STAVKE, NE PO NAZIVU GRUPE — v.
 * `categoryBuckets.js` za kvar koji je to otkrio (77 restorana koje su dvije
 * sekcije izvještaja tvrdile da ne postoje).
 */
import { entryHasAnySemanticTag } from './categorySemantics';
import { getCategoryEntryDisplayLabel } from './categoryLabel';
import { bucketEntriesByCategory } from './categoryBuckets';

/**
 * Semantičke oznake po esencijalu — JEDAN primjerak.
 *
 * Ovaj popis je do sada stajao prepisan i u `detailsDocxGenerator` (sekcija
 * 1.3). Dvije kopije istog popisa znače da se „najbliži restoran" i tablica
 * 15-minutne četvrti mogu raziću u tome što je uopće restoran — a upravo to
 * se i dogodilo.
 */
export const ESSENTIAL_SEMANTIC_TAGS = {
  shops: ['walkability-shops'],
  food: ['walkability-food'],
  transit: ['walkability-transit', 'transport'],
  edu: ['walkability-edu', 'education'],
  health: ['walkability-health'],
  parks: ['walkability-parks', 'green'],
};

/**
 * The six essentials. Order matters — the report renders rows in this order.
 * Keywords are intentionally generous (Croatian + English + common
 * misspellings) so a category like "Restorani ili kafić" still matches.
 */
export const WALKABILITY_ESSENTIALS = [
  {
    key: 'shops',
    label: 'Trgovine i kupovina',
    nearestLabel: 'Najbliža trgovina',
    finding: { noun: 'Trgovina', nearest: 'najbliža je' },
    keywords: ['shop', 'commercial', 'ducan', 'duca', 'trgovin', 'retail', 'trzn', 'trzni', 'market', 'prodavao', 'namirn'],
  },
  {
    key: 'food',
    label: 'Restorani i kafići',
    nearestLabel: 'Najbliži restoran / kafić',
    finding: { noun: 'Restoran ili kafić', nearest: 'najbliži je' },
    keywords: ['restoran', 'restaurant', 'cafe', 'kafić', 'kafic', 'food', 'bistro'],
  },
  {
    key: 'transit',
    label: 'Javni prijevoz',
    nearestLabel: 'Najbliže stajalište javnog prijevoza',
    /* Stajalište se očekuje na 5 min hoda (~400 m, uobičajena planerska
       norma), ne na 15 — „javni prijevoz nije u 5 minuta hoda" je nalaz
       iz ručno sređenog izvještaja (Korajca 37, 471 m). */
    finding: { noun: 'Javni prijevoz', nearest: 'najbliže stajalište je', expectedMinutes: 5 },
    keywords: ['prijevoz', 'transport', 'bus', 'tram', 'zet', 'stanic', 'stop'],
  },
  {
    key: 'edu',
    label: 'Obrazovne ustanove',
    nearestLabel: 'Najbliža škola / vrtić',
    // Bez `finding`: obrazovanje ima vlastiti nalaz po razinama (educationBuckets).
    keywords: ['obrazov', 'skol', 'school', 'vrtic', 'kindergar', 'fakult'],
  },
  {
    key: 'health',
    label: 'Zdravstvo / ljekarne',
    nearestLabel: 'Najbliža ljekarna / zdravstvo',
    finding: { noun: 'Zdravstvena ustanova ili ljekarna', nearest: 'najbliža je' },
    keywords: ['zdravs', 'health', 'medical', 'ljekar', 'pharma', 'klinik', 'bolnic'],
  },
  {
    key: 'parks',
    label: 'Parkovi i zelenilo',
    nearestLabel: 'Najbliži park / zelenilo',
    finding: { noun: 'Park ili zelena površina', nearest: 'najbliži je' },
    keywords: ['park', 'zelen', 'green', 'recreat', 'rekrea', 'forest', 'sum'],
    /* „Parking, benzinske postaje i EV punionice" sadrži `park`. Bez ove
       iznimke bi parkiralište zadovoljilo esencijal „Parkovi i zelenilo" —
       isti kvar koji je jednom već ubacio parkirališta u zelenilo tablice
       dostupnosti automobilom. Provjerava se PRIJE ključnih riječi. */
    excludeKeywords: ['parking', 'parkiral', 'garaz', 'garaž'],
  },
];

/** Straight-line distance buckets used when isochrones are unavailable (km). */
export const STRAIGHT_LINE_BUCKETS_KM = { 5: 0.4, 10: 0.85, 15: 1.2 };

/**
 * Compute walkability for the given category data.
 *
 * @param {Array} categoryEntries  Each: { category, items: [{distance, reprojectedX, reprojectedY}] }
 * @param {Object} isochronePolygons Optional: { 'pedestrian-5': geom, 'pedestrian-10': geom, 'pedestrian-15': geom }
 * @param {Function} isPointInIsochrone (lon, lat, mode, minutes) => boolean — only consulted when isochrones exist.
 *
 * @returns {{
 *   rows: Array<{key, label, t5, t10, t15, items5, items10, items15}>,
 *   satisfiedAt15: number,
 *   total: number,
 *   verdict: 'all' | 'almost-all' | 'partial' | 'car-dependent'
 * }}
 */
// Normalize Croatian diacritics to ASCII before keyword matching.
// This lets keywords like 'duca' match 'dućani', 'skol' match 'škola', etc.
function normDiacritics(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[čć]/g, 'c')
    .replace(/[đ]/g, 'd')
    .replace(/[ž]/g, 'z')
    .replace(/[š]/g, 's');
}

/**
 * Pripada li kanta ovom esencijalu.
 *
 * ⚠ OZNAKE SU POJAČANJE, NE ZAMJENA ZA NAZIV.
 *
 * Prije je ovdje stajalo:
 *
 *     if (semTags.length > 0) return entryHasAnySemanticTag(…);   // i STOP
 *
 * — pa je kategorija koja ima BILO KAKVE oznake, ali ne baš `walkability-food`,
 * postajala „dokazano nije hrana", iako joj u imenu piše „Restorani i kafići".
 * Konfiguracija je time mogla TIHO ODUZETI podatak: dodaš kategoriji jednu
 * oznaku i esencijal nestane iz izvještaja, bez ijedne poruke.
 *
 * Ispravno čitanje izostanka oznake je „oznake ne kažu — pogledaj naziv".
 */
export function essentialMatchesEntry(entry, essential, categoryMetaById = null) {
  if (!entry || !essential) return false;

  const wanted = ESSENTIAL_SEMANTIC_TAGS[essential.key] || [];
  if (wanted.length > 0 && entryHasAnySemanticTag(entry, categoryMetaById, wanted)) return true;

  // Reports carry the category under several fields depending on the data
  // path (raw key, display label, UserFriendlyName) — match against all.
  const labels = [
    getCategoryEntryDisplayLabel(entry),
    entry?.categoryDisplay,
    entry?.userFriendlyName,
    entry?.category,
  ];
  return labels.some((raw) => {
    const text = normDiacritics(raw);
    if (!text || text === '—') return false;
    if (text === essential.key) return true;
    const excluded = (essential.excludeKeywords || []).some((kw) => text.includes(normDiacritics(kw)));
    if (excluded) return false;
    return essential.keywords.some((kw) => text.includes(normDiacritics(kw)));
  });
}

export function computeWalkability(categoryEntries, isochronePolygons, isPointInIsochrone, categoryMetaById = null) {
  const entries = bucketEntriesByCategory(
    Array.isArray(categoryEntries) ? categoryEntries : [],
    categoryMetaById
  );
  const isoPolys =
    isochronePolygons && typeof isochronePolygons === 'object' ? isochronePolygons : {};

  const rows = WALKABILITY_ESSENTIALS.map((essential) => {
    // Collect all items from buckets whose CATEGORY matches this essential.
    const matchedItems = entries
      .filter((e) => essentialMatchesEntry(e, essential, categoryMetaById))
      .flatMap((e) => e?.items ?? []);

    const thresholds = [5, 10, 15];
    const result = {};

    for (const minutes of thresholds) {
      const isoKey = `pedestrian-${minutes}`;
      const hasIso = Boolean(isoPolys[isoKey]);

      result[minutes] = matchedItems.some((item) => {
        const hasCoords =
          item?.reprojectedX != null && item?.reprojectedY != null;

        // Use isochrone check when available and the item has projected coords.
        if (hasIso && hasCoords && typeof isPointInIsochrone === 'function') {
          return isPointInIsochrone(
            item.reprojectedX,
            item.reprojectedY,
            'pedestrian',
            minutes
          );
        }

        // Straight-line distance fallback.
        const dist = Number(item?.distance);
        if (!Number.isFinite(dist)) return false;
        return dist <= STRAIGHT_LINE_BUCKETS_KM[minutes];
      });
    }

    return {
      key: essential.key,
      label: essential.label,
      t5: result[5],
      t10: result[10],
      t15: result[15],
    };
  });

  const satisfiedAt15 = rows.filter((r) => r.t15).length;
  const total = WALKABILITY_ESSENTIALS.length;

  let verdict;
  if (satisfiedAt15 === total) verdict = 'all';
  else if (satisfiedAt15 === total - 1) verdict = 'almost-all';
  else if (satisfiedAt15 >= 2) verdict = 'partial';
  else verdict = 'car-dependent';

  return { rows, satisfiedAt15, total, verdict };
}

/**
 * Najbliži sadržaj po esencijalu — izvor za tablicu „Što vam je u dosegu
 * pješice" (sekcija 1.3).
 *
 * Do sada je to računao sam DOCX generator, vlastitim popisom oznaka i
 * vlastitim podudaranjem. Zato je isti dokument u 1.3 nalazio park na 39 m, a
 * u 4.4 tvrdio da parka nema: dvije kopije istog pravila, razišle se u
 * detalju. Sada obje sekcije čitaju ovaj modul.
 *
 * Udaljenost je ZRAČNA i bez gornje granice — tablica prikazuje najbliži
 * sadržaj i kad je daleko. Pitanje „je li u pješačkom dometu" odgovara
 * izokrona u {@link computeWalkability}, i samo ona.
 *
 * @param {Array} categoryEntries grupe `{category, items}` iz modela
 * @param {object|Map|null} categoryMetaById
 * @returns {Array<{key: string, label: string, km: number|null}>} redoslijed
 *          je redoslijed {@link WALKABILITY_ESSENTIALS}
 */
export function computeNearestEssentials(categoryEntries, categoryMetaById = null) {
  const entries = bucketEntriesByCategory(
    Array.isArray(categoryEntries) ? categoryEntries : [],
    categoryMetaById
  );

  return WALKABILITY_ESSENTIALS.map((essential) => {
    let best = Infinity;
    for (const entry of entries) {
      if (!essentialMatchesEntry(entry, essential, categoryMetaById)) continue;
      for (const item of entry.items || []) {
        const d = Number(item?.distance);
        if (Number.isFinite(d) && d >= 0 && d < best) best = d;
      }
    }
    return {
      key: essential.key,
      label: essential.label,
      // Natpis retka „Što vam je u dosegu pješice" — iz modela, ne iz renderera.
      nearestLabel: essential.nearestLabel || essential.label,
      km: Number.isFinite(best) ? best : null,
    };
  });
}
