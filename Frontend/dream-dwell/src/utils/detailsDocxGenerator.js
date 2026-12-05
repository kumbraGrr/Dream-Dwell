/**
 * DOCX izvještaj — isti ulaz kao PDF (generateDetailsPdf), paralelna struktura sekcija.
 */

import * as turf from '@turf/turf';
import { formatStreetLabel } from './addressLabel';
import { BRAND, PDF_LOOK, CHART, DOCX_FONT, scoreColor, scoreBarColor } from './reportTheme';
import { decHr, pctHr, scoreHr, distanceHr } from './hrFormat';
import {
  walkReachChart, cityConnectionsChart, marketRangeChart, solarMonthlyChart,
} from './reportCharts';
import html2canvas from 'html2canvas';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  HeadingLevel,
  ImageRun,
  AlignmentType,
  PageNumber,
  Footer,
  ShadingType,
  BorderStyle,
  Tab,
  TabStopType,
  TableLayoutType,
  HeightRule,
  VerticalAlign,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
  TextWrappingType,
} from 'docx';
import { saveAs } from 'file-saver';

import { formatScoreCategoryMetaHr } from './locationScoreFormat';
import {
  categoryShowsNegativeImpact,
  negativeCategoryIsAConcern,
  riskLevelFromNegativeScore,
  hiddenInReport,
} from './scoreCategoryFlags';
import { getConfigurableColumnPairs } from './configurableColumns';
import {
  getCategoryDisplayName,
  getScoreCategoryDisplayName,
} from './categoryLabel';
import { categoryEntryLooksEducational, categoryEntryLooksTransport } from './categoryKeywordMatch';
/* Pješačka dostupnost (1.4) se ne broji ovdje — čita se iz modela. */
import { buildWalkReachTable } from './walkReachTable';
import { selectGreenCoverage } from './polygonCoverage';
import { zoneLabelFor, preferredPercentile } from './zoneLabels';
import { computeNearestEssentials, computeWalkability, WALKABILITY_ESSENTIALS } from './walkability';
import {
  solarSectionTitle, solarHeadline, solarMonthlyRows, solarNotes,
  solarFacadeRows, solarFacadeSpreadNote, SOLAR_FACADE_COLUMNS,
} from './solarReport';
import {
  buildWalkabilityVerdict,
  computeLifestyleProfiles as computeLifestyleProfilesShared,
  selectPros,
} from './reportConclusion';
import {
  buildEducationBuckets,
  formatEducationMissingNote,
  formatEducationNearest,
  EDU_RADIUS_KM,
} from './educationBuckets';
import {
  CRIME_UNIT_VERIFIED,
  extractCrimeFromPoliceAreas,
  extractEarthquakeIntensity,
  findSettlementPolygon,
  buildCoverSummary,
} from './reportContent';
import {
  computeVerdictKey,
  primaryZonePercentile,
} from './scoreInterpretationPdf';
import {
  ZAGREB_SKB_TRANSPORT_ORDER,
  ZAGREB_SKB_TRANSPORT_LABELS_HR,
  ZAGREB_SKB_TIME_SLOT_VALUES,
  ZAGREB_SKB_NOISE_TITLE_HR,
} from '../components/map/MapConstants';
/* Jedan zapis razine buke (A7.2) — ista ćelija u svakom rendereru, s hrvatskim
   zarezom i bez prisilne decimale koju razred iz izvora ne nosi. */
import { formatSkbDbCell } from './wmsSkbFormat';
import { PLANNED_PROJECTS_TITLE, PLANNED_PROJECTS_NOTE } from './plannedProjects';
import API_BASE_URL from '../config/api';
/* Sekcija 2 i centar čitaju se iz modela; ovdje samo oblik minuta i izbor centra. */
import { formatTravelMinutes as formatMinutes, centerConnection } from './cityConnections';
import { buildLocationExpertComment, formatTopPercentile } from './locationExpertComment';
import { renderReportMapImages, isochroneLegend } from './reportMapImages';

// =============================================================================
// Brand tokeni i ljestvica boje ocjene žive u `utils/reportTheme.js` — ovdje
// je stajala doslovna kopija oba (isti hexovi, isti pragovi). Dvije kopije
// znače da brand refresh ili pomak praga uhvati jedan dokument, a drugi ne.
// Hex je i dalje 6 znakova BEZ `#` jer docx biblioteka tako traži; zato ovo
// NIJE isti modul kao `components/report/scoreScale.js`, koji služi ekranu i
// piše CSS boje s `#`.
// =============================================================================

/* Odredišta sekcije 2 žive u `reportContent.ZAGREB_DESTINATIONS`, a dohvaća ih
   `cityConnections.js` u modelu. Ovdje je stajala privatna kopija popisa. */

// avgScoreByKeywords / coverageByKeywords removed: the conclusion section now
// reads the model (utils/reportConclusion.js), which does the same matching
// once for all three formats — and with diacritic-aware category metadata,
// which the local copy here did not have.

// Walkability essentials + computeWalkability now live in ./walkability (single
// source of truth, covered by walkability.test.js).

/* Podudaranje kategorija s esencijalima živi u `./walkability`
   (`essentialMatchesEntry`, `ESSENTIAL_SEMANTIC_TAGS`). Ovdje je stajala
   privatna kopija s vlastitim popisom oznaka, pa je isti dokument u 1.3
   nalazio park na 39 m, a u 4.4 tvrdio da parka nema. */

/**
 * Five lifestyle profiles and which category keywords feed them, with weights
 * that sum to 100. These are weighted averages over `scores` entries that match
 * the keyword list. A profile only ranks if at least 2 of its category groups
 * actually have score data — prevents fake "perfect match" when most categories
 * are missing from the analysis.
 */
// LIFESTYLE_PROFILES now lives in utils/reportConclusion.js.

/**
 * Compute weighted lifestyle profile scores from category scores. Only counts
 * groups where at least one category actually scored — keeps profiles honest
 * when most of the analysis data is missing.
 */
const computeLifestyleProfiles = computeLifestyleProfilesShared;

function safeFilenamePart(street) {
  if (!street) return 'lokacija';
  return String(street)
    .replace(/[čć]/gi, 'c')
    .replace(/[ž]/gi, 'z')
    .replace(/[š]/gi, 's')
    .replace(/[đ]/gi, 'dj')
    .replace(/[^a-zA-Z0-9\-_ ]/g, '')
    .replace(/\s+/g, '-')
    .substring(0, 50);
}

/*
 * ── Print look: the Word file reproduces the PDF ─────────────────────────────
 * The PDF (detailsPdfGenerator.js) is the reference layout: navy rule ABOVE
 * each section title, 9pt grid tables with a coloured header row and zebra
 * starting on the first body row, horizontal score bars, cover page with the
 * address fields and a boxed score, and a two-line footer with the H3 cell.
 * Measurements below are the PDF's points converted to twips (1pt = 20).
 *
 * Font: the PDF embeds Noto Sans. Word would need the font embedded too
 * (+~0.8 MB per file, and the docx library can only embed the regular
 * weight), so the Word file names an installed font instead — one constant,
 * `DOCX_FONT` in reportTheme.js (Tahoma, owner's choice from the hand-edited
 * pitch report).
 */
const FONT = DOCX_FONT;
const PAGE_W_TWIP = 11906;            // A4 width
const PAGE_MARGIN_TWIP = 800;         // PDF margin = 40pt
const USABLE_TWIP = PAGE_W_TWIP - 2 * PAGE_MARGIN_TWIP;
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = {
  top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
  insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
};
// 1×1 navy pixel, stretched into the bar across the top of the cover.
const NAVY_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQs+oCAAFcAOMdygW+AAAAAElFTkSuQmCC';

/**
 * Paragraph builder with brand-aware styling.
 *
 * opts:
 *   bold, italics             — text run flags
 *   sizePt                    — font size in points (1pt = 2 docx half-points)
 *   color                     — hex without `#` (defaults to body text colour)
 *   afterTwip / beforeTwip    — spacing in twips (default after 120)
 *   lineTwip                  — exact line height in twips
 *   indentLeft / indentRight  — indents in twips
 *   heading                   — HeadingLevel.* (TITLE / HEADING_1-6)
 *   alignment                 — 'left' | 'center' | 'right' | 'justified'
 *   pageBreakBefore           — true → start on a new page
 *   keepNext                  — keep with the next paragraph
 *   border                    — raw docx paragraph border
 */
function para(text, opts = {}) {
  const alignmentMap = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justified: AlignmentType.JUSTIFIED,
  };
  return new Paragraph({
    children: [
      new TextRun({
        text: String(text ?? ''),
        bold: opts.bold,
        italics: opts.italics,
        font: FONT,
        size: opts.sizePt != null ? opts.sizePt * 2 : undefined,
        color: opts.color || (opts.heading ? BRAND.textHeading : BRAND.textBody),
      }),
    ],
    spacing: {
      after: opts.afterTwip ?? 120,
      before: opts.beforeTwip,
      ...(opts.lineTwip ? { line: opts.lineTwip, lineRule: 'exact' } : {}),
    },
    indent:
      opts.indentLeft || opts.indentRight
        ? { left: opts.indentLeft || 0, right: opts.indentRight || 0 }
        : undefined,
    heading: opts.heading,
    keepNext: opts.keepNext === true,
    alignment: opts.alignment ? alignmentMap[opts.alignment] : undefined,
    pageBreakBefore: opts.pageBreakBefore === true,
    border: opts.border,
  });
}

/**
 * H1 section heading, PDF `addSectionTitle`: 2pt navy rule ABOVE the title,
 * 14pt bold navy. Sections 1–4 open a new page; 5 follows on (as in the PDF).
 */
function sectionHeading(text, opts = {}, secKey = null) {
  const newPage = opts.pageBreakBefore !== false;
  const p = new Paragraph({
    heading: HeadingLevel.HEADING_1,
    pageBreakBefore: newPage,
    keepNext: true,
    spacing: { before: newPage ? 0 : 400, after: 240 },
    border: {
      top: { color: BRAND.pdfNavy, space: 12, style: BorderStyle.SINGLE, size: 16 },
    },
    children: [new TextRun({ text, bold: true, font: FONT, size: 28, color: BRAND.pdfNavy })],
  });
  p.__ddSec = { key: secKey, level: 1 };
  return p;
}

/** H2 sub-section heading, PDF `addSubSectionTitle`: 11pt bold navy. */
function subHeading(text, secKey = null) {
  const p = para(text, {
    bold: true,
    sizePt: 11,
    color: BRAND.pdfNavy,
    heading: HeadingLevel.HEADING_2,
    afterTwip: 120,
    beforeTwip: 240,
    keepNext: true,
  });
  p.__ddSec = { key: secKey, level: 2 };
  return p;
}

/**
 * H3 — title of a block inside a sub-section ("Pokrivenost poligonima",
 * "Zelenilo i parkovi"). The PDF prints these as plain 11pt bold black text.
 */
function tertiaryHeading(text, secKey = null) {
  const p = para(text, {
    bold: true,
    sizePt: 11,
    color: '000000',
    heading: HeadingLevel.HEADING_3,
    afterTwip: 100,
    beforeTwip: 160,
    keepNext: true,
  });
  p.__ddSec = { key: secKey, level: 3 };
  return p;
}

/**
 * Report-section filter: svaki heading nosi __ddSec marker {key, level}
 * (key može biti null — samo granica bloka). Kad je markerov key onemogućen,
 * briše se sve do sljedećeg markera ranga <= njegovog. Marker je SAM heading
 * obojen, ne odvojeni sentinel: heading čija je sekcija uključena OSTAJE u
 * dokumentu (bez __ddSec), a `sectionBoundary` markeri se nikad ne ispisuju.
 */
export function applyReportSectionFilter(children, disabledKeys) {
  const disabled = disabledKeys instanceof Set ? disabledKeys : new Set(disabledKeys || []);
  const out = [];
  let skipLevel = null;
  for (const c of children) {
    const marker = c && c.__ddSec ? c.__ddSec : null;
    if (skipLevel != null) {
      if (marker && marker.level <= skipLevel) {
        skipLevel = null; // nastavi obradu ovog markera dolje
      } else {
        continue; // unutar onemogućenog bloka
      }
    }
    if (marker) {
      if (marker.boundaryOnly) continue; // granica se ne ispisuje
      if (marker.key && disabled.has(marker.key)) {
        skipLevel = marker.level;
        continue;
      }
      delete c.__ddSec;
      out.push(c); // heading uključene sekcije ostaje u dokumentu
      continue;
    }
    out.push(c);
  }
  return out;
}

/**
 * Nevidljiva granica bloka: ne ispisuje se, samo prekida preskovanje kad bi
 * "drop do sljedećeg markera ranga <=" pojeo i SIBLING sadržaj koji dijeli
 * roditeljski heading (npr. crime/earthquake L3 ispod 1.5 L2). Bez nje
 * gašenje `noise` briše i kriminal, potres i prostorne planove.
 */
function sectionBoundary(level = 2) {
  const p = para('');
  p.__ddSec = { key: null, level, boundaryOnly: true };
  return p;
}

/**
 * Caption — 9pt grey, for hints / disclaimers / "no data" messages. Upright:
 * the PDF's Noto Sans has no italic cut, so its "italic" hints print upright.
 */
function caption(text, opts = {}) {
  return para(text, {
    sizePt: opts.sizePt ?? 9,
    color: opts.color || PDF_LOOK.caption,
    afterTwip: opts.afterTwip ?? 120,
    beforeTwip: opts.beforeTwip,
    keepNext: opts.keepNext,
  });
}

/** Coloured bold label above a bullet list ("Prednosti:", "Snage"). PDF: 10pt. */
function listTitle(text, color) {
  return para(text, { bold: true, sizePt: 10, color, afterTwip: 60, beforeTwip: 120, keepNext: true });
}

/** Bullet list, PDF `addBulletList`: 10pt, indented 10pt, "•" prefix. */
function bulletParas(items, color = PDF_LOOK.listBody) {
  return (items || []).map((item) =>
    new Paragraph({
      indent: { left: 400, hanging: 200 },
      spacing: { after: 40 },
      children: [new TextRun({ text: `• ${item}`, font: FONT, size: 20, color })],
    })
  );
}

/**
 * Column widths from content, the way autoTable sizes the PDF's columns: each
 * column gets a share of the page width proportional to its longest line
 * (clamped, so one long name cannot starve the numeric columns). Without it
 * every column got the same width and "Dućani i komercijalne građevine" broke
 * over three lines next to a half-empty "5 min" column.
 */
function autoColumnWidths(headers, rows) {
  const CHAR_TWIP = 105;   // ~ one 9pt character
  const PAD_TWIP = 220;    // both cell paddings + a little air
  const text = (v) => String((v && typeof v === 'object' && !Array.isArray(v) ? v.text : v) ?? '—');
  const longestLine = (v) => Math.max(...text(v).split('\n').map((l) => l.length));
  const longestWord = (v) => Math.max(...text(v).split(/\s+/).map((w) => w.length));
  const cols = headers.map((h, i) => {
    const bodyMax = Math.max(0, ...rows.map((r) => longestLine(r[i])));
    const bodyWord = Math.max(0, ...rows.map((r) => longestWord(r[i])));
    return {
      // Never narrower than the longest single word (header or body) — a
      // word that cannot fit breaks mid-word ("Ocjen/a").
      min: Math.max(longestWord(h), Math.min(bodyWord, 14)) * CHAR_TWIP + PAD_TWIP,
      // Share of the rest follows the longest line; header text may wrap, so
      // it counts for half.
      weight: Math.min(45, Math.max(4, bodyMax, Math.ceil(text(h).length / 2))),
    };
  });
  const sumW = cols.reduce((a, c) => a + c.weight, 0);
  let widths = cols.map((c) => Math.max(c.min, (c.weight / sumW) * USABLE_TWIP));
  // Too wide after raising the minimums → take the excess from the columns
  // that are above their minimum, in proportion to their slack.
  const excess = widths.reduce((a, b) => a + b, 0) - USABLE_TWIP;
  if (excess > 0) {
    const slack = widths.map((w, i) => Math.max(0, w - cols[i].min));
    const slackSum = slack.reduce((a, b) => a + b, 0) || 1;
    widths = widths.map((w, i) => w - (slack[i] / slackSum) * excess);
  }
  widths = widths.map((w) => Math.floor(w));
  widths[0] += USABLE_TWIP - widths.reduce((a, b) => a + b, 0);
  return widths;
}

/**
 * Table in the PDF's autoTable 'grid' look:
 *   - header row: white bold 9pt on `headerColor` (default navy)
 *   - body: 9pt, zebra F5F7FA from the FIRST body row (autoTable rule)
 *   - 0.5pt light-grey grid, 5pt cell padding
 *   - per-column alignment: `aligns` (string[] of 'left'|'center'|'right')
 * Cells may be `{ text, color, bold }`; text may contain "\n" for line breaks.
 */
function tableFromData(headers, rows, opts = {}) {
  const aligns = opts.aligns || [];
  const cellAlignment = (idx) => {
    const a = aligns[idx];
    return a === 'center' ? AlignmentType.CENTER
      : a === 'right' ? AlignmentType.RIGHT
      : AlignmentType.LEFT;
  };
  const cellParas = (text, idx, run) =>
    String(text ?? '—').split('\n').map(
      (line) =>
        new Paragraph({
          alignment: cellAlignment(idx),
          spacing: { before: 0, after: 0, line: 240 },
          children: [new TextRun({ text: line, font: FONT, size: 18, ...run })],
        })
    );

  const headerCells = headers.map(
    (h, i) =>
      new TableCell({
        shading: { type: ShadingType.CLEAR, fill: opts.headerColor || BRAND.pdfNavy, color: 'auto' },
        verticalAlign: VerticalAlign.CENTER,
        children: cellParas(h, i, { bold: true, color: 'FFFFFF' }),
      })
  );

  const bodyRows = rows.map((r, ri) => {
    const isZebra = ri % 2 === 0;
    return new TableRow({
      cantSplit: true,
      children: r.map((c, ci) => {
        const isObj = c && typeof c === 'object' && !Array.isArray(c);
        const text = isObj ? c.text : c;
        return new TableCell({
          shading: isZebra
            ? { type: ShadingType.CLEAR, fill: BRAND.pdfZebra, color: 'auto' }
            : undefined,
          children: cellParas(text, ci, {
            color: isObj && c.color ? c.color : PDF_LOOK.tableText,
            bold: isObj ? !!c.bold : false,
          }),
        });
      }),
    });
  });

  const line = { style: BorderStyle.SINGLE, size: 4, color: PDF_LOOK.tableBorder };
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: USABLE_TWIP, type: WidthType.DXA },
    columnWidths: opts.columnWidths || autoColumnWidths(headers, rows),
    rows: [new TableRow({ tableHeader: true, cantSplit: true, children: headerCells }), ...bodyRows],
    borders: {
      top: line, bottom: line, left: line, right: line,
      insideHorizontal: line, insideVertical: line,
    },
    margins: { top: 100, bottom: 100, left: 100, right: 100 },
  });
}

/** Gap after a table — the PDF leaves 12pt under every autoTable. */
function afterTable() {
  return new Paragraph({ spacing: { before: 0, after: 0, line: 240, lineRule: 'exact' }, children: [] });
}

/**
 * One horizontal score bar, PDF `drawScoreBar`: label (160pt) · grey track with
 * coloured fill (score/10 of the width) · bold coloured score, and an optional
 * 7pt grey meta line underneath. Drawn as a borderless fixed-width table whose
 * middle cells are the fill and the track, so the proportion is exact.
 */
function scoreBarBlock(label, score, metaLine) {
  const sc = Math.max(0, Math.min(10, Number(score) || 0));
  const LABEL_W = 3200;
  const BAR_W = 5900;
  const SCORE_W = USABLE_TWIP - LABEL_W - BAR_W;
  const filled = Math.round((sc / 10) * BAR_W);
  const color = scoreBarColor(sc);
  const text = (t, run, align) =>
    new Paragraph({
      alignment: align,
      spacing: { before: 0, after: 0, line: 240 },
      children: [new TextRun({ text: t, font: FONT, ...run })],
    });
  const blank = () => new Paragraph({ spacing: { before: 0, after: 0 }, children: [new TextRun({ text: '', size: 2 })] });
  const fillCell = (width, fill) =>
    new TableCell({
      width: { size: width, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
      children: [blank()],
    });
  const barCells = [];
  const widths = [LABEL_W];
  if (filled > 0) { barCells.push(fillCell(filled, color)); widths.push(filled); }
  if (filled < BAR_W) { barCells.push(fillCell(BAR_W - filled, PDF_LOOK.barTrack)); widths.push(BAR_W - filled); }
  widths.push(SCORE_W);

  const rows = [
    new TableRow({
      cantSplit: true,
      height: { value: 240, rule: HeightRule.EXACT },
      children: [
        new TableCell({
          width: { size: LABEL_W, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          children: [text(label, { size: 16, color: '282828' })],
        }),
        ...barCells,
        new TableCell({
          width: { size: SCORE_W, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          margins: { left: 120 },
          children: [text(decHr(sc), { size: 16, bold: true, color })],
        }),
      ],
    }),
  ];
  if (metaLine) {
    rows.push(
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: widths.length,
            margins: { left: 80, top: 20 },
            children: [text(metaLine, { size: 14, color: PDF_LOOK.caption })],
          }),
        ],
      })
    );
  }
  return [
    new Table({
      layout: TableLayoutType.FIXED,
      width: { size: USABLE_TWIP, type: WidthType.DXA },
      columnWidths: widths,
      borders: NO_BORDERS,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      rows,
    }),
    new Paragraph({ spacing: { before: 0, after: 0, line: 100, lineRule: 'exact' }, children: [] }),
  ];
}

// ── Grafikoni (opis iz utils/reportCharts.js — isti crtaju PDF i web) ──────

const CHART_LABEL_W = 3000;
const CHART_VALUE_W = 1300;
const CHART_BAR_W = USABLE_TWIP - CHART_LABEL_W - CHART_VALUE_W;

/**
 * Redak grafikona kao tablica bez rubova: svaka ćelija je odsječak zadane
 * širine (twip), s bojom i/ili tekstom. Ista tehnika kao `scoreBarBlock` —
 * omjer je točan u twipovima, a natpisi ostaju pravi tekst u fontu dokumenta,
 * ne pikseli slike.
 *
 * Ćelije uže od 15 twip se ispuštaju (razlika ide zadnjoj ćeliji): Word ih
 * crta šire nego što jesu i pomakne ostatak trake.
 */
function chartRowTable(cells, { heightTwip = 200, keepNext = true } = {}) {
  const kept = cells.filter((c) => c.w >= 15).map((c) => ({ ...c }));
  if (kept.length === 0) return null;
  const sum = kept.reduce((s, c) => s + c.w, 0);
  kept[kept.length - 1].w += USABLE_TWIP - sum;
  const align = (a) => (a === 'right' ? AlignmentType.RIGHT : a === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT);
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: USABLE_TWIP, type: WidthType.DXA },
    columnWidths: kept.map((c) => c.w),
    borders: NO_BORDERS,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    rows: [
      new TableRow({
        cantSplit: true,
        height: { value: heightTwip, rule: HeightRule.ATLEAST },
        children: kept.map((c) => new TableCell({
          width: { size: c.w, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: c.fill ? { type: ShadingType.CLEAR, fill: c.fill, color: 'auto' } : undefined,
          margins: c.padLeft ? { left: c.padLeft } : undefined,
          children: [
            new Paragraph({
              keepNext,
              alignment: align(c.align),
              spacing: { before: 0, after: 0, line: 240 },
              children: [new TextRun({
                text: c.text ?? '',
                font: FONT,
                size: c.text ? (c.size ?? 16) : 2,
                color: c.color ?? CHART.text,
                bold: !!c.bold,
              })],
            }),
          ],
        })),
      }),
    ],
  });
}

/** Razmak između redaka grafikona — bez njega trake susjednih redaka srastu. */
function chartGap(keepNext) {
  return new Paragraph({ keepNext, spacing: { before: 0, after: 0, line: 70, lineRule: 'exact' }, children: [] });
}

function chartTitle(text) {
  return para(text, { bold: true, sizePt: 10, color: BRAND.textHeading, afterTwip: 80, beforeTwip: 120, keepNext: true });
}

/** Legenda: obojeni kvadrat + natpis, jedan red. */
function chartLegend(items) {
  return new Paragraph({
    keepNext: true,
    spacing: { before: 0, after: 100 },
    children: items.flatMap((s, i) => [
      new TextRun({ text: '■ ', font: FONT, size: 18, color: s.color }),
      new TextRun({ text: `${s.label}${i < items.length - 1 ? '      ' : ''}`, font: FONT, size: 15, color: '464646' }),
    ]),
  });
}

/**
 * Vodoravne trake (`kind: 'bars'`).
 *   nested  — jedan redak po kategoriji; odsječci slijeva su uži doseg (tamno)
 *             pa širi (svjetlije), ostatak je podloga. Tekst = najširi doseg.
 *   grouped — više serija: naziv retka kao natpis, ispod njega po jedna
 *             traka po seriji s nazivom serije (pa boja nije jedini nositelj);
 *             jedna serija: natpis retka ide ravno uz traku.
 */
function barChartBlocks(chart) {
  if (!chart || chart.kind !== 'bars' || !chart.rows?.length || !chart.series?.length) return [];
  const frac = (v) => Math.max(0, Math.min(1, (Number(v) || 0) / chart.max));
  const lines = [];
  if (chart.layout === 'nested') {
    chart.rows.forEach((row) => {
      const segs = [];
      let prev = 0;
      [...chart.series].reverse().forEach((s) => {
        const f = Math.max(prev, frac(row.values[s.key]));
        segs.push({ frac: f - prev, fill: s.color });
        prev = f;
      });
      segs.push({ frac: 1 - prev, fill: CHART.track });
      lines.push({ label: row.label, segs, value: row.texts[chart.series[0].key] });
    });
  } else {
    const multi = chart.series.length > 1;
    chart.rows.forEach((row) => {
      if (multi) lines.push({ header: row.label });
      chart.series.forEach((s) => {
        const v = row.values[s.key];
        const f = v == null ? 0 : frac(v);
        lines.push({
          label: multi ? s.label : row.label,
          indent: multi,
          segs: [{ frac: f, fill: s.color }, { frac: 1 - f, fill: CHART.track }],
          value: row.texts[s.key],
        });
      });
    });
  }

  const out = [chartTitle(chart.title)];
  if (chart.layout === 'nested' && chart.legend?.length > 1) out.push(chartLegend(chart.legend));
  lines.forEach((ln, i) => {
    const last = i === lines.length - 1;
    if (ln.header) {
      out.push(para(ln.header, { sizePt: 8, bold: true, color: CHART.text, afterTwip: 30, beforeTwip: i > 0 ? 60 : 0, keepNext: true }));
      return;
    }
    const table = chartRowTable([
      { w: CHART_LABEL_W, text: ln.label, color: ln.indent ? CHART.muted : CHART.text, padLeft: ln.indent ? 200 : 0 },
      ...ln.segs.map((s) => ({ w: Math.round(s.frac * CHART_BAR_W), fill: s.fill })),
      { w: CHART_VALUE_W, text: ln.value, padLeft: 100 },
    ], { keepNext: !last });
    if (table) out.push(table, chartGap(!last));
  });
  if (chart.caption) out.push(caption(chart.caption, { sizePt: 7.5, beforeTwip: 60 }));
  return out;
}

/**
 * Raspon P25–P75 s oznakom sredine (`kind: 'range'`): natpis sredine iznad,
 * traka (podloga · raspon · oznaka · raspon · podloga), krajevi ispod.
 */
function rangeChartBlocks(chart) {
  if (!chart || chart.kind !== 'range') return [];
  const span = chart.axisMax - chart.axisMin;
  if (!(span > 0)) return [];
  const W = USABLE_TWIP;
  const x = (v) => Math.round(((v - chart.axisMin) / span) * W);
  const xl = x(chart.low.value);
  const xm = x(chart.mid.value);
  const xh = x(chart.high.value);
  const TICK = 70;
  const MID_LBL = 3200;
  const midLeft = Math.min(Math.max(xm - MID_LBL / 2, 0), W - MID_LBL);

  // Odsječci trake po granicama — radi i kad je sredina (prosjek) izvan raspona.
  const cuts = [...new Set([0, xl, xh, xm - TICK / 2, xm + TICK / 2, W]
    .map((v) => Math.min(W, Math.max(0, Math.round(v)))))].sort((a, b) => a - b);
  const strip = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const c = (cuts[i] + cuts[i + 1]) / 2;
    const fill = Math.abs(c - xm) <= TICK / 2 ? chart.colors.mid
      : c >= xl && c <= xh ? chart.colors.band
      : chart.colors.track;
    strip.push({ w: cuts[i + 1] - cuts[i], fill });
  }

  const half = Math.round((xh - xl) / 2);
  return [
    chartTitle(chart.title),
    chartRowTable([
      { w: midLeft },
      { w: MID_LBL, text: `${chart.mid.label} ${chart.mid.text}`, align: 'center', bold: true, size: 17, color: BRAND.textHeading },
      { w: W - midLeft - MID_LBL },
    ], { heightTwip: 260 }),
    chartRowTable(strip, { heightTwip: 220 }),
    chartRowTable([
      { w: xl },
      { w: half, text: `${chart.low.label} · ${chart.low.text}`, size: 15 },
      { w: xh - xl - half, text: `${chart.high.label} · ${chart.high.text}`, size: 15, align: 'right' },
      { w: W - xh },
    ], { heightTwip: 240, keepNext: false }),
    ...(chart.caption ? [caption(chart.caption, { sizePt: 7.5, beforeTwip: 60 })] : []),
  ].filter(Boolean);
}

/**
 * Auth headers identical to SearchBox.apiAuthHeaders — keep in sync.
 * Keycloak token lives on window so we don't need to thread it through props.
 */
function apiAuthHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * Reverse-geocode a coordinate via the backend's raw-reverse proxy (Nominatim).
 * Returns the Nominatim `address` object (with city_district, suburb, county,
 * road, house_number, etc.) or an empty object on failure. Also returns
 * display_name for regex fallbacks.
 */
async function reverseGeocodeAddress(lat, lon) {
  try {
    const res = await fetch(
      `${API_BASE_URL}/Geocoding/raw-reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
      { headers: apiAuthHeaders() }
    );
    if (!res.ok) return {};
    const data = await res.json();
    // Nominatim reverse returns a single object with { address: {...}, display_name: '...' }
    const addr = data?.address || {};
    addr._display_name = data?.display_name || '';
    return addr;
  } catch {
    return {};
  }
}

/**
 * Fetch market-price stats for the current settlement plus its neighbours,
 * mirroring the reference report which lists 2 nearby neighbourhoods. We pull
 * the full settlements aggregation (small payload, ~hundred rows for Zagreb)
 * and find the row matching `settlementName`. Returns:
 *   { primary: {settlementName, avgPricePerM2, listingCount}, all: [...] }
 * or null on any failure (network, auth, no match).
 */
async function fetchMarketPricesForSettlement(settlementName) {
  const target = String(settlementName || '').trim().toLowerCase();
  if (!target) return null;
  try {
    const res = await fetch(`${API_BASE_URL}/MarketPrice/stats-by-settlement`, {
      headers: apiAuthHeaders(),
    });
    if (!res.ok) return null;
    const all = await res.json();
    if (!Array.isArray(all) || all.length === 0) return null;
    const norm = (s) => String(s || '').toLowerCase().trim();
    // Prefer exact match; fall back to substring (handles "Špansko - jug" vs "Špansko jug").
    const primary =
      all.find((s) => norm(s.settlementName) === target) ||
      all.find((s) => norm(s.settlementName).includes(target) || target.includes(norm(s.settlementName)));
    return { primary: primary || null, all };
  } catch {
    return null;
  }
}

/**
 * Fetch and pick the matching općina/county market stats for the address.
 * Tries to match against the Nominatim-resolved city / county / gradska četvrt
 * (in that order of preference) against the DB's Naziv / ZaLabele / JmsIme fields.
 */
async function fetchMarketPricesForOpcina(targetNames) {
  const targets = (targetNames || [])
    .map((n) => String(n || '').trim().toLowerCase())
    .filter(Boolean);
  if (targets.length === 0) return null;
  try {
    const res = await fetch(`${API_BASE_URL}/MarketPrice/stats-by-opcina`, {
      headers: apiAuthHeaders(),
    });
    if (!res.ok) return null;
    const all = await res.json();
    if (!Array.isArray(all) || all.length === 0) return null;
    const norm = (s) => String(s || '').toLowerCase().trim();
    const candidates = (o) => [o.naziv, o.Naziv, o.zaLabele, o.ZaLabele, o.jmsIme, o.JmsIme]
      .map(norm)
      .filter(Boolean);
    let primary = null;
    for (const t of targets) {
      primary = all.find((o) => candidates(o).some((c) => c === t));
      if (primary) break;
      primary = all.find((o) => candidates(o).some((c) => c.includes(t) || t.includes(c)));
      if (primary) break;
    }
    return { primary: primary || null, all };
  } catch {
    return null;
  }
}

// extractCrimeFromPoliceAreas + extractEarthquakeIntensity used to be defined
// here as private copies. They now live in ./reportContent so the DOCX, PDF and
// web-snapshot generators read the same columns and apply the same guards —
// notably CRIME_UNIT_VERIFIED, which keeps the unverified crime figure out of
// every output at once instead of three places remembering separately.

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

/**
 * Cover page, laid out like the PDF's "1. NASLOVNICA":
 *   navy bar across the top edge → "DreamDwell V1.1.0" → ANALIZA LOKACIJE
 *   NEKRETNINE → short navy rule → address fields (label: value) → boxed
 *   "Dostupnost sadržaja X / 10" → key findings table (model `keyFindings`;
 *   the short summary only when the model has none) → fine print.
 * The address table used to sit on a page of its own ("Podaci o lokaciji");
 * the PDF carries it on the cover and so does this.
 * The next pushed section MUST set pageBreakBefore so the cover stays alone.
 */
function buildCoverPage({ fields, urbanScore, urbanScoreText, summary, keyFindings = [] }) {
  const items = [];
  const pageWidthPt = PAGE_W_TWIP / 20;
  const twip = (pt) => Math.round(pt * 20);
  const marginPt = PAGE_MARGIN_TWIP / 20;

  // Bar: a floating image anchored to the page corner, as wide as the page —
  // the PDF fills a 6pt rectangle from edge to edge.
  items.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: twip(52), after: twip(12) },
      children: [
        new ImageRun({
          type: 'png',
          data: dataUrlToUint8Array(NAVY_PIXEL_PNG),
          transformation: { width: Math.round((pageWidthPt * 96) / 72), height: 8 },
          floating: {
            horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
            verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 },
            allowOverlap: true,
            wrap: { type: TextWrappingType.NONE },
          },
        }),
        new TextRun({ text: 'DreamDwell V1.1.0', font: FONT, size: 22, color: PDF_LOOK.caption }),
      ],
    }),
    para('ANALIZA LOKACIJE NEKRETNINE', {
      sizePt: 22,
      bold: true,
      color: BRAND.pdfNavy,
      alignment: 'center',
      heading: HeadingLevel.TITLE,
      afterTwip: 0,
    }),
    // Short rule from 30% to 70% of the page width.
    new Paragraph({
      spacing: { before: twip(14), after: twip(26) },
      indent: { left: twip(pageWidthPt * 0.3 - marginPt), right: twip(pageWidthPt * 0.3 - marginPt) },
      border: { bottom: { color: BRAND.pdfNavy, space: 1, style: BorderStyle.SINGLE, size: 8 } },
      children: [],
    })
  );

  // Fields: labels at 25% of the page, values at 50% (PDF x positions).
  const labelW = twip(pageWidthPt * 0.25);
  const valueW = twip(pageWidthPt * 0.38);
  const fieldText = (text, run) =>
    new Paragraph({
      spacing: { before: 0, after: 0, line: 360, lineRule: 'exact' },
      children: [new TextRun({ text, font: FONT, size: 22, ...run })],
    });
  items.push(
    new Table({
      layout: TableLayoutType.FIXED,
      indent: { size: twip(pageWidthPt * 0.25 - marginPt), type: WidthType.DXA },
      width: { size: labelW + valueW, type: WidthType.DXA },
      columnWidths: [labelW, valueW],
      borders: NO_BORDERS,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      rows: fields.map(
        ([label, value]) =>
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: labelW, type: WidthType.DXA },
                children: [fieldText(`${label}:`, { bold: true, color: PDF_LOOK.coverLabel })],
              }),
              new TableCell({
                width: { size: valueW, type: WidthType.DXA },
                children: [fieldText(String(value ?? '-'), { color: PDF_LOOK.tableText })],
              }),
            ],
          })
      ),
    })
  );

  if (urbanScore != null) {
    // Score box: 60% of the page wide, light fill, 1pt navy border.
    const boxW = twip(pageWidthPt * 0.6);
    const navyLine = { style: BorderStyle.SINGLE, size: 8, color: BRAND.pdfNavy };
    const centred = (text, run, after) =>
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after },
        children: [new TextRun({ text, font: FONT, ...run })],
      });
    items.push(
      new Paragraph({ spacing: { before: 0, after: twip(16) }, children: [] }),
      new Table({
        alignment: AlignmentType.CENTER,
        layout: TableLayoutType.FIXED,
        width: { size: boxW, type: WidthType.DXA },
        columnWidths: [boxW],
        borders: { top: navyLine, bottom: navyLine, left: navyLine, right: navyLine },
        margins: { top: twip(8), bottom: twip(8), left: twip(8), right: twip(8) },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: boxW, type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: BRAND.pdfZebra, color: 'auto' },
                children: [
                  centred('Dostupnost sadržaja', { size: 22, bold: true, color: BRAND.pdfNavy }, 0),
                  centred(`${urbanScoreText} / 10`, { size: 64, bold: true, color: scoreColor(urbanScore) }, 0),
                  centred(
                    'Mjeri blizinu i gustoću sadržaja. Ne uključuje buku, sigurnost ni seizmički rizik.',
                    { size: 15, color: PDF_LOOK.noData },
                    0
                  ),
                ],
              }),
            ],
          }),
        ],
      })
    );
  }

  /* Ključni nalazi — tablica kakvu je vlasnik ručno slagao u pitch verziji:
     oznaka lijevo (navy, podebljano), rečenica desno, tanke vodoravne crte.
     Rečenice su iz modela; ovdje je samo izgled. Kad ih ima, kratki sažetak
     ispod okvira otpada — iste tvrdnje, samo bez dokaza. */
  const findings = Array.isArray(keyFindings) ? keyFindings.filter((f) => f?.label && f?.text) : [];
  if (findings.length > 0) {
    const LABEL_W = 2000;
    const TEXT_W = 6600;
    const rule = { style: BorderStyle.SINGLE, size: 4, color: BRAND.divider };
    const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const cell = (text, width, run) =>
      new TableCell({
        width: { size: width, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            keepNext: true,
            spacing: { before: 0, after: 0 },
            children: [new TextRun({ text, font: FONT, size: 17, ...run })],
          }),
        ],
      });
    items.push(
      para('Ključni nalazi', {
        bold: true, sizePt: 11, color: BRAND.pdfNavy, alignment: 'center',
        beforeTwip: 360, afterTwip: 120, keepNext: true,
      }),
      new Table({
        alignment: AlignmentType.CENTER,
        layout: TableLayoutType.FIXED,
        width: { size: LABEL_W + TEXT_W, type: WidthType.DXA },
        columnWidths: [LABEL_W, TEXT_W],
        borders: { top: rule, bottom: rule, insideHorizontal: rule, left: none, right: none, insideVertical: none },
        margins: { top: 70, bottom: 70, left: 100, right: 100 },
        rows: findings.map((f) =>
          new TableRow({
            cantSplit: true,
            children: [
              cell(f.label, LABEL_W, { bold: true, color: BRAND.pdfNavy }),
              cell(f.text, TEXT_W, { color: BRAND.textBody }),
            ],
          })
        ),
      })
    );
  } else if (summary) {
    items.push(
      para(summary, {
        sizePt: 9,
        color: PDF_LOOK.coverSummary,
        alignment: 'center',
        beforeTwip: twip(18),
        afterTwip: twip(8),
        indentLeft: twip(pageWidthPt * 0.2 - marginPt),
        indentRight: twip(pageWidthPt * 0.2 - marginPt),
      })
    );
  }

  /* Sitni pravni tekst NIJE na naslovnici Worda (odluka vlasnika izvještaja).
     Isti sadržaj nosi sekcija „Izvori podataka i obvezatnost izvješća" na
     kraju dokumenta, pa naslovnica ostaje ono što jest — adresa i ocjena.
     PDF ga na svojoj naslovnici zadržava: ondje nema zadnje stranice s
     izvorima u istom obliku. Ako se disclaimer mijenja, mijenja se u
     `reportContent.js` i u sekciji izvora, ne ovdje. */

  return items;
}

/**
 * Footer on every page, PDF-style: thin grey rule, then
 *   "DreamDwell V1.1.0 | <adresa> | <datum>"          "Stranica X / Y"
 *
 * Bez retka „H3 <ćelija> · ver. <verzija>": vlasnik ga je brisao iz svakog
 * izvještaja — kupcu ne govori ništa. Podrijetlo ocjene ostaje u snimci
 * (`scoreCalc`, `h3Index`), gdje ga traži onaj tko razrješava neslaganje.
 */
function buildFooter({ street, dateStr }) {
  const run = (text) => new TextRun({ text, font: FONT, size: 14, color: PDF_LOOK.footer });
  const pageRun = (child) => new TextRun({ children: [child], font: FONT, size: 14, color: PDF_LOOK.footer });
  return new Footer({
    children: [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: USABLE_TWIP }],
        border: { top: { style: BorderStyle.SINGLE, size: 2, color: PDF_LOOK.tableBorder, space: 4 } },
        spacing: { before: 0, after: 0 },
        children: [
          run(`DreamDwell V1.1.0 | ${street} | ${dateStr}`),
          new TextRun({ children: [new Tab()], font: FONT, size: 14 }),
          run('Stranica '),
          pageRun(PageNumber.CURRENT),
          run(' / '),
          pageRun(PageNumber.TOTAL_PAGES),
        ],
      }),
    ],
  });
}

/**
 * Isti argumenti kao generateDetailsPdf.
 */
export async function generateDetailsDocx({
  /**
   * The report model (see utils/reportModel.js). When present, the generator
   * READS it instead of computing or fetching its own version of the same
   * figures — market price, walkability, conclusion, comparisons.
   *
   * Optional so older call sites keep working, but every path in the app now
   * passes it. Without it the market section falls back to the legacy
   * unfiltered-mean fetches, which is exactly the divergence this parameter
   * exists to end.
   */
  reportModel = null,
  selectedLocation,
  selectedAddress,
  selectedAddressDetails,
  scoresData,
  commuteJobs,
  compareA,
  compareB,
  compareC,
  categoryEntries,
  configPolygons,
  contours,
  coverageByConfiguration,
  locationNotesByEntity,
  mapInstance,
  showPedestrianContours,
  showCarContours,
  totalItems,
  zagrebSkbWmsInfo,
  zoneRanking = null,
  includeMapInPdf = true,
  // Set onemogućenih ključeva sekcija (config/reportSections.js) — podnaslovi
  // koje Manager isključuje ne ulaze u generirani dokument.
  disabledReportSections = null,
  t,
  // Map of CategoryId → category meta (with userFriendlyName / displayName).
  // Score rows from hex/api don't carry UF name directly; this dictionary
  // lets us render the same label as Details on screen.
  categoryMetaById = null,
  // GeoJSON tlocrt odabrane zgrade (App → Details → reportContext) — slika 1.1.
  buildingGeometry = null,
}) {
  if (!selectedLocation) return;

  const children = [];
  const scores = (scoresData.scores || []).filter((s) => s.includeInTotals !== false);
  const totalScore = scoresData.totalLocationScore;
  // Display score on the 0–10 scale (matches reference report). One decimal
  // place so a 9.1 doesn't round up to 10 and lose information; integer values
  // render as plain "9" via toString below.
  const urbanScore = totalScore != null ? Math.round(totalScore * 10) / 10 : null;
  const urbanScoreText = urbanScore != null
    ? scoreHr(urbanScore)
    : null;

  const isochronePolygons = {};
  if (contours && contours.length > 0) {
    contours.forEach((c) => {
      if (c.coordinates && c.coordinates.length >= 3) {
        const key = `${c.type}-${c.timeMinutes}`;
        try {
          const ring = c.coordinates.map((coord) => [coord[0], coord[1]]);
          if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([...ring[0]]);
          isochronePolygons[key] = turf.polygon([ring]);
        } catch {
          /* skip */
        }
      }
    });
  }

  const isPointInIsochrone = (lon, lat, type, timeMinutes) => {
    const key = `${type}-${timeMinutes}`;
    const poly = isochronePolygons[key];
    if (!poly) return false;
    try {
      return turf.booleanPointInPolygon(turf.point([lon, lat]), poly);
    } catch {
      return false;
    }
  };

  const settlementPolygon = findSettlementPolygon(configPolygons, selectedLocation);
  const settlementName = settlementPolygon?.columnValues?.[0] || '';

  const zoneTablePatterns = [
    { pattern: 'ugrozeno_bukom', label: 'Područje ugroženo bukom' },
    { pattern: 'nestabilna', label: 'Nestabilna područja' },
    { pattern: 'park_suma', label: 'Park-šuma' },
    { pattern: 'park_prirode', label: 'Park prirode' },
    { pattern: 'znacajni_krajobraz', label: 'Značajni krajobraz' },
    { pattern: 'sportsko_rekreacijska', label: 'Sportsko-rekreacijska namjena (plan)' },
  ];
  const zoneChecks = zoneTablePatterns.map(({ pattern, label }) => {
    const matching = (configPolygons || []).filter((p) => p.tableName && p.tableName.toLowerCase().includes(pattern));
    if (matching.length === 0) return { label, status: 'Nema podataka' };
    const inside = matching.some((p) => p.containsSearchedLocation === true);
    return { label, status: inside ? 'Unutar zone' : 'U blizini' };
  });
  // Naselje više nije redak ove tablice: stoji na naslovnici („Naselje"), a
  // ovdje je kao „Naselje: X — Da" samo ponavljalo isto.

  // When the user clicks on the map (not a search result), selectedAddressDetails
  // is null. Reverse-geocode the coordinates so we get city_district, suburb,
  // county etc. for the report header table and market-price matching.
  const addr = selectedAddressDetails && Object.keys(selectedAddressDetails).length > 0
    ? selectedAddressDetails
    : await reverseGeocodeAddress(selectedLocation.lat, selectedLocation.lon);
  // Jedan izvod za sve renderere — v. `utils/addressLabel.js`.
  const street = formatStreetLabel(selectedAddressDetails, selectedAddress);
  // Distinct OSM levels: city_district = larger admin (Stenjevec), neighbourhood
  // = smaller pocket (Špansko-jug). Reference reports prefer neighbourhood —
  // it's what locals call the place. settlementName from the Settlements
  // polygon is the ground truth when present.
  const cityDistrict = (() => {
    // Nominatim's city_district often returns "Zagreb" instead of the actual
    // district (e.g. "Maksimir"). Fall back to parsing the full display_name
    // which reliably contains "Gradska četvrt Foo".
    if (addr.city_district && addr.city_district !== addr.city && addr.city_district !== 'Zagreb')
      return addr.city_district;
    // Try display_name from reverse geocode (e.g. "... Gradska četvrt Maksimir, ...")
    const displayName = addr._display_name || selectedAddress || '';
    const match = displayName.match(/Gradska četvrt\s+([^,]+)/i);
    if (match) return match[1].trim();
    return addr.suburb || '';
  })();
  const settlement = settlementName || addr.neighbourhood || addr.suburb || '';
  const city = addr.city || addr.town || 'Zagreb';
  const postcode = addr.postcode || '';
  const now = new Date();
  // No space between month and year — `${d}.${m}.${y}.` is the standard hr-HR
  // format. The previous "1.5. 2026." had an extraneous space.
  const dateStr = `${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}.`;

  // Jedan izbor prednosti (PLAN-narativ-ocjene) — isti koji rabe snimka i PDF.
  // Lokalna kopija filtra promakla je includeInTotals i razlikovala se u
  // poretku od istog popisa na ekranu.
  /* Kategorije koje operater ne prikazuje u izvještaju (`Categories.ShowInReport`)
     — popis je iz MODELA. Izlaze iz 4.1, najjačih/slabijih i prednosti/
     nedostataka; ukupna ocjena (izračunata nad svima) ostaje ista. */
  const hiddenIds = reportModel?.categoryDisplay?.hiddenCategoryIds || [];
  const shownScores = scores.filter((s) => !hiddenInReport(s, hiddenIds));
  const pros = selectPros(shownScores, categoryMetaById);
  const cons = shownScores.filter((s) => (s.score ?? 0) < 5 && !categoryShowsNegativeImpact(s)).sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  // Inverted scale — see scoreCategoryFlags. `score > 2` on a negative category
  // means the hazard is FAR AWAY, so this printed "Klizišta (rizik) 10,0/10"
  // under "Nedostaci lokacije" for an address with no landslide exposure.
  // Sixth occurrence of this bug across the three generators; the snapshot and
  // the PDF were fixed earlier in exactly the same way.
  const negatives = shownScores.filter((s) => negativeCategoryIsAConcern(s));
  const allCons = [
    ...cons,
    ...negatives.map((n) => ({
      ...n,
      userFriendlyName: '',
      UserFriendlyName: '',
      displayName: '',
      DisplayName: '',
      categoryName: `${getScoreCategoryDisplayName(n, categoryMetaById)} (rizik)`,
    })),
  ];

  // ── COVER PAGE ───────────────────────────────────────────────────────────
  // Same fields, same order and the same summary sentence as the PDF cover.
  // The separate "Podaci o lokaciji" page and the "Sažetak analize" page that
  // used to follow it are gone: the fields are here, and the summary's
  // pros/cons, score table, risk table and AI text each already had a place
  // in section 1 or 4 — the Word file printed them twice.
  children.push(
    ...buildCoverPage({
      fields: [
        ['Adresa', street],
        ['Gradska četvrt', cityDistrict || '-'],
        ['Naselje', settlement || '-'],
        ['Poštanski broj', postcode || '-'],
        ['Grad', city],
        ['Koordinate', `${selectedLocation.lat.toFixed(6)}, ${selectedLocation.lon.toFixed(6)}`],
        ['Datum analize', dateStr],
        ['Izvještaj izradio', 'DreamDwell V1.1.0'],
      ],
      urbanScore,
      urbanScoreText,
      // Iz modela: zna za buku i potres (prijetnje izvan ocjene).
      summary: reportModel?.shortSummary ?? buildCoverSummary({ totalScore }),
      keyFindings: reportModel?.keyFindings || [],
    })
  );

  // ── Explicit section numbering ──────────────────────────────────────────
  // Fixed 5-section outline (per business spec):
  //   1. Dostupnost lokacije
  //   2. Prometna povezanost lokacije
  //   3. Tržišna procjena cijene kvadratnog metra
  //   4. Zaključak i opći dojam
  //   5. Izvori podataka i obvezatnost izvješća
  // Sub-sections are numbered as they are written, and only when their key is
  // switched on, so a block turned off in Manager or skipped for lack of data
  // does not leave a hole ("1.2, 1.4").
  const disabledSet =
    disabledReportSections instanceof Set ? disabledReportSections : new Set(disabledReportSections || []);
  const secOn = (key) => !key || !disabledSet.has(key);
  const counters = {};
  const nextNum = (major, key) => {
    if (!secOn(key)) return `${major}.–`; // heading is dropped by the filter anyway
    counters[major] = (counters[major] || 0) + 1;
    return `${major}.${counters[major]}`;
  };
  const sec = (num, title, key = null, opts = {}) => sectionHeading(`${num}. ${title}`, opts, key);
  const subSec = (major, title, key = null) => {
    const num = nextNum(major, key);
    const p = subHeading(`${num} ${title}`, key);
    p.__ddNum = num;
    return p;
  };
  const subSubSec = (num, title, key = null) => tertiaryHeading(`${num} ${title}`, key);

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 1 — DOSTUPNOST LOKACIJE
  // ═══════════════════════════════════════════════════════════════════════
  children.push(sec('1', 'Dostupnost lokacije'));

  // 1.1 zgrada · 1.2 dohvat autom · 1.3 dohvat pješice — tri zasebne slike,
  // svaka iscrtana u skrivenoj karti (utils/reportMapImages). Prije je ovdje
  // bila jedna snimka korisnikove karte s obje vrste kontura jedna preko druge.
  // Snimka ekrana ostaje samo kao rezerva za 1.1 kad crtanje ne uspije.
  //
  // Samo Word: PDF ima vlastiti vizualni sustav (jednu kartu) — v. skill
  // report-change, „ne kopiraj DOCX stil u PDF".
  // Map screenshot. We try html2canvas (DOM-based, picks up overlays + tile
  // images) first, fall back to MapLibre's WebGL canvas (faster, no overlays
  // but always works as long as preserveDrawingBuffer is true at map init).
  // Pattern mirrors generateDetailsPdf so the two stay in sync.
  async function tryCaptureMap() {
    if (!mapInstance) return null;
    try {
      if (mapInstance.getContainer) {
        const container = mapInstance.getContainer();
        const h2c = await html2canvas(container, {
          useCORS: true,
          allowTaint: true,
          scale: 2,
          backgroundColor: '#ffffff',
          logging: false,
          imageTimeout: 15000,
        });
        return { dataUrl: h2c.toDataURL('image/png'), width: h2c.width, height: h2c.height, source: 'dom' };
      }
    } catch {
      /* fall through to native canvas */
    }
    try {
      if (mapInstance.getCanvas) {
        const c = mapInstance.getCanvas();
        return { dataUrl: c.toDataURL('image/png'), width: c.width, height: c.height, source: 'webgl' };
      }
    } catch { /* both attempts failed */ }
    return null;
  }

  // Slika preko cijele širine teksta, visina u omjeru slike. ImageRun je u px.
  const mapImageParagraph = (img) => {
    const w = Math.round(((USABLE_TWIP / 20) * 96) / 72);
    const ratio = img.width / img.height || 1.5;
    const isJpeg = /^data:image\/jpe?g/i.test(img.dataUrl);
    return new Paragraph({
      keepNext: true,
      spacing: { after: 80 },
      children: [
        new ImageRun({
          data: dataUrlToUint8Array(img.dataUrl),
          transformation: { width: w, height: Math.round(w / ratio) },
          type: isJpeg ? 'jpg' : 'png',
        }),
      ],
    });
  };
  const legendParagraph = (bits) =>
    new Paragraph({
      spacing: { after: 200 },
      children: bits.flatMap((b) => [
        new TextRun({ text: '■', font: FONT, color: String(b.color || '').replace('#', ''), size: 22 }),
        new TextRun({ text: ` ${b.label}      `, font: FONT, size: 16, color: PDF_LOOK.coverSummary }),
      ]),
    });

  let pedMapNum = null;
  const hasCarContours = (contours || []).some((c) => c.type === 'car');
  const hasPedContours = (contours || []).some((c) => c.type === 'pedestrian');
  let mapImages = { building: null, car: null, pedestrian: null };
  if (includeMapInPdf && (secOn('map_overview') || secOn('iso_maps'))) {
    try {
      mapImages = await renderReportMapImages({ location: selectedLocation, buildingGeometry, contours });
    } catch {
      /* svaka slika ima svoju napomenu ispod */
    }
  }

  // 1.1 Građevina za koju je rađen izračun
  children.push(subSec('1', 'Izračun je rađen za sljedeću građevinu:', 'map_overview'));
  if (!includeMapInPdf) {
    children.push(caption('Karta je isključena iz ovog izvještaja (opcija u panelu).'));
  } else {
    let buildingImg = mapImages.building;
    if (!buildingImg) {
      const captured = await tryCaptureMap();
      if (captured) buildingImg = captured;
    }
    if (buildingImg) {
      try {
        children.push(mapImageParagraph(buildingImg));
        children.push(
          caption(
            buildingGeometry
              ? 'Označena je odabrana građevina; zonska pripadnost računa se po njezinom tlocrtu.'
              : 'Oznaka prikazuje analiziranu točku (adresa bez odabrane građevine).',
            { sizePt: 8 }
          )
        );
      } catch {
        children.push(caption('Prikaz karte nije moguće generirati (greška pri konverziji slike).'));
      }
    } else {
      children.push(
        caption('Karta nije dostupna za izvoz iz ovog konteksta. Otvorite analizu na ekranu i pokušajte ponovo.')
      );
    }
  }

  // 1.2 / 1.3 — karta dohvata autom pa pješice, svaka sa svojom legendom.
  const isoSection = (type, title, img) => {
    const heading = subSec('1', title, 'iso_maps');
    children.push(heading);
    if (type === 'pedestrian') pedMapNum = heading.__ddNum;
    if (!includeMapInPdf) {
      children.push(caption('Karta je isključena iz ovog izvještaja (opcija u panelu).'));
      return;
    }
    if (img) {
      try {
        children.push(mapImageParagraph(img));
        const legend = isochroneLegend(type, contours);
        if (legend.length > 0) children.push(legendParagraph(legend));
        return;
      } catch { /* napomena ispod */ }
    }
    children.push(caption('Prikaz izokrona nije moguće generirati za ovaj izvoz.'));
  };
  /* Minute u naslovu iz istih kontura kao legenda — pješačka karta crta i
     30 min, a naslov je pisao „5 / 10 / 15". */
  const isoTitle = (type, base) => {
    const mins = isochroneLegend(type, contours).map((b) => parseInt(b.label, 10));
    return `${base} (${(mins.length > 0 ? mins : [5, 10, 15]).join(' / ')} min)`;
  };
  if (hasCarContours) isoSection('car', isoTitle('car', 'Grafički prikaz dohvata automobilom'), mapImages.car);
  if (hasPedContours) isoSection('pedestrian', isoTitle('pedestrian', 'Grafički prikaz dohvata pješice'), mapImages.pedestrian);

  // „Pokrivenost poligonima po konfiguracijama" je ovdje ponavljala tablicu
  // zelenila iz 1.6 (isti redci, iste brojke) — ostaje samo ondje.

  // ── Što kupcu znači? Buyer-relevant indicators ──────────────────────────
  // "Broj sadržaja: 815" is meaningless to a buyer — nobody walks past 815
  // amenities. Replace with concrete distances to specific essentials, which
  // is what people actually care about: "Najbliža trgovina je 80 m daleko."
  /* JEDAN izračun 15-minutne četvrti za cijeli dokument. Deklariran ovdje, u
     opsegu cijele funkcije, jer ga trebaju i 1.3 (koliko ih je u dometu) i
     4.4 (tablica po pragovima). Dok su ih računale dvije sekcije zasebno,
     isti izvještaj je u 1.3 pisao „5/6", a u 4.4 „4/6". */
  const walk =
    reportModel?.walkability ||
    computeWalkability(categoryEntries, isochronePolygons, isPointInIsochrone, categoryMetaById);

  const fmtDist = (km) => {
    if (km == null) return '—';
    const m = Math.round(km * 1000);
    return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`;
  };

  /* Natpisi redaka — jedino što je ovdje ostalo od 1.3. Same udaljenosti
     dolaze iz modela (`computeNearestEssentials`), pa 1.3, 4.4 i 4.1 čitaju
     isti izvor. Prije je ovo bio zaseban izračun s vlastitim popisom oznaka i
     kategorija čitanom iz NAZIVA GRUPE, pa je 77 restorana u kategoriji
     „Restorani i kafići" ostajalo nevidljivo: grupa se zvala po najbližoj
     stavci („Dućani i komercijalni sadržaji"). */
  const ESSENTIAL_ROW_LABEL = {
    shops: 'Najbliža trgovina',
    food: 'Najbliži restoran / kafić',
    transit: 'Najbliže stajalište javnog prijevoza',
    edu: 'Najbliža škola / vrtić',
    health: 'Najbliža ljekarna / zdravstvo',
    parks: 'Najbliži park / zelenilo',
  };
  const nearestEssentials =
    reportModel?.nearestEssentials ||
    computeNearestEssentials(categoryEntries, categoryMetaById);

  children.push(tertiaryHeading('Što vam je u dosegu pješice', 'iso_maps'));
  children.push(
    caption(
      /* Tablica stoji ispod iste 1.3 kao karta — „vidi kartu u sekciji 1.3"
         upućivao je na odlomak u kojem se čitatelj već nalazi. */
      `Najbliže ključne usluge — zračna udaljenost od lokacije.${pedMapNum && includeMapInPdf && mapImages.pedestrian ? ' Za stvarno vrijeme pješačenja vidi kartu iznad.' : ''}`
    )
  );
  children.push(
    tableFromData(
      ['Sadržaj', 'Najbliži'],
      nearestEssentials.map((e) => [e.nearestLabel || ESSENTIAL_ROW_LABEL[e.key] || e.label, fmtDist(e.km)]),
      { aligns: ['left', 'right'] }
    ),
    afterTable()
  );

  /* Koliko ih je u pješačkom dometu kaže IZOKRONA, ne krug od 1,2 km. Ovdje
     je stajao vlastiti brojač nad zračnom udaljenošću, pa je 1.3 znala
     ubrojiti sadržaj koji 4.4 nije — dvije brojke za istu tvrdnju. */
  const inRange = walk?.satisfiedAt15 ?? 0;
  const totalEssentials = walk?.total ?? WALKABILITY_ESSENTIALS.length;
  const verdict = inRange === totalEssentials
    ? `Svih ${totalEssentials}/${totalEssentials} osnovnih dnevnih sadržaja u pješačkom je dometu (15 minuta hoda).`
    : inRange >= totalEssentials - 1
      ? `${inRange}/${totalEssentials} osnovnih dnevnih sadržaja u pješačkom je dometu — gotovo sve potrebno bez automobila.`
      : inRange >= totalEssentials / 2
        ? `${inRange}/${totalEssentials} osnovnih sadržaja u pješačkom dometu — dio potreba zahtijeva automobil ili javni prijevoz.`
        : `Samo ${inRange}/${totalEssentials} osnovnih sadržaja u pješačkom dometu — lokacija je orijentirana na automobil.`;
  children.push(para(verdict, { bold: true, sizePt: 10, color: BRAND.textHeading }));

  // 1.2 Pregled važnih objekata u krugu od 15 minuta hoda
  children.push(subSec('1', 'Pregled važnih objekata u krugu od 15 minuta hoda', 'objects_in_reach'));
  /* JEDNA tablica za cijeli izvještaj — `reportModel.walkReachTable`
     (`utils/walkReachTable.js`). Ovdje je stajao vlastiti brojač nad
     `categoryEntries` generatora, pa je 1.4 pisala „Vrtići 7" uz 1.5
     „Vrtići 4": model je iste ustanove sažimao, ovaj brojač nije. Isti broj
     ispisuju i PDF i web, a 4.1 i stručni komentar čitaju iste retke.
     Generator brojke samo ISPISUJE; bez modela tablicu gradi ista funkcija. */
  const walkTable =
    reportModel?.walkReachTable ??
    buildWalkReachTable({ categoryEntries, categoryMetaById, isochroneMap: isochronePolygons });

  if (walkTable.rows.length > 0) {
    // Jedna mreža „Kategorija | 15 min | 10 min | 5 min | Najbliži | Medijan 5
    // najbližih" — tako kupac čita („od 140 dućana 19 je u 10 min, najbliži 9 m").
    const countCell = (n) => (n > 0 ? String(n) : '—');
    children.push(
      tertiaryHeading(
        walkTable.basis === 'isochrone'
          ? 'Pješačka dostupnost (u krugu od 15 minuta hoda)'
          : 'Pješačka dostupnost (procjena po udaljenosti)'
      )
    );
    // Pregled prije tablice — iste brojke, isti retci kao PDF i web.
    children.push(...barChartBlocks(walkReachChart(walkTable)));
    children.push(
      tableFromData(
        ['Kategorija', ...walkTable.columns.map((c) => c.label), 'Najbliži', 'Medijan 5 najbližih'],
        walkTable.rows.map((r) => [
          r.category,
          ...walkTable.columns.map((c) => countCell(r.counts[c.key])),
          r.minDistanceM != null ? `${r.minDistanceM} m` : '—',
          // `avgDistanceM` je MEDIJAN 5 NAJBLIŽIH, unatoč imenu — v. modul.
          r.avgDistanceM != null ? `${r.avgDistanceM} m` : '—',
        ]),
        { aligns: ['left', ...walkTable.columns.map(() => 'right'), 'right', 'right'] }
      ),
      afterTable()
    );
  }

  if (Object.keys(isochronePolygons).length > 0) {
    /* Brojke za auto dolaze iz MODELA (server broji nad izokronom auta).
       Ovdje su se prije brojale točke s karte, a one sežu samo do 15 min HODA
       — pa su stupci 10 i 15 min bili jednaki pješačkom stupcu. Bez brojki iz
       modela tablica izostaje. V. `utils/carReach.js`. */
    const carRows = Array.isArray(reportModel?.carReach) ? reportModel.carReach : [];
    if (carRows.length > 0) {
      const cell = (v) => (v != null && v > 0 ? String(v) : '—');
      children.push(tertiaryHeading('Dostupnost automobilom (širi kontekst)'));
      children.push(
        tableFromData(
          ['Kategorija', '15 min', '10 min', '5 min'],
          carRows.map((r) => [r.label, cell(r.min15), cell(r.min10), cell(r.min5)]),
          { aligns: ['left', 'right', 'right', 'right'] }
        ),
        afterTable()
      );
    }
  }
  // Ista napomena u sva tri formata: minute prate mrežu putova, udaljenosti su zračne.
  if (walkTable.note && walkTable.rows.length > 0) {
    children.push(caption(walkTable.note, { sizePt: 7.5 }));
  }

  // „Provjereno, nema" (zadatak A): rečenica je sastavljena u modelu
  // (formatCheckedEmptyNote — A6 formulacija i skraćivanje), ovdje se samo
  // ispisuje — ispod tablice sadržaja, na istom mjestu kao u PDF-u (1.2).
  // Odgovara na tiho pitanje čitatelja: „a gdje je sve ostalo?"
  if (reportModel?.checkedEmptyNote) {
    children.push(caption(reportModel.checkedEmptyNote));
  }

  // 1.3 Obrazovne institucije u krugu od 500 m — broken down by subtype
  // (Vrtići, Osnovne škole, Srednje škole, Fakulteti) instead of one generic
  // "Vrtić: 110" row, which conflated everything from the OSM education
  // category into a single number.
  const eduCategories = categoryEntries.filter((c) => categoryEntryLooksEducational(c, categoryMetaById));

  // Bucketing lives in ./educationBuckets so DOCX, PDF and the web snapshot
  // classify identically. Table name is authoritative (Kindergarden → vrtić),
  // then category semantic tags, then keywords; anything left over becomes
  // "Ostale obrazovne ustanove" rather than being guessed into a real level.
  //
  // MODEL IMA PREDNOST (isto pravilo kao `informationLayers`): samo model zna
  // izokronu od 15 minuta, pa samo on može razvrstati po DOSEGU umjesto po
  // krugu. Vlastiti izvod ostaje kao rezerva za pozive bez modela i tada reže
  // na 500 m — a naslov sekcije onda tako i glasi, pa čitatelj zna kojom je
  // mjerom brojka dobivena.
  const eduBuckets = reportModel?.education ?? buildEducationBuckets({
    eduCategories,
    categoryMetaById,
    radiusKm: EDU_RADIUS_KM,
  });

  children.push(subSec('1', `Obrazovne institucije ${eduBuckets.reachLabel}`, 'education'));

  if (eduCategories.length > 0) {
    children.push(
      tableFromData(
        ['Vrsta ustanove', `Broj unutar ${eduBuckets.reachShort}`, 'Najbliža'],
        // „Najbliža" se više ne prazni na crticu kad razine nema u radijusu:
        // `formatEducationNearest` tada posegne za najbližom IZVAN zone, koja
        // je ionako već u podacima (dohvat je 15-minutna izokrona, ne krug od
        // 500 m). Formatiranje je zajedničko s PDF-om i webom — v. modul.
        eduBuckets.summary.map((row) => [
          row.category,
          String(row.count),
          formatEducationNearest(row),
        ]),
        { aligns: ['left', 'right', 'right'] }
      ),
      afterTable()
    );

    eduBuckets.topByCategory.forEach((block) => {
      children.push(tertiaryHeading(`${block.category} — najbliže`));
      children.push(
        tableFromData(
          ['Naziv', 'Udaljenost'],
          block.rows.map((r) => [r.name, r.distanceM != null ? `${r.distanceM} m` : '—']),
          { headerColor: PDF_LOOK.headBlue }
        ),
        afterTable()
      );
    });

    // "Nedostaje srednjih škola u blizini." Closes the report's narrative loop
    // — and now names the nearest one instead of saying it is "somewhere
    // outside the zone". Rečenicu sastavlja model, ne generator.
    const eduMissingNote = formatEducationMissingNote(eduBuckets.summary, eduBuckets.reachLabel);
    if (eduMissingNote) {
      children.push(caption(eduMissingNote));
    }
  } else {
    children.push(
      caption('Prema podacima na karti nisu prepoznate obrazovne institucije u zadanom radijusu (škole, vrtići, fakulteti).')
    );
  }

  // 1.4 Pokrivenost prostora u radijusu od 500 m parkovima i drvećem
  children.push(subSec('1', 'Pokrivenost prostora u radijusu od 500 m parkovima i drvećem', 'parks_greenery'));
  // Isti izbor kao model — privatni uži popis je izbacivao travnate površine.
  const allGreenCov = selectGreenCoverage(coverageByConfiguration, categoryMetaById);
  if (allGreenCov.length > 0) {
    children.push(
      tableFromData(
        ['Tip', 'Radijus analize', 'Pokrivenost'],
        allGreenCov.map((gc) => [gc.displayName, `${gc.analysisRadiusMeters} m`, pctHr(gc.coveragePercent)]),
        { headerColor: PDF_LOOK.headGreen }
      ),
      afterTable()
    );
  } else {
    children.push(caption('Podaci o pokrivenosti zelenilom nisu konfigurirani za ovu lokaciju.'));
  }

  // Osunčanost je u Wordu zasebna sekcija 5 („Sjene i osunčanost"), iza
  // zaključka — v. dolje.

  // 1.5 Teritorijalna pripadnost, blizina značajnih objekata i rizici
  children.push(subSec('1', 'Teritorijalna pripadnost, blizina značajnih objekata i rizici lokacije', 'zones_membership'));
  children.push(
    caption('Rizici uključuju: potres, poplave, klizišta, buku i indeks kriminala (gdje su podaci dostupni).')
  );
  /* Iz modela kad postoji (isti izvod kao web). Retci „Nema podataka" se
     izostavljaju: drugi grad nema kartu park-šuma, a „Park prirode — Nema
     podataka" čitatelj čita kao da je nešto provjereno i nije nađeno. */
  const zoneRows = (reportModel?.zoneChecks ?? zoneChecks)
    .filter((z) => z && z.status && z.status !== 'Nema podataka');
  if (zoneRows.length > 0) children.push(tertiaryHeading('Lokacija unutar zona'));
  // Buka ima vlastitu tablicu (strategijska karta) odmah ispod; redak
  // „Područje ugroženo bukom — Nema podataka" uz 65 dB u toj tablici čita se
  // kao proturječje, pa ga ovdje nema kad karta buke postoji.
  const hasSkbNoise = !!(zagrebSkbWmsInfo && !zagrebSkbWmsInfo.loading && !zagrebSkbWmsInfo.error && zagrebSkbWmsInfo.noiseRazinaDb);
  const zoneStatusText = (status) =>
    status === 'Unutar zone' ? 'Da'
      : status === 'U blizini' ? 'U blizini (ne utječe na nekretninu)'
        : status;
  const zoneTableRows = zoneRows.filter((z) => !(hasSkbNoise && /bukom/i.test(z.label)));
  if (zoneTableRows.length > 0) {
    children.push(
      tableFromData(
        ['Zona / područje', 'Status'],
        zoneTableRows.map((z) => [z.label, zoneStatusText(z.status)]),
        { headerColor: PDF_LOOK.headSlate }
      ),
      afterTable()
    );
  }
  // Granica: 1.5 nosi zone; crime/earthquake/env_risks/spatial_notes ispod su
  // odvojeni ključevi. Bez nje bi gašenje zones_membership (posebice kad buka
  // nema podataka pa nema ni 1.6 L2 markera) pobrisalo sve do 1.7.
  children.push(sectionBoundary(2));

  // ── Buka (strategijska karta — WMS SKB) — moved into its own 1.6 below ───
  // Mirrors PDF generator. Data shape from fetchSkbNoiseForLocation():
  //   noiseRazinaDb[transport][timeSlot] = number | null
  // Transports: cesta / industrija / tramvaj / zeljeznica
  // Time slots: Lday / Lden / Leve / Lnight (in dB).
  // The WMS query already samples a ~65m bbox around the point, so a
  // building-sized neighbourhood is averaged by the WMS server. If the user
  // wants strict "max across building", that needs a building-polygon GFI
  // query — out of scope for this pass; flagged for future work.
  if (
    zagrebSkbWmsInfo &&
    !zagrebSkbWmsInfo.loading &&
    !zagrebSkbWmsInfo.error &&
    zagrebSkbWmsInfo.noiseRazinaDb
  ) {
    // 1.6 Posebna tablica buke (strategijska karta SKB)
    children.push(subSec('1', `${ZAGREB_SKB_NOISE_TITLE_HR} na lokaciji`, 'noise'));
    const slots = ZAGREB_SKB_TIME_SLOT_VALUES;
    const noiseRows = ZAGREB_SKB_TRANSPORT_ORDER.map((tk) => {
      const label = ZAGREB_SKB_TRANSPORT_LABELS_HR[tk] || tk;
      return [
        label,
        ...slots.map((ts) => {
          const v = zagrebSkbWmsInfo.noiseRazinaDb[tk]?.[ts];
          return formatSkbDbCell(v);
        }),
      ];
    });
    children.push(
      tableFromData(['Tip prometa', ...slots], noiseRows, {
        aligns: ['left', 'right', 'right', 'right', 'right'],
      })
    );
    if (zagrebSkbWmsInfo.lat != null && zagrebSkbWmsInfo.lng != null) {
      children.push(
        caption(
          `Točka upita: ${Number(zagrebSkbWmsInfo.lat).toFixed(5)}, ${Number(zagrebSkbWmsInfo.lng).toFixed(5)} · Izvor: Geoportal Grada Zagreba (strategijska karta buke).`
        )
      );
    } else {
      children.push(caption('Izvor: Geoportal Grada Zagreba (strategijska karta buke).'));
    }
    children.push(afterTable());
  } else if (zagrebSkbWmsInfo?.error) {
    children.push(subSec('1', 'Posebna tablica buke na lokaciji', 'noise'));
    children.push(caption(`Podaci o buci nisu dostupni: ${zagrebSkbWmsInfo.error}`));
  }
  // Granica: 1.6 je buka; L3 blokovi ispod (kriminal, potres, rizici, planovi)
  // su odvojeni ključevi — gašenje buke ih ne smije odnijeti.
  children.push(sectionBoundary(2));

  // ── Indeks kriminala (iz Police_station_area poligona) ──────────────────
  // Source: configured polygon layer carrying a per-PU crime rate column.
  // Section is silently skipped when no police polygon contains the location
  // (e.g. address outside Zagreb where this dataset doesn't exist).
  //
  // GATED on CRIME_UNIT_VERIFIED: the observed value (60.8) does not match
  // MUP's per-100 000 offence figures and may in fact be a clearance rate,
  // in which case higher is BETTER and the wording below has the sign
  // backwards. See reportContent.CRIME_UNIT_VERIFIED and PLAN-report-v3.md §4.
  const crime = CRIME_UNIT_VERIFIED ? extractCrimeFromPoliceAreas(configPolygons) : null;
  if (crime) {
    children.push(tertiaryHeading('Indeks kriminala', 'crime'));
    const puPart = crime.puName ? ` (${crime.puName})` : '';
    children.push(
      para(
        `Indeks kriminala za područje${puPart}: ${decHr(crime.rate)} — ${crime.level}.`,
        { bold: true, color: BRAND.textHeading }
      )
    );
    children.push(
      caption(
        'Vrijednost je relativan pokazatelj prijavljenih incidenata na razini policijske postaje. Niže je bolje. Izvor: javno dostupni podaci po PU.'
      )
    );
    children.push(afterTable());
  }

  // ── Potresna aktivnost (najveci_intenzitet_potresa_poligoni) ────────────
  // The hand-written reference report says "MSC ljestvica" — that scale does
  // not exist. The real ones are MCS (Mercalli–Cancani–Sieberg), MSK
  // (Medvedev–Sponheuer–Karnik) and EMS. Croatian seismic-hazard maps are
  // normally MSK-64; MCS is used for quick assessment. We no longer name a
  // scale we cannot verify from the source layer — if the layer carries one,
  // it comes through in `podkategorija`/`opis`.
  // We surface the raw `intenzitet` value plus optional `opis` and
  // `podkategorija` columns when present.
  // Iz modela kad postoji — isti potres kao na webu i u SWOT prijetnjama.
  const quake = reportModel?.earthquake ?? extractEarthquakeIntensity(configPolygons, selectedLocation);
  if (quake) {
    children.push(tertiaryHeading('Potresna aktivnost', 'earthquake'));
    children.push(
      para(
        `Najveći očekivani intenzitet potresa: ${quake.intenzitet}.`,
        { bold: true, color: BRAND.textHeading }
      )
    );
    if (quake.podkategorija) {
      children.push(para(`Kategorija: ${quake.podkategorija}`, { sizePt: 10 }));
    }
    if (quake.opis) {
      children.push(
        para(quake.opis, { italics: true, color: BRAND.textBody, alignment: 'justified' })
      );
    }
    children.push(
      caption('Izvor: sloj seizmičke ugroženosti (najveći zabilježeni makroseizmički intenzitet).')
    );
    children.push(afterTable());
  }

  const riskCategories = scores.filter((s) => categoryShowsNegativeImpact(s));
  children.push(tertiaryHeading('Okolišni rizici (iz ocjena kategorija)', 'env_risks'));
  if (riskCategories.length > 0) {
    children.push(
      tableFromData(
        ['Rizik', 'Procjena', 'Ocjena'],
        riskCategories.map((s) => {
          const val = s.score ?? 0;
          // Inverted scale — see scoreCategoryFlags.riskLevelFromNegativeScore.
          const level = riskLevelFromNegativeScore(s);
          return [getScoreCategoryDisplayName(s, categoryMetaById), level, `${decHr(val)}/10`];
        }),
        { headerColor: PDF_LOOK.headRed }
      ),
      afterTable()
    );
  } else {
    // Scoped wording. The old text was "Okolišni rizici: niski / nisu
    // detektirani." — a flat claim that directly contradicted the noise and
    // seismic blocks printed immediately above it (e.g. 65 dB Lden road noise
    // plus "područje ugroženo bukom" still produced "rizici niski"). This
    // branch only knows about scored categories, so it may only speak about
    // those; noise/seismic/crime have their own sections and their own verdicts.
    children.push(
      caption(
        'Među ocijenjenim kategorijama nije zabilježen nijedan negativan čimbenik. Buka, seizmička ugroženost i sigurnost prikazani su u zasebnim odjeljcima iznad i nisu obuhvaćeni ovom ocjenom.'
      )
    );
  }

  if (locationNotesByEntity.length > 0) {
    // Filter out notes that add no value:
    //   • empty / trailing-colon notes ("Stopa kriminala na području:")
    //   • the trivial "Lokacija pripada naselju" note — every point belongs to
    //     some settlement, so the note carries zero information.
    const TRIVIAL_NOTES = [
      /^lokacija\s+pripada\s+naselju\.?$/i,
      /^pripada\s+naselju\.?$/i,
    ];
    const validNotes = locationNotesByEntity.filter((n) => {
      const text = String(n.note || '').trim();
      if (!text || text.endsWith(':')) return false;
      if (TRIVIAL_NOTES.some((re) => re.test(text))) return false;
      return true;
    });
    if (validNotes.length > 0) {
      children.push(tertiaryHeading('Napomene iz prostornih podataka', 'spatial_notes'));
      children.push(
        tableFromData(
          ['Kategorija', 'Napomena'],
          validNotes.map((n) => [n.displayName, n.note])
        ),
        afterTable()
      );
    }
  }

  // Only show planned zones the point is actually inside — a single point
  // can't be inside 35 non-overlapping zoning polygons simultaneously.
  // Zones "nearby" (within the analysis radius but not containing the point)
  // are noise and confuse the reader.
  const plannedZones = (configPolygons || []).filter(
    (p) =>
      p.tableName &&
      (p.tableName.toLowerCase().includes('_plan') || p.tableName.toLowerCase().includes('namjena')) &&
      p.containsSearchedLocation === true &&
      p.columnValues?.length > 0
  );
  if (plannedZones.length > 0) {
    const seen = new Set();
    const planRows = [];
    plannedZones.forEach((p) => {
      const pairs = getConfigurableColumnPairs(p);
      const name =
        pairs.length > 0 ? pairs[0].value : p.columnValues?.length > 0 ? p.columnValues[0] : p.categoryName || p.tableName;
      const key = `${p.categoryName || ''}-${p.tableName}-${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      planRows.push([name, p.containsSearchedLocation ? 'Unutar zone' : 'U blizini']);
    });
    if (planRows.length > 0) {
      children.push(tertiaryHeading('Prostorni planovi — planirani slojevi u blizini', 'planned_projects'));
      children.push(tableFromData(['Projekt / zona', 'Status'], planRows), afterTable());
      // Same caveat the PDF prints under 1.5.
      children.push(
        caption(
          'Napomena: informacije o prostornim planovima temelje se na dostupnim javnim podacima i ne moraju odražavati najnovije izmjene.',
          { sizePt: 8 }
        )
      );
    }
  }

  /* Planirani gradski zahvati u blizini (faza D) — rečenice GOTOVE iz modela
     (`reportModel.plannedProjects[].text`: udaljenost, smjer, faza, izvor s
     godinom). Generator ne slaže tekst ni ne računa udaljenost. Isti ključ
     `planned_projects` kao tablica zona iznad, pa ih Manager gasi zajedno;
     vlastiti L3 marker drži da sadržaj ne procuri u prethodni blok. Ocjena se
     ne mijenja — blok je informativan. */
  const modelPlannedProjects = reportModel?.plannedProjects;
  if (modelPlannedProjects?.length > 0) {
    children.push(tertiaryHeading(PLANNED_PROJECTS_TITLE, 'planned_projects'));
    children.push(...bulletParas(modelPlannedProjects.map((p) => p.text)));
    children.push(caption(PLANNED_PROJECTS_NOTE, { sizePt: 8 }));
  }

  const isInfoOnly = (i) => i?.isInformationOnly === true || i?.IsInformationOnly === true;
  const TECH_LABEL_RE = /^(id|gid|geom|geometry|wkt|wkb|hash|uuid)$/i;
  const GEOM_VALUE_RE = /^(polygon|multipolygon|linestring|multilinestring|point|multipoint|geometrycollection|srid=)/i;
  const smartPairs = (item) =>
    getConfigurableColumnPairs(item).filter((p) => {
      const lbl = String(p.name || '').trim();
      const val = String(p.value || '').trim();
      if (!lbl || !val || val === '—') return false;
      if (TECH_LABEL_RE.test(lbl)) return false;
      if (GEOM_VALUE_RE.test(val)) return false;
      return true;
    });

  const infoOnlyByCategory = [];
  (categoryEntries || []).forEach(({ category, items }) => {
    const infoOnly = (items || []).filter(isInfoOnly);
    if (infoOnly.length > 0) infoOnlyByCategory.push({ category, items: infoOnly });
  });

  /* PLAN-narativ-ocjene (spajanje izvoda): kad postoji model, informativni
     slojevi se čitaju IZ NJEGA — isti izvod (collapsePolygonInfoLayer +
     formatMultiZoneSummary, uz izostavljanje slojeva prikazanih u 1.5) koji
     crta InfoLayers na oba ekrana. Vlastiti izvod ispod ostaje samo za pozive
     bez modela (ad-hoc izvoz, stari testovi); prije spajanja je ta kopija
     drukčije sažimala poligone i ponovno ispisivala potres koji je model već
     premjestio u 1.5 — dva mjesta u istom dokumentu s različitim popisom. */
  const modelInfoLayers = reportModel?.informationLayers;

  if (modelInfoLayers?.length > 0 || infoOnlyByCategory.length > 0) {
    // tt(): null-safe wrapper. `t` is optional on the function call (e.g. when
    // tests render without an i18n context). Croatian fallback keeps DOCX
    // consistent with the rest of the report when no translator is supplied.
    const tt = (key, fallback, opts) =>
      (t ? t(key, { defaultValue: fallback, ...(opts || {}) }) : null) || fallback;

    const sectionTitle = tt('informationLayers.title', 'Informativni slojevi');
    const sectionHint = tt(
      'informationLayers.hint',
      'Slojevi označeni kao informativni — ne ulaze u izračun ocjene, ali nose kontekstualne podatke za lokaciju (npr. namjena prostora, status zone, napomene).'
    );
    const categorySuffix = tt('informationLayers.categorySuffix', 'informativno');
    const configHintLabel = tt('informationLayers.configHint', 'Konfiguracija (tehnički sloj):');
    const insideLabel = tt('informationLayers.inside', 'Unutar zone');
    const outsideLabel = tt('informationLayers.outside', 'Izvan zone');
    const itemFallback = tt('informationLayers.itemFallback', 'Stavka');
    const attributeCol = tt('informationLayers.attributeColumn', 'Atribut');
    const valueCol = tt('informationLayers.valueColumn', 'Vrijednost');

    // 1.7 Informativni slojevi (kontekst) — NE "budući zahvati": taj naziv ne
    // odgovara sadržaju, a ključ planned_projects bi ovdje uključivao/isključivao
    // krivi blok (tablica planiranih zona ima svoj L3 ključ gore).
    children.push(subSec('1', sectionTitle, 'info_layers'));
    children.push(caption(sectionHint));

    if (modelInfoLayers?.length > 0) {
      /* IZ MODELA — granu vodi `rawCategory` ključ, ne prijevodni naziv.
         locationNote se ispisuje (PDF ju je i dosad ispisivao); ograda na 8
         stavaka i „+N dodatnih" slijedi ugovor PDF-a. */
      modelInfoLayers.forEach((layer) => {
        children.push(para(`${layer.category} — ${categorySuffix}`, { bold: true, sizePt: 10, color: '000000', beforeTwip: 120, afterTwip: 40, keepNext: true }));
        // Naziv tablice u bazi („Settlements", „Planirana_namjena") je
        // tehnički podatak za operatera — kupcu ne govori ništa.
        if (layer.multiZoneSummary) {
          children.push(caption(`Podjela po zonama: ${layer.multiZoneSummary}`, { sizePt: 8, color: '0369A1', afterTwip: 40 }));
        }
        layer.items.slice(0, 8).forEach((item) => {
          // „[Unutar zone]" se ne ispisuje: sekcija i tako navodi samo slojeve
          // koji se odnose na lokaciju. Udaljenost točkastih stavki ostaje.
          // Naslov stavke jednak nazivu sloja se izostavlja (dvaput isto).
          let statusLabel = '';
          if (!item.isPolygon && item.distanceM != null) {
            statusLabel = item.distanceM < 1000
              ? `${item.distanceM} m`
              : `${decHr(item.distanceM / 1000, 2)} km`;
          } else if (item.isPolygon && item.containsSearchedLocation === false) {
            statusLabel = outsideLabel;
          }
          const sameAsLayer = String(item.title || '').trim().toLowerCase() === String(layer.category || '').trim().toLowerCase();
          if (!sameAsLayer || statusLabel) {
            children.push(para(statusLabel ? `${item.title}   [${statusLabel}]` : item.title, { sizePt: 9, indentLeft: 160, afterTwip: 60, keepNext: true }));
          }
          if (item.columns?.length > 0) {
            children.push(
              tableFromData([attributeCol, valueCol], item.columns.map((c) => [c.name, c.value]), { headerColor: PDF_LOOK.headGrey }),
              afterTable()
            );
          }
          // „Lokacija pripada naselju" i slične napomene sloja naselja ne nose
          // ništa što tablica atributa iznad već ne kaže.
          if (item.locationNote && !/^lokacija\s+pripada\s+naselju\.?$/i.test(String(item.locationNote).trim())) {
            children.push(caption(item.locationNote, { sizePt: 8, color: '0369A1' }));
          }
        });
        if (layer.items.length > 8) {
          children.push(caption(`+ ${layer.items.length - 8} dodatnih stavaka (puni prikaz u aplikaciji)`));
        }
        children.push(afterTable());
      });
    } else {
    infoOnlyByCategory.forEach(({ category, items }) => {
      const displayCat = items[0]
        ? getCategoryDisplayName(items[0])
        : getCategoryDisplayName({ categoryName: category });
      const cfgHint = items[0]?.tableName
        ? `${configHintLabel} ${items[0].tableName}`
        : null;

      // Collapse polygon-based info layers to avoid duplicate / noisy output.
      //
      // Two strategies depending on layer type:
      //   • Land-use / korištenje površina layers: the building may genuinely
      //     span multiple zones (e.g. 70 % residential, 30 % park). Keep ALL
      //     containing polygons — they represent distinct zones the building
      //     overlaps with, and we want to show each one.
      //   • Settlement / admin layers: a point is in exactly one settlement.
      //     Prefer the ground-truth match against the address, else first.
      //   • Other layers: single best match.
      const polygonItems = items.filter((it) => it.type === 'polygon');
      const nonPolygonItems = items.filter((it) => it.type !== 'polygon');

      // Configuration-driven: AllowMultipleContaining (DB flag on Configuration
      // table) tells us whether this layer genuinely allows a point to sit
      // inside multiple polygons (e.g. koristenje_povrsina where a building
      // footprint straddles zones). When false (default), we collapse to ONE
      // polygon per layer — the safe default for non-overlapping zoning layers.
      const allowMulti = items[0]?.allowMultipleContaining === true;

      let resolvedPolygons = polygonItems;
      if (polygonItems.length > 0) {
        const inside = polygonItems.filter((it) => it.containsSearchedLocation === true);
        if (inside.length > 0) {
          if (allowMulti) {
            // Config says this layer allows multiple containing polygons
            resolvedPolygons = inside;
          } else {
            // Collapse to one — non-overlapping layer. Warn if multiple were found
            // so the operator can check the configuration (maybe set AllowMultipleContaining=true).
            if (inside.length > 1) {
              console.warn(
                `[DOCX Report] Layer "${displayCat}" (table: ${items[0]?.tableName || '?'}) ` +
                `has ${inside.length} containing polygons but AllowMultipleContaining=false. ` +
                `Collapsing to 1. If this layer genuinely overlaps, set AllowMultipleContaining=true ` +
                `in the Configuration table.`
              );
            }
            let bestMatch = null;
            if (settlement) {
              const norm = (s) => String(s || '').toLowerCase().replace(/["„""]/g, '').trim();
              const target = norm(settlement);
              bestMatch = inside.find((it) => {
                const friendly = norm(it.userFriendlyName ?? it.UserFriendlyName ?? '');
                if (friendly && (friendly === target || friendly.includes(target) || target.includes(friendly))) return true;
                const pairs = smartPairs(it);
                return pairs.some((p) => {
                  const v = norm(p.value);
                  return v && (v === target || v.includes(target) || target.includes(v));
                });
              });
            }
            resolvedPolygons = [bestMatch || inside[0]];
          }
        } else {
          // No polygon contains the point — keep the closest "nearby" polygon.
          resolvedPolygons = polygonItems.slice(0, 1);
        }
      }

      const workingItems = [...resolvedPolygons, ...nonPolygonItems];

      children.push(tertiaryHeading(`${displayCat} — ${categorySuffix}`));
      if (cfgHint) children.push(caption(cfgHint));
      // Secondary dedup catches identical attribute combinations across remaining
      // items (rare, but cheap to guard against).
      const dedupSeen = new Set();
      const uniqueItems = workingItems.slice(0, 8).filter((item) => {
        const pairs = smartPairs(item);
        const key = pairs.map((p) => `${p.name}=${p.value}`).join('|');
        if (dedupSeen.has(key)) return false;
        dedupSeen.add(key);
        return true;
      });
      uniqueItems.forEach((item) => {
        const pairs = smartPairs(item);
        const friendly = String(item.userFriendlyName ?? item.UserFriendlyName ?? '').trim();
        const title =
          friendly ||
          (pairs[0]?.value && String(pairs[0].value)) ||
          item.tableName ||
          itemFallback;
        let statusLabel = '';
        if (item.type === 'polygon') {
          if (item.containsSearchedLocation === true) statusLabel = insideLabel;
          else if (item.containsSearchedLocation === false) statusLabel = outsideLabel;
        } else if (typeof item.distance === 'number' && Number.isFinite(item.distance)) {
          const m = Math.round(item.distance * 1000);
          statusLabel = distanceHr(m);
        }
        children.push(para(statusLabel ? `${title}  [${statusLabel}]` : title));
        if (pairs.length > 0) {
          children.push(tableFromData([attributeCol, valueCol], pairs.map((p) => [p.name, p.value]), { headerColor: PDF_LOOK.headGrey }), afterTable());
        }
      });
      children.push(afterTable());
    });
    } // kraj legacy grane (bez modela)
  }

  // "Usporedba lokacija" (A/B/C) lives in section 4; the user's own commute
  // destinations ("Put do posla") close section 2, after the four fixed
  // directions — as in the PDF.

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 2 — PROMETNA POVEZANOST LOKACIJE (4 smjera × doba dana)
  // ═══════════════════════════════════════════════════════════════════════
  // Za svaki smjer (Centar / Zapad / Istok / Jug):
  //   2.x   — udaljenost i trajanje: auto (tipičan termin), pješice
  //   2.x.1 — javni prijevoz po terminima
  //   2.x.2 — prognoza za auto po terminima
  //
  // PODACI SU IZ MODELA (`reportModel.cityConnections`, v. cityConnections.js).
  // Ovdje je Word sam zvao TomTom (20 poziva po izvozu), s vremenom polaska
  // koje je backend pomicao za dva sata, „radnim danom" koji je bio danas i kad
  // je 08:00 prošlo, i glavnom brojkom s prometom u trenutku izrade.
  children.push(sec('2', 'Prometna povezanost lokacije'));

  const connections = reportModel?.cityConnections ?? null;
  const centre = centerConnection(connections);
  const sampleLabel = new Map((connections?.samples || []).map((s) => [s.key, s.label]));

  /* Pregled svih smjerova na jednom mjestu, prije pojedinačnih podsekcija.
     Stoji pod naslovom sekcije 2 (bez vlastitog ključa), pa ga filtar sekcija
     ne bi uklonio — brave se zato provjeravaju ovdje: auto u terminu je
     prometna prognoza, javni prijevoz ima svoj ključ. */
  if (secOn('commute_jobs')) {
    children.push(...barChartBlocks(cityConnectionsChart(connections, {
      includeCar: secOn('traffic_forecasts'),
      includeTransit: secOn('public_transport'),
    })));
  }

  (connections?.destinations || []).forEach((r) => {
    // Natpis kakav jest („Centar grada — Trg bana Jelačića"); spušten u mala
    // slova davao je „sa centar grada — trg bana jelačića".
    const heading = subSec('2', `Prometna povezanost: ${r.label}`, 'commute_jobs');
    const subNum = heading.__ddNum;
    children.push(heading);

    // 2.x — udaljenost + auto (tipičan termin) + pješice
    const overallRows = [];
    if (r.car) {
      overallRows.push([
        `Automobil (${connections.typicalCarLabel})`,
        r.car.km != null ? `${decHr(r.car.km)} km` : '—',
        formatMinutes(r.car.minutes),
      ]);
    }
    if (r.walk) {
      overallRows.push([
        'Pješice',
        r.walk.km != null ? `${decHr(r.walk.km)} km` : '—',
        formatMinutes(r.walk.minutes),
      ]);
    }
    if (overallRows.length > 0) {
      children.push(
        tableFromData(['Način prijevoza', 'Udaljenost', 'Trajanje'], overallRows, {
          aligns: ['left', 'right', 'right'],
        }),
        afterTable()
      );
    } else {
      children.push(caption('Nije moguće izračunati osnovne podatke za ovu destinaciju.'));
    }

    // 2.x.1 — javni prijevoz po dijelovima dana
    children.push(subSubSec(`${subNum}.1`, 'Javni prijevoz u različito doba dana', 'public_transport'));
    if (r.transitByTime.some((t) => t.minutes != null)) {
      children.push(
        tableFromData(
          ['Vrijeme polaska', 'Trajanje', 'Načini prijevoza'],
          r.transitByTime.map((t) => [
            sampleLabel.get(t.key) || t.key,
            t.minutes != null ? formatMinutes(t.minutes) : '—',
            t.modes || '—',
          ]),
          { aligns: ['left', 'right', 'left'] }
        ),
        afterTable()
      );
    } else {
      children.push(caption('Podaci o javnom prijevozu nisu dostupni za ovu destinaciju.'));
    }

    // 2.x.2 — auto prognoze po dijelovima dana
    children.push(subSubSec(`${subNum}.2`, 'Prometne prognoze za automobil u različito doba dana', 'traffic_forecasts'));
    if (r.carByTime.some((t) => t.minutes != null)) {
      children.push(
        tableFromData(
          ['Vrijeme polaska', 'Predviđeno trajanje'],
          r.carByTime.map((t) => [
            sampleLabel.get(t.key) || t.key,
            t.minutes != null ? formatMinutes(t.minutes) : '—',
          ]),
          { aligns: ['left', 'right'] }
        ),
        afterTable()
      );
    } else {
      children.push(caption('Prognoze automobilskog prometa nisu dostupne (TomTom traffic API).'));
    }
  });
  if (connections?.note) {
    children.push(caption(connections.note, { sizePt: 7.5 }));
  } else if (!connections) {
    children.push(caption('Prometna povezanost s ključnim točkama grada trenutno nije dostupna (usluga rutiranja nije odgovorila).'));
  }

  // ── Put do posla — the user's own destinations ─────────────────────────
  // The PDF has always printed these (its 2.2). The Word file received the
  // same `commuteJobs` and dropped them: the comment here claimed they were
  // "folded into" the four fixed directions, which they are not.
  if ((commuteJobs || []).length > 0) {
    children.push(subSec('2', 'Put do posla', 'commute_jobs'));
    const withCar = commuteJobs.filter((j) => j.carTimeMin != null);
    const withWalk = commuteJobs.filter((j) => j.walkTimeMin != null);
    const summaryRows = [];
    if (withCar.length > 0) {
      summaryRows.push(['Prosječno vrijeme (automobil)', formatMinutes(withCar.reduce((a, j) => a + j.carTimeMin, 0) / withCar.length)]);
    }
    if (withWalk.length > 0) {
      summaryRows.push(['Prosječno vrijeme (pješke)', formatMinutes(withWalk.reduce((a, j) => a + j.walkTimeMin, 0) / withWalk.length)]);
    }
    if (summaryRows.length > 0) {
      children.push(
        tableFromData(['Pokazatelj', 'Vrijednost'], summaryRows, { aligns: ['left', 'right'], headerColor: PDF_LOOK.headBlue }),
        afterTable()
      );
    }
    const dayLabel = (slot) => `${slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan'} ${slot.time}`;
    commuteJobs.forEach((job) => {
      children.push(para(job.label, { bold: true, sizePt: 10, color: '000000', afterTwip: 60, keepNext: true }));
      const rows = [];
      if (job.carDistanceKm != null && job.carTimeMin != null) {
        rows.push(['Automobil', `${decHr(job.carDistanceKm)} km`, formatMinutes(job.carTimeMin)]);
      }
      if (job.walkDistanceKm != null && job.walkTimeMin != null) {
        rows.push(['Pješice', `${decHr(job.walkDistanceKm)} km`, formatMinutes(job.walkTimeMin)]);
      }
      if (rows.length > 0) {
        children.push(
          tableFromData(['Način prijevoza', 'Udaljenost', 'Trajanje'], rows, { aligns: ['left', 'right', 'right'] }),
          afterTable()
        );
      }
      if (secOn('traffic_forecasts') && job.carTomTomSchedules?.length) {
        children.push(caption('Prometne prognoze (automobil):', { afterTwip: 40, keepNext: true }));
        children.push(
          tableFromData(
            ['Vrijeme', 'Odlazak', 'Povratak'],
            job.carTomTomSchedules.map((slot) => [
              dayLabel(slot),
              slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '—',
              slot.fromDurationMin != null ? formatMinutes(slot.fromDurationMin) : '—',
            ]),
            { aligns: ['left', 'right', 'right'] }
          ),
          afterTable()
        );
      }
      if (secOn('public_transport') && job.otpSchedules?.length) {
        children.push(caption('Javni prijevoz:', { afterTwip: 40, keepNext: true }));
        children.push(
          tableFromData(
            ['Vrijeme', 'Odlazak', 'Povratak', 'Način'],
            job.otpSchedules.map((slot) => [
              dayLabel(slot),
              slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '—',
              slot.fromDurationSec != null ? formatMinutes(slot.fromDurationSec / 60.0) : '—',
              slot.toModes || slot.fromModes || '—',
            ]),
            { aligns: ['left', 'right', 'right', 'left'] }
          ),
          afterTable()
        );
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 3 — TRŽIŠNA PROCJENA CIJENE KVADRATNOG METRA
  // ═══════════════════════════════════════════════════════════════════════
  children.push(sec('3', 'Tržišni kontekst — tražene cijene kvadratnog metra'));

  // ── Tržišni kontekst — €/m² za naselje (live MarketPrice aggregation) ────
  // Reference report cites two figures: the address's settlement and a
  // neighbouring one. We surface the primary settlement plus up to 3 nearest
  // alphabetical-neighbour rows from the same aggregation result, since a
  // strict "geographic neighbour" needs PostGIS ST_Touches that we don't have
  // exposed as an endpoint yet.
  // Fetch settlement + opcina stats in parallel. We surface BOTH levels: the
  // narrow settlement context (when we have data) and the wider opcina/county
  // context (always more comparable across cities). Opcina candidates use:
  // cityDistrict (e.g. "Maksimir") → city (e.g. "Grad Zagreb") → addr.county.
  //
  // PREFERRED PATH: the resolved market context from the model. It is a MEDIAN
  // filtered by geocode precision and resolved through the configured
  // MarketPriceLevels chain, and it states which level it landed on. The
  // legacy fetches below are an unfiltered MEAN over whatever
  // `stats-by-settlement` happens to hold, which is why the Word file used to
  // print a different price than the screen for the same address.
  const modelMarket = reportModel?.market ?? null;

  const opcinaTargets = [cityDistrict, city, addr.county, addr.state].filter(Boolean);
  const [marketStats, opcinaStats] = modelMarket
    ? [null, null]
    : await Promise.all([
        fetchMarketPricesForSettlement(settlement),
        fetchMarketPricesForOpcina(opcinaTargets),
      ]);

  const hasSettlementData = marketStats && (marketStats.primary || marketStats.all?.length > 0);
  const hasOpcinaData = opcinaStats && (opcinaStats.primary || opcinaStats.all?.length > 0);

  if (modelMarket) {
    // Same figures, same wording, same qualification as the web report.
    children.push(tertiaryHeading('Tržišni kontekst (oglasi, ne procjena vrijednosti)', 'market_prices'));
    if (modelMarket.hasMedian) {
      const rows = [
        [
          `${modelMarket.statLabel.charAt(0).toUpperCase()}${modelMarket.statLabel.slice(1)} cijene`,
          modelMarket.medianPricePerM2Formatted,
        ],
        ['Razina podatka', `${modelMarket.areaLabel} (${modelMarket.scopeLabel})`],
        ['Tip nekretnine', modelMarket.propertyTypeLabel],
        ['Broj oglasa', String(modelMarket.listingCount)],
      ];
      // Only stated when present — an absent range must not render as "—" next
      // to a confident-looking median.
      if (modelMarket.rangeFormatted) rows.push(['Raspon P25–P75', modelMarket.rangeFormatted]);
      if (modelMarket.period) rows.push(['Razdoblje oglasa', modelMarket.period]);
      children.push(
        tableFromData(['Pokazatelj', 'Vrijednost'], rows),
        afterTable()
      );
      children.push(...rangeChartBlocks(marketRangeChart(modelMarket)));
      children.push(caption(modelMarket.note));
    } else {
      children.push(
        caption(
          reportModel?.marketNote ||
            'Za ovu lokaciju trenutno nemamo dovoljno oglasa za procjenu tržišne cijene.'
        )
      );
    }
    children.push(
      caption('Izvor: agregacija oglasa u bazi DreamDwell. Riječ je o traženim cijenama iz oglasa, ne o ostvarenim transakcijama.')
    );
  } else if (hasSettlementData || hasOpcinaData) {
    children.push(tertiaryHeading('Prosječne cijene nekretnina', 'market_prices'));
    children.push(
      caption('Izvor: agregacija oglasa u bazi DreamDwell — uzima u obzir i novogradnju i starogradnju.')
    );

    // Combined headline rows: naselje (if data) + općina (if data).
    const headlineRows = [];
    if (marketStats?.primary) {
      const m = marketStats.primary;
      const avg = m.avgPricePerM2 != null ? Number(m.avgPricePerM2) : null;
      const cnt = m.listingCount ?? 0;
      headlineRows.push([
        `Naselje ${m.settlementName}`,
        avg != null ? `${avg.toFixed(2).replace('.', ',')} EUR/m²` : 'Nedovoljno podataka',
        String(cnt),
      ]);
    } else if (settlement) {
      headlineRows.push([`Naselje ${settlement}`, 'Nema podataka', '0']);
    }
    if (opcinaStats?.primary) {
      const o = opcinaStats.primary;
      const name = o.naziv ?? o.Naziv ?? o.zaLabele ?? o.ZaLabele ?? o.jmsIme ?? o.JmsIme ?? '—';
      const avg = (o.avgPricePerM2 ?? o.AvgPricePerM2);
      const cnt = (o.listingCount ?? o.ListingCount) ?? 0;
      headlineRows.push([
        `Općina ${name}`,
        avg != null ? `${Number(avg).toFixed(2).replace('.', ',')} EUR/m²` : 'Nedovoljno podataka',
        String(cnt),
      ]);
    }
    if (headlineRows.length > 0) {
      children.push(
        tableFromData(
          ['Razina', 'Prosjek EUR/m²', 'Broj oglasa'],
          headlineRows,
          { aligns: ['left', 'right', 'right'] }
        ),
        afterTable()
      );
    }

    // Show top 5 settlements with most listings as broader market context.
    const others = (marketStats?.all || [])
      .filter((s) => !marketStats.primary || s.settlementId !== marketStats.primary.settlementId)
      .sort((a, b) => (b.listingCount ?? 0) - (a.listingCount ?? 0))
      .slice(0, 5);
    if (others.length > 0) {
      children.push(caption('Šira slika tržišta (najveći broj oglasa po naseljima):'));
      children.push(
        tableFromData(
          ['Naselje', 'Prosjek EUR/m²', 'Broj oglasa'],
          others.map((s) => [
            s.settlementName,
            s.avgPricePerM2 != null
              ? Number(s.avgPricePerM2).toFixed(2).replace('.', ',')
              : '—',
            String(s.listingCount ?? 0),
          ]),
          { aligns: ['left', 'right', 'right'] }
        ),
        afterTable()
      );
    }
  } else {
    children.push(
      caption('Tržišni kontekst (cijene €/m²) trenutno nije dostupan za ovu lokaciju.')
    );
  }

  // ── Udaljenost do centra grada ─────────────────────────────────────────
  // Iz ISTOG retka kao 2.1 (`centerConnection` nad modelom): auto u tipičnom
  // terminu, javni prijevoz u 08:00, pješice. PDF i web čitaju isto.
  if (centre) {
    children.push(sectionBoundary(2));
    children.push(tertiaryHeading('Udaljenost do centra grada (Trg bana Jelačića)', 'center_distance'));
    const rows = [];
    if (centre.car) {
      rows.push([`Automobil (${connections.typicalCarLabel})`, centre.car.km != null ? `${decHr(centre.car.km)} km` : '—', formatMinutes(centre.car.minutes)]);
    }
    if (centre.transit) {
      rows.push([`Javni prijevoz${centre.transit.modes ? ` (${centre.transit.modes})` : ''}`, '—', formatMinutes(centre.transit.minutes)]);
    }
    if (centre.walk) {
      rows.push(['Pješice', centre.walk.km != null ? `${decHr(centre.walk.km)} km` : '—', formatMinutes(centre.walk.minutes)]);
    }
    if (rows.length > 0) {
      children.push(
        tableFromData(['Način prijevoza', 'Udaljenost', 'Trajanje'], rows, { aligns: ['left', 'right', 'right'] }),
        afterTable()
      );
    } else {
      children.push(caption('Nije moguće izračunati udaljenost do centra.', { color: PDF_LOOK.noData }));
    }
  }


  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 4 — ZAKLJUČAK I OPĆI DOJAM LOKACIJE
  // ═══════════════════════════════════════════════════════════════════════
  // Same blocks, same order and the same keys as the PDF's section 4:
  //   4.1 category_scores   bars + interpretation
  //       ai_insight        AI text (generated)
  //       impression        "Dostupnost sadržaja: X / 10" + model verdict
  //   4.2 wider_context · 4.3 practice_meaning · 4.4 walkability_15min
  //   4.5 lifestyle_profile · 4.6 swot · 4.7 who_is_it_for
  //   4.8 location_comparison · 4.9 expert_comment · 4.10 context_comparison
  // Numbers are assigned as blocks are written, so a missing block leaves no gap.
  // Before this, the Word file printed `expert_comment` over the AI text and
  // `impression` over the expert comment — switching a key off in Manager hid
  // a different block in each format.
  children.push(sec('4', 'Zaključak i opći dojam lokacije s preporukama i usporedbama'));

  // --- 4.1 Ocjene po kategorijama i tumačenje ---
  children.push(subSec('4', 'Ocjene po kategorijama i tumačenje', 'category_scores'));
  if (shownScores.length > 0) {
    // Broj i najbliži ispod svake ocjene su iz kruga od 15 min hoda (model,
    // `scoreReach`), ne iz radijusa ocjene (~2,5 km): „639 sadržaja" uz 149
    // dućana u tablici 1.4 bilo je napuhano i proturječno.
    const scoreReach = reportModel?.scoreReach || null;
    children.push(tertiaryHeading('Ocjene po kategorijama'));
    if (scoreReach?.note) children.push(caption(scoreReach.note, { sizePt: 8, afterTwip: 100 }));
    // Every scored category as a bar, highest first — risk categories too: on
    // their inverted scale 10 means the hazard is far away, so a long green
    // bar reads correctly. Their level is spelled out in 1.5.
    [...shownScores]
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .forEach((s) => {
        children.push(
          ...scoreBarBlock(
            getScoreCategoryDisplayName(s, categoryMetaById),
            s.score ?? 0,
            formatScoreCategoryMetaHr(s, scoreReach)
          )
        );
      });
  }
  {
    // Interpretation under the bars — the PDF's block, from the same helpers.
    const scoresForVerdict = shownScores.filter((s) => !categoryShowsNegativeImpact(s));
    const pzPct = primaryZonePercentile(scoresData?.primaryZoneKey, scoresData?.zonePercentiles);
    const verdictKey = computeVerdictKey(scoresData?.totalLocationScore, scoresData?.percentileRank, pzPct);
    if (verdictKey && t) {
      children.push(
        para(t('scoreResults.interpretationTitle', 'Zaključak'), {
          bold: true, sizePt: 11, color: BRAND.textHeading, beforeTwip: 240, afterTwip: 80, keepNext: true,
        })
      );
      /* Rečenica razreda („Lokacija je vrlo dobra — bolja od većine…") je
         izbačena iz izvještaja: ocjenjivala je, a ne mjerila. Ispod stoje
         postotak, skup s kojim se uspoređuje i najjače/najslabije kategorije. */
      /* Postotak i prosjek ispod njega moraju biti iz ISTOG skupa. Ovdje je
         stajao ukupni percentil nad cijelom mrežom („top 1 % — Zagreb i
         okolica"), a rečenica ispod je mjerila zonu („…unutar područja Grad
         Zagreb, prosjek 4,1/10"). Mreža pokriva županiju i većinom je
         neizgrađena, pa je ukupni postotak usporedba s praznim poljima. */
      const preferred = preferredPercentile(scoresData, zoneRanking);
      if (preferred) {
        children.push(caption(
          `Lokacija se nalazi unutar ${formatTopPercentile(preferred.percentile, preferred.zoneLabel ?? undefined)}.`,
          { sizePt: 8, color: '475569' }
        ));
        /* Metodologija uz postotak: koliko je lokacija uspoređeno i koliki je
           prosjek. Bez toga „top 4 %" zvuči dobro, ali se iz dokumenta ne da
           provjeriti. Rečenicu sastavlja model (`scoreBenchmarkNote`). */
        if (reportModel?.scoreBenchmarkNote) {
          children.push(caption(reportModel.scoreBenchmarkNote, { sizePt: 8, color: '475569' }));
        }
      }
      /* Bilješka o razlici zonskog i ukupnog postotka („94 % vs 99 %") ostaje
         samo na internom ekranu: u izvještaju je vraćala drugi skup odmah
         ispod „top 7 %", a kupac je čitao dvije brojke za istu tvrdnju. */
      /* Izbor je iz MODELA (`categoryDisplay`: poredak prednosti, bez skrivenih
         kategorija). Lokalni `sort` po ocjeni ostaje samo za poziv bez modela. */
      const byScore = (dir) => [...scoresForVerdict].sort((a, b) => dir * (Number(b.score ?? 0) - Number(a.score ?? 0))).slice(0, 2)
        .map((c) => ({ name: getScoreCategoryDisplayName(c, categoryMetaById), score: Number(c.score) }));
      const listed = (arr) => arr.map((c) => `${c.name} ${decHr(c.score)}`).join(', ');
      const topV = reportModel?.categoryDisplay?.strongest || byScore(1);
      const weakV = reportModel?.categoryDisplay?.weakest || byScore(-1);
      if (topV.length) {
        children.push(caption(`${t('scoreResults.interpretationTopCategory', 'Najjače kategorije')}: ${listed(topV)}`, { sizePt: 8, color: BRAND.scoreGood }));
      }
      if (weakV.length) {
        children.push(caption(`${t('scoreResults.interpretationWeakCategory', 'Slabije kategorije')}: ${listed(weakV)}`, { sizePt: 8, color: PDF_LOOK.listWarn }));
      }
    }
  }

  // --- AI tumačenje (generirano) ---
  // Once, here, as in the PDF. It used to print twice: on the "Sažetak analize"
  // page and again in section 4 under the `expert_comment` key.
  if (scoresData?.aiInsight?.text && String(scoresData.aiInsight.text).trim()) {
    // Granica: ai_insight je SIBLING bloku 4.1, ne njegovo dijete — bez nje
    // gašenje category_scores briše i AI tumačenje.
    children.push(sectionBoundary(2));
    const aiHead = para('AI tumačenje (generirano)', {
      bold: true, sizePt: 11, color: PDF_LOOK.aiTitle, heading: HeadingLevel.HEADING_3, beforeTwip: 240, afterTwip: 80, keepNext: true,
    });
    aiHead.__ddSec = { key: 'ai_insight', level: 3 };
    children.push(
      aiHead,
      caption('Sljedeći tekst generiran je pomoću AI-a na temelju strukturiranih podataka analize. Ne predstavlja službeno mišljenje niti pravno savjetovanje.', { sizePt: 8 }),
      para(String(scoresData.aiInsight.text).trim(), { sizePt: 9, color: PDF_LOOK.tableText })
    );
    if (scoresData.aiInsight.model) {
      children.push(caption(`Model: ${scoresData.aiInsight.model}${scoresData.aiInsight.cached ? ' (cache)' : ''}`, { sizePt: 7, color: PDF_LOOK.noData }));
    }
  }

  // --- Dostupnost sadržaja + verdict (impression) ---
  children.push(sectionBoundary(2));
  if (totalScore != null) {
    children.push(
      para(`Dostupnost sadržaja: ${decHr(totalScore)} / 10`, {
        bold: true, sizePt: 12, color: BRAND.pdfNavy, beforeTwip: 240, afterTwip: 120,
      })
    );
  }
  if (reportModel?.conclusion?.verdict?.text) {
    const verdictPara = para(reportModel.conclusion.verdict.text, {
      bold: true, sizePt: 10, color: BRAND.textHeading, afterTwip: 160,
    });
    verdictPara.__ddSec = { key: 'impression', level: 3 };
    children.push(verdictPara);
  }

  // --- 4.2 Pozicija u širem kontekstu (zone percentile ranks) ---
  // scoresData.zonePercentiles is computed by the hex-scoring backend. Each
  // entry is a 0..100 percentile within that zone; zoneRanking.zoneLabels
  // supplies the HR labels, falling back to known keys.
  const zonePcts = scoresData?.zonePercentiles;
  if (reportModel && 'widerContext' in reportModel) {
    /* Model zna koje zone izvještaj VEĆ izgovara (zona adrese stoji u 4.1) i
       vraća samo ostale; bez njih sekcije nema. Ručno sređena verzija je ovu
       sekciju brisala jer je ponavljala redak iz 4.1. */
    const lines = reportModel.widerContext?.lines || [];
    if (lines.length > 0) {
      children.push(subSec('4', 'Pozicija u širem kontekstu', 'wider_context'));
      children.push(...bulletParas(lines));
    }
  } else if (zonePcts && typeof zonePcts === 'object') {
    // Natpis zone: jedan izvod (`utils/zoneLabels`), ne kopija po generatoru.
    const labelFor = (key) => zoneLabelFor(key, zoneRanking);
    // Use configured pill-order so primary zone reads first; otherwise alpha.
    const orderHint =
      (scoresData.primaryZoneKey && zoneRanking?.pillOrderByPrimary?.[scoresData.primaryZoneKey]) ||
      zoneRanking?.pillOrderByPrimary?.default ||
      null;
    const orderIndex = (k) => {
      if (Array.isArray(orderHint)) {
        const i = orderHint.indexOf(k);
        if (i >= 0) return i;
      }
      return 999;
    };
    const lines = Object.entries(zonePcts)
      .filter(([, v]) => Number.isFinite(Number(v)))
      .sort((a, b) => orderIndex(a[0]) - orderIndex(b[0]) || a[0].localeCompare(b[0]))
      .map(([k, v]) => `Lokacija se nalazi unutar ${formatTopPercentile(v, labelFor(k))}.`);
    if (lines.length > 0) {
      children.push(subSec('4', 'Pozicija u širem kontekstu', 'wider_context'));
      children.push(...bulletParas(lines));
    }
  }

  // --- 4.3 Što to znači u praksi (top prednosti / nedostaci) ---
  /* Nedostaci su NALAZI S DOKAZOM iz modela (`practiceCons`) — „Tržnice…:
     izvan pješačkog dosega — najbliže je na 1,13 km", ne goli naziv
     kategorije. Bez modela ostaje stari popis naziva. */
  const consList = Array.isArray(reportModel?.practiceCons)
    ? reportModel.practiceCons
    : allCons.slice(0, 4).map((s) => getScoreCategoryDisplayName(s, categoryMetaById));
  if (pros.length > 0 || consList.length > 0) {
    children.push(subSec('4', 'Što to znači u praksi', 'practice_meaning'));
    if (pros.length > 0) {
      children.push(listTitle('Prednosti:', PDF_LOOK.listGood));
      children.push(...bulletParas(pros.slice(0, 4).map((s) => getScoreCategoryDisplayName(s, categoryMetaById)), '16783C'));
    }
    if (consList.length > 0) {
      children.push(listTitle('Nedostaci:', PDF_LOOK.listBad));
      children.push(...bulletParas(consList, 'B42828'));
    }
  }

  // --- 4.4 15-minutna četvrt (walkability matrix) ---
  // For the 6 essential daily-life categories, whether at least one POI is
  // reachable on foot in 5 / 10 / 15 minutes.
  {
    /* `walk` je izračunat JEDNOM, gore uz sekciju 1.3 (v. ondje zašto).
       Ponovni poziv `computeWalkability` ovdje bio bi druga kopija iste
       brojke u istom dokumentu. */
    if ((walk.rows || []).some((r) => r.t15 || r.t10 || r.t5)) {
      children.push(subSec('4', '15-minutna četvrt — esencijali pješice', 'walkability_15min'));
      const checkMark = (v) => (v ? '✓' : '—');
      children.push(
        tableFromData(
          ['Esencijal', '5 min', '10 min', '15 min'],
          walk.rows.map((r) => [r.label, checkMark(r.t5), checkMark(r.t10), checkMark(r.t15)]),
          { aligns: ['left', 'center', 'center', 'center'] }
        ),
        afterTable()
      );
      const verdict =
        reportModel?.walkability?.verdictText || buildWalkabilityVerdict(walk);
      if (verdict) {
        children.push(para(verdict, { sizePt: 9, color: PDF_LOOK.listBody }));
      }
    }
  }

  // --- 4.5 Najbolji profil korisnika (lifestyle match) ---
  {
    const profiles =
      reportModel?.conclusion?.profiles ||
      computeLifestyleProfiles(scores, categoryMetaById).slice(0, 3);
    if (profiles.length > 0) {
      children.push(subSec('4', 'Najbolji profil korisnika', 'lifestyle_profile'));
      const rows = profiles.map((p) => {
        const s = p.score ?? 0;
        // Verdict comes with the profile (computeLifestyleProfiles sets it).
        return [
          p.label,
          { text: decHr(s), bold: true, color: scoreColor(s) },
          p.verdict || '—',
          p.description,
        ];
      });
      children.push(
        tableFromData(
          ['Profil', 'Ocjena', 'Procjena', 'Što ovaj profil traži'],
          rows,
          { aligns: ['left', 'right', 'left', 'left'] }
        ),
        afterTable()
      );
    }
  }

  // --- 4.6 SWOT — sažetak lokacije ---
  // The whole quadrant set comes from the model (utils/reportConclusion.js) —
  // a local copy here once read `score >= 5` on the inverted risk scale and
  // listed the SAFEST hazards as threats. Printed as four titled lists, like
  // the PDF.
  {
    const swot = reportModel?.conclusion?.swot;
    if (swot && ((swot.strengths || []).length > 0 || (swot.weaknesses || []).length > 0)) {
      children.push(subSec('4', 'SWOT — sažetak lokacije', 'swot'));
      [
        ['Snage', swot.strengths, PDF_LOOK.listGood],
        ['Slabosti', swot.weaknesses, PDF_LOOK.listBad],
        ['Prilike', swot.opportunities, PDF_LOOK.listInfo],
        ['Prijetnje', swot.threats, PDF_LOOK.listWarn],
      ].forEach(([title, arr, color]) => {
        if (!arr || arr.length === 0) return;
        children.push(listTitle(title, color), ...bulletParas(arr));
      });
    }
  }

  // --- 4.7 Za koga je ova lokacija ---
  {
    const audience = reportModel?.conclusion?.audience || null;
    const idealFor = audience?.idealFor || [];
    const notIdealFor = audience?.notIdealFor || [];
    if (idealFor.length > 0 || notIdealFor.length > 0) {
      children.push(subSec('4', 'Za koga je ova lokacija', 'who_is_it_for'));
      if (idealFor.length > 0) children.push(listTitle('Idealna za', PDF_LOOK.listGood), ...bulletParas(idealFor));
      if (notIdealFor.length > 0) children.push(listTitle('Možda nije idealna za', PDF_LOOK.listBad), ...bulletParas(notIdealFor));
    }
  }

  // --- 4.8 Usporedba lokacija (A / B / C) ---
  // Table shape from reportCompare.buildLocationCompare — null for one location.
  const locationCompare = reportModel?.locationCompare || null;
  if (locationCompare) {
    children.push(subSec('4', 'Usporedba lokacija', 'location_comparison'));
    children.push(
      tableFromData(locationCompare.indicatorHeaders, locationCompare.indicatorRows),
      afterTable()
    );
    if (locationCompare.hasCommute) {
      children.push(para('Usporedba putovanja do odredišta', { bold: true, sizePt: 10, color: '000000', afterTwip: 80, keepNext: true }));
      children.push(
        tableFromData(locationCompare.commuteHeaders, locationCompare.commuteRows),
        afterTable()
      );
    }
  }

  // --- 4.9 Stručni komentar ---
  // Same helper and the same inputs as the PDF — including the transit-stop
  // count and the drive to the centre, which the Word call used to leave out.
  {
    const averageGreenCoverage = allGreenCov.length > 0
      ? allGreenCov.reduce((sum, c) => sum + Number(c.coveragePercent), 0) / allGreenCov.length
      : null;
    const transportCategory = categoryEntries.find((c) => categoryEntryLooksTransport(c, categoryMetaById));
    const centerTravelText = centre?.carText ?? null;
    // Iz modela, CIJELI — uključujući vožnju do centra, koju sada zna model
    // (`cityConnections`). Isti komentar kao PDF i web. Vlastiti izvod ispod je
    // rezerva za poziv bez modela.
    const comment = reportModel?.expertCommentInput
      ? buildLocationExpertComment(reportModel.expertCommentInput)
      : buildLocationExpertComment({
      totalScore,
      percentileRank: scoresData?.percentileRank,
      greenCoveragePercent: averageGreenCoverage,
      concreteParts: transportCategory ? [`stajališta javnog prijevoza (${transportCategory.items.length})`] : [],
      // Inverted scale: >= 7 means the hazard is FAR, not near.
      riskNames: riskCategories
        .filter((r) => negativeCategoryIsAConcern(r))
        .map((r) => getScoreCategoryDisplayName(r, categoryMetaById)),
      centerTravelText,
      hasLocationNotes: locationNotesByEntity.length > 0,
    });
    if (comment) {
      children.push(subSec('4', 'Stručni komentar', 'expert_comment'));
      children.push(para(comment, { sizePt: 10, color: PDF_LOOK.tableText, alignment: 'justified' }));
    }
  }

  // --- 4.10 Usporedba (kontekst) ---
  const contextCompare = reportModel?.contextCompare || null;
  if (contextCompare && contextCompare.dimensions.length > 0) {
    children.push(subSec('4', 'Usporedba (kontekst)', 'context_comparison'));
    children.push(caption(contextCompare.intro, { afterTwip: 80 }));
    children.push(...bulletParas(contextCompare.dimensions.map((d) => d.text)));
  }

  // Zaključna rečenica modela („Riječ je o lokaciji povoljnoj za urbani način
  // života i investiciju…") se u Wordu NE ispisuje — namjerno samo ovdje:
  // referentni Word ju je izbacio kao reklamnu, a sekcija 4 ju već razlaže u
  // SWOT-u i stručnom komentaru. PDF i web je zasad zadržavaju.

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 5 — SJENE I OSUNČANOST (samo kad je korisnik uključio osunčanost)
  // ═══════════════════════════════════════════════════════════════════════
  // Samo Word ima ovo kao zasebnu sekciju (referentni Word); PDF i web drže
  // isti blok iz modela uz zelenilo u sekciji 1. Sadržaj je isti — mijenja
  // se samo mjesto. Bez podataka sekcije nema, a izvori ostaju sekcija 5.
  const solar = secOn('solar') ? (reportModel?.solar || null) : null;
  if (solar) {
    children.push(sec('5', 'Sjene i osunčanost', 'solar'));
    children.push(tertiaryHeading(solarSectionTitle(solar)));
    children.push(para(solarHeadline(solar), { sizePt: 9, color: PDF_LOOK.coverLabel, afterTwip: 80 }));
    // Trake s ispisanim satima zamjenjuju tablicu od dva stupca — isti zapis
    // broja (`solarMonthlyRows`), samo vidljiv kao godišnji tijek.
    const solarChart = barChartBlocks(solarMonthlyChart(solar));
    if (solarChart.length > 0) {
      children.push(...solarChart);
    } else {
      children.push(
        tableFromData(
          ['Mjesec', 'Sati sunca / dan'],
          solarMonthlyRows(solar),
          { aligns: ['left', 'right'], headerColor: PDF_LOOK.headAmber }
        ),
        afterTable()
      );
    }
    /* Usporedba svih strana zgrade. Kupca ne zanima samo „jug 5,8 h" nego
       koliko je to bolje od sjevera iste zgrade — razlika zna biti dvostruka.
       Tablica ulazi samo kad je mjerena; `byFacade` je `null` inače. */
    /* Slike sjena — tri sata referentnog dana, jedna ispod druge.
       Crtaju se iz geometrije (`utils/solarShadowImage`), ne hvataju s karte,
       pa ulaze i kad sloj nije otvoren. `shadowPanels` je `null` kad crtanje
       nije bilo moguće; sekcija tada ide bez slika, jer tablica o crtanju ne
       ovisi. Slika je uža od karte — tri u nizu na stranici čitaju se kao
       slijed, a puna širina bi ih razbacala po tri stranice. */
    if (Array.isArray(solar.shadowPanels) && solar.shadowPanels.length > 0) {
      children.push(tertiaryHeading(`Sjene tijekom dana — ${solar.date.day}. ${solar.date.month}.`));
      solar.shadowPanels.forEach((panel) => {
        try {
          const w = Math.round(((USABLE_TWIP / 20) * 96) / 72 / 2);
          children.push(new Paragraph({
            keepNext: true,
            spacing: { after: 40 },
            children: [new ImageRun({
              data: dataUrlToUint8Array(panel.dataUrl),
              transformation: { width: w, height: w },
              type: 'png',
            })],
          }));
          children.push(caption(
            panel.sunUp
              ? `${panel.label} — Sunce na ${panel.elevationDeg}° iznad horizonta.`
              : `${panel.label} — Sunce ispod horizonta, cijelo područje u sjeni.`,
            { sizePt: 8, afterTwip: 120 }
          ));
        } catch {
          // Jedna slika koja se ne da ugraditi ne smije srušiti cijelu sekciju.
          children.push(caption(`${panel.label} — sliku sjena nije moguće ugraditi.`, { sizePt: 8 }));
        }
      });
      children.push(caption(
        'Sjene su izračunate iz tlocrta i visina okolnih zgrada. Reljef i vegetacija nisu uključeni, '
        + 'pa stvarna osunčanost može biti niža. Sjever je gore; crvena točka je analizirana adresa.',
        { sizePt: 8, afterTwip: 120 }
      ));
    }

    const facadeRows = solarFacadeRows(solar);
    if (facadeRows.length > 0) {
      children.push(tertiaryHeading('Sve strane zgrade — usporedba'));
      children.push(
        tableFromData(
          SOLAR_FACADE_COLUMNS,
          facadeRows,
          { aligns: ['left', 'right', 'right', 'right', 'left'], headerColor: PDF_LOOK.headAmber }
        ),
        afterTable()
      );
      const spread = solarFacadeSpreadNote(solar);
      if (spread) children.push(caption(spread, { sizePt: 8, afterTwip: 60 }));
    }
    solarNotes(solar).forEach((n) => children.push(caption(n, { sizePt: 8, afterTwip: 60 })));
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 5/6 — IZVORI PODATAKA I OBVEZATNOST IZVJEŠĆA
  // ═══════════════════════════════════════════════════════════════════════
  // Final disclaimer block — exact wording per business spec. Keep this in
  // one place: any future tweaks live here, not scattered across components.
  // Follows section 4 on the same page and sets the text small, as the PDF does.
  const sourcePara = (text) => para(text, { sizePt: 9, color: PDF_LOOK.coverSummary, afterTwip: 80 });
  children.push(
    sec(solar ? '6' : '5', 'Izvori podataka i obvezatnost izvješća', 'sources', { pageBreakBefore: false }),
    sourcePara('Izvješće je izrađeno na temelju dostupnih javnih prostornih i geografskih podataka.'),
    sourcePara('Podaci uključuju, među ostalim: OpenStreetMap i druge javno dostupne skupove za točke interesa (POI).'),
    sourcePara('Za područje Grada Zagreba izvor u ovom izvješću: Grad Zagreb, Gradski ured za gospodarstvo, ekološku održivost i strateško planiranje.'),
    sourcePara('Za područje Zagrebačke županije izvor: Zavod za prostorno uređenje Zagrebačke županije.'),
    sourcePara('Nadalje: podaci ZET-a i HŽ Putničkog prijevoza (HŽPP) te drugi izvori otvorenih podataka.'),
    para(
      'Napomena: Ovo izvješće ima informativni karakter. Preporuke i ocjene predstavljaju informativni sažetak temeljen na podacima iz otvorenih izvora.',
      {
        sizePt: 8,
        color: PDF_LOOK.noData,
        beforeTwip: 200,
        afterTwip: 200,
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C8', space: 8 } },
      }
    ),
    caption('© DreamDwell · app.mapzez.com', { sizePt: 8 })
  );

  const doc = new Document({
    // Document-level defaults so every TextRun renders identically across
    // Word / LibreOffice / Google Docs. Without this, the renderer falls back
    // to whatever the OS default is (Times New Roman on bare LibreOffice,
    // Calibri on Word) and tables get inconsistent vertical rhythm.
    styles: {
      default: {
        document: {
          run: {
            font: FONT,
            size: 20, // 10pt body — half-points
            color: BRAND.textBody,
          },
          paragraph: {
            spacing: {
              line: 264,        // ≈ the PDF's 1.3 × font size leading
              lineRule: 'auto',
              after: 120,
            },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            // A4 with the PDF's 40pt margin on every side. The footer sits in
            // the bottom margin, like the PDF's two footer lines.
            size: { width: PAGE_W_TWIP, height: 16838 },
            margin: {
              top: PAGE_MARGIN_TWIP,
              bottom: PAGE_MARGIN_TWIP,
              left: PAGE_MARGIN_TWIP,
              right: PAGE_MARGIN_TWIP,
              header: 400,
              footer: 220,
            },
          },
        },
        // Footer on every page including the cover, as in the PDF. No header.
        footers: {
          default: buildFooter({ street, dateStr }),
        },
        // Podnaslovi isključeni u Manageru (config/reportSections.js) se
        // izbacuju ovdje — heading markeri određuju granice blokova.
        children: applyReportSectionFilter(children, disabledReportSections),
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const fn = `DreamDwell-Analiza-${safeFilenamePart(street)}.docx`;
  saveAs(blob, fn);
}
