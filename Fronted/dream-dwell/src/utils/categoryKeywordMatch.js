/**
 * Normalizacija naziva kategorija za podudaranje ključnih riječi
 * (HR dijakritik → ASCII, isto pravilo kao PDF `san()`).
 */

import { getCategoryDisplayName, getCategoryEntryDisplayLabel } from './categoryLabel';
import { getConfigurableColumnPairs } from './configurableColumns';
import { entryHasAnySemanticTag, getSemanticTagsForEntry } from './categorySemantics';

export function foldCategoryKey(text) {
  if (text == null || text === '') return '';
  return String(text)
    .replace(/[čć]/gi, 'c')
    .replace(/[ž]/gi, 'z')
    .replace(/[š]/gi, 's')
    .replace(/[đ]/gi, 'dj')
    .toLowerCase();
}

export function categoryMatchesKeywords(categoryLabel, keywords) {
  const n = foldCategoryKey(categoryLabel);
  return keywords.some((kw) => n.includes(String(kw).toLowerCase()));
}

/** Ključne riječi za grupu „javni prijevoz”. */
export const TRANSPORT_KEYWORDS = [
  'transport',
  'prijevoz',
  'bus',
  'tram',
  'stanica',
  'station',
  'zet',
];

/**
 * True if the category looks like a public-transport stop list.
 * Checks both the user-facing display label AND the raw category key, mirroring
 * the original 4 call-sites (PDF / DOCX / SharedReport snapshot ×2) that were
 * about to drift. Items aren't scanned because OSM amenity values rarely add
 * usable transport signal beyond what the category name already gives.
 */
export function categoryEntryLooksTransport(entry, categoryMetaById = null) {
  if (!entry) return false;
  const semTags = getSemanticTagsForEntry(entry, categoryMetaById);
  if (semTags.length > 0) {
    return entryHasAnySemanticTag(entry, categoryMetaById, ['transport', 'walkability-transit']);
  }
  const label = getCategoryEntryDisplayLabel(entry);
  if (label && categoryMatchesKeywords(label, TRANSPORT_KEYWORDS)) return true;
  if (entry.category && categoryMatchesKeywords(entry.category, TRANSPORT_KEYWORDS)) return true;
  return false;
}

/** Ključne riječi + vrijednosti (npr. OSM amenity) za grupu „obrazovanje”. */
export const EDUCATION_KEYWORDS = [
  'skol',
  'school',
  'vrtic',
  'kindergarten',
  'fakult',
  'universit',
  'education',
  'obrazov',
  'srednja',
  'osnovna',
  'high school',
  'elementary',
  'ucilis',
  'ustanova',
  'djecji',
  'djecje',
  'gimnazij',
  'predskol',
  'preschool',
  'childcare',
  'college',
  'nursery',
  'ucenick',
  'studentski',
  'dom-ucenika',
  'amenity_school',
  'amenity_kindergarten',
];

const OSM_VALUE_EDU_HINT = [
  'school',
  'kindergarten',
  'university',
  'college',
  'childcare',
  'preschool',
  'music_school',
  'dancing_school',
  'language_school',
  'driving_school',
  'training',
];

function columnPairSuggestsEducation(p) {
  const blob = foldCategoryKey(`${p.name} ${p.value}`);
  if (EDUCATION_KEYWORDS.some((kw) => blob.includes(String(kw).toLowerCase()))) return true;
  const vFold = foldCategoryKey(p.value);
  if (OSM_VALUE_EDU_HINT.some((h) => vFold === h || vFold.includes(h))) return true;
  const nFold = foldCategoryKey(p.name);
  if (nFold.includes('amenity') && OSM_VALUE_EDU_HINT.some((h) => vFold.includes(h))) return true;
  return false;
}

/** Minimum share of items that must signal "education" before a category whose
 *  *name* doesn't already match is reclassified as educational. Old behaviour
 *  was "1 hit anywhere wins" — that turned categories like "Lična njega" into
 *  educational because of a single OSM `driving_school` amongst 139 items. */
const EDU_ITEM_RATIO_THRESHOLD = 0.5;

function itemSignalsEducation(item) {
  if (!item) return false;
  const tn = item.tableName != null ? String(item.tableName) : '';
  if (tn && categoryMatchesKeywords(tn, EDUCATION_KEYWORDS)) return true;

  const disp = getCategoryDisplayName(item) || '';
  if (disp && categoryMatchesKeywords(disp, EDUCATION_KEYWORDS)) return true;

  const pairs = getConfigurableColumnPairs(item);
  return pairs.some(columnPairSuggestsEducation);
}

/**
 * Education sub-types — used to detect missing levels (e.g. "no high school
 * in the radius"). Order matters for display ordering in the report.
 */
export const EDUCATION_SUBTYPES = [
  {
    key: 'kindergarten',
    label: 'vrtića',
    // NOTE: the dedicated DB table is spelled "Kindergarden" (with 'd') —
    // a long-standing typo. The keyword `kindergard` covers both spellings
    // (`Kindergarden` and `kindergarten` both contain `kindergar`). We keep
    // the stem at `kindergar` so it matches either variant.
    keywords: [
      'vrtic', 'vrtić',
      'kindergar',       // matches Kindergarden AND kindergarten
      'kinder',
      'djecji', 'djecje', 'dječji', 'dječje',
      'predskol', 'predškol',
      'preschool', 'pre-school',
      'childcare', 'child_care',
      'nursery',
      'jaslic', 'jaslić',
    ],
  },
  {
    key: 'primary',
    label: 'osnovne škole',
    keywords: [
      'osnovna', 'osnovne', 'osnovni',
      'elementary', 'elementaryschool', 'elementary_school', 'elementary-school',
      'primary', 'primary_school', 'primary-school',
      'osnovna-skola', 'osnovne-skole', 'osnovna_skola',
    ],
  },
  {
    key: 'secondary',
    label: 'srednje škole',
    keywords: [
      'srednja', 'srednje', 'srednji',
      'gimnazij',
      'high school', 'high_school', 'high-school', 'highschool',
      'secondary', 'secondary_school',
      'srednja-skola', 'srednja_skola',
    ],
  },
  {
    key: 'tertiary',
    label: 'fakulteta / visokog učilišta',
    keywords: [
      'fakult',
      'universit', 'university',
      'sveučil', 'sveuciliste',
      'college',
      'visok', 'visoka-skola', 'visoka_skola', 'visoka_ucilis', 'visoko_ucilis',
      'ucilis', 'učilis',
      'akademij',
      'institut',
      'polytechnic', 'veleucili', 'veleučili',
    ],
  },
];

/**
 * Check whether the given education sub-type is represented among the
 * education category entries. Returns true if any item in any educational
 * category matches the sub-type's keywords (in name, category, table, or
 * column values).
 */
export function educationSubtypePresent(eduCategories, subtype, categoryMetaById = null) {
  if (!eduCategories || eduCategories.length === 0) return false;
  for (const entry of eduCategories) {
    const subtypeTagMap = {
      kindergarten: ['education-kindergarten'],
      primary: ['education-primary'],
      secondary: ['education-secondary'],
      tertiary: ['education-tertiary'],
    };
    const semanticTags = subtypeTagMap[subtype?.key] || [];
    if (semanticTags.length > 0 && entryHasAnySemanticTag(entry, categoryMetaById, semanticTags)) {
      return true;
    }
    if (categoryMatchesKeywords(entry.category || '', subtype.keywords)) return true;
    for (const item of entry.items || []) {
      const tn = item?.tableName != null ? String(item.tableName) : '';
      if (categoryMatchesKeywords(tn, subtype.keywords)) return true;
      const disp = item ? getCategoryDisplayName(item) : '';
      if (categoryMatchesKeywords(disp, subtype.keywords)) return true;
      const pairs = getConfigurableColumnPairs(item);
      for (const p of pairs) {
        const blob = `${p.name} ${p.value}`;
        if (categoryMatchesKeywords(blob, subtype.keywords)) return true;
      }
    }
  }
  return false;
}

/**
 * A category is treated as educational when:
 *   1. Its display name matches an EDU keyword (high-confidence; one check), OR
 *   2. A *majority* of its items signal education (legacy fallback for
 *      categories whose human label is generic, e.g. plain "Tocke" with 100%
 *      schools inside).
 *
 * Pre-fix behaviour was "any single matching item wins", which produced false
 * positives like Personal Services → Educational because of one driving school.
 *
 * @param {{ category?: string, items?: Array<Record<string, unknown>> }} entry
 */
export function categoryEntryLooksEducational(entry, categoryMetaById = null) {
  if (!entry) return false;
  const semTags = getSemanticTagsForEntry(entry, categoryMetaById);
  if (semTags.length > 0) {
    return entryHasAnySemanticTag(entry, categoryMetaById, ['education', 'walkability-edu']);
  }
  if (entry.category && categoryMatchesKeywords(entry.category, EDUCATION_KEYWORDS)) {
    return true;
  }
  const items = entry.items || [];
  if (items.length === 0) return false;

  let hits = 0;
  for (const item of items) {
    if (itemSignalsEducation(item)) hits++;
  }
  return hits / items.length >= EDU_ITEM_RATIO_THRESHOLD;
}
