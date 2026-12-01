/**
 * Shared visual + score-band tokens used by every report surface (DOCX, PDF,
 * SharedReport HTML). Single source of truth so a brand refresh touches one
 * file. Hex strings are 6 chars without `#` because the docx library expects
 * them in that form; CSS / jsPDF callers can prepend `#` themselves.
 *
 * For per-agency white-labeling later, accept an `agencyTheme` object and
 * spread it over BRAND at runtime — keep the keys identical.
 */
/**
 * Font Word izvještaja — JEDNA konstanta za cijeli dokument.
 *
 * Tahoma je izbor vlasnika izvještaja: svaku je ručno sređenu verziju
 * (pitch za developera) prebacivao iz Ariala u Tahomu. Word je ne ugrađuje,
 * nego koristi onu instaliranu — Tahoma je na svakom Windowsu, a LibreOffice
 * je bez nje zamijeni sličnim sans fontom.
 *
 * PDF NE dijeli ovu konstantu: jsPDF mora font UGRADITI, a Tahoma se bez
 * licence ne smije ugrađivati. PDF ostaje na Noto Sansu (`pdfUnicodeFont.js`).
 */
export const DOCX_FONT = 'Tahoma';

export const BRAND = {
  primary: '667EEA',          // DreamDwell blue (matches CustomLogin gradient)
  primaryDark: '4F46E5',      // for headings — heavier weight than primary
  accent: '764BA2',           // gradient end (purple) — sparingly
  textHeading: '0F172A',      // slate-900
  textBody: '1F2937',         // slate-800
  textMuted: '64748B',        // slate-500
  divider: 'E2E8F0',          // slate-200
  zebra: 'F8FAFC',            // slate-50
  pdfNavy: '1E3A8A',          // pdf headings + table headers (30,58,138)
  pdfZebra: 'F5F7FA',         // pdf alternate rows (245,247,250)
  // DOCX renders with pdfNavy/pdfZebra above so Word looks like the PDF;
  // the screen (scoreScale.js) keeps its own CSS palette.
  // Score band colours — match the CTA legend across the app.
  scoreGood: '15803D',        // green-700  (>= 7)
  scoreOk: 'D97706',          // amber-600  (>= 4)
  scorePoor: 'DC2626',        // red-600    (< 4)
};

/**
 * The PDF's print look, as hex, so the Word file can reproduce it. The PDF
 * generator writes the same values as inline RGB arrays (jsPDF API); the
 * comment beside each key names the array it mirrors. Change both together.
 */
export const PDF_LOOK = {
  tableText: '1E1E1E',        // body cells   [30,30,30]
  tableBorder: 'DCDCDC',      // grid lines   [220,220,220]
  caption: '646464',          // hints        [100,100,100]
  noData: '787878',           // "nema …"     [120,120,120]
  coverLabel: '3C3C3C',       // cover labels [60,60,60]
  coverSummary: '505050',     // cover text   [80,80,80]
  disclaimer: '5A5A5A',       // cover fine print [90,90,90]
  barTrack: 'F0F0F0',         // score bar background [240,240,240]
  footer: 'A0A0A0',           // footer text  [160,160,160]
  // Table header fills the PDF uses per table (headerColor).
  headBlue: '3B82F6',         // coverage, education, commute [59,130,246]
  headGreen: '228B22',        // greenery     [34,139,34]
  headSlate: '64748B',        // zones        [100,116,139]
  headRed: 'B43C3C',          // risks        [180,60,60]
  headAmber: 'F59E0B',        // solar        [245,158,11]
  headGrey: '94A3B8',         // info-layer attributes [148,163,184]
  // Coloured list titles in section 4.
  listGood: '16A34A',         // Prednosti / Snage / Idealna za [22,163,74]
  listBad: 'DC2626',          // Nedostaci / Slabosti           [220,38,38]
  listInfo: '2563EB',         // Prilike                        [37,99,235]
  listWarn: 'B45309',         // Prijetnje                      [180,83,9]
  listBody: '3C3C3C',         // bullet text                    [60,60,60]
  aiTitle: '92400E',          // AI tumačenje title             [146,64,14]
};

/**
 * Boje grafikona (`utils/reportCharts.js`) — iste u Wordu, PDF-u i na webu.
 *
 * Dodijeljene po ULOZI, ne po redoslijedu: auto je narančast kao izokrona auta
 * na karti, a pješačke minute su plava ljestvica kao pješačka izokrona
 * (svjetlije = dalje, 15 → 10 → 5 min). Auto/javni prijevoz su provjereni na
 * razlikovanje i pri sljepoći za boje (dataviz validator, bijela podloga).
 * Zelenoplava je ispod 3:1 kontrasta prema bijelom, pa svaka traka nosi
 * ispisanu vrijednost — boja nikad ne nosi podatak sama.
 */
export const CHART = {
  walkReach: ['86B6EF', '3987E5', '1C5CAB'], // najširi → najuži stupac dosega
  car: 'EB6834',
  transit: '1BAF7A',
  sun: 'F59E0B',
  priceBand: '86B6EF',
  priceMid: '1E3A8A',
  track: 'F0F0F0',
  text: '282828',
  muted: '646464',
};

/** Score-bar fill, PDF `drawScoreBar` palette (≥7 / ≥4 / below). */
export function scoreBarColor(scoreOutOfTen) {
  const s = Number(scoreOutOfTen) || 0;
  if (s >= 7) return '228B22';
  if (s >= 4) return 'CA8A04';
  return 'DC2626';
}

/**
 * Map a 0–10 score to a brand colour. Returns BRAND.textMuted for null/NaN
 * so callers can pass a missing score without an explicit guard.
 */
export function scoreColor(scoreOutOfTen) {
  if (scoreOutOfTen == null || !Number.isFinite(Number(scoreOutOfTen))) {
    return BRAND.textMuted;
  }
  const s = Number(scoreOutOfTen);
  if (s >= 7) return BRAND.scoreGood;
  if (s >= 4) return BRAND.scoreOk;
  return BRAND.scorePoor;
}

/**
 * Croatian verbal label for a 0–10 score. Used in narrative sentences
 * ("Lokacija ostvaruje vrlo visoku ukupnu ocjenu...") so each surface
 * picks the same wording.
 */
export function scoreBandLabel(scoreOutOfTen) {
  if (scoreOutOfTen == null || !Number.isFinite(Number(scoreOutOfTen))) return null;
  const s = Number(scoreOutOfTen);
  if (s >= 8) return 'vrlo visoku';
  if (s >= 6.5) return 'dobru';
  if (s >= 4.5) return 'prosječnu';
  return 'nižu';
}

/**
 * Format a 0..10 score with at most one decimal. Integers render as "9",
 * fractional as "9.1". Returns null for invalid input — caller decides
 * how to display "no data".
 */
export function formatScore(scoreOutOfTen) {
  if (scoreOutOfTen == null || !Number.isFinite(Number(scoreOutOfTen))) return null;
  const s = Math.round(Number(scoreOutOfTen) * 10) / 10;
  return Number.isInteger(s) ? String(s) : s.toFixed(1);
}
