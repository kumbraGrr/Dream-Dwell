import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import PlannedProjectsService from '../services/PlannedProjectsService';
import './PlannedProjects.css';

/**
 * Manager tab "Izvori projekata" — scraper sources for planned-project
 * candidates. Everything that varies between cities/services (field names,
 * category + status mappings, query params) is edited here as JSON, so a new
 * source is a row, not a deploy (skill config-over-code; TASK §1).
 *
 * The single most useful detail on this screen is the unmapped-category
 * warning: a RawCategory the source produced that is NOT in its
 * CategoryMapping silently fell through to 'planned-other'. Without the
 * warning those go unnoticed.
 */

const JSON_FIELDS = ['QueryParams', 'FieldMapping', 'CategoryMapping', 'StatusMapping'];

const fmtTime = (v) => (v ? new Date(v).toLocaleString('hr-HR') : '—');

const ProjectSourcesManager = () => {
  const { t } = useTranslation();
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [runningAll, setRunningAll] = useState(false);
  const [runningId, setRunningId] = useState(null);
  const [runResults, setRunResults] = useState({}); // id -> { status, message, found, new, changed, skipped }
  const [editing, setEditing] = useState(null);    // source being edited (or null)
  const [editError, setEditError] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSources(await PlannedProjectsService.getSources());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const applyRunResult = (id, r) =>
    setRunResults((prev) => ({ ...prev, [id]: r }));

  const handleRun = async (id) => {
    setRunningId(id);
    setError(null);
    try {
      const r = await PlannedProjectsService.runSource(id);
      applyRunResult(id, r);
    } catch (e) {
      applyRunResult(id, { status: 'error', message: e.message, found: 0, new: 0, changed: 0, skipped: 0 });
    } finally {
      setRunningId(null);
      load(); // refresh LastRun* + counts
    }
  };

  const handleRunAll = async () => {
    setRunningAll(true);
    setError(null);
    try {
      const results = await PlannedProjectsService.runAll();
      setRunResults(results);
    } catch (e) {
      setError(e.message);
    } finally {
      setRunningAll(false);
      load();
    }
  };

  const toggleEnabled = async (s) => {
    try {
      await PlannedProjectsService.updateSource(s.id, { ...toUpsertDto(s), isEnabled: !s.isEnabled });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const openEdit = (s) => {
    setEditError(null);
    const draft = {
      id: s.id,
      Name: s.name,
      SourceType: s.sourceType,
      Url: s.url,
      DefaultConfidence: s.defaultConfidence,
      IsEnabled: s.isEnabled,
      Notes: s.notes || '',
      ReportRadiusMeters: String(s.reportRadiusMeters ?? 1000),
      ReportCitation: s.reportCitation || '',
    };
    JSON_FIELDS.forEach((f) => {
      const val = s[f.toLowerCase().charAt(0) + f.slice(1)] ?? s[f];
      draft[f] = prettyJson(val ?? {});
    });
    setEditing(draft);
  };

  const openCreate = () => {
    setEditError(null);
    setEditing({
      Name: '',
      SourceType: 'arcgis',
      Url: '',
      DefaultConfidence: 'medium',
      IsEnabled: true,
      Notes: '',
      ReportRadiusMeters: '1000',
      ReportCitation: '',
      QueryParams: prettyJson({ where: '1=1', outFields: '*', returnGeometry: true, f: 'json', outSR: 4326 }),
      FieldMapping: prettyJson({ ExternalId: 'OBJECTID', Title: 'naziv' }),
      CategoryMapping: prettyJson({ '*': 'planned-other' }),
      StatusMapping: prettyJson({ '*': 'unknown' }),
    });
  };

  const saveEdit = async () => {
    setEditError(null);
    // Validate every JSON field before sending — a malformed mapping must never
    // reach the backend (TASK §5.1).
    const parsed = {};
    try {
      JSON_FIELDS.forEach((f) => { parsed[f] = JSON.parse(editing[f] || '{}'); });
    } catch (e) {
      setEditError(`Neispravan JSON: ${e.message}`);
      return;
    }
    if (!editing.Name?.trim()) { setEditError('Naziv je obavezan.'); return; }
    if (!editing.Url?.trim()) { setEditError('URL je obavezan.'); return; }
    // Iste granice kao backend i DB CHECK (PlannedProjectReport): poruka ovdje,
    // prije nego zahtjev ode i vrati 400.
    const radius = Number(editing.ReportRadiusMeters);
    if (!Number.isInteger(radius) || radius < 50 || radius > 5000) {
      setEditError('Radijus za izvještaj mora biti cijeli broj između 50 i 5000 m.');
      return;
    }

    const payload = {
      name: editing.Name.trim(),
      sourceType: editing.SourceType || 'arcgis',
      url: editing.Url.trim(),
      queryParams: parsed.QueryParams,
      fieldMapping: parsed.FieldMapping,
      categoryMapping: parsed.CategoryMapping,
      statusMapping: parsed.StatusMapping,
      defaultConfidence: editing.DefaultConfidence || 'medium',
      isEnabled: editing.IsEnabled,
      notes: editing.Notes || null,
      reportRadiusMeters: radius,
      // Prazan tekst = obriši navod (izvještaj tada piše naziv izvora).
      reportCitation: editing.ReportCitation ?? '',
    };

    setSaving(true);
    try {
      if (editing.id) await PlannedProjectsService.updateSource(editing.id, payload);
      else await PlannedProjectsService.createSource(payload);
      setEditing(null);
      load();
    } catch (e) {
      setEditError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (s) => {
    if (!window.confirm(`Obrisati izvor "${s.name}"?`)) return;
    try {
      await PlannedProjectsService.deleteSource(s.id);
      load();
    } catch (e) {
      setError(e.status === 409 ? 'Izvor ima kandidate i ne može se obrisati.' : e.message);
    }
  };

  if (loading) return <p>{t('plannedProjects.loading', 'Učitavanje…')}</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>{t('plannedProjects.sourcesTitle', 'Izvori projekata')}</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="pp-btn" onClick={openCreate}>{t('plannedProjects.newSource', 'Novi izvor')}</button>
          <button className="pp-btn" onClick={handleRunAll} disabled={runningAll || runningId != null}>
            {runningAll ? '⏳ …' : t('plannedProjects.runAll', 'Pokreni sve')}
          </button>
          <button className="pp-btn" onClick={load}>{t('plannedProjects.refresh', 'Osvježi')}</button>
        </div>
      </div>

      {error && <div style={{ color: '#b91c1c' }}>{error}</div>}

      <div className="pp-table-scroll">
        <table className="pp-table">
          <thead>
            <tr>
              {['Naziv', 'Tip', 'Uključen', 'Zadnji run', 'Nađeno', 'Novo', 'Promijenjeno', 'Status', 'Akcije'].map((h) => (
                <th key={h} >{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => {
              const r = runResults[s.id] || {};
              return (
                <React.Fragment key={s.id}>
                  <tr>
                    <td>{s.name}</td>
                    <td>{s.sourceType}</td>
                    <td>
                      <input type="checkbox" checked={!!s.isEnabled} onChange={() => toggleEnabled(s)} />
                    </td>
                    <td>{fmtTime(s.lastRunAt)}</td>
                    <td className="pp-num">{s.lastRunFound ?? '—'}</td>
                    <td className="pp-num">{s.lastRunNew ?? '—'}</td>
                    <td className="pp-num">{s.lastRunChanged ?? '—'}</td>
                    <td className="pp-nowrap">
                      <span className={`pp-badge pp-badge--${s.lastRunStatus === 'error' ? 'error' : s.lastRunStatus === 'ok' ? 'ok' : 'muted'}`}>
                        {s.lastRunStatus || '—'}
                      </span>
                    </td>
                    <td>
                      <button className="pp-btn pp-btn--sm pp-btn--primary" onClick={() => handleRun(s.id)} disabled={runningId != null || runningAll} style={{ marginRight: 6 }}>
                        {runningId === s.id ? '⏳ …' : t('plannedProjects.run', 'Pokreni')}
                      </button>
                      <button className="pp-btn" onClick={() => openEdit(s)} style={{ marginRight: 6 }}>{t('plannedProjects.edit', 'Uredi')}</button>
                      <button className="pp-btn" onClick={() => handleDelete(s)}>{t('plannedProjects.delete', 'Obriši')}</button>
                    </td>
                  </tr>
                  {/* Per-run result message */}
                  {r.message && (
                    <tr>
                      <td colSpan={9} className={`pp-run-result${r.status === 'error' ? ' pp-run-result--error' : ''}`}>
                        {r.status === 'error'
                          ? r.message
                          : `Nađeno ${r.found} · novo ${r.new} · promijenjeno ${r.changed} · preskočeno ${r.skipped}.`}
                      </td>
                    </tr>
                  )}
                  {/* Unmapped-category warning — the most useful detail on the tab. */}
                  {s.unmappedCategories?.length > 0 && (
                    <tr>
                      <td colSpan={9} className="pp-alert pp-alert--warn" style={{ margin: 0, borderRadius: 0 }}>
                        ⚠ {t('plannedProjects.unmappedWarning', 'Nemapirane kategorije (padaju u planned-other)')}: {s.unmappedCategories.join(', ')}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {sources.length === 0 && (
              <tr><td colSpan={9} >{t('plannedProjects.noSources', 'Nema izvora. Stvorite novi ili ubacite seed.')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="pp-modal">
          <div className="pp-modal-inner">
            <h3 style={{ marginTop: 0 }}>{editing.id ? t('plannedProjects.editSource', 'Uredi izvor') : t('plannedProjects.newSource', 'Novi izvor')}</h3>
            {editError && <div style={{ color: '#b91c1c', marginBottom: 8 }}>{editError}</div>}
            <Field label="Naziv"><input value={editing.Name} onChange={(e) => setEditing({ ...editing, Name: e.target.value })} className="pp-input" /></Field>
            <Field label="URL"><input value={editing.Url} onChange={(e) => setEditing({ ...editing, Url: e.target.value })} className="pp-input" /></Field>
            <div style={{ display: 'flex', gap: 12 }}>
              <Field label="Tip"><input value={editing.SourceType} onChange={(e) => setEditing({ ...editing, SourceType: e.target.value })} className="pp-input" /></Field>
              <Field label="Pouzdanost"><input value={editing.DefaultConfidence} onChange={(e) => setEditing({ ...editing, DefaultConfidence: e.target.value })} className="pp-input" /></Field>
              <Field label="Uključen"><input type="checkbox" checked={!!editing.IsEnabled} onChange={(e) => setEditing({ ...editing, IsEnabled: e.target.checked })} /></Field>
            </div>
            {JSON_FIELDS.map((f) => (
              <Field key={f} label={f}>
                <textarea
                  value={editing[f]}
                  onChange={(e) => setEditing({ ...editing, [f]: e.target.value })}
                  className="pp-textarea pp-textarea--json"
                />
              </Field>
            ))}
            {/* Faza D — blok „Planirani gradski zahvati u blizini" u izvještaju.
                Samo PRIHVAĆENI kandidati ovog izvora, informativno, bez ocjene. */}
            <div style={{ display: 'flex', gap: 12 }}>
              <Field label={t('plannedProjects.reportRadius', 'Radijus za izvještaj (m)')}>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  step={50}
                  value={editing.ReportRadiusMeters}
                  onChange={(e) => setEditing({ ...editing, ReportRadiusMeters: e.target.value })}
                  className="pp-input"
                />
              </Field>
              <Field label={t('plannedProjects.reportCitation', 'Navod izvora u izvještaju (prazno = naziv)')}>
                <input
                  value={editing.ReportCitation}
                  placeholder={editing.Name}
                  onChange={(e) => setEditing({ ...editing, ReportCitation: e.target.value })}
                  className="pp-input"
                />
              </Field>
            </div>
            <Field label="Napomene"><textarea value={editing.Notes} onChange={(e) => setEditing({ ...editing, Notes: e.target.value })} className="pp-input" /></Field>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="pp-btn" onClick={() => setEditing(null)} disabled={saving}>{t('plannedProjects.cancel', 'Odustani')}</button>
              <button className="pp-btn" onClick={saveEdit} disabled={saving}>{saving ? '⏳ …' : t('plannedProjects.save', 'Spremi')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ── helpers + styles ─────────────────────────────────────────────────────────

const toUpsertDto = (s) => ({
  name: s.name,
  sourceType: s.sourceType,
  url: s.url,
  queryParams: s.queryParams,
  fieldMapping: s.fieldMapping,
  categoryMapping: s.categoryMapping,
  statusMapping: s.statusMapping,
  defaultConfidence: s.defaultConfidence,
  isEnabled: s.isEnabled,
  notes: s.notes,
  // Bez ova dva polja bi prekidač „Uključen" (šalje cijeli DTO) bio ovisan o
  // tome da backend čuva izostavljeno — šaljemo ih eksplicitno, takve kakve jesu.
  reportRadiusMeters: s.reportRadiusMeters,
  reportCitation: s.reportCitation ?? '',
});

const prettyJson = (v) => {
  try { return JSON.stringify(v ?? {}, null, 2); } catch { return '{}'; }
};

const Field = ({ label, children }) => (
  <div style={{ marginBottom: 10 }}>
    <label style={{ display: 'block', fontSize: '0.8rem', color: '#374151', marginBottom: 4 }}>{label}</label>
    {children}
  </div>
);


export default ProjectSourcesManager;
