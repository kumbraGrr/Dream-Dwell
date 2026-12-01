import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import {
  getEffectiveScoringConfig,
  getUserScoringSourceOverride,
  setUserScoringSourceOverride,
} from '../config/scoringConfig';
import { formatNearestDistanceKm } from '../utils/locationScoreFormat';
import { getScoreColor, formatScore } from './report/scoreScale';
import { categoryShowsNegativeImpact } from '../utils/scoreCategoryFlags';
import { getScoreCategoryDisplayName } from '../utils/categoryLabel';
import { fetchAiInsightStatus, requestAiInsight } from '../services/aiInsightService';
import { computeGapNotePlain, computeVerdictKey } from '../utils/scoreInterpretationPdf';
import { formatTopPercentile } from '../utils/locationExpertComment';
import { preferredPercentile } from '../utils/zoneLabels';
import './ScoreResults.css';

/**
 * ScoreResults – category and total location scores (1–10).
 * Težine kategorija isključivo iz backend konfiguracije (nema korisničkih profila).
 */
const ScoreResults = ({ 
  location, 
  genericMarkers = [],
  genericTypedMarkers = [],
  configPolygons = [],
  /**
   * GeoJSON tlocrta odabrane zgrade, ili null. Ulazi u ocjenu: backend njime
   * računa sadržavanje zone preklapanjem ≥ 50 % umjesto točkom. Markeri i
   * poligoni gore SU JOŠ TU, ali VIŠE NE ULAZE u ocjenu — koriste se za prikaz
   * (broj sadržaja, prazna stanja). Ocjenu sastavlja server.
   */
  buildingGeometry = null,
  onScoresCalculated,
  /** Nakon uspješnog AI odgovora — Details sprema u scoresData za PDF/share */
  onAiInsightCalculated = null,
  /** Klik na red kategorije u Details: otvori listu POI i leti na karti */
  onScoreCategoryNavigate = null,
  /** Poruka iz Details kad nema POI za kategoriju */
  mapNavigateFeedback = null,
  /** Map CategoryId → zapis iz konfiguracije (UserFriendlyName / Name) za prikaz imena uz ocjene */
  categoryMetaById = {},
}) => {
  const [scores, setScores] = useState([]);
  const [totalLocationScore, setTotalLocationScore] = useState(null);
  const [zoneInfo, setZoneInfo] = useState({ primaryZoneKey: null, zonePercentiles: null });
  const [overallPercentile, setOverallPercentile] = useState(null);
  const [imputedMeta, setImputedMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(true);
  const [scoringMode, setScoringMode] = useState({ ready: false, source: 'api' });
  const [configVersion, setConfigVersion] = useState(0);
  const [sourceSelect, setSourceSelect] = useState(() => getUserScoringSourceOverride() ?? 'auto');
  const [categoryImportance, setCategoryImportance] = useState({});
  const [showImportancePanel, setShowImportancePanel] = useState(false);
  /** @type {null | { zoneLabels?: Record<string,string>, pillOrderByPrimary?: Record<string, string[]> }} */
  const [zoneRanking, setZoneRanking] = useState(null);
  /** @type {null | { configured: boolean, model?: string, provider?: string, promptVersion?: string }} */
  const [aiStatus, setAiStatus] = useState(null);
  const [aiState, setAiState] = useState({ loading: false, text: null, error: null, cached: false, model: null });
  const aiAbortRef = useRef(null);
  /** Hex scoring version from server config — cache key + AI request payload. */
  const hexCfgRef = useRef({ version: '1.0' });
  const [scoreHexMeta, setScoreHexMeta] = useState({ h3Index: null, scoringVersion: null });
  const { t, i18n } = useTranslation();
  const configService = useMemo(() => new ConfigurationManagerService(), []);

  /** U Details / izvještajima ne prikazujemo includeInTotals=false niti isključivo informativne konfiguracije. */
  const scoresForDisplay = useMemo(
    () =>
      scores.filter(
        (s) => s.includeInTotals !== false && s.isInformationOnly !== true
      ),
    [scores]
  );

  const scoreCategoryLabel = useCallback(
    (row) => getScoreCategoryDisplayName(row, categoryMetaById),
    [categoryMetaById]
  );

  useEffect(() => {
    const onScoringSourceChanged = () => {
      setSourceSelect(getUserScoringSourceOverride() ?? 'auto');
      setConfigVersion((v) => v + 1);
    };
    window.addEventListener('dreamdwell-scoring-source-changed', onScoringSourceChanged);
    return () => window.removeEventListener('dreamdwell-scoring-source-changed', onScoringSourceChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getEffectiveScoringConfig().then((cfg) => {
      if (!cancelled) {
        hexCfgRef.current = { version: cfg.hexScoringVersion || '1.0' };
        setScoringMode({ ready: true, source: cfg.locationScoreSource });
        setZoneRanking(cfg.zoneRanking ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [configVersion]);

  // Probe whether the AI feature is configured on the server. We do this once
  // on mount so the CTA can switch from "Zatraži AI tumačenje" to a disabled
  // "AI nije konfiguriran" state immediately, without making the user click
  // and then fail.
  useEffect(() => {
    let cancelled = false;
    fetchAiInsightStatus().then((s) => {
      if (!cancelled) setAiStatus(s);
    });
    return () => { cancelled = true; };
  }, []);

  // Reset AI state whenever the analysis target changes — a stale verdict for
  // a previous location/scoring would be misleading.
  useEffect(() => {
    if (aiAbortRef.current) {
      try { aiAbortRef.current.abort(); } catch (_) { /* noop */ }
      aiAbortRef.current = null;
    }
    setAiState({ loading: false, text: null, error: null, cached: false, model: null });
    setScoreHexMeta({ h3Index: null, scoringVersion: null });
  }, [location?.lat, location?.lon]);

  const onScoresCalculatedRef = useRef(onScoresCalculated);
  onScoresCalculatedRef.current = onScoresCalculated;
  const onAiInsightCalculatedRef = useRef(onAiInsightCalculated);
  onAiInsightCalculatedRef.current = onAiInsightCalculated;

  useEffect(() => {
    let cancelled = false;

    const calculateScores = async () => {
      // A replacement run may legitimately have no data. It must still clear
      // the loading state left by the cancelled request it superseded.
      setLoading(false);

      /* Nekad je ovdje stajao uvjet `hasPoiData` — ocjena se nije računala dok
         karta ne dohvati markere, jer je POI-je slala ona. Sada ulaz sastavlja
         server (`POST /api/Score/for-location`), pa je dovoljna lokacija. Da je
         uvjet ostao, ocjena se ne bi izračunala nikad kad sloj nema markera u
         blizini. */
      if (!location) {
        setScores([]);
        setTotalLocationScore(null);
        return;
      }

      // Konfiguracija izvora još nije stigla — pričekaj je, ali NE briši
      // postojeće ocjene: brisanje bi na svako osvježenje konfiguracije
      // nakratko ispraznilo ekran.
      if (!scoringMode.ready) return;

      setLoading(true);
      setError(null);

      try {
        const service = configService;

        if (scoringMode.source === 'hex') {
          const request = {
            location: {
              latitude: location.lat,
              longitude: location.lon,
            },
            pointPois: [],
            polygonPois: [],
          };
          const results = await service.calculateScoresFromData(request);
          if (cancelled) return;
          const keepCategory = (c) => (c?.count ?? 0) > 0;
          if (Array.isArray(results)) {
            const visibleScores = (results || []).filter(keepCategory);
            setScores(visibleScores);
            setTotalLocationScore(null);
            setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
            setOverallPercentile(null);
            setImputedMeta(null);
            setScoreHexMeta({ h3Index: null, scoringVersion: null });
            if (onScoresCalculatedRef.current) {
              onScoresCalculatedRef.current({
                scores: visibleScores,
                totalLocationScore: null,
                scoreSource: 'hex',
              });
            }
          } else if (results && results.categories) {
            const visibleScores = (results.categories || []).filter(keepCategory);
            setScores(visibleScores);
            const total = results.totalScore ?? results.totalLocationScore ?? null;
            setTotalLocationScore(total);
            setZoneInfo({
              primaryZoneKey: results.primaryZoneKey ?? null,
              zonePercentiles: results.zonePercentiles ?? null,
            });
            setOverallPercentile(results.percentileRank ?? null);
            setImputedMeta(results._imputedMeta ?? null);
            setExpanded(true);
            const ver = hexCfgRef.current.version;
            setScoreHexMeta({ h3Index: results.h3Index ?? null, scoringVersion: ver });
            if (onScoresCalculatedRef.current) {
              onScoresCalculatedRef.current({
                scores: visibleScores,
                totalLocationScore: total,
                scoreSource: 'hex',
                percentileRank: results.percentileRank ?? null,
                primaryZoneKey: results.primaryZoneKey ?? null,
                zonePercentiles: results.zonePercentiles ?? null,
                h3Index: results.h3Index ?? null,
                scoringVersion: ver,
              });
            }
          } else {
            setScores([]);
            setTotalLocationScore(null);
            setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
            setOverallPercentile(null);
            setImputedMeta(null);
            setScoreHexMeta({ h3Index: null, scoringVersion: null });
            if (onScoresCalculatedRef.current) {
              onScoresCalculatedRef.current({ scores: [], totalLocationScore: null, scoreSource: 'hex' });
            }
          }
          return;
        }

        /* OCJENU SASTAVLJA SERVER.
           Ovdje je do 6. 9. 2026. stajalo ~130 redaka koji su slagali
           `pointPoiGroups` / `polygonPoiGroups` iz markera i poligona na karti i
           slali ih na `calculate-science`. To je bio TREĆI sastavljač ulaza (uz
           `ScoreTuner.js` i `CustomerScoreService`) i razlog zašto je ista
           adresa davala različitu ocjenu na `/map`, `/analiza` i kod ugađanja
           (NALAZ-cetiri-ocjene.md). Svaki je imao vlastita pravila filtriranja i
           sadržavanja i razilazili su se iznova nakon svake izmjene, jer nitko
           nije mijenjao sva tri.

           `POST /api/Score/for-location` gradi ulaz istim kodom koji hrani
           kupčevu ocjenu, i jedini ispravno puni `QueriedCategoryIds` /
           `ConfiguredCategoryIds`. Markeri i poligoni ostaju propovi — trebaju
           prikazu, ne ocjeni. */
        const importanceMap = {};
        Object.entries(categoryImportance).forEach(([catId, val]) => {
          if (val !== 1.0) importanceMap[Number(catId)] = val;
        });

        const results = await service.scoreForLocationWithZones(
          {
            lat: location.lat,
            lon: location.lon,
            buildingGeometry: buildingGeometry ?? null,
            categoryImportance:
              Object.keys(importanceMap).length > 0 ? importanceMap : undefined,
          },
          { source: scoringMode.source }
        );
        if (cancelled) return;
        const keepCategory = (c) => (c?.count ?? 0) > 0;
        const scoreSourceTag = scoringMode.source === 'hybrid' ? 'hybrid' : 'api';

        // Handle both old format (array) and new format (object with categories and totalLocationScore)
        if (Array.isArray(results)) {
          const visibleScores = (results || []).filter(keepCategory);
          setScores(visibleScores);
          setTotalLocationScore(null);
          setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
          setScoreHexMeta({ h3Index: null, scoringVersion: null });
          if (onScoresCalculatedRef.current) {
            onScoresCalculatedRef.current({
              scores: visibleScores,
              totalLocationScore: null,
              scoreSource: scoreSourceTag,
            });
          }
        } else if (results && results.categories) {
          const visibleScores = (results.categories || []).filter(keepCategory);
          setScores(visibleScores);
          const total = results.totalScore ?? results.totalLocationScore ?? null;
          setTotalLocationScore(total);
          if (scoringMode.source === 'hybrid') {
            setZoneInfo({
              primaryZoneKey: results.primaryZoneKey ?? null,
              zonePercentiles: results.zonePercentiles ?? null,
            });
            setOverallPercentile(results.percentileRank ?? null);
            setImputedMeta(results._imputedMeta ?? null);
          } else {
            setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
            setOverallPercentile(null);
            setImputedMeta(null);
          }
          setExpanded(true);
          const ver = hexCfgRef.current.version;
          const h3 = results.h3Index ?? null;
          if (scoringMode.source === 'hybrid' && h3) {
            setScoreHexMeta({ h3Index: h3, scoringVersion: ver });
          } else {
            setScoreHexMeta({ h3Index: null, scoringVersion: null });
          }
          if (onScoresCalculatedRef.current) {
            onScoresCalculatedRef.current({
              scores: visibleScores,
              totalLocationScore: total,
              scoreSource: scoreSourceTag,
              percentileRank: results.percentileRank ?? null,
              primaryZoneKey: results.primaryZoneKey ?? null,
              zonePercentiles: results.zonePercentiles ?? null,
              h3Index: h3,
              scoringVersion: scoringMode.source === 'hybrid' ? ver : null,
              // Podrijetlo tlocrta (client/resolved/none) — snimka
              // podijeljenog izvještaja ga zamrzne u `scoreCalc.footprint`.
              scoreFootprint: results.footprintSource ?? results.FootprintSource ?? null,
            });
          }
        } else {
          setScores([]);
          setTotalLocationScore(null);
          setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
          setImputedMeta(null);
          setScoreHexMeta({ h3Index: null, scoringVersion: null });
          if (onScoresCalculatedRef.current) {
            onScoresCalculatedRef.current({ scores: [], totalLocationScore: null, scoreSource: scoreSourceTag });
          }
        }
      } catch (err) {
        if (cancelled) return;
        console.error('Error calculating scores:', err);
        setError(err.message || 'Failed to calculate scores');
        setScores([]);
        setTotalLocationScore(null);
        setZoneInfo({ primaryZoneKey: null, zonePercentiles: null });
        setScoreHexMeta({ h3Index: null, scoringVersion: null });
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    calculateScores();
    return () => {
      cancelled = true;
    };
  }, [location, buildingGeometry, scoringMode.ready, scoringMode.source, configVersion, categoryImportance]);


  /** Backend: nearestDistanceKm (camelCase) or NearestDistanceKm */
  const getNearestKm = (category) => {
    const v = category.nearestDistanceKm ?? category.NearestDistanceKm;
    return typeof v === 'number' && !Number.isNaN(v) ? v : null;
  };

  const getCategoryItemCount = (category) => {
    const c = category.count ?? category.Count;
    return typeof c === 'number' ? c : 0;
  };


  const formatPct = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(100, n)).toFixed(0);
  };

  const zoneLabel = (key) => {
    const fromServer = zoneRanking?.zoneLabels?.[key];
    if (fromServer && String(fromServer).trim()) return String(fromServer).trim();
    if (key === 'city_zagreb') return t('scoreResults.zoneCity', 'Grad Zagreb');
    if (key === 'county_zagrebacka') return t('scoreResults.zoneCounty', 'Zagrebačka županija');
    if (key === 'county_zagrebacka_wo_city') return t('scoreResults.zoneCountyWoCity', 'Županija (bez grada)');
    return key || '—';
  };

  const zonePillSortIndex = (k) => {
    const pk = zoneInfo.primaryZoneKey;
    const order =
      (pk && zoneRanking?.pillOrderByPrimary?.[pk]) ||
      zoneRanking?.pillOrderByPrimary?.default ||
      null;
    if (Array.isArray(order) && order.length) {
      const i = order.indexOf(k);
      return i >= 0 ? i : 999;
    }
    if (pk === 'city_zagreb') {
      if (k === 'city_zagreb') return 0;
      if (k === 'county_zagrebacka') return 1;
      if (k === 'county_zagrebacka_wo_city') return 2;
      return 9;
    }
    if (k === 'county_zagrebacka_wo_city') return 0;
    if (k === 'county_zagrebacka') return 1;
    if (k === 'city_zagreb') return 2;
    return 9;
  };

  const primaryZonePct = (() => {
    const pz = zoneInfo?.primaryZoneKey;
    const dict = zoneInfo?.zonePercentiles;
    if (!pz || !dict) return null;
    return dict[pz];
  })();

  /* Naslovni postotak — ISTI izbor kao Word, PDF i web izvještaj
     (`preferredPercentile`): zona adrese, ukupni samo kad zone nema. Ukupni je
     postotak nad cijelom mrežom, koja je većinom polja izvan grada — ocjena 6,0
     ondje je „bolja od 95 %", a u gradu „od 74 %". */
  const headlinePct = preferredPercentile(
    {
      percentileRank: overallPercentile,
      primaryZoneKey: zoneInfo?.primaryZoneKey ?? null,
      zonePercentiles: zoneInfo?.zonePercentiles ?? null,
    },
    zoneRanking
  );

  /** Razred zaključka — jedan izvod s PDF-om i Wordom (zona adrese je mjerodavna). */
  const verdictKey = computeVerdictKey(totalLocationScore, overallPercentile, primaryZonePct);

  /**
   * Gap note inputs: when the location is inside Grad Zagreb we typically have
   * both the city pct and a wider-area pct (county or overall). Surface the
   * pair only if there's a meaningful spread (>=3 pp) so users see why the
   * two numbers differ.
   */
  const gapNoteData = (() => {
    const cityPct = zoneInfo?.zonePercentiles?.city_zagreb;
    const countyPct = zoneInfo?.zonePercentiles?.county_zagrebacka;
    const widePct = Number.isFinite(Number(countyPct))
      ? Number(countyPct)
      : Number(overallPercentile);
    const cityNum = Number(cityPct);
    if (!Number.isFinite(cityNum) || !Number.isFinite(widePct)) return null;
    if (Math.abs(widePct - cityNum) < 3) return null;
    return {
      cityPct: formatPct(cityNum),
      widePct: formatPct(widePct),
      cityZone: zoneLabel('city_zagreb'),
      wideZone: Number.isFinite(Number(countyPct))
        ? zoneLabel('county_zagrebacka')
        : t('scoreResults.zagrebPercentileSuffix', 'Zagrebačka županija').replace(/\s*\(.*\)\s*$/, ''),
    };
  })();

  /** Top / bottom categories by score (skip negative-impact rows from the highlight list). */
  const topCategories = (() => {
    const list = (scoresForDisplay || []).filter((s) => !categoryShowsNegativeImpact(s));
    return [...list].sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0)).slice(0, 2);
  })();
  const weakCategories = (() => {
    const list = (scoresForDisplay || []).filter((s) => !categoryShowsNegativeImpact(s));
    return [...list].sort((a, b) => Number(a.score ?? 0) - Number(b.score ?? 0)).slice(0, 2);
  })();

  const handleAiInsightRequest = async () => {
    if (aiState.loading) return;
    setAiState({ loading: true, text: null, error: null, cached: false, model: null });

    if (aiAbortRef.current) {
      try { aiAbortRef.current.abort(); } catch (_) { /* noop */ }
    }
    const ctrl = new AbortController();
    aiAbortRef.current = ctrl;

    const mapScoreToAiCategory = (c) => {
      const cnt = getCategoryItemCount(c);
      const nk = getNearestKm(c);
      const catKey =
        (c.categoryId != null && String(c.categoryId).trim() !== '' && String(c.categoryId)) ||
        (typeof c.category === 'string' && c.category.trim() !== '' ? c.category : null) ||
        (typeof c.categoryName === 'string' && c.categoryName.trim() !== '' ? c.categoryName : null) ||
        null;
      return {
        name: scoreCategoryLabel(c),
        score: Number.isFinite(Number(c.score)) ? Number(c.score) : null,
        categoryKey: catKey,
        itemCount: cnt > 0 ? cnt : null,
        nearestKm: nk != null && nk > 0 ? nk : null,
      };
    };

    const zoneDisplayLabels =
      zoneInfo?.zonePercentiles && typeof zoneInfo.zonePercentiles === 'object'
        ? Object.fromEntries(Object.keys(zoneInfo.zonePercentiles).map((k) => [k, zoneLabel(k)]))
        : null;

    const interpretationSummary = verdictKey ? t(`scoreResults.${verdictKey}`) : null;
    const percentileGapNote = computeGapNotePlain({
      zonePercentiles: zoneInfo?.zonePercentiles,
      overallPercentile,
      zoneRanking,
      t,
    });

    const scoredCategoriesOverview = [...scoresForDisplay]
      .sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0))
      .slice(0, 15)
      .map(mapScoreToAiCategory);

    const riskCategories = scoresForDisplay
      .filter((s) => categoryShowsNegativeImpact(s) && Number(s.score ?? 0) >= 3)
      .sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0))
      .slice(0, 6)
      .map(mapScoreToAiCategory);

    const approximatePoiCount =
      typeof genericMarkers?.length === 'number' && genericMarkers.length > 0
        ? genericMarkers.length
        : typeof genericTypedMarkers?.length === 'number'
          ? genericTypedMarkers.length
          : null;

    const payload = {
      h3Index: scoreHexMeta.h3Index,
      scoringVersion: scoreHexMeta.scoringVersion || hexCfgRef.current.version,
      language: (i18n?.language || 'hr').slice(0, 2),
      address: typeof location?.address === 'string' ? location.address : null,
      settlement: typeof location?.settlement === 'string' ? location.settlement : null,
      totalScore: Number.isFinite(Number(totalLocationScore)) ? Number(totalLocationScore) : null,
      overallPercentile: Number.isFinite(Number(overallPercentile)) ? Number(overallPercentile) : null,
      primaryZoneKey: zoneInfo?.primaryZoneKey ?? null,
      primaryZoneLabel: zoneInfo?.primaryZoneKey ? zoneLabel(zoneInfo.primaryZoneKey) : null,
      zonePercentiles: zoneInfo?.zonePercentiles
        ? Object.fromEntries(
            Object.entries(zoneInfo.zonePercentiles)
              .filter(([, v]) => Number.isFinite(Number(v)))
              .map(([k, v]) => [k, Number(v)])
          )
        : null,
      zoneDisplayLabels,
      interpretationSummary,
      percentileGapNote,
      scoredCategoriesOverview,
      riskCategories: riskCategories.length > 0 ? riskCategories : null,
      approximatePoiCount,
      topCategories: topCategories.map(mapScoreToAiCategory),
      weakCategories: weakCategories.map(mapScoreToAiCategory),
      infoOnlyZones: null,
    };

    try {
      const result = await requestAiInsight(payload, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setAiState({
        loading: false,
        text: result?.text || '',
        error: null,
        cached: !!result?.cached,
        model: result?.model || null,
      });
      if (onAiInsightCalculatedRef.current && result?.text) {
        onAiInsightCalculatedRef.current({
          text: result.text,
          cached: !!result.cached,
          model: result.model ?? null,
          generatedAt: result.generatedAt ?? null,
          h3Index: payload.h3Index ?? null,
          scoringVersion: payload.scoringVersion ?? null,
        });
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const msg =
        err?.status === 429
          ? t('scoreResults.aiInsightRateLimited', 'Previše zahtjeva za AI tumačenje (max 20/sat). Pokušajte kasnije.')
          : err?.message || String(err);
      setAiState({
        loading: false,
        text: null,
        error: msg,
        cached: false,
        model: null,
      });
    }
  };

  /** Render markdown-light **bold** segments in i18n strings. */
  const renderInterpolated = (text) => {
    if (typeof text !== 'string') return text;
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) =>
      /^\*\*[^*]+\*\*$/.test(part)
        ? <strong key={idx}>{part.slice(2, -2)}</strong>
        : <React.Fragment key={idx}>{part}</React.Fragment>
    );
  };

  const hasPoiData =
    (genericMarkers && genericMarkers.length > 0) ||
    (genericTypedMarkers && genericTypedMarkers.length > 0) ||
    (configPolygons && configPolygons.length > 0);

  if (!location) {
    return null;
  }
  if (!scoringMode.ready) {
    return null;
  }

  const showScoresPanel = scoringMode.source === 'hex' || hasPoiData;

  return (
    <div className="score-results-container">
      <div
        className="score-results-toolbar"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="group"
        aria-label={t('scoreResults.scoreSource', 'Izvor ocjene')}
      >
        <label className="score-source-label" htmlFor="score-source-select">
          {t('scoreResults.scoreSource', 'Izvor ocjene')}
        </label>
        <select
          id="score-source-select"
          className="score-source-select"
          value={sourceSelect}
          onChange={(e) => {
            const v = e.target.value;
            setSourceSelect(v);
            setUserScoringSourceOverride(v === 'auto' ? null : v);
          }}
        >
          <option value="auto">{t('scoreResults.sourceAuto', 'Automatski (env / server)')}</option>
          <option value="hex">{t('scoreResults.sourceHex', 'Hex (precompute)')}</option>
          <option value="api">{t('scoreResults.sourceApi', 'API (live C#)')}</option>
          <option value="hybrid">{t('scoreResults.sourceHybrid', 'Hibrid (hex ukupno + API kategorije)')}</option>
        </select>
      </div>

      {!showScoresPanel && (
        <div className="score-results-api-hint">
          <p>{t('scoreResults.apiNeedsPoi', 'Za live API ocjenu učitajte POI podatke na karti (markeri / poligoni).')}</p>
        </div>
      )}

      {showScoresPanel && (
        <>
      <div className="score-results-header" onClick={() => setExpanded(!expanded)} role="button" aria-expanded={expanded}>
        <div className="score-results-header-left">
          <span className="score-results-title-text">{t('scoreResults.title')}</span>
          {!loading && !error && totalLocationScore !== null && (
            <span className="score-total-prominent" style={{ color: getScoreColor(totalLocationScore) }}>
              {formatScore(totalLocationScore)}<span className="score-scale-small">/10</span>
            </span>
          )}
          {!loading && !error && (scoringMode.source === 'hex' || scoringMode.source === 'hybrid') && zoneInfo?.primaryZoneKey && primaryZonePct != null && (
            <span className="score-rank-badge" title={t('scoreResults.rankHint', 'Percentil u zoni')}>
              {t('scoreResults.rankPrefix', 'Bolje od')}{' '}
              {formatPct(primaryZonePct)}% · {zoneLabel(zoneInfo.primaryZoneKey)}
            </span>
          )}
          {scoresForDisplay.length > 0 && (
            <span className="score-count-badge">{scoresForDisplay.length}</span>
          )}
        </div>
        <span className={`expand-icon ${expanded ? 'expanded' : ''}`} aria-hidden>▼</span>
      </div>

      {expanded && (
        <div className="score-results-content">

          {/* Ukupna ocjena + zone percentili */}
          {!loading && !error && totalLocationScore !== null && (
            <div className="score-summary-block">
              <div className="score-summary-total">
                <span className="score-summary-label">{t('scoreResults.totalLabel', 'Dostupnost sadržaja')}</span>
                <span className="score-summary-value" style={{ color: getScoreColor(totalLocationScore) }}>
                  {formatScore(totalLocationScore)}<span className="score-scale">/10</span>
                </span>
              </div>

              {(scoringMode.source === 'hex' || scoringMode.source === 'hybrid') && headlinePct && (
                <div
                  className="score-overall-percentile"
                  style={{
                    marginTop: 8,
                    padding: '8px 12px',
                    background: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    borderRadius: 8,
                    fontSize: '0.875rem',
                    color: '#1e3a8a',
                    fontWeight: 600,
                  }}
                >
                  🏙️ Lokacija je među{' '}
                  <span style={{ fontWeight: 800 }}>
                    {formatTopPercentile(headlinePct.percentile, headlinePct.zoneLabel || undefined)}
                  </span>
                </div>
              )}

              {(scoringMode.source === 'hex' || scoringMode.source === 'hybrid') && zoneInfo?.zonePercentiles && Object.keys(zoneInfo.zonePercentiles).length > 0 && (
                <div className="score-zone-percentiles">
                  {Object.entries(zoneInfo.zonePercentiles)
                    .sort(([a], [b]) => zonePillSortIndex(a) - zonePillSortIndex(b))
                    .map(([k, v]) => (
                      <div
                        key={k}
                        className={`score-zone-pill${k === zoneInfo.primaryZoneKey ? ' primary' : ''}`}
                        title={k === zoneInfo.primaryZoneKey ? t('scoreResults.rankHint', 'Primarna zona') : ''}
                      >
                        <span className="score-zone-pill-label">{zoneLabel(k)}</span>
                        <span className="score-zone-pill-value">
                          {formatTopPercentile(v, zoneLabel(k))}
                        </span>
                      </div>
                    ))}
                </div>
              )}

              {/* Zaključak — rule-based interpretation that ties together total score, percentiles and category highlights. */}
              {verdictKey && (
                <div
                  className="score-conclusion-block"
                  style={{
                    marginTop: 12,
                    padding: '10px 12px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 8,
                    fontSize: '0.85rem',
                    color: '#0f172a',
                    lineHeight: 1.45,
                  }}
                >
                  <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: 0.6, color: '#64748b', fontWeight: 700, marginBottom: 6 }}>
                    {t('scoreResults.interpretationTitle', 'Zaključak')}
                  </div>
                  <div style={{ fontWeight: 600, marginBottom: gapNoteData ? 6 : 0 }}>
                    {t(`scoreResults.${verdictKey}`)}
                  </div>
                  {gapNoteData && (
                    <div style={{ color: '#475569', marginBottom: (topCategories.length || weakCategories.length) ? 8 : 0 }}>
                      {renderInterpolated(
                        t('scoreResults.interpretationGapNote', {
                          cityZone: gapNoteData.cityZone,
                          cityPct: gapNoteData.cityPct,
                          wideZone: gapNoteData.wideZone,
                          widePct: gapNoteData.widePct,
                          defaultValue:
                            'Postotak je niži unutar **{{cityZone}}** ({{cityPct}}%) nego u **{{wideZone}}** ({{widePct}}%) jer su gradske lokacije u prosjeku bolje opremljene — pa je konkurencija jača.',
                        })
                      )}
                    </div>
                  )}
                  {(topCategories.length > 0 || weakCategories.length > 0) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: '0.78rem' }}>
                      {topCategories.length > 0 && (
                        <div>
                          <span style={{ color: '#64748b', marginRight: 6 }}>
                            {t('scoreResults.interpretationTopCategory', 'Najjače kategorije')}:
                          </span>
                          {topCategories.map((c, i) => (
                            <span key={`top-${i}`} style={{ color: '#15803d', fontWeight: 600, marginRight: 8 }}>
                              {scoreCategoryLabel(c)} {Number(c.score).toFixed(1)}
                            </span>
                          ))}
                        </div>
                      )}
                      {weakCategories.length > 0 && (
                        <div>
                          <span style={{ color: '#64748b', marginRight: 6 }}>
                            {t('scoreResults.interpretationWeakCategory', 'Slabije kategorije')}:
                          </span>
                          {weakCategories.map((c, i) => (
                            <span key={`weak-${i}`} style={{ color: '#b45309', fontWeight: 600, marginRight: 8 }}>
                              {scoreCategoryLabel(c)} {Number(c.score).toFixed(1)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* AI deeper-interpretation CTA — calls POST /api/ai/insight on click. */}
                  <div
                    style={{
                      marginTop: 10,
                      padding: '8px 10px',
                      background: '#fffbeb',
                      border: '1px dashed #fcd34d',
                      borderRadius: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: '#92400e', fontSize: '0.78rem' }}>
                          ✨ {t('scoreResults.aiInsightTitle', 'Detaljnije AI tumačenje')}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#78350f', marginTop: 2 }}>
                          {aiStatus && aiStatus.configured === false
                            ? t(
                                'scoreResults.aiInsightNotConfigured',
                                'AI tumačenje još nije konfigurirano na serveru. Postavi Ai:ApiKey + Ai:Enabled u appsettings.'
                              )
                            : t(
                                'scoreResults.aiInsightHint',
                                'Za bogatiji zaključak — koji povezuje ocjene po kategorijama, sadržaje u blizini, prometnu povezanost i karakter zone — pošalji ovu lokaciju na AI analizu.'
                              )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleAiInsightRequest(); }}
                        disabled={aiState.loading || (aiStatus && aiStatus.configured === false)}
                        style={{
                          background: aiState.loading || (aiStatus && aiStatus.configured === false) ? '#fde68a' : '#f59e0b',
                          color: aiState.loading || (aiStatus && aiStatus.configured === false) ? '#78350f' : '#fff',
                          border: 'none',
                          borderRadius: 6,
                          padding: '6px 12px',
                          fontWeight: 700,
                          fontSize: '0.78rem',
                          cursor: aiState.loading || (aiStatus && aiStatus.configured === false) ? 'default' : 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {aiState.loading
                          ? t('scoreResults.aiInsightLoading', 'Generiram…')
                          : aiState.text
                            ? t('scoreResults.aiInsightRefresh', 'Osvježi tumačenje')
                            : t('scoreResults.aiInsightCta', 'Zatraži AI tumačenje')}
                      </button>
                    </div>

                    {aiState.error && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: '6px 8px',
                          background: '#fef2f2',
                          border: '1px solid #fecaca',
                          borderRadius: 4,
                          color: '#991b1b',
                          fontSize: '0.75rem',
                        }}
                      >
                        ⚠ {aiState.error}
                      </div>
                    )}

                    {aiState.text && !aiState.error && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: '8px 10px',
                          background: '#fff',
                          border: '1px solid #fde68a',
                          borderRadius: 4,
                          color: '#1f2937',
                          fontSize: '0.82rem',
                          lineHeight: 1.5,
                          whiteSpace: 'pre-wrap',
                        }}
                      >
                        {aiState.text}
                        <div style={{ marginTop: 6, fontSize: '0.65rem', color: '#92400e', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {aiState.cached && (
                            <span title={t('scoreResults.aiInsightCachedHint', 'Iz cache-a — istog hexa, < 24h')}>
                              💾 {t('scoreResults.aiInsightCached', 'Cache')}
                            </span>
                          )}
                          {aiState.model && (
                            <span style={{ opacity: 0.7 }}>{aiState.model}</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Imputed from parent notice */}
              {(scoringMode.source === 'hex' || scoringMode.source === 'hybrid') && imputedMeta?.imputedFromParent && (
                <div className="score-imputed-notice">
                  ℹ️ {t('scoreResults.imputedFromParent', 'Ocjena preuzeta iz šire zone')}
                  {' '}(H3 res {imputedMeta.parentResolution})
                </div>
              )}
            </div>
          )}

          {loading && (
            <div className="score-loading">
              <div className="spinner" aria-hidden />
              <p>{t('scoreResults.calculating', 'Računam ocjene...')}</p>
            </div>
          )}

          {error && (
            <div className="score-error">
              <span aria-hidden>⚠️</span>
              <p>{error}</p>
            </div>
          )}

          {!loading && !error && scoresForDisplay.length === 0 && (
            <div className="score-empty">
              <p>{t('scoreResults.noScores', 'Nema dostupnih ocjena')}</p>
            </div>
          )}

          {!loading && !error && scoresForDisplay.length > 0 && (
            <>
            {/* Importance settings toggle */}
            <div className="score-importance-toggle">
              <button
                className={`score-importance-btn${showImportancePanel ? ' active' : ''}`}
                onClick={() => setShowImportancePanel(v => !v)}
                title={t('scoreResults.adjustImportance', 'Podesi važnost kategorija')}
              >
                ⚙ {t('scoreResults.importance', 'Važnost')}
              </button>
              {Object.values(categoryImportance).some(v => v !== 1.0) && (
                <button
                  className="score-importance-reset"
                  onClick={() => setCategoryImportance({})}
                  title={t('scoreResults.resetImportance', 'Resetiraj na zadano')}
                >
                  ↺ Reset
                </button>
              )}
            </div>

            {/* Importance sliders panel */}
            {showImportancePanel && (
              <div className="score-importance-panel">
                <p className="score-importance-hint">
                  {t('scoreResults.importanceHint', 'Podesi koliko ti je svaka kategorija bitna. Veća vrijednost = jači utjecaj na ukupnu ocjenu.')}
                </p>
                {scoringMode.source === 'hex' && (
                  <p className="score-importance-hex-notice">
                    {t('scoreResults.hexImportanceNotice', 'Napomena: Hex (precompute) ocjena je unaprijed izračunata i ne mijenja se pomoću klizača. Prebaci na "API (live C#)" za prilagodbu važnosti u realnom vremenu.')}
                  </p>
                )}
                {scoringMode.source === 'hybrid' && (
                  <p className="score-importance-hex-notice">
                    {t(
                      'scoreResults.hybridImportanceNotice',
                      'Hibrid: klizači mijenjaju samo ocjene kategorija (live API). Ukupna ocjena i rang u zoni ostaju iz hex precompute.'
                    )}
                  </p>
                )}
                {scoresForDisplay
                  .slice()
                  .sort((a, b) => {
                    const an = categoryShowsNegativeImpact(a);
                    const bn = categoryShowsNegativeImpact(b);
                    if (an !== bn) return an ? 1 : -1;
                    return (b.weightPercent ?? 0) - (a.weightPercent ?? 0);
                  })
                  .map((category) => {
                    const catId = category.categoryId;
                    const val = categoryImportance[catId] ?? 1.0;
                    return (
                      <div key={catId} className="score-importance-row">
                        <span className="score-importance-name">
                          {scoreCategoryLabel(category)}
                        </span>
                        <input
                          type="range"
                          min="0"
                          max="2"
                          step="0.1"
                          value={val}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            setCategoryImportance(prev => ({ ...prev, [catId]: v }));
                          }}
                          className="score-importance-slider"
                        />
                        <span className={`score-importance-value${val === 0 ? ' zero' : val >= 1.5 ? ' high' : ''}`}>
                          {val.toFixed(1)}x
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}

            {mapNavigateFeedback && (
              <div className="score-map-navigate-feedback" role="status">
                {mapNavigateFeedback}
              </div>
            )}

            <div className="score-list-compact">
              {scoresForDisplay
                .slice()
                .sort((a, b) => {
                  const an = categoryShowsNegativeImpact(a);
                  const bn = categoryShowsNegativeImpact(b);
                  if (an !== bn) return an ? 1 : -1;
                  return (b.score ?? b.Score ?? 0) - (a.score ?? a.Score ?? 0);
                })
                .map((category, index) => {
                  const n = getCategoryItemCount(category);
                  const nearest = getNearestKm(category);
                  const sc = category.score ?? category.Score ?? 0;
                  const quality = category.quality ?? category.Quality ?? null;
                  const wp = category.weightPercent ?? category.WeightPercent ?? null;
                  const inclTotals = category.includeInTotals !== false;
                  const countPart = inclTotals
                    ? (n === 1
                        ? t('scoreResults.contentSingular')
                        : t('scoreResults.contentPlural', { count: n }))
                    : null;
                  const mapNav = typeof onScoreCategoryNavigate === 'function';
                  const rowClass = mapNav ? 'score-row score-row--clickable' : 'score-row';
                  const goMap = () => {
                    if (mapNav) onScoreCategoryNavigate(category);
                  };
                  const onRowKeyDown = (e) => {
                    if (!mapNav) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      goMap();
                    }
                  };
                  return (
                    <div
                      key={category.categoryId || index}
                      className={rowClass}
                      role={mapNav ? 'button' : undefined}
                      tabIndex={mapNav ? 0 : undefined}
                      onClick={mapNav ? goMap : undefined}
                      onKeyDown={mapNav ? onRowKeyDown : undefined}
                      title={
                        mapNav
                          ? t(
                              'scoreResults.clickToShowOnMap',
                              'Klik: prikaži na karti i otvori popis u Kategorijama (najbliže)'
                            )
                          : undefined
                      }
                    >
                      <div className="score-row-text">
                        <span className="score-row-name">
                          {scoreCategoryLabel(category)}
                          {wp != null && (
                            <span className="score-weight-badge" title={t('scoreResults.weightHint', 'Utjecaj na ukupnu ocjenu')}>
                              {wp.toFixed(0)}%
                            </span>
                          )}
                        </span>
                        <span className="score-row-meta">
                          {countPart && <>{countPart}<span className="score-row-meta-sep"> · </span></>}
                          {t('scoreResults.nearestShort', 'najbliže')}{' '}
                          {formatNearestDistanceKm(nearest)}
                        </span>
                        {quality !== null && (
                          <div className="score-quality-bar">
                            <div
                              className="score-quality-fill"
                              style={{
                                width: `${Math.round(quality * 100)}%`,
                                background: getScoreColor(sc),
                              }}
                            />
                          </div>
                        )}
                      </div>
                      <div className="score-row-right">
                        {mapNav && (
                          <span className="score-row-map-hint" aria-hidden>📍</span>
                        )}
                        {categoryShowsNegativeImpact(category) && (
                          <span className="score-negative-badge">{t('scoreResults.negative', 'Negativno')}</span>
                        )}
                        <span className="score-row-value" style={{ color: getScoreColor(sc) }}>
                          {formatScore(sc)}/10
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>
            </>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
};

export default ScoreResults;
