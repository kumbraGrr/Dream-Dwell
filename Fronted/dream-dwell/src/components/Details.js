import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { convertBase64ToDataUrl } from '../utils/iconUtils';
import { decodeValhallaShape } from '../utils/routeUtils';
import SkbNoiseSection from './SkbNoiseSection';
import { ensureNoiseDataForReport } from '../utils/noiseAutoFetch';
import ScoreResults from './ScoreResults';
import { buildReportModel } from '../utils/reportModel';
import { findBuildingAtPoint } from '../utils/osmBuildings';
/* Isti lanac izvora koji rabi i kupčeva stranica: prvo naša baza (izmjerene
   visine), pa OpenStreetMap. Da interni alat ostane na Overpassu, ista bi
   adresa imala jednu visinu u dijeljenom izvještaju, a drugu na /analiza. */
import { fetchBuildingsForScene, fetchInternalBuildingHeights } from '../utils/buildingSources';
import { buildSceneSnapshot } from '../utils/reportScene';
import { useReportGeneration } from '../hooks/useReportGeneration';
import {
  PROPERTY_TYPES,
  DEFAULT_PROPERTY_TYPE,
} from '../utils/marketPrices';
import { filterNegativeCategoriesBeyondRadius } from '../utils/negativeCategoryFilter';
import {
  formatMinutes,
  buildCommuteCompareRows,
} from '../utils/detailsPdfGenerator';
/* Vozni redovi javnog prijevoza — JEDAN izračun, i za interni alat i za
   kupčevu stranicu (PLAN-analiza-v3, BLOK D2). Ranije su termini, izvod datuma
   i čitanje OTP odgovora bili lokalne funkcije ove komponente, pa ih kupčeva
   stranica nije mogla pozvati — a druga kopija bi značila da isti stan u
   prodanom izvještaju i na `/analiza` ima drugi vozni red. */
import {
  OTP_TIME_SLOTS,
  OTP_DAY_TYPES,
  formatLocalDate,
  dateForSlot,
  buildOtpSchedules,
} from '../utils/otpSchedules';
import { buildCoverageByConfiguration } from '../utils/polygonCoverage';
import { haversineKm } from '../utils/geoDistance';
import { enqueueTomTom } from '../utils/tomTomRateLimit';
import { fetchClosestServices } from '../utils/fetchClosestServices';
import { normalizeGeocodingResponse } from '../utils/normalizeGeocodingResponse';

import API_BASE_URL from '../config/api';
import {
  enrichCategoryEntriesWithHexCounts,
  getHexScoreCountForCategoryItems,
} from '../config/scoringConfig';
import { isPointInPolygonRing } from '../utils/pointInPolygon';
import { getConfigurableColumnPairs, getPolygonItemTitle } from '../utils/configurableColumns';
import {
  extractCrimeFromPoliceAreas,
  extractEarthquakeIntensity,
  findSettlementPolygon,
} from '../utils/reportContent';
import {
  getCategoryBucketLabel,
  getCategoryLabelFromMeta,
  locationNoteLabel,
  enrichScoreWithCategoryMeta,
} from '../utils/categoryLabel';

/** U konzoli: localStorage.setItem('dreamdwell_debug_polygon_labels','1'); location.reload() — prikazuje table / polygonId / userFriendlyName po retku. */
function isPolygonLabelDebugEnabled() {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem('dreamdwell_debug_polygon_labels') === '1';
  } catch {
    return false;
  }
}

/** OSM fclass/type → hrvatski naziv za listu "Građevina uz adresu". */
const BUILDING_TYPE_HR = {
  building: 'Građevina',
  yes: null,
  house: 'Kuća',
  detached: 'Samostojeća kuća',
  apartments: 'Stambena zgrada',
  residential: 'Stambena zgrada',
  terrace: 'Kuća u nizu',
  semi_detached: 'Dvokuća',
  dormitory: 'Dom / sobe',
  hotel: 'Hotel',
  commercial: 'Poslovna zgrada',
  retail: 'Trgovina',
  office: 'Uredi',
  offices: 'Uredi',
  industrial: 'Industrijska zgrada',
  warehouse: 'Skladište',
  school: 'Škola',
  kindergarten: 'Vrtić́',
  university: 'Sveučilište',
  college: 'Fakultet',
  hospital: 'Bolnica',
  clinic: 'Klinika',
  church: 'Crkva',
  chapel: 'Kapela',
  garage: 'Garaža',
  garages: 'Garaže',
  carport: 'Nadstrešnica',
  parking: 'Parkiralište',
  shed: 'Pomoćna zgrada',
  hut: 'Koliba',
  roof: 'Krovište',
  public: 'Javna zgrada',
  civic: 'Javna zgrada',
  government: 'Državna zgrada',
  train_station: 'Željeznička postaja',
  stadium: 'Stadion',
  sports_hall: 'Sportska dvorana',
  museum: 'Muzej',
  library: 'Knjižnica',
  supermarket: 'Supermarket',
  kiosk: 'Kiosk',
  restaurant: 'Restoran',
  cafe: 'Kafić',
};

function localizeBuildingType(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  if (!key || key === 'yes' || key === 'null') return null;
  return BUILDING_TYPE_HR[key] || key;
}

/**
 * Details / PDF / dijeljene analize: u „Kategorije” prikazuju se i informativni slojevi (isInformationOnly),
 * ali samo kada je kontekst relevantan (npr. poligon sadrži lokaciju pretrage).
 * Filtar po includeInTotals / isInformationOnly ostaje u filterCategoryMapForDisplay unutar komponente.
 */

const AssetDetails = ({ 
  selectedAddress, 
  selectedLocation,
  selectedAddressDetails = null,
  genericMarkers,
  genericTypedMarkers,
  configPolygons = [],
  /**
   * GeoJSON tlocrta zgrade koju analiza opisuje, ili null kad je predmet
   * analize gola adresa. Ide u ocjenu: backend njime računa sadržavanje zone
   * preklapanjem ≥ 50 % umjesto točkom, pa klik uz rub zgrade ne padne u
   * susjednu zonu. Isti tlocrt koji `SearchBox.runLocationAnalysis` šalje na
   * `get-points` / `get-polygons`.
   */
  analysisBuildingGeometry = null,
  /**
   * Je li korisnik pokrenuo analizu („Pokreni analizu"). Ocjena se traži
   * TEK tada: `Score/for-location` sastavlja ulaz nad bazom (izokrona +
   * prostorni upit po sloju), pa bi ocjenjivanje na svaki odabir adrese
   * značilo pun prostorni posao za svaku pretragu koju korisnik samo
   * pogleda.
   */
  analysisStarted = false,
  contours = [],
  showPedestrianContours = true,
  showCarContours = true,
  onPedestrianContourToggle = null,
  onCarContourToggle = null,
  showCarRoutes = true,
  showPedestrianRoutes = true,
  isLoading = false,
  mapInstance = null,
  onItemClick = null,
  onCategoryVisibilityChange = null,
  onAddCommuteRoute = null,
  onRemoveCommuteRoute = null,
  onToggleCommuteRouteVisibility = null,
  assetMapRef = null,
  nearbyBuildingsCtx = null,
  onPickNearbyBuilding = null,
  onUseGeocodePointOnly = null,
  onDismissNearbyBuildings = null,
  onRunLocationAnalysis = null,
  /** WMS strategijska karta buke — dohvat iz panela detalja */
  zagrebSkbWmsInfo = null,
  onZagrebSkbWmsInfoChange = null,
  /** Osunčanost odabrana na karti; null kad kvačica nije uključena. */
  solarReport = null,
}) => {
  const { t } = useTranslation();
  // Add CSS animations
  React.useEffect(() => {
    const style = document.createElement('style');
    style.textContent = `
      @keyframes shine {
        0% { transform: translateX(-100%) translateY(-100%) rotate(45deg); }
        50% { transform: translateX(100%) translateY(100%) rotate(45deg); }
        100% { transform: translateX(-100%) translateY(-100%) rotate(45deg); }
      }
    `;
    document.head.appendChild(style);
    return () => document.head.removeChild(style);
  }, []);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [selectedItem, setSelectedItem] = useState(null);
  const [showFullScreenTable, setShowFullScreenTable] = useState(false);
  const [tableSortField, setTableSortField] = useState('name');
  const [tableSortDirection, setTableSortDirection] = useState('asc');
  const [tableFilter, setTableFilter] = useState('');
  
  // New state for category grouping and visibility toggles
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [categoryVisibility, setCategoryVisibility] = useState({});
  const [showAllCategories, setShowAllCategories] = useState(true);
  
  // New state for categories section
  const [expandedCategories, setExpandedCategories] = useState({});
  const [selectedCategoryItem, setSelectedCategoryItem] = useState(null);
  const [categoryMapVisibility, setCategoryMapVisibility] = useState({});
  /** Kratki vizualni pulse na kartici kad se uključi/isključi sloj na karti */
  const [categoryMapFlash, setCategoryMapFlash] = useState(null);
  const categoryFlashTimerRef = useRef(null);
  const [showOnlyClosest, setShowOnlyClosest] = useState(false);
  const [categorySearchFilter, setCategorySearchFilter] = useState('');
  const [sortCategoriesBy, setSortCategoriesBy] = useState('distance'); // 'distance', 'count', 'name'

  // Commute to work state
  const [jobAddressInput, setJobAddressInput] = useState('');
  const [commuteJobs, setCommuteJobs] = useState([]); // { id (=routeIdBase), label, lat, lon, carDistanceKm, carTimeMin, walkDistanceKm, walkTimeMin, hasCarRoute, hasWalkRoute }
  const [commuteLoading, setCommuteLoading] = useState(false);
  const [commuteError, setCommuteError] = useState(null);
  const [hiddenJobs, setHiddenJobs] = useState(new Set());
  const [jobSuggestions, setJobSuggestions] = useState([]);
  const [jobSearchLoading, setJobSearchLoading] = useState(false);
  const otpTimeSlots = OTP_TIME_SLOTS;
  const otpDayTypes = OTP_DAY_TYPES;
  // Property type the market-price section is computed for. €/m² for a flat and
  // for a house in the same neighbourhood are different markets, so a single
  // blended figure would be wrong for both.
  const [reportPropertyType, setReportPropertyType] = useState(DEFAULT_PROPERTY_TYPE);
  const [includeMapInPdf, setIncludeMapInPdf] = useState(true);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState(null);
  const [shareError, setShareError] = useState(null);
  const [compareA, setCompareA] = useState(null);
  const [compareB, setCompareB] = useState(null);
  const [compareC, setCompareC] = useState(null);
  const [scoresData, setScoresData] = useState({
    scores: [],
    totalLocationScore: null,
    scoreSource: 'api',
    percentileRank: null,
    primaryZoneKey: null,
    zonePercentiles: null,
    h3Index: null,
    scoringVersion: null,
    aiInsight: null,
  });
  const [expandedCommute, setExpandedCommute] = useState(false);
  const [expandedCompare, setExpandedCompare] = useState(false);
  const [expandedCategoriesSection, setExpandedCategoriesSection] = useState(false);
  /** Poruka ako klik na red ocjene ne nađe POI na karti */
  const [scoreMapLinkFeedback, setScoreMapLinkFeedback] = useState(null);
  const [categoryMetaById, setCategoryMetaById] = useState({});

  const isInfoOnlyFlag = (o) => o && (o.isInformationOnly === true || o.IsInformationOnly === true);

  const handleScoresCalculated = useCallback((data) => {
    const src = data?.scoreSource;
    setScoresData((prev) => {
      const newH3 = data?.h3Index ?? null;
      const keepAi =
        prev.aiInsight &&
        newH3 &&
        prev.aiInsight.h3Index === newH3;
      return {
        scores: data?.scores || [],
        totalLocationScore: data?.totalLocationScore ?? null,
        scoreSource: src === 'hex' || src === 'hybrid' ? src : 'api',
        percentileRank: data?.percentileRank ?? null,
        primaryZoneKey: data?.primaryZoneKey ?? null,
        zonePercentiles: data?.zonePercentiles ?? null,
        h3Index: newH3,
        scoringVersion: data?.scoringVersion ?? null,
        // Podrijetlo tlocrta — ide u snimku podijeljenog izvještaja
        // (`scoreCalc.footprint`), ne na ekran.
        scoreFootprint: data?.scoreFootprint ?? null,
        aiInsight: keepAi ? prev.aiInsight : null,
      };
    });
  }, []);

  const handleAiInsightCalculated = useCallback((insight) => {
    if (!insight?.text) return;
    setScoresData((prev) => ({ ...prev, aiInsight: insight }));
  }, []);

  // Coverage po konfiguracijama: svaka konfiguracija (tablica) s radius analizom i izračunatim postotkom zasebno
  /* Pokrivenost po sloju — izračun je u `utils/polygonCoverage`, jer ga zove i
     kupčeva `/analiza` (PLAN-analiza-v4, BLOK C3). Ranije je bio ovdje, pa ga
     kupčeva stranica nije mogla pozvati i sekcija 1.4 joj je bila prazna. */
  const coverageByConfiguration = useMemo(
    () => buildCoverageByConfiguration(configPolygons, categoryMetaById),
    [configPolygons, categoryMetaById]
  );

  const locationNotesByEntity = useMemo(() => {
    const seen = new Set();
    const raw = [];

    // Point entities (generic + typed)
    [...(genericMarkers || []), ...(genericTypedMarkers || [])].forEach((group) => {
      if (!Array.isArray(group)) return;
      group.forEach((item) => {
        if (item?.includeInTotals === false && !isInfoOnlyFlag(item)) return;
        if (!item?.locationNote) return;
        const tableName = item.tableName || 'Unknown table';
        const categoryName = item.categoryName || 'Ostalo';
        const key = `${tableName}-${categoryName}-${item.locationNote}`;
        if (seen.has(key)) return;
        seen.add(key);
        raw.push({
          key,
          // Naziv sloja iz konfiguracije → meta kategorije → čitljiv tehnički naziv.
          displayName: locationNoteLabel(item, categoryMetaById),
          note: item.locationNote
        });
      });
    });

    // Polygon entities
    (configPolygons || []).forEach((p) => {
      if (p.includeInTotals === false && !isInfoOnlyFlag(p)) return;
      if (!p.locationNote) return;
      const tableName = p.tableName || 'Nepoznato';
      const categoryName = p.categoryName || 'Ostalo';
      const key = `${tableName}-${categoryName}-${p.locationNote}`;
      if (seen.has(key)) return;
      seen.add(key);
      raw.push({
        key,
        displayName: locationNoteLabel(p, categoryMetaById),
        note: p.locationNote
      });
    });

    // ── Obogaćivanje kao u izvještaju (detailsDocxGenerator) ────────────────
    // Naselje: umjesto N trivijalnih "Lokacija pripada naselju" bilješki jedna
    // s imenom iz settlements poligona koji sadrži lokaciju.
    const settlementPolygon = findSettlementPolygon(configPolygons, selectedLocation);
    const settlementName = settlementPolygon?.columnValues?.[0] || '';

    const crime = extractCrimeFromPoliceAreas(configPolygons);
    const quake = extractEarthquakeIntensity(configPolygons, selectedLocation);

    const ADMIN_RE = /^(lokacija\s+)?pripada\s+naselju/i;
    const CRIME_RE = /^stopa\s+kriminala/i;
    const QUAKE_RE = /intenzitet.{0,12}potresa/i;

    const out = [];
    let adminDisplayName = null;
    let hasCrimeNote = false;

    raw.forEach(({ key, displayName, note }) => {
      const text = String(note || '').trim();

      if (ADMIN_RE.test(text)) {
        if (!adminDisplayName) adminDisplayName = displayName;
        return; // zamijenjeno jednom bilješkom s imenom naselja
      }

      if (CRIME_RE.test(text)) {
        hasCrimeNote = true;
        if (crime) {
          const pu = crime.puName ? ` (${crime.puName})` : '';
          out.push({
            key: `crime-${key}`,
            displayName,
            note: `Stopa kriminala na području${pu}: ${crime.rate}`,
          });
        } else if (!text || text.endsWith(':')) {
          return; // bez vrijednosti nema što pokazati
        } else {
          out.push({ key, displayName, note });
        }
        return;
      }

      if (QUAKE_RE.test(text)) {
        if (quake) {
          let enriched = `Najveći intenzitet potresa: ${quake.intenzitet}`;
          if (quake.podkategorija) enriched += ` · ${quake.podkategorija}`;
          out.push({ key: `quake-${key}`, displayName, note: enriched });
        } else if (!text || text.endsWith(':') || !text.replace(/^(najve\S*\s+)?intenzitet\S*\s+potresa\s*:?/i, '').trim()) {
          /* Sam naziv sloja („Najveći intenzitet potresa") bez vrijednosti
             — takav redak čita se kao da podatak fali. Intenzitet može biti
             rimski broj (VII), pa se ne traži znamenka nego bilo kakav ostatak. */
          return;
        } else {
          out.push({ key, displayName, note });
        }
        return;
      }

      if (!text) return;
      out.push({ key, displayName, note });
    });

    if (settlementName) {
      out.unshift({
        key: 'settlement-name',
        displayName: adminDisplayName || 'Administrativne jedinice',
        note: `Lokacija pripada naselju ${settlementName}`,
      });
    }

    const result = out.sort((a, b) => a.displayName.localeCompare(b.displayName));
    result.hasUnverifiedCrimeNote = Boolean(hasCrimeNote && crime && !crime.unitVerified);
    return result;
  }, [configPolygons, genericMarkers, genericTypedMarkers, categoryMetaById, selectedLocation]);

  useEffect(() => {
    setCommuteJobs([]);
    setHiddenJobs(new Set());
    setCommuteLoading(false);
    setCommuteError(null);
    setJobAddressInput('');
    setJobSuggestions([]);
    setJobSearchLoading(false);
    setScoresData({
      scores: [],
      totalLocationScore: null,
      scoreSource: 'api',
      percentileRank: null,
      primaryZoneKey: null,
      zonePercentiles: null,
      h3Index: null,
    });
    setShareUrl(null);
    setShareError(null);
    setScoreMapLinkFeedback(null);
  }, [selectedLocation]);

  useEffect(() => {
    if (!scoreMapLinkFeedback) return undefined;
    const t = setTimeout(() => setScoreMapLinkFeedback(null), 4500);
    return () => clearTimeout(t);
  }, [scoreMapLinkFeedback]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ConfigService = (await import('../services/ConfigurationManagerService')).default;
        const svc = new ConfigService();
        const { categories } = await svc.getAllConfigurations();
        if (cancelled || !Array.isArray(categories)) return;
        const map = {};
        categories.forEach((c) => {
          const id = c.Id ?? c.id;
          if (id != null) map[id] = c;
        });
        setCategoryMetaById(map);
      } catch {
        /* ignore — UI falls back to unfiltered */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const buildCompareSnapshot = () => {
    if (!selectedLocation) {
      return null;
    }
    const categories = groupItemsByCategoryFilteredForDisplay();
    const topCategories = Object.entries(categories)
      .map(([category, items]) => ({
        category,
        count: items.length,
        closest: items.find((item) => item.isClosest)
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      address: selectedAddress,
      location: { lat: selectedLocation.lat, lon: selectedLocation.lon },
      totalItems,
      topCategories,
      commuteJobs: commuteJobs.map((job) => ({
        label: job.label,
        carDistanceKm: job.carDistanceKm,
        carTimeMin: job.carTimeMin,
        walkDistanceKm: job.walkDistanceKm,
        walkTimeMin: job.walkTimeMin,
        carTomTomSchedules: job.carTomTomSchedules || [],
        otpSchedules: job.otpSchedules || []
      }))
    };
  };

  const getDiffStyle = (value, best) => {
    if (value == null || best == null) {
      return { color: '#6b7280' };
    }
    if (value === best) {
      return { color: '#16a34a', fontWeight: 600 };
    }
    return { color: '#dc2626', fontWeight: 600 };
  };

  const formatDiff = (value, best) => {
    if (value == null || best == null) return '';
    const diff = value - best;
    if (diff === 0) return ` (${t('details.best')})`;
    const label = diff > 0 ? t('details.slower') : t('details.faster');
    return ` (${formatMinutes(Math.abs(diff))} ${label})`;
  };

  const getBestValue = (values) => {
    const filtered = values.filter((value) => value != null);
    if (filtered.length === 0) return null;
    return Math.min(...filtered);
  };

  const buildCategoryEntriesForExport = () => {
    // Exports (PDF/DOCX/Shared) want richer context than the on-screen list:
    // include ALL information-only items even when the searched location is not
    // inside the polygon, so the "Informativni slojevi" section can list every
    // configured layer and surface its columns/notes (with status flags
    // "Unutar zone" / "Izvan zone" derived from containsSearchedLocation).
    // Non-info layers keep the same includeInTotals filter as the UI.
    const raw = groupItemsByCategoryFiltered();
    const filtered = {};
    Object.entries(raw || {}).forEach(([key, items]) => {
      const kept = (items || []).filter((i) => {
        const infoOnly = i.isInformationOnly === true || i.IsInformationOnly === true;
        if (infoOnly) return true;
        return i.includeInTotals !== false;
      });
      if (kept.length > 0) filtered[key] = kept;
    });
    return enrichCategoryEntriesWithHexCounts(
      Object.entries(filtered)
        .map(([cat, items]) => ({ category: cat, count: items.length, items }))
        .sort((a, b) => b.count - a.count),
      scoresData
    );
  };

  /* Izvod datuma iz termina je sada u `utils/otpSchedules` — isti onaj koji
     rabi i kupčeva stranica. Ostaje omotač jer ga koristi i TomTom raspored
     ispod, kojemu treba `Date`, a ne `YYYY-MM-DD`. */
  const getDateForTimeAndDayType = (timeString, dayType) => dateForSlot(timeString, dayType);

  const fetchTomTomCarDurationMinutes = async (service, from, to, departAtIso) => {
    try {
      const response = await enqueueTomTom(() =>
        service.getTomTomCarRoute([from, to], departAtIso)
      );
      if (!response) {
        return null;
      }
      return typeof response.travelTimeMin === 'number' ? response.travelTimeMin : null;
    } catch {
      return null;
    }
  };
  
  // Helper functions for categories
  const toggleCategoryExpansion = (category) => {
    setExpandedCategories((prev) => {
      const willExpand = !prev[category];
      if (willExpand) {
        const categories = groupItemsByCategoryFilteredForDisplay();
        const catItems = categories[category];
        const rep = catItems?.find((i) => i.isClosest) || catItems?.[0];
        if (rep) {
          queueMicrotask(() => {
            setSelectedCategoryItem(rep);
            if (onItemClick) onItemClick(rep);
          });
        }
      }
      return { ...prev, [category]: willExpand };
    });
  };

  /** Klik na redak tablice kategorija: proširi karticu i fokusiraj najbližu stavku na karti. */
  const focusCategoryFromSummaryTable = (category) => {
    setExpandedCategories((prev) => ({ ...prev, [category]: true }));
    const catItems = groupItemsByCategoryFilteredForDisplay()[category];
    const rep = catItems?.find((i) => i.isClosest) || catItems?.[0];
    if (rep) {
      setSelectedCategoryItem(rep);
      if (onItemClick) onItemClick(rep);
    }
  };
  
  const handleCategoryItemClick = (item) => {
    setSelectedCategoryItem(item);
    if (onItemClick) {
      onItemClick(item);
    }
  };
  
  const toggleCategoryMapVisibility = (category) => {
    // If category is not set (undefined), default to true (visible), so toggle makes it false (hidden)
    const currentVisibility = categoryMapVisibility[category] !== false;
    const newVisibility = !currentVisibility;

    setCategoryMapVisibility(prev => ({
      ...prev,
      [category]: newVisibility
    }));

    if (categoryFlashTimerRef.current) {
      clearTimeout(categoryFlashTimerRef.current);
    }
    setCategoryMapFlash(category);
    categoryFlashTimerRef.current = setTimeout(() => setCategoryMapFlash(null), 680);

    // Notify parent component about visibility change
    if (onCategoryVisibilityChange) {
      onCategoryVisibilityChange(category, newVisibility);
    }
  };
  
  const toggleAllCategoriesVisibility = () => {
    const categories = groupItemsByCategoryFiltered();
    const allVisible = Object.keys(categories).every((cat) => categoryMapVisibility[cat] !== false);

    const newVisibility = {};
    Object.keys(categories).forEach((category) => {
      newVisibility[category] = !allVisible;
    });
    setCategoryMapVisibility(newVisibility);

    if (categoryFlashTimerRef.current) {
      clearTimeout(categoryFlashTimerRef.current);
    }
    setCategoryMapFlash('__bulk__');
    categoryFlashTimerRef.current = setTimeout(() => setCategoryMapFlash(null), 680);

    // Notify parent component about all visibility changes
    if (onCategoryVisibilityChange) {
      Object.keys(categories).forEach((category) => {
        onCategoryVisibilityChange(category, !allVisible);
      });
    }
  };
  
  const getCategoryStats = (category, items) => {
    const closest = items.find(item => item.isClosest);
    // Median distance to the 5 nearest, NOT the mean over every POI in radius.
    // The old mean was dominated by the search radius rather than by how close
    // things actually are: across a real 15-min report every category landed
    // between 560 and 790 m, so the column ranked nothing and told the reader
    // nothing. Taking the 5 nearest measures convenience, which is the question
    // the row is meant to answer, and it stays stable when a category has one
    // outlier far away.
    const avgDistance = (() => {
      const sorted = items
        .map((item) => item.distance)
        .filter((d) => typeof d === 'number' && Number.isFinite(d))
        .sort((a, b) => a - b)
        .slice(0, 5);
      if (sorted.length === 0) return 0;
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    })();
    const minDistance = Math.min(...items.map(item => item.distance));
    const maxDistance = Math.max(...items.map(item => item.distance));
    /** Broj za prikaz u „Br.“ — samo konfiguracije koje ulaze u zbroj; ostale su u listi ali bez broja */
    const countInTotals = items.filter((item) => item.includeInTotals !== false).length;

    return {
      closest,
      avgDistance,
      minDistance,
      maxDistance,
      totalItems: items.length,
      countInTotals,
    };
  };
  
  const getCategoryIcon = (category) => {
    const iconMap = {
      'Cultural and Historical Sites': '🏛️',
      'Laundry Services': '🧺',
      'Health & Medical': '🏥',
      'Outdoors & Parks': '🌳',
      'Recreational Facilities': '⚽',
      'Public Transportation': '🚉',
      'Natural Hazards': '⚠️',
      'Markets and Commercial Spaces': '🛒',
      'Religious and Cultural Sites': '⛪',
      'Parking and Charging': '🅿️',
      'Educational Institutions': '🎓',
      'Emergency Services': '🚨',
      'Recycling Services': '♻️',
      'ATMs and Banks': '🏦',
      'Personal Services': '💼',
      'Public Services': '🏛️',
      'Accommodation': '🏨',
      'Restaurants and Cafes': '🍽️',
      'Nightlife & Entertainment': '🎭',
      'Arts & Culture': '🎨',
      'Medical Services': '🏥',
      'Shops and Commercial Buildings': '🏪',
      'Parks and greenery': '🌳'
    };
    return iconMap[category] || '📍';
  };


  const addCommuteJobFromCoords = async (label, work) => {
    const home = { lat: selectedLocation.lat, lon: selectedLocation.lon };

    const ConfigService = (await import('../services/ConfigurationManagerService')).default;
    const service = new ConfigService();

    // 1) Get car route from TomTom (traffic-aware summary + geometry)
    const carRoute = await enqueueTomTom(() => service.getTomTomCarRoute([home, work]));
    const carDistanceKm = typeof carRoute?.distanceKm === 'number' ? carRoute.distanceKm : null;
    const carTimeMin = typeof carRoute?.travelTimeMin === 'number' ? carRoute.travelTimeMin : null;

    // 2) Get pedestrian route (optional)
    let walkRoute = null;
    let walkDistanceKm = null;
    let walkTimeMin = null;
    try {
      walkRoute = await service.getPedestrianRoute([home, work]);
      const walkSummary = walkRoute?.trip?.summary || {};
      walkDistanceKm = typeof walkSummary.length === 'number' ? walkSummary.length : null;
      walkTimeMin = typeof walkSummary.time === 'number' ? walkSummary.time / 60.0 : null;
    } catch {
      // Ignore pedestrian routing failure; car route is still useful
    }

    // 3) TomTom car predictions for weekday/weekend and configured time slots
    const tomTomGroupedSchedules = await Promise.all(
      otpDayTypes.map(async (dayType) => {
        const slots = await Promise.all(
          otpTimeSlots.map(async (time) => {
            const date = getDateForTimeAndDayType(time, dayType.key);
            const [toDurationMin, fromDurationMin] = await Promise.all([
              fetchTomTomCarDurationMinutes(service, home, work, date.toISOString()),
              fetchTomTomCarDurationMinutes(service, work, home, date.toISOString())
            ]);

            return {
              dayType: dayType.key,
              time,
              date: formatLocalDate(date),
              toDurationMin,
              fromDurationMin
            };
          })
        );
        return slots;
      })
    );
    const carTomTomSchedules = tomTomGroupedSchedules.flat();

    /* 4) Javni prijevoz po terminima — isti izračun koji rabi i kupčeva
          stranica. Mrežni poziv se PREDAJE, pa `utils/otpSchedules` ne zna ni
          za Keycloak ni za propusnicu; zna samo kako se čita OTP odgovor. */
    const otpSchedules = await buildOtpSchedules({
      home,
      work,
      planTrip: (vars) => service.getOtpTripPlan(vars),
    });

    // 5) Draw routes on the map if callback is provided
    const routeIdBase = Date.now();
    const hasCarRoute = Array.isArray(carRoute?.coordinates) && carRoute.coordinates.length > 0;
    const hasWalkRoute = !!(walkRoute?.trip?.legs && walkRoute.trip.legs.length > 0);
    let carRouteCoords = null;
    let walkRouteCoords = null;
    if (hasCarRoute) {
      carRouteCoords = carRoute.coordinates.map((point) => [point.lon, point.lat]);
      if (onAddCommuteRoute) {
        onAddCommuteRoute({
          id: `commute-car-${routeIdBase}`,
          sourceId: `commute-car-source-${routeIdBase}`,
          coordinates: carRouteCoords,
          type: 'car',
          color: '#dc3545'
        });
      }
    }
    if (hasWalkRoute) {
      walkRouteCoords = decodeValhallaShape(walkRoute.trip.legs[0].shape);
      if (onAddCommuteRoute) {
        onAddCommuteRoute({
          id: `commute-walk-${routeIdBase}`,
          sourceId: `commute-walk-source-${routeIdBase}`,
          coordinates: walkRouteCoords,
          type: 'pedestrian',
          color: '#28a745'
        });
      }
    }

    setCommuteJobs(prev => [
      ...prev,
      {
        id: routeIdBase,
        label,
        lat: work.lat,
        lon: work.lon,
        homeLat: home.lat,
        homeLon: home.lon,
        carDistanceKm,
        carTimeMin,
        walkDistanceKm,
        walkTimeMin,
        carTomTomSchedules,
        otpSchedules,
        hasCarRoute,
        hasWalkRoute,
        carRouteCoords,
        walkRouteCoords
      }
    ]);
  };

  const handleAddCommuteJob = async () => {
    if (!selectedLocation || !jobAddressInput.trim()) {
      return;
    }

    setCommuteLoading(true);
    setCommuteError(null);

    try {
      // 1) Geocode job address
      const ConfigService = (await import('../services/ConfigurationManagerService')).default;
      const service = new ConfigService();
      const coord = await service.forwardGeocode(jobAddressInput.trim());
      if (!coord || coord.lat == null || coord.lon == null) {
        throw new Error('Could not geocode job address');
      }

      const work = { lat: coord.lat, lon: coord.lon };
      await addCommuteJobFromCoords(jobAddressInput.trim(), work);
      setJobAddressInput('');
      setJobSuggestions([]);
    } catch (err) {
      console.error('Error calculating commute:', err);
      setCommuteError(err.message || 'Failed to calculate commute');
    } finally {
      setCommuteLoading(false);
    }
  };

  const handleJobSearchSuggestions = async () => {
    const query = jobAddressInput.trim();
    if (!query) {
      setJobSuggestions([]);
      return;
    }

    setJobSearchLoading(true);
    setCommuteError(null);
    setJobSuggestions([]);

    try {
      const response = await fetch(
        `${API_BASE_URL}/Geocoding/raw-forward?q=${encodeURIComponent(query)}&format=json&countrycodes=hr`
      );
      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }
      const payload = await response.json();
      const { results, error: upstreamError } = normalizeGeocodingResponse(payload);
      if (upstreamError) {
        setCommuteError(upstreamError);
        setJobSuggestions([]);
        return;
      }
      if (results.length === 0) {
        setJobSuggestions([{ display_name: t('common.noResults'), isNoResults: true }]);
      } else {
        setJobSuggestions(results);
      }
    } catch (err) {
      console.error('Error fetching job address suggestions:', err);
      setCommuteError(err.message || 'Failed to fetch address suggestions');
    } finally {
      setJobSearchLoading(false);
    }
  };

  const handleJobSuggestionClick = async (suggestion) => {
    if (suggestion.isNoResults || !suggestion.lat || !suggestion.lon) {
      return;
    }

    const lat = parseFloat(suggestion.lat);
    const lon = parseFloat(suggestion.lon);
    if (isNaN(lat) || isNaN(lon)) {
      setCommuteError('Invalid coordinates for suggestion');
      return;
    }

    setJobAddressInput(suggestion.display_name);
    setJobSuggestions([]);

    // Directly add commute job using the suggested coordinates
    if (!selectedLocation) {
      return;
    }

    setCommuteLoading(true);
    try {
      await addCommuteJobFromCoords(suggestion.display_name, { lat, lon });
    } catch (err) {
      console.error('Error calculating commute from suggestion:', err);
      setCommuteError(err.message || 'Failed to calculate commute');
    } finally {
      setCommuteLoading(false);
    }
  };

  const configFriendlyLabel = (it) =>
    (it && String(it.userFriendlyName ?? it.UserFriendlyName ?? '').trim()) || '';

  /** Konfigurirani atributi: jedan red po paru, oblik „atribut : vrijednost”. */
  const renderItemAttributeRows = (item, opts = {}) => {
    const variant = opts.variant ?? 'item';
    const pairs = getConfigurableColumnPairs(item);
    if (!pairs.length) return null;
    return (
      <div
        style={{
          marginTop: variant === 'category' ? 0 : '8px',
          paddingTop: variant === 'category' ? 0 : '8px',
          borderTop: variant === 'category' ? 'none' : '1px solid #f3f4f6',
          width: '100%',
        }}
      >
        {pairs.map((row, i) => (
          <div
            key={`${row.name}-${i}`}
            style={{
              fontSize: '0.75rem',
              marginBottom: '4px',
              lineHeight: 1.35,
              wordBreak: 'break-word',
            }}
          >
            <span style={{ color: '#6b7280' }}>{row.name}</span>
            <span style={{ color: '#9ca3af' }}>: </span>
            <span style={{ color: '#111827' }}>{row.value}</span>
          </div>
        ))}
      </div>
    );
  };

  const getItemColumnNames = (item) =>
    item.columnNames || item.ColumnNames || [];
  const getItemColumnValues = (item) =>
    item.columnValues || item.ColumnValues;

  // Function to extract item name from columnValues and columnNames
  const getItemName = (item) => {
    const pairs = getConfigurableColumnPairs(item);
    if (pairs.length > 0) {
      const nameHints = ['name', 'title', 'label', 'description', 'address', 'street', 'naziv'];
      for (const p of pairs) {
        const ln = p.name.toLowerCase();
        if (nameHints.some((h) => ln.includes(h)) && p.value && p.value !== '—') {
          return p.value;
        }
      }
      const first = pairs.find((p) => p.value && p.value !== '—');
      if (first) return first.value;
    }

    const cvals = getItemColumnValues(item);
    const cnames = getItemColumnNames(item);
    if (!cvals || !cnames || cvals.length === 0) {
      return 'Nepoznata stavka';
    }

    const nameFields = ['name', 'title', 'label', 'description', 'address', 'street'];

    for (let i = 0; i < cnames.length; i++) {
      const columnName = String(cnames[i]).toLowerCase();
      if (nameFields.some((field) => columnName.includes(field))) {
        const value = cvals[i];
        if (value && String(value).trim() !== '') {
          return value;
        }
      }
    }

    for (let i = 0; i < cvals.length; i++) {
      const value = cvals[i];
      if (value != null && String(value).trim() !== '') {
        return value;
      }
    }

    return 'Nepoznata stavka';
  };

  // Function to extract category from item data
  const getItemCategory = (item) => {
    const cid = item?.categoryId ?? item?.CategoryId;
    const fromMeta = getCategoryLabelFromMeta(categoryMetaById, cid);
    if (fromMeta) return fromMeta;
    if (item?.categoryName && String(item.categoryName).trim() !== '') {
      return item.categoryName;
    }
    const cvals = getItemColumnValues(item);
    const cnames = getItemColumnNames(item);
    if (!cvals || !cnames || cvals.length === 0) {
      return 'Ostalo';
    }

    // Look for category fields
    const categoryFields = ['category', 'type', 'class', 'group', 'classification'];
    
    for (let i = 0; i < cnames.length; i++) {
      const columnName = String(cnames[i]).toLowerCase();
      if (categoryFields.some(field => columnName.includes(field))) {
        const value = cvals[i];
        if (value != null && String(value).trim() !== '') {
          return value;
        }
      }
    }

    // If no category field found, try to infer from table name
    if (item.tableName) {
      const tableName = item.tableName.toLowerCase();
      if (tableName.includes('restaurant') || tableName.includes('food')) return 'Prehrana i ugostiteljstvo';
      if (tableName.includes('school') || tableName.includes('education')) return 'Obrazovanje';
      if (tableName.includes('hospital') || tableName.includes('health')) return 'Zdravstvo';
      if (tableName.includes('shop') || tableName.includes('store')) return 'Trgovina';
      if (tableName.includes('bank') || tableName.includes('finance')) return 'Financijske usluge';
      if (tableName.includes('gas') || tableName.includes('fuel')) return 'Promet';
      if (tableName.includes('hotel') || tableName.includes('accommodation')) return 'Smještaj';
      if (tableName.includes('park') || tableName.includes('recreation')) return 'Rekreacija';
      if (tableName.includes('museum') || tableName.includes('culture')) return 'Kultura';
      if (tableName.includes('church') || tableName.includes('religious')) return 'Vjerski objekti';
      if (tableName.includes('library') || tableName.includes('books')) return 'Obrazovanje';
      if (tableName.includes('post') || tableName.includes('mail')) return 'Usluge';
      if (tableName.includes('police') || tableName.includes('security')) return 'Javna sigurnost';
      if (tableName.includes('fire') || tableName.includes('emergency')) return 'Javna sigurnost';
    }

    return 'Općenito';
  };

  // Function to toggle category visibility
  const toggleCategoryVisibility = (category) => {
    setCategoryVisibility(prev => ({
      ...prev,
      [category]: !prev[category]
    }));
  };

  // Function to toggle all categories
  const toggleAllCategories = () => {
    setShowAllCategories(!showAllCategories);
    if (!showAllCategories) {
      // Show all categories
      setCategoryVisibility({});
    } else {
      // Hide all categories
      const allCategories = new Set();
      // Get all categories from the data
      const { groupedItemsByCategory } = groupItemsByType();
      Object.keys(groupedItemsByCategory).forEach(category => {
        allCategories.add(category);
      });
      const hiddenState = {};
      allCategories.forEach(category => {
        hiddenState[category] = false;
      });
      setCategoryVisibility(hiddenState);
    }
  };


  // Function to toggle group expansion
  const toggleGroup = (groupName) => {
    setExpandedGroups(prev => ({
      ...prev,
      [groupName]: !prev[groupName]
    }));
  };

  // Function to handle item selection
  const handleItemSelect = (item) => {
    setSelectedItem(item);
    if (onItemClick) {
      onItemClick(item);
    }
  };

  // Function to handle table sorting
  const handleTableSort = (field) => {
    if (tableSortField === field) {
      setTableSortDirection(tableSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setTableSortField(field);
      setTableSortDirection('asc');
    }
  };

  // Function to get sorted and filtered items for table
  const getTableItems = () => {
    let items = allItems.filter((item) => item.includeInTotals !== false);
    
    // Apply filter
    if (tableFilter) {
      items = items.filter(item => 
        getItemName(item).toLowerCase().includes(tableFilter.toLowerCase()) ||
        item.type.toLowerCase().includes(tableFilter.toLowerCase())
      );
    }
    
    // Apply sorting
    items.sort((a, b) => {
      let aValue, bValue;
      
      switch (tableSortField) {
        case 'name':
          aValue = getItemName(a).toLowerCase();
          bValue = getItemName(b).toLowerCase();
          break;
        case 'type':
          aValue = a.type.toLowerCase();
          bValue = b.type.toLowerCase();
          break;
        case 'distance':
          aValue = a.distance || 0;
          bValue = b.distance || 0;
          break;
        default:
          aValue = getItemName(a).toLowerCase();
          bValue = getItemName(b).toLowerCase();
      }
      
      if (aValue < bValue) return tableSortDirection === 'asc' ? -1 : 1;
      if (aValue > bValue) return tableSortDirection === 'asc' ? 1 : -1;
      return 0;
    });
    
    return items;
  };
  // Calculate distance between two points using Haversine formula
  /* Formula je u `utils/geoDistance` jer je zove i kupčeva `/analiza`
     (PLAN-analiza-v4, BLOK C5). Ovdje ostaje samo ime pod kojim je u ovoj
     komponenti već korištena na desetak mjesta. */
  const calculateDistance = haversineKm;

  /** Za informativne poligone: je li odabrana lokacija unutar prstena (ako backend ne pošalje flag). */
  const polygonContainsSelectedLocation = (item) => {
    if (!selectedLocation || selectedLocation.lat == null || selectedLocation.lon == null) return false;
    const ring = item.coordinates;
    if (!Array.isArray(ring) || ring.length < 3) return false;
    return isPointInPolygonRing(ring, Number(selectedLocation.lon), Number(selectedLocation.lat));
  };

  /**
   * U „Kategorije” / PDF: obični slojevi samo ako su u zbroju; informativni samo u relevantnom kontekstu
   * (poligon mora sadržavati lokaciju; točka ako nije eksplicitno isključena).
   */
  const filterCategoryMapForDisplay = (categoriesMap) => {
    const out = {};
    Object.entries(categoriesMap || {}).forEach(([k, items]) => {
      const f = (items || []).filter((i) => {
        const infoOnly = i.isInformationOnly === true || i.IsInformationOnly === true;
        if (!infoOnly) {
          return i.includeInTotals !== false;
        }
        if (i.type === 'polygon') {
          if (i.containsSearchedLocation === false || i.ContainsSearchedLocation === false) return false;
          if (i.containsSearchedLocation === true || i.ContainsSearchedLocation === true) return true;
          return polygonContainsSelectedLocation(i);
        }
        if (i.type === 'point') {
          if (i.containsSearchedLocation === false || i.ContainsSearchedLocation === false) return false;
          return true;
        }
        return i.includeInTotals !== false;
      });
      if (f.length) out[k] = f;
    });
    return out;
  };

  // Group items by category with distance calculation and closest item identification
  const groupItemsByCategory = () => {
    const categories = {};
    
    // Process all markers and group by category (uključujući includeInTotals=false — prikaz lokacija, broj samo za one u zbroju)
    [...(genericMarkers || []), ...(genericTypedMarkers || [])].forEach(markerGroup => {
      if (Array.isArray(markerGroup)) {
        markerGroup.forEach(item => {
          const category = getItemCategory(item) || item.categoryName || 'Ostalo';
          const distance = selectedLocation ? 
            calculateDistance(
              selectedLocation.lat, 
              selectedLocation.lon, 
              item.reprojectedY, 
              item.reprojectedX
            ) : 0;
          
          if (!categories[category]) {
            categories[category] = [];
          }
          
          categories[category].push({
            ...item,
            /* `type` NIŽE označava geometriju ('point' / 'polygon'), a s
               backenda pod istim imenom stiže fclass (`PointGenericConfigTypedModel.Type`,
               koji se serijalizira u `type`). Prepisivanjem se fclass gubio —
               pa je `classifyEduItem` za svaku točku iz `POI_fresh` vraćao
               null i razvrstavanje je padalo na pogađanje po NAZIVU, što je
               upravo ono što njegova specifikacija zabranjuje („BUKOVAC" je
               vrtić bez ijedne ključne riječi u imenu).
               Spašava se pod `fclass`, koji klasifikator čita prvi. */
            fclass: item.fclass ?? item.type ?? null,
            distance: distance,
            type: 'point',
            includeInTotals: item.includeInTotals !== false,
            containsSearchedLocation:
              item.containsSearchedLocation ?? item.ContainsSearchedLocation ?? true,
          });
        });
      }
    });
    
    // Process polygons (uključujući includeInTotals=false).
    // Skip noteOnly entries — they have no geometry and only carry a locationNote
    // which is already shown via the category header or locationNote UI.
    (configPolygons || []).forEach(polygon => {
      if (polygon.noteOnly === true) return;
      const category = getItemCategory(polygon) || polygon.categoryName || 'Ostalo';

      // Calculate distance from polygon centroid (average of all ring vertices,
      // much more accurate than using just the first vertex).
      let distance = 0;
      let centerLon = null;
      let centerLat = null;

      if (selectedLocation && polygon.coordinates && polygon.coordinates.length > 0) {
        const ring = polygon.coordinates;
        let sumLon = 0, sumLat = 0, count = 0;
        for (let ci = 0; ci < ring.length; ci++) {
          const c = ring[ci];
          if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
            sumLon += c[0];
            sumLat += c[1];
            count++;
          }
        }
        if (count > 0) {
          centerLon = sumLon / count;
          centerLat = sumLat / count;
          distance = calculateDistance(
            selectedLocation.lat,
            selectedLocation.lon,
            centerLat,
            centerLon
          );
        }
      }
      
      if (!categories[category]) {
        categories[category] = [];
      }

      let containsSearchedLocation =
        polygon.containsSearchedLocation ?? polygon.ContainsSearchedLocation;
      if (containsSearchedLocation == null && selectedLocation && polygon.coordinates?.length >= 3) {
        containsSearchedLocation = isPointInPolygonRing(
          polygon.coordinates,
          Number(selectedLocation.lon),
          Number(selectedLocation.lat)
        );
      }
      const fallbackName = getPolygonItemTitle(polygon);

      categories[category].push({
        ...polygon,
        distance: distance,
        type: 'polygon', // Mark as polygon
        containsSearchedLocation,
        name: fallbackName,
        reprojectedX: centerLon,
        reprojectedY: centerLat,
        includeInTotals: polygon.includeInTotals !== false,
      });
    });
    
    // Sort items within each category by distance and find closest
    Object.keys(categories).forEach(category => {
      categories[category].sort((a, b) => a.distance - b.distance);
      categories[category].forEach((item, index) => {
        item.isClosest = index === 0; // First item (closest) is marked
      });
    });
    
    return categories;
  };

  /** Kategorije negativnog utjecaja izvan NegativeImpactMaxDistanceKm — izostavi iz UI / izvještaja (usklađeno s calculate-science). */
  const groupItemsByCategoryFiltered = () =>
    filterNegativeCategoriesBeyondRadius(groupItemsByCategory(), categoryMetaById);

  /** Isto kao gore, ali bez stavki koje ne smiju u prikaz (includeInTotals / informativni kontekst). */
  const groupItemsByCategoryFilteredForDisplay = () =>
    filterCategoryMapForDisplay(groupItemsByCategoryFiltered());

  /** Klik na kategoriju u bloku ocjena → otvori „Kategorije”, uključi sloj na karti, leti na najbliži entitet */
  const handleNavigateFromScoreCategory = (scoreCategory) => {
    const cid = scoreCategory?.categoryId ?? scoreCategory?.CategoryId;
    const cname = (scoreCategory?.categoryName ?? scoreCategory?.CategoryName ?? '').trim();
    const categories = groupItemsByCategoryFilteredForDisplay();
    let matchedKey = null;
    let matchedItems = [];

    for (const [catKey, items] of Object.entries(categories)) {
      if (!items?.length) continue;
      if (cid != null && cid !== '') {
        const byId = items.filter(
          (i) => i.categoryId != null && Number(i.categoryId) === Number(cid)
        );
        if (byId.length > 0) {
          matchedKey = catKey;
          matchedItems = byId;
          break;
        }
      }
    }

    if (matchedItems.length === 0 && cname) {
      for (const [catKey, items] of Object.entries(categories)) {
        if (catKey === cname && items?.length) {
          matchedKey = catKey;
          matchedItems = [...items];
          break;
        }
      }
    }

    if (matchedItems.length === 0) {
      setScoreMapLinkFeedback(
        t(
          'scoreResults.noMapEntitiesForCategory',
          'Nema učitanih lokacija za ovu kategoriju. Pokreni analizu lokacije (pretraga / karta) da se učitaju točke i poligoni.'
        )
      );
      return;
    }

    setScoreMapLinkFeedback(null);
    setExpandedCategoriesSection(true);
    setExpandedCategories((prev) => ({ ...prev, [matchedKey]: true }));
    setCategoryMapVisibility((prev) => ({
      ...prev,
      [matchedKey]: true,
    }));
    if (onCategoryVisibilityChange) {
      onCategoryVisibilityChange(matchedKey, true);
    }

    const sorted = [...matchedItems].sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
    handleCategoryItemClick(sorted[0]);
  };

  useEffect(() => {
    if (!assetMapRef?.current || Object.keys(categoryMetaById).length === 0) return;
    const full = groupItemsByCategory();
    const filtered = filterNegativeCategoriesBeyondRadius(full, categoryMetaById);
    const visible = new Set(Object.keys(filtered));
    Object.keys(full).forEach((catName) => {
      assetMapRef.current.setCategoryVisibility(catName, visible.has(catName));
    });
  }, [
    categoryMetaById,
    selectedLocation,
    genericMarkers,
    genericTypedMarkers,
    configPolygons,
    assetMapRef,
    mapInstance,
  ]);

  // Calculate total items from all marker types and polygons (skip includeInTotals=false)
  const calculateTotalItems = () => {
    let total = 0;
    if (genericMarkers && genericMarkers.length > 0) {
      genericMarkers.forEach(markerType => {
        if (Array.isArray(markerType)) {
          total += markerType.filter(i => i.includeInTotals !== false).length;
        }
      });
    }
    if (genericTypedMarkers && genericTypedMarkers.length > 0) {
      genericTypedMarkers.forEach(markerType => {
        if (Array.isArray(markerType)) {
          total += markerType.filter(i => i.includeInTotals !== false).length;
        }
      });
    }
    total += (configPolygons || []).filter(p => p.includeInTotals !== false && p.noteOnly !== true).length;
    return total;
  };

  // Group items by table name for display and find closest item (skip includeInTotals=false)
  const groupItemsByType = () => {
    const groupedItems = {};
    const itemsByGroup = {};
    const groupedItemsByCategory = {};
    let allItems = [];
    
    // Process generic markers (sve stavke u listi; u groupedItems broj samo za includeInTotals)
    if (genericMarkers && genericMarkers.length > 0) {
      genericMarkers.forEach((markerType, typeIndex) => {
        if (Array.isArray(markerType)) {
          markerType.forEach(item => {
            const category = item.categoryName || getItemCategory(item);
            const itemType = item.categoryName || getItemCategory(item);
            if (item.includeInTotals !== false) {
              groupedItems[itemType] = (groupedItems[itemType] || 0) + 1;
            }
            
            // Store items by group for expansion
            if (!itemsByGroup[itemType]) {
              itemsByGroup[itemType] = [];
            }
            
            // Store items by category
            if (!groupedItemsByCategory[category]) {
              groupedItemsByCategory[category] = {};
            }
            if (!groupedItemsByCategory[category][itemType]) {
              groupedItemsByCategory[category][itemType] = [];
            }
            
            const itemWithDistance = {
              ...item,
              type: itemType,
              category: category,
              includeInTotals: item.includeInTotals !== false,
              distance: selectedLocation ? 
                calculateDistance(
                  selectedLocation.lat, 
                  selectedLocation.lon, 
                  item.reprojectedY, 
                  item.reprojectedX
                ) : null
            };
            
            itemsByGroup[itemType].push(itemWithDistance);
            groupedItemsByCategory[category][itemType].push(itemWithDistance);
            allItems.push(itemWithDistance);
          });
        }
      });
    }
    
    // Process typed markers
    if (genericTypedMarkers && genericTypedMarkers.length > 0) {
      genericTypedMarkers.forEach((markerType, typeIndex) => {
        if (Array.isArray(markerType)) {
          markerType.forEach(item => {
            const catLabel = getItemCategory(item) || item.categoryName;
            const typeLabel = item.type ? `${catLabel} (${item.type})` : catLabel;
            const category = catLabel;
            if (item.includeInTotals !== false) {
              groupedItems[typeLabel] = (groupedItems[typeLabel] || 0) + 1;
            }
            
            // Store items by group for expansion
            if (!itemsByGroup[typeLabel]) {
              itemsByGroup[typeLabel] = [];
            }
            
            // Store items by category
            if (!groupedItemsByCategory[category]) {
              groupedItemsByCategory[category] = {};
            }
            if (!groupedItemsByCategory[category][typeLabel]) {
              groupedItemsByCategory[category][typeLabel] = [];
            }
            
            const itemWithDistance = {
              ...item,
              type: typeLabel,
              category: category,
              includeInTotals: item.includeInTotals !== false,
              distance: selectedLocation ? 
                calculateDistance(
                  selectedLocation.lat, 
                  selectedLocation.lon, 
                  item.reprojectedY, 
                  item.reprojectedX
                ) : null
            };
            
            itemsByGroup[typeLabel].push(itemWithDistance);
            groupedItemsByCategory[category][typeLabel].push(itemWithDistance);
            allItems.push(itemWithDistance);
          });
        }
      });
    }
    
    return { groupedItems, allItems, itemsByGroup, groupedItemsByCategory };
  };

  const totalItems = calculateTotalItems();
  const { groupedItems, allItems, itemsByGroup, groupedItemsByCategory } = groupItemsByType();

  // PDF/DOCX export lives in useReportGeneration (hooks/) + buildReportContext
  // (utils/). Both formats share one model + one arg bag, so the two ~55-line
  // handlers that used to live here are gone. `inputs` is rebuilt every render;
  // the hook's handlers read it by closure, so they always see fresh state.
  const report = useReportGeneration({
    selectedLocation,
    selectedAddress,
    selectedAddressDetails,
    configPolygons,
    scoresData,
    coverageByConfiguration,
    locationNotesByEntity,
    commuteJobs,
    groupItemsByCategory: groupItemsByCategoryFilteredForDisplay,
    totalItems,
    contours,
    zagrebSkbWmsInfo,
    categoryMetaById,
    reportPropertyType,
    compareA,
    compareB,
    compareC,
    mapInstance,
    showPedestrianContours,
    showCarContours,
    includeMapInPdf,
    t,
    buildCategoryEntries: buildCategoryEntriesForExport,
    solarReport,
    // Tlocrt odabrane zgrade — Word ga crta na satelitu u 1.1.
    buildingGeometry: analysisBuildingGeometry,
  });
  /** Ocjene koje ulaze u zbroj — za dijeljenje / prikaz (bez includeInTotals=false). */
  const scoresIncludedInTotals = useMemo(
    () =>
      (scoresData.scores || [])
        .filter((s) => s.includeInTotals !== false)
        .map((s) => enrichScoreWithCategoryMeta(s, categoryMetaById)),
    [scoresData.scores, categoryMetaById]
  );
  /** Sekcija kategorija: ima smisla ako ima bilo kojih POI na karti, ne samo onih u zbroju */
  const hasData = totalItems > 0 || allItems.length > 0;

  const shareReport = async () => {
    if (!selectedLocation || !selectedAddress) return;
    setShareLoading(true);
    setShareUrl(null);
    setShareError(null);
    try {
      const token = window.keycloak?.token || '';
      let snapshot;
      // Auto-fetch noise data for Zagreb locations if not already loaded (report-only, no UI sync)
      const noiseInfoForShare = await ensureNoiseDataForReport(zagrebSkbWmsInfo, selectedLocation?.lat, selectedLocation?.lon);
      let closestServices = null;
      try {
        closestServices = await fetchClosestServices({
          latitude: selectedLocation.lat,
          longitude: selectedLocation.lon,
          token,
        });
      } catch (servicesErr) {
        console.warn('Closest services fetch failed, omitting from shared report', servicesErr);
      }

      /* 3D scena za web izvještaj — tlocrti se ZAMRZAVAJU sada, ne dohvaćaju
         pri gledanju. Podijeljeni link mora izgledati isto i za pola godine, a
         Overpass zna biti spor ili nedostupan. Ako padne, scena je null i
         sekcija jednostavno izostane; dijeljenje se zbog toga ne prekida.

         Radijus je isti kao na karti (SolarLayer), pa čitatelj vidi isti
         obuhvat koji je autor imao pred sobom. */
      let scene = null;
      try {
        const sceneRadiusM = 250;
        const { buildings: osmBuildings, source: sceneSourceKey } = await fetchBuildingsForScene({
          lat: selectedLocation.lat,
          lon: selectedLocation.lon,
          radiusM: sceneRadiusM,
          fetchFromDb: fetchInternalBuildingHeights,
        });
        /* Koju zgradu istaknuti.
           Prvi izbor je ona iz osunčanosti — tako se dvije sekcije izvještaja
           odnose na isti objekt, ne na dva različita. Ali osunčanost je
           neobavezna: bez nje bi nijedna zgrada ne bila narančasta i čitatelj
           ne bi znao koja je predmet. Rezerva je zgrada u kojoj lokacija
           doslovno stoji. */
        const subjectId =
          solarReport?.building?.osmId ??
          findBuildingAtPoint(osmBuildings, selectedLocation.lon, selectedLocation.lat)?.id ??
          null;

        scene = buildSceneSnapshot({
          buildings: osmBuildings,
          anchor: { lat: selectedLocation.lat, lon: selectedLocation.lon },
          radiusM: sceneRadiusM,
          subjectBuildingId: subjectId,
          // Zamrzava se i IZVOR, ne samo brojke: napomena ispod karte tvrdi
          // odakle su visine, a ta tvrdnja putuje s dokumentom.
          source: sceneSourceKey,
        });
      } catch (sceneErr) {
        console.warn('3D scena nije spremljena (ni baza ni Overpass), izvještaj ide bez nje', sceneErr);
      }
      try {
        const enrichedScoresData = {
          ...scoresData,
          scores: (scoresData.scores || []).map((s) =>
            enrichScoreWithCategoryMeta(s, categoryMetaById)
          ),
        };
        // One model, three outputs. `buildReportModel` resolves the market
        // context (settlement → gradska četvrt → šire područje, per the
        // configured MarketPriceLevels chain) and then builds the snapshot.
        // The DOCX and PDF call the very same function, which is what stops
        // the three documents quoting three different prices for one address.
        snapshot = await buildReportModel({
          selectedLocation,
          selectedAddress,
          selectedAddressDetails,
          configPolygons,
          scoresData: enrichedScoresData,
          coverageByConfiguration,
          locationNotesByEntity,
          commuteJobs,
          groupItemsByCategory: groupItemsByCategoryFilteredForDisplay,
          totalItems,
          contours,
          zagrebSkbWmsInfo: noiseInfoForShare,
          categoryMetaById,
          closestServices,
          propertyType: reportPropertyType,
          solar: solarReport ?? null,
          scene,
        });
      } catch (snapErr) {
        console.warn('Share snapshot build failed, using minimal payload', snapErr);
        snapshot = null;
      }
      /* Payload se gradi dvaput jer 3D scena mora biti odbaciva.
         Izokrone i tlocrti zajedno znaju narasti; ako proxy odbije zahtjev
         (413), izvještaj se i dalje mora podijeliti — 3D prikaz je dodatak, a
         ocjene, cijene i zaključak su proizvod. */
      const makePayload = (withScene) => ({
        locationLabel: selectedAddress,
        latitude: selectedLocation.lat,
        longitude: selectedLocation.lon,
        scoreDataJson: JSON.stringify({
          // Serialize ALL scores (not just includeInTotals-filtered ones) so the
          // shared-URL view receives the complete category list. SharedReportView.js
          // applies the includeInTotals filter itself — single source of truth.
          categories: (scoresData.scores || []).map((s) => enrichScoreWithCategoryMeta(s, categoryMetaById)),
          totalLocationScore: scoresData.totalLocationScore,
          percentileRank: scoresData.percentileRank ?? null,
          primaryZoneKey: scoresData.primaryZoneKey ?? null,
          zonePercentiles: scoresData.zonePercentiles ?? null,
          h3Index: scoresData.h3Index ?? null,
          ...(snapshot
            ? { snapshot: withScene ? snapshot : { ...snapshot, scene: null } }
            : {}),
        }),
      });

      const postShare = (body) =>
        fetch(`${API_BASE_URL}/report/share`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : '',
          },
          body: JSON.stringify(body),
        });

      let response = await postShare(makePayload(true));
      if (!response.ok && snapshot?.scene) {
        console.warn(
          `Dijeljenje odbijeno (${response.status}); pokušavam bez 3D scene.`
        );
        response = await postShare(makePayload(false));
      }
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(errBody || `Failed to create shared report (${response.status})`);
      }
      const data = await response.json();
      const fullUrl = `${window.location.origin}/report/${data.id}`;
      setShareUrl(fullUrl);
      setShareError(null);
      try { await navigator.clipboard.writeText(fullUrl); } catch {}
    } catch (err) {
      console.error('Error sharing report:', err);
      setShareError(err?.message || 'Greška pri dijeljenju');
    } finally {
      setShareLoading(false);
    }
  };

  // Full-screen table component
  const FullScreenTable = () => {
    const tableItems = getTableItems();
    
    return (
      <div style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        backgroundColor: 'rgba(0, 0, 0, 0.9)',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'system-ui, -apple-system, sans-serif'
      }}>
        {/* Header */}
        <div style={{
          backgroundColor: 'white',
          padding: '20px',
          boxShadow: '0 2px 10px rgba(0,0,0,0.1)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>
            <h2 style={{ margin: '0 0 5px 0', color: '#2c3e50', fontSize: '1.8rem' }}>
              📋 {t('details.allItemsTitle')} ({tableItems.length})
            </h2>
            <p style={{ margin: '0', color: '#6c757d', fontSize: '1rem' }}>
              {selectedAddress || t('details.selectLocation')}
            </p>
          </div>
          <button
            onClick={() => setShowFullScreenTable(false)}
            style={{
              backgroundColor: '#dc3545',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              padding: '12px 20px',
              fontSize: '1rem',
              fontWeight: '600',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              boxShadow: '0 4px 6px rgba(220, 53, 69, 0.3)'
            }}
            onMouseEnter={(e) => {
              e.target.style.backgroundColor = '#c82333';
              e.target.style.transform = 'translateY(-2px)';
            }}
            onMouseLeave={(e) => {
              e.target.style.backgroundColor = '#dc3545';
              e.target.style.transform = 'translateY(0)';
            }}
          >
            ✕ {t('common.close')}
          </button>
        </div>

        {/* Controls */}
        <div style={{
          backgroundColor: 'white',
          padding: '20px',
          borderBottom: '1px solid #e9ecef',
          display: 'flex',
          gap: '20px',
          alignItems: 'center',
          flexWrap: 'wrap'
        }}>
          {/* Search Filter */}
          <div style={{ flex: '1', minWidth: '300px' }}>
            <input
              type="text"
              placeholder={`🔍 ${t('details.searchItemsPlaceholder')}`}
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value)}
              style={{
                width: '100%',
                padding: '12px 16px',
                border: '2px solid #e9ecef',
                borderRadius: '8px',
                fontSize: '1rem',
                outline: 'none',
                transition: 'border-color 0.2s ease'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = '#667eea';
              }}
              onBlur={(e) => {
                e.target.style.borderColor = '#e9ecef';
              }}
            />
          </div>
          
          {/* Sort Controls */}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <span style={{ color: '#6c757d', fontWeight: '500' }}>{t('details.sortBy')}</span>
            <button
              onClick={() => handleTableSort('name')}
              style={{
                backgroundColor: tableSortField === 'name' ? '#667eea' : '#f8f9fa',
                color: tableSortField === 'name' ? 'white' : '#6c757d',
                border: 'none',
                borderRadius: '6px',
                padding: '8px 16px',
                fontSize: '0.9rem',
                cursor: 'pointer',
                transition: 'all 0.2s ease'
              }}
            >
              {t('common.name')} {tableSortField === 'name' && (tableSortDirection === 'asc' ? '↑' : '↓')}
            </button>
            <button
              onClick={() => handleTableSort('type')}
              style={{
                backgroundColor: tableSortField === 'type' ? '#667eea' : '#f8f9fa',
                color: tableSortField === 'type' ? 'white' : '#6c757d',
                border: 'none',
                borderRadius: '6px',
                padding: '8px 16px',
                fontSize: '0.9rem',
                cursor: 'pointer',
                transition: 'all 0.2s ease'
              }}
            >
              {t('common.type')} {tableSortField === 'type' && (tableSortDirection === 'asc' ? '↑' : '↓')}
            </button>
            <button
              onClick={() => handleTableSort('distance')}
              style={{
                backgroundColor: tableSortField === 'distance' ? '#667eea' : '#f8f9fa',
                color: tableSortField === 'distance' ? 'white' : '#6c757d',
                border: 'none',
                borderRadius: '6px',
                padding: '8px 16px',
                fontSize: '0.9rem',
                cursor: 'pointer',
                transition: 'all 0.2s ease'
              }}
            >
              {t('common.distance')} {tableSortField === 'distance' && (tableSortDirection === 'asc' ? '↑' : '↓')}
            </button>
          </div>
        </div>

        {/* Table */}
        <div style={{
          flex: 1,
          backgroundColor: 'white',
          overflow: 'auto',
          padding: '20px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '8px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
            overflow: 'hidden'
          }}>
            <table style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: '0.95rem'
            }}>
              <thead>
                <tr style={{
                  backgroundColor: '#f8f9fa',
                  borderBottom: '2px solid #e9ecef'
                }}>
                  <th style={{
                    padding: '16px',
                    textAlign: 'left',
                    fontWeight: '600',
                    color: '#2c3e50',
                    borderRight: '1px solid #e9ecef'
                  }}>
                    #
                  </th>
                  <th style={{
                    padding: '16px',
                    textAlign: 'left',
                    fontWeight: '600',
                    color: '#2c3e50',
                    borderRight: '1px solid #e9ecef'
                  }}>
                    {t('common.name')}
                  </th>
                  <th style={{
                    padding: '16px',
                    textAlign: 'left',
                    fontWeight: '600',
                    color: '#2c3e50',
                    borderRight: '1px solid #e9ecef'
                  }}>
                    {t('common.type')}
                  </th>
                  <th style={{
                    padding: '16px',
                    textAlign: 'left',
                    fontWeight: '600',
                    color: '#2c3e50',
                    borderRight: '1px solid #e9ecef'
                  }}>
                    {t('common.distance')}
                  </th>
                  <th style={{
                    padding: '16px',
                    textAlign: 'center',
                    fontWeight: '600',
                    color: '#2c3e50'
                  }}>
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {tableItems.map((item, index) => (
                  <tr
                    key={`${item.reprojectedX}-${item.reprojectedY}-${index}`}
                    style={{
                      borderBottom: '1px solid #e9ecef',
                      transition: 'background-color 0.2s ease'
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = '#f8f9fa';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'white';
                    }}
                  >
                    <td style={{
                      padding: '16px',
                      color: '#6c757d',
                      fontWeight: '500',
                      borderRight: '1px solid #e9ecef'
                    }}>
                      {index + 1}
                    </td>
                    <td style={{
                      padding: '16px',
                      fontWeight: '600',
                      color: '#2c3e50',
                      borderRight: '1px solid #e9ecef'
                    }}>
                      {getItemName(item)}
                    </td>
                    <td style={{
                      padding: '16px',
                      color: '#6c757d',
                      borderRight: '1px solid #e9ecef'
                    }}>
                      {item.type}
                    </td>
                    <td style={{
                      padding: '16px',
                      color: '#6c757d',
                      borderRight: '1px solid #e9ecef'
                    }}>
                      {item.distance ? `${item.distance.toFixed(2)} km` : 'Unknown'}
                    </td>
                    <td style={{
                      padding: '16px',
                      textAlign: 'center'
                    }}>
                      <button
                        onClick={() => {
                          handleItemSelect(item);
                          setShowFullScreenTable(false);
                        }}
                        style={{
                          backgroundColor: '#28a745',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          padding: '8px 16px',
                          fontSize: '0.9rem',
                          fontWeight: '500',
                          cursor: 'pointer',
                          transition: 'all 0.2s ease',
                          boxShadow: '0 2px 4px rgba(40, 167, 69, 0.3)'
                        }}
                        onMouseEnter={(e) => {
                          e.target.style.backgroundColor = '#218838';
                          e.target.style.transform = 'translateY(-1px)';
                        }}
                        onMouseLeave={(e) => {
                          e.target.style.backgroundColor = '#28a745';
                          e.target.style.transform = 'translateY(0)';
                        }}
                      >
                        🎯 {t('details.zoom')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            
            {tableItems.length === 0 && (
              <div style={{
                textAlign: 'center',
                padding: '40px',
                color: '#6c757d'
              }}>
                <div style={{ fontSize: '2rem', marginBottom: '16px' }}>🔍</div>
                <p style={{ fontSize: '1.1rem', fontWeight: '500' }}>
                  {t('details.noItemsFound')}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {showFullScreenTable && <FullScreenTable />}
      <div style={{ 
        height: '100vh', 
        display: 'flex', 
        flexDirection: 'column',
        backgroundColor: '#f8f9fa',
        fontFamily: 'system-ui, -apple-system, sans-serif'
      }}>
      <div style={{ 
        flexShrink: 0, 
        backgroundColor: '#fff',
        borderBottom: '1px solid #e5e7eb',
        padding: '12px 16px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#111827' }}>
              {selectedAddress || t('details.selectLocation')}
            </h2>
            <p style={{ margin: '4px 0 0 0', fontSize: '0.8125rem', color: '#6b7280' }}>
              {totalItems} {totalItems === 1 ? t('details.itemLabel') : t('details.itemsLabel')} · Zagreb
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {selectedLocation && onRunLocationAnalysis && (
              <button
                type="button"
                onClick={onRunLocationAnalysis}
                disabled={isLoading}
                style={{
                  backgroundColor: isLoading ? '#e5e7eb' : '#2563eb',
                  color: isLoading ? '#9ca3af' : '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '7px 14px',
                  fontSize: '0.8125rem',
                  fontWeight: 600,
                  cursor: isLoading ? 'default' : 'pointer',
                  whiteSpace: 'nowrap',
                  boxShadow: isLoading ? 'none' : '0 1px 2px rgba(37, 99, 235, 0.3)',
                  transition: 'background-color 0.18s ease',
                }}
                title="POI, izohrone i konfiguracijske zone za trenutačnu točku na karti"
              >
                {isLoading ? '…' : 'Pokreni analizu lokacije'}
              </button>
            )}
            {contours.length > 0 && onPedestrianContourToggle && onCarContourToggle && (
              <div
                className="dd-contour-toggle-bar"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '16px',
                  padding: '6px 12px',
                  backgroundColor: '#f8fafc',
                  borderRadius: '8px',
                  border: '1px solid #e2e8f0',
                  transition: 'box-shadow 0.35s ease, transform 0.25s ease',
                }}
              >
                <style>
                  {`
                    @keyframes ddContourPulse {
                      0% { box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.45); }
                      100% { box-shadow: 0 0 0 10px rgba(14, 165, 233, 0); }
                    }
                    .dd-contour-toggle-bar:focus-within {
                      animation: ddContourPulse 0.55s ease-out;
                    }
                  `}
                </style>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#475569' }}>
                  {t('map.contourControls')}
                </span>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.8125rem',
                    color: '#334155',
                    cursor: 'pointer',
                    transition: 'opacity 0.25s ease, transform 0.2s ease',
                  }}
                >
                  <input type="checkbox" style={{ accentColor: '#2563eb', margin: 0 }} checked={showPedestrianContours} onChange={onPedestrianContourToggle} />
                  <span>{t('map.walking')}</span>
                </label>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.8125rem',
                    color: '#334155',
                    cursor: 'pointer',
                    transition: 'opacity 0.25s ease, transform 0.2s ease',
                  }}
                >
                  <input type="checkbox" style={{ accentColor: '#2563eb', margin: 0 }} checked={showCarContours} onChange={onCarContourToggle} />
                  <span>{t('map.driving')}</span>
                </label>
              </div>
            )}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.8125rem',
              color: '#475569',
              cursor: 'pointer',
              marginRight: 4,
            }}
          >
            <input
              type="checkbox"
              style={{ accentColor: '#2563eb', margin: 0 }}
              checked={includeMapInPdf}
              onChange={(e) => setIncludeMapInPdf(e.target.checked)}
            />
            <span>{t('details.reportIncludeMap', 'Karta u izvještaju (PDF / Word)')}</span>
          </label>
          {/* Market price is per property type — a blended €/m² across flats,
              houses and land is wrong for every one of them. */}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.8125rem',
              color: '#475569',
              marginRight: 4,
            }}
          >
            <span>{t('details.reportPropertyType', 'Tip nekretnine')}</span>
            <select
              value={reportPropertyType}
              onChange={(e) => setReportPropertyType(e.target.value)}
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: '6px',
                padding: '4px 8px',
                fontSize: '0.8125rem',
                color: '#334155',
                backgroundColor: '#ffffff',
                cursor: 'pointer',
              }}
            >
              {PROPERTY_TYPES.map((pt) => (
                <option key={pt.value} value={pt.value}>{pt.label}</option>
              ))}
            </select>
          </label>
          {(() => {
            const exportDisabled = !selectedLocation || report.pdfGenerating || report.docxGenerating;
            const outlineBtn = (disabled) => ({
              backgroundColor: '#ffffff',
              color: disabled ? '#9ca3af' : '#334155',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              padding: '6px 12px',
              fontSize: '0.8125rem',
              fontWeight: 500,
              cursor: disabled ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
              transition: 'border-color 0.18s ease, color 0.18s ease',
            });
            const shareDisabled = !selectedLocation || shareLoading || scoresIncludedInTotals.length === 0;
            return (
              <>
                <button
                  type="button"
                  onClick={report.generatePdf}
                  disabled={exportDisabled}
                  style={outlineBtn(exportDisabled)}
                >
                  {report.pdfGenerating ? t('details.generatingPdf', 'Generiram PDF…') : t('details.generatePdf', 'Preuzmi PDF')}
                </button>
                <button
                  type="button"
                  onClick={report.generateDocx}
                  disabled={exportDisabled}
                  style={outlineBtn(exportDisabled)}
                >
                  {report.docxGenerating ? t('details.generatingDocx', 'Generiram Word…') : t('details.generateDocx', 'Preuzmi Word (.docx)')}
                </button>
                <button
                  type="button"
                  onClick={shareReport}
                  disabled={shareDisabled}
                  style={{
                    backgroundColor: shareUrl ? '#ecfdf5' : '#ffffff',
                    color: shareUrl ? '#047857' : shareDisabled ? '#9ca3af' : '#2563eb',
                    border: `1px solid ${shareUrl ? '#a7f3d0' : shareDisabled ? '#e2e8f0' : '#bfdbfe'}`,
                    borderRadius: '8px',
                    padding: '6px 12px',
                    fontSize: '0.8125rem',
                    fontWeight: 600,
                    cursor: shareDisabled ? 'default' : 'pointer',
                    whiteSpace: 'nowrap',
                    transition: 'background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease',
                  }}
                  title={shareUrl || ''}
                >
                  {shareLoading ? 'Dijelim…' : shareUrl ? '✓ Kopirano' : 'Dijeli'}
                </button>
              </>
            );
          })()}
          </div>
        </div>
        {shareError && (
          <div style={{ fontSize: '0.75rem', color: '#b91c1c', marginTop: 8, maxWidth: '100%', lineHeight: 1.4 }}>
            {String(shareError).slice(0, 800)}
          </div>
        )}
      </div>
      
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '16px',
        backgroundColor: '#f8fafc'
      }}>

      {nearbyBuildingsCtx && selectedLocation && (
        <div
          style={{
            backgroundColor: '#f0f9ff',
            border: '1px solid #bae6fd',
            borderRadius: '12px',
            padding: '14px 16px',
            marginBottom: '16px',
            fontSize: '0.875rem',
            color: '#0c4a6e',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
            <div style={{ fontWeight: 600, marginBottom: '6px' }}>Građevina uz adresu (200 m)</div>
            {onDismissNearbyBuildings && (
              <button
                type="button"
                onClick={onDismissNearbyBuildings}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#0369a1',
                  cursor: 'pointer',
                  fontSize: '0.75rem',
                  padding: '2px 6px',
                }}
              >
                Zatvori
              </button>
            )}
          </div>
          <p style={{ margin: '0 0 10px', lineHeight: 1.45, color: '#075985' }}>
            Kliknite poligon na karti ili stavku u listi. Zatim pokrenite analizu — POI, izohrone i zone
            tek nakon odabira lokacije.
          </p>
          {onRunLocationAnalysis && (
            <button
              type="button"
              onClick={onRunLocationAnalysis}
              disabled={isLoading}
              style={{
                width: '100%',
                marginBottom: '12px',
                padding: '10px 14px',
                borderRadius: '8px',
                border: 'none',
                background: isLoading ? '#94a3b8' : '#0284c7',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.875rem',
                cursor: isLoading ? 'default' : 'pointer',
              }}
            >
              {isLoading ? 'Učitavanje…' : 'Pokreni analizu (POI, izohrone, zone)'}
            </button>
          )}
          {nearbyBuildingsCtx.error === 'unauthorized' && (
            <div style={{ color: '#b45309', marginBottom: '8px', fontSize: '0.8rem' }}>
              Građevine nisu učitane (prijava). Lokacija s karte i dalje vrijedi.
            </div>
          )}
          {nearbyBuildingsCtx.error && nearbyBuildingsCtx.error !== 'unauthorized' && (
            <div style={{ color: '#b45309', marginBottom: '8px', fontSize: '0.8rem' }}>
              Građevine nisu učitane. Možete nastaviti s trenutačnom lokacijom.
            </div>
          )}
          {nearbyBuildingsCtx.buildings?.length > 0 && (
            <ul style={{ margin: '0 0 10px', paddingLeft: '18px', maxHeight: '180px', overflowY: 'auto' }}>
              {nearbyBuildingsCtx.buildings.map((b) => {
                const bid = b.id1 ?? b.Id1;
                const dist = b.distanceMeters ?? b.DistanceMeters ?? 0;
                const nm = b.name ?? b.Name;
                const fc = localizeBuildingType(b.fclass ?? b.Fclass);
                const tp = localizeBuildingType(b.type ?? b.Type);
                const sel = nearbyBuildingsCtx.selectedId != null && bid === nearbyBuildingsCtx.selectedId;
                const label = nm || fc || 'Građevina';
                return (
                  <li key={bid} style={{ marginBottom: '6px' }}>
                    <button
                      type="button"
                      onClick={() => onPickNearbyBuilding?.(b)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: sel ? '#dbeafe' : '#fff',
                        cursor: 'pointer',
                        fontSize: '0.8125rem',
                      }}
                    >
                      <strong>{label}</strong>
                      {tp && tp !== label ? ` · ${tp}` : ''}
                      <span style={{ color: '#64748b' }}> (~{Math.round(dist)} m)</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {!nearbyBuildingsCtx.error && nearbyBuildingsCtx.buildings?.length === 0 && (
            <div style={{ color: '#64748b', marginBottom: '10px', fontSize: '0.8rem' }}>
              U radijusu nema građevina u bazi.
            </div>
          )}
          {onUseGeocodePointOnly && (
            <button
              type="button"
              onClick={onUseGeocodePointOnly}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid #0284c7',
                background: '#fff',
                color: '#0369a1',
                fontWeight: 600,
                fontSize: '0.8125rem',
                cursor: 'pointer',
              }}
            >
              Samo adresa (geokod)
            </button>
          )}
        </div>
      )}
      
      {/* Commute to work section */}
      {selectedLocation && (
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          marginBottom: '16px',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          overflow: 'hidden'
        }}>
          <div
            className="details-collapsible-header"
            onClick={() => setExpandedCommute((e) => !e)}
            role="button"
            tabIndex={0}
            onKeyDown={(ev) => ev.key === 'Enter' && setExpandedCommute((e) => !e)}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '14px 20px',
              cursor: 'pointer',
              userSelect: 'none'
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600, color: '#1f2933' }}>
                {t('details.commuteTitle')}
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#6b7280' }}>
                {t('details.commuteSubtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.75rem', color: '#6b7280', transform: expandedCommute ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
          </div>
          {expandedCommute && (
          <div style={{ padding: '0 20px 20px', borderTop: '1px solid #e5e7eb' }}>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', marginTop: '12px' }}>
            <input
              type="text"
              placeholder={t('details.workPlaceholder')}
              value={jobAddressInput}
              onChange={(e) => setJobAddressInput(e.target.value)}
              style={{
                flex: 1,
                padding: '8px 10px',
                borderRadius: '8px',
                border: '1px solid #d1d5db',
                fontSize: '0.9rem'
              }}
            />
            <button
              type="button"
              onClick={handleJobSearchSuggestions}
              disabled={commuteLoading || !jobAddressInput.trim()}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: commuteLoading ? '#9ca3af' : '#2563eb',
                color: 'white',
                fontSize: '0.9rem',
                fontWeight: 500,
                cursor: commuteLoading ? 'default' : 'pointer'
              }}
            >
              {jobSearchLoading ? t('common.searching') : t('common.search')}
            </button>
          </div>
          {commuteError && (
            <div style={{ fontSize: '0.8rem', color: '#b91c1c', marginBottom: '8px' }}>
              {commuteError}
            </div>
          )}
          {jobSuggestions.length > 0 && (
            <div style={{
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              backgroundColor: '#ffffff',
              maxHeight: '220px',
              overflowY: 'auto',
              marginBottom: '8px'
            }}>
              {jobSuggestions.map((s, index) => {
                const isNoResults = s.isNoResults || !s.lat || !s.lon;
                return (
                  <div
                    key={index}
                    onClick={() => !isNoResults && handleJobSuggestionClick(s)}
                    style={{
                      padding: '8px 10px',
                      fontSize: '0.85rem',
                      cursor: isNoResults ? 'default' : 'pointer',
                      color: isNoResults ? '#6b7280' : '#111827',
                      backgroundColor: isNoResults ? '#f9fafb' : 'white',
                      borderBottom: index < jobSuggestions.length - 1 ? '1px solid rgba(0,0,0,0.03)' : 'none'
                    }}
                  >
                    {s.display_name}
                  </div>
                );
              })}
            </div>
          )}
          {commuteJobs.length > 0 && (
            <div style={{ marginTop: '8px', fontSize: '0.85rem' }}>
              {commuteJobs.map(job => {
                const isHidden = hiddenJobs.has(job.id);
                return (
                <div
                  key={job.id}
                  style={{
                    padding: '8px 0',
                    borderTop: '1px solid #e5e7eb',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 500, color: '#111827', flex: 1 }}>
                      🧳 {job.label}
                    </span>
                    {(job.hasCarRoute || job.hasWalkRoute) && (
                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        {job.hasCarRoute && (
                          <span style={{
                            display: 'inline-block', width: '22px', height: '4px',
                            borderRadius: '2px', backgroundColor: '#dc3545'
                          }} title="Auto ruta" />
                        )}
                        {job.hasWalkRoute && (
                          <span style={{
                            display: 'inline-block', width: '22px', height: '4px',
                            borderRadius: '2px',
                            background: 'repeating-linear-gradient(90deg, #28a745 0, #28a745 6px, transparent 6px, transparent 10px)'
                          }} title="Pješačka ruta" />
                        )}
                      </div>
                    )}
                    {(job.hasCarRoute || job.hasWalkRoute) && (
                      <button
                        type="button"
                        onClick={() => {
                          const nowHidden = !isHidden;
                          setHiddenJobs(prev => {
                            const next = new Set(prev);
                            if (nowHidden) next.add(job.id); else next.delete(job.id);
                            return next;
                          });
                          onToggleCommuteRouteVisibility?.(job.id, !nowHidden);
                        }}
                        title={isHidden ? 'Prikaži liniju na karti' : 'Sakrij liniju na karti'}
                        style={{
                          background: 'none', border: 'none', cursor: 'pointer',
                          padding: '2px 4px', fontSize: '0.85rem',
                          color: isHidden ? '#9ca3af' : '#2563eb'
                        }}
                      >
                        {isHidden ? '🙈' : '👁'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveCommuteRoute?.(job.id);
                        setHiddenJobs(prev => { const next = new Set(prev); next.delete(job.id); return next; });
                        setCommuteJobs(prev => prev.filter(j => j.id !== job.id));
                      }}
                      title="Ukloni ovu destinaciju"
                      style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        padding: '2px 4px', fontSize: '0.85rem', color: '#b91c1c'
                      }}
                    >
                      ✕
                    </button>
                  </div>
                  <div style={{ color: '#4b5563' }}>
                    {job.carDistanceKm != null && job.carTimeMin != null && (
                      <span>
                        🚗 {job.carDistanceKm.toFixed(1)} km, {formatMinutes(job.carTimeMin)}
                      </span>
                    )}
                    {job.walkDistanceKm != null && job.walkTimeMin != null && (
                      <span style={{ marginLeft: '12px' }}>
                        🚶 {job.walkDistanceKm.toFixed(1)} km, {formatMinutes(job.walkTimeMin)}
                      </span>
                    )}
                  </div>
                  {job.otpSchedules?.length > 0 && (
                    <div style={{ marginTop: '6px', color: '#4b5563' }}>
                      <div style={{ fontWeight: 600, color: '#111827', marginBottom: '2px' }}>
                        🚌 {t('details.transitTimes')}
                      </div>
                      {otpDayTypes.map((dayType) => {
                        const daySchedules = (job.otpSchedules || []).filter((slot) => slot.dayType === dayType.key);
                        if (daySchedules.length === 0) return null;

                        return (
                          <div key={`${job.id}-${dayType.key}`} style={{ marginBottom: '4px' }}>
                            <div style={{ fontWeight: 600, color: '#374151' }}>{dayType.label}</div>
                            {daySchedules.map((slot) => (
                              <div
                                key={`${job.id}-${dayType.key}-${slot.time}`}
                                style={{ marginBottom: '6px' }}
                              >
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'baseline' }}>
                                  <span style={{ minWidth: '52px', fontWeight: 600 }}>{slot.time}</span>
                                  <span>
                                    ➡️ {slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '-'}
                                  </span>
                                  {slot.toModes && (
                                    <span style={{ color: '#6b7280' }}>
                                      ({slot.toModes})
                                      {slot.toUsesRail ? ` · ${t('details.transitIncludesRail')}` : ''}
                                    </span>
                                  )}
                                  <span>
                                    ⬅️ {slot.fromDurationSec != null ? formatMinutes(slot.fromDurationSec / 60.0) : '-'}
                                  </span>
                                  {slot.fromModes && (
                                    <span style={{ color: '#6b7280' }}>
                                      ({slot.fromModes})
                                      {slot.fromUsesRail ? ` · ${t('details.transitIncludesRail')}` : ''}
                                    </span>
                                  )}
                                </div>
                                {(slot.toRailDurationSec != null || slot.fromRailDurationSec != null) && (
                                  <div style={{
                                    marginLeft: '52px',
                                    marginTop: '4px',
                                    fontSize: '0.82rem',
                                    color: '#64748b',
                                    lineHeight: 1.45
                                  }}
                                  >
                                    {slot.toRailDurationSec != null && (
                                      <div>
                                        ➡️ 🚆 {t('details.transitWithRail')}:{' '}
                                        {formatMinutes(slot.toRailDurationSec / 60.0)}
                                        {slot.toRailModes ? ` (${slot.toRailModes})` : ''}
                                      </div>
                                    )}
                                    {slot.fromRailDurationSec != null && (
                                      <div>
                                        ⬅️ 🚆 {t('details.transitWithRail')}:{' '}
                                        {formatMinutes(slot.fromRailDurationSec / 60.0)}
                                        {slot.fromRailModes ? ` (${slot.fromRailModes})` : ''}
                                      </div>
                                    )}
                                  </div>
                                )}
                                {(slot.toAlternatives?.length > 0 || slot.fromAlternatives?.length > 0) && (
                                  <div style={{
                                    marginLeft: '52px',
                                    marginTop: '4px',
                                    fontSize: '0.78rem',
                                    color: '#94a3b8',
                                    lineHeight: 1.45
                                  }}
                                  >
                                    {slot.toAlternatives?.length > 0 && (
                                      <div>
                                        ➡️ {t('details.transitAlternatives')}:{' '}
                                        {slot.toAlternatives.map((a, idx) => (
                                          <span key={`ta-${slot.time}-${idx}`}>
                                            {idx > 0 ? ' · ' : ''}
                                            {formatMinutes(a.durationSec / 60)}
                                            {' '}({a.modes || '?'}){a.usesRail ? ' 🚆' : ''}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {slot.fromAlternatives?.length > 0 && (
                                      <div>
                                        ⬅️ {t('details.transitAlternatives')}:{' '}
                                        {slot.fromAlternatives.map((a, idx) => (
                                          <span key={`fa-${slot.time}-${idx}`}>
                                            {idx > 0 ? ' · ' : ''}
                                            {formatMinutes(a.durationSec / 60)}
                                            {' '}({a.modes || '?'}){a.usesRail ? ' 🚆' : ''}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {job.carTomTomSchedules?.length > 0 && (
                    <div style={{ marginTop: '6px', color: '#4b5563' }}>
                      <div style={{ fontWeight: 600, color: '#111827', marginBottom: '2px' }}>
                        🚗 Prometne prognoze (automobil)
                      </div>
                      {otpDayTypes.map((dayType) => {
                        const daySchedules = (job.carTomTomSchedules || []).filter((slot) => slot.dayType === dayType.key);
                        if (daySchedules.length === 0) return null;

                        return (
                          <div key={`${job.id}-car-${dayType.key}`} style={{ marginBottom: '4px' }}>
                            <div style={{ fontWeight: 600, color: '#374151' }}>{dayType.label}</div>
                            {daySchedules.map((slot) => (
                              <div
                                key={`${job.id}-car-${dayType.key}-${slot.time}`}
                                style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}
                              >
                                <span style={{ minWidth: '52px', fontWeight: 600 }}>{slot.time}</span>
                                <span>
                                  ➡️ {slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '-'}
                                </span>
                                <span>
                                  ⬅️ {slot.fromDurationMin != null ? formatMinutes(slot.fromDurationMin) : '-'}
                                </span>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
              })}
            </div>
          )}
          </div>
          )}
        </div>
      )}

      {/* Compare locations section */}
      {selectedLocation && (
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          marginBottom: '16px',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          overflow: 'hidden'
        }}>
          <div
            className="details-collapsible-header"
            onClick={() => setExpandedCompare((e) => !e)}
            role="button"
            tabIndex={0}
            onKeyDown={(ev) => ev.key === 'Enter' && setExpandedCompare((e) => !e)}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '14px 20px',
              cursor: 'pointer',
              userSelect: 'none'
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600, color: '#1f2933' }}>
                {t('details.compareTitle')}
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#6b7280' }}>
                {t('details.compareSubtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.75rem', color: '#6b7280', transform: expandedCompare ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
          </div>
          {expandedCompare && (
          <div style={{ padding: '0 20px 20px', borderTop: '1px solid #e5e7eb' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px', marginBottom: '12px' }}>
              <button
                type="button"
                onClick={() => setCompareA(buildCompareSnapshot())}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#2563eb',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('details.setAsA')}
              </button>
              <button
                type="button"
                onClick={() => setCompareB(buildCompareSnapshot())}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#10b981',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('details.setAsB')}
              </button>
              <button
                type="button"
                onClick={() => setCompareC(buildCompareSnapshot())}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#f59e0b',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('details.setAsC')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompareA(compareB);
                  setCompareB(compareA);
                }}
                disabled={!compareA || !compareB}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: compareA && compareB ? '#6b7280' : '#d1d5db',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: compareA && compareB ? 'pointer' : 'default'
                }}
              >
                {t('details.swap')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompareA(null);
                  setCompareB(null);
                  setCompareC(null);
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#ef4444',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('details.clearCompare')}
              </button>
            </div>
          <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            {[
              { label: t('details.locationA'), data: compareA },
              { label: t('details.locationB'), data: compareB },
              { label: t('details.locationC'), data: compareC }
            ].map((entry) => (
              <div key={entry.label} style={{
                border: '1px solid #e5e7eb',
                borderRadius: '12px',
                padding: '12px',
                backgroundColor: '#f9fafb'
              }}>
                <div style={{ fontWeight: 600, marginBottom: '6px', color: '#111827' }}>{entry.label}</div>
                {entry.data ? (
                  <>
                    <div style={{ fontSize: '0.85rem', color: '#374151' }}>
                      {entry.data.address || t('details.selectLocation')}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: '4px' }}>
                      {t('details.totalItemsLabel')}: {entry.data.totalItems}
                    </div>
                    {entry.data.topCategories?.length > 0 && (
                      <div style={{ marginTop: '6px', fontSize: '0.8rem', color: '#6b7280' }}>
                        {t('details.topCategories')}:
                        {entry.data.topCategories.map((cat) => (
                          <div key={cat.category}>
                            {cat.category} ({cat.count})
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: '0.85rem', color: '#9ca3af' }}>
                    {t('details.emptyCompare')}
                  </div>
                )}
              </div>
            ))}
          </div>
          {(compareA?.commuteJobs?.length || compareB?.commuteJobs?.length || compareC?.commuteJobs?.length) && (
            <div style={{ marginTop: '12px', fontSize: '0.85rem', color: '#6b7280' }}>
              {t('details.commuteCompare')}:
              {buildCommuteCompareRows(compareA?.commuteJobs || [], compareB?.commuteJobs || [], compareC?.commuteJobs || []).map((row) => (
                <div key={row.label} style={{ marginTop: '8px' }}>
                  <div style={{ fontWeight: 600, color: '#111827' }}>{row.label}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px', marginTop: '4px' }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{t('details.locationA')}</div>
                      {row.a ? (
                        <>
                          {row.a.carDistanceKm != null && row.a.carTimeMin != null && (
                            <div style={getDiffStyle(row.a.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}>
                              🚗 {row.a.carDistanceKm.toFixed(1)} km, {formatMinutes(row.a.carTimeMin)}
                              {formatDiff(row.a.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}
                            </div>
                          )}
                          {row.a.walkDistanceKm != null && row.a.walkTimeMin != null && (
                            <div style={getDiffStyle(row.a.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}>
                              🚶 {row.a.walkDistanceKm.toFixed(1)} km, {formatMinutes(row.a.walkTimeMin)}
                              {formatDiff(row.a.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}
                            </div>
                          )}
                          {row.a.otpSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.a.otpSchedules.map((slot) => (
                                <div key={`a-${row.label}-${slot.time}`}>
                                  {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                          {row.a.carTomTomSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.a.carTomTomSchedules.map((slot) => (
                                <div key={`a-car-${row.label}-${slot.dayType}-${slot.time}`}>
                                  🚗 {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div>{t('details.emptyCompare')}</div>
                      )}
                    </div>
                    <div>
                      <div style={{ fontWeight: 600 }}>{t('details.locationB')}</div>
                      {row.b ? (
                        <>
                          {row.b.carDistanceKm != null && row.b.carTimeMin != null && (
                            <div style={getDiffStyle(row.b.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}>
                              🚗 {row.b.carDistanceKm.toFixed(1)} km, {formatMinutes(row.b.carTimeMin)}
                              {formatDiff(row.b.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}
                            </div>
                          )}
                          {row.b.walkDistanceKm != null && row.b.walkTimeMin != null && (
                            <div style={getDiffStyle(row.b.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}>
                              🚶 {row.b.walkDistanceKm.toFixed(1)} km, {formatMinutes(row.b.walkTimeMin)}
                              {formatDiff(row.b.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}
                            </div>
                          )}
                          {row.b.otpSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.b.otpSchedules.map((slot) => (
                                <div key={`b-${row.label}-${slot.time}`}>
                                  {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                          {row.b.carTomTomSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.b.carTomTomSchedules.map((slot) => (
                                <div key={`b-car-${row.label}-${slot.dayType}-${slot.time}`}>
                                  🚗 {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div>{t('details.emptyCompare')}</div>
                      )}
                    </div>
                    <div>
                      <div style={{ fontWeight: 600 }}>{t('details.locationC')}</div>
                      {row.c ? (
                        <>
                          {row.c.carDistanceKm != null && row.c.carTimeMin != null && (
                            <div style={getDiffStyle(row.c.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}>
                              🚗 {row.c.carDistanceKm.toFixed(1)} km, {formatMinutes(row.c.carTimeMin)}
                              {formatDiff(row.c.carTimeMin, getBestValue([row.a?.carTimeMin, row.b?.carTimeMin, row.c?.carTimeMin]))}
                            </div>
                          )}
                          {row.c.walkDistanceKm != null && row.c.walkTimeMin != null && (
                            <div style={getDiffStyle(row.c.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}>
                              🚶 {row.c.walkDistanceKm.toFixed(1)} km, {formatMinutes(row.c.walkTimeMin)}
                              {formatDiff(row.c.walkTimeMin, getBestValue([row.a?.walkTimeMin, row.b?.walkTimeMin, row.c?.walkTimeMin]))}
                            </div>
                          )}
                          {row.c.otpSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.c.otpSchedules.map((slot) => (
                                <div key={`c-${row.label}-${slot.time}`}>
                                  {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationSec != null ? formatMinutes(slot.toDurationSec / 60.0) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                          {row.c.carTomTomSchedules?.length > 0 && (
                            <div style={{ marginTop: '2px' }}>
                              {row.c.carTomTomSchedules.map((slot) => (
                                <div key={`c-car-${row.label}-${slot.dayType}-${slot.time}`}>
                                  🚗 {(slot.dayType === 'weekend' ? 'Vikend' : 'Radni dan')} {slot.time}: {slot.toDurationMin != null ? formatMinutes(slot.toDurationMin) : '-'}
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div>{t('details.emptyCompare')}</div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {(compareA || compareB || compareC) && (
            <div style={{ marginTop: '10px', fontSize: '0.85rem', color: '#374151' }}>
              {compareA && compareB && (
                <div>
                  {t('details.distanceBetween')} A-B: {calculateDistance(compareA.location.lat, compareA.location.lon, compareB.location.lat, compareB.location.lon).toFixed(2)} km
                </div>
              )}
              {compareA && compareC && (
                <div>
                  {t('details.distanceBetween')} A-C: {calculateDistance(compareA.location.lat, compareA.location.lon, compareC.location.lat, compareC.location.lon).toFixed(2)} km
                </div>
              )}
              {compareB && compareC && (
                <div>
                  {t('details.distanceBetween')} B-C: {calculateDistance(compareB.location.lat, compareB.location.lon, compareC.location.lat, compareC.location.lon).toFixed(2)} km
                </div>
              )}
            </div>
          )}
          </div>
          )}
        </div>
      )}

      {/* Buka (WMS) — iznad ocjena; PDF/dijeljenje koriste iste podatke nakon dohvata */}
      {selectedLocation && onZagrebSkbWmsInfoChange && (
        <SkbNoiseSection
          info={zagrebSkbWmsInfo}
          selectedLocation={selectedLocation}
          onSkbResult={onZagrebSkbWmsInfoChange}
          variant="card"
        />
      )}

      {/* Ocjene — lokacija I pokrenuta analiza.
          Uvjet je nekad bio „ima markera ili poligona", jer je ocjenu računao
          klijent iz onoga što je karta dohvatila. To je krivo mjerilo: ocjena
          je najzanimljivija baš ondje gdje POI-a nema. Ali nije ni „ima
          lokacije" — ulaz sada sastavlja server, a to je izokrona plus
          prostorni upit po svakom sloju. S tim uvjetom je svaka pretraga koju
          korisnik samo pogleda pokretala pun prostorni posao.
          Pravo mjerilo je je li analiza zatražena. */}
      {selectedLocation && analysisStarted && (
        <ScoreResults
          location={selectedLocation}
          genericMarkers={genericMarkers}
          genericTypedMarkers={genericTypedMarkers}
          configPolygons={configPolygons}
          buildingGeometry={analysisBuildingGeometry}
          onScoresCalculated={handleScoresCalculated}
          onAiInsightCalculated={handleAiInsightCalculated}
          onScoreCategoryNavigate={handleNavigateFromScoreCategory}
          mapNavigateFeedback={scoreMapLinkFeedback}
          categoryMetaById={categoryMetaById}
        />
      )}

      {/* Pokrivenost po konfiguracijama (unutar radijusa) */}
      {coverageByConfiguration.length > 0 && (
        <div style={{
          backgroundColor: '#fff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0',
          padding: '12px 16px'
        }}>
          <h3 style={{ margin: '0 0 10px 0', fontSize: '0.9375rem', fontWeight: 600, color: '#111827' }}>
            Pokrivenost po konfiguracijama
          </h3>
          <p style={{ margin: '0 0 10px 0', fontSize: '0.8125rem', color: '#6b7280' }}>
            Svaka konfiguracija s radius pretragom prikazana je zasebno s izračunatim postotkom pokrivenosti.
          </p>
          <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '0.875rem', color: '#374151' }}>
            {coverageByConfiguration.map(({ configKey, displayName, coveragePercent, analysisRadiusMeters }) => (
              <li key={configKey} style={{ marginBottom: '4px' }}>
                <strong>{displayName}</strong>: {Number(coveragePercent).toFixed(1)}% (unutar {analysisRadiusMeters} m)
              </li>
            ))}
          </ul>
        </div>
      )}

      {locationNotesByEntity.length > 0 && (
        <div style={{
          backgroundColor: '#fff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0',
          overflow: 'hidden'
        }}>
          <div style={{ padding: '12px 16px 8px' }}>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '0.9375rem', fontWeight: 600, color: '#111827' }}>
              Napomene iz prostornih podataka
            </h3>
            <p style={{ margin: 0, fontSize: '0.8125rem', color: '#6b7280' }}>
              Kategorija i napomena za odabranu lokaciju — kao u izvještaju.
            </p>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#f9fafb' }}>
                  <th style={{ textAlign: 'left', padding: '8px 16px', fontWeight: 600, color: '#6b7280', width: '34%' }}>Kategorija</th>
                  <th style={{ textAlign: 'left', padding: '8px 16px', fontWeight: 600, color: '#6b7280' }}>Napomena</th>
                </tr>
              </thead>
              <tbody>
                {locationNotesByEntity.map(({ key, displayName, note }) => (
                  <tr key={key} style={{ borderTop: '1px solid #f3f4f6' }}>
                    <td style={{ padding: '7px 16px', color: '#111827', verticalAlign: 'top' }}>{displayName}</td>
                    <td style={{ padding: '7px 16px', color: '#374151' }}>{note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {locationNotesByEntity.hasUnverifiedCrimeNote && (
            <div style={{ padding: '6px 16px 10px', fontSize: '0.72rem', color: '#94a3b8' }}>
              Stopa kriminala je relativan pokazatelj na razini policijske postaje; ljestvica nije potvrđena.
            </div>
          )}
        </div>
      )}

      {isLoading && (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px',
          backgroundColor: 'white',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0'
        }}>
          <div className="spinner-border text-primary" role="status" style={{ width: '3rem', height: '3rem' }}>
            <span className="visually-hidden">Loading...</span>
          </div>
          <p style={{ marginTop: '20px', fontSize: '1.1rem', color: '#6c757d', fontWeight: '500' }}>
            {t('details.loadingItems')}
          </p>
        </div>
      )}
      
      {/* Categories Section */}
      {!isLoading && hasData && (
        <div style={{
          backgroundColor: '#fff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0',
          overflow: 'hidden'
        }}>
          <div
            className="details-collapsible-header"
            onClick={() => setExpandedCategoriesSection((e) => !e)}
            role="button"
            tabIndex={0}
            onKeyDown={(ev) => ev.key === 'Enter' && setExpandedCategoriesSection((e) => !e)}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '14px 16px',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600, color: '#1f2933' }}>
                {t('details.categoriesTitle')}
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#6b7280' }}>
                {Object.keys(groupItemsByCategoryFilteredForDisplay()).length}{' '}
                {t('details.categoriesSubtitle', 'kategorija sadržaja u blizini')}
              </p>
            </div>
            <span style={{ fontSize: '0.75rem', color: '#6b7280', transform: expandedCategoriesSection ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
          </div>
          {expandedCategoriesSection && (
          <div style={{ padding: '0 16px 16px', borderTop: '1px solid #e5e7eb' }}>
          <div
              style={{
                display: 'flex',
                gap: '8px',
                alignItems: 'center',
                flexWrap: 'wrap',
                marginTop: '12px',
                marginBottom: '12px',
                padding: '4px',
                marginLeft: '-4px',
                marginRight: '-4px',
                borderRadius: '8px',
                transition: 'box-shadow 0.45s ease',
                boxShadow:
                  categoryMapFlash === '__bulk__'
                    ? '0 0 0 3px rgba(14, 165, 233, 0.35)'
                    : '0 0 0 0 rgba(14, 165, 233, 0)',
              }}
            >
              <button
                type="button"
                onClick={toggleAllCategoriesVisibility}
                style={{
                  padding: '6px 10px',
                  fontSize: '0.8125rem',
                  fontWeight: 500,
                  color: '#374151',
                  backgroundColor: '#f3f4f6',
                  border: '1px solid #e5e7eb',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  transition: 'transform 0.2s ease, background-color 0.25s ease',
                }}
              >
                {t('details.toggleAll')}
              </button>
              <button
                type="button"
                onClick={() => setShowOnlyClosest(!showOnlyClosest)}
                style={{
                  padding: '6px 10px',
                  fontSize: '0.8125rem',
                  fontWeight: 500,
                  color: showOnlyClosest ? '#fff' : '#374151',
                  backgroundColor: showOnlyClosest ? '#2563eb' : '#f3f4f6',
                  border: `1px solid ${showOnlyClosest ? '#2563eb' : '#e5e7eb'}`,
                  borderRadius: '6px',
                  cursor: 'pointer'
                }}
              >
                {showOnlyClosest ? t('details.allItems') : t('details.closestOnly')}
              </button>
            </div>
          <div style={{ marginBottom: '12px' }}>
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                placeholder={t('details.searchCategoriesPlaceholder')}
                value={categorySearchFilter}
                onChange={(e) => setCategorySearchFilter(e.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 10px 8px 32px',
                  border: '1px solid #e5e7eb',
                  borderRadius: '6px',
                  fontSize: '0.875rem',
                  outline: 'none',
                  backgroundColor: '#fff'
                }}
              />
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
                style={{
                  position: 'absolute',
                  left: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                }}
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </div>
          </div>

          <div style={{ marginBottom: '16px' }}>
            {(() => {
              const catMap = groupItemsByCategoryFilteredForDisplay();
              const distNames = Object.keys(catMap).sort();
              if (distNames.length === 0) return null;
              return (
                <div style={{
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  overflow: 'hidden',
                  backgroundColor: '#fff'
                }}>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                      <thead>
                        <tr style={{ backgroundColor: '#f9fafb' }}>
                          <th style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 600, color: '#6b7280' }}>{t('details.colCategory', 'Kategorija')}</th>
                          <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>{t('details.colCount', 'Br.')}</th>
                          <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>{t('details.colClosestM', 'Najbliži (m)')}</th>
                          <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>{t('details.colAvgM', 'Prosjek (m)')}</th>
                          <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>{t('details.colMaxM', 'Najdalji (m)')}</th>
                          <th style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>{t('details.colSource', 'Izvor')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {distNames.map((category) => {
                          const items = catMap[category];
                          const st = getCategoryStats(category, items);
                          const hexN = getHexScoreCountForCategoryItems(items, scoresData);
                          const br =
                            scoresData.scoreSource === 'hex' && hexN != null
                              ? hexN
                              : st.countInTotals > 0
                                ? st.countInTotals
                                : st.totalItems > 0
                                  ? '—'
                                  : 0;
                          return (
                            <tr
                              key={`dist-${category}`}
                              onClick={() => focusCategoryFromSummaryTable(category)}
                              style={{ borderTop: '1px solid #f3f4f6', cursor: 'pointer' }}
                              title="Klikni za zumiranje najbližeg objekta na karti"
                              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#f0f9ff'; }}
                              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                            >
                              <td style={{ padding: '8px 10px', color: '#111827', maxWidth: 240 }}>
                                {getCategoryBucketLabel(category, items, categoryMetaById)}
                              </td>
                              <td
                                style={{ padding: '8px 10px', textAlign: 'right', color: '#374151' }}
                                title={
                                  hexN != null &&
                                  st.countInTotals > 0 &&
                                  hexN !== st.countInTotals
                                    ? t('details.hexVsMapCountHint', {
                                        defaultValue:
                                          'Broj u hex ocjeni (precompute): {{hex}}; prikazano na karti: {{map}}',
                                        hex: hexN,
                                        map: st.countInTotals,
                                      })
                                    : undefined
                                }
                              >
                                {br}
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', color: '#374151' }}>{st.closest != null ? Math.round(st.minDistance * 1000) : '—'}</td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', color: '#374151' }}>{Math.round(st.avgDistance * 1000)}</td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', color: '#374151' }}>{Math.round(st.maxDistance * 1000)}</td>
                              <td style={{ padding: '8px 10px', color: '#94a3b8', fontSize: '0.6875rem', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                title={[...new Set(items.map(i => i.tableName).filter(Boolean))].join(', ')}
                              >
                                {(() => {
                                  const sources = [...new Set(items.map(i => i.tableName).filter(Boolean))];
                                  if (sources.length === 0) return '—';
                                  if (sources.length === 1) return sources[0];
                                  return `${sources[0]} +${sources.length - 1}`;
                                })()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </div>
          
          {(() => {
            const categories = groupItemsByCategoryFilteredForDisplay();
            let categoryNames = Object.keys(categories).sort();

            // Apply search filter
            if (categorySearchFilter) {
              const q = categorySearchFilter.toLowerCase();
              categoryNames = categoryNames.filter((category) => {
                const items = categories[category] || [];
                const label = getCategoryBucketLabel(category, items, categoryMetaById);
                return (
                  category.toLowerCase().includes(q) ||
                  label.toLowerCase().includes(q)
                );
              });
            }

            // Build a section → [categoryNames] map using categoryMetaById.
            // Categories with no Section fall into "Ostalo".
            const DEFAULT_SECTION = 'Ostalo';
            const sectionBuckets = {};
            categoryNames.forEach((name) => {
              const items = categories[name] || [];
              const catId = items.find(i => i?.categoryId != null)?.categoryId;
              const meta = catId != null ? categoryMetaById[catId] : null;
              const rawSection = meta?.section ?? meta?.Section;
              const section = (typeof rawSection === 'string' && rawSection.trim())
                ? rawSection.trim()
                : DEFAULT_SECTION;
              if (!sectionBuckets[section]) sectionBuckets[section] = [];
              sectionBuckets[section].push(name);
            });
            // Keep "Ostalo" last, alphabetical for the rest
            const sectionOrder = Object.keys(sectionBuckets)
              .sort((a, b) => {
                if (a === DEFAULT_SECTION) return 1;
                if (b === DEFAULT_SECTION) return -1;
                return a.localeCompare(b);
              });
            const hasRealSections = sectionOrder.some(s => s !== DEFAULT_SECTION);

            const renderCategoryCard = (category) => {
              const fullItems = categories[category] || [];
              let items = fullItems;
              if (showOnlyClosest) {
                items = fullItems.filter((item) => item.isClosest);
              }

              if (items.length === 0) return null;

              const isExpanded = expandedCategories[category];
              const isVisible = categoryMapVisibility[category] !== false;
              const closestItem = items.find((item) => item.isClosest);
              const stats = getCategoryStats(category, fullItems);
              const hexN = getHexScoreCountForCategoryItems(fullItems, scoresData);
              const displayCount =
                scoresData.scoreSource === 'hex' && hexN != null ? hexN : stats.countInTotals;
              
              return (
                <div
                  key={category}
                  style={{
                    backgroundColor: isVisible ? '#fff' : '#f9fafb',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    marginBottom: '8px',
                    overflow: 'hidden',
                    opacity: isVisible ? 1 : 0.85,
                    transition:
                      'background-color 0.35s ease, opacity 0.35s ease, box-shadow 0.35s ease',
                    animation:
                      categoryMapFlash === category
                        ? 'ddCategoryCardFlash 0.65s ease-out'
                        : undefined,
                  }}
                >
                  <div 
                    onClick={() => toggleCategoryExpansion(category)}
                    style={{
                      padding: '10px 12px',
                      cursor: 'pointer',
                      backgroundColor: isExpanded ? '#f3f4f6' : 'transparent',
                      borderBottom: isExpanded ? '1px solid #e5e7eb' : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      minHeight: '44px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 }}>
                      {items[0]?.iconUrl ? (
                        <img 
                          src={convertBase64ToDataUrl(items[0].iconUrl)} 
                          alt=""
                          style={{
                            width: '24px',
                            height: '24px',
                            objectFit: 'contain',
                            borderRadius: '4px',
                            flexShrink: 0
                          }}
                          onError={(e) => {
                            e.target.style.display = 'none';
                            if (e.target.nextSibling) e.target.nextSibling.style.display = 'inline';
                          }}
                        />
                      ) : null}
                      <span style={{ 
                        fontSize: '0.875rem',
                        display: items[0]?.iconUrl ? 'none' : 'inline',
                        flexShrink: 0
                      }}>
                        {getCategoryIcon(category)}
                      </span>
                      <span style={{
                        fontSize: '0.875rem',
                        fontWeight: 500,
                        color: '#111827',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}>
                        {getCategoryBucketLabel(category, fullItems, categoryMetaById)}
                      </span>
                      {(() => {
                        const sources = [...new Set(fullItems.map(it => it.tableName).filter(Boolean))];
                        if (sources.length === 0) return null;
                        return (
                          <span
                            title={`Izvor podataka: ${sources.join(', ')}`}
                            style={{
                              fontSize: '0.6rem',
                              fontWeight: 500,
                              color: '#94a3b8',
                              backgroundColor: '#f8fafc',
                              borderRadius: '3px',
                              padding: '1px 5px',
                              flexShrink: 0,
                              maxWidth: '120px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              border: '1px solid #e2e8f0',
                            }}
                          >
                            {sources.length === 1 ? sources[0] : `${sources.length} izvora`}
                          </span>
                        );
                      })()}
                      {items.some((it) => isInfoOnlyFlag(it)) && (
                        <span
                          title={t(
                            'details.infoOnlyBadge',
                            'Informativno — ne utječe na ocjenu lokacije'
                          )}
                          style={{
                            fontSize: '0.625rem',
                            fontWeight: 600,
                            color: '#0369a1',
                            backgroundColor: '#e0f2fe',
                            borderRadius: '4px',
                            padding: '2px 6px',
                            flexShrink: 0,
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em',
                          }}
                        >
                          {t('details.infoOnlyLabel', 'Info')}
                        </span>
                      )}
                      <span
                        style={{ fontSize: '0.75rem', color: '#6b7280', flexShrink: 0 }}
                        title={
                          hexN != null &&
                          hexN !== items.length
                            ? t('details.hexVsMapCountHint', {
                                defaultValue:
                                  'Broj u hex ocjeni (precompute): {{hex}}; prikazano na karti: {{map}}',
                                hex: hexN,
                                map: items.length,
                              })
                            : undefined
                        }
                      >
                        {items.length > 0
                          ? `${items.length} ${items.length === 1 ? t('details.itemLabel') : t('details.itemsLabel')}`
                          : `0 ${t('details.itemsLabel')}`}
                        {closestItem && ` · ${t('details.closestLabel')} ${closestItem.distance.toFixed(2)} km`}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCategoryMapVisibility(category);
                        }}
                        title={isVisible ? t('details.hideOnMap') : t('details.showOnMap')}
                        style={{
                          padding: '4px 8px',
                          fontSize: '0.75rem',
                          fontWeight: 500,
                          color: isVisible ? '#059669' : '#6b7280',
                          backgroundColor: 'transparent',
                          border: '1px solid #e5e7eb',
                          borderRadius: '4px',
                          cursor: 'pointer',
                          transition: 'color 0.25s ease, border-color 0.25s ease, background-color 0.25s ease',
                        }}
                      >
                        {isVisible ? '✓' : '—'}
                      </button>
                      <span style={{
                        transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                        fontSize: '0.625rem',
                        color: '#9ca3af'
                      }}>
                        ▼
                      </span>
                    </div>
                  </div>
                  
                  {isExpanded && (
                    <div style={{ padding: '8px 12px 12px 12px', backgroundColor: '#fafafa', borderTop: '1px solid #e5e7eb' }}>
                      {(() => {
                        if (items.length <= 1) return null;
                        const snapshotItem = closestItem || items[0];
                        if (!snapshotItem) return null;
                        if (
                          getConfigurableColumnPairs(snapshotItem).length === 0 &&
                          !configFriendlyLabel(snapshotItem)
                        ) {
                          return null;
                        }
                        return (
                          <div style={{ marginBottom: '10px' }}>
                            {configFriendlyLabel(snapshotItem) ? (
                              <div
                                style={{
                                  fontSize: '0.8125rem',
                                  fontWeight: 600,
                                  color: '#0f172a',
                                  marginBottom: '8px',
                                  lineHeight: 1.35,
                                }}
                              >
                                {configFriendlyLabel(snapshotItem)}
                              </div>
                            ) : null}
                            {renderItemAttributeRows(snapshotItem, { variant: 'category' })}
                          </div>
                        );
                      })()}
                      {items.map((item, index) => {
                        const isSelected = selectedCategoryItem && 
                          ((item.type === 'polygon' && selectedCategoryItem.polygonId === item.polygonId) ||
                           (item.type === 'point' && selectedCategoryItem.reprojectedX === item.reprojectedX && 
                            selectedCategoryItem.reprojectedY === item.reprojectedY));
                        
                        const isPolygon = item.type === 'polygon';
                        const infoOnlyItem =
                          item.isInformationOnly === true || item.IsInformationOnly === true;
                        const showAttrBlock = getConfigurableColumnPairs(item).length > 0;

                        return (
                          <div
                            key={isPolygon ? `polygon-${item.polygonId}-${index}` : `${item.reprojectedX}-${item.reprojectedY}-${index}`}
                            onClick={() => handleCategoryItemClick(item)}
                            style={{
                              backgroundColor: isSelected ? '#eff6ff' : '#fff',
                              border: `1px solid ${isSelected ? '#3b82f6' : '#e5e7eb'}`,
                              borderRadius: '4px',
                              padding: '8px 10px',
                              marginBottom: '6px',
                              cursor: 'pointer',
                              fontSize: '0.8125rem',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'stretch',
                              gap: 0,
                            }}
                          >
                            {showAttrBlock ? null : (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                width: '100%',
                              }}
                            >
                              {item.isClosest && (
                                <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: '#059669', flexShrink: 0 }}>★</span>
                              )}
                              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {isPolygon
                                  ? getPolygonItemTitle(item)
                                  : getItemName(item)}
                              </span>
                              <span style={{ fontSize: '0.75rem', color: '#6b7280', flexShrink: 0 }}>
                                {item.distance != null ? `${item.distance.toFixed(2)} km` : '—'}
                              </span>
                            </div>
                            )}
                            {infoOnlyItem && (item.locationNote || item.LocationNote) ? (
                              <div
                                style={{
                                  marginTop: '6px',
                                  fontSize: '0.72rem',
                                  color: '#0369a1',
                                  lineHeight: 1.35,
                                }}
                              >
                                {item.locationNote || item.LocationNote}
                              </div>
                            ) : null}
                            {infoOnlyItem &&
                            isPolygon &&
                            (item.containsSearchedLocation != null ||
                              item.ContainsSearchedLocation != null) ? (
                              <div style={{ marginTop: '4px', fontSize: '0.68rem', color: '#6b7280' }}>
                                {(item.containsSearchedLocation ?? item.ContainsSearchedLocation)
                                  ? t('details.polygonInsideLocation', 'Lokacija je unutar ovog poligona')
                                  : t('details.polygonOutsideLocation', 'Lokacija nije unutar ovog poligona')}
                              </div>
                            ) : null}
                            {configFriendlyLabel(item) || showAttrBlock ? (
                              <>
                                {configFriendlyLabel(item) ? (
                                  <div
                                    style={{
                                      marginTop: '6px',
                                      fontSize: '0.8125rem',
                                      fontWeight: 600,
                                      color: '#0f172a',
                                      lineHeight: 1.35,
                                    }}
                                  >
                                    {configFriendlyLabel(item)}
                                  </div>
                                ) : null}
                                {showAttrBlock ? renderItemAttributeRows(item) : null}
                              </>
                            ) : null}
                            {item.tableName ? (
                              <div
                                style={{
                                  marginTop: '4px',
                                  fontSize: '0.65rem',
                                  color: '#94a3b8',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                <span style={{ fontWeight: 500 }}>Izvor:</span>
                                <span style={{
                                  backgroundColor: '#f1f5f9',
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  color: '#64748b',
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                  letterSpacing: '-0.01em',
                                }}>
                                  {item.tableName}
                                </span>
                              </div>
                            ) : null}
                            {isPolygon && isPolygonLabelDebugEnabled() ? (
                              <div
                                title="Isključi: localStorage.removeItem('dreamdwell_debug_polygon_labels'); location.reload()"
                                style={{
                                  marginTop: '8px',
                                  padding: '8px 10px',
                                  fontSize: '0.65rem',
                                  lineHeight: 1.5,
                                  color: '#334155',
                                  background: '#f1f5f9',
                                  border: '1px dashed #94a3b8',
                                  borderRadius: '4px',
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                  wordBreak: 'break-word',
                                }}
                              >
                                <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
                                  [debug poligoni] {category}
                                </div>
                                <div>
                                  table: <strong>{String(item.displayName ?? '—')}</strong>
                                  {' · '}
                                  polygonId: <strong>{item.polygonId ?? item.id ?? '—'}</strong>
                                  {' · '}
                                  categoryId: {String(item.categoryId ?? item.CategoryId ?? '—')}
                                </div>
                                <div style={{ marginTop: '4px' }}>
                                  userFriendlyName (API):{' '}
                                  {JSON.stringify(item.userFriendlyName ?? item.UserFriendlyName ?? null)}
                                </div>
                                <div style={{ marginTop: '4px' }}>
                                  naslov (getPolygonItemTitle): {JSON.stringify(getPolygonItemTitle(item))}
                                </div>
                                <div style={{ marginTop: '4px', opacity: 0.9 }}>
                                  columnValues[0]:{' '}
                                  {JSON.stringify((item.columnValues ?? item.ColumnValues)?.[0] ?? null)}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            };

            return (
              <>
                {sectionOrder.map((section) => (
                  <div key={section} style={{ marginBottom: hasRealSections ? '14px' : 0 }}>
                    {hasRealSections && (
                      <div
                        style={{
                          fontSize: '0.6875rem',
                          fontWeight: 600,
                          color: '#6b7280',
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          marginBottom: '8px',
                          paddingLeft: '2px',
                        }}
                      >
                        {section}
                      </div>
                    )}
                    {sectionBuckets[section].map((category) => renderCategoryCard(category))}
                  </div>
                ))}
              </>
            );
          })()}
          </div>
          )}
        </div>
      )}
      
      {!isLoading && !hasData && selectedAddress && (
        <div style={{
          textAlign: 'center',
          padding: '40px',
          backgroundColor: 'white',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0'
        }}>
          <div style={{
            width: '56px',
            height: '56px',
            margin: '0 auto 16px',
            borderRadius: '50%',
            backgroundColor: '#eff6ff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </div>
          <p style={{
            color: '#334155',
            fontSize: '1rem',
            fontWeight: '600',
            marginBottom: '6px'
          }}>
            {t('details.noItemsArea')}
          </p>
          <small style={{
            color: '#64748b',
            fontSize: '0.875rem'
          }}>
            {t('details.noItemsHint')}
          </small>
        </div>
      )}
      
      {!selectedAddress && (
        <div style={{
          textAlign: 'center',
          padding: '40px',
          backgroundColor: 'white',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
          margin: '16px 0'
        }}>
          <div style={{
            width: '56px',
            height: '56px',
            margin: '0 auto 16px',
            borderRadius: '50%',
            backgroundColor: '#eff6ff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
          </div>
          <p style={{
            color: '#334155',
            fontSize: '1rem',
            fontWeight: '600',
            marginBottom: '6px'
          }}>
            {t('details.searchAddressHint')}
          </p>
          <small style={{ color: '#64748b', fontSize: '0.875rem' }}>
            {t('details.searchAddressSubHint', 'Pretražite adresu ili kliknite na kartu za početak analize.')}
          </small>
        </div>
      )}
      </div>
    </div>
    </>
  );
};

export default AssetDetails;