import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Map, { Marker } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useTranslation } from 'react-i18next';
import PlannedProjectsService from '../services/PlannedProjectsService';
import './PlannedProjects.css';

/**
 * Manager tab "Predloženi projekti" — the review queue for imported candidates.
 *
 * Boundary enforced: candidates without geometry are shown in the list with a
 * "bez lokacije" badge and are NEVER placed on the map (TASK §5.2 / §7). There
 * is no city/district-centre fallback — that fallback once put 59.6 % of market
 * listings in one district, and the same rule applies here.
 *
 * Review actions write ReviewStatus; the importer never overwrites a decision
 * except to flag 'promijenjeno' when the source changed (handled backend-side).
 */

const BASEMAP = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const ZG_CENTER = { longitude: 15.9775, latitude: 45.8131, zoom: 11 };

const REVIEW_STATUSES = [
  { key: 'novo', label: 'Novo' },
  { key: 'promijenjeno', label: 'Promijenjeno' },
  { key: 'prihvaceno', label: 'Prihvaćeno' },
  { key: 'odbijeno', label: 'Odbijeno' },
  { key: 'ignorirano', label: 'Ignorirano' },
];

const fmtMoney = (v) => (v != null ? `${Number(v).toLocaleString('hr-HR')} €` : '—');
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('hr-HR') : '—');

const ProjectCandidatesManager = () => {
  const { t } = useTranslation();
  const [data, setData] = useState({ items: [], total: 0, page: 1, pageSize: 50 });
  const [summary, setSummary] = useState({ byStatus: {}, bySource: [] });
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState({ novo: true, promijenjeno: true });
  const [sourceId, setSourceId] = useState('');
  const [categoryKey, setCategoryKey] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState(new Set());
  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const mapRef = useRef(null);

  const loadSources = useCallback(async () => {
    try { setSources(await PlannedProjectsService.getSources()); } catch { /* surfaced by main load */ }
  }, []);

  const loadSummary = useCallback(async () => {
    try { setSummary(await PlannedProjectsService.getSummary()); } catch { /* non-fatal */ }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const active = REVIEW_STATUSES.filter((s) => statusFilter[s.key]).map((s) => s.key);
      const res = await PlannedProjectsService.getCandidates({
        reviewStatus: active.join(','),
        sourceId,
        categoryKey,
        q: query,
        page,
        pageSize: 50,
      });
      setData(res || { items: [], total: 0, page, pageSize: 50 });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, sourceId, categoryKey, query, page]);

  useEffect(() => { loadSources(); loadSummary(); }, [loadSources, loadSummary]);
  useEffect(() => { load(); }, [load]);
  // Reset to first page whenever a filter changes.
  useEffect(() => { setPage(1); }, [statusFilter, sourceId, categoryKey, query]);

  const openDetail = useCallback(async (id) => {
    setDetailId(id);
    setDetail(null);
    try {
      setDetail(await PlannedProjectsService.getCandidate(id));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const focusOnMap = (c) => {
    if (c?.lat != null && c?.lon != null && mapRef.current) {
      mapRef.current.easeTo({ center: [c.lon, c.lat], zoom: 14 });
    }
  };

  const onRowClick = (c) => {
    openDetail(c.id);
    focusOnMap(c);
  };

  const toggleSelect = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const review = async (ids, reviewStatus) => {
    if (!ids?.length) return;
    setBusy(true);
    setError(null);
    try {
      const arr = Array.from(ids);
      if (arr.length === 1) await PlannedProjectsService.reviewCandidate(arr[0], reviewStatus, note);
      else await PlannedProjectsService.bulkReview(arr, reviewStatus, note);
      setNote('');
      setSelectedIds(new Set());
      await Promise.all([load(), loadSummary()]);
      if (detailId && arr.includes(detailId)) setDetail(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const geocoded = useMemo(() => data.items.filter((c) => c.lat != null && c.lon != null), [data.items]);

  const saveEdit = async (patch) => {
    if (!detail) return;
    setBusy(true);
    try {
      await PlannedProjectsService.updateCandidate(detail.id, patch);
      setDetail(await PlannedProjectsService.getCandidate(detail.id));
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>{t('plannedProjects.candidatesTitle', 'Predloženi projekti')}</h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: '0.85rem' }}>
          {REVIEW_STATUSES.map((s) => (
            <span key={s.key} style={{ color: '#475569' }}>
              <strong>{summary.byStatus?.[s.key] ?? 0}</strong> {s.label.toLowerCase()}
            </span>
          ))}
        </div>
      </div>

      {error && <div style={{ color: '#b91c1c' }}>{error}</div>}

      {/* Filters */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', padding: 12, background: '#f9fafb', borderRadius: 6 }}>
        <div>
          <div className="pp-filter-label">{t('plannedProjects.status', 'Status')}</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {REVIEW_STATUSES.map((s) => (
              <label key={s.key} style={{ fontSize: '0.85rem' }}>
                <input
                  type="checkbox"
                  checked={!!statusFilter[s.key]}
                  onChange={(e) => setStatusFilter((p) => ({ ...p, [s.key]: e.target.checked }))}
                /> {s.label}
              </label>
            ))}
          </div>
        </div>
        <label className="pp-filter">
          <div className="pp-filter-label">{t('plannedProjects.source', 'Izvor')}</div>
          <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="pp-input">
            <option value="">— svi —</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="pp-filter">
          <div className="pp-filter-label">{t('plannedProjects.category', 'Kategorija')}</div>
          <input value={categoryKey} onChange={(e) => setCategoryKey(e.target.value)} placeholder="planned-education" className="pp-input" />
        </label>
        <label className="pp-filter">
          <div className="pp-filter-label">{t('plannedProjects.search', 'Pretraga')}</div>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="naziv…" className="pp-input" />
        </label>
        <button className="pp-btn" onClick={() => { setPage(1); load(); }}>{t('plannedProjects.apply', 'Primijeni')}</button>
      </div>

      {/* Map — only geocoded candidates. None ⇒ a plain notice, never a guessed pin. */}
      <div style={{ border: '1px solid #e5e7eb', borderRadius: 6, overflow: 'hidden', height: 380 }}>
        {geocoded.length > 0 ? (
          <Map
            ref={mapRef}
            initialViewState={ZG_CENTER}
            mapStyle={BASEMAP}
            style={{ width: '100%', height: '100%' }}
          >
            {geocoded.map((c) => (
              <Marker
                key={c.id}
                longitude={c.lon}
                latitude={c.lat}
                color={detailId === c.id ? '#dc2626' : '#2563eb'}
                onClick={(e) => { e.originalEvent.stopPropagation(); onRowClick(c); }}
              />
            ))}
          </Map>
        ) : (
          <div style={{ padding: 24, color: '#6b7280' }}>
            {t('plannedProjects.noGeocoded', 'Nema kandidata s poznatom lokacijom u trenutnom filtru.')}
          </div>
        )}
      </div>

      {/* Bulk actions */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.85rem', color: '#475569' }}>
          {t('plannedProjects.selected', 'Označeno')}: {selectedIds.size}
        </span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('plannedProjects.noteOptional', 'bilješka (neobavezno)')} className="pp-input" style={{ maxWidth: 320 }} />
        <button className="pp-btn" onClick={() => review(selectedIds, 'prihvaceno')} disabled={busy || selectedIds.size === 0}>{t('plannedProjects.accept', 'Prihvati')}</button>
        <button className="pp-btn" onClick={() => review(selectedIds, 'odbijeno')} disabled={busy || selectedIds.size === 0}>{t('plannedProjects.reject', 'Odbij')}</button>
        <button className="pp-btn" onClick={() => review(selectedIds, 'ignorirano')} disabled={busy || selectedIds.size === 0}>{t('plannedProjects.ignore', 'Ignoriraj')}</button>
      </div>

      {/* Table */}
      <div className="pp-table-scroll">
        <table className="pp-table">
          <thead>
            <tr>
              <th></th>
              {['Naziv', 'Kategorija', 'Status', 'Lokacija', 'Godina', 'Iznos', 'Izvor', 'Preciznost', 'Viđeno'].map((h) => (
                <th key={h} >{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.items.map((c) => (
              <tr
                key={c.id}
                onClick={() => onRowClick(c)}
                style={{ cursor: 'pointer', background: detailId === c.id ? '#eff6ff' : undefined }}
              >
                <td onClick={(e) => { e.stopPropagation(); toggleSelect(c.id); }}>
                  <input type="checkbox" checked={selectedIds.has(c.id)} readOnly />
                </td>
                <td>{c.title || '(bez naziva)'}</td>
                <td>{c.categoryKey}</td>
                <td>{c.status}</td>
                <td>
                  {c.hasGeometry ? (c.locationText || `${c.lat?.toFixed(4)}, ${c.lon?.toFixed(4)}`) : (
                    <span style={{ color: '#b45309' }}>{c.locationText ? `${c.locationText} · bez lokacije` : 'bez lokacije'}</span>
                  )}
                </td>
                <td>{c.plannedYear ?? '—'}</td>
                <td>{fmtMoney(c.estimatedValueEur)}</td>
                <td>{c.sourceName || '—'}</td>
                <td>{c.locationPrecision}</td>
                <td>{fmtDate(c.firstSeenAt)}</td>
              </tr>
            ))}
            {data.items.length === 0 && !loading && (
              <tr><td colSpan={10} >{t('plannedProjects.noCandidates', 'Nema kandidata za odabrane filtre.')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="pp-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹</button>
        <span style={{ fontSize: '0.85rem', color: '#475569' }}>
          {t('plannedProjects.page', 'Stranica')} {data.page} · {t('plannedProjects.total', 'ukupno')} {data.total}
        </span>
        <button className="pp-btn" disabled={data.page * data.pageSize >= data.total || loading} onClick={() => setPage((p) => p + 1)}>›</button>
      </div>

      {/* Detail drawer */}
      {detail !== null && (
        <DetailDrawer
          detail={detail}
          loading={detail === undefined}
          note={note}
          setNote={setNote}
          onClose={() => { setDetail(null); setDetailId(null); }}
          onReview={(st) => review([detail?.id].filter(Boolean), st)}
          onMapFocus={() => focusOnMap(detail)}
          onSaveEdit={saveEdit}
          busy={busy}
          t={t}
        />
      )}
    </div>
  );
};

// ── Detail drawer ────────────────────────────────────────────────────────────

const DetailDrawer = ({ detail, loading, note, setNote, onClose, onReview, onMapFocus, onSaveEdit, busy, t }) => {
  const [editing, setEditing] = useState(null);
  if (loading) return <div className="pp-drawer"><p>{t('plannedProjects.loading', 'Učitavanje…')}</p></div>;
  if (!detail) return null;

  const startEdit = () => setEditing({
    title: detail.title,
    categoryKey: detail.categoryKey,
    status: detail.status,
    isNegativeOverride: detail.isNegativeOverride == null ? '' : String(detail.isNegativeOverride),
    locationText: detail.locationText || '',
    lat: detail.lat ?? '',
    lon: detail.lon ?? '',
  });

  return (
    <div className="pp-drawer">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{detail.title || '(bez naziva)'}</h3>
        <button className="pp-btn" onClick={onClose}>✕</button>
      </div>
      <div style={{ color: '#6b7280', fontSize: '0.85rem', marginTop: 4 }}>
        {detail.sourceName} · {detail.categoryKey} · {detail.status} · {detail.locationPrecision}
        {detail.sourceUrl && <> · <a href={detail.sourceUrl} target="_blank" rel="noreferrer">izvor</a></>}
      </div>

      {detail.description && <p style={{ marginTop: 10 }}>{detail.description}</p>}

      {editing ? (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <LabeledInput label="Naziv" value={editing.title} onChange={(v) => setEditing({ ...editing, title: v })} />
          <LabeledInput label="Kategorija" value={editing.categoryKey} onChange={(v) => setEditing({ ...editing, categoryKey: v })} />
          <LabeledInput label="Status" value={editing.status} onChange={(v) => setEditing({ ...editing, status: v })} />
          <label className="pp-filter">
            <div className="pp-filter-label">Predznak (IsNegativeOverride)</div>
            <select value={editing.isNegativeOverride} onChange={(e) => setEditing({ ...editing, isNegativeOverride: e.target.value })} className="pp-input">
              <option value="">po kategoriji (zadano)</option>
              <option value="true">plus (prilika)</option>
              <option value="false">minus (prijetnja)</option>
            </select>
          </label>
          <LabeledInput label="Lokacija (tekst)" value={editing.locationText} onChange={(v) => setEditing({ ...editing, locationText: v })} />
          <div style={{ display: 'flex', gap: 8 }}>
            <LabeledInput label="Lat" value={editing.lat} onChange={(v) => setEditing({ ...editing, lat: v })} />
            <LabeledInput label="Lon" value={editing.lon} onChange={(v) => setEditing({ ...editing, lon: v })} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="pp-btn" disabled={busy} onClick={() => { onSaveEdit({ ...editing, lat: numOrUndef(editing.lat), lon: numOrUndef(editing.lon), isNegativeOverride: triState(editing.isNegativeOverride) }); setEditing(null); }}>
              {t('plannedProjects.save', 'Spremi')}
            </button>
            <button className="pp-btn" onClick={() => setEditing(null)}>{t('plannedProjects.cancel', 'Odustani')}</button>
          </div>
        </div>
      ) : (
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="pp-btn" onClick={startEdit}>{t('plannedProjects.edit', 'Uredi')}</button>
          {detail.lat != null && detail.lon != null && <button className="pp-btn" onClick={onMapFocus}>{t('plannedProjects.focusMap', 'Centriraj kartu')}</button>}
          <button className="pp-btn" disabled={busy} onClick={() => onReview('prihvaceno')}>{t('plannedProjects.accept', 'Prihvati')}</button>
          <button className="pp-btn" disabled={busy} onClick={() => onReview('odbijeno')}>{t('plannedProjects.reject', 'Odbij')}</button>
          <button className="pp-btn" disabled={busy} onClick={() => onReview('ignorirano')}>{t('plannedProjects.ignore', 'Ignoriraj')}</button>
        </div>
      )}

      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('plannedProjects.noteOptional', 'bilješka (neobavezno)')} className="pp-input" style={{ marginTop: 12 }} />

      <div style={{ marginTop: 12 }}>
        <div style={{ fontSize: '0.8rem', color: '#374151', marginBottom: 4 }}>
          {t('plannedProjects.firstSeen', 'Prvi put viđeno')} {fmtDate(detail.firstSeenAt)} · {t('plannedProjects.reviewedBy', 'Pregledao')} {detail.reviewedBy || '—'}
        </div>
        <details>
          <summary style={{ cursor: 'pointer', fontSize: '0.85rem', color: '#2563eb' }}>RawJson ({t('plannedProjects.rawSource', 'sirov zapis izvora')})</summary>
          <pre style={{ background: '#f3f4f6', padding: 10, borderRadius: 4, fontSize: '0.75rem', overflowX: 'auto', maxHeight: 240 }}>
{detail.rawJson ? JSON.stringify(detail.rawJson, null, 2) : '—'}
          </pre>
        </details>
      </div>
    </div>
  );
};

const LabeledInput = ({ label, value, onChange }) => (
  <label className="pp-filter">
    <div className="pp-filter-label">{label}</div>
    <input value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="pp-input" />
  </label>
);

const numOrUndef = (v) => (v === '' || v == null ? undefined : Number(v));
const triState = (v) => (v === '' || v == null ? undefined : v === 'true');

// ── styles ───────────────────────────────────────────────────────────────────

export default ProjectCandidatesManager;
