/**
 * Gradi snapshot za web dijeljeni izvještaj (isti smisao kao sekcije u PDF-u u Details.generatePdf).
 * Uključuje GeoJSON izokrona za prikaz na javnoj karti ako su konture učitane.
 */

import * as turf from '@turf/turf';
import { formatStreetLabel } from './addressLabel';
import { enrichCategoryEntriesWithHexCounts } from '../config/scoringConfig';
import {
  categoryShowsNegativeImpact,
  negativeCategoryIsAConcern,
  riskLevelFromNegativeScore,
  categoryShownInReport,
} from './scoreCategoryFlags';
import { collapsePolygonInfoLayer, formatMultiZoneSummary } from './infoLayerCollapse';
import { buildEducationBuckets, dropDuplicateEducationItems, EDU_RADIUS_KM } from './educationBuckets';
import {
  CRIME_UNIT_VERIFIED,
  extractCrimeFromPoliceAreas,
  extractEarthquakeIntensity,
  findSettlementPolygon,
  buildCoverSummary,
} from './reportContent';
import { buildMarketSnapshot, DEFAULT_PROPERTY_TYPE } from './marketPrices';
import { getCategoryDisplayName, getScoreCategoryDisplayName, humanizeColumnLabel } from './categoryLabel';
import { categoryEntryLooksEducational, categoryEntryLooksTransport } from './categoryKeywordMatch';
/* Najbliža stajališta računa SNIMKA, ne ekran. Tako ih dobiju sva četiri
   renderera (web izvještaj, /analiza, PDF, DOCX) iz jednog izračuna — ranije
   ih je imala samo kupčeva stranica, jer je jedina znala računati. */
import { selectTransitStopsFromEntries } from './transitStops';
import { getConfigurableColumnPairs } from './configurableColumns';
import { buildLocationExpertComment, formatTopPercentile } from './locationExpertComment';
import { buildNoiseFinding } from './noiseFinding';
/* Jedini brojač sadržaja (A6): različite točke, ne retci po konfiguraciji. */
import { summarizeCategoryEntries } from './pointGroupSummary';
import { computeNearestEssentials, computeWalkability, WALKABILITY_ESSENTIALS } from './walkability';
import { bucketEntriesByCategory, bucketLabel } from './categoryBuckets';
import { selectGreenCoverage } from './polygonCoverage';
import { buildCarReachRows } from './carReach';
import { buildScoreReach15, makeInsideReach } from './walkReach15';
import { buildWalkReachTable } from './walkReachTable';
import { centerConnection, normalizeCityConnections } from './cityConnections';
import { buildPlannedProjects } from './plannedProjects';
import { formatScoreBenchmarkNote } from './scoreBenchmark';
import { zoneLabelFor, preferredPercentile } from './zoneLabels';
import {
  buildConclusion,
  avgScoreByKeywords,
  selectPros,
  selectStrongestWeakest,
  buildPracticeCons,
  buildKeyFindings,
} from './reportConclusion';
import { buildContextCompare, buildClosingSummary, buildLocationCompare } from './reportCompare';
// Pravila relevantnosti podloga dijele karta i izvještaj (PLAN-analiza-v3,
// BLOK B) — drže se na JEDNOM mjestu da se ne raziđu.
import {
  resolveLayerKind,
  polygonDistanceKm,
  selectPlanZonesUnique,
  ZONE_NEARBY_MAX_KM,
} from './relevantPolygons';
import { ZAGREB_SKB_TRANSPORT_LABELS_HR } from '../components/map/MapConstants';

/** Geometry/WKT-style noise that should never end up in the user-facing report. */
const GEOMETRY_VALUE_NOISE = /^(polygon|multipolygon|linestring|multilinestring|point|multipoint|geometrycollection|srid=)/i;
/** Common technical/system column labels we do not want to surface in the report. */
const TECHNICAL_LABEL_NOISE = /^(id|gid|geom|geometry|wkt|wkb|hash|uuid)$/i;

/**
 * "Smart" column extraction for the report: drops empty values, geometry blobs
 * and technical id/geom labels. Returns the pairs in original order.
 */
function smartColumnPairs(item) {
  const raw = getConfigurableColumnPairs(item).map((p) => (p ? { ...p, name: humanizeColumnLabel(p.name) } : p));
  return raw.filter((p) => {
    if (!p || !p.name) return false;
    const label = String(p.name).trim();
    if (!label) return false;
    if (TECHNICAL_LABEL_NOISE.test(label)) return false;
    const value = (p.value ?? '').toString().trim();
    if (!value || value === '—') return false;
    if (GEOMETRY_VALUE_NOISE.test(value)) return false;
    return true;
  });
}

/**
 * Pick a short readable title for an info-only row: prefer userFriendlyName,
 * otherwise the first non-noise pair value.
 */
function pickInfoItemTitle(item, smartPairs, fallbackCategoryDisplay) {
  const friendly = String(item?.userFriendlyName ?? item?.UserFriendlyName ?? '').trim();
  if (friendly) return friendly;
  const firstPair = smartPairs.find((p) => p.value && p.value !== '—');
  if (firstPair?.value) return firstPair.value;
  if (item?.name) return String(item.name);
  if (item?.polygonId != null) return `${fallbackCategoryDisplay} #${item.polygonId}`;
  return fallbackCategoryDisplay;
}

/**
 * Which collapse rule applies to a polygon info layer.
 *
 * A point sits in exactly ONE settlement and ONE plan zone per plan level, but
 * a building footprint can legitimately straddle two land-use zones. The
 * `AllowMultipleContaining` config flag is authoritative when present; the
 * table-name heuristics below only fill the gap for layers where an operator
 * has not set it yet.
 *
 * Izvučeno u `relevantPolygons.js` (BLOK B) — definiciju sada dijele izvještaj
 * i kupčeva karta; ovdje ostaje re-export zbog postojećih uvoza.
 */
export { resolveLayerKind };

/**
 * Build the "Informativni slojevi" section data: collect items flagged as
 * isInformationOnly that already passed the relevance filter (polygon
 * containing the searched location or contextually relevant point) and
 * summarise their configured columns + spatial context.
 *
 * Polygons are collapsed through `collapsePolygonInfoLayer` before rendering.
 * Without it the report listed every containing polygon the backend returned —
 * the reference report put one building inside 7 settlements and a long list of
 * planning zones, which is spatially impossible and destroyed trust in the rest
 * of the document.
 */
function buildInformationLayers(rawCategories, addressSettlement) {
  const out = [];
  // Layers that now have a dedicated, value-carrying home in section 1.5.
  // Leaving them here too printed the same thing twice — once properly and once
  // as a bare label.
  const RENDERED_ELSEWHERE = /intenzitet_potresa|potresn|police[_\s-]?(station|area)/i;

  Object.entries(rawCategories || {}).forEach(([catKey, items]) => {
    const infoOnlyItems = (items || []).filter(
      (i) =>
        (i?.isInformationOnly === true || i?.IsInformationOnly === true) &&
        !RENDERED_ELSEWHERE.test(String(i?.tableName || ''))
    );
    if (infoOnlyItems.length === 0) return;
    const displayCat =
      infoOnlyItems.length > 0
        ? getCategoryDisplayName(infoOnlyItems[0])
        : getCategoryDisplayName({ categoryName: catKey });

    const polygonItems = infoOnlyItems.filter((i) => i.type === 'polygon');
    const nonPolygonItems = infoOnlyItems.filter((i) => i.type !== 'polygon');

    let resolvedPolygons = polygonItems;
    let multiZoneSummary = null;
    if (polygonItems.length > 0) {
      const layerKind = resolveLayerKind(polygonItems);
      resolvedPolygons = collapsePolygonInfoLayer({
        items: polygonItems,
        layerKind,
        addressSettlement,
      });
      if (layerKind === 'landuse' && resolvedPolygons.length > 1) {
        const zones = resolvedPolygons
          .filter((p) => p.overlapRatio != null)
          .map((p) => ({
            label: pickInfoItemTitle(p, smartColumnPairs(p), displayCat),
            overlapRatio: p.overlapRatio,
          }));
        if (zones.length > 1) multiZoneSummary = formatMultiZoneSummary(zones);
      }
    }

    const collapsedItems = [...resolvedPolygons, ...nonPolygonItems];
    const rows = collapsedItems.map((item) => {
      const pairs = smartColumnPairs(item);
      const title = pickInfoItemTitle(item, pairs, displayCat);
      const note = item.locationNote || item.LocationNote || null;
      const containsSearchedLocation =
        item.containsSearchedLocation ?? item.ContainsSearchedLocation ?? null;
      const distanceM =
        typeof item.distance === 'number' && Number.isFinite(item.distance)
          ? Math.round(item.distance * 1000)
          : null;
      return {
        title,
        isPolygon: item.type === 'polygon',
        containsSearchedLocation,
        locationNote: note,
        distanceM,
        // NEMA `overlapPercent` po stavki (PLAN-analiza-v5, Z1). Postotke nosi
        // `multiZoneSummary` na sloju — „60 % M1, 40 % Z1" — i ponavljanje uz
        // svaki naslov bi na istom ekranu pisalo isto dva puta. Polje koje
        // nijedan renderer ne prikazuje je dug: ostaje u snimkama, zavodi
        // čitatelje modela da postoji prikaz, i prvi sljedeći renderer ga
        // „otkrije" i razide se od sva četiri postojeća.
        columns: pairs,
      };
    });
    out.push({
      category: displayCat,
      rawCategory: catKey,
      // Tehničko ime tablice — generatori ga ispisuju kao napomenu uz sloj
      // („Konfiguracija (tehnički sloj): …"). Bez njega bi spajanje izvoda u
      // generatore izgubilo taj redak.
      tableName: infoOnlyItems[0]?.tableName ?? null,
      itemCount: rows.length,
      multiZoneSummary,
      items: rows,
    });
  });
  out.sort((a, b) => String(a.category).localeCompare(String(b.category)));
  return out;
}

const ZONE_PATTERNS = [
  { pattern: 'ugrozeno_bukom', label: 'Područje ugroženo bukom' },
  { pattern: 'nestabilna', label: 'Nestabilna područja' },
  { pattern: 'park_suma', label: 'Park-šuma' },
  { pattern: 'park_prirode', label: 'Park prirode' },
  { pattern: 'znacajni_krajobraz', label: 'Značajni krajobraz' },
  { pattern: 'sportsko_rekreacijska', label: 'Sportsko-rekreacijska namjena (plan)' },
];

/**
 * A zone counts as "U blizini" only within this distance (km). Beyond it the
 * polygon is somewhere in the search radius but irrelevant to the address.
 *
 * Konstanta živi u `relevantPolygons.js` (BLOK B) — karta i izvještaj moraju
 * davati isti odgovor na „što je u blizini".
 */
export { ZONE_NEARBY_MAX_KM };

/**
 * Distance in km from a point to a config polygon's BOUNDARY (0 when inside).
 *
 * Note we deliberately do not use the centroid: zoning polygons are large and
 * irregular, so a centroid can sit kilometres away while the boundary runs
 * along the plot.
 *
 * Izračun živi u `relevantPolygons.js` (BLOK B); ovdje samo re-export.
 */
export { polygonDistanceKm };

/**
 * Build the "location within zones" checks for section 1.5.
 *
 * Previously the nearby test was `const nearby = matching.length > 0` — true as
 * soon as the layer existed anywhere in the payload, at any distance. That is
 * why the report printed "Nestabilna područja: U blizini" while `locationNotes`
 * in the same document said the location is outside any unstable area.
 *
 * The settlement name is deliberately NOT appended here: it is already on the
 * cover page, and repeating it as a pseudo-zone made section 1.5 restate the
 * address instead of describing risk.
 */
/**
 * Nosi li popis zona IJEDAN nalaz.
 *
 * „Nema podataka" ne znači da lokacija nije u zoni — znači da sloj uopće nije
 * dohvaćen. Kartica u kojoj SVIH šest redaka piše „Nema podataka" (nađeno na
 * produkciji, Ilica 100) ne govori ništa, a izgleda kao kvar prikaza ili, još
 * gore, kao tvrdnja da smo provjerili i ništa nismo našli.
 *
 * Redak „Nema podataka" u prodanom dokumentu je legitiman — ondje je popis
 * kontrolna lista. Ali KARTICA se smije pojaviti samo kad barem jedan redak
 * nosi nalaz. Zato je odluka ovdje, u modelu, a ne u dva renderera zasebno.
 */
export function zoneChecksHaveFindings(zoneChecks) {
  return (zoneChecks || []).some((z) => z && z.status && z.status !== 'Nema podataka');
}

/**
 * Nosi li KARTICA „Teritorijalna pripadnost i rizici" ijedan nalaz.
 *
 * Prva verzija ovog uvjeta gledala je samo `zoneChecks` — i kartica se svejedno
 * prikazivala, jer je otvara i `environmentalRisks`. Na Ilici je ondje stajao
 * jedan redak: „Odron · Nema utjecaja · —". To je isti izostanak nalaza kao
 * „Nema podataka", samo drugim riječima, pa je kartica i dalje bila prazna.
 *
 * `Nema utjecaja` dolazi iz `riskLevelFromNegativeScore` i znači da opasnost
 * postoji negdje u krugu pretrage, ali je predaleko da bi se odnosila na ovu
 * adresu — dakle nije nalaz o lokaciji.
 */
export function zoneCardHasFindings(model) {
  if (!model) return false;
  if (zoneChecksHaveFindings(model.zoneChecks)) return true;
  if ((model.environmentalRisks || []).some((r) => r && r.level && r.level !== 'Nema utjecaja')) return true;
  if ((model.locationNotes || []).length > 0) return true;
  if (model.earthquake?.intenzitet) return true;
  if ((model.plannedZones || []).length > 0) return true;
  return false;
}

function buildZoneChecks(configPolygons, selectedLocation) {
  const zoneChecks = [];
  const lon = Number(selectedLocation?.lon);
  const lat = Number(selectedLocation?.lat);
  const polys = (configPolygons || []).filter((p) => p.includeInTotals !== false);
  ZONE_PATTERNS.forEach(({ pattern, label }) => {
    const matching = polys.filter(
      (p) => p.tableName && p.tableName.toLowerCase().includes(pattern)
    );
    if (matching.length === 0) {
      zoneChecks.push({ label, status: 'Nema podataka', distanceM: null });
      return;
    }
    const inside = matching.some((p) => p.containsSearchedLocation === true);
    if (inside) {
      zoneChecks.push({ label, status: 'Unutar zone', distanceM: 0 });
      return;
    }
    const distances = matching
      .map((p) =>
        typeof p.distance === 'number' && Number.isFinite(p.distance)
          ? p.distance
          : polygonDistanceKm(p, lon, lat)
      )
      .filter((d) => typeof d === 'number' && Number.isFinite(d));
    const nearestKm = distances.length > 0 ? Math.min(...distances) : null;
    if (nearestKm == null) {
      // No usable distance — say so rather than guessing "U blizini".
      zoneChecks.push({ label, status: 'Nije u blizini', distanceM: null });
      return;
    }
    zoneChecks.push({
      label,
      status: nearestKm <= ZONE_NEARBY_MAX_KM ? 'U blizini' : 'Nije u blizini',
      distanceM: Math.round(nearestKm * 1000),
    });
  });
  return zoneChecks;
}

/**
 * Resolve the Zagreb city district ("gradska četvrt") and local committee
 * ("mjesni odbor") for the cover page.
 *
 * The old code was `addr.city_district || addr.suburb`, which printed
 * "Gradska četvrt: Zagreb" — a city, not a district — even though the very same
 * Nominatim response spelled out "Gradska četvrt Podsused - Vrapče" in
 * display_name. Two things went wrong: the structured field can hold the city
 * name, and the explicitly-prefixed component was never read.
 *
 * Strategy, in order:
 *   1. any structured field whose value carries the "gradska četvrt" prefix
 *   2. the display_name component carrying that prefix
 *   3. a structured field that is not just the city/county name
 *
 * @returns {{cityDistrict: string, localCommittee: string}}
 */
export function resolveAdministrativeUnits(addr, displayName, cityName) {
  const DISTRICT_RE = /^\s*gradska\s+četvrt\s+/i;
  const COMMITTEE_RE = /^\s*mjesni\s+odbor\s+/i;

  const norm = (v) => String(v ?? '').trim();
  const isCityLike = (v) => {
    const s = norm(v).toLowerCase().replace(/^grad\s+/, '');
    const c = norm(cityName).toLowerCase().replace(/^grad\s+/, '');
    return !s || (c && s === c);
  };

  const candidates = [
    addr?.city_district,
    addr?.borough,
    addr?.quarter,
    addr?.suburb,
    addr?.neighbourhood,
    addr?.municipality,
  ].map(norm);

  const parts = String(displayName || '')
    .split(',')
    .map((p) => p.trim());

  const pickPrefixed = (re) => {
    const structured = candidates.find((v) => re.test(v));
    if (structured) return structured.replace(re, '').trim();
    const fromLabel = parts.find((p) => re.test(p));
    if (fromLabel) return fromLabel.replace(re, '').trim();
    return '';
  };

  let cityDistrict = pickPrefixed(DISTRICT_RE);
  if (!cityDistrict) {
    cityDistrict = candidates.find((v) => v && !isCityLike(v) && !COMMITTEE_RE.test(v)) || '';
  }

  const localCommittee = pickPrefixed(COMMITTEE_RE);

  return { cityDistrict, localCommittee };
}

/** Iz kontura karte (SearchBox) gradi poligone za turf (ključ: pedestrian-15, car-10, …). */
function buildIsochronePolygonMap(contours) {
  const map = {};
  if (!contours || contours.length === 0) return map;
  contours.forEach((c) => {
    if (!c.coordinates || c.coordinates.length < 3) return;
    const key = `${c.type}-${c.timeMinutes}`;
    try {
      const ring = c.coordinates.map((coord) => [coord[0], coord[1]]);
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        ring.push([...ring[0]]);
      }
      map[key] = turf.polygon([ring]);
    } catch {
      /* skip malformed */
    }
  });
  return map;
}

/**
 * Sažetak pješačkog dosega od 15 min za web izvještaj — IZVEDEN iz
 * `walkReachTable`, ne prebrojan.
 *
 * Ovdje je stajao vlastiti brojač: sirovi broj stavki PO SLOJU, bez
 * deduplikacije, pa je web pisao drukčije brojke od Worda za istu adresu.
 * Oblik polja ostaje isti (stare zamrznute snimke ga imaju takvog).
 */
function buildPedestrian15MinReach(walkReachTable) {
  const hasPoly =
    walkReachTable?.basis === 'isochrone' && walkReachTable.reachKey === 'min15';
  if (!hasPoly) {
    return { hasPoly: false, totalCount: 0, byCategory: [], summaryLine: null };
  }
  const byCategory = walkReachTable.rows
    .filter((r) => r.inReach > 0)
    .map((r) => ({
      category: r.category,
      count: r.inReach,
      minDistanceM: r.minDistanceM,
      avgDistanceM: r.avgDistanceM,
    }));
  const totalCount = walkReachTable.totalInReach;
  const summaryLine =
    totalCount > 0
      ? `U pješačkom dosegu od 15 minuta (izokrona) brojimo ${totalCount} prikazanih sadržaja u ${byCategory.length} kategorija (prema trenutačnim podacima na karti).`
      : 'U pješačkom dosegu od 15 minuta nema prikazanih točkastih sadržaja (ili konture još nisu učitane pri dijeljenju).';
  return { hasPoly: true, totalCount, byCategory: byCategory.slice(0, 20), summaryLine };
}

/** GeoJSON za kartu / export (sve učitane konture). */
function contoursToFeatureCollection(contours) {
  if (!contours || contours.length === 0) return null;
  const features = contours
    .filter((c) => c.coordinates && c.coordinates.length >= 3)
    .map((c, idx) => {
      const ring = c.coordinates.map((coord) => [coord[0], coord[1]]);
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        ring.push([...ring[0]]);
      }
      return {
        type: 'Feature',
        id: idx,
        properties: {
          mode: c.type,
          minutes: c.timeMinutes,
          label:
            c.type === 'pedestrian'
              ? `Pješice ${c.timeMinutes} min`
              : `Autom ${c.timeMinutes} min`,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      };
    });
  return { type: 'FeatureCollection', features };
}


/**
 * Mean coverage % across the green categories, or null when none matched.
 *
 * Shared so the expert comment and the conclusion cannot quote two different
 * greenery figures for the same address — they previously each computed it.
 */
function averageGreenCoveragePercent(allGreenCov) {
  const nums = (allGreenCov || [])
    .map((c) => Number(c?.coveragePercent))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/**
 * Ulaz za `buildLocationExpertComment` — izložen u snimci (`expertCommentInput`)
 * da DOCX i PDF grade ISTI komentar i samo dodaju vrijeme vožnje do centra,
 * koje jedino oni izračunavaju. Prije su oba generatora slagala svoj komentar
 * s `entry.count` stajališta i bez prijetnji buke — pa je tvrdio „nije
 * izdvojila rizike" uz SWOT koji na istoj stranici javlja 65 dB.
 */
function buildExpertCommentInput({
  totalScore,
  percentileRank,
  percentileContext = undefined,
  allGreenCov,
  categoryEntries,
  transportCategory,
  riskCategories,
  shopCat,
  restCat,
  eduCatForComment,
  locationNotesCount,
  categoryMetaById = null,
  amenitiesByCategory = [],
  transitStopsCount = null,
  /* Broj obrazovnih USTANOVA u dosegu — zbroj razina iz sekcije 1.5. Bez
     njega je komentar „obrazovne ustanove (N)" uzimao PRVU obrazovnu
     kategoriju (vrtiće) i predstavljao je kao sve obrazovanje. */
  educationCount = null,
  /* „22 min (radni dan, 12:00)" iz `cityConnections` — vožnju do centra sada
     zna MODEL, pa je komentar isti u sva tri formata. Prije su je Word i PDF
     dodavali svaki iz svog poziva, s prometom u trenutku izrade. */
  centerTravelText = null,
  extraThreats = [],
  scoreAlreadyStated = false,
  concreteScope = undefined,
}) {
  const averageGreenCoverage = averageGreenCoveragePercent(allGreenCov);
  /* A6: broj sadržaja u tekstu dolazi iz JEDNOG brojača — `amenitiesByCategory`
     nad `summarizeCategoryEntries` (različite točke). Prije je `entry.count`
     brojao svaki redak iz svake konfiguracije (ista točka dvaput), a `.find()`
     je za obrazovne uzimao PRVU od više kategorija i predstavljao je kao sve.
     Ako kategorija nema upisanu statistiku, spomen se IZOSTAVI — pogrešan
     broj je gori od manjkajućeg. */
  const statFor = (entry) => {
    if (!entry) return null;
    const label = Object.prototype.hasOwnProperty.call(entry, 'userFriendlyName')
      ? bucketLabel(entry)
      : (entry.items && entry.items.length > 0)
      ? getCategoryDisplayName(entry.items[0])
      : getCategoryDisplayName({ categoryName: entry.category });
    return (amenitiesByCategory || []).find(
      (a) => String(a?.category || '').trim().toLowerCase()
        === String(label || '').trim().toLowerCase()
    ) || null;
  };
  const concreteParts = [];
  const shopStat = statFor(shopCat);
  const restStat = statFor(restCat);
  const eduCount = educationCount ?? statFor(eduCatForComment)?.count ?? null;
  // Nula se ne navodi: „evidentirano je 0 trgovina" nije rečenica, a izostanak
  // već pokazuju tablica sadržaja i 15-minutna četvrt.
  if (shopStat && shopStat.count > 0) concreteParts.push(`trgovine i komercijalni sadržaji (${shopStat.count})`);
  if (restStat && restStat.count > 0) concreteParts.push(`ugostiteljski objekti (${restStat.count})`);
  if (eduCount != null && eduCount > 0) concreteParts.push(`obrazovne ustanove (${eduCount})`);
  // Prijevoz: deduplicirano po stajalištu, ne po retku/peronu — zato je na
  // Ilici umjesto 82 stajalo 49.
  if (transportCategory && transitStopsCount != null && transitStopsCount > 0) {
    /* „različitih": tablica 1.4 broji PERONE (smjer = zasebna točka, npr. 15),
       ovo broji stajališta (npr. 7). Bez te riječi dvije brojke izgledaju kao
       proturječje. */
    concreteParts.push(`različitih stajališta javnog prijevoza (${transitStopsCount})`);
  }
  // Inverted scale again: a risk category scoring >= 7 is SAFE, not risky.
  // Naming those in the expert comment told the reader the location was
  // exposed to exactly the hazards it was furthest from.
  const riskNames = riskCategories
    .filter((r) => negativeCategoryIsAConcern(r))
    .map((r) => getScoreCategoryDisplayName(r, categoryMetaById));

  return {
    totalScore,
    percentileRank,
    ...(percentileContext !== undefined ? { percentileContext } : {}),
    greenCoveragePercent: averageGreenCoverage,
    concreteParts,
    ...(concreteScope ? { concreteScope } : {}),
    riskNames,
    ...(centerTravelText ? { centerTravelText } : {}),
    hasLocationNotes: locationNotesCount > 0,
    scoreAlreadyStated,
    /* B1: buka i potres NISU bodovane kategorije — idu zasebnim putem
       (`buildNoiseFinding`/`detectEarthquakeThreat`) u SWOT, ali nikad ovamo. Bez
       ovoga je komentar tvrdio „nije izdvojila rizike" dok je SWOT na istoj
       stranici javljao 75 dB buke. */
    extraThreats,
  };
}

function buildNoiseSkbSnapshot(zagrebSkbWmsInfo) {
  if (!zagrebSkbWmsInfo || zagrebSkbWmsInfo.loading) return null;
  if (zagrebSkbWmsInfo.error) {
    return {
      error: zagrebSkbWmsInfo.error,
      lat: zagrebSkbWmsInfo.lat,
      lng: zagrebSkbWmsInfo.lng,
    };
  }
  if (!zagrebSkbWmsInfo.noiseRazinaDb) return null;
  return {
    lat: zagrebSkbWmsInfo.lat,
    lng: zagrebSkbWmsInfo.lng,
    timeSlot: zagrebSkbWmsInfo.timeSlot ?? null,
    noiseRazinaDb: zagrebSkbWmsInfo.noiseRazinaDb,
    transportLabels: { ...ZAGREB_SKB_TRANSPORT_LABELS_HR },
    attribution:
      'Izvor: Geoportal Grada Zagreba (strategijska karta buke).',
  };
}

/* Buka je izvedena u `utils/noiseFinding.js` (A7.6): četiri neovisna izvora —
   strategijska karta, planski poligon, prostorna napomena i bodovana
   kategorija — daju JEDAN nalaz, a kad se razilaze, to se piše. Ovdje je
   stajala funkcija koja je gledala samo dva od ta četiri izvora. */

/**
 * Seismic intensity as a concern only at damaging levels. Like noise, it never
 * enters the score, so without this SWOT would say "no risks" for a location
 * the same report flags as intensity VII+. VII (MSK/MCS) is where structural
 * damage begins; below that the "risk" framing would overclaim.
 *
 * `intenzitet` is a raw string — Roman ("VII", "VIII") or numeric ("7", "7.5"),
 * sometimes with a scale suffix — so both forms are tolerated.
 */
function detectEarthquakeThreat(earthquake) {
  const raw = String(earthquake?.intenzitet ?? '').trim();
  if (!raw) return null;
  const ROMAN = { VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
  const upper = raw.toUpperCase();
  let val = null;
  /* Najdulji token prvi i granice bez `\b`: JS-ov `\b` ne zna za „Š", pa je
     „VII I VIŠI" prvo pogađao „VI" (6) i prijetnju tiho spuštao ispod praga. */
  const isLetter = /[A-ZČĆŽŠĐ]/;
  const tokens = Object.keys(ROMAN).sort((a, b) => b.length - a.length);
  for (const tok of tokens) {
    let at = upper.indexOf(tok);
    while (at >= 0) {
      const before = at > 0 ? upper[at - 1] : ' ';
      const after = upper[at + tok.length] ?? ' ';
      if (!isLetter.test(before) && !isLetter.test(after)) { val = ROMAN[tok]; break; }
      at = upper.indexOf(tok, at + 1);
    }
    if (val != null) break;
  }
  if (val == null) {
    const num = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(num)) val = num;
  }
  if (val == null || val < 7) return null;
  /* Bez „Povišena": sloj daje apsolutni stupanj, ne usporedbu s okolicom, a
     za Zagreb je VII+ srednja zona — pridjev je tvrdio nešto što sloj ne kaže. */
  return `Seizmička ugroženost — očekivani intenzitet ${raw}.`;
}

/**
 * @param {object} params
 * @param {Array} [params.contours] — konture s karte (pješke/auto), za 15-min sažetak i GeoJSON
 * @param {object} [params.zagrebSkbWmsInfo] — WMS SKB buka (razina dB) za istu točku
 * @param {Array} [params.closestServices] — najbliže javne usluge dohvaćene uz autentikaciju
 * @returns {object} snapshot za JSON u scoreDataJson
 */
/**
 * Provjeri snimku osunčanosti prije nego uđe u model.
 *
 * Model je ono što se zamrzne u podijeljeni izvještaj i pročita za mjesec dana.
 * Polovična snimka (bez mjeseci, ili s NaN prosjekom) tiho bi se pretvorila u
 * praznu tablicu u DOCX-u, pa je bolje da je nema.
 */
function normalizeSolar(solar) {
  if (!solar || typeof solar !== 'object') return null;
  if (!Array.isArray(solar.monthly) || solar.monthly.length === 0) return null;
  const avg = Number(solar.avgMonthlySunnyHours);
  if (!Number.isFinite(avg)) return null;
  return solar;
}

/**
 * Scena bez zgrada nije scena.
 *
 * Prazna scena bi u izvještaju dala okvir s kartom bez ijednog bloka — izgleda
 * kao kvar, a zapravo znači „Overpass nije odgovorio pri dijeljenju".
 */
function normalizeScene(scene) {
  if (!scene || typeof scene !== 'object') return null;
  if (!Array.isArray(scene.buildings) || scene.buildings.length === 0) return null;
  if (!scene.anchor || !Number.isFinite(Number(scene.anchor.lat))) return null;
  return scene;
}

export function buildShareReportSnapshot({
  selectedLocation,
  selectedAddress,
  selectedAddressDetails,
  configPolygons,
  scoresData,
  coverageByConfiguration,
  locationNotesByEntity,
  commuteJobs,
  groupItemsByCategory,
  // Kept for call-site compatibility but intentionally UNUSED: Details.js
  // computes it as points + configPolygons.length. The snapshot derives its own
  // point-only total (`pointItemsTotal`) instead.
  // eslint-disable-next-line no-unused-vars
  totalItems,
  contours = [],
  zagrebSkbWmsInfo = null,
  closestServices = null,
  /**
   * Resolved market context `{ row, scope, areaLabel }` from
   * marketPrices.resolveMarketContext, already fetched by the caller
   * (see Details.js). Passing it in keeps this builder synchronous.
   */
  marketContext = null,
  propertyType = DEFAULT_PROPERTY_TYPE,
  // Map of CategoryId → category meta with userFriendlyName / displayName.
  // Used so score rows in the snapshot carry the same UF labels as Details.
  categoryMetaById = null,
  /**
   * Snimka osunčanosti s karte (`utils/solarReport.buildSolarReportSnapshot`),
   * ili null kad korisnik nije stavio kvačicu. Prolazi kroz model netaknuta —
   * računanje je već obavljeno ondje, jednom, iz istog profila koji je na
   * ekranu. Nijedan renderer ne smije prebrojavati korake profila sam.
   */
  solar = null,
  /**
   * Zamrznuti tlocrti okolnih zgrada za 3D prikaz (`utils/reportScene.js`).
   * Samo web izvještaj; DOCX i PDF ih ne mogu prikazati pa ih ni ne traže.
   */
  scene = null,
  /**
   * A5/A4: ključevi sekcija koje RENDERER koji gradi ovaj model prikazuje
   * (kupčev `enabledSections`). Prilike u SWOT-u koje samo prepričavaju
   * vidljivu sekciju tada ispaju. `null`/nepredano = interni put, prilike
   * ostaju uvijek (ponašanje kakvo je bilo).
   */
  visibleSections = null,
  /**
   * Prosjek i opseg iste `hex_scores` mreže iz koje dolazi percentil
   * (`utils/scoreBenchmark.js`). Dohvaća ga `reportModel`; `null` kad ga nema,
   * i tada rečenica izostaje — nepoznat prosjek nije prosjek 0.
   */
  scoreBenchmark = null,
  /**
   * `ClientScoring:ZoneRanking` — natpisi zona iz baze. Bez njega vrijedi
   * ugrađena rezerva (`utils/zoneLabels`), točna za zagrebačku instalaciju.
   */
  zoneRanking = null,
  /** Brojke s `car-reach-counts` (v. carReach.js); `null` = nije dohvaćeno. */
  carReachCounts = null,
  /** Sirovi dohvat `fetchCityConnections` (v. cityConnections.js); `null` = nije dohvaćeno. */
  cityConnections = null,
  /** Sirovi dohvat `/PlannedProject/near` (v. plannedProjectsFetch.js); `null` = nije dohvaćeno. */
  plannedProjects = null,
}) {
  const scores = (scoresData?.scores || []).filter((s) => s.includeInTotals !== false);
  /* Kategorije koje izvještaj PRIKAZUJE (`Categories.ShowInReport`). Ocjena se
     računa nad svima — skrivanje je odluka prikaza, ne izračuna. Popis ide i u
     snimku (`categoryDisplay.hiddenCategoryIds`), da ga rendereri čitaju iz
     modela umjesto iz mete kategorija. */
  const reportScores = scores.filter((s) => categoryShownInReport(s, categoryMetaById));
  const hiddenCategoryIds = scores
    .filter((s) => !categoryShownInReport(s, categoryMetaById))
    .map((s) => Number(s.categoryId ?? s.CategoryId))
    .filter(Number.isFinite);
  const totalScore = scoresData?.totalLocationScore ?? null;
  const urbanScore100 = totalScore != null ? Math.round(totalScore * 10) : null;

  /* ── Zadatak A: „provjereno, nema" ──────────────────────────────────────
     Popis dolazi IZ BACKENDA (`/customer/score` → `CheckedEmpty`): kategorije
     koje su STVARNO upitane, imaju konfiguraciju i vratile nula redaka. Nije
     prazan samo kad je backend znao što je provjerio (kupčev put); interni
     put nema taj podatak i ovdje ostaje undefined — prazno ≠ nepoznato.

     A5 (ZAMKA PONAVLJANJA): kategorija čija sekcija već ima vlastitu
     rečenicu „nema" na ekranu (TransitStops: „…nije pronađeno nijedno
     stajalište javnog prijevoza") NE IDE u ovaj sažetak — ista činjenica na
     dva mjesta drugim riječima je upravo ono što se uklanjalo u
     PLAN-ponavljanje-i-ostatak. Sekcija SKRIVENA → sažetak je jedino mjesto
     gdje se činjenica čuje, pa ostaje. Parovi drže na jednom mjestu, ovdje.

     PREPOZNAJE SE PO `categoryId`, NE PO IMENU. Ime kategorije je operaterska
     postavka — mijenja se iz Managera (`UserFriendlyName`). Čuvar vezan uz
     `/prijevoz|autobus|…/` prestao bi raditi čim netko kategoriju preimenuje u
     npr. „Mobilnost", i to TIHO: ponavljanje bi se vratilo, a nijedan test ga
     ne bi uhvatio jer testovi koriste fiksna imena. `Id` je stabilan — na
     njemu već visi `FallbackConfig` u `ScienceBasedScoring`.

     Ime ostaje kao POMOĆNI uvjet, za slučaj da se sadržaj preseli na novu
     kategoriju s drugim Id-om. */
  const ABSENCE_ALREADY_SPOKEN = [
    {
      section: 'public_transport',
      categoryIds: [19],                                  // Javni prijevoz
      re: /prijevoz|autobus|tramvaj|stanica|zet/i,        // pomoćno, v. gore
    },
  ];
  const sectionVisible = (key) => !visibleSections || visibleSections.includes(key);
  const checkedEmptyCategories = (scoresData?.checkedEmpty || []).filter((a) => {
    const spoken = ABSENCE_ALREADY_SPOKEN.find(
      (p) =>
        (a?.categoryId != null && p.categoryIds.includes(a.categoryId)) ||
        p.re.test(String(a?.name || '')),
    );
    return !(spoken && sectionVisible(spoken.section));
  });

  const rawCategories = groupItemsByCategory();

  // "Sadržaji" means point POIs only.
  //
  // groupItemsByCategory() mixes config polygons into the same category buckets
  // as points, so the counts used to include zoning polygons, forest fragments,
  // settlement boundaries and police districts. On the reference report that
  // produced "Planiranje i ograničenja: 516", "Šume: 12" and a claimed 695
  // amenities where only ~138 were real POIs — plus "340 šuma" inside a 15-min
  // walk, which are polygon fragments, not places you can go to.
  //
  // Polygons still reach the report, but through the sections that make sense
  // for them: 1.4 (greenCoverage / coverage %) and 1.5 (zone membership).
  const pointOnlyCategories = {};
  Object.entries(rawCategories).forEach(([cat, items]) => {
    const points = (items || []).filter((i) => i.type !== 'polygon');
    if (points.length > 0) pointOnlyCategories[cat] = points;
  });

  /* Ista ustanova iz dvije obrazovne tablice je JEDNA ustanova.
     Glazbena škola postoji i u `ElementarySchool` i u `High_school`, pa je
     izvještaj za Korajca 37 imao „Osnovne škole 2" i „Srednje škole 2" za
     ukupno TRI zgrade — dok je sekcija 1.5, koja je dedup radila, ispravno
     pisala 2 + 1. Pravilo se primjenjuje ovdje, na ulazu, pa sve tablice
     broje isti skup. Neobrazovne kategorije se ne diraju: ljekarna i trgovina
     na istoj adresi jesu dva sadržaja.

     Isto vrijedi za „istu ustanovu na više zapisa" (četiri „Sunčane" na
     Korajci 37): i to se pravilo primjenjuje OVDJE, a ne tek u 1.5 — inače
     1.4 i 4.1 pišu „Vrtići 7" uz 1.5 „Vrtići 4". */
  const entriesByCategory = dropDuplicateEducationItems(
    Object.entries(pointOnlyCategories)
      .map(([cat, items]) => ({ category: cat, count: items.length, items }))
      .sort((a, b) => b.count - a.count),
    (entry) => categoryEntryLooksEducational(entry, categoryMetaById),
    categoryMetaById
  );

  const categoryEntries = enrichCategoryEntriesWithHexCounts(entriesByCategory, scoresData);

  /** Točkasti sadržaji po kategorijama — jedini izvor za zbrojeve u izvještaju. */
  const pointItemsTotal = entriesByCategory.reduce(
    (sum, entry) => sum + (entry.items || []).filter((i) => i.includeInTotals !== false).length,
    0
  );

  const settlementPolygon = findSettlementPolygon(configPolygons, selectedLocation);
  const settlementName = settlementPolygon?.columnValues?.[0] || '';

  const addr = selectedAddressDetails || {};
  // Jedan izvod za sve renderere — v. `utils/addressLabel.js`.
  const street = formatStreetLabel(selectedAddressDetails, selectedAddress);
  const city = addr.city || addr.town || 'Zagreb';
  const { cityDistrict, localCommittee } = resolveAdministrativeUnits(addr, selectedAddress, city);
  // `settlementName` comes from the Settlements polygon layer; in Zagreb that
  // layer actually carries mjesni odbor names, so it is reported under its real
  // label rather than as "naselje".
  const settlement = settlementName || localCommittee || addr.neighbourhood || '';
  const postcode = addr.postcode || '';
  const now = new Date();
  const dateStr = `${now.getDate()}.${now.getMonth() + 1}. ${now.getFullYear()}.`;

  const zoneChecks = buildZoneChecks(configPolygons, selectedLocation);

  // Jedan izbor prednosti (PLAN-narativ-ocjene): isti popis ide u snimku, PDF
  // i DOCX. Tri kopije ovog filtra su se razišle — nijedna nije provjeravala
  // includeInTotals, a poredak je ovisio o redu redaka u odgovoru.
  const pros = selectPros(reportScores, categoryMetaById);
  const cons = reportScores
    .filter((s) => (s.score ?? 0) < 5 && !categoryShowsNegativeImpact(s))
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  // Risk categories use an INVERTED scale (10 = hazard far away = good), so a
  // high score must never be listed as a drawback. `negativeCategoryIsAConcern`
  // keeps only risks that actually apply to this address and score low.
  // Previously `score > 2` matched almost every risk category and produced
  // "Klizišta (rizik) 10" as a con on a location with no landslide exposure.
  const negatives = reportScores.filter((s) => negativeCategoryIsAConcern(s));
  const allCons = [
    ...cons,
    ...negatives
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
      .map((n) => ({
        score: n.score,
        categoryName: `${getScoreCategoryDisplayName(n, categoryMetaById)} (rizik)`,
      })),
  ];


  // Izbor zelenila je zajednički s DOCX/PDF-om — v. `selectGreenCoverage`.
  const allGreenCov = selectGreenCoverage(coverageByConfiguration, categoryMetaById);

  const transportCategory = categoryEntries.find((c) => categoryEntryLooksTransport(c, categoryMetaById));

  const amenitiesByCategory = (() => {
    // A6: broj sadržaja dolazi iz JEDNOG brojača — različite točke, ne redci
    // po konfiguraciji. Prije je ovdje stajao `entry.count` (isti koji je u
    // stručni komentar unio 42 obrazovne gdje ih tablica pokazuje 37).
    // Retci su KATEGORIJE, ne slojevi (v. `categoryBuckets.js`) — inače
    // restorani iz sloja „Dućani i komercijalni sadržaji" nemaju svoj redak.
    const buckets = bucketEntriesByCategory(categoryEntries, categoryMetaById);
    const stats = summarizeCategoryEntries(buckets);
    // Ključ je SAMA kanta, ne natpis: dvije kante s istim natpisom (npr. bez
    // mete kategorija — naziv tablice) inače bi dijelile iste brojke.
    const byKey = new Map(stats.map((s, i) => [buckets[i], s]));
    return buckets.map((bucket) => {
      const stat = byKey.get(bucket) || {};
      return {
        category: bucketLabel(bucket),
        count: stat.count ?? 0,
        minDistanceM: stat.minDistanceM,
        avgDistanceM: stat.avgDistanceM,
      };
    });
  })();

  const eduCategories = categoryEntries.filter((c) => categoryEntryLooksEducational(c, categoryMetaById));
  /* Kante se grade NIŽE, uz `insideReach` — doseg sekcije je ista izokrona od
     15 minuta kojom se služi i `walkReach15`, pa mora čekati da se izokrona
     izgradi. Ovdje ostaje samo izbor obrazovnih kategorija. */

  const riskCategories = scores.filter((s) => categoryShowsNegativeImpact(s));

  // Planned zones: only those actually containing the point, and collapsed
  // PER PLAN LEVEL (per source table). A point sits in exactly one zone of a
  // given plan unless the building footprint genuinely straddles two, in which
  // case AllowMultipleContaining is set and both are kept with their overlap %.
  //
  // Without the per-table collapse the report listed every returned polygon and
  // claimed the building belonged to a whole stack of mutually exclusive zones.
  // Pravilo živi u `relevantPolygons.js` (BLOK B) — istim kodom ga primjenjuje
  // i kupčeva karta.
  const plannedZonesUnique = selectPlanZonesUnique(configPolygons);

  // „Dućani i komercijalni sadržaji" je naziv sloja u Zagrebu — bez 'dućan'
  // stručni komentar nikad nije spominjao trgovine.
  /* Traži se po KATEGORIJI, ne po sloju: restorani na Korajci 37 žive u sloju
     „Dućani i komercijalni sadržaji", pa ih komentar po sloju nikad nije
     spominjao (v. `categoryBuckets.js`). */
  const commentBuckets = bucketEntriesByCategory(categoryEntries, categoryMetaById);
  const bucketHas = (b, kws) => {
    const l = String(bucketLabel(b)).toLowerCase();
    return kws.some((k) => l.includes(k));
  };
  const shopCat = commentBuckets.find((b) => bucketHas(b, ['shop', 'trgov', 'dućan', 'ducan', 'market']));
  const restCat = commentBuckets.find((b) => bucketHas(b, ['restaurant', 'cafe', 'restoran', 'kafić', 'kafic']));
  const eduCatForComment = commentBuckets.find((c) => categoryEntryLooksEducational(c, categoryMetaById));

  /* Stajališta se računaju JEDNOM, bez ograničenja (limit = Infinity), pa ovdje
     postoji i DEDUPLICIRANI BROJ (A6: peroni i smjerovi nisu različita
     stajališta — „82 naspram 49" na Ilici), a na kraju snimke se iz istog
     popisa samo izreže tablica (slice na limit). */
  const transitStopsUnique = selectTransitStopsFromEntries(
    categoryEntries,
    categoryMetaById,
    selectedLocation && selectedLocation.lat != null
      ? { lat: selectedLocation.lat, lon: selectedLocation.lon }
      : null,
    Infinity
  );

  const noiseSkb = buildNoiseSkbSnapshot(zagrebSkbWmsInfo);

  // Seismic intensity belongs in 1.5 next to the other location risks, not in
  // "Informativni slojevi" under the catch-all "Razno" category where it landed
  // as a bare label with no value. The value has always been present in the
  // polygon's `intenzitet` column — the report just never read it, because
  // LocationNote is a static configured string with no placeholder support.
  const earthquake = extractEarthquakeIntensity(configPolygons, selectedLocation);

  // Crime stays out until the unit is confirmed — see CRIME_UNIT_VERIFIED.
  const crime = CRIME_UNIT_VERIFIED ? extractCrimeFromPoliceAreas(configPolygons) : null;

  // Environmental threats the score never captures (noise, seismic). Surfaced
  // here — from the same note table and noise/quake fields the report already
  // shows — so SWOT can't claim "no risks" for a location the document itself
  // flags as noisy or seismically exposed. Od B1 isti popis ide i u stručni
  // komentar (obrađeno dolje), pa se računa PRIJE njega.
  /* Nalaz o buci se računa JEDNOM i troše ga svi: SWOT prijetnje, stručni
     komentar i sekcija „Buka". Prije su SWOT i komentar imali svaki svoj izvod,
     pa je jedan javljao 75 dB dok je drugi tvrdio da rizika nema. */
  const noiseFinding = buildNoiseFinding({
    noiseSkb,
    locationNotes: locationNotesByEntity,
    zoneChecks,
    scores,
    categoryMetaById,
  });

  const environmentalThreats = [
    noiseFinding.headline,
    detectEarthquakeThreat(earthquake),
  ].filter(Boolean);

  /* ── Doseg od 15 minuta hoda (walkReach15) ─────────────────────────────
     Sekcija 4 i stručni komentar broje sadržaje UNUTAR pješačke izokrone od
     15 min, ne u krugu iz kojeg računa ocjena (~2,5 km). Bez izokrone sve
     ostaje po starom — `scoreReach` je tada null i rendereri to znaju. */
  const isochroneMap = buildIsochronePolygonMap(contours);
  const pedestrian15Poly = isochroneMap['pedestrian-15'] || null;
  const insideReach = makeInsideReach(pedestrian15Poly);

  /* ── JEDNA tablica pješačke dostupnosti ────────────────────────────────
     Sve što izvještaj kaže o „N sadržaja u 15 min hoda" čita se odavde:
     tablica 1.4 (DOCX/PDF/web), linija uz svaku ocjenu u 4.1 (`scoreReach`),
     stručni komentar i web sažetak. Do sada je to bilo pet brojača nad
     različito filtriranim ulazima — v. `walkReachTable.js`. */
  const walkReachTable = buildWalkReachTable({ categoryEntries, categoryMetaById, isochroneMap });

  /* Obrazovne institucije (1.3). Razvrstava po stvarnoj razini umjesto po
     nazivu kategorije iz baze — stari kod je ispisivao kako se kategorija
     zove, pa su vrtići („KUĆICA", „VRAPČE") završili pod „Osnovna škola", a
     srednje škole nisu imale redak uopće.

     DOSEG JE IZOKRONA, NE KRUG. Sekcija je dosad rezala na 500 m dok je
     ostatak izvještaja računao s 15 minuta hoda, pa je isti dokument znao
     tvrditi „0 vrtića" i, tri kartice dalje, „vrtići uglavnom u pješačkom
     dometu". Bez izokrone se pada na krug i naslov sekcije to kaže. */
  const educationBuckets = buildEducationBuckets({
    eduCategories,
    categoryMetaById,
    radiusKm: EDU_RADIUS_KM,
    insideReach,
  });

  const scoreReach = buildScoreReach15({
    scores,
    categoryEntries,
    pedestrian15: pedestrian15Poly,
    location: selectedLocation && selectedLocation.lat != null
      ? { lat: selectedLocation.lat, lon: selectedLocation.lon }
      : null,
    reachTable: walkReachTable,
    categoryMetaById,
  });
  /* Brojke za stručni komentar — retci iste tablice, ne treći poziv brojača. */
  const amenitiesWithinReach = insideReach
    ? walkReachTable.rows.map((r) => ({
        category: r.category,
        count: r.counts.min15 ?? 0,
        minDistanceM: r.nearestInReachM,
        avgDistanceM: null,
      }))
    : null;
  /* „Obrazovne ustanove (N)" = zbroj razina iz 1.5, kad 1.5 broji po istoj
     izokroni. Bez izokrone 1.5 reže na 500 m, a komentar govori o cijelom
     radijusu — tada ostaje stari izvod. */
  const educationInReachCount = educationBuckets.usingReach
    ? educationBuckets.summary.reduce((s, r) => s + (r.count ?? 0), 0)
    : null;
  const transitStopsWithinReach = insideReach
    ? transitStopsUnique.filter((r) => insideReach(r.lon, r.lat)).length
    : null;

  /* Prometna povezanost (sekcija 2) i centar (sekcija 3, stručni komentar) —
     JEDAN dohvat u `buildReportModel`, ovdje samo oblik. */
  const connections = normalizeCityConnections(cityConnections);
  const center = centerConnection(connections);

  /* Isti percentil kao zaključak: zona adrese, ne cijela mreža. Inače je
     komentar pisao „top 1 % (Zagreb i okolica)" dva odlomka ispod
     „top 7 % (Grad Zagreb)". */
  const commentPct = preferredPercentile(scoresData, zoneRanking);
  const expertCommentInput = buildExpertCommentInput({
    totalScore,
    percentileRank: commentPct?.percentile ?? scoresData?.percentileRank,
    percentileContext: commentPct?.zoneLabel ?? undefined,
    allGreenCov,
    categoryEntries,
    transportCategory,
    riskCategories,
    shopCat,
    restCat,
    eduCatForComment,
    categoryMetaById,
    locationNotesCount: (locationNotesByEntity || []).length,
    amenitiesByCategory: amenitiesWithinReach || amenitiesByCategory,
    transitStopsCount: transitStopsWithinReach ?? transitStopsUnique.length,
    educationCount: educationInReachCount,
    centerTravelText: center?.carText ? `${center.carText} (${connections.typicalCarLabel})` : null,
    concreteScope: insideReach ? 'U krugu od 15 minuta hoda' : undefined,
    extraThreats: environmentalThreats,
    /* A3: ukupnu ocjenu izgovara JEDNO mjesto. Verdikt je pravo mjesto jer uz
       brojku odmah stoji i tumačenje, pa komentar tada počinje od onoga što
       verdikt nije rekao. `impression` je zasebna plaćena sekcija — kupcu koji
       je nije uzeo verdikt se ne prikazuje i komentar ostaje jedini nositelj
       ocjene, pa je onda i izgovara. */
    scoreAlreadyStated: visibleSections == null || visibleSections.includes('impression'),
  });
  const expertComment = buildLocationExpertComment(expertCommentInput);

  const formatMin = (m) => {
    if (m == null || Number.isNaN(m)) return '-';
    if (m < 60) return `${Math.round(m)} min`;
    const h = Math.floor(m / 60);
    const mm = Math.round(m % 60);
    return `${h} h ${mm} min`;
  };

  const commuteSnapshot = (commuteJobs || []).map((job) => ({
    label: job.label,
    home:
      job.homeLat != null && job.homeLon != null
        ? { lat: job.homeLat, lon: job.homeLon }
        : selectedLocation && selectedLocation.lat != null
          ? { lat: selectedLocation.lat, lon: selectedLocation.lon }
          : null,
    work:
      job.lat != null && job.lon != null
        ? { lat: job.lat, lon: job.lon }
        : null,
    car:
      job.carDistanceKm != null && job.carTimeMin != null
        ? { km: Number(job.carDistanceKm.toFixed(1)), duration: formatMin(job.carTimeMin) }
        : null,
    walk:
      job.walkDistanceKm != null && job.walkTimeMin != null
        ? { km: Number(job.walkDistanceKm.toFixed(1)), duration: formatMin(job.walkTimeMin) }
        : null,
    carRouteCoords: Array.isArray(job.carRouteCoords) && job.carRouteCoords.length > 1
      ? job.carRouteCoords
      : null,
    walkRouteCoords: Array.isArray(job.walkRouteCoords) && job.walkRouteCoords.length > 1
      ? job.walkRouteCoords
      : null,
    // Prometne prognoze (po vremenskom razredu)
    carSchedules: (job.carTomTomSchedules || []).length > 0
      ? (job.carTomTomSchedules || []).map((s) => ({
          dayType: s.dayType === 'weekend' ? 'Vikend' : 'Radni dan',
          time: s.time,
          toDuration: s.toDurationMin != null ? formatMin(s.toDurationMin) : null,
          fromDuration: s.fromDurationMin != null ? formatMin(s.fromDurationMin) : null,
        }))
      : null,
    // Javni prijevoz
    transitSchedules: (job.otpSchedules || []).length > 0
      ? (job.otpSchedules || []).map((s) => ({
          dayType: s.dayType === 'weekend' ? 'Vikend' : 'Radni dan',
          time: s.time,
          toDuration: s.toDurationSec != null ? formatMin(s.toDurationSec / 60) : null,
          fromDuration: s.fromDurationSec != null ? formatMin(s.fromDurationSec / 60) : null,
          toModes: s.toModes || null,
          fromModes: s.fromModes || null,
          modes: s.toModes || s.fromModes || null,
        }))
      : null,
  }));

  // `isochroneMap` je izgrađen gore, prije stručnog komentara (doseg 15 min).
  const pedestrian15 = buildPedestrian15MinReach(walkReachTable);
  const mapOverlays = contoursToFeatureCollection(contours);

  // Walkability is computed HERE rather than in each generator. The DOCX called
  // computeWalkability twice with its own arguments and the other two formats
  // never called it at all, which is why "15-minutna četvrt" existed in exactly
  // one of three documents describing the same address.
  const isPointInIsochrone = (lon, lat, mode, minutes) => {
    const poly = isochroneMap[`${mode}-${minutes}`];
    if (!poly || lon == null || lat == null) return false;
    try {
      return turf.booleanPointInPolygon(turf.point([lon, lat]), poly);
    } catch {
      return false;
    }
  };
  const walkability = computeWalkability(
    categoryEntries,
    isochroneMap,
    isPointInIsochrone,
    categoryMetaById
  );
  /* Najbliži sadržaj po esencijalu (tablica 1.3). Računa se OVDJE, iz istog
     modula kao 15-minutna četvrt — dok je to radio sam DOCX generator, 1.3 je
     za istu adresu nalazila park na 39 m, a 4.4 tvrdila da parka nema. */
  const nearestEssentials = computeNearestEssentials(categoryEntries, categoryMetaById);

  /* noiseSkb, earthquake, crime i environmentalThreats računaju se gore, prije
     stručnog komentara (B1) — komentar i SWOT jedu isti popis prijetnji. */

  const market = buildMarketSnapshot(marketContext?.row ?? null, {
    propertyType,
    scope: marketContext?.scope,
    // Label comes from MarketPriceLevels configuration, not from a hard-coded map.
    scopeLabel: marketContext?.scopeLabel,
    areaLabel: marketContext?.areaLabel || cityDistrict || city,
  });

  /* ── Prikaz kategorija, nedostaci s dokazom, ključni nalazi ────────────
     Sve troje je bilo ručni posao vlasnika u svakom izvještaju (pitch
     Korajca 37). Računa se OVDJE, jednom; Word, PDF i web samo ispisuju. */
  const categoryDisplay = {
    hiddenCategoryIds,
    ...selectStrongestWeakest(reportScores, categoryMetaById),
  };

  const practiceCons = buildPracticeCons({
    scores: reportScores,
    categoryMetaById,
    scoreReach,
    walkReachTable,
    walkability,
    nearestEssentials,
    noiseFinding,
    education: { usingReach: educationBuckets.usingReach, summary: educationBuckets.summary },
    essentials: WALKABILITY_ESSENTIALS,
  });

  const headlinePercentile = preferredPercentile(scoresData, zoneRanking);
  const keyFindings = buildKeyFindings({
    headlinePercentile,
    scoreBenchmark,
    walkability,
    walkReachTable,
    hiddenCategoryIds,
    solar: normalizeSolar(solar),
    cityConnections: connections,
    market,
    noiseFinding,
    earthquakeThreat: detectEarthquakeThreat(earthquake),
    earthquake,
    scores: reportScores,
    categoryMetaById,
    // Stavka ugašene / neplaćene sekcije ne ide na naslovnicu.
    sectionVisible,
  });

  /* „Pozicija u širem kontekstu" — SAMO zone koje izvještaj drugdje ne
     izgovara. Postotak zone adrese stoji već u 4.1 („Lokacija se nalazi
     unutar gornjih 9 %…") i na naslovnici; ovdje ponovljen kao jedini redak
     sekcije bio je doslovna kopija, koju je vlasnik brisao ručno. Ostaje kad
     je 4.1 ugašen — tada je ovo jedino mjesto. Bez ijedne preostale zone
     sekcija izostaje (`null`). */
  const widerContext = (() => {
    const zp = scoresData?.zonePercentiles;
    if (!zp || typeof zp !== 'object') return null;
    const primaryStated = sectionVisible('category_scores') && headlinePercentile?.zoneKey;
    const order = (scoresData?.primaryZoneKey && zoneRanking?.pillOrderByPrimary?.[scoresData.primaryZoneKey])
      || zoneRanking?.pillOrderByPrimary?.default
      || null;
    const idx = (k) => (Array.isArray(order) && order.indexOf(k) >= 0 ? order.indexOf(k) : 999);
    const entries = Object.entries(zp)
      .filter(([k, v]) => v !== null && v !== '' && Number.isFinite(Number(v)) && !(primaryStated && k === headlinePercentile.zoneKey))
      .sort((a, b) => idx(a[0]) - idx(b[0]) || a[0].localeCompare(b[0]));
    if (entries.length === 0) return null;
    return {
      zonePercentiles: Object.fromEntries(entries.map(([k, v]) => [k, Number(v)])),
      lines: entries.map(([k, v]) => `Lokacija se nalazi unutar ${formatTopPercentile(Number(v), zoneLabelFor(k, zoneRanking))}.`),
    };
  })();

  // Informativni slojevi — items flagged as `isInformationOnly` that passed the
  // contextual relevance filter (Details.filterCategoryMapForDisplay). They
  // never affect the score but carry useful columns (zone status, planned use,
  // notes) that the report should surface in a clearly separated section.
  const informationLayers = buildInformationLayers(rawCategories, settlementName || settlement);

  // ───────────────────────────────────────────────────────────────────────────
  // Section 4 (Zaključak) — one computation, three renderers.
  //
  // Everything below used to be inline arithmetic inside the generators: ten
  // blocks in the DOCX, three on the web, two in the PDF. Same address, three
  // different conclusions. These are pure functions over data already in this
  // snapshot, so a renderer can now only choose how it looks, not what it says.
  // ───────────────────────────────────────────────────────────────────────────
  const greenCoveragePercent = averageGreenCoveragePercent(allGreenCov);

  /* Sažetak na naslovnici — slaže se TEK OVDJE, kad su poznate prijetnje
     izvan ocjene (buka, potres). Ranije je nastajao prije njih i pisao
     „rizici su niski" uz 65 dB i potresnu zonu VII+ u istom dokumentu. */
  const shortSummary = buildCoverSummary({
    totalScore,
    greenCoveragePercent,
    nearestTransitKm: nearestEssentials.find((e) => e.key === 'transit')?.km ?? null,
    threats: environmentalThreats,
    riskNames: negatives
      .filter((n) => negativeCategoryIsAConcern(n))
      .map((n) => getScoreCategoryDisplayName(n, categoryMetaById)),
  });

  const conclusion = buildConclusion({
    totalScore,
    percentileRank: scoresData?.percentileRank ?? null,
    zonePercentiles: scoresData?.zonePercentiles ?? null,
    primaryZoneKey: scoresData?.primaryZoneKey ?? null,
    zoneLabel: zoneLabelFor(scoresData?.primaryZoneKey, zoneRanking),
    benchmarkCount: scoreBenchmark?.locationCount ?? null,
    scores,
    // Naslovna rečenica verdikta ne smije imenovati skrivenu kategoriju.
    displayScores: reportScores,
    pros,
    cons: allCons,
    categoryMetaById,
    walkability,
    market,
    greenCoveragePercent,
    extraThreats: environmentalThreats,
    // Dokaz za SWOT Snage/Slabosti (A1) — deduplicirani brojač sadržaja.
    amenitiesByCategory,
    // A5/A4: prilike koje prepričavaju vidljivu sekciju ispaju. `null` (nije
    // predano — interni put) ostavlja ponašanje kakvo je bilo.
    visibleSections: visibleSections ?? null,
    // Dokaz u SWOT-u iz kruga od 15 min hoda, ne iz radijusa ocjene.
    scoreReach,
  });

  const contextCompare = buildContextCompare({
    shopScore: avgScoreByKeywords(scores, ['trgov', 'duć', 'duc', 'shop', 'commercial'], categoryMetaById),
    restaurantScore: avgScoreByKeywords(scores, ['restoran', 'kafic', 'kafić', 'cafe', 'restaurant', 'ugostit'], categoryMetaById),
    healthScore: avgScoreByKeywords(scores, ['zdrav', 'medic', 'ljekarn', 'health'], categoryMetaById),
    transportScore: avgScoreByKeywords(scores, ['transport', 'prijevoz', 'bus', 'tram', 'stanica'], categoryMetaById),
    educationScore: avgScoreByKeywords(scores, ['škol', 'skol', 'obraz', 'vrtic', 'edukac'], categoryMetaById),
    parkScore: avgScoreByKeywords(scores, ['park', 'rekreac', 'outdoor', 'green'], categoryMetaById),
    greenCoveragePercent,
  });

  // A/B/C compare. `compareA/B/C` are not snapshot inputs today — the DOCX
  // accepts them as props and drops them on the floor, the web report has no
  // notion of them. Building it here (as null when absent) gives all three a
  // single field to read once the caller starts passing them, instead of each
  // format inventing its own table shape again.
  const locationCompare = buildLocationCompare({
    compareA: scoresData?.compareA ?? null,
    compareB: scoresData?.compareB ?? null,
    compareC: scoresData?.compareC ?? null,
    formatMinutes: formatMin,
  });

  const aiInsight =
    scoresData?.aiInsight?.text && String(scoresData.aiInsight.text).trim()
      ? {
          text: String(scoresData.aiInsight.text).trim(),
          model: scoresData.aiInsight.model ?? null,
          cached: !!scoresData.aiInsight.cached,
          generatedAt: scoresData.aiInsight.generatedAt ?? null,
        }
      : null;

  // Signals for the closing sentence. Computed here, from the same data the
  // rest of section 4 uses, so the closing line stays grounded in the results
  // (and stays in sync with the verdict/SWOT rather than restating them).
  const closingCtx = (() => {
    const kw = (keys) => avgScoreByKeywords(scores, keys, categoryMetaById);
    const transportAvg = kw(['transport', 'prijevoz', 'bus', 'tram', 'zet', 'stanica']);
    const parkAvg = kw(['park', 'zelen', 'rekreac', 'recreat', 'green']);
    return {
      walkSatisfied: walkability?.satisfiedAt15 ?? null,
      walkTotal: walkability?.total ?? null,
      hasElevatedRisk: negatives.length > 0 || environmentalThreats.length > 0,
      greenStrong:
        (greenCoveragePercent != null && greenCoveragePercent >= 15) ||
        (parkAvg != null && parkAvg >= 8),
      transportStrong: transportAvg != null && transportAvg >= 8,
      hasMarketSample: !!market?.hasMedian && market.scope !== 'overall',
    };
  })();

  return {
    version: '1.7',
    cover: {
      title: 'Analiza lokacije nekretnine',
      street,
      cityDistrict: cityDistrict || '—',
      /** Mjesni odbor / naselje — labelled honestly, see resolveAdministrativeUnits. */
      settlement: settlement || '—',
      localCommittee: localCommittee || null,
      postcode: postcode || '—',
      city,
      dateStr,
      coordinates: {
        lat: selectedLocation.lat,
        lon: selectedLocation.lon,
      },
    },
    urbanScore100,
    urbanScoreTitle: 'Dostupnost sadržaja',
    /* NASLOVNI POSTOTAK — jedan izbor za sve formate: zona adrese
       (`preferredPercentile`, isti koji ispisuju Word i PDF), a ukupni samo
       kad zone nema. `percentileRank` ispod je postotak nad CIJELOM mrežom,
       koja je većinom polja izvan grada: ista adresa s ocjenom 6,0 ondje je
       „bolja od 95 %", a u gradu „od 74 %". Web je dosad pokazivao taj prvi.
       `{ percentile, zoneKey, zoneLabel }` ili null; stare snimke ga nemaju. */
    headlinePercentile,
    /**
     * Ključni nalazi za naslovnicu (Word, PDF) i „Sažetak analize" (web):
     * `[{ key, label, text }]` — Rang, Pješice, Osunčanost, Promet, Tržište,
     * Na što pripaziti. Stavka postoji samo kad postoji podatak; stare
     * snimke polje nemaju.
     */
    keyFindings,
    /**
     * `{ hiddenCategoryIds, strongest, weakest }` — kategorije koje operater
     * ne prikazuje (`Categories.ShowInReport`) i „Najjače / Slabije
     * kategorije" iz 4.1. Rendereri filtriraju trake ocjena po
     * `hiddenCategoryIds`; ukupna ocjena ih i dalje sadrži.
     */
    categoryDisplay,
    /** `{ zonePercentiles, lines }` ili null — v. izračun gore. */
    widerContext,
    percentileRank: scoresData?.percentileRank ?? null,
    primaryZoneKey: scoresData?.primaryZoneKey ?? null,
    zonePercentiles: scoresData?.zonePercentiles ?? null,
    h3Index: scoresData?.h3Index ?? null,
    scoreSource: scoresData?.scoreSource ?? null,
    /* METODOLOGIJA UZ PERCENTIL — „top 4 %" bez ovoga nije provjerljiv iz
       dokumenta: čitatelj nije mogao doznati ni koliko je lokacija
       uspoređeno, ni koliki je prosjek. Isti izvor i ista verzija
       ocjenjivanja kao percentil, pa je usporedba poštena po konstrukciji.
       Rečenicu sastavlja MODEL — da tri formata ne dobiju tri formulacije. */
    scoreBenchmark,
    scoreBenchmarkNote: formatScoreBenchmarkNote(scoreBenchmark, {
      /* Natpis zone iz istog izvoda kojim ga imenuje i sekcija 4.2
         (`utils/zoneLabels`), pa dvije rečenice o istoj zoni ne mogu dobiti
         dva imena. Konfiguracija pobjeđuje; ugrađeni popis je rezerva. */
      zoneLabel: zoneLabelFor(scoresData?.primaryZoneKey, zoneRanking),
    }),
    /* PODRIJETLO BROJKE, NE NOVA BROJKA NA EKRANU.
       Podijeljeni izvještaj je zamrznuta snimka: link mora izgledati isto i za
       pola godine, pa se stare snimke NE prepravljaju. Posljedica je da uz živi
       ekran uvijek postoji i drugi broj — i dosad se nije dalo utvrditi po kojim
       je pravilima nastao. Ovo bilježi po čemu je izračunat, da se kasnija
       neslaganja mogu razriješiti umjesto nagađati.

       Stare snimke ovo polje NEMAJU — svaki render mora raditi i bez njega. */
    scoreCalc: {
      engine: 'science',
      endpoint: 'Score/for-location',
      // 'client' = tlocrt je poslao ekran, 'resolved' = našao ga server,
      // 'none' = sadržavanje zone išlo je po točki.
      footprint: scoresData?.scoreFootprint ?? null,
      hexScoringVersion: scoresData?.scoringVersion ?? null,
      computedAt: new Date().toISOString(),
    },
    shortSummary,
    pros: pros.map((s) => ({
      categoryName: getScoreCategoryDisplayName(s, categoryMetaById),
      score: s.score,
    })),
    cons: allCons.map((s) => ({
      categoryName: getScoreCategoryDisplayName(s, categoryMetaById),
      score: s.score,
    })),
    /**
     * „Nedostaci" kao rečenice s dokazom (`reportConclusion.buildPracticeCons`)
     * — 4.2 u Wordu i PDF-u, „Nedostaci" u web sažetku. `cons` (nazivi)
     * ostaje za stare čitače i usporedbe.
     */
    practiceCons,
    scoresSectionTitle: 'Ocjene po kategorijama',
    /**
     * Doseg od 15 min hoda po kategoriji ocjene (`utils/walkReach15.js`):
     * `{ minutes, note, byCategoryId: { [id]: {measured, count, nearestKm} } }`.
     * Linija ispod svake ocjene u sva tri formata čita ovo, ne `count` iz
     * ocjene (krug ~2,5 km). Null kad izokrone nema; stare snimke ga nemaju.
     */
    scoreReach,
    coverageByConfiguration: coverageByConfiguration || [],
    overview: {
      // Point POIs only — `totalItems` from Details.js still adds
      // configPolygons.length and would report 695 instead of ~138.
      totalItems: pointItemsTotal,
      categoryCount: categoryEntries.length,
      transportStops: transportCategory ? transportCategory.count : null,
    },
    zoneChecks,
    greenCoverage: allGreenCov.map((gc) => ({
      displayName: gc.displayName,
      radiusM: gc.analysisRadiusMeters,
      percent: Number(gc.coveragePercent).toFixed(1),
    })),
    amenitiesByCategory,
    /* Zadatak A: „provjereno, nema" — kategorije upitane s nula rezultata,
       nakon A5 filtra (sekcije s vlastitom „nema" rečenicom izostaju).
       `undefined` = nismo gledali (interni put) — rendereri onda i ne pišu
       ništa, jer prazno ≠ nepoznato. */
    checkedEmptyCategories,
    /* Rečenica je sastavljena OVDJE, jednom (A6 formulacija + skraćivanje):
       rendereri je samo ispisuju. Ako bi je svaki sastavio sam, četiri
       renderera bi vremenom dobile četiri tona. */
    checkedEmptyNote: formatCheckedEmptyNote(checkedEmptyCategories),
    education: {
      /** Rezervni polumjer; mjerodavan samo kad `usingReach` nije istinit. */
      radiusM: Math.round(educationBuckets.radiusKm * 1000),
      /* Natpis dosega — jedini izvor teksta za naslov sekcije i za rečenicu
         ispod tablice. Rendereri ga NE sastavljaju sami; da sastavljaju, tri
         formata bi opet dobila tri formulacije istog polumjera. */
      reachLabel: educationBuckets.reachLabel,
      reachShort: educationBuckets.reachShort,
      usingReach: educationBuckets.usingReach,
      summary: educationBuckets.summary,
      topByCategory: educationBuckets.topByCategory,
      /* Razine bez ustanove u radijusu — navodi se izrijekom, ne prešućuje.
         Rečenicu ispod tablice više ne slaže ovo polje nego
         `formatEducationMissingNote` nad `summary`, jer ona uz naziv razine
         navodi i NAJBLIŽU ustanovu izvan zone (`summary[].nearestOutside`).
         Polje ostaje u snimci: starije zamrznute snimke ga imaju, a novima ne
         smeta. */
      missingLevels: educationBuckets.missingLevels,
    },
    // Risk levels come from riskLevelFromNegativeScore, which knows the scale is
    // inverted (10 = hazard far away = low risk). The old inline mapping read
    // `score >= 7 → 'Visok'` and rendered "Klizišta: Visok, 10" next to a note
    // saying the location is outside any landslide area.
    environmentalRisks: riskCategories.map((s) => ({
      categoryName: getScoreCategoryDisplayName(s, categoryMetaById),
      level: riskLevelFromNegativeScore(s),
      score: s.score ?? null,
      nearestDistanceM:
        typeof (s.nearestDistanceKm ?? s.NearestDistanceKm) === 'number'
          ? Math.round((s.nearestDistanceKm ?? s.NearestDistanceKm) * 1000)
          : null,
    })),
    locationNotes: locationNotesByEntity || [],
    /** Seizmika — u 1.5, s vrijednošću intenziteta iz izvornog sloja. */
    earthquake: earthquake
      ? {
          intenzitet: earthquake.intenzitet,
          opis: earthquake.opis,
          podkategorija: earthquake.podkategorija,
          sourceTable: earthquake.sourceTable,
        }
      : null,
    /** Kriminal — null dok se ne potvrdi jedinica mjere (vidi CRIME_UNIT_VERIFIED). */
    crime,
    plannedZones: plannedZonesUnique,
    /**
     * Planirani gradski zahvati u blizini (faza D, ključ `planned_projects`,
     * `utils/plannedProjects.js`): `[{ id, title, phase, distanceM, direction,
     * source, status, categoryKey, text }]`. `text` je GOTOVA rečenica s
     * udaljenošću, smjerom, fazom i izvorom s godinom — rendereri je samo
     * ispisuju. Samo prihvaćeni kandidati; NE ulazi u ocjenu. `null`/`[]` =
     * blok izostaje.
     */
    plannedProjects: buildPlannedProjects(plannedProjects),
    commute: commuteSnapshot,
    /**
     * JEDINA tablica „Pregled važnih objekata u krugu od 15 minuta hoda"
     * (`utils/walkReachTable.js`): `{ basis, reachKey, columns, rows, note,
     * totalInReach, categoriesInReach }`. DOCX, PDF i web je ISPISUJU; iz istih
     * redaka su izvedeni `scoreReach` i `pedestrianReach15Min`. Stare snimke
     * ga nemaju — web tada pada na `pedestrianReach15Min`.
     */
    walkReachTable,
    /**
     * Prometna povezanost s ključnim točkama grada (`utils/cityConnections.js`):
     * `{ samples, typicalCarSample, typicalCarLabel, note, destinations[] }`.
     * Word 2.1–2.4, PDF 2.2 i web ga ISPISUJU; „Udaljenost do centra" i vožnja
     * u stručnom komentaru izvedeni su iz istog retka (`centerConnection`).
     * `null` = nije dohvaćeno (kupčev put, ili usluga nije odgovorila).
     */
    cityConnections: connections,
    /** Pješački doseg 15 min — broj točkastih sadržaja po kategorijama unutar izokrone */
    pedestrianReach15Min: {
      hasData: pedestrian15.hasPoly,
      summaryLine: pedestrian15.summaryLine,
      totalCount: pedestrian15.totalCount,
      byCategory: pedestrian15.byCategory,
    },
    /** Informativni slojevi — info-only kategorije sa „smart" kolonama, ne ulaze u ocjenu */
    informationLayers,
    /** AI tumačenje (ako je korisnik zatražio prije dijeljenja) */
    aiInsight,
    expertComment,
    /** Ulaz iz kojeg je `expertComment` sastavljen — DOCX/PDF mu dodaju samo
     *  vrijeme vožnje do centra (jedini ga oni rutiraju). */
    expertCommentInput,
    disclaimers: {
      plan:
        'Informacije o prostornim planovima temelje se na dostupnim javnim podatcima i ne moraju odražavati najnovije izmjene.',
      legal:
        'Izvještaj je izrađen na temelju dostupnih javnih prostornih i geografskih podataka te služi isključivo u informativne svrhe. Ne predstavlja službenu procjenu vrijednosti nekretnine.',
    },
    /**
     * Tržišna procjena — medijan €/m² za odabrani tip nekretnine, s brojem
     * oglasa, razdobljem i rasponom P25–P75. Null kad nema uzorka.
     */
    market,
    marketNote: market
      ? market.note
      : 'Za ovu lokaciju trenutno nemamo dovoljno oglasa za procjenu tržišne cijene.',
    /** Strategijska karta buke (WMS GetFeatureInfo) — razina u dB */
    noiseSkb,
    /**
     * JEDAN nalaz o buci iz sva četiri izvora (A7.6) — karta, planski poligon,
     * prostorna napomena i bodovana kategorija. Renderer ga ISPISUJE; tko ga
     * ponovno izvede, postaje peti izvor i vraća proturječje koje je ovo
     * uklonilo. `sources` nosi i one izvore koji buku NE prijavljuju, jer je
     * neslaganje među izvorima nalaz, a ne šum koji treba sakriti.
     */
    noiseFinding,
    /** Najbliže javne usluge spremljene u trenutku dijeljenja izvještaja */
    closestServices: Array.isArray(closestServices) ? closestServices : null,
    /* Najbliža stajališta javnog prijevoza — naziv, vrsta, zračna udaljenost i
       procjena hoda. Prazan niz znači „u dohvaćenom krugu ih nema"; prikaz
       odlučuje što s tim, kao i drugdje. */
    transitStops: selectTransitStopsFromEntries(
      categoryEntries,
      categoryMetaById,
      selectedLocation && selectedLocation.lat != null
        ? { lat: selectedLocation.lat, lon: selectedLocation.lon }
        : null
    ),
    /**
     * 15-minutna četvrt — šest esencijala i je li svaki dostupan pješice.
     * Do sada samo u DOCX-u, iako izokrone postoje u sva tri formata.
     */
    walkability: walkability
      ? {
          rows: walkability.rows,
          satisfiedAt15: walkability.satisfiedAt15,
          total: walkability.total,
          verdict: walkability.verdict,
          verdictText: conclusion?.walkability?.verdict ?? null,
        }
      : null,
    /**
     * Najbliži sadržaj po esencijalu — tablica „Što vam je u dosegu pješice".
     * Udaljenost je zračna i bez granice; koliko ih je u pješačkom dometu
     * kaže `walkability.satisfiedAt15`, i to je jedina brojka o dometu.
     */
    nearestEssentials,
    /**
     * Zaključak — verdikt, profili korisnika, SWOT, za koga jest/nije idealna.
     * Jedini izvor za sekciju 4 u sva tri formata.
     */
    conclusion,
    /** Usporedba s prosječnom gradskom lokacijom (tri dimenzije). */
    contextCompare,
    /** Zaključna rečenica sekcije 4. */
    closingSummary: buildClosingSummary(totalScore, closingCtx),
    /** Usporedba lokacija A/B/C — null kad nema barem dvije lokacije. */
    locationCompare,
    /**
     * Osunčanost odabranog stana/krova — null kad korisnik nije uključio.
     * Namjerno se izostavlja umjesto da se prikažu krovne brojke kao stan:
     * krov ljeti ima 15 h, sjeverna soba 6 h, i ta razlika je cijeli smisao.
     */
    solar: normalizeSolar(solar),
    /**
     * 3D scena. Stoji uz `mapOverlays` na kraju jer je, kao i izokrone,
     * velika geometrija — a polja iza velikog polja postaju nevidljiva čim se
     * payload skrati za pregled.
     */
    scene: normalizeScene(scene),
    /** „Dostupnost automobilom (širi kontekst)" — broji server nad izokronom
        auta (v. carReach.js). `null` = nema brojki → tablica izostaje. */
    carReach: buildCarReachRows(carReachCounts, categoryMetaById),
    /**
     * GeoJSON FeatureCollection (izokrone) za kartu i export.
     *
     * DELIBERATELY LAST. This is by far the largest field — six isochrone rings
     * with thousands of coordinates — and while it sat in the middle of the
     * object every diagnostic field after it (market, noiseSkb,
     * informationLayers) was unreachable whenever the payload got truncated for
     * inspection. Keep bulky geometry at the end.
     */
    mapOverlays,
  };
}

/**
 * Rečenica za „provjereno, nema" (zadatak A, A6).
 *
 * Formulacija mjeri, ne optužuje: „provjereni su i nisu pronađeni" kaže ŠTO je
 * gledano; „nedostaje" bi tvrdilo da bi toga trebalo biti — a to je prosudba
 * koju ne donosimo. Dulji popis od `max` stavki se skraćuje uz broj, jer
 * petnaest imena nitko ne čita i izvještaj bi izgledao kao pustinja — a
 * najčešće je samo mnogo toga provjereno.
 *
 * Jedan format za sva četiri renderera (ekran, SharedReport, DOCX, PDF).
 * Vraća `null` kad nema što reći — rendereri tada ne crtaju ni naslov.
 *
 * @param {Array<{name: string}>|null|undefined} list
 * @param {number} max koliko imena se doslovno nabraja (A6: ~6)
 */
export function formatCheckedEmptyNote(list, max = 6) {
  if (!Array.isArray(list)) return null;
  const names = list.map((a) => String(a?.name || '').trim()).filter(Boolean);
  if (names.length === 0) return null;

  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  const joined = shown.join(', ') + (rest > 0 ? ` i još ${rest}` : '');
  return `U krugu analize provjereni su i nisu pronađeni: ${joined}.`;
}
