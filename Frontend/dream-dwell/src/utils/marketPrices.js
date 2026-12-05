/**
 * Market price context shared by every report generator.
 *
 * The web report never had a price at all — `marketNote` was a hard-coded
 * "bit će dostupni u sljedećoj verziji sustava" string, while the DOCX branch
 * had its own private fetch helpers. This module is the single place that
 * knows how to ask the API and how to phrase the answer.
 *
 * Editorial rules baked in here, because a bare number is what makes agents
 * distrust the whole document:
 *   • quote the MEDIAN €/m², not the mean — a few penthouses drag the mean
 *     well above what a typical unit lists for;
 *   • always state the listing count, so the reader can judge the sample;
 *   • always state the period covered;
 *   • always say these are ASKING prices (tražene), never realised ones.
 */

import API_BASE_URL from '../config/api';
import { apiAuthHeaders } from './apiAuth';

export { apiAuthHeaders };

/** Property types offered in the UI. `value` is what the DB stores. */
export const PROPERTY_TYPES = [
  { value: 'stan', label: 'Stan' },
  { value: 'kuca', label: 'Kuća' },
  { value: 'zemljiste', label: 'Zemljište' },
  { value: 'poslovni', label: 'Poslovni prostor' },
];

export const DEFAULT_PROPERTY_TYPE = 'stan';

/**
 * Below this many listings the median is too noisy to publish as a figure.
 * We still report the sample size so the reader knows why there is no number.
 */
export const MIN_LISTINGS_FOR_MEDIAN = 5;

const norm = (s) => String(s || '').toLowerCase().trim();

/**
 * The settlement aggregation joins listings against every settlement polygon in
 * the country, so it is an order of magnitude slower than the općina one (43
 * polygons) — the backend even raises its command timeout to 120 s for it.
 * Sharing a report must not sit there waiting: if the narrow level is slow, we
 * fall through to the district level, which is populated and fast.
 */
const SETTLEMENT_FETCH_TIMEOUT_MS = 8000;
const DEFAULT_FETCH_TIMEOUT_MS = 15000;

async function fetchWithTimeout(url, options, timeoutMs) {
  if (typeof AbortController === 'undefined') return fetch(url, options);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Query string for the area aggregations.
 *
 * `precisions` is the level's AllowedPrecisions. It travels per request because
 * the same endpoint serves different levels: the district level legitimately
 * counts district centroids, the settlement level must not.
 */
function buildStatsQuery(propertyType, precisions) {
  const params = new URLSearchParams();
  if (propertyType) params.set('propertyType', propertyType);
  if (Array.isArray(precisions) && precisions.length > 0) {
    params.set('precisions', precisions.join(','));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/** Read a field that may arrive camelCase (System.Text.Json) or PascalCase. */
function field(obj, name) {
  if (!obj) return null;
  const camel = name.charAt(0).toLowerCase() + name.slice(1);
  return obj[camel] ?? obj[name] ?? null;
}

/**
 * Numeric field, or null when absent.
 *
 * Do NOT use bare `Number(field(...))`: a missing field reads as null and
 * `Number(null)` is 0 — a perfectly finite number. That made an older API
 * response (no MedianPricePerM2) render as "0 €/m²" while still claiming to be
 * a median. Anything non-positive is treated as absent; there is no such thing
 * as a 0 €/m² asking price.
 */
function numField(obj, name) {
  const raw = field(obj, name);
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Fetch settlement-level market stats and pick the row matching `settlementName`.
 * @returns {{primary: object|null, all: Array}|null}
 */
export async function fetchMarketStatsBySettlement(
  settlementName,
  propertyType,
  authHeaders = apiAuthHeaders(),
  precisions = null
) {
  const target = norm(settlementName);
  if (!target) return null;
  try {
    const qs = buildStatsQuery(propertyType, precisions);
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/MarketPrice/stats-by-settlement${qs}`,
      { headers: authHeaders },
      SETTLEMENT_FETCH_TIMEOUT_MS
    );
    if (!res.ok) return null;
    const all = await res.json();
    if (!Array.isArray(all) || all.length === 0) return null;
    // Exact match first; substring fallback handles "Špansko - jug" vs "Špansko jug".
    const primary =
      all.find((s) => norm(field(s, 'SettlementName')) === target) ||
      all.find((s) => {
        const n = norm(field(s, 'SettlementName'));
        return n && (n.includes(target) || target.includes(n));
      });
    return { primary: primary || null, all };
  } catch {
    return null;
  }
}

/**
 * Fetch district / municipality stats and pick the row matching any of
 * `targetNames`. The općina layer stores three name variants — `naziv`,
 * `zaLabele` ("Grad Zaprešić", "Općina Bistra") and `jmsIme` (Zagreb city
 * districts) — so all three are matched.
 */
export async function fetchMarketStatsByOpcina(
  targetNames,
  propertyType,
  authHeaders = apiAuthHeaders(),
  precisions = null
) {
  const targets = (targetNames || []).map(norm).filter(Boolean);
  if (targets.length === 0) return null;
  try {
    const qs = buildStatsQuery(propertyType, precisions);
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/MarketPrice/stats-by-opcina${qs}`,
      { headers: authHeaders },
      DEFAULT_FETCH_TIMEOUT_MS
    );
    if (!res.ok) return null;
    const all = await res.json();
    if (!Array.isArray(all) || all.length === 0) return null;
    const candidates = (o) =>
      [field(o, 'Naziv'), field(o, 'ZaLabele'), field(o, 'JmsIme')].map(norm).filter(Boolean);
    for (const t of targets) {
      const exact = all.find((o) => candidates(o).some((c) => c === t));
      if (exact) return { primary: exact, all };
    }
    for (const t of targets) {
      const partial = all.find((o) => candidates(o).some((c) => c.includes(t) || t.includes(c)));
      if (partial) return { primary: partial, all };
    }
    return { primary: null, all };
  } catch {
    return null;
  }
}

/** Whole-dataset aggregate — widest fallback. */
export async function fetchMarketStatsOverall(propertyType, authHeaders = apiAuthHeaders()) {
  try {
    const qs = propertyType ? `?propertyType=${encodeURIComponent(propertyType)}` : '';
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/MarketPrice/stats-overall${qs}`,
      { headers: authHeaders },
      DEFAULT_FETCH_TIMEOUT_MS
    );
    if (!res.ok) return null;
    const row = await res.json();
    return row && Number(field(row, 'ListingCount')) > 0 ? row : null;
  } catch {
    return null;
  }
}

/**
 * The fallback chain as it behaved before it became configurable. Used when the
 * API cannot supply one — never return an empty chain, that would drop the
 * price section with no explanation.
 */
const FALLBACK_LEVELS = [
  { levelKey: 'settlement', sortOrder: 1, displayLabel: 'naselje',
    minListings: MIN_LISTINGS_FOR_MEDIAN, allowedPrecisions: ['exact', 'street'] },
  { levelKey: 'district', sortOrder: 2, displayLabel: 'gradska četvrt / općina',
    minListings: MIN_LISTINGS_FOR_MEDIAN, allowedPrecisions: ['exact', 'street', 'district', 'unknown'] },
  { levelKey: 'overall', sortOrder: 3, displayLabel: 'šire područje',
    minListings: MIN_LISTINGS_FOR_MEDIAN, allowedPrecisions: ['exact', 'street', 'district', 'city', 'unknown'] },
];

/** Configured chain from `MarketPriceLevels`, ordered, enabled only. */
export async function fetchMarketPriceLevels(authHeaders = apiAuthHeaders()) {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/MarketPrice/levels`,
      { headers: authHeaders },
      DEFAULT_FETCH_TIMEOUT_MS
    );
    if (!res.ok) return FALLBACK_LEVELS;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return FALLBACK_LEVELS;
    return rows
      .map((r) => ({
        levelKey: String(field(r, 'LevelKey') || ''),
        sortOrder: Number(field(r, 'SortOrder')) || 0,
        displayLabel: String(field(r, 'DisplayLabel') || ''),
        minListings: Number(field(r, 'MinListings')) || MIN_LISTINGS_FOR_MEDIAN,
        allowedPrecisions: Array.isArray(field(r, 'AllowedPrecisions'))
          ? field(r, 'AllowedPrecisions')
          : null,
      }))
      .filter((r) => r.levelKey)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } catch {
    return FALLBACK_LEVELS;
  }
}

/**
 * Resolve the narrowest market area that actually has a usable sample.
 *
 * The chain — which levels, in what order, with what minimum sample and what
 * label — comes from the `MarketPriceLevels` table via /MarketPrice/levels.
 * It is policy that differs per city, so it is configuration, not code. Adding
 * a genuinely NEW kind of level still needs code (a fetcher below); reordering,
 * disabling or re-thresholding an existing one does not.
 *
 * Note on levels: "općina" and "gradska četvrt" are ONE level. Both live in
 * Admin_opcine and exactly one of them contains any given address, so they
 * cannot fall back to one another.
 *
 * The report must always print which level a number describes — an unqualified
 * city-wide median reads as if it described the street.
 *
 * @returns {{row: object, scope: string, areaLabel: string, scopeLabel: string}|null}
 */
export async function resolveMarketContext({
  settlementName,
  cityDistrict,
  city,
  propertyType,
  authHeaders = apiAuthHeaders(),
  levels = null,
} = {}) {
  const chain = levels || (await fetchMarketPriceLevels(authHeaders));

  /**
   * A level qualifies only if it can actually PRODUCE a figure, not merely if
   * it has rows.
   *
   * Checking the count alone was a flaw: a level with 10 listings but no
   * computable median (all PricePerM2 null, or an older API that omits the
   * field) would win the chain and then render nothing — the report stopped at
   * that level and never fell through to one that had a real number.
   */
  const enough = (row, min) => {
    if (!row) return false;
    if (Number(field(row, 'ListingCount')) < (min || MIN_LISTINGS_FOR_MEDIAN)) return false;
    // Same rule buildMarketSnapshot applies: median preferred, mean acceptable.
    return numField(row, 'MedianPricePerM2') !== null || numField(row, 'AvgPricePerM2') !== null;
  };

  for (const level of chain) {
    if (level.levelKey === 'settlement') {
      if (!settlementName) continue;
      const s = await fetchMarketStatsBySettlement(
        settlementName, propertyType, authHeaders, level.allowedPrecisions);
      if (enough(s?.primary, level.minListings)) {
        return {
          row: s.primary,
          scope: 'settlement',
          scopeLabel: level.displayLabel,
          areaLabel: field(s.primary, 'SettlementName') || settlementName,
        };
      }
      continue;
    }

    if (level.levelKey === 'district') {
      const targets = [cityDistrict, settlementName, city].filter(Boolean);
      const d = await fetchMarketStatsByOpcina(
        targets, propertyType, authHeaders, level.allowedPrecisions);
      if (enough(d?.primary, level.minListings)) {
        return {
          row: d.primary,
          scope: 'district',
          scopeLabel: level.displayLabel,
          areaLabel:
            field(d.primary, 'Naziv') ||
            field(d.primary, 'JmsIme') ||
            field(d.primary, 'ZaLabele') ||
            cityDistrict,
        };
      }
      continue;
    }

    if (level.levelKey === 'overall') {
      const overall = await fetchMarketStatsOverall(propertyType, authHeaders);
      if (enough(overall, level.minListings)) {
        return {
          row: overall,
          scope: 'overall',
          scopeLabel: level.displayLabel,
          areaLabel: city || 'šire područje',
        };
      }
      continue;
    }

    // Unknown key from configuration — skip rather than crash. Someone added a
    // level the frontend has no fetcher for; the chain still works.
    console.warn(`[market] unknown price level "${level.levelKey}" — skipped`);
  }

  return null;
}

function formatDateHr(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}.`;
}

function formatEurPerM2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  // Round to whole euros: "4.074,63 €/m²" is false precision on an average of
  // asking prices, and reviewers read the decimals as overclaiming.
  return `${Math.round(n).toLocaleString('hr-HR')} €/m²`;
}

/**
 * Turn one settlement stats row into the snapshot's market block.
 *
 * @param {object|null} row      Row from stats-by-settlement.
 * @param {object} opts
 * @param {string} opts.propertyType
 * @param {string} [opts.areaLabel] Name shown to the reader (settlement / district).
 * @returns {object|null}
 */
export function buildMarketSnapshot(
  row,
  { propertyType, areaLabel, scope = 'settlement', scopeLabel: configuredLabel } = {}
) {
  if (!row) return null;

  // Naming the level is not decoration. A city-wide median presented without
  // qualification reads as if it described the street, and that is precisely
  // the kind of overclaim that makes an agent distrust the whole document.
  //
  // The label comes from configuration (MarketPriceLevels.DisplayLabel) so an
  // operator can rename a level without a deploy; the map below is only the
  // fallback for callers that pass no label.
  const SCOPE_LABEL = {
    settlement: 'naselje',
    district: 'gradska četvrt / općina',
    overall: 'šire područje',
  };
  const scopeLabel = configuredLabel || SCOPE_LABEL[scope] || SCOPE_LABEL.settlement;

  const listingCount = Number(field(row, 'ListingCount')) || 0;
  const median = numField(row, 'MedianPricePerM2');
  const mean = numField(row, 'AvgPricePerM2');
  const p25 = numField(row, 'P25PricePerM2');
  const p75 = numField(row, 'P75PricePerM2');
  const from = formatDateHr(field(row, 'FirstListingDate'));
  const to = formatDateHr(field(row, 'LastListingDate'));

  // Median is what we want to quote. But `MedianPricePerM2` only exists on a
  // backend carrying the percentile change — against an older API the field is
  // simply absent, and requiring it made the whole price section vanish with no
  // explanation. Fall back to the mean rather than showing nothing, and SAY it
  // is a mean: quietly passing an average off as a median is precisely the kind
  // of overclaim that costs the document its credibility.
  const hasEnoughSample = listingCount >= MIN_LISTINGS_FOR_MEDIAN;
  const usingMedian = median !== null;
  const centralValue = usingMedian ? median : mean;
  const hasMedian = hasEnoughSample && centralValue !== null;
  const statLabel = usingMedian ? 'medijan' : 'prosjek';
  const typeLabel =
    PROPERTY_TYPES.find((t) => t.value === propertyType)?.label || propertyType || '—';

  const period = from && to ? (from === to ? from : `${from} – ${to}`) : null;

  return {
    areaLabel: areaLabel || field(row, 'SettlementName') || field(row, 'Naziv') || '—',
    scope,
    scopeLabel,
    propertyType: propertyType || null,
    propertyTypeLabel: typeLabel,
    listingCount,
    hasMedian,
    /** Central value actually quoted — median when available, otherwise mean. */
    statLabel,
    isMedian: usingMedian,
    medianPricePerM2: hasMedian ? Math.round(centralValue) : null,
    medianPricePerM2Formatted: hasMedian ? formatEurPerM2(centralValue) : null,
    rangePricePerM2:
      hasMedian && p25 !== null && p75 !== null
        ? { p25: Math.round(p25), p75: Math.round(p75) }
        : null,
    rangeFormatted:
      hasMedian && p25 !== null && p75 !== null
        ? `${Math.round(p25).toLocaleString('hr-HR')} – ${Math.round(p75).toLocaleString('hr-HR')} €/m²`
        : null,
    period,
    priceBasis: 'tražene cijene iz oglasa',
    // `period` already ends with "." (Croatian date format), so sentences that
    // end on it must not add a second one.
    note: hasMedian
      ? `${statLabel.charAt(0).toUpperCase() + statLabel.slice(1)} tražene cijene za ${typeLabel.toLowerCase()} — ${areaLabel || field(row, 'SettlementName') || field(row, 'Naziv')} (${scopeLabel}). ` +
        `Uzorak: ${listingCount} ${listingCount === 1 ? 'oglas' : 'oglasa'}` +
        (period ? `, razdoblje ${period}` : '.') +
        ' Riječ je o traženim, ne ostvarenim cijenama.' +
        (scope === 'overall'
          ? ' Za samu lokaciju nema dovoljno oglasa, pa je prikazan medijan šireg područja — koristiti kao okvirnu orijentaciju, ne kao procjenu ove nekretnine.'
          /* Uvijek, ne samo za šire područje: i medijan četvrti je tržišni
             KONTEKST, a ne procjena vrijednosti konkretnog stana. */
          : ' Podatak opisuje tržišni kontekst područja i nije procjena vrijednosti ove nekretnine.')
      : `Za ovo područje raspolažemo s ${listingCount} ${listingCount === 1 ? 'oglasom' : 'oglasa'}` +
        (period ? ` (${period})` : '') +
        `, što je premalo za pouzdanu procjenu (prag: ${MIN_LISTINGS_FOR_MEDIAN}). Cijena nije iskazana.`,
  };
}
