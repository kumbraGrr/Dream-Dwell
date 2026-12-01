/**
 * Odabir izvora ocjene lokacije:
 * - "api" — POST /Score/calculate-science (POI s klijenta, live C#)
 * - "hex" — GET /hexscore/location (precomputed iz hex_scores)
 * - "hybrid" — ukupna ocjena + zone iz hex; kategorije i prikaz sadržaja iz API-ja
 *
 * Prioritet:
 * 1. Korisnički izbor u pregledniku (localStorage) — ako je postavljen
 * 2. REACT_APP_LOCATION_SCORE_SOURCE (build-time)
 * 3. GET /api/config/client-scoring (JWT) — appsettings ClientScoring
 * 4. default "api"
 */

import API_BASE_URL from './api';

export const LS_SCORING_SOURCE = 'dreamdwell.locationScoreSource';

/** @typedef {'hex'|'api'|'hybrid'} ScoringSource */

function parseEnvSource() {
  const v = (process.env.REACT_APP_LOCATION_SCORE_SOURCE || '').trim().toLowerCase();
  if (v === 'hex' || v === 'api' || v === 'hybrid') return v;
  return null;
}

function authHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

let _remoteCache = null;
let _remoteInFlight = null;

/** Pozovi nakon prijave (JWT dostupan) da se ponovno učita server default iz /config/client-scoring. */
export function invalidateScoringRemoteCache() {
  _remoteCache = null;
  _remoteInFlight = null;
}

async function fetchRemoteScoringOnce() {
  if (_remoteCache !== null) return _remoteCache;
  if (_remoteInFlight) return _remoteInFlight;
  _remoteInFlight = fetch(`${API_BASE_URL}/config/client-scoring`, {
    headers: authHeaders(),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((data) => {
      _remoteCache = data;
      _remoteInFlight = null;
      return data;
    });
  return _remoteInFlight;
}

/**
 * Korisnički override: 'hex' | 'api' | null (null = automatski prema env/serveru)
 * @returns {'hex'|'api'|'hybrid'|null}
 */
export function getUserScoringSourceOverride() {
  try {
    const v = localStorage.getItem(LS_SCORING_SOURCE);
    if (v === 'hex' || v === 'api' || v === 'hybrid') return v;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * @param {'hex'|'api'|'hybrid'|'auto'|null} src — 'auto' ili null briše override
 */
export function setUserScoringSourceOverride(src) {
  try {
    if (src === null || src === 'auto') {
      localStorage.removeItem(LS_SCORING_SOURCE);
      _remoteCache = null;
    } else if (src === 'hex' || src === 'api' || src === 'hybrid') {
      localStorage.setItem(LS_SCORING_SOURCE, src);
    }
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('dreamdwell-scoring-source-changed'));
  }
}

/**
 * @typedef {object} ZoneRankingConfig
 * @property {{ areaKey: string, zoneKey: string }[]} [primaryDetectionOrder]
 * @property {Record<string, string[]>} [pillOrderByPrimary]
 * @property {Record<string, string>} [zoneLabels]
 * @property {string} [heatmapRankCityAreaKey]
 */

/**
 * @returns {Promise<{ locationScoreSource: 'hex'|'api'|'hybrid', hexResolution: number, hexScoringVersion: string, zoneRanking: ZoneRankingConfig|null }>}
 */
export async function getEffectiveScoringConfig() {
  const envDefaults = {
    hexResolution: parseInt(process.env.REACT_APP_HEX_SCORE_RESOLUTION || '9', 10) || 9,
    hexScoringVersion: (process.env.REACT_APP_HEX_SCORE_VERSION || '1.0').trim(),
  };

  // Always fetch remote config for resolution/version — user override only affects the source
  const remote = await fetchRemoteScoringOnce();
  const hexResolution = (remote && Number(remote.hexResolution)) || envDefaults.hexResolution;
  const hexScoringVersion =
    (remote && String(remote.hexScoringVersion || '').trim()) || envDefaults.hexScoringVersion;
  const zoneRanking = remote && remote.zoneRanking && typeof remote.zoneRanking === 'object'
    ? remote.zoneRanking
    : null;

  // Source priority: user localStorage > REACT_APP env var > remote appsettings > 'api'
  const user = getUserScoringSourceOverride();
  if (user === 'hex' || user === 'api' || user === 'hybrid') {
    return { locationScoreSource: user, hexResolution, hexScoringVersion, zoneRanking };
  }

  const envSrc = parseEnvSource();
  if (envSrc) {
    return { locationScoreSource: envSrc, hexResolution, hexScoringVersion, zoneRanking };
  }

  if (remote && typeof remote.locationScoreSource === 'string') {
    const raw = remote.locationScoreSource.toLowerCase();
    const src = raw === 'hex' ? 'hex' : raw === 'hybrid' ? 'hybrid' : 'api';
    return { locationScoreSource: src, hexResolution, hexScoringVersion, zoneRanking };
  }

  return { locationScoreSource: 'api', hexResolution, hexScoringVersion, zoneRanking };
}

/**
 * GET /hexscore/location JSON → isti oblik kao calculate-science (categories + totalScore).
 */
export function normalizeHexLocationToScienceResult(dto) {
  const total = dto.totalScore ?? dto.TotalScore;
  const cats = dto.categoryScores ?? dto.CategoryScores;
  const zonePercentiles = dto.zonePercentiles ?? dto.ZonePercentiles ?? null;
  const primaryZoneKey = dto.primaryZoneKey ?? dto.PrimaryZoneKey ?? null;
  const categories = [];
  if (cats && typeof cats === 'object') {
    for (const [idStr, v] of Object.entries(cats)) {
      const categoryId = parseInt(idStr, 10);
      if (Number.isNaN(categoryId)) continue;
      const o = v && typeof v === 'object' ? v : {};
      categories.push({
        categoryId,
        categoryName: o.categoryName ?? o.CategoryName ?? '',
        score: o.score ?? o.Score ?? 0,
        quality: o.quality ?? o.Quality ?? 0,
        count: o.count ?? o.Count ?? 0,
        nearestDistanceKm: o.nearestKm ?? o.NearestKm ?? o.nearest_km ?? null,
        isNegative: !!(o.isNegative ?? o.is_negative ?? o.IsNegative),
        negativeImpactApplies: false,
        method: o.method ?? o.Method ?? '',
      });
    }
  }
  categories.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  // Extract __meta__ (imputedFromParent) from raw categoryScores if present
  const imputedMeta = cats && typeof cats === 'object'
    ? (cats.__meta__ ?? cats['__meta__'] ?? null)
    : null;

  return {
    totalScore: total,
    penaltyApplied: null,
    categories,
    _source: 'hex',
    _imputedMeta: imputedMeta,
    percentileRank: dto.percentileRank ?? dto.PercentileRank,
    h3Index: dto.h3Index ?? dto.H3Index,
    zonePercentiles,
    primaryZoneKey,
  };
}

/**
 * Broj sadržaja iz hex odgovora za kategoriju (isti kao u ScoreResults), za usklađivanje s listom na karti.
 * @param {Array} items — stavke iz groupItemsByCategory za jednu kategoriju
 * @param {{ scores?: Array, scoreSource?: string }} scoresData — stanje iz Details (scoreSource: 'hex' | 'api' | 'hybrid')
 * @returns {number|null}
 */
export function getHexScoreCountForCategoryItems(items, scoresData) {
  if (!scoresData || scoresData.scoreSource !== 'hex') return null;
  const cid = (items || []).find((i) => i?.categoryId != null)?.categoryId;
  if (cid == null) return null;
  const row = (scoresData.scores || []).find(
    (s) => Number(s.categoryId ?? s.CategoryId) === Number(cid)
  );
  if (!row) return null;
  const n = row.count ?? row.Count;
  return typeof n === 'number' && !Number.isNaN(n) ? n : null;
}

/**
 * Zamijeni `count` u categoryEntries hex brojem (PDF / dijeljeni izvještaj / sažeci).
 * @param {Array<{ category: string, count: number, items: Array }>} categoryEntries
 * @param {{ scores?: Array, scoreSource?: string }} scoresData
 */
export function enrichCategoryEntriesWithHexCounts(categoryEntries, scoresData) {
  if (!scoresData || scoresData.scoreSource !== 'hex' || !Array.isArray(categoryEntries)) {
    return categoryEntries;
  }
  return categoryEntries.map((e) => {
    const hexN = getHexScoreCountForCategoryItems(e.items, scoresData);
    if (hexN == null) return e;
    return { ...e, count: hexN };
  });
}
