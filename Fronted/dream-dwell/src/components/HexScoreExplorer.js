import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Map, { Popup, NavigationControl, Source, Layer } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import './HexScoreExplorer.css';

import API_BASE_URL from '../config/api';

const BASEMAPS = [
  { id: 'light', label: 'Light', url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' },
  { id: 'dark', label: 'Dark', url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
];

/** NTILE 1 = najniži score, 10 = najviši — boja od crvene do zelene */
const DECILE_COLORS = [
  '#7f1d1d',
  '#b91c1c',
  '#ea580c',
  '#f97316',
  '#eab308',
  '#a3e635',
  '#84cc16',
  '#22c55e',
  '#16a34a',
  '#14532d',
];

/** D0 = izvan raspona (npr. izvan Grada pri načinu „Grad Zagreb“) */
function decileColor(decile) {
  const d = Number(decile);
  if (d === 0) return '#9ca3af';
  if (!Number.isFinite(d) || d < 1 || d > 10) return '#9ca3af';
  return DECILE_COLORS[d - 1];
}

function getAuthHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function pickHexFields(h) {
  return {
    h3Index: h.h3Index ?? h.H3Index ?? '',
    centerLat: Number(h.centerLat ?? h.CenterLat),
    centerLon: Number(h.centerLon ?? h.CenterLon),
    totalScore: Number(h.totalScore ?? h.TotalScore ?? 0),
    percentileRank: Number(h.percentileRank ?? h.PercentileRank ?? 0),
    decile: Number(h.decile ?? h.Decile ?? 0),
    boundary: h.boundary ?? h.Boundary ?? null,
  };
}

function parseH3Boundary(boundary) {
  // boundary comes from Postgres h3_cell_to_boundary(cell) as a string:
  // "((lon,lat),(lon,lat),...)"
  if (typeof boundary !== 'string') return null;
  const pairs = [];
  const re = /\(([-\d.]+)\s*,\s*([-\d.]+)\)/g;
  let m;
  // eslint-disable-next-line no-cond-assign
  while ((m = re.exec(boundary)) !== null) {
    const lon = Number(m[1]);
    const lat = Number(m[2]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      pairs.push([lon, lat]);
    }
  }
  if (pairs.length < 4) return null;
  // Close ring for GeoJSON
  const first = pairs[0];
  const last = pairs[pairs.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    pairs.push([first[0], first[1]]);
  }
  return pairs;
}

const HexScoreExplorer = () => {
  const mapRef = useRef(null);
  const debounceRef = useRef(null);
  const mapInstanceRef = useRef(null);

  const [resolution, setResolution] = useState(9);
  const [scoringVersion, setScoringVersion] = useState('');
  const [versions, setVersions] = useState([]);
  const [basemap, setBasemap] = useState('light');

  const [hexes, setHexes] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [statsLoading, setStatsLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedHex, setSelectedHex] = useState(null);
  const [hoveredH3, setHoveredH3] = useState(null);
  const [showList, setShowList] = useState(true);

  /** global = NTILE nad svim hexovima verzije; viewport = samo vidljivi okvir; city_zagreb = samo unutar poligona grada */
  const [rankScope, setRankScope] = useState('global');

  const mapStyle = BASEMAPS.find((b) => b.id === basemap)?.url || BASEMAPS[0].url;

  // Load available scoring versions on mount
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/hexscore/versions`, { headers: getAuthHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          setVersions(data);
          setScoringVersion((prev) => prev || data[0]);
        }
      } catch (e) {
        console.warn('hexscore/versions', e);
      }
    })();
  }, []);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const params = new URLSearchParams({
        resolution: String(resolution),
      });
      if (scoringVersion.trim()) params.set('version', scoringVersion.trim());
      const res = await fetch(`${API_BASE_URL}/hexscore/stats?${params}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(`Stats HTTP ${res.status}`);
      const data = await res.json();
      setStats(data);
    } catch (e) {
      console.warn('hexscore/stats', e);
      setStats(null);
    } finally {
      setStatsLoading(false);
    }
  }, [resolution, scoringVersion]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const fetchHeatmapForBounds = useCallback(
    async (south, west, north, east) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          south: String(south),
          west: String(west),
          north: String(north),
          east: String(east),
          resolution: String(resolution),
        });
        if (scoringVersion.trim()) params.set('version', scoringVersion.trim());
        if (rankScope && rankScope !== 'global') params.set('rankScope', rankScope);
        const res = await fetch(`${API_BASE_URL}/hexscore/heatmap?${params}`, {
          headers: getAuthHeaders(),
        });
        if (res.status === 401) {
          throw new Error('Niste prijavljeni (JWT).');
        }
        if (!res.ok) throw new Error(`Heatmap HTTP ${res.status}`);
        const data = await res.json();
        const raw = data.hexes ?? data.Hexes ?? [];
        setHexes(raw.map(pickHexFields));
      } catch (e) {
        setError(e.message || String(e));
        setHexes([]);
      } finally {
        setLoading(false);
      }
    },
    [resolution, scoringVersion, rankScope]
  );

  const scheduleHeatmapFetch = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map || !map.getBounds) return;
    const b = map.getBounds();
    const south = b.getSouth();
    const west = b.getWest();
    const north = b.getNorth();
    const east = b.getEast();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      fetchHeatmapForBounds(south, west, north, east);
    }, 450);
  }, [fetchHeatmapForBounds]);

  useEffect(() => {
    const t = setTimeout(() => {
      mapRef.current?.resize?.();
    }, 250);
    return () => clearTimeout(t);
  }, []);

  const onMapLoad = useCallback(() => {
    const m = mapRef.current?.getMap?.() ?? null;
    mapInstanceRef.current = m;
    scheduleHeatmapFetch();
  }, [scheduleHeatmapFetch]);

  const onMapMoveEnd = useCallback(() => {
    const m = mapRef.current?.getMap?.() ?? null;
    if (m) mapInstanceRef.current = m;
    scheduleHeatmapFetch();
  }, [scheduleHeatmapFetch]);

  useEffect(() => {
    scheduleHeatmapFetch();
  }, [rankScope, scheduleHeatmapFetch]);

  const sortedHexes = useMemo(() => {
    return [...hexes].sort((a, b) => b.totalScore - a.totalScore);
  }, [hexes]);

  const hexFeatureCollection = useMemo(() => {
    const features = [];
    for (const h of hexes) {
      const ring = parseH3Boundary(h.boundary);
      if (!ring) continue;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
        properties: {
          h3Index: h.h3Index,
          centerLat: h.centerLat,
          centerLon: h.centerLon,
          totalScore: h.totalScore,
          percentileRank: h.percentileRank,
          decile: h.decile,
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [hexes]);

  const decileMatchExpression = useMemo(() => {
    // mapbox-style expression (D0 = siva)
    const match = ['match', ['get', 'decile']];
    match.push(0, decileColor(0));
    for (let d = 1; d <= 10; d += 1) {
      match.push(d, decileColor(d));
    }
    match.push('#9ca3af');
    return match;
  }, []);

  const handleApplyFilters = () => {
    loadStats();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const map = mapInstanceRef.current;
    if (map?.getBounds) {
      const b = map.getBounds();
      fetchHeatmapForBounds(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    } else {
      scheduleHeatmapFetch();
    }
  };

  return (
    <div className="hex-container">
      <div className="hex-sidebar">
        <div className="hex-sidebar-header">
          <h3>Hex ocjene (heatmap)</h3>
          <span className="hex-badge">{hexes.length} hex</span>
        </div>

        <div className="hex-filters">
          <div className="hex-filter-row">
            <div className="hex-filter-group">
              <label htmlFor="hex-res">H3 rezolucija</label>
              <select
                id="hex-res"
                value={resolution}
                onChange={(e) => setResolution(Number(e.target.value))}
              >
                <option value={7}>7 (~5 km)</option>
                <option value={8}>8 (~1.2 km)</option>
                <option value={9}>9 (~174 m)</option>
                <option value={10}>10 (~66 m)</option>
              </select>
            </div>
            <div className="hex-filter-group">
              <label htmlFor="hex-ver">Verzija</label>
              {versions.length > 0 ? (
                <select
                  id="hex-ver"
                  value={scoringVersion}
                  onChange={(e) => setScoringVersion(e.target.value)}
                >
                  {versions.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              ) : (
                <input
                  id="hex-ver"
                  type="text"
                  value={scoringVersion}
                  onChange={(e) => setScoringVersion(e.target.value)}
                  placeholder="1.0"
                />
              )}
            </div>
          </div>
          <div className="hex-filter-group">
            <label htmlFor="hex-rank-scope">Decile / usporedba</label>
            <select
              id="hex-rank-scope"
              value={rankScope}
              onChange={(e) => setRankScope(e.target.value)}
            >
              <option value="global">Cijeli skup (verzija + rezolucija)</option>
              <option value="viewport">Samo vidljivo područje (extent)</option>
              <option value="city_zagreb">Grad Zagreb (poligon)</option>
            </select>
          </div>
          <button type="button" className="hex-btn-primary" onClick={handleApplyFilters}>
            Primijeni i osvježi
          </button>
        </div>

        <div className="hex-hint">
          Pomakni ili zumiraj kartu — hexovi u vidljivom okviru učitavaju se automatski (max 5000 po
          zahtjevu).
        </div>

        {!statsLoading && stats && (
          <div className="hex-stats">
            <div className="hex-stat">
              <span className="hex-stat-label">Hexova (verzija)</span>
              <span className="hex-stat-value">{stats.hexCount ?? stats.HexCount ?? '—'}</span>
            </div>
            <div className="hex-stat">
              <span className="hex-stat-label">Prosjek</span>
              <span className="hex-stat-value">
                {stats.avgScore != null || stats.AvgScore != null
                  ? Number(stats.avgScore ?? stats.AvgScore).toFixed(2)
                  : '—'}
              </span>
            </div>
            <div className="hex-stat">
              <span className="hex-stat-label">Min – max</span>
              <span className="hex-stat-value">
                {stats.minScore != null || stats.MinScore != null
                  ? `${Number(stats.minScore ?? stats.MinScore).toFixed(1)} – ${Number(
                      stats.maxScore ?? stats.MaxScore
                    ).toFixed(1)}`
                  : '—'}
              </span>
            </div>
            <div className="hex-stat">
              <span className="hex-stat-label">Zadnji run</span>
              <span className="hex-stat-value" style={{ fontSize: '0.72rem', fontWeight: 500 }}>
                {(stats.lastComputed ?? stats.LastComputed)
                  ? new Date(stats.lastComputed ?? stats.LastComputed).toLocaleString('hr-HR')
                  : '—'}
              </span>
            </div>
          </div>
        )}

        <div className="hex-legend">
          <div className="hex-legend-title">
            {rankScope === 'viewport' && 'Decile (samo hexovi u okviru)'}
            {rankScope === 'city_zagreb' && 'Decile (unutar Grada Zagreba)'}
            {rankScope === 'global' && 'Decile (cijeli skup podataka)'}
          </div>
          <p className="hex-legend-scope-hint">
            {rankScope === 'global' &&
              'NTILE(10) po total_score nad svim hexovima ove verzije i rezolucije.'}
            {rankScope === 'viewport' &&
              'NTILE(10) samo nad hexovima u trenutačno vidljivom okviru — dobro za usporedbu u zumu.'}
            {rankScope === 'city_zagreb' &&
              'NTILE(10) samo nad hexovima unutar poligona grada. Izvan grada: siva (D0).'}
          </p>
          <div className="hex-legend-grid">
            {rankScope === 'city_zagreb' && (
              <div className="hex-legend-item">
                <span className="hex-legend-dot" style={{ background: decileColor(0) }} />
                <span>D0 (izvan grada)</span>
              </div>
            )}
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => (
              <div key={d} className="hex-legend-item">
                <span className="hex-legend-dot" style={{ background: decileColor(d) }} />
                <span>
                  D{d} {d === 1 ? '(najniže)' : d === 10 ? '(najviše)' : ''}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="hex-basemap-row">
          {BASEMAPS.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`hex-basemap-btn ${basemap === b.id ? 'active' : ''}`}
              onClick={() => setBasemap(b.id)}
            >
              {b.label}
            </button>
          ))}
        </div>

        <button type="button" className="hex-list-toggle" onClick={() => setShowList((v) => !v)}>
          {showList ? 'Sakrij listu hexova' : 'Prikaži listu hexova'}
        </button>

        {showList && (
          <div className="hex-list">
            {sortedHexes.map((h, idx) => {
              const sel = selectedHex && selectedHex.h3Index === h.h3Index;
              const hover = hoveredH3 === h.h3Index;
              const size = sel || hover ? 12 : 10;
              return (
                <div
                  key={h.h3Index || idx}
                  className={`hex-list-item ${sel ? 'selected' : ''}`}
                  onClick={() => setSelectedHex(h)}
                  onMouseEnter={() => setHoveredH3(h.h3Index)}
                  onMouseLeave={() => setHoveredH3(null)}
                >
                  <span
                    className="hex-list-item-dot"
                    style={{ background: decileColor(h.decile), width: size, height: size }}
                  />
                  <div className="hex-list-item-main">
                    <div className="hex-list-item-score">{h.totalScore.toFixed(2)} / 10</div>
                    <div className="hex-list-item-sub">
                      pct {h.percentileRank?.toFixed?.(1) ?? h.percentileRank}% ·{' '}
                      {Number(h.decile) === 0 ? 'D0' : `D${h.decile}`} · {h.h3Index.slice(0, 12)}…
                    </div>
                  </div>
                </div>
              );
            })}
            {hexes.length === 0 && !loading && (
              <div style={{ padding: 12, fontSize: '0.8rem', color: '#9ca3af' }}>
                Nema hexova u vidljivom području ili podaci nisu generirani.
              </div>
            )}
          </div>
        )}
      </div>

      <div className="hex-map-wrap">
        {error && (
          <div className="hex-error" style={{ position: 'absolute', zIndex: 2, left: 8, top: 8, right: 8 }}>
            {error}
          </div>
        )}
        {loading && (
          <div
            style={{
              position: 'absolute',
              zIndex: 1,
              right: 48,
              top: 8,
              background: 'rgba(255,255,255,0.9)',
              padding: '6px 10px',
              borderRadius: 6,
              fontSize: '0.75rem',
            }}
          >
            Učitavam…
          </div>
        )}
        <Map
          ref={mapRef}
          initialViewState={{ latitude: 45.815, longitude: 15.9819, zoom: 11 }}
          style={{ width: '100%', height: '100%' }}
          mapStyle={mapStyle}
          onLoad={onMapLoad}
          onMoveEnd={onMapMoveEnd}
          onClick={(e) => {
            const f = e?.features?.[0];
            const p = f?.properties;
            if (!p?.h3Index) {
              setSelectedHex(null);
              return;
            }
            setSelectedHex({
              h3Index: p.h3Index,
              centerLat: Number(p.centerLat),
              centerLon: Number(p.centerLon),
              totalScore: Number(p.totalScore),
              percentileRank: Number(p.percentileRank),
              decile: Number(p.decile),
            });
          }}
          interactiveLayerIds={['hex-scores-fill']}
        >
          <NavigationControl position="top-right" />

          <Source id="hex-scores-source" type="geojson" data={hexFeatureCollection}>
            <Layer
              id="hex-scores-fill"
              type="fill"
              paint={{
                'fill-color': decileMatchExpression,
                'fill-opacity': 0.55,
              }}
            />
            <Layer
              id="hex-scores-line"
              type="line"
              paint={{
                'line-color': '#111827',
                'line-width': 0.8,
                'line-opacity': 0.35,
              }}
            />
            <Layer
              id="hex-scores-selected-outline"
              type="line"
              filter={
                selectedHex?.h3Index
                  ? ['==', ['get', 'h3Index'], selectedHex.h3Index]
                  : ['==', ['get', 'h3Index'], '__none__']
              }
              paint={{
                'line-color': '#ffffff',
                'line-width': 2.5,
                'line-opacity': 0.95,
              }}
            />
          </Source>

          {selectedHex && (
            <Popup
              latitude={selectedHex.centerLat}
              longitude={selectedHex.centerLon}
              onClose={() => setSelectedHex(null)}
              closeOnClick={false}
              anchor="bottom"
              offset={12}
              maxWidth="320px"
            >
              <div className="hex-popup">
                <div className="hex-popup-title">{selectedHex.totalScore.toFixed(2)} / 10</div>
                <div className="hex-popup-row">
                  <span>Percentil</span>
                  <strong>{Number(selectedHex.percentileRank).toFixed(1)}%</strong>
                </div>
                <div className="hex-popup-row">
                  <span>Decile</span>
                  <strong>
                    {Number(selectedHex.decile) === 0
                      ? '0 (izvan raspona za ovaj način)'
                      : selectedHex.decile}
                  </strong>
                </div>
                <div className="hex-popup-row">
                  <span>Centar</span>
                  <span>
                    {selectedHex.centerLat.toFixed(5)}, {selectedHex.centerLon.toFixed(5)}
                  </span>
                </div>
                <div className="hex-popup-muted">{selectedHex.h3Index}</div>
              </div>
            </Popup>
          )}
        </Map>
      </div>
    </div>
  );
};

export default HexScoreExplorer;
