/**
 * Comparison blocks shared by DOCX, PDF and the web report.
 *
 * WHY THIS MODULE EXISTS
 * ──────────────────────
 * There are two unrelated things in this codebase both called "usporedba", and
 * conflating them is how they drifted:
 *
 *   1. CONTEXT COMPARE — this one location measured against a typical city
 *      location, on three coarse dimensions. Lived only inside the DOCX
 *      generator (block 10.5) as inline arithmetic.
 *
 *   2. LOCATION COMPARE — up to three separately analysed locations (A / B / C)
 *      side by side. The PDF renders it as section 10. The DOCX *accepts*
 *      `compareA/B/C` as props and then never reads them — the data arrives and
 *      is silently dropped. The web report has no notion of it at all.
 *
 * Both are now pure functions over data the report model already holds, so the
 * three renderers can only differ in looks, not in content.
 *
 * `buildCommuteCompareRows` also moves here. It used to live in
 * `detailsPdfGenerator` and be imported by `detailsDocxGenerator` — one
 * renderer reaching into another for shared logic, which is exactly the coupling
 * this module removes. The PDF re-exports it so existing imports keep working.
 */

import { getScoreCategoryDisplayName } from './categoryLabel';
import { decHr } from './hrFormat';

// ─────────────────────────────────────────────────────────────────────────────
// 1. Context compare — this location vs a typical city location
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dimensions are deliberately coarse. Their point is to say "shops are fine,
 * greenery is thin" in one glance, not to add a second scoring system next to
 * the real one.
 *
 * Labels must not collide with headline category names (see reportContent.js),
 * otherwise the reader sees "Trgovine" scored twice with two different numbers.
 */
export const CONTEXT_DIMENSIONS = [
  {
    key: 'amenities',
    label: 'Trgovine i usluge',
    threshold: 6,
    sources: ['shop', 'restaurant', 'health'],
  },
  {
    key: 'infrastructure',
    label: 'Javna infrastruktura',
    threshold: 6,
    sources: ['transport', 'education', 'health'],
  },
  {
    key: 'greenery',
    // Coverage-derived, so it sits on a gentler scale than the POI dimensions.
    label: 'Zelenilo i priroda',
    threshold: 5,
    sources: ['green'],
  },
];

/** Above / in line with / below average — or an honest "no data". */
export function compareVerdict(value, threshold = 6) {
  if (value == null || !Number.isFinite(Number(value))) {
    return { key: 'missing', text: 'nedostaje podataka' };
  }
  const v = Number(value);
  if (v >= threshold + 1) return { key: 'above', text: 'iznad prosjeka' };
  if (v >= threshold) return { key: 'inline', text: 'u skladu s prosjekom' };
  return { key: 'below', text: 'ispod prosjeka' };
}

const mean = (values) => {
  const nums = (values || []).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
};

/**
 * @param {object} parts  Pre-computed per-theme averages the model already has:
 *                        { shopScore, restaurantScore, healthScore,
 *                          transportScore, educationScore, parkScore,
 *                          greenCoveragePercent }
 */
export function buildContextCompare(parts = {}) {
  const {
    shopScore, restaurantScore, healthScore,
    transportScore, educationScore, parkScore,
    greenCoveragePercent,
  } = parts;

  // 20 % coverage reads as a perfect 10 — above that, more greenery stops
  // meaningfully changing how the location feels day to day.
  const greenSentiment = greenCoveragePercent != null && Number.isFinite(Number(greenCoveragePercent))
    ? Math.min(10, Number(greenCoveragePercent) / 2)
    : parkScore ?? null;

  const values = {
    amenities: mean([shopScore, restaurantScore, healthScore]),
    infrastructure: mean([transportScore, educationScore, healthScore]),
    greenery: greenSentiment,
  };

  const dimensions = CONTEXT_DIMENSIONS.map((d) => {
    const value = values[d.key];
    const verdict = compareVerdict(value, d.threshold);
    return {
      key: d.key,
      label: d.label,
      value: value != null ? Math.round(value * 10) / 10 : null,
      verdict: verdict.key,
      verdictText: verdict.text,
      text: `${d.label}: ${verdict.text}`,
    };
  });

  return {
    intro: 'U odnosu na prosječnu gradsku lokaciju:',
    dimensions,
    hasAnyData: dimensions.some((d) => d.verdict !== 'missing'),
  };
}

/**
 * Closing sentence of the conclusion. Was inline in the DOCX only, so the two
 * other formats ended section 4 mid-thought.
 *
 * Used to be one of three fixed strings — every location scoring ≥ 7 read
 * identically. Now it takes the score tier and folds in whichever holistic
 * signals actually apply (transit, greenery, walkability, risk, market sample),
 * so two addresses in the same band no longer share one sentence. Deterministic:
 * variety comes from the inputs, never from randomness (a shared snapshot must
 * render the same way every time).
 *
 * The specific top-strength callout lives in the verdict highlight, not here, so
 * this sentence never repeats it.
 */
export function buildClosingSummary(totalScore, ctx = {}) {
  if (totalScore === null || totalScore === undefined || totalScore === '') return null;
  const score = Number(totalScore);
  if (!Number.isFinite(score)) return null;

  const {
    walkSatisfied = null,
    walkTotal = null,
    hasElevatedRisk = false,
    greenStrong = false,
    transportStrong = false,
    hasMarketSample = false,
  } = ctx;

  let base;
  if (score >= 7) {
    base = 'Riječ je o lokaciji povoljnoj za urbani način života i investiciju u nekretninu za dugoročni ili kratkoročni najam.';
  } else if (score >= 5) {
    base = 'Riječ je o uravnoteženoj lokaciji s dobrom svakodnevnom funkcionalnošću, uz prostor za poboljšanje u pojedinim dimenzijama.';
  } else {
    base = 'Riječ je o lokaciji specifičnog profila — preporučuje se procjena prema individualnim prioritetima i kriterijima kupca.';
  }

  const clauses = [];
  if (transportStrong) clauses.push('izrazito dobra povezanost javnim prijevozom');
  if (greenStrong) clauses.push('bogatije zelenilo od prosjeka');
  if (walkTotal != null && walkSatisfied === walkTotal) clauses.push('sve dnevne potrebe u pješačkom dohvatu');
  if (hasElevatedRisk) clauses.push('prisutni okolišni rizici koje treba vagati uz ostale prednosti');

  if (clauses.length > 0) {
    return `${base} Po rezultatima analize ističe se: ${clauses.join('; ')}.`;
  }
  if (!hasMarketSample) {
    return `${base} Tržišnu procjenu uže mikrolokacije još nosi šire područje — uzorak oglasa za četvrt postupno raste.`;
  }
  return base;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Location compare — A / B / C
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Align commute destinations across up to three locations by label, so each row
 * is one destination and each column one location. Destinations present for
 * only some locations still get a row, with `null` where there is no data —
 * dropping them would quietly hide the difference the table exists to show.
 */
export function buildCommuteCompareRows(aJobs = [], bJobs = [], cJobs = []) {
  const byLabel = new Map();
  const put = (jobs, slot) => {
    (jobs || []).forEach((job) => {
      if (!job || !job.label) return;
      if (!byLabel.has(job.label)) {
        byLabel.set(job.label, { label: job.label, a: null, b: null, c: null });
      }
      byLabel.get(job.label)[slot] = job;
    });
  };
  put(aJobs, 'a');
  put(bJobs, 'b');
  put(cJobs, 'c');
  return Array.from(byLabel.values());
}

/**
 * Turn compareA/B/C snapshots into a render-ready table model.
 *
 * Returns `null` when there is nothing to compare, so renderers can skip the
 * whole section with one check instead of each inventing its own emptiness rule
 * (the reason the PDF showed a one-column "comparison" of a single location).
 *
 * @returns {null|{entries, indicatorHeaders, indicatorRows, commuteHeaders, commuteRows, hasCommute}}
 */
export function buildLocationCompare({ compareA, compareB, compareC, formatMinutes } = {}) {
  const entries = [
    { label: 'A', data: compareA },
    { label: 'B', data: compareB },
    { label: 'C', data: compareC },
  ].filter((e) => e.data);

  // One location is not a comparison.
  if (entries.length < 2) return null;

  const fmt = typeof formatMinutes === 'function'
    ? formatMinutes
    : (m) => (m == null ? '-' : `${Math.round(m)} min`);

  const indicatorHeaders = ['Pokazatelj', ...entries.map((e) => `Lokacija ${e.label}`)];

  const rows = [
    ['Adresa', ...entries.map((e) => e.data.address || '-')],
  ];

  // The headline number, but only when someone actually has one. Rendering
  // "Ukupna ocjena: - / -" for callers that never compute scores would put an
  // empty row at the top of every PDF comparison — so the row appears only if
  // at least one location can fill it.
  if (entries.some((e) => Number.isFinite(Number(e.data.totalScore)))) {
    rows.push(['Ukupna ocjena', ...entries.map((e) => {
      const n = Number(e.data.totalScore);
      return Number.isFinite(n) ? `${decHr(n)} / 10` : '-';
    })]);
  }

  rows.push(['Ukupno sadržaja', ...entries.map((e) => (e.data.totalItems ?? '-').toString())]);

  // Union of categories, in first-seen order — a category present at B but not
  // at A must still appear, otherwise A silently defines the comparison.
  const catOrder = [];
  entries.forEach((e) => {
    (e.data.topCategories || []).forEach((c) => {
      if (c && c.category && !catOrder.includes(c.category)) catOrder.push(c.category);
    });
  });
  catOrder.forEach((cat) => {
    rows.push([
      getScoreCategoryDisplayName({ categoryName: cat }) || cat,
      ...entries.map((e) => {
        const hit = (e.data.topCategories || []).find((c) => c.category === cat);
        return hit ? String(hit.count) : '-';
      }),
    ]);
  });

  const commuteRowsRaw = buildCommuteCompareRows(
    compareA?.commuteJobs || [],
    compareB?.commuteJobs || [],
    compareC?.commuteJobs || []
  );

  const commuteHeaders = ['Odredište', ...entries.flatMap((e) => [`${e.label} — Auto`, `${e.label} — Pješice`])];
  const commuteRows = commuteRowsRaw.map((row) => [
    row.label,
    ...entries.flatMap((e) => {
      const d = row[e.label.toLowerCase()];
      return [
        d?.carTimeMin != null ? fmt(d.carTimeMin) : '-',
        d?.walkTimeMin != null ? fmt(d.walkTimeMin) : '-',
      ];
    }),
  ]);

  return {
    entries: entries.map((e) => ({ label: e.label, address: e.data.address || null })),
    indicatorHeaders,
    indicatorRows: rows,
    commuteHeaders,
    commuteRows,
    hasCommute: commuteRows.length > 0,
  };
}
