/**
 * Planirani gradski zahvati u blizini — JEDAN izvod za Word, PDF i web
 * (faza D, PLAN-planned-projects.md §8). Ključ sekcije: `planned_projects`.
 *
 * ŠTO JE OVO
 * ──────────
 * Backend (`GET /api/PlannedProject/near`) vraća PRIHVAĆENE kandidate unutar
 * radijusa njihova izvora, s udaljenošću i smjerom. Ovdje se od toga slaže
 * rečenica koju čitatelj vidi, npr.
 *
 *   „Oko 920 m istočno: Dom zdravlja Zagreb – Zapad – ambulanta Špansko —
 *    izrada projektne dokumentacije, građenje (Kapitalna ulaganja Grada
 *    Zagreba 2024.)"
 *
 * Rečenica se sastavlja U MODELU, jednom; rendereri je samo ispisuju. Da je
 * svaki renderer slaže sam, prva izmjena formulacije bi razišla Word i web —
 * upravo ono što se s cijenom već dogodilo (AI_CONTEXT §2.4).
 *
 * INFORMATIVNO — NE ULAZI U OCJENU. Faza E (scoring) dolazi tek kad se vidi
 * kako ovo izgleda na stvarnim izvještajima.
 *
 * FORMULACIJA JE OPREZNA NAMJERNO (§8): zahvat je „naveden u izvoru", nikad
 * „bit će". Izvor i godina idu uz SVAKU stavku — tvrdnja bez izvora ne ide van.
 *
 * Ovaj modul NE dohvaća ništa (komponente i generatori ga uvoze; v.
 * `report.purity.test.js`). Dohvat je u `plannedProjectsFetch.js`.
 */

import { decHr, hrQuotes } from './hrFormat';

/** Naslov bloka — isti u sva tri formata. */
export const PLANNED_PROJECTS_TITLE = 'Planirani gradski zahvati u blizini';

/**
 * Napomena ispod naslova. Ne spominje grad ni izvor po imenu: izvor stoji uz
 * svaku stavku, a tekst mora vrijediti i za drugu instalaciju.
 */
export const PLANNED_PROJECTS_NOTE =
  'Informativno — ne ulazi u ocjenu lokacije. Zahvati su preuzeti iz javnih izvora i pregledani prije uvrštavanja; izvor i godina navedeni su uz svaku stavku. Planirani zahvat nije jamstvo izvedbe: opseg i rokovi mogu se promijeniti.';

/** Ispod ovoga (m) zahvat je NA lokaciji — isti prag kao backend `OnSiteDistanceM`. */
const ON_SITE_M = 1;

/** Dva zapisa istog zahvata (npr. kapitalna ulaganja 2023. i 2024.) — bliže od ovoga je ista točka. */
const SAME_PLACE_M = 50;

const DIRECTIONS_HR = [
  'sjeverno',
  'sjeveroistočno',
  'istočno',
  'jugoistočno',
  'južno',
  'jugozapadno',
  'zapadno',
  'sjeverozapadno',
];

const YEAR_RE = /\b(19|20)\d{2}\b/;

/** Konačan broj ili null — `Number(null)` je 0 i ne smije proći kao izmjereno. */
function finite(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Polje iz odgovora backenda — camelCase ili PascalCase (ovisno o serializeru). */
function field(row, name) {
  if (!row) return undefined;
  const v = row[name];
  if (v !== undefined) return v;
  return row[name.charAt(0).toUpperCase() + name.slice(1)];
}

/**
 * Smjer svijeta iz kuta (0° = sjever, u smjeru kazaljke), osam strana.
 * `null` kad smjera nema (zahvat je na samoj lokaciji).
 */
export function bearingToDirectionHr(bearingDeg) {
  const b = finite(bearingDeg);
  if (b == null) return null;
  const norm = ((b % 360) + 360) % 360;
  return DIRECTIONS_HR[Math.round(norm / 45) % 8];
}

/**
 * Udaljenost kakvu čitatelj očekuje uz „oko": na 10 m ispod kilometra
 * („470 m"), na stotinu metara iznad („1,2 km"). Metar točnosti bi lagao —
 * zahvat je točka u izvoru, ne ulaz u zgradu.
 */
export function formatPlannedDistance(distanceM) {
  const d = finite(distanceM);
  if (d == null) return '';
  const r = Math.max(10, Math.round(d / 10) * 10);
  return r < 1000 ? `${r} m` : `${decHr(r / 1000, 1)} km`;
}

/**
 * Navod izvora s godinom. Godinu nosi navod („Kapitalna ulaganja Grada
 * Zagreba 2024."), ili planirana godina zahvata, ili — kad izvor nema ni
 * jedno — godina kad je zapis preuzet. Bez navoda nema stavke (`null`).
 */
export function plannedProjectCitation(row) {
  const label = String(field(row, 'sourceCitation') || field(row, 'sourceName') || '').trim();
  if (!label) return null;
  if (YEAR_RE.test(label)) return label;
  const base = label.replace(/[.,;:\s]+$/, '');
  const plannedYear = finite(field(row, 'plannedYear'));
  if (plannedYear != null) return `${base}, ${plannedYear}.`;
  const seen = field(row, 'lastSeenAt');
  const seenYear = seen ? new Date(seen).getFullYear() : null;
  if (Number.isFinite(seenYear)) return `${base}, preuzeto ${seenYear}.`;
  return base;
}

/** Godina za odabir novijeg od dva zapisa istog zahvata. */
function citationYear(row) {
  const m = String(field(row, 'sourceCitation') || field(row, 'sourceName') || '').match(YEAR_RE);
  if (m) return Number(m[0]);
  return finite(field(row, 'plannedYear')) ?? 0;
}

/** Naziv iz izvora → tekst za čitatelja: hrvatski navodnici, crtica s razmacima. */
function displayTitle(raw) {
  return hrQuotes(String(raw || '').trim()).replace(/\s+-\s+/g, ' – ');
}

/** Ključ za „isti zahvat": naziv bez interpunkcije i velikih slova. */
function sameProjectKey(raw) {
  return String(raw || '')
    .toLocaleLowerCase('hr-HR')
    .replace(/["„“”'’]/g, '')
    .replace(/[\s\-–—,.]+/g, ' ')
    .trim();
}

/**
 * Faza zahvata. Kapitalna ulaganja je nose u opisu („izrada projektne
 * dokumentacije, građenje"); izvor s mapiranim statusom („u planu") u
 * statusu. `unknown` se ne ispisuje — to je izostanak podatka, ne faza.
 */
function phaseOf(row) {
  const description = String(field(row, 'description') || '').trim().replace(/[.\s]+$/, '');
  if (description) return description;
  const status = String(field(row, 'status') || '').trim();
  if (status && status.toLowerCase() !== 'unknown') return status;
  return null;
}

/**
 * Sirovi odgovor `/PlannedProject/near` → stavke modela.
 *
 * @param {Array|null|undefined} raw
 * @returns {Array<{id, title, phase, distanceM, direction, source, status, categoryKey, text}>|null}
 *   `null` = nije dohvaćeno (kupac nije platio, dohvat pao, stara snimka);
 *   `[]` = dohvaćeno, u blizini nema prihvaćenih zahvata. Oba znače: blok izostaje.
 */
export function buildPlannedProjects(raw) {
  if (!Array.isArray(raw)) return null;

  const rows = raw
    .map((row) => ({ row, distanceM: finite(field(row, 'distanceM')), citation: plannedProjectCitation(row) }))
    // Bez udaljenosti nema rečenice „oko … m"; bez izvora nema tvrdnje.
    .filter((x) => x.distanceM != null && x.citation && String(field(x.row, 'title') || '').trim());

  /* Isti zahvat u dva izvora (proračun 2023. i 2024.) ostaje JEDNOM, iz
     novijeg — on nosi aktualnu fazu. Pravilo je ovdje, na ulazu modela, a ne
     u jednom rendereru (AI_CONTEXT §2.9b: deduplikacija ide na ulaz). */
  const kept = [];
  rows.forEach((x) => {
    const key = sameProjectKey(field(x.row, 'title'));
    const twinIdx = kept.findIndex(
      (k) => sameProjectKey(field(k.row, 'title')) === key && Math.abs(k.distanceM - x.distanceM) <= SAME_PLACE_M
    );
    if (twinIdx < 0) {
      kept.push(x);
      return;
    }
    const twin = kept[twinIdx];
    const newer =
      citationYear(x.row) > citationYear(twin.row) ||
      (citationYear(x.row) === citationYear(twin.row) && Number(field(x.row, 'id')) > Number(field(twin.row, 'id')));
    if (newer) kept[twinIdx] = x;
  });

  // Poredak ne ovisi o redu u odgovoru: snimka mora biti reproducibilna.
  kept.sort((a, b) => a.distanceM - b.distanceM || Number(field(a.row, 'id')) - Number(field(b.row, 'id')));

  return kept.map(({ row, distanceM, citation }) => {
    const title = displayTitle(field(row, 'title'));
    const phase = phaseOf(row);
    const onSite = distanceM < ON_SITE_M;
    const direction = onSite ? null : bearingToDirectionHr(field(row, 'bearingDeg'));
    const lead = onSite
      ? 'Na samoj lokaciji'
      : `Oko ${formatPlannedDistance(distanceM)} ${direction || 'od lokacije'}`;
    return {
      id: field(row, 'id') ?? null,
      title,
      phase,
      distanceM: Math.round(distanceM),
      direction,
      source: citation,
      status: field(row, 'status') ?? null,
      categoryKey: field(row, 'categoryKey') ?? null,
      text: `${lead}: ${title}${phase ? ` — ${phase}` : ''} (${citation})`,
    };
  });
}
