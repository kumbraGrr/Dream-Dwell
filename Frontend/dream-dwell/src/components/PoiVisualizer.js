import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import MapGL, { Popup, NavigationControl, Source, Layer } from 'react-map-gl/maplibre';
import maplibre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import './PoiVisualizer.css';

const DEFAULT_CENTER = { longitude: 15.9819, latitude: 45.815, zoom: 11 };

/** Backend table used for POI rows (polygon configs use the sibling *point* table). */
function poiTableNameForConfig(config) {
  const t = config.tableName || '';
  if (config.geomType === 'Polygon' && typeof t === 'string' && t.toLowerCase().includes('polygon')) {
    return t.replace(/polygon/i, 'point');
  }
  return t;
}

function isPoiBackedConfig(config) {
  const g = config.geomType;
  return g === 'Point' || g === 'PolygonPoint' || g === 'Polygon';
}

function pickLatLon(record) {
  const lat = Number(record.latitude ?? record.Latitude);
  const lon = Number(record.longitude ?? record.Longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

const CATEGORY_HUES = [210, 145, 25, 280, 330, 175, 55, 310, 200, 95];

function colorForCategory(categoryId) {
  const id = Number(categoryId);
  const idx = Number.isFinite(id) ? Math.abs(id) % CATEGORY_HUES.length : 0;
  const h = CATEGORY_HUES[idx];
  return `hsl(${h}, 72%, 42%)`;
}

const PoiVisualizer = () => {
  const service = useMemo(() => new ConfigurationManagerService(), []);
  const mapRef = useRef(null);

  const [poiSources, setPoiSources] = useState([]);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState(null);

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [limit, setLimit] = useState(2000);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [geojson, setGeojson] = useState({ type: 'FeatureCollection', features: [] });
  const [recordsByFeatureId, setRecordsByFeatureId] = useState({});
  const [loadSummary, setLoadSummary] = useState([]);

  const [popup, setPopup] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setMetaLoading(true);
      setMetaError(null);
      try {
        const data = await service.getAllConfigurations();
        if (cancelled) return;
        const cats = data.categories || [];

        const list = (data.configurations || [])
          .filter(isPoiBackedConfig)
          .map((c) => {
            const catId = c.categoryId ?? c.CategoryId;
            const cat = cats.find((x) => (x.id ?? x.Id) === catId);
            const categoryLabel =
              c.category ||
              (cat ? cat.name || cat.Name : null) ||
              (catId != null ? `Category ${catId}` : 'Uncategorized');

            const poiTable = poiTableNameForConfig(c);
            return {
              id: String(c.id ?? c.Id),
              configId: c.id ?? c.Id,
              tableName: c.tableName,
              poiTableName: poiTable,
              geomType: c.geomType,
              categoryId: catId,
              categoryLabel,
              typeColumn: c.typeColumn || null,
              typeValues: Array.isArray(c.typeValues) ? c.typeValues : [],
              color: colorForCategory(catId),
            };
          })
          .sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel) || a.tableName.localeCompare(b.tableName));

        setPoiSources(list);
      } catch (e) {
        if (!cancelled) setMetaError(e.message || String(e));
      } finally {
        if (!cancelled) setMetaLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [service]);

  const groupedByCategory = useMemo(() => {
    const map = new Map();
    for (const src of poiSources) {
      const key = src.categoryLabel || '—';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(src);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [poiSources]);

  const toggleSource = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(poiSources.map((s) => s.id)));
  }, [poiSources]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const loadOnMap = useCallback(async () => {
    const selected = poiSources.filter((s) => selectedIds.has(s.id));
    if (selected.length === 0) {
      setLoadError('Select at least one configuration.');
      return;
    }
    setLoading(true);
    setLoadError(null);
    setPopup(null);

    const features = [];
    const records = {};
    const summary = [];

    const results = await Promise.allSettled(
      selected.map((src) => service.getPoiData(src.poiTableName, limit, 0))
    );

    selected.forEach((src, i) => {
      const res = results[i];
      if (res.status === 'rejected') {
        summary.push({
          tableName: src.tableName,
          category: src.categoryLabel,
          count: 0,
          error: res.reason?.message || String(res.reason),
        });
        return;
      }
      const rows = Array.isArray(res.value) ? res.value : [];
      const truncated = rows.length >= limit;
      summary.push({
        tableName: src.tableName,
        poiTable: src.poiTableName,
        category: src.categoryLabel,
        geomType: src.geomType,
        count: rows.length,
        truncated,
        typeColumn: src.typeColumn,
        typeValues: src.typeValues,
      });

      rows.forEach((row, idx) => {
        const coords = pickLatLon(row);
        if (!coords) return;
        const rid = row.id ?? row.Id ?? idx;
        const fid = `${src.id}-${rid}`;
        records[fid] = row;
        const tc = src.typeColumn;
        let typeValue = '';
        if (tc) {
          const pascal = tc.charAt(0).toUpperCase() + tc.slice(1);
          typeValue = row[tc] ?? row[pascal] ?? '';
        }
        features.push({
          type: 'Feature',
          id: fid,
          geometry: {
            type: 'Point',
            coordinates: [coords.lon, coords.lat],
          },
          properties: {
            fid,
            color: src.color,
            categoryLabel: src.categoryLabel,
            configTable: src.tableName,
            poiTable: src.poiTableName,
            typeColumn: src.typeColumn || '',
            typeValue,
          },
        });
      });
    });

    setGeojson({ type: 'FeatureCollection', features });
    setRecordsByFeatureId(records);
    setLoadSummary(summary);
    setLoading(false);

    if (features.length > 0) {
      const map = mapRef.current?.getMap?.();
      if (map) {
        try {
          const c0 = features[0].geometry.coordinates;
          const bounds = new maplibre.LngLatBounds(c0, c0);
          features.forEach((f) => bounds.extend(f.geometry.coordinates));
          map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
        } catch {
          // ignore
        }
      }
    }
  }, [poiSources, selectedIds, limit, service]);

  const onMapClick = useCallback((e) => {
    const f = e.features?.[0];
    if (!f?.properties?.fid) {
      setPopup(null);
      return;
    }
    setPopup({
      fid: f.properties.fid,
      longitude: e.lngLat.lng,
      latitude: e.lngLat.lat,
      properties: f.properties,
    });
  }, []);

  const uniqueCategoryLegend = useMemo(() => {
    const m = new Map();
    poiSources.forEach((s) => {
      if (!m.has(s.categoryLabel)) m.set(s.categoryLabel, s.color);
    });
    return Array.from(m.entries());
  }, [poiSources]);

  if (metaLoading) {
    return (
      <div className="poi-visualizer poi-visualizer--loading">
        <p>Loading configurations…</p>
      </div>
    );
  }

  if (metaError) {
    return (
      <div className="poi-visualizer poi-visualizer--error">
        <p>Failed to load configurations: {metaError}</p>
      </div>
    );
  }

  return (
    <div className="poi-visualizer">
      <aside className="poi-visualizer__sidebar">
        <div className="poi-visualizer__intro">
          <h2>POI visualizer</h2>
          <p>
            Select one or more point layers (from your configurations). Each layer is tied to a <strong>category</strong>; points are colored by
            category. Polygon configurations use the related <em>point</em> table for coordinates.
          </p>
        </div>

        <div className="poi-visualizer__controls">
          <label>
            Max rows per table
            <input
              type="number"
              min={100}
              max={10000}
              step={100}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value) || 100)}
            />
          </label>
          <div className="poi-visualizer__buttons">
            <button type="button" onClick={selectAll}>
              Select all
            </button>
            <button type="button" onClick={clearSelection}>
              Clear
            </button>
            <button type="button" className="poi-visualizer__load" onClick={loadOnMap} disabled={loading || selectedIds.size === 0}>
              {loading ? 'Loading…' : 'Load on map'}
            </button>
          </div>
        </div>

        {loadError && <div className="poi-visualizer__alert">{loadError}</div>}

        <div className="poi-visualizer__categories">
          {groupedByCategory.map(([catLabel, sources]) => (
            <details key={catLabel} open className="poi-visualizer__category">
              <summary>
                <span className="poi-visualizer__cat-dot" style={{ background: sources[0]?.color }} />
                {catLabel}
                <span className="poi-visualizer__cat-count">({sources.length})</span>
              </summary>
              <ul>
                {sources.map((s) => (
                  <li key={s.id}>
                    <label>
                      <input type="checkbox" checked={selectedIds.has(s.id)} onChange={() => toggleSource(s.id)} />
                      <span className="poi-visualizer__table-name">{s.tableName}</span>
                      <span className="poi-visualizer__geom">{s.geomType}</span>
                    </label>
                    {s.typeColumn && (
                      <div className="poi-visualizer__meta">
                        Type: <code>{s.typeColumn}</code>
                        {s.typeValues?.length > 0 && (
                          <span className="poi-visualizer__type-values" title={s.typeValues.join(', ')}>
                            {' '}
                            — {s.typeValues.slice(0, 4).join(', ')}
                            {s.typeValues.length > 4 ? '…' : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>

        {loadSummary.length > 0 && (
          <div className="poi-visualizer__summary">
            <h3>Last load</h3>
            <ul>
              {loadSummary.map((row, i) => (
                <li key={i}>
                  <strong>{row.tableName}</strong>
                  {row.category && ` · ${row.category}`}
                  {row.error ? (
                    <span className="poi-visualizer__err"> — {row.error}</span>
                  ) : (
                    <>
                      {' '}
                      — {row.count} points
                      {row.truncated ? ` (capped at ${limit})` : ''}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>

      <div className="poi-visualizer__map-wrap">
        <MapGL
          ref={mapRef}
          mapLib={maplibre}
          initialViewState={DEFAULT_CENTER}
          style={{ width: '100%', height: '100%' }}
          mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
          interactiveLayerIds={['poi-viz-circles']}
          onClick={onMapClick}
        >
          <NavigationControl position="top-right" />
          {geojson.features.length > 0 && (
            <Source id="poi-viz" type="geojson" data={geojson}>
              <Layer
                id="poi-viz-circles"
                type="circle"
                paint={{
                  'circle-radius': 5,
                  'circle-color': ['get', 'color'],
                  'circle-stroke-width': 1.5,
                  'circle-stroke-color': '#ffffff',
                }}
              />
            </Source>
          )}

          {popup && (
            <Popup
              longitude={popup.longitude}
              latitude={popup.latitude}
              anchor="bottom"
              onClose={() => setPopup(null)}
              closeButton
              maxWidth="420px"
            >
              <div className="poi-visualizer__popup">
                <div>
                  <strong>{popup.properties.categoryLabel}</strong>
                </div>
                <div>
                  Config table: <code>{popup.properties.configTable}</code>
                </div>
                <div>
                  POI table: <code>{popup.properties.poiTable}</code>
                </div>
                {popup.properties.typeColumn && (
                  <div>
                    {popup.properties.typeColumn}: {String(popup.properties.typeValue ?? '—')}
                  </div>
                )}
                <pre className="poi-visualizer__json">
                  {JSON.stringify(recordsByFeatureId[popup.fid] ?? {}, null, 2)}
                </pre>
              </div>
            </Popup>
          )}
        </MapGL>

        <div className="poi-visualizer__legend">
          <span className="poi-visualizer__legend-title">Categories</span>
          {uniqueCategoryLegend.map(([label, color]) => (
            <span key={label} className="poi-visualizer__legend-item">
              <i style={{ background: color }} />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

export default PoiVisualizer;
