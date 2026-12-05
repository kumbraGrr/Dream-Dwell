import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Map, {
  Marker,
  Popup,
  NavigationControl,
  FullscreenControl,
  ScaleControl,
  Source,
  Layer,
} from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import './MarketPriceMapViewer.css';

import API_BASE_URL from '../config/api';

const PROPERTY_LABELS = {
  stan: 'Stan',
  kuca: 'Kuća',
  zemljiste: 'Zemljište',
  poslovni_prostor: 'Poslovni prostor',
};

/** Dodatni stilovi karte (Carto GL) — bolji kontrast i čitljivost */
const BASEMAPS = [
  { id: 'light', label: 'Svijetla', url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' },
  { id: 'voyager', label: 'Voyager', url: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json' },
  { id: 'dark', label: 'Tamna', url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
];

/** €/m² iz zapisa (API ili cijena / površina) */
function effectivePpm2(p) {
  if (p == null) return null;
  const ppm = p.pricePerM2 ?? p.PricePerM2;
  if (ppm != null && Number.isFinite(Number(ppm))) return Number(ppm);
  const price = p.priceEur ?? p.PriceEur;
  const area = p.areaM2 ?? p.AreaM2;
  if (price != null && area != null && Number(area) > 0) return Number(price) / Number(area);
  return null;
}

/** Zeleno (jeftino) → crveno (skuplje), t ∈ [0,1] */
function lerpGreenRed(t) {
  const a = { r: 34, g: 197, b: 94 };
  const b = { r: 220, g: 38, b: 38 };
  const u = Math.max(0, Math.min(1, t));
  const R = Math.round(a.r + (b.r - a.r) * u);
  const G = Math.round(a.g + (b.g - a.g) * u);
  const B = Math.round(a.b + (b.b - a.b) * u);
  return `rgb(${R},${G},${B})`;
}

function priceColor(ppm2, minP, maxP) {
  if (ppm2 == null || !Number.isFinite(ppm2)) return '#94a3b8';
  if (minP == null || maxP == null || maxP <= minP) return lerpGreenRed(0.5);
  const t = (ppm2 - minP) / (maxP - minP);
  return lerpGreenRed(t);
}

/** Sortirani niz brojeva, p u [0,100] */
function percentileFromSorted(sortedAsc, p) {
  if (!sortedAsc.length) return null;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const u = Math.max(0, Math.min(100, p)) / 100;
  const idx = u * (sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

const fmtPrice = (v) => v != null ? `${Number(v).toLocaleString('hr-HR')} €` : '-';

/** Medijan sortiranog brojčanog polja */
function medianSorted(sortedAsc) {
  if (!sortedAsc.length) return null;
  const n = sortedAsc.length;
  const mid = Math.floor(n / 2);
  return n % 2 ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

/** Rasponi ukupne tražene cijene (€) — tipični tržišni segmenti */
const TOTAL_PRICE_BANDS = [
  { id: 't1', label: 'do 100 000 €', match: (e) => e <= 100000 },
  { id: 't2', label: '100 001 – 150 000 €', match: (e) => e > 100000 && e <= 150000 },
  { id: 't3', label: '150 001 – 200 000 €', match: (e) => e > 150000 && e <= 200000 },
  { id: 't4', label: '200 001 – 300 000 €', match: (e) => e > 200000 && e <= 300000 },
  { id: 't5', label: '300 001 – 500 000 €', match: (e) => e > 300000 && e <= 500000 },
  { id: 't6', label: 'iznad 500 000 €', match: (e) => e > 500000 },
];

/** Rasponi €/m² za oglase s izračunljivim €/m² */
const PPM2_BANDS = [
  { id: 'm1', label: 'do 2 000 €/m²', match: (v) => v <= 2000 },
  { id: 'm2', label: '2 001 – 3 000 €/m²', match: (v) => v > 2000 && v <= 3000 },
  { id: 'm3', label: '3 001 – 4 000 €/m²', match: (v) => v > 3000 && v <= 4000 },
  { id: 'm4', label: '4 001 – 5 000 €/m²', match: (v) => v > 4000 && v <= 5000 },
  { id: 'm5', label: 'iznad 5 000 €/m²', match: (v) => v > 5000 },
];

/** Ukupna hex lokacijska ocjena (precomputed H3, skala tipično 1–10) */
const HEX_SCORE_BANDS = [
  { id: 'hx1', label: 'Ukupna hex ocjena < 5', match: (s) => s < 5 },
  { id: 'hx2', label: '5 – 6,5', match: (s) => s >= 5 && s < 6.5 },
  { id: 'hx3', label: '6,5 – 8', match: (s) => s >= 6.5 && s < 8 },
  { id: 'hx4', label: '≥ 8', match: (s) => s >= 8 },
];

const ZGZ_BOUNDS = { south: 45.5, north: 46.2, west: 15.3, east: 16.7 };
const MAX_HEX_LINKED_LISTINGS = 400;

const MarketPriceMapViewer = () => {
  const [prices, setPrices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [basemap, setBasemap] = useState('light');

  const [filterType, setFilterType] = useState('all');
  const [filterNewBuild, setFilterNewBuild] = useState('all');
  const [filterMinPrice, setFilterMinPrice] = useState('');
  const [filterMaxPrice, setFilterMaxPrice] = useState('');
  const [filterMinArea, setFilterMinArea] = useState('');
  const [filterMaxArea, setFilterMaxArea] = useState('');

  const [hoveredId, setHoveredId] = useState(null);
  const [showList, setShowList] = useState(true);
  /** Kružići oglasa na karti (toplina i naselja mogu ostati uključeni) */
  const [showPropertyMarkers, setShowPropertyMarkers] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  /** true = min/max €/m² iz filtriranih podataka; false = ručni unos (uža skala = više kontrasta) */
  const [useAutoColorRange, setUseAutoColorRange] = useState(true);
  const [manualMinStr, setManualMinStr] = useState('');
  const [manualMaxStr, setManualMaxStr] = useState('');
  const [settlementGeoJson, setSettlementGeoJson] = useState(null);
  const [settlementStatsLoading, setSettlementStatsLoading] = useState(false);
  const [settlementStatsError, setSettlementStatsError] = useState(null);
  const [showSettlementPolygons, setShowSettlementPolygons] = useState(true);
  /** Zeleno → crveno po €/m²; isključeno = neutralni sivi fill */
  const [settlementChoropleth, setSettlementChoropleth] = useState(true);
  /**
   * Raspon boja za poligone naselja:
   * match_points — kao legenda za točke;
   * settlements_full — min/max prosjeka €/m² po naseljima;
   * settlements_p10_p90 — percentili (manje „spljošteno" od ekstrema);
   * manual — vlastiti min/max samo za naselja.
   */
  const [settlementRangeKind, setSettlementRangeKind] = useState('settlements_p10_p90');
  const [settlementManualMinStr, setSettlementManualMinStr] = useState('');
  const [settlementManualMaxStr, setSettlementManualMaxStr] = useState('');
  const [selectedSettlementProps, setSelectedSettlementProps] = useState(null);
  const [settlementPopupLngLat, setSettlementPopupLngLat] = useState(null);

  const [opcinaGeoJson, setOpcinaGeoJson] = useState(null);
  const [opcinaStatsLoading, setOpcinaStatsLoading] = useState(false);
  const [opcinaStatsError, setOpcinaStatsError] = useState(null);
  const [showOpcinaPolygons, setShowOpcinaPolygons] = useState(false);
  const [opcinaChoropleth, setOpcinaChoropleth] = useState(true);
  const [opcinaRangeKind, setOpcinaRangeKind] = useState('settlements_p10_p90');
  const [opcinaManualMinStr, setOpcinaManualMinStr] = useState('');
  const [opcinaManualMaxStr, setOpcinaManualMaxStr] = useState('');
  const [selectedOpcinaProps, setSelectedOpcinaProps] = useState(null);
  const [opcinaPopupLngLat, setOpcinaPopupLngLat] = useState(null);

  const mapRef = useRef(null);

  const [hexCrossLoading, setHexCrossLoading] = useState(false);
  const [hexCrossError, setHexCrossError] = useState(null);
  const [hexCrossData, setHexCrossData] = useState(null);

  const [openSections, setOpenSections] = useState({
    filters: true,
    layers: true,
    colorRange: false,
    analysis: false,
    hexCross: true,
    settlements: false,
    opcine: false,
  });
  const toggleSection = (key) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  useEffect(() => {
    const timer = setTimeout(() => {
      if (mapRef.current) {
        mapRef.current.resize();
      }
    }, 200);
    return () => clearTimeout(timer);
  }, []);

  const getHeaders = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${window.keycloak?.token || ''}`,
  });

  const loadPrices = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/MarketPrice`, { headers: getHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setPrices(await res.json());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPrices(); }, [loadPrices]);

  const loadSettlementGeoJson = useCallback(async () => {
    setSettlementStatsLoading(true);
    setSettlementStatsError(null);
    try {
      const params = new URLSearchParams();
      if (filterType !== 'all') params.set('propertyType', filterType);
      const qs = params.toString();
      const res = await fetch(
        `${API_BASE_URL}/MarketPrice/stats-by-settlement/geojson${qs ? `?${qs}` : ''}`,
        { headers: getHeaders() }
      );
      if (res.status === 404) {
        const text = await res.text();
        setSettlementGeoJson(null);
        setSettlementStatsError(text || 'Tablica naselja nije dostupna (provjerite PostGIS / SettlementsSpatial).');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const fc = data?.type === 'FeatureCollection' && Array.isArray(data.features) ? data : null;
      setSettlementGeoJson(fc);
    } catch (e) {
      setSettlementStatsError(e.message || 'Greška pri učitavanju naselja.');
      setSettlementGeoJson(null);
    } finally {
      setSettlementStatsLoading(false);
    }
  }, [filterType]);

  useEffect(() => {
    if (!loading && !error) loadSettlementGeoJson();
  }, [loading, error, loadSettlementGeoJson]);

  const loadOpcinaGeoJson = useCallback(async () => {
    setOpcinaStatsLoading(true);
    setOpcinaStatsError(null);
    try {
      const params = new URLSearchParams();
      if (filterType !== 'all') params.set('propertyType', filterType);
      const qs = params.toString();
      const res = await fetch(
        `${API_BASE_URL}/MarketPrice/stats-by-opcina/geojson${qs ? `?${qs}` : ''}`,
        { headers: getHeaders() }
      );
      if (res.status === 404) {
        const text = await res.text();
        setOpcinaGeoJson(null);
        setOpcinaStatsError(text || 'Tablica Admin_opcine nije dostupna (provjerite PostGIS / migraciju).');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const fc = data?.type === 'FeatureCollection' && Array.isArray(data.features) ? data : null;
      setOpcinaGeoJson(fc);
    } catch (e) {
      setOpcinaStatsError(e.message || 'Greška pri učitavanju općina.');
      setOpcinaGeoJson(null);
    } finally {
      setOpcinaStatsLoading(false);
    }
  }, [filterType]);

  useEffect(() => {
    if (!loading && !error) loadOpcinaGeoJson();
  }, [loading, error, loadOpcinaGeoJson]);

  const settlementStatsRows = useMemo(() => {
    const feats = settlementGeoJson?.features;
    if (!feats?.length) return [];
    return feats.map((f) => {
      const p = f.properties || {};
      return {
        settlementId: p.settlementId,
        settlementName: p.settlementName ?? '—',
        listingCount: p.listingCount ?? 0,
        avgPriceEur: p.avgPriceEur,
        avgPricePerM2: p.avgPricePerM2,
      };
    });
  }, [settlementGeoJson]);

  const opcinaStatsRows = useMemo(() => {
    const feats = opcinaGeoJson?.features;
    if (!feats?.length) return [];
    return feats.map((f) => {
      const p = f.properties || {};
      return {
        opcinaId: p.opcinaId,
        zaLabele: p.zaLabele,
        jmsIme: p.jmsIme,
        naziv: p.naziv,
        listingCount: p.listingCount ?? 0,
        avgPriceEur: p.avgPriceEur,
        avgPricePerM2: p.avgPricePerM2,
      };
    });
  }, [opcinaGeoJson]);

  const filtered = useMemo(() => {
    return prices.filter((p) => {
      if (filterType !== 'all' && p.propertyType !== filterType) return false;
      if (filterNewBuild === 'new' && !p.isNewBuild) return false;
      if (filterNewBuild === 'old' && p.isNewBuild) return false;
      if (filterMinPrice && p.priceEur < Number(filterMinPrice)) return false;
      if (filterMaxPrice && p.priceEur > Number(filterMaxPrice)) return false;
      if (filterMinArea && (p.areaM2 == null || p.areaM2 < Number(filterMinArea))) return false;
      if (filterMaxArea && (p.areaM2 == null || p.areaM2 > Number(filterMaxArea))) return false;
      return true;
    });
  }, [prices, filterType, filterNewBuild, filterMinPrice, filterMaxPrice, filterMinArea, filterMaxArea]);

  /** Stvarni min/max €/m² u filtriranom skupu (informativno + „Preuzmi") */
  const ppm2DataExtent = useMemo(() => {
    const vals = filtered.map(effectivePpm2).filter((v) => v != null && Number.isFinite(v));
    if (!vals.length) return { min: null, max: null };
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [filtered]);

  /** Raspon za boje markera i heatmap — može biti už od stvarnog podatkovnog raspona */
  const colorRange = useMemo(() => {
    const fallback = ppm2DataExtent;
    if (useAutoColorRange) return fallback;

    const parseHr = (s) => {
      if (s == null || String(s).trim() === '') return NaN;
      const n = Number(String(s).replace(/\s/g, '').replace(',', '.'));
      return n;
    };
    const a = parseHr(manualMinStr);
    const b = parseHr(manualMaxStr);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return fallback;
    return { min: a, max: b };
  }, [useAutoColorRange, manualMinStr, manualMaxStr, ppm2DataExtent]);

  const settlementPpm2Extent = useMemo(() => {
    const vals = settlementStatsRows
      .map((r) => r.avgPricePerM2)
      .filter((v) => v != null && Number.isFinite(Number(v)));
    if (!vals.length) return { min: null, max: null };
    return { min: Math.min(...vals.map(Number)), max: Math.max(...vals.map(Number)) };
  }, [settlementStatsRows]);

  const settlementPpm2Sorted = useMemo(() => {
    return settlementStatsRows
      .map((r) => r.avgPricePerM2)
      .filter((v) => v != null && Number.isFinite(Number(v)))
      .map(Number)
      .sort((a, b) => a - b);
  }, [settlementStatsRows]);

  /** Percentili prosjeka €/m² po naseljima (bolji kontrast kad par ekstrema „razvuče" skalu) */
  const settlementPpm2PercentileExtent = useMemo(() => {
    const vals = settlementPpm2Sorted;
    if (vals.length < 2) {
      const { min, max } = settlementPpm2Extent;
      return min != null && max != null ? { min, max } : { min: null, max: null };
    }
    const p10 = percentileFromSorted(vals, 10);
    const p90 = percentileFromSorted(vals, 90);
    if (p10 != null && p90 != null && p90 > p10) return { min: p10, max: p90 };
    return settlementPpm2Extent;
  }, [settlementPpm2Sorted, settlementPpm2Extent]);

  const normalizedSettlementGeoJson = useMemo(() => {
    const fc = settlementGeoJson;
    if (!fc?.features?.length) return fc;
    return {
      ...fc,
      features: fc.features.map((f) => {
        const p = f.properties || {};
        const raw = p.avgPricePerM2 ?? p.AvgPricePerM2;
        const n = raw == null || raw === '' ? null : Number(raw);
        return {
          ...f,
          properties: {
            ...p,
            avgPricePerM2: n != null && Number.isFinite(n) ? n : null,
          },
        };
      }),
    };
  }, [settlementGeoJson]);

  const parseHrNum = (s) => {
    if (s == null || String(s).trim() === '') return NaN;
    return Number(String(s).replace(/\s/g, '').replace(',', '.'));
  };

  /** Raspon boja za poligone naselja (ovisno o načinu) */
  const settlementColorRange = useMemo(() => {
    const fallback = () => {
      const { min, max } = settlementPpm2Extent;
      if (min != null && max != null && max > min) return { min, max };
      return colorRange;
    };
    switch (settlementRangeKind) {
      case 'match_points':
        return colorRange;
      case 'settlements_full':
        return fallback();
      case 'settlements_p10_p90': {
        const { min, max } = settlementPpm2PercentileExtent;
        if (min != null && max != null && max > min) return { min, max };
        return fallback();
      }
      case 'manual': {
        const a = parseHrNum(settlementManualMinStr);
        const b = parseHrNum(settlementManualMaxStr);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) return { min: a, max: b };
        return fallback();
      }
      default:
        return colorRange;
    }
  }, [
    settlementRangeKind,
    settlementManualMinStr,
    settlementManualMaxStr,
    settlementPpm2Extent,
    settlementPpm2PercentileExtent,
    colorRange,
  ]);

  /** MapLibre: više zaustavljanja = vidljivija razlika među sličnim €/m² */
  const settlementFillPaint = useMemo(() => {
    if (!settlementChoropleth) {
      return {
        'fill-color': 'rgba(148, 163, 184, 0.36)',
        'fill-opacity': 0.4,
      };
    }
    const min = settlementColorRange.min;
    const max = settlementColorRange.max;
    if (min == null || max == null) {
      return {
        'fill-color': 'rgba(148, 163, 184, 0.4)',
        'fill-opacity': 0.45,
      };
    }
    if (max <= min) {
      return {
        'fill-color': 'rgba(34, 197, 94, 0.52)',
        'fill-opacity': 0.5,
      };
    }
    const span = max - min;
    const s1 = min + span * 0.25;
    const s2 = min + span * 0.5;
    const s3 = min + span * 0.75;
    const ppmExpr = [
      'to-number',
      ['coalesce', ['get', 'avgPricePerM2'], ['get', 'AvgPricePerM2'], 0],
    ];
    return {
      'fill-color': [
        'interpolate',
        ['linear'],
        ppmExpr,
        min,
        'rgba(34, 197, 94, 0.58)',
        s1,
        'rgba(132, 204, 22, 0.58)',
        s2,
        'rgba(234, 179, 8, 0.62)',
        s3,
        'rgba(249, 115, 22, 0.6)',
        max,
        'rgba(220, 38, 38, 0.64)',
      ],
      'fill-opacity': 0.52,
    };
  }, [settlementChoropleth, settlementColorRange.min, settlementColorRange.max]);

  const settlementLinePaint = useMemo(
    () => ({
      'line-color': basemap === 'dark' ? 'rgba(226, 232, 240, 0.65)' : 'rgba(51, 65, 85, 0.75)',
      'line-width': 1.1,
      'line-opacity': 0.9,
    }),
    [basemap]
  );

  const opcinaPpm2Extent = useMemo(() => {
    const vals = opcinaStatsRows
      .map((r) => r.avgPricePerM2)
      .filter((v) => v != null && Number.isFinite(Number(v)));
    if (!vals.length) return { min: null, max: null };
    return { min: Math.min(...vals.map(Number)), max: Math.max(...vals.map(Number)) };
  }, [opcinaStatsRows]);

  const opcinaPpm2Sorted = useMemo(() => {
    return opcinaStatsRows
      .map((r) => r.avgPricePerM2)
      .filter((v) => v != null && Number.isFinite(Number(v)))
      .map(Number)
      .sort((a, b) => a - b);
  }, [opcinaStatsRows]);

  const opcinaPpm2PercentileExtent = useMemo(() => {
    const vals = opcinaPpm2Sorted;
    if (vals.length < 2) {
      const { min, max } = opcinaPpm2Extent;
      return min != null && max != null ? { min, max } : { min: null, max: null };
    }
    const p10 = percentileFromSorted(vals, 10);
    const p90 = percentileFromSorted(vals, 90);
    if (p10 != null && p90 != null && p90 > p10) return { min: p10, max: p90 };
    return opcinaPpm2Extent;
  }, [opcinaPpm2Sorted, opcinaPpm2Extent]);

  const normalizedOpcinaGeoJson = useMemo(() => {
    const fc = opcinaGeoJson;
    if (!fc?.features?.length) return fc;
    return {
      ...fc,
      features: fc.features.map((f) => {
        const p = f.properties || {};
        const raw = p.avgPricePerM2 ?? p.AvgPricePerM2;
        const n = raw == null || raw === '' ? null : Number(raw);
        return {
          ...f,
          properties: {
            ...p,
            avgPricePerM2: n != null && Number.isFinite(n) ? n : null,
          },
        };
      }),
    };
  }, [opcinaGeoJson]);

  const opcinaColorRange = useMemo(() => {
    const fallback = () => {
      const { min, max } = opcinaPpm2Extent;
      if (min != null && max != null && max > min) return { min, max };
      return colorRange;
    };
    switch (opcinaRangeKind) {
      case 'match_points':
        return colorRange;
      case 'settlements_full':
        return fallback();
      case 'settlements_p10_p90': {
        const { min, max } = opcinaPpm2PercentileExtent;
        if (min != null && max != null && max > min) return { min, max };
        return fallback();
      }
      case 'manual': {
        const a = parseHrNum(opcinaManualMinStr);
        const b = parseHrNum(opcinaManualMaxStr);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) return { min: a, max: b };
        return fallback();
      }
      default:
        return colorRange;
    }
  }, [
    opcinaRangeKind,
    opcinaManualMinStr,
    opcinaManualMaxStr,
    opcinaPpm2Extent,
    opcinaPpm2PercentileExtent,
    colorRange,
  ]);

  const opcinaFillPaint = useMemo(() => {
    if (!opcinaChoropleth) {
      return {
        'fill-color': 'rgba(99, 102, 241, 0.22)',
        'fill-opacity': 0.35,
      };
    }
    const min = opcinaColorRange.min;
    const max = opcinaColorRange.max;
    if (min == null || max == null) {
      return {
        'fill-color': 'rgba(99, 102, 241, 0.28)',
        'fill-opacity': 0.4,
      };
    }
    if (max <= min) {
      return {
        'fill-color': 'rgba(34, 197, 94, 0.52)',
        'fill-opacity': 0.5,
      };
    }
    const span = max - min;
    const s1 = min + span * 0.25;
    const s2 = min + span * 0.5;
    const s3 = min + span * 0.75;
    const ppmExpr = [
      'to-number',
      ['coalesce', ['get', 'avgPricePerM2'], ['get', 'AvgPricePerM2'], 0],
    ];
    return {
      'fill-color': [
        'interpolate',
        ['linear'],
        ppmExpr,
        min,
        'rgba(34, 197, 94, 0.58)',
        s1,
        'rgba(132, 204, 22, 0.58)',
        s2,
        'rgba(234, 179, 8, 0.62)',
        s3,
        'rgba(249, 115, 22, 0.6)',
        max,
        'rgba(220, 38, 38, 0.64)',
      ],
      'fill-opacity': 0.48,
    };
  }, [opcinaChoropleth, opcinaColorRange.min, opcinaColorRange.max]);

  const opcinaLinePaint = useMemo(
    () => ({
      'line-color': basemap === 'dark' ? 'rgba(165, 180, 252, 0.85)' : 'rgba(67, 56, 202, 0.82)',
      'line-width': 1.35,
      'line-opacity': 0.92,
    }),
    [basemap]
  );

  const heatmapGeoJson = useMemo(() => {
    const { min, max } = colorRange;
    const features = [];
    if (min == null || max == null) {
      return { type: 'FeatureCollection', features: [] };
    }
    const span = max > min ? max - min : 1;
    for (const p of filtered) {
      const lat = p.latitude ?? p.Latitude;
      const lon = p.longitude ?? p.Longitude;
      const ppm = effectivePpm2(p);
      if (ppm == null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const w = max > min ? (ppm - min) / span : 0.5;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] },
        properties: { w: Math.max(0, Math.min(1, w)), id: p.id },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [filtered, colorRange]);

  const stats = useMemo(() => {
    if (!filtered.length) return null;
    const ps = filtered.map((p) => p.priceEur ?? p.PriceEur).filter((x) => x != null);
    const areas = filtered.filter((p) => (p.areaM2 ?? p.AreaM2) != null).map((p) => p.areaM2 ?? p.AreaM2);
    const ppm2Vals = [];
    for (const p of filtered) {
      const v = effectivePpm2(p);
      if (v != null && Number.isFinite(v)) ppm2Vals.push(v);
    }
    const byPropertyType = {};
    let newBuild = 0;
    let oldBuild = 0;
    for (const p of filtered) {
      const t = p.propertyType ?? p.PropertyType ?? 'stan';
      byPropertyType[t] = (byPropertyType[t] || 0) + 1;
      const nb = p.isNewBuild ?? p.IsNewBuild;
      if (nb) newBuild += 1;
      else oldBuild += 1;
    }

    const psSorted = [...ps].sort((a, b) => a - b);
    const ppm2Sorted = [...ppm2Vals].sort((a, b) => a - b);
    const medianPrice = medianSorted(psSorted);
    const medianPpm2 = medianSorted(ppm2Sorted);

    const n = filtered.length;
    const totalPriceBands = TOTAL_PRICE_BANDS.map((band) => {
      let c = 0;
      for (const p of filtered) {
        const eur = p.priceEur ?? p.PriceEur;
        if (eur == null || !Number.isFinite(Number(eur))) continue;
        if (band.match(Number(eur))) c += 1;
      }
      return {
        ...band,
        count: c,
        pct: n > 0 ? (100 * c) / n : 0,
      };
    });

    const ppmDenom = ppm2Vals.length;
    const ppm2Bands = PPM2_BANDS.map((band) => {
      let c = 0;
      for (const p of filtered) {
        const v = effectivePpm2(p);
        if (v == null || !Number.isFinite(v)) continue;
        if (band.match(v)) c += 1;
      }
      return {
        ...band,
        count: c,
        /** Udio među oglasima s izračunljivim €/m² (suma redaka = taj skup) */
        pct: ppmDenom > 0 ? (100 * c) / ppmDenom : 0,
      };
    });

    const withListedPrice = ps.length;
    const withoutListedPrice = n - withListedPrice;

    return {
      count: n,
      avgPrice: ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null,
      medianPrice: medianPrice != null ? Math.round(medianPrice) : null,
      minPrice: ps.length ? Math.min(...ps) : null,
      maxPrice: ps.length ? Math.max(...ps) : null,
      avgArea: areas.length ? Math.round(areas.reduce((a, b) => a + b, 0) / areas.length) : null,
      /** Prosjek €/m² kao na karti (polje PricePerM2 ili cijena ÷ površina) */
      avgPpm2: ppm2Vals.length ? Math.round(ppm2Vals.reduce((a, b) => a + b, 0) / ppm2Vals.length) : null,
      medianPpm2: medianPpm2 != null ? Math.round(medianPpm2) : null,
      withPpm2: ppm2Vals.length,
      byPropertyType,
      newBuildCount: newBuild,
      oldBuildCount: oldBuild,
      withArea: areas.length,
      totalPriceBands,
      ppm2Bands,
      withListedPrice,
      withoutListedPrice,
    };
  }, [filtered]);

  const selected = selectedId != null ? filtered.find((p) => p.id === selectedId) : null;

  const syncColorRangeFromData = useCallback(() => {
    if (ppm2DataExtent.min == null || ppm2DataExtent.max == null) return;
    setManualMinStr(String(Math.round(ppm2DataExtent.min)));
    setManualMaxStr(String(Math.round(ppm2DataExtent.max)));
  }, [ppm2DataExtent]);

  const loadHexPriceCrossSection = useCallback(async () => {
    setHexCrossLoading(true);
    setHexCrossError(null);
    try {
      const withCoords = filtered.filter((p) => {
        const lat = p.latitude ?? p.Latitude;
        const lon = p.longitude ?? p.Longitude;
        return Number.isFinite(lat) && Number.isFinite(lon);
      });

      const inZg = withCoords.filter((p) => {
        const lat = p.latitude ?? p.Latitude;
        const lon = p.longitude ?? p.Longitude;
        return (
          lat >= ZGZ_BOUNDS.south &&
          lat <= ZGZ_BOUNDS.north &&
          lon >= ZGZ_BOUNDS.west &&
          lon <= ZGZ_BOUNDS.east
        );
      });

      const skippedOutOfZg = withCoords.length - inZg.length;
      const skippedCap = Math.max(0, inZg.length - MAX_HEX_LINKED_LISTINGS);
      const sample = inZg.slice(0, MAX_HEX_LINKED_LISTINGS);

      if (sample.length === 0) {
        setHexCrossData({
          empty: true,
          totalWithCoords: withCoords.length,
          skippedOutOfZg,
          skippedCap: 0,
        });
        return;
      }

      const listingIds = sample.map((p) => p.id ?? p.Id).filter((id) => id != null);
      const res = await fetch(`${API_BASE_URL}/MarketPrice/hex-opcina-cross`, {
        method: 'POST',
        headers: { ...getHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingIds }),
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(t || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const rowById = new Map((data.rows || []).map((r) => [r.listingId ?? r.ListingId, r]));
      const paired = sample.map((listing) => {
        const r = rowById.get(listing.id ?? listing.Id);
        const found =
          r?.foundHex &&
          (r?.totalScore ?? r?.TotalScore) != null &&
          Number.isFinite(Number(r.totalScore ?? r.TotalScore));
        const score = r?.totalScore ?? r?.TotalScore;
        return {
          listing,
          hexRow: { found, Found: found, score, Score: score },
        };
      });
      let noHexData = 0;
      for (const { hexRow } of paired) {
        if (!hexRow.found) noHexData += 1;
      }

      const bands = HEX_SCORE_BANDS.map((def) => {
        const matched = paired.filter(({ hexRow }) => {
          if (!hexRow.found) return false;
          const s = hexRow.score ?? hexRow.Score;
          if (s == null || !Number.isFinite(Number(s))) return false;
          return def.match(Number(s));
        });
        const prices = matched
          .map(({ listing }) => listing.priceEur ?? listing.PriceEur)
          .filter((x) => x != null && Number.isFinite(Number(x)))
          .map(Number);
        const ps = [...prices].sort((a, b) => a - b);
        const ppm = matched
          .map(({ listing }) => effectivePpm2(listing))
          .filter((x) => x != null && Number.isFinite(x));
        return {
          id: def.id,
          label: def.label,
          count: matched.length,
          avgPrice: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
          medianPrice: ps.length ? Math.round(medianSorted(ps)) : null,
          avgPpm2: ppm.length ? Math.round(ppm.reduce((a, b) => a + b, 0) / ppm.length) : null,
          withPpm2: ppm.length,
        };
      });

      setHexCrossData({
        empty: false,
        resolution: data.resolution,
        version: data.scoringVersion,
        versionSource: data.scoringVersionSource,
        usedCount: data.usedCount ?? sample.length,
        totalWithCoords: withCoords.length,
        skippedOutOfZg,
        skippedCap,
        noHexData,
        bands,
        counts: data.counts,
        opcinaSummary: data.opcinaSummary,
        hexLookupMode: data.hexLookupMode,
      });
    } catch (e) {
      setHexCrossError(e.message || 'Greška pri hex presjeku.');
      setHexCrossData(null);
    } finally {
      setHexCrossLoading(false);
    }
  }, [filtered]);

  useEffect(() => {
    setHexCrossData(null);
    setHexCrossError(null);
  }, [filtered]);

  // ── Hex auto-load: when section opens and data not yet loaded (mora biti prije ranih return — rules-of-hooks) ──
  const prevHexOpen = React.useRef(openSections.hexCross);
  React.useEffect(() => {
    if (openSections.hexCross && !prevHexOpen.current && !hexCrossData && !hexCrossLoading && stats && stats.count > 0) {
      loadHexPriceCrossSection();
    }
    prevHexOpen.current = openSections.hexCross;
  }, [openSections.hexCross, hexCrossData, hexCrossLoading, stats, loadHexPriceCrossSection]);

  const mapStyle = BASEMAPS.find((b) => b.id === basemap)?.url || BASEMAPS[0].url;
  const isDark = basemap === 'dark';

  if (loading) return <div className="mpm-loading">Učitavanje podataka...</div>;
  if (error) return <div className="mpm-error">Greška: {error}</div>;

  const SectionHeader = ({ label, sectionKey, badge }) => (
    <button
      type="button"
      className="mpm-section-header"
      onClick={() => toggleSection(sectionKey)}
      aria-expanded={openSections[sectionKey]}
    >
      <span className="mpm-section-title">{label}</span>
      {badge != null && <span className="mpm-section-badge">{badge}</span>}
      <span className={`mpm-section-chevron ${openSections[sectionKey] ? 'open' : ''}`}>›</span>
    </button>
  );

  return (
    <div className="mpm-container">
      {/* Sidebar */}
      <div className={`mpm-sidebar ${isDark ? 'dark' : ''}`}>

        {/* Header */}
        <div className="mpm-sidebar-header">
          <h3>Tržišne cijene</h3>
          <span className="mpm-badge">{filtered.length} / {prices.length}</span>
        </div>

        {/* ── FILTRI ────────────────────────────────────────────── */}
        <SectionHeader label="Filtri" sectionKey="filters" />
        {openSections.filters && (
          <div className="mpm-section-body mpm-filters">
            <div className="mpm-filter-group">
              <label>Tip nekretnine</label>
              <select value={filterType} onChange={(e) => setFilterType(e.target.value)}>
                <option value="all">Svi tipovi</option>
                {Object.entries(PROPERTY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div className="mpm-filter-group">
              <label>Gradnja</label>
              <select value={filterNewBuild} onChange={(e) => setFilterNewBuild(e.target.value)}>
                <option value="all">Sve</option>
                <option value="new">Novogradnja</option>
                <option value="old">Starogradnja</option>
              </select>
            </div>
            <div className="mpm-filter-row">
              <div className="mpm-filter-group half">
                <label>Min cijena</label>
                <input type="number" placeholder="€" value={filterMinPrice}
                  onChange={(e) => setFilterMinPrice(e.target.value)} />
              </div>
              <div className="mpm-filter-group half">
                <label>Max cijena</label>
                <input type="number" placeholder="€" value={filterMaxPrice}
                  onChange={(e) => setFilterMaxPrice(e.target.value)} />
              </div>
            </div>
            <div className="mpm-filter-row">
              <div className="mpm-filter-group half">
                <label>Min m²</label>
                <input type="number" placeholder="m²" value={filterMinArea}
                  onChange={(e) => setFilterMinArea(e.target.value)} />
              </div>
              <div className="mpm-filter-group half">
                <label>Max m²</label>
                <input type="number" placeholder="m²" value={filterMaxArea}
                  onChange={(e) => setFilterMaxArea(e.target.value)} />
              </div>
            </div>
          </div>
        )}

        {/* ── SLOJEVI KARTE ──────────────────────────────────────── */}
        <SectionHeader label="Slojevi karte" sectionKey="layers" />
        {openSections.layers && (
          <div className="mpm-section-body mpm-layers-body">

            {/* Point + heatmap toggles */}
            <div className="mpm-layer-group">
              <label className="mpm-toggle-label">
                <input type="checkbox" checked={showPropertyMarkers}
                  onChange={(e) => setShowPropertyMarkers(e.target.checked)} />
                <span>Točke nekretnina</span>
              </label>
              <label className="mpm-toggle-label">
                <input type="checkbox" checked={showHeatmap}
                  onChange={(e) => setShowHeatmap(e.target.checked)} />
                <span>Toplinska karta (gustoća × €/m²)</span>
              </label>
            </div>

            <div className="mpm-layer-divider" />

            {/* Settlement polygons */}
            <div className="mpm-layer-group">
              <label className="mpm-toggle-label mpm-toggle-label--bold">
                <input type="checkbox" checked={showSettlementPolygons}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setShowSettlementPolygons(v);
                    if (!v) { setSelectedSettlementProps(null); setSettlementPopupLngLat(null); }
                  }} />
                <span>Poligoni naselja</span>
              </label>
              {showSettlementPolygons && (
                <div className="mpm-sub-layer">
                  <label className="mpm-toggle-label">
                    <input type="checkbox" checked={settlementChoropleth}
                      onChange={(e) => setSettlementChoropleth(e.target.checked)} />
                    <span>Bojaj po prosj. €/m²</span>
                  </label>
                  {settlementChoropleth && (
                    <div className="mpm-range-mode">
                      <span className="mpm-range-label">Raspon boja</span>
                      {[
                        ['match_points', 'Kao točke'],
                        ['settlements_full', 'Min–max naselja'],
                        ['settlements_p10_p90', 'P10–P90 (više kontrasta)'],
                        ['manual', 'Ručno'],
                      ].map(([val, lbl]) => (
                        <label key={val} className="mpm-radio-row">
                          <input type="radio" name="settlementRange"
                            checked={settlementRangeKind === val}
                            onChange={() => setSettlementRangeKind(val)} />
                          {lbl}
                        </label>
                      ))}
                      {settlementRangeKind === 'settlements_p10_p90' && settlementPpm2PercentileExtent.min != null && (
                        <p className="mpm-range-hint">
                          {Math.round(settlementPpm2PercentileExtent.min).toLocaleString('hr-HR')} – {Math.round(settlementPpm2PercentileExtent.max).toLocaleString('hr-HR')} €/m²
                        </p>
                      )}
                      {settlementRangeKind === 'settlements_full' && settlementPpm2Extent.min != null && (
                        <p className="mpm-range-hint">
                          {Math.round(settlementPpm2Extent.min).toLocaleString('hr-HR')} – {Math.round(settlementPpm2Extent.max).toLocaleString('hr-HR')} €/m²
                        </p>
                      )}
                      {settlementRangeKind === 'manual' && (
                        <div className="mpm-filter-row" style={{ marginTop: 4 }}>
                          <div className="mpm-filter-group half">
                            <label>Min €/m²</label>
                            <input type="text" inputMode="decimal" placeholder="2000"
                              value={settlementManualMinStr} onChange={(e) => setSettlementManualMinStr(e.target.value)} />
                          </div>
                          <div className="mpm-filter-group half">
                            <label>Max €/m²</label>
                            <input type="text" inputMode="decimal" placeholder="5000"
                              value={settlementManualMaxStr} onChange={(e) => setSettlementManualMaxStr(e.target.value)} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mpm-layer-divider" />

            {/* Opcina polygons */}
            <div className="mpm-layer-group">
              <label className="mpm-toggle-label mpm-toggle-label--bold">
                <input type="checkbox" checked={showOpcinaPolygons}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setShowOpcinaPolygons(v);
                    if (!v) { setSelectedOpcinaProps(null); setOpcinaPopupLngLat(null); }
                  }} />
                <span>Poligoni općina</span>
              </label>
              {showOpcinaPolygons && (
                <div className="mpm-sub-layer">
                  <label className="mpm-toggle-label">
                    <input type="checkbox" checked={opcinaChoropleth}
                      onChange={(e) => setOpcinaChoropleth(e.target.checked)} />
                    <span>Bojaj po prosj. €/m²</span>
                  </label>
                  {opcinaChoropleth && (
                    <div className="mpm-range-mode">
                      <span className="mpm-range-label">Raspon boja</span>
                      {[
                        ['match_points', 'Kao točke'],
                        ['settlements_full', 'Min–max općina'],
                        ['settlements_p10_p90', 'P10–P90 (više kontrasta)'],
                        ['manual', 'Ručno'],
                      ].map(([val, lbl]) => (
                        <label key={val} className="mpm-radio-row">
                          <input type="radio" name="opcinaRange"
                            checked={opcinaRangeKind === val}
                            onChange={() => setOpcinaRangeKind(val)} />
                          {lbl}
                        </label>
                      ))}
                      {opcinaRangeKind === 'settlements_p10_p90' && opcinaPpm2PercentileExtent.min != null && (
                        <p className="mpm-range-hint">
                          {Math.round(opcinaPpm2PercentileExtent.min).toLocaleString('hr-HR')} – {Math.round(opcinaPpm2PercentileExtent.max).toLocaleString('hr-HR')} €/m²
                        </p>
                      )}
                      {opcinaRangeKind === 'settlements_full' && opcinaPpm2Extent.min != null && (
                        <p className="mpm-range-hint">
                          {Math.round(opcinaPpm2Extent.min).toLocaleString('hr-HR')} – {Math.round(opcinaPpm2Extent.max).toLocaleString('hr-HR')} €/m²
                        </p>
                      )}
                      {opcinaRangeKind === 'manual' && (
                        <div className="mpm-filter-row" style={{ marginTop: 4 }}>
                          <div className="mpm-filter-group half">
                            <label>Min €/m²</label>
                            <input type="text" inputMode="decimal" placeholder="2000"
                              value={opcinaManualMinStr} onChange={(e) => setOpcinaManualMinStr(e.target.value)} />
                          </div>
                          <div className="mpm-filter-group half">
                            <label>Max €/m²</label>
                            <input type="text" inputMode="decimal" placeholder="5000"
                              value={opcinaManualMaxStr} onChange={(e) => setOpcinaManualMaxStr(e.target.value)} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mpm-layer-divider" />

            {/* Compact color range */}
            <div className="mpm-color-range mpm-color-range--compact">
              <div className="mpm-range-label" style={{ marginBottom: 4 }}>Raspon boja točaka (€/m²)</div>
              <label className="mpm-toggle-label" style={{ marginBottom: 4 }}>
                <input type="checkbox" checked={useAutoColorRange}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setUseAutoColorRange(on);
                    if (!on && ppm2DataExtent.min != null) {
                      setManualMinStr(String(Math.round(ppm2DataExtent.min)));
                      setManualMaxStr(String(Math.round(ppm2DataExtent.max)));
                    }
                  }} />
                <span>Auto (min–max filtra)</span>
              </label>
              <div className="mpm-filter-row">
                <div className="mpm-filter-group half">
                  <label>Min (zeleno)</label>
                  <input type="text" inputMode="decimal" placeholder="1800"
                    value={useAutoColorRange ? (ppm2DataExtent.min != null ? String(Math.round(ppm2DataExtent.min)) : '') : manualMinStr}
                    disabled={useAutoColorRange} onChange={(e) => setManualMinStr(e.target.value)} />
                </div>
                <div className="mpm-filter-group half">
                  <label>Max (crveno)</label>
                  <input type="text" inputMode="decimal" placeholder="4200"
                    value={useAutoColorRange ? (ppm2DataExtent.max != null ? String(Math.round(ppm2DataExtent.max)) : '') : manualMaxStr}
                    disabled={useAutoColorRange} onChange={(e) => setManualMaxStr(e.target.value)} />
                </div>
              </div>
              {!useAutoColorRange && (
                <button type="button" className="mpm-btn-linkish" onClick={syncColorRangeFromData}
                  disabled={ppm2DataExtent.min == null}>
                  Preuzmi iz podataka
                </button>
              )}
            </div>

            {/* Mini legend */}
            <div className="mpm-mini-legend">
              <div className="mpm-gradient-bar" aria-hidden />
              <div className="mpm-gradient-labels">
                <span>{colorRange.min != null ? `${Math.round(colorRange.min).toLocaleString('hr-HR')} €/m²` : '—'}</span>
                <span>{colorRange.max != null ? `${Math.round(colorRange.max).toLocaleString('hr-HR')} €/m²` : '—'}</span>
              </div>
            </div>

          </div>
        )}

        {/* ── BASEMAP ───────────────────────────────────────────── */}
        <div className="mpm-basemap-row">
          {BASEMAPS.map((b) => (
            <button key={b.id}
              className={`mpm-basemap-btn ${basemap === b.id ? 'active' : ''}`}
              onClick={() => setBasemap(b.id)}>
              {b.label}
            </button>
          ))}
        </div>

        {/* ── ANALIZA SKUPA ─────────────────────────────────────── */}
        <SectionHeader
          label="Analiza skupa"
          sectionKey="analysis"
          badge={stats ? stats.count : null}
        />
        {openSections.analysis && stats && (
          <div className="mpm-section-body">
            <div className="mpm-stat-grid">
              <div className="mpm-stat-card">
                <span className="mpm-stat-card-label">Prosj. €/m²</span>
                <span className="mpm-stat-card-value">{stats.avgPpm2 != null ? `${stats.avgPpm2.toLocaleString('hr-HR')}` : '—'}</span>
              </div>
              <div className="mpm-stat-card">
                <span className="mpm-stat-card-label">Medijan €/m²</span>
                <span className="mpm-stat-card-value">{stats.medianPpm2 != null ? `${stats.medianPpm2.toLocaleString('hr-HR')}` : '—'}</span>
              </div>
              <div className="mpm-stat-card">
                <span className="mpm-stat-card-label">Prosj. cijena</span>
                <span className="mpm-stat-card-value">{stats.avgPrice != null ? fmtPrice(stats.avgPrice) : '—'}</span>
              </div>
              <div className="mpm-stat-card">
                <span className="mpm-stat-card-label">Medijan cijene</span>
                <span className="mpm-stat-card-value">{stats.medianPrice != null ? fmtPrice(stats.medianPrice) : '—'}</span>
              </div>
            </div>
            <div className="mpm-stat-row-list">
              {stats.minPrice != null && (
                <div className="mpm-stat">
                  <span className="mpm-stat-label">Raspon cijena</span>
                  <span className="mpm-stat-value">{fmtPrice(stats.minPrice)} – {fmtPrice(stats.maxPrice)}</span>
                </div>
              )}
              {stats.avgArea != null && (
                <div className="mpm-stat">
                  <span className="mpm-stat-label">Prosj. m²</span>
                  <span className="mpm-stat-value">{stats.avgArea} m²</span>
                </div>
              )}
              <div className="mpm-stat">
                <span className="mpm-stat-label">Novogradnja / Staro</span>
                <span className="mpm-stat-value">{stats.newBuildCount} / {stats.oldBuildCount}</span>
              </div>
              <div className="mpm-stat">
                <span className="mpm-stat-label">S €/m² podacima</span>
                <span className="mpm-stat-value">{stats.withPpm2} / {stats.count}</span>
              </div>
            </div>
            <p className="mpm-analysis-note" style={{ marginTop: 4 }}>
              {Object.entries(stats.byPropertyType).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
                .map(([k, n]) => `${PROPERTY_LABELS[k] || k}: ${n}`).join(' · ') || '—'}
            </p>
            <div className="mpm-band-table-wrap">
              <div className="mpm-band-table-caption">Ukupna cijena (€)</div>
              <table className="mpm-band-table">
                <thead><tr><th>Raspon</th><th>n</th><th>%</th></tr></thead>
                <tbody>
                  {stats.totalPriceBands.map((row) => (
                    <tr key={row.id}>
                      <td>{row.label}</td>
                      <td>{row.count}</td>
                      <td>{row.count > 0 ? `${row.pct.toFixed(1)} %` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stats.withPpm2 > 0 && (
              <div className="mpm-band-table-wrap">
                <div className="mpm-band-table-caption">€/m² distribucija</div>
                <table className="mpm-band-table">
                  <thead><tr><th>Raspon</th><th>n</th><th>%</th></tr></thead>
                  <tbody>
                    {stats.ppm2Bands.map((row) => (
                      <tr key={row.id}>
                        <td>{row.label}</td>
                        <td>{row.count}</td>
                        <td>{row.count > 0 ? `${row.pct.toFixed(1)} %` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {openSections.analysis && !stats && (
          <div className="mpm-section-body">
            <p className="mpm-analysis-note mpm-analysis-note--warn">Nema oglasa u aktivnom filtru.</p>
          </div>
        )}

        {/* ── HEX × 15-MINUTNI GRAD ─────────────────────────────── */}
        <SectionHeader label="Hex × 15-minutni grad" sectionKey="hexCross" />
        {openSections.hexCross && (
          <div className="mpm-section-body mpm-hex-section">
            <p className="mpm-analysis-note">
              Uspoređuje urbanu dostupnost (H3 hex ocjena) s tržišnim cijenama.
              Svaki oglas se sparuje s najbližim hex indeksom iz baze{' '}
              <code>hex_scores</code>. Uzorak: do {MAX_HEX_LINKED_LISTINGS} oglasa u ZGŽ okviru.
            </p>
            <div className="mpm-hex-actions">
              <button
                type="button"
                className="mpm-hex-cross-btn"
                onClick={() => loadHexPriceCrossSection()}
                disabled={hexCrossLoading || !stats || stats.count === 0}
              >
                {hexCrossLoading ? (
                  <><span className="mpm-hex-spinner" />Učitavanje…</>
                ) : hexCrossData ? '↺ Osvježi' : 'Učitaj analizu'}
              </button>
              {hexCrossData && !hexCrossData.empty && (
                <span className="mpm-hex-meta">
                  H3 res {hexCrossData.resolution} · {hexCrossData.usedCount} oglasa
                  {hexCrossData.noHexData > 0 && ` · ${hexCrossData.noHexData} bez hexa`}
                </span>
              )}
            </div>
            {hexCrossError && (
              <div className="mpm-settlements-err" style={{ marginTop: 8 }}>{hexCrossError}</div>
            )}
            {hexCrossData?.empty && (
              <p className="mpm-analysis-note mpm-analysis-note--warn">
                Nema oglasa s koordinatama u ZGŽ pokrivenosti.
                {hexCrossData.skippedOutOfZg > 0 && ` (${hexCrossData.skippedOutOfZg} izvan okvira)`}
              </p>
            )}
            {hexCrossData && !hexCrossData.empty && hexCrossData.bands && (() => {
              const validBands = hexCrossData.bands.filter((b) => b.count > 0);
              const maxPpm2 = Math.max(...validBands.map((b) => b.avgPpm2 ?? 0).filter(Boolean));
              const maxPrice = Math.max(...validBands.map((b) => b.avgPrice ?? 0).filter(Boolean));
              const scoreBandColor = (label) => {
                if (label.includes('< 5')) return { bg: '#fee2e2', text: '#991b1b', bar: '#ef4444' };
                if (label.includes('5–7')) return { bg: '#fef3c7', text: '#92400e', bar: '#f59e0b' };
                return { bg: '#d1fae5', text: '#065f46', bar: '#10b981' };
              };
              return (
                <>
                  {/* Correlation insight */}
                  {validBands.length >= 2 && (() => {
                    const best = validBands.find((b) => !b.label.includes('< 5'));
                    const worst = validBands.find((b) => b.label.includes('< 5'));
                    if (best?.avgPpm2 && worst?.avgPpm2) {
                      const diff = Math.round(((best.avgPpm2 - worst.avgPpm2) / worst.avgPpm2) * 100);
                      return (
                        <div className={`mpm-hex-insight ${diff > 0 ? 'positive' : 'negative'}`}>
                          {diff > 0
                            ? `📈 Lokacije s boljim hex scorom u prosjeku ${diff}% skuplje €/m²`
                            : `📊 Slaba korelacija hex score → cijena u ovom uzorku`}
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* Visual bar chart */}
                  <div className="mpm-hex-bands">
                    {validBands.map((band) => {
                      const colors = scoreBandColor(band.label);
                      const ppm2Bar = maxPpm2 > 0 && band.avgPpm2 ? (band.avgPpm2 / maxPpm2) * 100 : 0;
                      const priceBar = maxPrice > 0 && band.avgPrice ? (band.avgPrice / maxPrice) * 100 : 0;
                      return (
                        <div key={band.id} className="mpm-hex-band-row" style={{ borderLeftColor: colors.bar }}>
                          <div className="mpm-hex-band-header">
                            <span className="mpm-hex-band-label" style={{ background: colors.bg, color: colors.text }}>
                              {band.label}
                            </span>
                            <span className="mpm-hex-band-count">{band.count} oglasa</span>
                          </div>
                          {band.avgPpm2 != null && (
                            <div className="mpm-hex-bar-wrap">
                              <span className="mpm-hex-bar-key">€/m²</span>
                              <div className="mpm-hex-bar-track">
                                <div className="mpm-hex-bar-fill" style={{ width: `${ppm2Bar}%`, background: colors.bar }} />
                              </div>
                              <span className="mpm-hex-bar-val">{band.avgPpm2.toLocaleString('hr-HR')}</span>
                            </div>
                          )}
                          {band.avgPrice != null && (
                            <div className="mpm-hex-bar-wrap">
                              <span className="mpm-hex-bar-key">Cijena</span>
                              <div className="mpm-hex-bar-track">
                                <div className="mpm-hex-bar-fill" style={{ width: `${priceBar}%`, background: colors.bar, opacity: 0.55 }} />
                              </div>
                              <span className="mpm-hex-bar-val mpm-hex-bar-val--sm">{fmtPrice(band.avgPrice)}</span>
                            </div>
                          )}
                          {band.medianPrice != null && (
                            <div className="mpm-hex-band-footer">
                              Medijan: {fmtPrice(band.medianPrice)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Opcina breakdown */}
                  {hexCrossData.opcinaSummary?.length > 0 && (
                    <details className="mpm-hex-opcina-details">
                      <summary className="mpm-hex-opcina-summary">Po općini ({hexCrossData.opcinaSummary.length})</summary>
                      <div className="mpm-band-table-wrap" style={{ marginTop: 8 }}>
                        <table className="mpm-band-table mpm-band-table--wide">
                          <thead>
                            <tr><th>Općina</th><th>n</th><th>Prosj. €</th><th>Prosj. €/m²</th></tr>
                          </thead>
                          <tbody>
                            {hexCrossData.opcinaSummary.map((row, idx) => {
                              const name = row.opcinaNaziv ?? row.OpcinaNaziv ?? '—';
                              const n = row.count ?? row.Count ?? 0;
                              const avg = row.avgPriceEur ?? row.AvgPriceEur;
                              const ppm = row.avgPricePerM2 ?? row.AvgPricePerM2;
                              return (
                                <tr key={`${row.opcinaId ?? row.OpcinaId ?? idx}-${name}`}>
                                  <td title={name}>{name.length > 20 ? `${name.slice(0, 18)}…` : name}</td>
                                  <td>{n}</td>
                                  <td>{fmtPrice(avg)}</td>
                                  <td>{ppm != null ? `${Math.round(ppm).toLocaleString('hr-HR')}` : '—'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}

                  {/* Coverage counts */}
                  {hexCrossData.counts && (
                    <p className="mpm-analysis-note" style={{ marginTop: 8 }}>
                      S hex ocjenom: {hexCrossData.counts.withHex ?? hexCrossData.counts.WithHex} ·
                      Bez hexa: {hexCrossData.counts.noHex ?? hexCrossData.counts.NoHex} ·
                      Scoring: <strong>{hexCrossData.version}</strong>
                      {(hexCrossData.hexLookupMode === 'nearest_center' || hexCrossData.hexLookupMode === 'NearestCenter') && (
                        <span> · Način: najbliži centar (H3 ext nije instaliran)</span>
                      )}
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* ── PO NASELJIMA ──────────────────────────────────────── */}
        <SectionHeader
          label="Prosjeci po naseljima"
          sectionKey="settlements"
          badge={settlementStatsRows.length || null}
        />
        {openSections.settlements && (
          <div className="mpm-section-body">
            {settlementStatsLoading && <div className="mpm-settlements-status">Učitavanje…</div>}
            {settlementStatsError && <div className="mpm-settlements-err">{settlementStatsError}</div>}
            {!settlementStatsLoading && !settlementStatsError && settlementStatsRows.length === 0 && (
              <div className="mpm-settlements-status">Nema podataka (ili nema presjeka s točkama).</div>
            )}
            {settlementStatsRows.length > 0 && (
              <div className="mpm-settlements-table-wrap">
                <table className="mpm-settlements-table">
                  <thead>
                    <tr><th>Naselje</th><th>n</th><th>Prosj. €</th><th>€/m²</th></tr>
                  </thead>
                  <tbody>
                    {settlementStatsRows.map((row) => {
                      const name = row.settlementName ?? '—';
                      const n = row.listingCount ?? 0;
                      const avg = row.avgPriceEur;
                      const ppm = row.avgPricePerM2;
                      return (
                        <tr key={`${row.settlementId}-${name}`}>
                          <td title={name}>{name.length > 20 ? `${name.slice(0, 18)}…` : name}</td>
                          <td>{n}</td>
                          <td>{fmtPrice(avg)}</td>
                          <td>{ppm != null ? `${Math.round(ppm).toLocaleString('hr-HR')}` : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <button type="button" className="mpm-settlements-refresh"
              onClick={() => loadSettlementGeoJson()} disabled={settlementStatsLoading}>
              Osvježi
            </button>
          </div>
        )}

        {/* ── PO OPĆINAMA ───────────────────────────────────────── */}
        <SectionHeader
          label="Prosjeci po općinama"
          sectionKey="opcine"
          badge={opcinaStatsRows.length || null}
        />
        {openSections.opcine && (
          <div className="mpm-section-body">
            {opcinaStatsLoading && <div className="mpm-settlements-status">Učitavanje…</div>}
            {opcinaStatsError && <div className="mpm-settlements-err">{opcinaStatsError}</div>}
            {!opcinaStatsLoading && !opcinaStatsError && opcinaStatsRows.length === 0 && (
              <div className="mpm-settlements-status">Nema podataka po općinama.</div>
            )}
            {opcinaStatsRows.length > 0 && (
              <div className="mpm-settlements-table-wrap">
                <table className="mpm-settlements-table">
                  <thead>
                    <tr><th>Općina</th><th>n</th><th>Prosj. €</th><th>€/m²</th></tr>
                  </thead>
                  <tbody>
                    {opcinaStatsRows.map((row) => {
                      const name = row.naziv ?? row.jmsIme ?? row.zaLabele ?? '—';
                      const n = row.listingCount ?? 0;
                      const avg = row.avgPriceEur;
                      const ppm = row.avgPricePerM2;
                      return (
                        <tr key={`${row.opcinaId}-${name}`}>
                          <td title={name}>{name.length > 20 ? `${name.slice(0, 18)}…` : name}</td>
                          <td>{n}</td>
                          <td>{fmtPrice(avg)}</td>
                          <td>{ppm != null ? `${Math.round(ppm).toLocaleString('hr-HR')}` : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <button type="button" className="mpm-settlements-refresh"
              onClick={() => loadOpcinaGeoJson()} disabled={opcinaStatsLoading}>
              Osvježi
            </button>
          </div>
        )}

        {/* ── LISTA OGLASA ──────────────────────────────────────── */}
        <button className="mpm-list-toggle" onClick={() => setShowList((v) => !v)}>
          {showList ? 'Sakrij listu' : `Prikaži listu (${filtered.length})`}
        </button>
        {showList && (
          <div className="mpm-list">
            {filtered.map((p) => (
              <div key={p.id}
                className={`mpm-list-item ${selectedId === p.id ? 'selected' : ''} ${hoveredId === p.id ? 'hovered' : ''}`}
                onClick={() => setSelectedId(p.id)}
                onMouseEnter={() => setHoveredId(p.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <div className="mpm-list-item-dot"
                  style={{ background: priceColor(effectivePpm2(p), colorRange.min, colorRange.max) }} />
                <div className="mpm-list-item-info">
                  <div className="mpm-list-item-price">{fmtPrice(p.priceEur)}</div>
                  <div className="mpm-list-item-meta">
                    {p.areaM2 ? `${p.areaM2} m²` : ''}
                    {p.rooms ? ` · ${p.rooms} soba` : ''}
                    {p.pricePerM2 ? ` · ${fmtPrice(p.pricePerM2)}/m²` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Map */}
      <div className="mpm-map-wrap">
        <Map
          ref={mapRef}
          initialViewState={{ latitude: 45.815, longitude: 15.9819, zoom: 12 }}
          style={{ width: '100%', height: '100%' }}
          mapStyle={mapStyle}
          interactiveLayerIds={
            [showOpcinaPolygons && 'mpm-opcine-fill', showSettlementPolygons && 'mpm-settlements-fill'].filter(Boolean).length
              ? [showOpcinaPolygons && 'mpm-opcine-fill', showSettlementPolygons && 'mpm-settlements-fill'].filter(Boolean)
              : undefined
          }
          onClick={(e) => {
            const hitOpc = e.features?.find((x) => x.layer?.id === 'mpm-opcine-fill');
            if (hitOpc && showOpcinaPolygons) {
              setSelectedOpcinaProps({ ...hitOpc.properties });
              setOpcinaPopupLngLat({ lat: e.lngLat.lat, lng: e.lngLat.lng });
              setSelectedSettlementProps(null);
              setSettlementPopupLngLat(null);
              setSelectedId(null);
              return;
            }
            const hit = e.features?.find((x) => x.layer?.id === 'mpm-settlements-fill');
            if (hit && showSettlementPolygons) {
              setSelectedSettlementProps({ ...hit.properties });
              setSettlementPopupLngLat({ lat: e.lngLat.lat, lng: e.lngLat.lng });
              setSelectedOpcinaProps(null);
              setOpcinaPopupLngLat(null);
              setSelectedId(null);
              return;
            }
            setSelectedSettlementProps(null);
            setSettlementPopupLngLat(null);
            setSelectedOpcinaProps(null);
            setOpcinaPopupLngLat(null);
            setSelectedId(null);
          }}
        >
          {showSettlementPolygons && normalizedSettlementGeoJson?.features?.length > 0 && (
            <Source id="mpm-settlements" type="geojson" data={normalizedSettlementGeoJson}>
              <Layer id="mpm-settlements-fill" type="fill" paint={settlementFillPaint} />
              <Layer id="mpm-settlements-outline" type="line" paint={settlementLinePaint} />
            </Source>
          )}
          {showOpcinaPolygons && normalizedOpcinaGeoJson?.features?.length > 0 && (
            <Source id="mpm-opcine" type="geojson" data={normalizedOpcinaGeoJson}>
              <Layer id="mpm-opcine-fill" type="fill" paint={opcinaFillPaint} />
              <Layer id="mpm-opcine-outline" type="line" paint={opcinaLinePaint} />
            </Source>
          )}

          {showHeatmap && heatmapGeoJson.features.length > 0 && (
            <Source id="mpm-price-heat" type="geojson" data={heatmapGeoJson}>
              <Layer
                id="mpm-price-heat-layer"
                type="heatmap"
                paint={{
                  /**
                   * Price-driven heatmap — colour reflects €/m², not point density.
                   *
                   * Each point carries w = (ppm2 - min) / span ∈ [0, 1].
                   * Low-price points (w≈0) → green; high-price (w≈1) → red.
                   *
                   * Key choices to make price dominate over clustering:
                   *  • heatmap-weight maps w directly (no minimum floor) so cheap
                   *    points can't accumulate into "hot" areas.
                   *  • heatmap-intensity kept low so a single expensive point doesn't
                   *    bleed across neighbours.
                   *  • heatmap-radius is small — each point represents its own price,
                   *    not an interpolated zone.
                   */
                  'heatmap-weight': ['interpolate', ['linear'], ['get', 'w'], 0, 0, 1, 1],
                  'heatmap-intensity': [
                    'interpolate', ['linear'], ['zoom'],
                    8,  0.6,
                    10, 0.7,
                    12, 0.8,
                    14, 0.9,
                    16, 1.0,
                  ],
                  'heatmap-radius': [
                    'interpolate', ['linear'], ['zoom'],
                    7,  40,
                    9,  32,
                    11, 24,
                    13, 18,
                    15, 14,
                    17, 10,
                  ],
                  'heatmap-opacity': 0.82,
                  'heatmap-color': [
                    'interpolate',
                    ['linear'],
                    ['heatmap-density'],
                    0,    'rgba(34,197,94,0)',
                    0.1,  'rgba(45,212,191,0.3)',
                    0.25, 'rgba(101,217,110,0.5)',
                    0.45, 'rgba(234,179,8,0.65)',
                    0.65, 'rgba(251,146,60,0.75)',
                    0.8,  'rgba(239,68,68,0.88)',
                    1,    'rgba(127,29,29,0.96)',
                  ],
                }}
              />
            </Source>
          )}

          <NavigationControl position="top-right" />
          <FullscreenControl position="top-right" />
          <ScaleControl position="bottom-left" unit="metric" />

          {showPropertyMarkers &&
            filtered
              .filter((p) => {
                const lat = p.latitude ?? p.Latitude;
                const lon = p.longitude ?? p.Longitude;
                return Number.isFinite(lat) && Number.isFinite(lon);
              })
              .map((p) => {
              const lat = p.latitude ?? p.Latitude;
              const lon = p.longitude ?? p.Longitude;
              const color = priceColor(effectivePpm2(p), colorRange.min, colorRange.max);
              const isHovered = hoveredId === p.id;
              const isSelected = selectedId === p.id;
              const size = isHovered || isSelected ? 16 : 11;

              return (
                <Marker key={p.id} latitude={lat} longitude={lon} anchor="center"
                  onClick={(e) => {
                    e.originalEvent.stopPropagation();
                    setSelectedId(p.id);
                    setSelectedSettlementProps(null);
                    setSettlementPopupLngLat(null);
                    setSelectedOpcinaProps(null);
                    setOpcinaPopupLngLat(null);
                  }}
                >
                  <div
                    onMouseEnter={() => setHoveredId(p.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    style={{
                      width: size, height: size,
                      borderRadius: '50%',
                      background: color,
                      border: `2px solid ${isSelected ? '#fff' : 'rgba(255,255,255,0.6)'}`,
                      boxShadow: isSelected ? '0 0 8px rgba(0,0,0,0.5)' : '0 1px 3px rgba(0,0,0,0.3)',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      zIndex: isSelected ? 100 : isHovered ? 50 : 1,
                    }}
                  />
                </Marker>
              );
              })}

          {selected && (
            <Popup
              latitude={selected.latitude}
              longitude={selected.longitude}
              onClose={() => setSelectedId(null)}
              closeOnClick={false}
              anchor="bottom"
              offset={14}
              maxWidth="320px"
            >
              <div className="mpm-popup">
                <div className="mpm-popup-price">{fmtPrice(selected.priceEur)}</div>
                {selected.areaM2 && (
                  <div className="mpm-popup-area">
                    {selected.areaM2} m²
                    {selected.pricePerM2 && <span className="mpm-popup-ppm2"> · {fmtPrice(selected.pricePerM2)}/m²</span>}
                  </div>
                )}
                <div className="mpm-popup-details">
                  <span>{PROPERTY_LABELS[selected.propertyType] || selected.propertyType}</span>
                  {selected.rooms && <span>{selected.rooms} soba</span>}
                  {selected.floor != null && <span>{selected.floor}. kat</span>}
                  <span>{selected.isNewBuild ? 'Novogradnja' : 'Starogradnja'}</span>
                </div>
                {selected.listingDate && (
                  <div className="mpm-popup-date">
                    {new Date(selected.listingDate).toLocaleDateString('hr-HR')}
                  </div>
                )}
                <div className="mpm-popup-coords">
                  {selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}
                </div>
              </div>
            </Popup>
          )}

          {selectedSettlementProps && settlementPopupLngLat && (
            <Popup
              latitude={settlementPopupLngLat.lat}
              longitude={settlementPopupLngLat.lng}
              onClose={() => {
                setSelectedSettlementProps(null);
                setSettlementPopupLngLat(null);
              }}
              closeOnClick={false}
              anchor="bottom"
              offset={10}
              maxWidth="280px"
            >
              <div className="mpm-popup mpm-popup-settlement">
                <div className="mpm-popup-price" style={{ fontSize: '1rem' }}>
                  {selectedSettlementProps.settlementName || selectedSettlementProps.SettlementName || 'Naselje'}
                </div>
                <div className="mpm-popup-area">
                  {selectedSettlementProps.listingCount ?? selectedSettlementProps.ListingCount ?? 0} oglasa u agregaciji
                  {filterType !== 'all' && (
                    <span className="mpm-popup-ppm2"> · tip: {PROPERTY_LABELS[filterType] || filterType}</span>
                  )}
                  {selectedSettlementProps.avgPricePerM2 != null || selectedSettlementProps.AvgPricePerM2 != null ? (
                    <span className="mpm-popup-ppm2">
                      {' '}
                      · prosj. {fmtPrice(selectedSettlementProps.avgPricePerM2 ?? selectedSettlementProps.AvgPricePerM2)}/m²
                    </span>
                  ) : null}
                </div>
                <div className="mpm-popup-details">
                  <span>Prosj. cijena {fmtPrice(selectedSettlementProps.avgPriceEur ?? selectedSettlementProps.AvgPriceEur)}</span>
                  {(selectedSettlementProps.minPriceEur != null || selectedSettlementProps.MinPriceEur != null) &&
                    (selectedSettlementProps.maxPriceEur != null || selectedSettlementProps.MaxPriceEur != null) && (
                    <span>
                      Raspon {fmtPrice(selectedSettlementProps.minPriceEur ?? selectedSettlementProps.MinPriceEur)} –{' '}
                      {fmtPrice(selectedSettlementProps.maxPriceEur ?? selectedSettlementProps.MaxPriceEur)}
                    </span>
                  )}
                </div>
              </div>
            </Popup>
          )}

          {selectedOpcinaProps && opcinaPopupLngLat && (
            <Popup
              latitude={opcinaPopupLngLat.lat}
              longitude={opcinaPopupLngLat.lng}
              onClose={() => {
                setSelectedOpcinaProps(null);
                setOpcinaPopupLngLat(null);
              }}
              closeOnClick={false}
              anchor="bottom"
              offset={10}
              maxWidth="300px"
            >
              <div className="mpm-popup mpm-popup-settlement">
                <div className="mpm-popup-price" style={{ fontSize: '1rem' }}>
                  {selectedOpcinaProps.naziv || selectedOpcinaProps.Naziv || 'Općina'}
                </div>
                {(selectedOpcinaProps.jmsIme || selectedOpcinaProps.JmsIme) && (
                  <div className="mpm-popup-details" style={{ fontSize: '0.85rem', opacity: 0.9 }}>
                    {selectedOpcinaProps.jmsIme ?? selectedOpcinaProps.JmsIme}
                  </div>
                )}
                <div className="mpm-popup-area">
                  {selectedOpcinaProps.listingCount ?? selectedOpcinaProps.ListingCount ?? 0} oglasa u agregaciji
                  {filterType !== 'all' && (
                    <span className="mpm-popup-ppm2"> · tip: {PROPERTY_LABELS[filterType] || filterType}</span>
                  )}
                  {selectedOpcinaProps.avgPricePerM2 != null || selectedOpcinaProps.AvgPricePerM2 != null ? (
                    <span className="mpm-popup-ppm2">
                      {' '}
                      · prosj. {fmtPrice(selectedOpcinaProps.avgPricePerM2 ?? selectedOpcinaProps.AvgPricePerM2)}/m²
                    </span>
                  ) : null}
                </div>
                <div className="mpm-popup-details">
                  <span>Prosj. cijena {fmtPrice(selectedOpcinaProps.avgPriceEur ?? selectedOpcinaProps.AvgPriceEur)}</span>
                  {(selectedOpcinaProps.minPriceEur != null || selectedOpcinaProps.MinPriceEur != null) &&
                    (selectedOpcinaProps.maxPriceEur != null || selectedOpcinaProps.MaxPriceEur != null) && (
                    <span>
                      Raspon {fmtPrice(selectedOpcinaProps.minPriceEur ?? selectedOpcinaProps.MinPriceEur)} –{' '}
                      {fmtPrice(selectedOpcinaProps.maxPriceEur ?? selectedOpcinaProps.MaxPriceEur)}
                    </span>
                  )}
                </div>
              </div>
            </Popup>
          )}
        </Map>
      </div>
    </div>
  );
};

export default MarketPriceMapViewer;
