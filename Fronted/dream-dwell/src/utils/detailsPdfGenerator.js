/**
 * detailsPdfGenerator.js
 *
 * PDF generation logic for the AssetDetails / Details panel.
 * Extracted from Details.js to keep that file focused on UI.
 *
 * Call generateDetailsPdf(opts) to produce and auto-download the report.
 * Pure helper functions are exported individually so Details.js can import
 * them instead of duplicating them locally.
 */

import jsPDF from 'jspdf';
import { formatStreetLabel } from './addressLabel';
import {
  solarSectionTitle, solarHeadline, solarMonthlyRows, solarNotes,
  solarFacadeRows, solarFacadeSpreadNote, SOLAR_FACADE_COLUMNS,
} from './solarReport';
import {
  walkReachChart, cityConnectionsChart, marketRangeChart, solarMonthlyChart,
} from './reportCharts';
import { CHART } from './reportTheme';
import { decHr, pctHr, scoreHr, distanceHr } from './hrFormat';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import * as turf from '@turf/turf';

import {
  CONTOUR_COLORS,
  ZAGREB_SKB_TRANSPORT_ORDER,
  ZAGREB_SKB_TRANSPORT_LABELS_HR,
  ZAGREB_SKB_TIME_SLOT_VALUES,
  ZAGREB_SKB_NOISE_TITLE_HR,
} from '../components/map/MapConstants';
/* Jedan zapis razine buke (A7.2) — `toFixed(1)` je uvijek bio engleski
   („75.0 dB" uz „8,8/10" u istom dokumentu) i prisiljavao je decimalu koju
   razred iz izvora nema. `'hr-HR'` se predaje eksplicitno jer PDF nema
   kontekst jezika. */
import { formatSkbDbCell } from './wmsSkbFormat';
import { formatScoreCategoryMetaHr } from './locationScoreFormat';
import {
  categoryShowsNegativeImpact,
  negativeCategoryIsAConcern,
  riskLevelFromNegativeScore,
  hiddenInReport,
} from './scoreCategoryFlags';
import { getConfigurableColumnPairs } from './configurableColumns';
/* Pješačka dostupnost (2.1) se ne broji ovdje — čita se iz modela. */
import { buildWalkReachTable } from './walkReachTable';
import { selectGreenCoverage } from './polygonCoverage';
import { preferredPercentile } from './zoneLabels';
import {
  buildEducationBuckets,
  formatEducationMissingNote,
  formatEducationNearest,
  EDU_RADIUS_KM,
} from './educationBuckets';
import {
  getCategoryDisplayName,
  getScoreCategoryDisplayName,
} from './categoryLabel';
import { categoryEntryLooksEducational, categoryEntryLooksTransport } from './categoryKeywordMatch';
import { selectPros } from './reportConclusion';
import { buildLocationExpertComment, formatTopPercentile } from './locationExpertComment';
import { formatTravelMinutes as formatMinutes, centerConnection } from './cityConnections';
import { attachCroatianFontsToJsPDF } from './pdfUnicodeFont';
import { PLANNED_PROJECTS_TITLE, PLANNED_PROJECTS_NOTE } from './plannedProjects';
import { buildCoverSummary, COVER_DISCLAIMER_PARAGRAPHS, findSettlementPolygon } from './reportContent';
// UVOZ pa IZVOZ, ne `export … from`: ovaj modul te funkcije i sam poziva, a
// goli re-eksport ih ne veže u lokalni doseg — build je pao na `no-undef`.
import {
  getBestOtpItinerary,
  itineraryUsesRail,
  getOtpPrimaryAndAlternatives,
  getOtpPreferredAndRailOption,
  getOtpModeSummary,
} from './otpItineraries';
import {
  computeVerdictKey,
  primaryZonePercentile,
  zoneLabelForPdf,
} from './scoreInterpretationPdf';

// ---------------------------------------------------------------------------
// Pure helpers (also used by Details.js UI)
// ---------------------------------------------------------------------------

// Formater minuta živi u `cityConnections.js` (model ga treba za stručni
// komentar, a model ne smije uvoziti PDF generator). Re-eksport zbog
// postojećih pozivatelja (Details.js).
export { formatMinutes };

// Čitanje OTP odgovora živi u `utils/otpItineraries.js` — nema veze s PDF-om, a
// ovdje je značilo da svatko tko ga treba povuče `jspdf` u snop. Re-eksport
// zbog postojećih pozivatelja (isti potez kao `buildCommuteCompareRows`).

export {
  getBestOtpItinerary,
  itineraryUsesRail,
  getOtpPrimaryAndAlternatives,
  getOtpPreferredAndRailOption,
  getOtpModeSummary,
};

// Moved to utils/reportCompare.js so the DOCX no longer has to import shared
// logic out of the PDF generator. Re-exported here for any remaining caller.
export { buildCommuteCompareRows } from './reportCompare';

// ---------------------------------------------------------------------------
// Main PDF generator
// ---------------------------------------------------------------------------

/**
 * @param {object} opts
 * @param {object}  opts.selectedLocation          { lat, lon }
 * @param {string}  opts.selectedAddress
 * @param {object}  [opts.selectedAddressDetails]  Nominatim address object
 * @param {object}  opts.scoresData                { scores, totalLocationScore }
 * @param {Array}   opts.commuteJobs
 * @param {object}  [opts.compareA]
 * @param {object}  [opts.compareB]
 * @param {object}  [opts.compareC]
 * @param {Array}   opts.categoryEntries           [{category, count, items}] sorted desc
 * @param {Array}   opts.configPolygons
 * @param {Array}   opts.contours
 * @param {Array}   opts.coverageByConfiguration
 * @param {Array}   opts.locationNotesByEntity
 * @param {object}  [opts.mapInstance]             MapLibre map instance
 * @param {boolean} opts.showPedestrianContours
 * @param {boolean} opts.showCarContours
 * @param {number}  opts.totalItems
 * @param {object}  [opts.zagrebSkbWmsInfo]
 * @param {object}  [opts.zoneRanking]        iz ClientScoring (zoneLabels, pillOrder…)
 * @param {boolean} [opts.includeMapInPdf=true]  false = bez screenshot karte
 * @param {Function} opts.t                    i18n (zakljucak / trziste)
 */
export async function generateDetailsPdf({
  /**
   * The report model (utils/reportModel.js). Read, never recomputed. See the
   * same parameter on generateDetailsDocx.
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
  // Set onemogućenih ključeva sekcija (config/reportSections.js).
  disabledReportSections = null,
  t,
  // Map of CategoryId → category meta (with userFriendlyName / displayName).
  // Hex/api score rows don't carry UF directly; this dict lets us render the
  // same labels Details shows on screen.
  categoryMetaById = null,
}) {
  if (!selectedLocation) return;

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const __disabled = disabledReportSections instanceof Set ? disabledReportSections : new Set(disabledReportSections || []);
  const secOn = (key) => !__disabled.has(key);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const usableWidth = pageWidth - margin * 2;
  let y = 0;

  const fontAttach = await attachCroatianFontsToJsPDF(doc);
  const ff = fontAttach.family;
  const pdfFontStyle = (style) => {
    if (style === 'bold') return 'bold';
    if (style === 'italic') return fontAttach.ok ? 'normal' : 'italic';
    return 'normal';
  };

  // ── Internal PDF helpers ────────────────────────────────────────────────

  const stripAsciiForLegacyFont = (text) => {
    if (!text) return '';
    return String(text)
      .replace(/[čć]/gi, 'c')
      .replace(/[ž]/gi, 'z')
      .replace(/[š]/gi, 's')
      .replace(/[đ]/gi, 'dj');
  };
  const san = (text) => {
    if (text == null || text === '') return '';
    return fontAttach.ok ? String(text) : stripAsciiForLegacyFont(text);
  };

  const checkPage = (needed) => {
    if (y + needed > pageHeight - margin) { doc.addPage(); y = margin; }
  };

  const addText = (text, x, fontSize, opts = {}) => {
    doc.setFontSize(fontSize);
    doc.setFont(ff, pdfFontStyle(opts.style || 'normal'));
    doc.setTextColor(opts.color?.[0] ?? 0, opts.color?.[1] ?? 0, opts.color?.[2] ?? 0);
    const maxW = opts.maxWidth || (usableWidth - (x - margin));
    const lines = doc.splitTextToSize(san(text), maxW);
    lines.forEach((line) => {
      checkPage(fontSize + 4);
      if (opts.align === 'center') {
        doc.text(line, pageWidth / 2, y, { align: 'center' });
      } else if (opts.align === 'right') {
        doc.text(line, pageWidth - margin, y, { align: 'right' });
      } else {
        doc.text(line, x, y);
      }
      y += fontSize * 1.3;
    });
  };

  const addSectionTitle = (number, title) => {
    checkPage(40);
    y += 10;
    doc.setDrawColor(30, 58, 138);
    doc.setLineWidth(2);
    doc.line(margin, y, margin + usableWidth, y);
    y += 18;
    doc.setFontSize(14);
    doc.setFont(ff, 'bold');
    doc.setTextColor(30, 58, 138);
    doc.text(san(`${number}. ${title}`), margin, y);
    y += 22;
  };

  /**
   * Sub-heading for x.y items, so the PDF can carry the same 5-section outline
   * as the Word file and the web report (1.1 … 1.7, 2, 3, 4, 5) instead of its
   * own flat list of twelve.
   */
  const addSubSectionTitle = (number, title) => {
    checkPage(30);
    y += 8;
    doc.setFontSize(11);
    doc.setFont(ff, 'bold');
    doc.setTextColor(30, 58, 138);
    doc.text(san(`${number} ${title}`), margin, y);
    y += 16;
  };

  const addTable = (headers, rows, opts = {}) => {
    if (rows.length === 0) return;
    checkPage(60);
    autoTable(doc, {
      startY: y,
      head: [headers.map((h) => san(h))],
      body: rows.map((row) => row.map((cell) => san(String(cell ?? '-')))),
      margin: { left: margin, right: margin },
      styles: { font: ff, fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5, textColor: [30, 30, 30] },
      headStyles: { font: ff, fillColor: opts.headerColor || [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      alternateRowStyles: { fillColor: [245, 247, 250] },
      columnStyles: opts.columnStyles || {},
      theme: 'grid',
    });
    y = doc.lastAutoTable.finalY + 12;
  };

  const addBulletList = (items, opts = {}) => {
    const bullet = opts.bullet || '\u2022';
    const color = opts.color || [0, 0, 0];
    items.forEach((item) => {
      checkPage(16);
      doc.setFontSize(10);
      doc.setFont(ff, 'normal');
      doc.setTextColor(color[0], color[1], color[2]);
      const lines = doc.splitTextToSize(san(`${bullet} ${item}`), usableWidth - 10);
      lines.forEach((line) => { checkPage(14); doc.text(line, margin + 10, y); y += 14; });
    });
  };

  const drawScoreBar = (label, score, maxBarWidth, isNeg, metaLine) => {
    checkPage(metaLine ? 34 : 20);
    const barY = y - 8;
    const labelW = 160;
    const barX = margin + labelW;
    const barW = Math.max(0, (score / 10) * maxBarWidth);
    // Both branches are green-at-high / red-at-low: on a negative category a
    // high score means the hazard is FAR AWAY (quality 1.0 → score 10), which
    // is good news. Colouring 10/10 red said the opposite.
    const barColor = score >= 7 ? [34, 139, 34] : score >= 4 ? [202, 138, 4] : [220, 38, 38];
    doc.setFillColor(240, 240, 240);
    doc.roundedRect(barX, barY, maxBarWidth, 12, 2, 2, 'F');
    if (barW > 0) { doc.setFillColor(barColor[0], barColor[1], barColor[2]); doc.roundedRect(barX, barY, barW, 12, 2, 2, 'F'); }
    doc.setFontSize(8); doc.setFont(ff, 'normal'); doc.setTextColor(40, 40, 40);
    doc.text(san(label), margin, y);
    doc.setFont(ff, 'bold'); doc.setTextColor(barColor[0], barColor[1], barColor[2]);
    doc.text(san(decHr(score)), barX + maxBarWidth + 6, y);
    y += 14;
    if (metaLine) {
      doc.setFontSize(7); doc.setFont(ff, 'normal'); doc.setTextColor(100, 100, 100);
      doc.text(san(metaLine), margin + 4, y);
      y += 11;
    }
    y += 5;
  };

  // ── Grafikoni (opis iz utils/reportCharts.js — isti crtaju Word i web) ────
  // PDF ih crta svojim vektorima; ovdje se ništa ne bira ni zaokružuje.
  const rgb = (hex) => [0, 2, 4].map((i) => parseInt(String(hex).slice(i, i + 2), 16));
  const CHART_INK = [15, 23, 42];

  const drawChartTitle = (title) => {
    addText(title, margin, 10, { style: 'bold', color: CHART_INK });
    y += 2;
  };

  const drawChartCaption = (text) => {
    if (!text) return;
    y += 8; // `addText` piše od osnovne linije — bez ovoga tekst dodiruje zadnju traku
    addText(text, margin, 7.5, { color: [100, 100, 100] });
  };

  const drawChartLegend = (items) => {
    let x = margin;
    doc.setFontSize(7.5); doc.setFont(ff, 'normal');
    items.forEach((s) => {
      const label = san(s.label);
      doc.setFillColor(...rgb(s.color));
      doc.rect(x, y - 6.5, 7, 7, 'F');
      doc.setTextColor(70, 70, 70);
      doc.text(label, x + 10, y);
      x += 10 + doc.getTextWidth(label) + 14;
    });
    y += 12;
  };

  /** Vodoravne trake (`kind: 'bars'`), ugniježđene ili grupirane. */
  const drawBarChart = (chart) => {
    if (!chart || chart.kind !== 'bars' || !chart.rows?.length) return;
    const nested = chart.layout === 'nested';
    const labelW = 150;
    const valueW = nested ? 30 : 58; // stalna širina → sve trake dijele os
    const plotX = margin + labelW + 8;
    const plotW = usableWidth - labelW - 8 - valueW;
    const barH = nested ? 9 : 7;
    const lineGap = 2;
    const lineH = 9.5;
    const lines = nested ? 1 : chart.series.length;
    const plotH = lines * barH + (lines - 1) * lineGap;
    const w = (v) => Math.max(0, Math.min(1, (Number(v) || 0) / chart.max)) * plotW;

    doc.setFontSize(8); doc.setFont(ff, 'normal');
    const layout = chart.rows.map((row) => {
      const labelLines = doc.splitTextToSize(san(row.label), labelW).slice(0, 2);
      return { row, labelLines, rowH: Math.max(plotH, labelLines.length * lineH) };
    });
    // Grafikon se ne lomi preko stranice ako stane na jednu.
    const total = 16 + (chart.legend?.length > 1 ? 12 : 0) + layout.reduce((s, l) => s + l.rowH + 6, 0);
    checkPage(Math.min(total, pageHeight - 2 * margin));

    drawChartTitle(chart.title);
    if (chart.legend?.length > 1) drawChartLegend(chart.legend);
    const track = rgb(CHART.track);

    layout.forEach(({ row, labelLines, rowH }) => {
      checkPage(rowH + 6);
      const top = y;
      doc.setFontSize(8); doc.setFont(ff, 'normal'); doc.setTextColor(50, 50, 50);
      const labelTop = top + (rowH - labelLines.length * lineH) / 2 + 7;
      labelLines.forEach((ln, i) => doc.text(ln, margin, labelTop + i * lineH));

      const barTop = top + (rowH - plotH) / 2;
      const valueText = (txt, by) => {
        doc.setFontSize(7.5); doc.setFont(ff, 'normal'); doc.setTextColor(50, 50, 50);
        doc.text(san(txt), plotX + plotW + 6, by + barH - 1.2);
      };
      if (nested) {
        doc.setFillColor(...track); doc.rect(plotX, barTop, plotW, barH, 'F');
        const outerW = w(row.values[chart.series[0].key]);
        chart.series.forEach((s, i) => {
          const bw = w(row.values[s.key]);
          if (bw <= 0) return;
          doc.setFillColor(...rgb(s.color)); doc.rect(plotX, barTop, bw, barH, 'F');
          // Bijeli razmak na kraju užeg dosega — razlikuje ih i bez boje.
          if (i > 0 && bw < outerW - 1.5) { doc.setFillColor(255, 255, 255); doc.rect(plotX + bw, barTop, 1.2, barH, 'F'); }
        });
        valueText(row.texts[chart.series[0].key], barTop);
      } else {
        chart.series.forEach((s, i) => {
          const by = barTop + i * (barH + lineGap);
          doc.setFillColor(...track); doc.rect(plotX, by, plotW, barH, 'F');
          const v = row.values[s.key];
          if (v != null && w(v) > 0) { doc.setFillColor(...rgb(s.color)); doc.rect(plotX, by, Math.max(w(v), 1), barH, 'F'); }
          valueText(row.texts[s.key], by);
        });
      }
      y = top + rowH + 6;
    });
    drawChartCaption(chart.caption);
    y += 6;
  };

  /** Okomiti stupci, jedna serija (osunčanost po mjesecima). */
  const drawColumnChart = (chart) => {
    if (!chart || chart.kind !== 'bars' || !chart.rows?.length) return;
    const s = chart.series[0];
    const n = chart.rows.length;
    const gap = 4;
    const colW = (usableWidth - gap * (n - 1)) / n;
    const plotH = 70;
    checkPage(16 + 12 + plotH + 22);
    drawChartTitle(chart.title);
    const base = y + 12 + plotH;
    // Bez podloge iza stupaca — vrijednost iznad stupca stoji na bijelom.
    doc.setDrawColor(195, 194, 183); doc.setLineWidth(0.6);
    doc.line(margin, base, margin + usableWidth, base);
    chart.rows.forEach((row, i) => {
      const x = margin + i * (colW + gap);
      const h = Math.max(0, Math.min(1, (Number(row.values[s.key]) || 0) / chart.max)) * plotH;
      if (h > 0) { doc.setFillColor(...rgb(s.color)); doc.rect(x, base - h, colW, Math.max(h, 1), 'F'); }
      doc.setFontSize(7); doc.setFont(ff, 'normal'); doc.setTextColor(50, 50, 50);
      doc.text(san(row.texts[s.key]), x + colW / 2, base - h - 3, { align: 'center' });
      doc.setTextColor(100, 100, 100);
      doc.text(san(row.label), x + colW / 2, base + 9, { align: 'center' });
    });
    y = base + 26;
    drawChartCaption(chart.caption);
  };

  /** Raspon P25–P75 s oznakom sredine (`kind: 'range'`). */
  const drawRangeChart = (chart) => {
    if (!chart || chart.kind !== 'range') return;
    const span = chart.axisMax - chart.axisMin;
    if (!(span > 0)) return;
    checkPage(16 + 70);
    drawChartTitle(chart.title);
    const at = (v) => margin + ((v - chart.axisMin) / span) * usableWidth;

    doc.setFontSize(8.5); doc.setFont(ff, 'bold'); doc.setTextColor(...CHART_INK);
    const midText = san(`${chart.mid.label} ${chart.mid.text}`);
    const tw = doc.getTextWidth(midText);
    const mx = Math.min(Math.max(at(chart.mid.value) - tw / 2, margin), margin + usableWidth - tw);
    doc.text(midText, mx, y + 8);

    const trackY = y + 16;
    const trackH = 12;
    doc.setFillColor(...rgb(chart.colors.track)); doc.rect(margin, trackY, usableWidth, trackH, 'F');
    doc.setFillColor(...rgb(chart.colors.band));
    doc.rect(at(chart.low.value), trackY, at(chart.high.value) - at(chart.low.value), trackH, 'F');
    const mxp = at(chart.mid.value);
    doc.setFillColor(255, 255, 255); doc.rect(mxp - 2.5, trackY - 4, 5, trackH + 8, 'F');
    doc.setFillColor(...rgb(chart.colors.mid)); doc.rect(mxp - 1.5, trackY - 3, 3, trackH + 6, 'F');

    const endLabel = (pt, x, align) => {
      doc.setFontSize(7); doc.setFont(ff, 'normal'); doc.setTextColor(100, 100, 100);
      doc.text(san(pt.label), x, trackY + trackH + 10, { align });
      doc.setFontSize(8); doc.setTextColor(50, 50, 50);
      doc.text(san(pt.text), x, trackY + trackH + 20, { align });
    };
    endLabel(chart.low, at(chart.low.value), 'left');
    endLabel(chart.high, at(chart.high.value), 'right');
    y = trackY + trackH + 32;
    drawChartCaption(chart.caption);
    y += 4;
  };

  // ── Pre-compute data ────────────────────────────────────────────────────

  const scores = (scoresData.scores || []).filter((s) => s.includeInTotals !== false);
  const totalScore = scoresData.totalLocationScore;
  // Keep the 0–10 scale (CLAUDE_NOTES §8.4). Was `Math.round(totalScore * 10)`,
  // which rescaled to 0–100 for the cover only — the same report then read "9"
  // in DOCX and "90 / 100" in PDF.
  const urbanScore = totalScore != null ? Math.round(totalScore * 10) / 10 : null;
  const urbanScoreText = urbanScore != null
    ? scoreHr(urbanScore)
    : '';

  const isochronePolygons = {};
  if (contours && contours.length > 0) {
    contours.forEach((c) => {
      if (c.coordinates && c.coordinates.length >= 3) {
        const key = `${c.type}-${c.timeMinutes}`;
        try {
          const ring = c.coordinates.map((coord) => [coord[0], coord[1]]);
          if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([...ring[0]]);
          isochronePolygons[key] = turf.polygon([ring]);
        } catch { /* skip malformed */ }
      }
    });
  }

  const settlementPolygon = findSettlementPolygon(configPolygons, selectedLocation);
  const settlementName = settlementPolygon?.columnValues?.[0] || '';

  const zoneTablePatterns = [
    { pattern: 'ugrozeno_bukom',       label: 'Područje ugroženo bukom' },
    { pattern: 'nestabilna',           label: 'Nestabilna područja' },
    { pattern: 'park_suma',            label: 'Park-šuma' },
    { pattern: 'park_prirode',         label: 'Park prirode' },
    { pattern: 'znacajni_krajobraz',   label: 'Značajni krajobraz' },
    { pattern: 'sportsko_rekreacijska',label: 'Sportsko-rekreacijska namjena (plan)' },
  ];
  const zoneChecks = zoneTablePatterns.map(({ pattern, label }) => {
    const matching = (configPolygons || []).filter(
      (p) => p.tableName && p.tableName.toLowerCase().includes(pattern)
    );
    if (matching.length === 0) return { label, status: 'Nema podataka' };
    const inside = matching.some((p) => p.containsSearchedLocation === true);
    return { label, status: inside ? 'Unutar zone' : 'U blizini' };
  });
  if (settlementName) zoneChecks.push({ label: `Naselje: ${settlementName}`, status: 'Unutar zone' });

  const addr = selectedAddressDetails || {};
  // Jedan izvod za sve renderere — v. `utils/addressLabel.js`.
  const street = formatStreetLabel(selectedAddressDetails, selectedAddress);
  // Nominatim's city_district frequently returns "Zagreb" (the city) instead of
  // the actual district, which printed "Gradska četvrt: Zagreb" on the cover —
  // visibly wrong for e.g. Špansko, which is in Stenjevec. Mirrors the fallback
  // chain already in detailsDocxGenerator.js; keep the two in sync.
  const cityDistrict = (() => {
    if (addr.city_district && addr.city_district !== addr.city && addr.city_district !== 'Zagreb')
      return addr.city_district;
    const displayName = addr._display_name || selectedAddress || '';
    const match = displayName.match(/Gradska četvrt\s+([^,]+)/i);
    if (match) return match[1].trim();
    return addr.suburb || '';
  })();
  const settlement = settlementName || addr.suburb || addr.neighbourhood || '';
  const city = addr.city || addr.town || 'Zagreb';
  const postcode = addr.postcode || '';
  const now = new Date();
  // hr-HR format has no space between month and year (CLAUDE_NOTES §3.8).
  const dateStr = `${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}.`;

  // ── 1. NASLOVNICA ───────────────────────────────────────────────────────

  y = pageHeight * 0.12;
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, pageWidth, 6, 'F');

  doc.setFontSize(11); doc.setFont(ff, 'normal'); doc.setTextColor(100, 100, 100);
  doc.text(san('DreamDwell V1.1.0'), pageWidth / 2, y, { align: 'center' });
  y += 30;
  doc.setFontSize(22); doc.setFont(ff, 'bold'); doc.setTextColor(30, 58, 138);
  doc.text(san('ANALIZA LOKACIJE NEKRETNINE'), pageWidth / 2, y, { align: 'center' });
  y += 40;
  doc.setDrawColor(30, 58, 138); doc.setLineWidth(1);
  doc.line(pageWidth * 0.3, y, pageWidth * 0.7, y);
  y += 30;

  const coverFields = [
    ['Adresa', street],
    ['Gradska četvrt', cityDistrict || '-'],
    ['Naselje', settlement || '-'],
    ['Poštanski broj', postcode || '-'],
    ['Grad', city],
    ['Koordinate', `${selectedLocation.lat.toFixed(6)}, ${selectedLocation.lon.toFixed(6)}`],
    ['Datum analize', dateStr],
    ['Izvještaj izradio', 'DreamDwell V1.1.0'],
  ];
  coverFields.forEach(([label, value]) => {
    doc.setFontSize(11); doc.setFont(ff, 'bold'); doc.setTextColor(60, 60, 60);
    doc.text(san(`${label}:`), pageWidth * 0.25, y);
    doc.setFont(ff, 'normal'); doc.setTextColor(30, 30, 30);
    const valLines = doc.splitTextToSize(san(value), pageWidth * 0.35);
    valLines.forEach((vl) => { doc.text(vl, pageWidth * 0.5, y); y += 18; });
  });

  y += 14;
  if (urbanScore != null) {
    doc.setFillColor(245, 247, 250);
    doc.roundedRect(pageWidth * 0.2, y - 10, pageWidth * 0.6, 80, 8, 8, 'F');
    doc.setDrawColor(30, 58, 138); doc.setLineWidth(1);
    doc.roundedRect(pageWidth * 0.2, y - 10, pageWidth * 0.6, 80, 8, 8, 'S');
    y += 12;
    doc.setFontSize(11); doc.setFont(ff, 'bold'); doc.setTextColor(30, 58, 138);
    doc.text(san('Dostupnost sadržaja'), pageWidth / 2, y, { align: 'center' });
    y += 28;
    // 0–10, matching DOCX and the reference report (CLAUDE_NOTES §8.4). The PDF
    // previously rendered the same number as "90 / 100" while the DOCX showed
    // "9" — two exports of one report disagreeing on the scale.
    // Band thresholds mirror scoreColor() in detailsDocxGenerator.js (≥7 / ≥4).
    const scoreColor = urbanScore >= 7 ? [21, 128, 61] : urbanScore >= 4 ? [217, 119, 6] : [220, 38, 38];
    doc.setFontSize(32); doc.setFont(ff, 'bold');
    doc.setTextColor(scoreColor[0], scoreColor[1], scoreColor[2]);
    doc.text(san(`${urbanScoreText} / 10`), pageWidth / 2, y, { align: 'center' });
    y += 22;
    doc.setFontSize(7.5); doc.setFont(ff, pdfFontStyle('italic')); doc.setTextColor(120, 120, 120);
    doc.text(
      san('Mjeri blizinu i gustoću sadržaja. Ne uključuje buku, sigurnost ni seizmički rizik.'),
      pageWidth / 2, y, { align: 'center' }
    );
    y += 16;
  }

  y += 10;
  // Jedan izbor prednosti (PLAN-narativ-ocjene) — isti koji rabe snimka i
  // DOCX. Lokalna kopija filtra promakla je includeInTotals i razlikovala se
  // u poretku od istog popisa na ekranu.
  /* Kategorije koje operater ne prikazuje (`Categories.ShowInReport`) — popis
     iz MODELA. Izlaze iz 4.1, najjačih/slabijih i prednosti/nedostataka;
     ukupna ocjena ostaje ista. */
  const hiddenIds = reportModel?.categoryDisplay?.hiddenCategoryIds || [];
  const shownScores = scores.filter((s) => !hiddenInReport(s, hiddenIds));
  const pros = selectPros(shownScores, categoryMetaById);
  const cons = shownScores.filter((s) => (s.score ?? 0) < 5 && !categoryShowsNegativeImpact(s)).sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  // Inverted scale — see scoreCategoryFlags. `score > 2` on a negative category
  // means the hazard is FAR AWAY, so this listed nearly every risk category as
  // a drawback: "Klizišta (rizik) 10.0/10" under "Nedostaci lokacije". Fifth
  // occurrence of the same mistake; the rule is never to band risk inline.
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

  // Shared with the Word cover (reportContent.buildCoverSummary).
  const shortDesc = reportModel?.shortSummary ?? buildCoverSummary({ totalScore });

  /* Ključni nalazi iz modela — ista tablica kao na naslovnici Worda (oznaka
     lijevo, rečenica desno, tanke vodoravne crte). Kad ih ima, kratki sažetak
     otpada: iste tvrdnje, samo bez dokaza. */
  const coverFindings = (reportModel?.keyFindings || []).filter((f) => f?.label && f?.text);
  if (coverFindings.length > 0) {
    const tableW = 430;
    const labelW = 100;
    const padX = 5;
    const padY = 4;
    const lineH = 10.5;
    const x0 = (pageWidth - tableW) / 2;
    doc.setFontSize(11); doc.setFont(ff, 'bold'); doc.setTextColor(30, 58, 138);
    doc.text(san('Ključni nalazi'), pageWidth / 2, y, { align: 'center' });
    y += 10;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.5);
    doc.line(x0, y, x0 + tableW, y);
    coverFindings.forEach((f) => {
      doc.setFontSize(8.5); doc.setFont(ff, 'normal');
      const lines = doc.splitTextToSize(san(f.text), tableW - labelW - 2 * padX);
      const rowH = lines.length * lineH + 2 * padY;
      const base = y + padY + 8;
      const labelY = y + rowH / 2 + 3;
      doc.setFont(ff, 'bold'); doc.setTextColor(30, 58, 138);
      doc.text(san(f.label), x0 + padX, labelY);
      doc.setFont(ff, 'normal'); doc.setTextColor(31, 41, 55);
      lines.forEach((ln, i) => doc.text(ln, x0 + labelW + padX, base + i * lineH));
      y += rowH;
      doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.5);
      doc.line(x0, y, x0 + tableW, y);
    });
    y += 8;
  } else {
    doc.setFontSize(9); doc.setFont(ff, pdfFontStyle('italic')); doc.setTextColor(80, 80, 80);
    const descLines = doc.splitTextToSize(san(shortDesc), pageWidth * 0.6);
    descLines.forEach((line) => { checkPage(14); doc.text(line, pageWidth / 2, y, { align: 'center' }); y += 13; });
  }

  y += 10;
  doc.setFontSize(7.5);
  doc.setFont(ff, 'normal');
  doc.setTextColor(90, 90, 90);
  const disclaimerParagraphs = COVER_DISCLAIMER_PARAGRAPHS;
  disclaimerParagraphs.forEach((para) => {
    const lines = doc.splitTextToSize(san(para), usableWidth);
    lines.forEach((line) => {
      checkPage(11);
      doc.text(line, margin, y);
      y += 10;
    });
    y += 3;
  });

  // ═══════════════════════════════════════════════════════════════════════
  // SEKCIJA 1 — PREGLED LOKACIJE I OSNOVNI PODACI
  // ═══════════════════════════════════════════════════════════════════════
  // Outline matches the DOCX and the web report: 1 (1.1–1.6), 2, 3, 4, 5.
  // The PDF previously ran a flat list of twelve differently-named sections,
  // so the same address produced three documents whose contents pages did not
  // correspond to each other.
  doc.addPage(); y = margin;
  addSectionTitle(1, 'Pregled lokacije i osnovni podaci');

  // ── 3. PREGLED LOKACIJE ─────────────────────────────────────────────────

  // transportCategory se koristi i u 4.9 (stručni komentar) — deklaracija
  // mora ostati izvan map_overview gatea.
  const transportCategory = categoryEntries.find((c) => categoryEntryLooksTransport(c, categoryMetaById));
  if (secOn('map_overview')) {
  addSubSectionTitle('1.1', 'Pregled lokacije');

  if (includeMapInPdf) {
    if (mapInstance?.getContainer) {
    try {
      const container = mapInstance.getContainer();
      const h2cCanvas = await html2canvas(container, { useCORS: true, allowTaint: true, scale: 2, backgroundColor: '#ffffff', logging: false, imageTimeout: 15000 });
      const mapImage = h2cCanvas.toDataURL('image/png');
      const imgRatio = h2cCanvas.width / h2cCanvas.height;
      const imgW = Math.min(usableWidth, 500);
      const imgH = imgW / imgRatio;
      checkPage(imgH + 30);
      addText('Karta lokacije nekretnine', margin, 10, { style: 'italic', color: [100, 100, 100] }); y += 4;
      doc.addImage(mapImage, 'PNG', margin, y, imgW, imgH); y += imgH + 8;

      const hasPedC = contours.some((c) => c.type === 'pedestrian');
      const hasCarC = contours.some((c) => c.type === 'car');
      if ((hasPedC && showPedestrianContours) || (hasCarC && showCarContours)) {
        checkPage(40);
        let lx = margin;
        const drawSwatch = (colorHex, lbl) => {
          const ch = colorHex.replace('#', '');
          doc.setFillColor(parseInt(ch.substring(0, 2), 16), parseInt(ch.substring(2, 4), 16), parseInt(ch.substring(4, 6), 16));
          doc.rect(lx, y - 6, 8, 8, 'F'); lx += 10;
          doc.setFontSize(7); doc.setFont(ff, 'normal'); doc.setTextColor(80, 80, 80);
          doc.text(san(lbl), lx, y); lx += doc.getTextWidth(san(lbl)) + 10;
        };
        if (hasPedC && showPedestrianContours) [5, 10, 15, 30].forEach((tMin) => drawSwatch(CONTOUR_COLORS.pedestrian[tMin], `${tMin}min`));
        if (hasCarC && showCarContours) [5, 10, 15].forEach((tMin) => drawSwatch(CONTOUR_COLORS.car[tMin], `${tMin}min(auto)`));
        y += 14;
      }
    } catch {
      if (mapInstance?.getCanvas) {
        try {
          const canvas = mapInstance.getCanvas();
          const mapImage = canvas.toDataURL('image/png');
          const imgRatio = canvas.width / canvas.height;
          const imgW = Math.min(usableWidth, 500);
          const imgH = imgW / imgRatio;
          checkPage(imgH + 30);
          addText('Karta lokacije nekretnine', margin, 10, { style: 'italic', color: [100, 100, 100] }); y += 4;
          doc.addImage(mapImage, 'PNG', margin, y, imgW, imgH); y += imgH + 16;
        } catch { addText('Prikaz karte nije moguce generirati.', margin, 10, { color: [150, 150, 150] }); }
      } else { addText('Prikaz karte nije moguce generirati.', margin, 10, { color: [150, 150, 150] }); }
    }
    } else {
      addText(
        (t && t('details.pdfMapUnavailable', 'Karta nije dostupna za izvoz (nema instance karte).')) ||
          'Karta nije dostupna za izvoz (nema instance karte).',
        margin,
        9,
        { color: [120, 120, 120] }
      );
      y += 10;
    }
  } else {
    addText(
      (t && t('details.pdfMapOmitted', 'Karta je iskljucena iz ovog PDF-a (opcija u panelu).')) ||
        'Karta je iskljucena iz ovog PDF-a (opcija u panelu).',
      margin,
      9,
      { color: [120, 120, 120] }
    );
    y += 10;
  }

  }

  // Pokrivenost poligonima je POSEBAN ključ (polygon_coverage) — ne smije pasti
  // s mapom niti ostati kad je ona ugašena. DOCX ima istu bravu.
  if (secOn('polygon_coverage') && coverageByConfiguration.length > 0) {
    addText('Pokrivenost poligonima po konfiguracijama', margin, 11, { style: 'bold' }); y += 4;
    addTable(['Konfiguracija', 'Radijus', 'Pokrivenost'], coverageByConfiguration.map((c) => [c.displayName, `${c.analysisRadiusMeters} m`, pctHr(c.coveragePercent)]), { headerColor: [59, 130, 246] });
  }

  // Osnovni pokazatelji najuže pripadaju "Pregledu lokacije", ne karti —
  // ostaju i kad je map_overview ugašen.
  addText('Osnovni pokazatelji', margin, 11, { style: 'bold' }); y += 4;
  addTable(['Pokazatelj', 'Vrijednost'], [
    ['Broj sadržaja', String(totalItems)],
    ['Broj kategorija', String(categoryEntries.length)],
    ['Stajališta javnog prijevoza', transportCategory ? String(transportCategory.count) : '-'],
    ['Koordinate', `${selectedLocation.lat.toFixed(6)}, ${selectedLocation.lon.toFixed(6)}`],
  ]);

  // ── 5. SADRZAJI U OKOLICI ───────────────────────────────────────────────

  if (secOn('objects_in_reach')) {
  addSubSectionTitle('1.2', 'Sadržaji u okolici');
  addText('Svi pronađeni sadržaji unutar radijusa pretrage (ravna linija).', margin, 10, { style: 'italic', color: [100, 100, 100] }); y += 4;
  /* Brojke iz MODELA (`amenitiesByCategory`: različite točke, retci po
     kategoriji, ustanove već sažete). Ovdje je stajao sirovi `count` sloja
     uz privatnu kopiju medijana — treći brojač za istu tablicu. */
  const pdfAmenityRows = Array.isArray(reportModel?.amenitiesByCategory)
    ? reportModel.amenitiesByCategory.filter((a) => (a.count ?? 0) > 0)
    : [];
  if (pdfAmenityRows.length > 0) {
    addTable(['Kategorija', 'Ukupno', 'Najbliži', 'Medijan 5 najbližih'], pdfAmenityRows.map((a) => [
      a.category,
      String(a.count),
      a.minDistanceM != null ? `${a.minDistanceM} m` : '-',
      a.avgDistanceM != null ? `${a.avgDistanceM} m` : '-',
    ]));
    // „Provjereno, nema" (zadatak A): rečenica je sastavljena u modelu
    // (formatCheckedEmptyNote — A6 formulacija i skraćivanje), ovdje se samo
    // ispisuje. Odgovara na pitanje „a gdje je sve ostalo?" prije nego čitatelj
    // sam zaključi da je lokacija pustinja.
    if (reportModel?.checkedEmptyNote) {
      addText(reportModel.checkedEmptyNote, margin, 9, { style: 'italic', color: [100, 100, 100] });
      y += 6;
    }
  } else { addText('Nema dostupnih podataka.', margin, 9, { color: [120, 120, 120] }); y += 8; }

  }

  // ── 6. OBRAZOVNE INSTITUCIJE ────────────────────────────────────────────

  if (secOn('education')) {
  // PDF je do sada ovu sekciju crtao sam: sirove kategorije iz baze, bez
  // razvrstavanja po razinama, bez reza na 500 m i bez stupca „Najbliža" — pa
  // su se tri formata koja renderiraju ISTI model razilazila baš ovdje
  // (vrtići pod „Osnovna škola", srednjih škola nema uopće). Sada dijeli kante
  // i formatiranje s DOCX-om i webom.
  const eduCategories = categoryEntries.filter((c) => categoryEntryLooksEducational(c, categoryMetaById));
  // Model ima prednost — samo on zna izokronu od 15 minuta. V. DOCX.
  const eduBuckets = reportModel?.education ?? buildEducationBuckets({
    eduCategories,
    categoryMetaById,
    radiusKm: EDU_RADIUS_KM,
  });
  addSubSectionTitle('1.3', `Obrazovne institucije ${eduBuckets.reachLabel}`);
  if (eduCategories.length > 0) {
    addTable(
      ['Vrsta ustanove', `Broj unutar ${eduBuckets.reachShort}`, 'Najbliža'],
      eduBuckets.summary.map((row) => [row.category, String(row.count), formatEducationNearest(row)])
    );
    eduBuckets.topByCategory.forEach((block) => {
      addText(`${block.category} — najbliže:`, margin, 9, { style: 'bold', color: [59, 130, 246] }); y += 2;
      addTable(
        ['Naziv', 'Udaljenost'],
        block.rows.map((r) => [r.name, r.distanceM != null ? `${r.distanceM} m` : '-']),
        { headerColor: [59, 130, 246] }
      );
    });
    const eduMissingNote = formatEducationMissingNote(eduBuckets.summary, eduBuckets.reachLabel);
    if (eduMissingNote) {
      addText(eduMissingNote, margin, 8, { color: [120, 120, 120] });
      y += 8;
    }
  } else {
    addText(
      'Prema podacima na karti nisu prepoznate obrazovne institucije u zadanom radijusu (škole, vrtići, fakulteti — i prema nazivu kategorije i prema OSM/DB atributima stavki). Ako su točke vidljive u odjeljcima 4. ili 5., provjerite naziv sloja u aplikaciji.',
      margin,
      9,
      { color: [120, 120, 120] }
    );
    y += 8;
  }

  }

  // ── 7. OKOLISNA ANALIZA ─────────────────────────────────────────────────

  addSubSectionTitle('1.4', 'Okolišna analiza');
  // Isti izbor kao model i DOCX — v. `selectGreenCoverage`.
  const allGreenCov = selectGreenCoverage(coverageByConfiguration, categoryMetaById);
  if (secOn('parks_greenery') && allGreenCov.length > 0) {
    addText('Zelenilo i parkovi', margin, 11, { style: 'bold' }); y += 4;
    addTable(['Tip', 'Radijus analize', 'Pokrivenost'], allGreenCov.map((gc) => [gc.displayName, `${gc.analysisRadiusMeters} m`, pctHr(gc.coveragePercent)]), { headerColor: [34, 139, 34] });
  }
  // Retci „Nema podataka" izostaju — isto kao DOCX i web.
  const pdfZoneRows = zoneChecks.filter((z) => z && z.status && z.status !== 'Nema podataka');
  if (secOn('zones_membership') && pdfZoneRows.length > 0) {
  addText('Lokacija unutar zona', margin, 11, { style: 'bold' }); y += 4;
  addTable(['Zona / Podrucje', 'Status'], pdfZoneRows.map((z) => [z.label, z.status === 'Unutar zone' ? 'DA' : z.status === 'U blizini' ? 'U blizini' : 'NE']), { headerColor: [100, 116, 139] });
  }

  if (secOn('env_risks')) { y += 4; addText('Okolisni rizici (iz ocjena)', margin, 11, { style: 'bold' }); y += 4; }
  const riskCategories = scores.filter((s) => categoryShowsNegativeImpact(s));
  if (secOn('env_risks') && riskCategories.length > 0) {
    addTable(['Rizik', 'Procjena', 'Ocjena'], riskCategories.map((s) => {
      const val = s.score ?? 0;
      // Inverted scale — see scoreCategoryFlags.riskLevelFromNegativeScore.
      const level = riskLevelFromNegativeScore(s);
      return [getScoreCategoryDisplayName(s, categoryMetaById), level, `${decHr(val)}/10`];
    }), { headerColor: [180, 60, 60] });
  } else { if (secOn('env_risks')) addTable(['Rizik', 'Procjena'], [['Okolisni rizici', 'Nizak / Nije detektiran']], { headerColor: [34, 139, 34] }); }

  // ── Osunčanost odabrane strane ─────────────────────────────────────────
  // Unutar 1.4 namjerno, bez novog broja: sekcija 4 je popunjena do 4.10, a
  // osunčanost je okolišni podatak kao i zelenilo ili buka. Ulazi samo kad je
  // korisnik na karti stavio kvačicu; brojke dolaze gotove iz modela.
  const pdfSolar = reportModel?.solar || null;
  if (secOn('solar') && pdfSolar) {
    y += 4;
    addText(solarSectionTitle(pdfSolar), margin, 11, { style: 'bold' }); y += 4;
    addText(solarHeadline(pdfSolar), margin, 9, { color: [60, 60, 60] }); y += 4;
    // Stupci s ispisanim satima zamjenjuju tablicu od dva stupca — isti
    // zapis broja (`solarMonthlyRows`), samo vidljiv kao godišnji tijek.
    const pdfSolarChart = solarMonthlyChart(pdfSolar, { short: true });
    if (pdfSolarChart) {
      drawColumnChart(pdfSolarChart);
    } else {
      addTable(
        ['Mjesec', 'Sati sunca / dan'],
        solarMonthlyRows(pdfSolar),
        { headerColor: [245, 158, 11] }
      );
    }
    // Usporedba svih strana zgrade — v. DOCX. Tablica ulazi samo kad je mjerena.
    // Slike sjena — v. DOCX. Crtane iz geometrije, ne hvatane s karte.
    if (Array.isArray(pdfSolar.shadowPanels) && pdfSolar.shadowPanels.length > 0) {
      addText(`Sjene tijekom dana — ${pdfSolar.date.day}. ${pdfSolar.date.month}.`, margin, 9, { style: 'bold' });
      y += 3;
      const side = 52; // mm; tri slike u nizu stanu na širinu stranice
      pdfSolar.shadowPanels.forEach((panel, i) => {
        try {
          doc.addImage(panel.dataUrl, 'PNG', margin + i * (side + 4), y, side, side);
        } catch {
          // Jedna slika ne smije srušiti sekciju.
        }
      });
      y += side + 4;
      addText(
        pdfSolar.shadowPanels
          .map((p2) => (p2.sunUp ? `${p2.label} (${p2.elevationDeg}°)` : `${p2.label} — ispod horizonta`))
          .join('   ·   '),
        margin, 8, { color: [110, 110, 110] }
      );
      y += 4;
      addText(
        'Sjene iz tlocrta i visina okolnih zgrada; reljef i vegetacija nisu uključeni. Sjever je gore.',
        margin, 8, { style: 'italic', color: [110, 110, 110] }
      );
      y += 5;
    }

    const pdfFacadeRows = solarFacadeRows(pdfSolar, { short: true });
    if (pdfFacadeRows.length > 0) {
      addText('Sve strane zgrade — usporedba', margin, 9, { style: 'bold' }); y += 3;
      addTable(SOLAR_FACADE_COLUMNS, pdfFacadeRows, { headerColor: [245, 158, 11] });
      const pdfSpread = solarFacadeSpreadNote(pdfSolar);
      if (pdfSpread) {
        addText(pdfSpread, margin, 8, { style: 'italic', color: [110, 110, 110] });
        y += 3;
      }
    }
    solarNotes(pdfSolar).forEach((n) => {
      addText(n, margin, 8, { style: 'italic', color: [110, 110, 110] });
      y += 3;
    });
    y += 4;
  }

  // Potres — iz modela (isti izvor kao DOCX i web). PDF ga ranije nije imao.
  const pdfQuake = reportModel?.earthquake ?? null;
  if (secOn('earthquake') && pdfQuake?.intenzitet) {
    addText('Potresna aktivnost', margin, 11, { style: 'bold' }); y += 4;
    addText(`Najveći očekivani intenzitet potresa: ${pdfQuake.intenzitet}.`, margin, 10, { style: 'bold' }); y += 4;
    if (pdfQuake.podkategorija) { addText(`Kategorija: ${pdfQuake.podkategorija}`, margin, 9); y += 3; }
    if (pdfQuake.opis) { addText(pdfQuake.opis, margin, 9, { style: 'italic', color: [80, 80, 80] }); y += 3; }
    addText('Izvor: sloj seizmičke ugroženosti (najveći zabilježeni makroseizmički intenzitet).', margin, 8, { style: 'italic', color: [110, 110, 110] });
    y += 6;
  }

  // ── 8. PROSTORNI PLANOVI ────────────────────────────────────────────────

  // spatial_notes i planned_projects su NEZAVISNI ključevi: napomene ne smije
  // ubiti gašenje planova ni obrnuto. Zajednički su im samo naslov 1.5 i
  // napomena o izvoru — oba se prikazuju kad je bilo što uključeno.
  const pdfPlannedOn = secOn('planned_projects');
  const pdfNotesOn = secOn('spatial_notes') && locationNotesByEntity.length > 0;
  if (pdfPlannedOn || pdfNotesOn) {
  addSubSectionTitle('1.5', 'Prostorni planovi i razvoj');
  if (pdfNotesOn) {
    addText('Napomene o lokaciji iz prostornih podataka:', margin, 10, { style: 'italic', color: [80, 80, 80] }); y += 4;
    addTable(['Kategorija', 'Napomena'], locationNotesByEntity.map((n) => [n.displayName, n.note]));
  }
  const plannedZones = (configPolygons || []).filter(
    (p) => p.tableName && (p.tableName.toLowerCase().includes('_plan') || p.tableName.toLowerCase().includes('namjena')) && p.columnValues?.length > 0
  );
  // Tablica zona pripada ključu planned_projects (kao u Wordu): bez ovog
  // uvjeta crtala se i kad je operater planove ugasio, a napomene ostavio.
  if (pdfPlannedOn && plannedZones.length > 0) {
    addText('Planirani projekti u blizini:', margin, 10, { style: 'bold' }); y += 4;
    const seen = new Set();
    const planRows = [];
    plannedZones.forEach((p) => {
      const pairs = getConfigurableColumnPairs(p);
      const name =
        pairs.length > 0
          ? pairs[0].value
          : p.columnValues?.length > 0
            ? p.columnValues[0]
            : p.categoryName || p.tableName;
      const key = `${p.categoryName || ''}-${p.tableName}-${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      planRows.push([name, p.containsSearchedLocation ? 'Unutar zone' : 'U blizini']);
    });
    if (planRows.length > 0) addTable(['Projekt / Zona', 'Status'], planRows);
  }
  /* Planirani gradski zahvati u blizini (faza D) — rečenice GOTOVE iz modela
     (`reportModel.plannedProjects[].text`); generator ništa ne slaže ni ne
     mjeri. Informativno, ocjena se ne mijenja. */
  const pdfPlannedProjects = pdfPlannedOn ? (reportModel?.plannedProjects ?? []) : [];
  if (pdfPlannedProjects.length > 0) {
    y += 4;
    addText(PLANNED_PROJECTS_TITLE, margin, 10, { style: 'bold' }); y += 4;
    addBulletList(pdfPlannedProjects.map((p) => p.text));
    y += 4;
    addText(PLANNED_PROJECTS_NOTE, margin, 8, { style: 'italic', color: [100, 100, 100] });
    y += 4;
  }
  if (pdfPlannedOn && locationNotesByEntity.length === 0 && plannedZones.length === 0 && pdfPlannedProjects.length === 0) {
    addText('Prema dostupnim prostornim planovima nema posebnih napomena za ovu lokaciju.', margin, 9, { color: [120, 120, 120] }); y += 8;
  }
  y += 4;
  doc.setFontSize(8); doc.setFont(ff, pdfFontStyle('italic')); doc.setTextColor(100, 100, 100);
  const planNote = doc.splitTextToSize(san('Napomena: Informacije o prostornim planovima temelje se na dostupnim javnim podatcima i ne moraju odrazavati najnovije izmjene.'), usableWidth);
  planNote.forEach((line) => { checkPage(13); doc.text(line, margin, y); y += 13; });
  }

  // ── 1.6 INFORMATIVNI SLOJEVI (kontekst, ne utjecu na ocjenu) ────────────
  // Items already filtered by Details.filterCategoryMapForDisplay before being
  // packed into categoryEntries — only contextually relevant info-only rows
  // (polygon contains the searched location, point not explicitly excluded)
  // make it here. Output their "smart" columns: drop empty/geometry/technical.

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

  const INFO_ONLY_MAX_PER_CAT = 8;
  /* PLAN-narativ-ocjene (spajanje izvoda): kad postoji model, slojevi se čitaju
     IZ NJEGA — isti izvod (collapsePolygonInfoLayer + formatMultiZoneSummary,
     uz izostavljanje slojeva prikazanih u 1.5) koji crta InfoLayers na oba
     ekrana. Vlastiti izvod ostaje samo za pozive bez modela; prije spajanja je
     ta kopija drukčije sažimala poligone i ponovno ispisivala potres koji je
     model već premjestio u 1.5. */
  const modelInfoLayers = reportModel?.informationLayers;
  if (secOn('info_layers') && (modelInfoLayers?.length > 0 || infoOnlyByCategory.length > 0)) {
    // tt(): null-safe wrapper. `t` is optional on the function — when it isn't
    // passed (e.g. unit tests, ad-hoc CLI export) we fall back to the Croatian
    // string so the PDF still renders correctly.
    const tt = (key, fallback, opts) =>
      (t ? t(key, { defaultValue: fallback, ...(opts || {}) }) : null) || fallback;

    y += 6;
    addText(tt('informationLayers.title', 'Informativni slojevi'), margin, 11, {
      style: 'bold',
      color: [30, 58, 138],
    });
    y += 2;
    addText(
      tt(
        'informationLayers.hint',
        'Slojevi označeni kao informativni — ne ulaze u izračun ocjene, ali nose kontekstualne podatke za lokaciju (npr. namjena prostora, status zone, napomene).'
      ),
      margin,
      8,
      { style: 'italic', color: [100, 100, 100] }
    );
    y += 6;

    const categorySuffix = tt('informationLayers.categorySuffix', 'informativno');
    const configHintLabel = tt('informationLayers.configHint', 'Konfiguracija (tehnički sloj):');
    const insideLabel = tt('informationLayers.inside', 'Unutar zone');
    const outsideLabel = tt('informationLayers.outside', 'Izvan zone');
    const itemFallback = tt('informationLayers.itemFallback', 'Stavka');
    const attributeCol = tt('informationLayers.attributeColumn', 'Atribut');
    const valueCol = tt('informationLayers.valueColumn', 'Vrijednost');

    if (modelInfoLayers?.length > 0) {
      /* IZ MODELA — isti popis koji crta InfoLayers na oba ekrana. */
      modelInfoLayers.forEach((layer) => {
        addText(`${layer.category} — ${categorySuffix}`, margin, 10, { style: 'bold' });
        y += 2;
        if (layer.tableName) {
          addText(`${configHintLabel} ${layer.tableName}`, margin + 6, 8, { color: [100, 116, 139] });
          y += 2;
        }
        if (layer.multiZoneSummary) {
          addText(`Podjela po zonama: ${layer.multiZoneSummary}`, margin + 6, 8, {
            style: 'italic',
            color: [3, 105, 161],
          });
          y += 2;
        }
        layer.items.slice(0, INFO_ONLY_MAX_PER_CAT).forEach((item) => {
          let statusLabel = '';
          if (item.isPolygon) {
            if (item.containsSearchedLocation === true) statusLabel = insideLabel;
            else if (item.containsSearchedLocation === false) statusLabel = outsideLabel;
          } else if (item.distanceM != null) {
            statusLabel = item.distanceM < 1000
              ? `${item.distanceM} m`
              : `${decHr(item.distanceM / 1000, 2)} km`;
          }
          addText(statusLabel ? `${item.title}   [${statusLabel}]` : item.title, margin + 8, 9, { style: 'normal' });
          y += 2;
          if (item.columns?.length > 0) {
            addTable(
              [attributeCol, valueCol],
              item.columns.map((c) => [c.name, c.value]),
              { headerColor: [148, 163, 184] }
            );
          }
          if (item.locationNote) {
            addText(item.locationNote, margin + 8, 8, { style: 'italic', color: [3, 105, 161] });
            y += 4;
          }
        });
        if (layer.items.length > INFO_ONLY_MAX_PER_CAT) {
          const moreCount = layer.items.length - INFO_ONLY_MAX_PER_CAT;
          addText(
            `+ ${tt('informationLayers.andMore', `${moreCount} dodatnih stavaka (puni prikaz u aplikaciji)`, { count: moreCount })}`,
            margin + 8,
            8,
            { color: [120, 120, 120] }
          );
          y += 6;
        }
        y += 4;
      });
    } else {
    infoOnlyByCategory.forEach(({ category, items }) => {
      const displayCat = items[0]
        ? getCategoryDisplayName(items[0])
        : getCategoryDisplayName({ categoryName: category });
      const cfgHint =
        items[0]?.tableName != null && String(items[0].tableName).trim() !== ''
          ? `${configHintLabel} ${String(items[0].tableName)}`
          : null;
      addText(`${displayCat} — ${categorySuffix}`, margin, 10, { style: 'bold' });
      y += 2;
      if (cfgHint) {
        addText(cfgHint, margin + 6, 8, { color: [100, 116, 139] });
        y += 2;
      }
      // Collapse polygon info layers the same way the DOCX report does:
      // AllowMultipleContaining=true keeps every containing polygon (building
      // can straddle zones); otherwise collapse to one — preferring the polygon
      // matching the address settlement — so non-overlapping zoning layers
      // don't print N near-identical entries.
      const polygonItems = items.filter((it) => it.type === 'polygon');
      const nonPolygonItems = items.filter((it) => it.type !== 'polygon');
      const allowMulti = items[0]?.allowMultipleContaining === true;
      let resolvedPolygons = polygonItems;
      if (polygonItems.length > 0) {
        const inside = polygonItems.filter((it) => it.containsSearchedLocation === true);
        if (inside.length > 0) {
          if (allowMulti) {
            resolvedPolygons = inside;
          } else {
            let bestMatch = null;
            if (settlement) {
              const norm = (s) => String(s || '').toLowerCase().replace(/["„""]/g, '').trim();
              const target = norm(settlement);
              bestMatch = inside.find((it) => {
                const friendly = norm(it.userFriendlyName ?? it.UserFriendlyName ?? '');
                if (friendly && (friendly === target || friendly.includes(target) || target.includes(friendly))) return true;
                return smartPairs(it).some((p) => {
                  const v = norm(p.value);
                  return v && (v === target || v.includes(target) || target.includes(v));
                });
              });
            }
            resolvedPolygons = [bestMatch || inside[0]];
          }
        } else {
          resolvedPolygons = polygonItems.slice(0, 1);
        }
      }
      const workingItems = [...resolvedPolygons, ...nonPolygonItems];

      // Secondary dedup: identical attribute sets across remaining items.
      const dedupSeen = new Set();
      const slice = workingItems.slice(0, INFO_ONLY_MAX_PER_CAT).filter((item) => {
        const key = smartPairs(item).map((p) => `${p.name}=${p.value}`).join('|');
        if (dedupSeen.has(key)) return false;
        dedupSeen.add(key);
        return true;
      });
      slice.forEach((item) => {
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
        const titleLine = statusLabel ? `${title}   [${statusLabel}]` : title;
        addText(titleLine, margin + 8, 9, { style: 'normal' });
        y += 2;
        if (pairs.length > 0) {
          addTable(
            [attributeCol, valueCol],
            pairs.map((p) => [p.name, p.value]),
            { headerColor: [148, 163, 184] }
          );
        }
        const note = item.locationNote || item.LocationNote;
        if (note) {
          addText(note, margin + 8, 8, { style: 'italic', color: [3, 105, 161] });
          y += 4;
        }
      });
      if (workingItems.length > INFO_ONLY_MAX_PER_CAT) {
        const moreCount = workingItems.length - INFO_ONLY_MAX_PER_CAT;
        addText(
          `+ ${tt('informationLayers.andMore', `${moreCount} dodatnih stavaka (puni prikaz u aplikaciji)`, { count: moreCount })}`,
          margin + 8,
          8,
          { color: [120, 120, 120] }
        );
        y += 6;
      }
      y += 4;
    });
    } // kraj legacy grane (bez modela)
  }


  // ═══════════════════════════════════════════════════════════════════════
  // SEKCIJA 2 — PROMETNA POVEZANOST LOKACIJE
  // ═══════════════════════════════════════════════════════════════════════
  doc.addPage(); y = margin;
  addSectionTitle(2, 'Prometna povezanost lokacije');

  // ── 4. DOSTUPNOST LOKACIJE ──────────────────────────────────────────────

  if (secOn('iso_maps')) {
  addSubSectionTitle('2.1', 'Dostupnost lokacije');
  /* ISTA tablica kao DOCX 1.4 i web — `reportModel.walkReachTable`. Ovdje je
     stajala vlastita kopija brojača; i ispravna kopija je druga brojka čim
     joj se ulaz razlikuje za jedno pravilo (v. `walkReachTable.js`). Bez
     modela tablicu gradi ista funkcija, ne kopija. */
  const walkTable =
    reportModel?.walkReachTable ??
    buildWalkReachTable({ categoryEntries, categoryMetaById, isochroneMap: isochronePolygons });
  const walkByIsochrone = walkTable.basis === 'isochrone';

  addText(
    walkByIsochrone ? 'Pješačka dostupnost (u krugu od 15 minuta hoda)' : 'Pješačka dostupnost (procjena po udaljenosti)',
    margin, 10, { style: 'bold' }
  ); y += 4;
  if (walkTable.rows.length > 0) {
    // Pregled prije tablice — iste brojke, isti retci kao Word i web.
    drawBarChart(walkReachChart(walkTable));
    const countCell = (n) => (n > 0 ? String(n) : '-');
    addTable(
      ['Kategorija', ...walkTable.columns.map((c) => c.label), 'Najbliži', 'Medijan 5 najbližih'],
      walkTable.rows.map((r) => [
        r.category,
        ...walkTable.columns.map((c) => countCell(r.counts[c.key])),
        r.minDistanceM != null ? `${r.minDistanceM} m` : '-',
        r.avgDistanceM != null ? `${r.avgDistanceM} m` : '-',
      ])
    );
  } else {
    addText(walkByIsochrone ? 'Nema sadržaja unutar pješačkih izokrona.' : 'Nema sadržaja u blizini.', margin, 9, { color: [120, 120, 120] }); y += 8;
  }

  if (Object.keys(isochronePolygons).length > 0) {
    // Brojke za auto iz modela (server broji nad izokronom auta) — v. carReach.js.
    const pdfCarRows = Array.isArray(reportModel?.carReach) ? reportModel.carReach : [];
    if (pdfCarRows.length > 0) {
      const cell = (v) => (v != null && v > 0 ? String(v) : '-');
      addText('Dostupnost automobilom (širi kontekst)', margin, 10, { style: 'bold' }); y += 4;
      addTable(['Kategorija', '5 min', '10 min', '15 min'], pdfCarRows.map((r) => [r.label, cell(r.min5), cell(r.min10), cell(r.min15)]));
    }
  }

  // Ista napomena kao DOCX i web — dolazi s tablicom iz modela.
  if (walkTable.note && walkTable.rows.length > 0) {
    doc.setFontSize(7.5); doc.setFont(ff, pdfFontStyle('italic')); doc.setTextColor(120, 120, 120);
    const isoNote = doc.splitTextToSize(san(walkTable.note), usableWidth);
    isoNote.forEach((line) => { checkPage(11); doc.text(line, margin, y); y += 10; });
    y += 4;
  }

  }

  // ── 2.2 POVEZANOST S KLJUČNIM TOČKAMA GRADA ────────────────────────────
  // Isti podaci kao Word 2.1–2.4 i web — `reportModel.cityConnections`. PDF
  // ovu sekciju dosad nije imao, a centar je dohvaćao sam (v. sekciju 3).
  const connections = reportModel?.cityConnections ?? null;
  const centre = centerConnection(connections);
  if (secOn('commute_jobs') && connections?.destinations?.length) {
    addSubSectionTitle('2.2', 'Povezanost s ključnim točkama grada');
    // Auto u terminu je prometna prognoza, javni prijevoz svoj ključ — grafikon
    // ne pokazuje ono što je u Manageru ugašeno.
    drawBarChart(cityConnectionsChart(connections, {
      includeCar: secOn('traffic_forecasts'),
      includeTransit: secOn('public_transport'),
    }));
    const sampleLabel = new Map((connections.samples || []).map((sm) => [sm.key, sm.label]));
    const cell = (v) => (v != null ? formatMinutes(v) : '-');
    connections.destinations.forEach((r) => {
      addText(r.label, margin, 10, { style: 'bold' }); y += 2;
      const rows = [];
      if (r.car) rows.push([`Automobil (${connections.typicalCarLabel})`, r.car.km != null ? `${decHr(r.car.km)} km` : '-', formatMinutes(r.car.minutes)]);
      if (r.walk) rows.push(['Pješice', r.walk.km != null ? `${decHr(r.walk.km)} km` : '-', formatMinutes(r.walk.minutes)]);
      if (rows.length > 0) addTable(['Nacin prijevoza', 'Udaljenost', 'Trajanje'], rows);
      const showTransit = secOn('public_transport') && r.transitByTime.some((t) => t.minutes != null);
      const showCar = secOn('traffic_forecasts') && r.carByTime.some((t) => t.minutes != null);
      if (showTransit || showCar) {
        const head = ['Vrijeme polaska'];
        if (showCar) head.push('Automobil');
        if (showTransit) head.push('Javni prijevoz', 'Nacin');
        addTable(head, connections.samples.map((sm) => {
          const row = [sampleLabel.get(sm.key) || sm.key];
          const car = r.carByTime.find((t) => t.key === sm.key);
          const tr = r.transitByTime.find((t) => t.key === sm.key);
          if (showCar) row.push(cell(car?.minutes));
          if (showTransit) row.push(cell(tr?.minutes), tr?.modes || '-');
          return row;
        }));
      }
    });
    addText(connections.note, margin, 8, { color: [120, 120, 120] }); y += 8;
  }

  // ── 9. PUT DO POSLA ─────────────────────────────────────────────────────

  if (secOn('commute_jobs') && commuteJobs.length > 0) {
    addSubSectionTitle('2.3', 'Put do posla');
    const avgCar = commuteJobs.filter((j) => j.carTimeMin != null);
    const avgWalk = commuteJobs.filter((j) => j.walkTimeMin != null);
    if (avgCar.length > 0 || avgWalk.length > 0) {
      const summaryRows = [];
      if (avgCar.length > 0) summaryRows.push(['Prosjecno vrijeme (automobil)', formatMinutes(avgCar.reduce((s, j) => s + j.carTimeMin, 0) / avgCar.length)]);
      if (avgWalk.length > 0) summaryRows.push(['Prosjecno vrijeme (pjeske)', formatMinutes(avgWalk.reduce((s, j) => s + j.walkTimeMin, 0) / avgWalk.length)]);
      addTable(['Pokazatelj', 'Vrijednost'], summaryRows, { headerColor: [59, 130, 246] });
    }
    commuteJobs.forEach((job) => {
      addText(job.label, margin, 10, { style: 'bold' }); y += 2;
      const commuteRows = [];
      if (job.carDistanceKm != null && job.carTimeMin != null) commuteRows.push(['Automobil', `${decHr(job.carDistanceKm)} km`, formatMinutes(job.carTimeMin)]);
      if (job.walkDistanceKm != null && job.walkTimeMin != null) commuteRows.push(['Pješice', `${decHr(job.walkDistanceKm)} km`, formatMinutes(job.walkTimeMin)]);
      if (commuteRows.length > 0) addTable(['Nacin prijevoza', 'Udaljenost', 'Trajanje'], commuteRows);
      if (secOn('traffic_forecasts') && job.carTomTomSchedules?.length) {
        addText('Prometne prognoze (automobil):', margin + 10, 9, { style: 'italic', color: [80, 80, 80] }); y += 2;
        addTable(['Vrijeme', 'Odlazak', 'Povratak'], job.carTomTomSchedules.map((slot) => [`${slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan'} ${slot.time}`, slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '-', slot.fromDurationMin != null ? formatMinutes(slot.fromDurationMin) : '-']));
      }
      if (secOn('public_transport') && job.otpSchedules?.length) {
        addText('Javni prijevoz:', margin + 10, 9, { style: 'italic', color: [80, 80, 80] }); y += 2;
        addTable(['Vrijeme', 'Odlazak', 'Povratak', 'Nacin'], job.otpSchedules.map((slot) => [`${slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan'} ${slot.time}`, slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '-', slot.fromDurationSec != null ? formatMinutes(slot.fromDurationSec / 60.0) : '-', slot.toModes || slot.fromModes || '']));
      }
    });
  }

  // ── 11. TRŽIŠNI KONTEKST ────────────────────────────────────────────────

  doc.addPage(); y = margin;
  addSectionTitle(3, 'Tržišni kontekst — tražene cijene kvadratnog metra');

  // Same median, same qualification, same sample size as the Word file and the
  // screen. This section used to print "Prosječne cijene nekretnina po
  // četvrtima bit će dostupne u DreamDwell V1.2" — a promise of future data,
  // still on the page long after the data existed.
  const pdfMarket = reportModel?.market ?? null;
  if (secOn('market_prices') && pdfMarket?.hasMedian) {
    const rows = [
      [
        `${pdfMarket.statLabel.charAt(0).toUpperCase()}${pdfMarket.statLabel.slice(1)} cijene`,
        pdfMarket.medianPricePerM2Formatted,
      ],
      ['Razina podatka', `${pdfMarket.areaLabel} (${pdfMarket.scopeLabel})`],
      ['Tip nekretnine', pdfMarket.propertyTypeLabel],
      ['Broj oglasa', String(pdfMarket.listingCount)],
    ];
    if (pdfMarket.rangeFormatted) rows.push(['Raspon P25-P75', pdfMarket.rangeFormatted]);
    if (pdfMarket.period) rows.push(['Razdoblje oglasa', pdfMarket.period]);
    addTable(['Pokazatelj', 'Vrijednost'], rows);
    drawRangeChart(marketRangeChart(pdfMarket));
    addText(pdfMarket.note, margin, 8, { color: [100, 100, 100] });
    y += 8;
  } else if (secOn('market_prices')) {
    addText(
      reportModel?.marketNote ||
        'Za ovu lokaciju trenutno nemamo dovoljno oglasa za procjenu tržišne cijene.',
      margin, 9, { color: [120, 120, 120] }
    );
    y += 8;
  }
  if (secOn('market_prices')) {
  addText(
    'Izvor: agregacija oglasa u bazi DreamDwell. Riječ je o traženim cijenama iz oglasa, ne o ostvarenim transakcijama.',
    margin, 8, { color: [120, 120, 120] }
  );
  }
  y += 10;
  // Udaljenost do centra — iz ISTOG retka kao 2.2 (`centerConnection` nad
  // modelom). Ovdje je PDF sam zvao TomTom bez termina (promet u trenutku
  // izrade) i imao svoju kopiju koordinata centra.
  if (secOn('center_distance')) {
  addText('Udaljenost do centra grada (Trg bana Jelačića)', margin, 11, { style: 'bold' }); y += 4;
  const centerRows = [];
  if (centre?.car) centerRows.push([`Automobil (${connections.typicalCarLabel})`, centre.car.km != null ? `${decHr(centre.car.km)} km` : '-', formatMinutes(centre.car.minutes)]);
  if (centre?.transit) centerRows.push([`Javni prijevoz${centre.transit.modes ? ` (${centre.transit.modes})` : ''}`, '-', formatMinutes(centre.transit.minutes)]);
  if (centre?.walk) centerRows.push(['Pješice', centre.walk.km != null ? `${decHr(centre.walk.km)} km` : '-', formatMinutes(centre.walk.minutes)]);
  if (centerRows.length > 0) addTable(['Način prijevoza', 'Udaljenost', 'Trajanje'], centerRows);
  else { addText('Nije moguće izračunati udaljenost do centra.', margin, 9, { color: [120, 120, 120] }); y += 8; }
  }

  // ── 2. SAZETAK ANALIZE ──────────────────────────────────────────────────

  doc.addPage(); y = margin;
  addSectionTitle(4, 'Zaključak i opći dojam lokacije');

  // Pros/cons used to live here as scored bullets. They moved to the standalone
  // "Što to znači u praksi" block lower down so the PDF mirrors the Word and web
  // reports, which carry that summary separately from the per-category bars.
  if (secOn('category_scores')) {
  addSubSectionTitle('4.1', 'Ocjene po kategorijama i tumačenje');

  if (shownScores.length > 0) {
    addText('Ocjene po kategorijama', margin, 11, { style: 'bold' }); y += 8;
    // Broj i najbliži iz kruga od 15 min hoda (model `scoreReach`), kao u Wordu i na webu.
    const scoreReach = reportModel?.scoreReach || null;
    if (scoreReach?.note) { addText(scoreReach.note, margin, 8, { color: [100, 100, 100] }); y += 4; }
    const maxBarWidth = usableWidth - 220;
    [...shownScores].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).forEach((s) => {
      drawScoreBar(getScoreCategoryDisplayName(s, categoryMetaById), s.score ?? 0, maxBarWidth, categoryShowsNegativeImpact(s), formatScoreCategoryMetaHr(s, scoreReach));
    });
    y += 6;
  }

  const scoresForVerdict = shownScores.filter((s) => !categoryShowsNegativeImpact(s));
  const pzPctForVerdict = primaryZonePercentile(scoresData?.primaryZoneKey, scoresData?.zonePercentiles);
  const verdictKeyPdf = computeVerdictKey(scoresData?.totalLocationScore, scoresData?.percentileRank, pzPctForVerdict);
  if (verdictKeyPdf && t) {
    y += 10;
    addText(t('scoreResults.interpretationTitle', 'Zakljucak'), margin, 11, { style: 'bold', color: [15, 23, 42] });
    y += 4;
    // Rečenica razreda namjerno izostaje — v. DOCX.
    // Postotak iz istog skupa kao i prosjek ispod njega — v. DOCX.
    const preferredPdf = preferredPercentile(scoresData, zoneRanking);
    if (preferredPdf) {
      const pctLine = `Lokacija se nalazi unutar ${formatTopPercentile(preferredPdf.percentile, preferredPdf.zoneLabel ?? undefined)}.`;
      addText(pctLine, margin, 8, { color: [71, 85, 105] });
      y += 6;
      // Metodologija uz postotak — v. DOCX. Rečenica dolazi gotova iz modela.
      if (reportModel?.scoreBenchmarkNote) {
        addText(reportModel.scoreBenchmarkNote, margin, 8, { color: [71, 85, 105] });
        y += 6;
      }
    }
    // Zone percentiles moved to the "Pozicija u širem kontekstu" block so the
    // PDF lists every zone, not only the primary one, like the other formats.
    // Bilješka o razlici postotaka namjerno izostaje (v. DOCX) — isti skup kao gore.
    // Izbor iz modela (`categoryDisplay`) — isti poredak kao „Prednosti", bez skrivenih.
    const asRow = (c) => ({ name: getScoreCategoryDisplayName(c, categoryMetaById), score: Number(c.score) });
    const topV = reportModel?.categoryDisplay?.strongest
      || [...scoresForVerdict].sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0)).slice(0, 2).map(asRow);
    const weakV = reportModel?.categoryDisplay?.weakest
      || [...scoresForVerdict].sort((a, b) => Number(a.score ?? 0) - Number(b.score ?? 0)).slice(0, 2).map(asRow);
    if ((topV.length || weakV.length) && t) {
      if (topV.length) {
        addText(
          `${t('scoreResults.interpretationTopCategory', 'Najjače kategorije')}: ${topV.map((c) => `${c.name} ${decHr(c.score)}`).join(', ')}`,
          margin,
          8,
          { color: [21, 128, 61] }
        );
        y += 6;
      }
      if (weakV.length) {
        addText(
          `${t('scoreResults.interpretationWeakCategory', 'Slabije kategorije')}: ${weakV.map((c) => `${c.name} ${decHr(c.score)}`).join(', ')}`,
          margin,
          8,
          { color: [180, 83, 9] }
        );
        y += 6;
      }
    }
    y += 4;
  }

  }

  if (secOn('ai_insight') && scoresData?.aiInsight?.text && String(scoresData.aiInsight.text).trim()) {
    y += 12;
    addText('AI tumačenje (generirano)', margin, 11, { style: 'bold', color: [146, 64, 14] });
    y += 4;
    addText(
      'Sljedeći tekst generiran je pomoću AI-a na temelju strukturiranih podataka analize. Ne predstavlja službeno mišljenje niti pravno savjetovanje.',
      margin,
      8,
      { style: 'italic', color: [100, 100, 100] }
    );
    y += 6;
    doc.setFontSize(9);
    doc.setFont(ff, 'normal');
    doc.setTextColor(30, 30, 30);
    const aiLines = doc.splitTextToSize(san(String(scoresData.aiInsight.text).trim()), usableWidth);
    aiLines.forEach((line) => {
      checkPage(12);
      doc.text(line, margin, y);
      y += 12;
    });
    if (scoresData.aiInsight.model) {
      y += 4;
      doc.setFontSize(7);
      doc.setTextColor(120, 120, 120);
      const meta = `Model: ${scoresData.aiInsight.model}${scoresData.aiInsight.cached ? ' (cache)' : ''}`;
      doc.text(san(meta), margin, y);
      y += 10;
    }
  }

  if (secOn('noise') && zagrebSkbWmsInfo && !zagrebSkbWmsInfo.loading && !zagrebSkbWmsInfo.error && zagrebSkbWmsInfo.noiseRazinaDb) {
    y += 8;
    addText(`${ZAGREB_SKB_NOISE_TITLE_HR} (strategijska karta — razina, dB)`, margin, 11, { style: 'bold' }); y += 4;
    const slotHeaders = ZAGREB_SKB_TIME_SLOT_VALUES;
    const noiseRows = ZAGREB_SKB_TRANSPORT_ORDER.map((tk) => {
      const label = ZAGREB_SKB_TRANSPORT_LABELS_HR[tk] || tk;
      return [label, ...slotHeaders.map((ts) => {
        const v = zagrebSkbWmsInfo.noiseRazinaDb[tk]?.[ts];
        return formatSkbDbCell(v, 'hr-HR');
      })];
    });
    addTable(['Tip prometa', ...slotHeaders], noiseRows); y += 4;
    if (zagrebSkbWmsInfo.lat != null && zagrebSkbWmsInfo.lng != null) {
      addText(`Točka upita: ${Number(zagrebSkbWmsInfo.lat).toFixed(5)}, ${Number(zagrebSkbWmsInfo.lng).toFixed(5)}`, margin, 8, { color: [100, 100, 100] });
    }
    addText('Izvor: Geoportal Grada Zagreba (strategijska karta buke).', margin, 8, { color: [120, 120, 120] }); y += 6;
  }

  if (totalScore != null) {
    checkPage(30); doc.setFontSize(12); doc.setFont(ff, 'bold'); doc.setTextColor(30, 58, 138);
    doc.text(san(`Dostupnost sadržaja: ${decHr(totalScore)} / 10`), margin, y); y += 20;
  }

  // ── 4.2–4.10 Blokovi zaključka iz modela ────────────────────────────────────
  // Verdict, 15-minute neighbourhood, user profile, SWOT and audience fit.
  // The Word file has carried these for a while; the PDF never had them, so
  // the two documents handed to the same client reached different depths of
  // conclusion. All of it comes from utils/reportConclusion.js — nothing here
  // is computed a second time.
  const pdfConclusion = reportModel?.conclusion ?? null;

  if (secOn('impression') && pdfConclusion?.verdict?.text) {
    y += 10;
    addText(pdfConclusion.verdict.text, margin, 10, { style: 'bold', color: [15, 23, 42] });
    y += 8;
  }

  // ── 4.2 Pozicija u širem kontekstu (zone percentiles) ──────────────────────
  // Mirrors the Word file and the web report: every zone percentile the hex
  // backend returned, as its own labelled block. The PDF used to quote only the
  // primary-zone percentile inside the verdict, so the three documents about the
  // same address showed different figures. `t` may be absent in some call paths;
  // fall back to the raw label so the block still renders, like the other formats.
  {
    const zonePcts = scoresData?.zonePercentiles;
    if (secOn('wider_context') && zonePcts && typeof zonePcts === 'object') {
      const tf = typeof t === 'function' ? t : (k, fb) => fb;
      /* Model vraća samo zone koje izvještaj drugdje ne izgovara (zona adrese
         je već u 4.1); `null` = nema ih, sekcija izostaje. */
      const zoneLines = reportModel && 'widerContext' in reportModel
        ? (reportModel.widerContext?.lines || [])
        : Object.entries(zonePcts)
          .filter(([, v]) => Number.isFinite(Number(v)))
          .map(([k, v]) => `Lokacija se nalazi unutar ${formatTopPercentile(Number(v), zoneLabelForPdf(k, zoneRanking, tf))}.`);
      if (zoneLines.length > 0) {
        addSubSectionTitle('4.2', 'Pozicija u širem kontekstu');
        addBulletList(zoneLines, { color: [60, 60, 60] });
        y += 6;
      }
    }
  }

  // ── 4.3 Što to znači u praksi (top prednosti / nedostaci) ───────────────────
  // The plain strengths/drawbacks summary the Word and web reports carry: same
  // category names, no scores (the score bars in 4.1 carry those), capped at
  // four each. Until now the PDF had no matching block — it printed every pro
  // and con with a score inside 4.1.
  // Nedostaci su nalazi s dokazom iz modela (`practiceCons`); bez modela stari popis naziva.
  const consList = Array.isArray(reportModel?.practiceCons)
    ? reportModel.practiceCons
    : allCons.slice(0, 4).map((s) => getScoreCategoryDisplayName(s, categoryMetaById));
  if (secOn('practice_meaning') && (pros.length > 0 || consList.length > 0)) {
    addSubSectionTitle('4.3', 'Što to znači u praksi');
    if (pros.length > 0) {
      addText('Prednosti:', margin, 10, { style: 'bold', color: [22, 163, 74] }); y += 4;
      addBulletList(pros.slice(0, 4).map((s) => getScoreCategoryDisplayName(s, categoryMetaById)), { color: [22, 120, 60] });
      y += 6;
    }
    if (consList.length > 0) {
      addText('Nedostaci:', margin, 10, { style: 'bold', color: [220, 38, 38] }); y += 4;
      addBulletList(consList, { color: [180, 40, 40] });
      y += 6;
    }
  }

  const pdfWalk = reportModel?.walkability;
  if (secOn('walkability_15min') && pdfWalk && (pdfWalk.rows || []).some((r) => r.t5 || r.t10 || r.t15)) {
    addSubSectionTitle('4.4', '15-minutna četvrt - esencijali pješice');
    const tick = (v) => (v ? 'DA' : '-');
    addTable(
      ['Esencijal', '5 min', '10 min', '15 min'],
      pdfWalk.rows.map((r) => [r.label, tick(r.t5), tick(r.t10), tick(r.t15)])
    );
    if (pdfWalk.verdictText) {
      addText(pdfWalk.verdictText, margin, 9, { color: [60, 60, 60] });
      y += 8;
    }
  }

  if (secOn('lifestyle_profile') && (pdfConclusion?.profiles || []).length > 0) {
    addSubSectionTitle('4.5', 'Najbolji profil korisnika');
    addTable(
      ['Profil', 'Ocjena', 'Procjena'],
      pdfConclusion.profiles.map((pr) => [
        pr.label,
        pr.score != null ? decHr(pr.score) : '-',
        pr.verdict || '-',
      ])
    );
  }

  const pdfSwot = pdfConclusion?.swot;
  if (secOn('swot') && pdfSwot && ((pdfSwot.strengths || []).length > 0 || (pdfSwot.weaknesses || []).length > 0)) {
    addSubSectionTitle('4.6', 'SWOT - sažetak lokacije');
    const quad = (title, arr, color) => {
      if (!arr || arr.length === 0) return;
      addText(title, margin, 10, { style: 'bold', color });
      y += 4;
      addBulletList(arr, { color: [60, 60, 60] });
      y += 6;
    };
    quad('Snage', pdfSwot.strengths, [22, 163, 74]);
    quad('Slabosti', pdfSwot.weaknesses, [220, 38, 38]);
    quad('Prilike', pdfSwot.opportunities, [37, 99, 235]);
    quad('Prijetnje', pdfSwot.threats, [180, 83, 9]);
  }

  const pdfAudience = pdfConclusion?.audience;
  if (secOn('who_is_it_for') && pdfAudience && ((pdfAudience.idealFor || []).length > 0 || (pdfAudience.notIdealFor || []).length > 0)) {
    addSubSectionTitle('4.7', 'Za koga je ova lokacija');
    if ((pdfAudience.idealFor || []).length > 0) {
      addText('Idealna za', margin, 10, { style: 'bold', color: [22, 163, 74] });
      y += 4;
      addBulletList(pdfAudience.idealFor, { color: [60, 60, 60] });
      y += 6;
    }
    if ((pdfAudience.notIdealFor || []).length > 0) {
      addText('Možda nije idealna za', margin, 10, { style: 'bold', color: [220, 38, 38] });
      y += 4;
      addBulletList(pdfAudience.notIdealFor, { color: [60, 60, 60] });
      y += 6;
    }
  }

  // ── 4.8 Usporedba lokacija (A / B / C) ──────────────────────────────────
  // Table shape comes from reportCompare.buildLocationCompare, so the PDF and
  // the Word file cannot disagree about which categories appear or in what
  // order. It also returns null for a single location — the old code here
  // rendered a one-column "comparison" whenever any of A/B/C was set.
  const pdfCompare = reportModel?.locationCompare || null;
  if (secOn('location_comparison') && pdfCompare) {
    addSubSectionTitle('4.8', 'Usporedba lokacija');
    addTable(pdfCompare.indicatorHeaders, pdfCompare.indicatorRows);
    if (pdfCompare.hasCommute) {
      addText('Usporedba putovanja do odredista', margin, 10, { style: 'bold' });
      y += 4;
      addTable(pdfCompare.commuteHeaders, pdfCompare.commuteRows);
    }
  }

  // ── 4.9 STRUČNI KOMENTAR ────────────────────────────────────────────────

  if (secOn('expert_comment')) {
  addSubSectionTitle('4.9', 'Stručni komentar');
  const averageGreenCoverage = allGreenCov.length > 0
    ? allGreenCov.reduce((sum, c) => sum + Number(c.coveragePercent), 0) / allGreenCov.length
    : null;
  // Iz modela, CIJELI — i vožnja do centra (`cityConnections`). Isti
  // komentar kao Word i web. Vlastiti izvod je rezerva bez modela.
  const centerTravelText = centre?.carText ?? null;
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

  doc.setFontSize(10); doc.setFont(ff, 'normal'); doc.setTextColor(30, 30, 30);
  doc.splitTextToSize(san(comment), usableWidth).forEach((line) => { checkPage(14); doc.text(line, margin, y); y += 14; });
  }


  const pdfContext = reportModel?.contextCompare;
  if (secOn('context_comparison') && pdfContext && pdfContext.dimensions.length > 0) {
    addSubSectionTitle('4.10', 'Usporedba (kontekst)');
    addText(pdfContext.intro, margin, 9, { color: [100, 100, 100] });
    y += 4;
    addBulletList(pdfContext.dimensions.map((d) => d.text), { color: [60, 60, 60] });
    y += 6;
  }

  if (reportModel?.closingSummary) {
    y += 6;
    addText(reportModel.closingSummary, margin, 9, { color: [30, 41, 59] });
    y += 8;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SEKCIJA 5 — IZVORI PODATAKA I OBVEZATNOST IZVJEŠĆA
  // ═══════════════════════════════════════════════════════════════════════
  if (secOn('sources')) {
  addSectionTitle(5, 'Izvori podataka i obvezatnost izvješća');

  // ── DISCLAIMER ──────────────────────────────────────────────────────────

  y += 16; checkPage(60);
  doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.5); doc.line(margin, y, margin + usableWidth, y); y += 14;
  doc.setFontSize(8); doc.setFont(ff, pdfFontStyle('italic')); doc.setTextColor(120, 120, 120);
  doc.splitTextToSize(san('Izvještaj je izrađen na temelju dostupnih javnih prostornih i geografskih podataka te služi isključivo u informativne svrhe. Ne predstavlja službenu procjenu vrijednosti nekretnine.'), usableWidth)
    .forEach((line) => { checkPage(12); doc.text(line, margin, y); y += 12; });

  }

  // ── FOOTER ──────────────────────────────────────────────────────────────

  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(7); doc.setFont(ff, 'normal'); doc.setTextColor(160, 160, 160);
    /* Bez retka „H3 … · ver. …" — kupcu ne govori ništa (vlasnik ga je brisao
       iz svakog izvještaja). Podrijetlo ocjene ostaje u snimci (`scoreCalc`). */
    doc.text(san(`DreamDwell V1.1.0 | ${street} | ${dateStr}`), margin, pageHeight - 20);
    doc.text(san(`Stranica ${i} / ${totalPages}`), pageWidth - margin, pageHeight - 20, { align: 'right' });
    doc.setDrawColor(220, 220, 220); doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 28, pageWidth - margin, pageHeight - 28);
  }

  const safeFilename = san(street).replace(/[^a-zA-Z0-9\-_ ]/g, '').replace(/\s+/g, '-').substring(0, 50);
  doc.save(`DreamDwell-Analiza-${safeFilename}.pdf`);
}
