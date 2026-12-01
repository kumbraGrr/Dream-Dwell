/**
 * Platform-agnostic content helpers shared by every report surface (DOCX,
 * PDF, SharedReport snapshot). Pure functions — no rendering primitives, no
 * imports from `docx` / `jspdf` / React. Each helper returns plain JS data;
 * each surface renders that data with its own primitives.
 *
 * Why this exists: before extraction, DOCX had ~250 lines of these helpers
 * inline. PDF and Shared snapshot were about to copy them, which would
 * cause divergence within a sprint. This module is the single source.
 *
 * When adding a helper:
 *  - keep it pure (no I/O except the one explicit fetch helper)
 *  - return null on missing data — callers silently skip the section
 *  - document the polygon table-name match patterns
 */

import API_BASE_URL from '../config/api';
import { isPointInPolygonRing } from './pointInPolygon';
import {
  EDUCATION_SUBTYPES,
  educationSubtypePresent,
  categoryEntryLooksTransport,
} from './categoryKeywordMatch';

// ============================================================================
// SECTION 1 — Auth / fetch helpers
// ============================================================================

/**
 * Auth headers identical to SearchBox.apiAuthHeaders — keep in sync. Keycloak
 * token lives on `window.keycloak` so we don't need to thread it through props.
 */
export function apiAuthHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// ============================================================================
// SECTION 2 — Data extractors from configPolygons
// ============================================================================

/**
 * Is the meaning of the `crime_rate` column confirmed?
 *
 * The Zagreb reference data yields 60.8. That is NOT MUP's published crime
 * figure — MUP reports offences per 100 000 inhabitants, which are
 * four-digit numbers. 60.8 sits squarely in the range of MUP's *clearance
 * rate* (stopa razriješenosti, ~60–70 % nationally in recent years), and if
 * that is what it is then the scale is INVERTED: 60.8 would be good news, not
 * "srednje visok indeks kriminala".
 *
 * Publishing a risk figure with a possibly reversed sign is worse than
 * publishing nothing, so the crime block stays out of every generated report
 * until someone compares the full per-PU value distribution against the MUP
 * tables for the relevant year. Flip this to `true` (and fix the banding in
 * extractCrimeFromPoliceAreas if the scale turns out to be inverted) once the
 * unit and period are known.
 *
 * See PLAN-report-v3.md §4.
 */
export const CRIME_UNIT_VERIFIED = false;

/**
 * Crime-rate context from the Police_station_area polygon configuration.
 * Each police district polygon carries a `crime_rate` column (numeric index)
 * and usually a station/PU name column. Picks the polygon containing the
 * searched location, maps the rate to a 5-band verbal label.
 *
 * Tolerates table names: `Police_station_area`, `police-station-area`,
 * `policeStationArea`, `police_areas`, etc. (case-insensitive).
 *
 * Tolerates column variants: `crime_rate`, `crimeRate`, `kriminal`,
 * `crime_idx`. PU name: `name`, `naziv`, `pu_name`, `station`, `postaja`.
 *
 * @param {Array} configPolygons polygon view models from /Config/get-polygons
 * @returns {{rate:number, puName:string|null, level:string, sourceTable:string}|null}
 */
/**
 * Izvor `columnValues` za sloj — podnosi OBA oblika u kojima sloj stiže.
 *
 *  • grupni (sirovi `get-polygons` odgovor): vrijednosti su u
 *    `polygonGenericModel[i].columnValues`;
 *  • spljošteni (`SearchBox.js` / `configPolygonsFromGroups`): vrijednosti su
 *    izravno na stavci.
 *
 * Prije ovoga su oba ekstraktora čitala samo grupni oblik, pa su na spljoštenom
 * putu (interni `configPolygons`, kupčeva `/analiza`) TIHO vraćali null —
 * sekcija potresa nikad nije imala podatka ni na jednom ekranu, a izgledala je
 * ispravno jer je uvjet bio tih. Nema promjene ponašanja za grupni oblik.
 */
function extractPolygonColumnSource(layer) {
  const items = layer?.polygonGenericModel;
  if (Array.isArray(items) && items.length > 0) {
    return (
      items.find((it) => Array.isArray(it?.columnValues) && it.columnValues.length > 0)
      || items[0]
    );
  }
  return Array.isArray(layer?.columnValues) ? layer : null;
}

export function extractCrimeFromPoliceAreas(configPolygons) {
  if (!Array.isArray(configPolygons) || configPolygons.length === 0) return null;

  const isPoliceArea = (name) => {
    const n = String(name || '').toLowerCase();
    if (!n.includes('police')) return false;
    return n.includes('area') || n.includes('station');
  };

  const policeArea = configPolygons.find(
    (p) => isPoliceArea(p?.tableName) && p?.containsSearchedLocation === true
  );
  if (!policeArea) return null;

  const item =
    extractPolygonColumnSource(policeArea);
  if (!item) return null;

  const cols = (policeArea.columnNames || []).map((c) => String(c).toLowerCase());
  const vals = item.columnValues || [];
  const findVal = (predicate) => {
    const idx = cols.findIndex(predicate);
    return idx >= 0 ? vals[idx] : null;
  };

  const rateRaw = findVal((c) => /crime[_\s-]?rate|kriminal|crime_idx|crime/.test(c));
  if (rateRaw == null || rateRaw === '') return null;
  // Normalize "60,8" → 60.8 (locale-dependent decimal separator).
  const rate = Number(String(rateRaw).replace(',', '.'));
  if (!Number.isFinite(rate)) return null;

  const puName = findVal((c) => /^name$|^naziv$|pu[_\s-]?(name|naziv)?|station|postaja/.test(c));

  // Verbal band. Deliberately NOT used in any report while
  // CRIME_UNIT_VERIFIED is false — see the constant's comment. Kept so the
  // wording is ready the moment the unit is confirmed.
  let level;
  if (rate >= 80) level = 'visok';
  else if (rate >= 60) level = 'srednje visok';
  else if (rate >= 40) level = 'srednji';
  else if (rate >= 20) level = 'nizak';
  else level = 'vrlo nizak';

  return {
    rate,
    puName: puName ? String(puName).trim() : null,
    level,
    unitVerified: CRIME_UNIT_VERIFIED,
    sourceTable: policeArea.tableName,
  };
}

/**
 * Earthquake intensity context from the
 * `najveci_intenzitet_potresa_poligoni` polygon configuration.
 *
 * Tolerates table names containing both `intenzitet` + `potres`, or just
 * `najveci_intenzitet_potresa`, or any `potresn*` prefix.
 *
 * Returns the raw `intenzitet` (e.g. "VII", "7.5") plus optional `opis` and
 * `podkategorija` columns when present.
 *
 * @param {Array} configPolygons
 * @returns {{intenzitet:string, opis:string|null, podkategorija:string|null, sourceTable:string}|null}
 */
/* ── Potres: pomoćne funkcije ─────────────────────────────────────────────
   ZAŠTO JE OVO PREPISANO (Korajca 37, 27. 9. 2026.)
   Sloj pokriva CIJELI Zagreb s tri poligona, a izvještaj je ispisivao samo
   napomenu „Najveći intenzitet potresa" bez vrijednosti. Stari ekstraktor
   imao je tri mjesta na kojima tiho vraća null:
     1. vjerovao je samo zastavici `containsSearchedLocation` SLOJA — ako je
        backend (npr. preko tlocrta) nije postavio, sloja „nije bilo";
     2. uzimao je PRVI od tri poligona, a zastavica je grupna — vrijednost je
        mogla doći iz zone u kojoj adresa uopće nije;
     3. stupac je tražio samo po `/intenzit/` u `columnNames`, a backend ondje
        šalje PRIKAZNE nazive iz konfiguracije.
   Sada: poligon se bira po geometriji (točka u prstenu) → po udjelu tlocrta
   → po zastavici; stupac po više naziva, a kao rezerva po OBLIKU vrijednosti
   (VII, VII-VIII, 7, 7.5). */
const QUAKE_COL_RE = /intenzit|intensit|mcs|msk|ems|stupanj|imax|i_max/;

function isQuakeTable(name) {
  const n = String(name || '').toLowerCase();
  return (
    (n.includes('intenzitet') && n.includes('potres')) ||
    n.includes('najveci_intenzitet_potresa') ||
    n.includes('potresn') ||
    n.includes('seizmi') ||
    n.includes('seismic')
  );
}

const ringContains = isPointInPolygonRing;

/**
 * „…(VII i viši stupanj MCS ljestvice)" → „VII i viši stupanj MCS ljestvice".
 * Rimski broj mora stajati sam — granice se provjeravaju ručno jer JS `\b`
 * ne zna za dijakritiku („VI" bi se inače našao u „VIŠI").
 */
export function intensityFromText(text) {
  const t = String(text ?? '');
  const m = t.match(/(?:^|[^A-Za-zČĆŽŠĐčćžšđ])([IVX]{1,5})(?![A-Za-zČĆŽŠĐčćžšđ])(\s*(?:i\s+viš[ie]|i\s+više|\+))?(?:\s+stupnj?a?)?/);
  if (!m) return null;
  const roman = m[1];
  // Makroseizmičke ljestvice idu od I do XII; „I" samo za sebe je češće
  // veznik u tekstu nego intenzitet, pa se ne prihvaća.
  if (!['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].includes(roman)) return null;
  const higher = m[2] ? ' i viši' : '';
  const scale = (t.match(/(MCS|MSK|EMS)/) || [])[1];
  return `${roman}${higher} stupanj${scale ? ` ${scale} ljestvice` : ''}`;
}

function looksLikeIntensity(v) {
  const t = String(v ?? '').trim();
  if (!t) return false;
  if (/^[IVX]{1,5}(\s*[-–/]\s*[IVX]{1,5})?\s*°?$/i.test(t)) return true;
  const n = Number(t.replace(',', '.').replace(/°$/, ''));
  return Number.isFinite(n) && n >= 3 && n <= 12;
}

/** Sve (sloj, poligon) kombinacije iz grupnog ili spljoštenog oblika. */
function quakeCandidates(configPolygons) {
  const out = [];
  for (const layer of configPolygons || []) {
    if (!isQuakeTable(layer?.tableName)) continue;
    const polys = Array.isArray(layer?.polygonGenericModel) && layer.polygonGenericModel.length > 0
      ? layer.polygonGenericModel
      : [layer];
    for (const poly of polys) {
      if (!Array.isArray(poly?.columnValues) || poly.columnValues.length === 0) continue;
      out.push({ layer, poly });
    }
  }
  return out;
}

function readIntensity(layer, poly) {
  const vals = poly.columnValues || [];
  const nameLists = [layer.columnNames, layer.columnDisplayNames, poly.columnNames]
    .filter(Array.isArray)
    .map((l) => l.map((c) => String(c ?? '').toLowerCase()));
  const byName = (re) => {
    for (const cols of nameLists) {
      const idx = cols.findIndex((c) => re.test(c));
      if (idx >= 0 && vals[idx] != null && String(vals[idx]).trim() !== '') return vals[idx];
    }
    return null;
  };
  let intenzitet = byName(QUAKE_COL_RE);
  if (intenzitet == null) intenzitet = vals.find(looksLikeIntensity) ?? null;
  /* Zagrebački sloj NEMA stupac s brojem: intenzitet je samo u tekstu
     podkategorije — „Područje najvećeg intenziteta potresa (VII i viši stupanj
     MCS ljestvice)". Izvlači se iz teksta; podkategorija se tada ne ponavlja. */
  let fromText = null;
  if (intenzitet == null) {
    for (const v of vals) {
      const parsed = intensityFromText(v);
      if (parsed) { intenzitet = parsed; fromText = v; break; }
    }
  }
  if (intenzitet == null || String(intenzitet).trim() === '') return null;
  const opis = byName(/^opis$|description|opis_/);
  const podkategorija = byName(/^podkategorija$|subcategory|sub_kat|podkat/);
  return {
    intenzitet: String(intenzitet).trim(),
    opis: opis ? String(opis).trim() : null,
    podkategorija: podkategorija && podkategorija !== fromText ? String(podkategorija).trim() : null,
    sourceTable: layer.tableName,
  };
}

/**
 * Poligon sloja u kojem je adresa — po GEOMETRIJI, pa po udjelu tlocrta, pa
 * po zastavici sloja. Zastavica `containsSearchedLocation` je GRUPNA (svi
 * poligoni sloja je dijele), pa je „prvi poligon sa zastavicom" bio proizvoljan
 * poligon iz radijusa: naslovnica je pisala „Špansko - jug", a 1.9 za istu
 * adresu „Stenjevec - jug".
 *
 * @param {Array} polygons spljošteni poligoni (s `coordinates`, `columnValues`)
 * @param {{lat:number, lon:number}|null} location
 * @returns {object|null}
 */
export function pickPolygonAtLocation(polygons, location = null) {
  const list = (polygons || []).filter((p) => Array.isArray(p?.columnValues) && p.columnValues.length > 0);
  if (list.length === 0) return null;
  const lat = Number(location?.lat);
  const lon = Number(location?.lon ?? location?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    const hit = list.find((p) => ringContains(p.coordinates, lon, lat));
    if (hit) return hit;
  }
  const withRatio = list.filter((p) => Number(p.overlapRatio) > 0);
  if (withRatio.length > 0) {
    return withRatio.reduce((a, b) => (Number(a.overlapRatio) >= Number(b.overlapRatio) ? a : b));
  }
  return list.find((p) => p.containsSearchedLocation === true) || null;
}

/** Poligon sloja naselja u kojem je adresa (v. {@link pickPolygonAtLocation}). */
export function findSettlementPolygon(configPolygons, location = null) {
  return pickPolygonAtLocation(
    (configPolygons || []).filter((p) => String(p?.tableName || '').toLowerCase() === 'settlements'),
    location
  );
}

/**
 * @param {Array} configPolygons grupni ili spljošteni oblik
 * @param {{lat:number, lon:number}|null} [location] adresa — kad je dana,
 *   poligon se bira po geometriji, neovisno o zastavici backenda
 * @returns {{intenzitet:string, opis:string|null, podkategorija:string|null, sourceTable:string}|null}
 */
export function extractEarthquakeIntensity(configPolygons, location = null) {
  if (!Array.isArray(configPolygons) || configPolygons.length === 0) return null;
  const cands = quakeCandidates(configPolygons);
  if (cands.length === 0) return null;

  const lat = Number(location?.lat);
  const lon = Number(location?.lon ?? location?.lng);
  const ordered = [];
  // 1. geometrija
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    ordered.push(...cands.filter(({ poly }) => ringContains(poly.coordinates, lon, lat)));
  }
  // 2. najveći udio tlocrta
  ordered.push(
    ...cands
      .filter(({ poly }) => Number(poly.overlapRatio) > 0)
      .sort((x, y) => Number(y.poly.overlapRatio) - Number(x.poly.overlapRatio))
  );
  // 3. zastavica sloja (grupna — zato tek treća)
  ordered.push(...cands.filter(({ layer }) => layer?.containsSearchedLocation === true));

  for (const { layer, poly } of ordered) {
    const r = readIntensity(layer, poly);
    if (r) return r;
  }
  return null;
}

// ============================================================================
// SECTION 3 — Market price (live fetch)
// ============================================================================

/**
 * Fetch market-price stats for the current settlement plus broader context.
 * Calls /api/MarketPrice/stats-by-settlement (small payload, ~hundred rows
 * for Zagreb), then matches by settlement name (case-insensitive, exact
 * + substring fallback for variants like "Špansko - jug" vs "Špansko jug").
 *
 * @param {string|null} settlementName
 * @returns {Promise<{primary:object|null, all:object[]}|null>}
 */
export async function fetchMarketPricesForSettlement(settlementName) {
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
    const primary =
      all.find((s) => norm(s.settlementName) === target) ||
      all.find(
        (s) =>
          norm(s.settlementName).includes(target) ||
          target.includes(norm(s.settlementName))
      );
    return { primary: primary || null, all };
  } catch {
    return null;
  }
}

// ============================================================================
// SECTION 4 — Multi-destination commute (4 fixed Zagreb hubs)
// ============================================================================

/**
 * Reference-report fixed Zagreb destinations: city centre + three peripheral
 * employment / logistics hubs. Used to estimate "would I be close to work?"
 * regardless of whether the user supplied custom commute jobs. Coordinates
 * are reverse-geocode-stable centres of each district (small drift OK — the
 * router snaps to nearest road anyway).
 */
export const ZAGREB_DESTINATIONS = [
  { key: 'centar', label: 'Centar grada — Trg bana Jelačića', lat: 45.8131, lon: 15.9775 },
  { key: 'jankomir', label: 'Zapad grada — Jankomir', lat: 45.8053, lon: 15.8717 },
  { key: 'ivanjareka', label: 'Istok grada — Ivanja Reka', lat: 45.7937, lon: 16.1071 },
  { key: 'buzin', label: 'Jug grada — Buzin', lat: 45.7475, lon: 15.9869 },
];

/* Ovdje su stajali `commuteForDestination` i `nextWorkdayDateStr` — treća,
   nikad pozvana kopija dohvata ruta (zvala je i nepostojeću metodu
   `getCarRouteWithTomTom`). Jedini dohvat za izvještaj je `cityConnections.js`. */

// ============================================================================
// SECTION 5 — Score-by-keyword analytics
// ============================================================================

/**
 * Average score across categories whose name (categoryName / userFriendlyName)
 * matches any of `keywords`. Returns null when no match. Score scale 0..10.
 */
export function avgScoreByKeywords(scores, keywords) {
  if (!Array.isArray(scores) || scores.length === 0) return null;
  const lower = keywords.map((k) => String(k).toLowerCase());
  const matching = scores.filter((s) => {
    const name = String(s?.categoryName ?? s?.userFriendlyName ?? '').toLowerCase();
    return lower.some((k) => name.includes(k));
  });
  if (matching.length === 0) return null;
  return matching.reduce((a, b) => a + (b.score ?? 0), 0) / matching.length;
}

/** Coverage percent for the first configuration whose name matches keywords. */
export function coverageByKeywords(coverageByConfiguration, keywords) {
  if (!Array.isArray(coverageByConfiguration)) return null;
  const lower = keywords.map((k) => String(k).toLowerCase());
  const found = coverageByConfiguration.find((c) => {
    const name = String(c?.categoryName ?? c?.displayName ?? '').toLowerCase();
    return lower.some((k) => name.includes(k));
  });
  return found?.coveragePercent ?? null;
}

// ============================================================================
// SECTION 6 — Education gaps
// ============================================================================

/**
 * Detect which standard education sub-types are missing from the radius.
 * Reference report has lines like "U zadanom radijusu nije prepoznato:
 * srednje škole, fakulteta. Najbliže institucije ovog tipa nalaze se izvan
 * analizirane zone." We can't compute "nearest outside radius" without an
 * extra backend call, so we just flag the gap.
 *
 * @param {Array} eduCategories category entries already filtered to "looks educational"
 * @returns {{missingLabels:string[], presentLabels:string[]}}
 */
export function buildEducationGaps(eduCategories) {
  const missing = [];
  const present = [];
  for (const st of EDUCATION_SUBTYPES) {
    if (educationSubtypePresent(eduCategories, st)) present.push(st.label);
    else missing.push(st.label);
  }
  return { missingLabels: missing, presentLabels: present };
}

// ============================================================================
// SECTION 7 — Persona / narrative analysis
// ============================================================================

/**
 * Generate the auto-text "opening" sentence for the conclusion section,
 * keyed off the overall 0..10 score.
 *
 * @param {number|null} urbanScore   0..10
 * @param {string|null} urbanScoreText display string ("9.1" or "9")
 * @returns {string|null}
 */
export function buildScoreBandLine(urbanScore, urbanScoreText) {
  if (urbanScore == null) return null;
  const t = urbanScoreText ?? String(urbanScore);
  if (urbanScore >= 8) {
    return `Lokacija ostvaruje vrlo visoku ukupnu ocjenu (${t}/10), što ukazuje na iznadprosječnu razinu dostupnosti sadržaja i infrastrukture u usporedbi s većinom urbanih područja.`;
  }
  if (urbanScore >= 6.5) {
    return `Lokacija ostvaruje dobru ukupnu ocjenu (${t}/10) — dostupnost sadržaja i infrastrukture iznad je urbanog prosjeka.`;
  }
  if (urbanScore >= 4.5) {
    return `Lokacija ostvaruje prosječnu ukupnu ocjenu (${t}/10), što ukazuje na uravnoteženu, ali ne izrazito snažnu razinu dostupnosti sadržaja.`;
  }
  return `Lokacija ostvaruje nižu ukupnu ocjenu (${t}/10) — dostupnost sadržaja i infrastrukture ispod je urbanog prosjeka.`;
}

/**
 * Final summary line tied to the overall score. Single sentence, italic in
 * renderers — closes the conclusion.
 */
export function buildFinalSummaryLine(urbanScore) {
  if (urbanScore == null) return null;
  if (urbanScore >= 7) {
    return 'Općenito, riječ je o lokaciji koja je posebno pogodna za urbani način života i investiciju u nekretnine za dugoročni ili kratkoročni najam.';
  }
  if (urbanScore >= 5) {
    return 'Općenito, riječ je o uravnoteženoj lokaciji s dobrom svakodnevnom funkcionalnošću, s prostorom za poboljšanje u pojedinim dimenzijama.';
  }
  return 'Općenito, lokacija ima specifičan profil — preporučuje se procjena prema individualnim kriterijima i prioritetima kupca.';
}

/**
 * Comparison-context lines ("Dostupnost sadržaja: iznad prosjeka" etc.).
 * Returns three rows; each is a label + verdict. Renderer adds bullets/
 * styling. Threshold 6 is "average urban location" — anything ≥7 reads as
 * "iznad prosjeka", anything <6 as "ispod".
 */
export function buildComparisonLines(scores, coverageByConfiguration) {
  const shopScore = avgScoreByKeywords(scores, ['trgov', 'duć', 'duc', 'shop', 'commercial']);
  const restScore = avgScoreByKeywords(scores, ['restoran', 'kafic', 'kafić', 'cafe', 'restaurant', 'ugostit']);
  const healthScore = avgScoreByKeywords(scores, ['zdrav', 'medic', 'ljekarn', 'health']);
  const transScore = avgScoreByKeywords(scores, ['transport', 'prijevoz', 'bus', 'tram', 'stanica']);
  const eduScore = avgScoreByKeywords(scores, ['škol', 'skol', 'obraz', 'vrtic', 'edukac']);
  const parkScore = avgScoreByKeywords(scores, ['park', 'rekreac', 'outdoor', 'green']);
  const greenCov = coverageByKeywords(coverageByConfiguration, ['park', 'green', 'zelen', 'šum', 'sum']);

  const verdict = (val, refThreshold = 6) => {
    if (val == null) return 'nedostaje podataka';
    if (val >= refThreshold + 1) return 'iznad prosjeka';
    if (val >= refThreshold) return 'u skladu s prosjekom';
    return 'ispod prosjeka';
  };

  const avg = (arr) => {
    const xs = arr.filter((v) => v != null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };

  const amenitiesScore = avg([shopScore, restScore, healthScore]);
  const infraScore = avg([transScore, eduScore, healthScore]);
  // Greenery sentiment: 20% coverage maps to 10/10, falls back to parkScore.
  const greenSent = greenCov != null ? Math.min(10, greenCov / 2) : parkScore;

  return [
    // NOT "Dostupnost sadržaja" — that is now the name of the headline score
    // (CLAUDE_NOTES §3.9). This row is the narrower avg(shops, food, health),
    // so it is labelled for what it actually averages.
    { label: 'Trgovine i usluge', verdict: verdict(amenitiesScore) },
    { label: 'Javna infrastruktura', verdict: verdict(infraScore) },
    { label: 'Zelenilo i priroda', verdict: verdict(greenSent, 5) },
  ];
}

/**
 * Persona analysis — for each of the 4 standard personas, decide whether
 * this location is recommended. Returns two arrays (idealFor, notIdealFor),
 * each a list of plain-Croatian sentences ready to bullet-render. Falls
 * back to a generic line when no persona triggers, so the section never
 * disappears entirely.
 *
 * @param {number|null} urbanScore 0..10
 * @param {Array} scores per-category score rows
 * @param {Array} coverageByConfiguration coverage rows (with categoryName + coveragePercent)
 * @returns {{idealFor:string[], notIdealFor:string[]}}
 */
export function buildPersonaAnalysis(urbanScore, scores, coverageByConfiguration) {
  const eduScore = avgScoreByKeywords(scores, ['škol', 'skol', 'obraz', 'vrtic', 'edukac']);
  const transScore = avgScoreByKeywords(scores, ['transport', 'prijevoz', 'bus', 'tram', 'stanica']);
  const healthScore = avgScoreByKeywords(scores, ['zdrav', 'medic', 'ljekarn', 'health']);
  const shopScore = avgScoreByKeywords(scores, ['trgov', 'duć', 'duc', 'shop', 'commercial']);
  const restScore = avgScoreByKeywords(scores, ['restoran', 'kafic', 'kafić', 'cafe', 'restaurant', 'ugostit']);
  const nightScore = avgScoreByKeywords(scores, ['nightlife', 'noćn', 'nocn', 'zabav', 'klub']);
  const parkScore = avgScoreByKeywords(scores, ['park', 'rekreac', 'outdoor', 'green']);
  const greenCov = coverageByKeywords(coverageByConfiguration, ['park', 'green', 'zelen', 'šum', 'sum']);

  const ge = (v, t) => v != null && v >= t;
  const lt = (v, t) => v != null && v < t;

  const idealFor = [];
  if (ge(eduScore, 6.5) && (ge(parkScore, 5) || ge(greenCov, 8))) {
    idealFor.push('Obitelji s djecom — zbog blizine škola, vrtića i sadržaja za svakodnevni život.');
  }
  if (ge(transScore, 6.5) && (ge(restScore, 6) || ge(nightScore, 5))) {
    idealFor.push('Mlade profesionalce — zbog odlične povezanosti javnim prijevozom i bogate ponude restorana, kafića i sadržaja u blizini.');
  }
  if (ge(urbanScore, 7) && ge(transScore, 6)) {
    idealFor.push('Investitore — zbog visoke atraktivnosti za dugoročni i kratkoročni najam.');
  }
  if (ge(healthScore, 6.5) && (ge(parkScore, 5) || ge(greenCov, 5)) && lt(nightScore, 5)) {
    idealFor.push('Stariju populaciju — zbog blizine zdravstvenih ustanova i pješačke dostupnosti svakodnevnih sadržaja.');
  }
  if (idealFor.length === 0 && urbanScore != null) {
    idealFor.push('Općenito — lokacija je uravnotežena, bez izrazito jakih prednosti za neku specifičnu profilnu skupinu.');
  }

  const notIdealFor = [];
  if (lt(parkScore, 4.5) && (greenCov == null || greenCov < 8)) {
    notIdealFor.push('Osobe koje traže mir, prirodu i veliku količinu zelenih površina.');
  }
  if (lt(transScore, 4.5)) {
    notIdealFor.push('Korisnike koji se primarno oslanjaju na javni prijevoz (slabija pokrivenost stajalištima).');
  }
  if (lt(shopScore, 4.5) && lt(restScore, 4.5)) {
    notIdealFor.push('One koji žele bogatu i raznoliku ponudu sadržaja u neposrednoj pješačkoj blizini.');
  }

  return { idealFor, notIdealFor };
}

// ============================================================================
// SECTION 8 — Zone percentile lines ("Bolje od X% lokacija u Gradu Zagrebu")
// ============================================================================

/**
 * Convert `scoresData.zonePercentiles` + `zoneRanking.zoneLabels` into a
 * sorted list of plain Croatian bullet sentences. Sort honours the configured
 * pillOrderByPrimary so the user's primary zone reads first.
 *
 * @returns {string[]} ready-to-bullet lines, or [] when no usable data
 */
export function buildZonePercentileLines(zonePercentiles, zoneRanking, primaryZoneKey) {
  if (!zonePercentiles || typeof zonePercentiles !== 'object') return [];
  const labelFor = (key) => {
    const fromCfg = zoneRanking?.zoneLabels?.[key];
    if (fromCfg && String(fromCfg).trim()) return String(fromCfg).trim();
    if (key === 'city_zagreb') return 'Grad Zagreb';
    if (key === 'county_zagrebacka') return 'Zagrebačka županija';
    if (key === 'county_zagrebacka_wo_city') return 'Zagrebačka županija (bez grada)';
    return key;
  };
  const orderHint =
    (primaryZoneKey && zoneRanking?.pillOrderByPrimary?.[primaryZoneKey]) ||
    zoneRanking?.pillOrderByPrimary?.default ||
    null;
  const orderIndex = (k) => {
    if (Array.isArray(orderHint)) {
      const i = orderHint.indexOf(k);
      if (i >= 0) return i;
    }
    return 999;
  };
  return Object.entries(zonePercentiles)
    .filter(([, v]) => Number.isFinite(Number(v)))
    .sort((a, b) => orderIndex(a[0]) - orderIndex(b[0]) || a[0].localeCompare(b[0]))
    .map(([k, v]) => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(v))));
      return `Bolje od ${pct}% lokacija u ${labelFor(k)}.`;
    });
}

// ============================================================================
// SECTION 9 — Cover page text (PDF + DOCX)
// ============================================================================

/**
 * Fine print on the cover page. Was written out inline in the PDF only; the
 * Word cover now carries the same two paragraphs, so they live here once.
 */
export const COVER_DISCLAIMER_PARAGRAPHS = [
  'Napomena: Ovo izvješće ima isključivo informativni karakter. Preporuke i ocjene ne predstavljaju stručno, pravno ili investicijsko savjetovanje; ne smiju se smatrati obvezujućim savjetom, već isključivo informativnim sažetkom temeljenim na podacima iz otvorenih izvora.',
  'Podaci uključuju među ostalim: OpenStreetMap i druge javno dostupne skupove za točke interesa (POI). Za područje Grada Zagreba izvor u ovom izvješću: Grad Zagreb, Gradski ured za gospodarstvo, ekološku održivost i strateško planiranje. Za područje Zagrebačke županije izvor: Zavod za prostorno uređenje Zagrebačke županije. Nadalje: podaci ZET-a i HŽ Putničkog prijevoza (HŽPP) te drugi izvori otvorenih podataka. Korisnik koristi informacije na vlastitu odgovornost.',
];

/**
 * Sažetak ispod ocjene na naslovnici — ČINJENICE, ne dojmovi.
 *
 * Prije je pisao „povoljan položaj … Rizici od okolišnih utjecaja su niski",
 * a isti dokument je dvije stranice kasnije u prijetnjama navodio buku od
 * 65 dB i potresnu zonu VII+. „Niski rizici" gledali su samo ocijenjene
 * negativne kategorije, a buka i potres nisu kategorije ocjene.
 *
 * Sada nabraja ono što je izmjereno. O rizicima govori SAMO kad pozivatelj
 * preda popis prijetnji (`threats`, iz modela); bez njega o rizicima šuti,
 * jer ne zna — a „niski" bi bila tvrdnja bez podatka.
 *
 * @param {object} p
 * @param {number|null} p.totalScore
 * @param {number|null} [p.greenCoveragePercent] prosjek zelenih slojeva (model)
 * @param {number|null} [p.nearestTransitKm]
 * @param {string[]|null} [p.threats] prijetnje izvan ocjene (buka, potres)
 * @param {string[]} [p.riskNames] ocijenjene negativne kategorije koje JESU problem
 */
export function buildCoverSummary({
  totalScore,
  greenCoveragePercent = null,
  nearestTransitKm = null,
  threats = null,
  riskNames = [],
}) {
  if (totalScore === null || totalScore === undefined || totalScore === '' || !Number.isFinite(Number(totalScore))) {
    return 'Lokacija je analizirana na temelju dostupnih prostornih i geografskih podataka.';
  }
  const dec = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');
  const parts = [
    `Dostupnost sadržaja: ${dec(totalScore)}/10 — mjera blizine i broja svakodnevnih sadržaja u 15 minuta hoda.`,
  ];
  if (greenCoveragePercent != null && Number.isFinite(Number(greenCoveragePercent))) {
    parts.push(`Prosječni udio zelenih površina u radijusu analize: ${dec(greenCoveragePercent)} %.`);
  }
  if (nearestTransitKm != null && Number.isFinite(Number(nearestTransitKm))) {
    const m = Math.round(Number(nearestTransitKm) * 1000);
    parts.push(`Najbliže stajalište javnog prijevoza: ${m < 1000 ? `${m} m` : `${dec(m / 1000, 2)} km`} (zračna udaljenost).`);
  }
  if (Array.isArray(threats)) {
    const clean = (t) => {
      const x = String(t || '').trim().replace(/\.$/, '');
      return x ? x.charAt(0).toLowerCase() + x.slice(1) : '';
    };
    const listed = [...threats.map(clean), ...(riskNames || []).map(clean)].filter(Boolean);
    parts.push(listed.length > 0
      ? `Zabilježeni okolišni čimbenici: ${listed.join('; ')}.`
      : 'U analiziranim prostornim slojevima nije zabilježen povišen okolišni rizik.');
  }
  return parts.join(' ');
}
