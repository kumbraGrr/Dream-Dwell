import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import { getCategoryDisplayName } from '../utils/categoryLabel';
import './CalculationsManager.css';

/**
 * CalculationsManager
 *
 * Two sections:
 *  1. Configured tables — toggle includeInTotals per row
 *  2. Unconfigured tables — quick-create a Configuration inline
 */
const CalculationsManager = () => {
  const { t } = useTranslation();
  const service = useMemo(() => new ConfigurationManagerService(), []);

  const [configs, setConfigs]         = useState([]);
  const [availableTables, setAvailableTables] = useState([]);
  const [meta, setMeta]               = useState({ categories: [], icons: [] }); // for quick-create forms
  const [loading, setLoading]         = useState(false);
  const [error, setError]             = useState(null);
  const togglingRef                    = useRef(new Set());
  const [togglingIds, setTogglingIds] = useState(new Set()); // UI-only: drives spinner per row
  const [saved, setSaved]             = useState(new Set());

  // quickForms: { [tableName]: { open, loading, error, saving, saved, form } }
  const [quickForms, setQuickForms]   = useState({});

  // ── Load ──────────────────────────────────────────────────────────────────

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [allData, tables] = await Promise.all([
        service.getAllConfigurations(),
        service.getAvailableTables().catch(() => []),
      ]);
      setConfigs(allData.configurations ?? allData);
      setMeta({ categories: allData.categories || [], icons: allData.icons || [] });
      setAvailableTables(tables);
    } catch (e) {
      setError(e.message || 'Failed to load configurations.');
    } finally {
      setLoading(false);
    }
  }, [service]);

  useEffect(() => { load(); }, [load]);

  // ── Configured table names set ────────────────────────────────────────────

  const configuredNames = useMemo(
    () => new Set(configs.map(c => (c.tableName || '').toLowerCase())),
    [configs]
  );

  const unconfiguredTables = useMemo(
    () => availableTables.filter(t => !configuredNames.has(t.toLowerCase())),
    [availableTables, configuredNames]
  );

  // ── Toggle includeInTotals ────────────────────────────────────────────────

  const handleToggle = useCallback(async (config) => {
    const id = config.id;
    if (togglingRef.current.has(id)) return;
    const newValue = !config.includeInTotals;
    setConfigs(prev => prev.map(c => c.id === id ? { ...c, includeInTotals: newValue } : c));
    togglingRef.current.add(id);
    setTogglingIds(prev => new Set([...prev, id]));
    try {
      await service.updateConfiguration(id, { ...config, includeInTotals: newValue });
      setSaved(prev => new Set([...prev, id]));
      setTimeout(() => setSaved(prev => { const s = new Set(prev); s.delete(id); return s; }), 1500);
    } catch (e) {
      setConfigs(prev => prev.map(c => c.id === id ? { ...c, includeInTotals: !newValue } : c));
      setError(`Failed to update "${config.tableName}": ${e.message}`);
    } finally {
      togglingRef.current.delete(id);
      setTogglingIds(prev => { const s = new Set(prev); s.delete(id); return s; });
    }
  }, [service]);

  // ── Group configured tables by category ──────────────────────────────────

  const grouped = useMemo(() => {
    const map = {};
    configs.forEach(c => {
      const cat = c.category || 'Uncategorized';
      if (!map[cat]) map[cat] = [];
      map[cat].push(c);
    });
    return map;
  }, [configs]);

  const includedCount = configs.filter(c => c.includeInTotals !== false).length;
  const totalCount    = configs.length;

  // ── Quick-create form helpers ─────────────────────────────────────────────

  const openQuickForm = useCallback(async (tableName) => {
    setQuickForms(prev => ({
      ...prev,
      [tableName]: { open: true, loading: true, error: null, saving: false, saved: false, form: null },
    }));
    try {
      const rows = await service.getPoiData(tableName, 1, 0);
      const firstRow = rows?.[0] ?? {};
      const colNames = Object.keys(firstRow).filter(k => k !== 'id' && k !== 'geom' && k !== 'wkb_geometry');
      setQuickForms(prev => ({
        ...prev,
        [tableName]: {
          ...prev[tableName],
          loading: false,
          form: {
            tableName,
            geomType:           'Point',
            typeColumn:         '',
            categoryId:         '',
            iconId:             null,
            color:              '#3b82f6',
            columnNames:        colNames,
            columnDisplayNames: colNames.slice(),
            typeValues:         [],
            showToClient:       true,
            includeInTotals:    true,
          },
        },
      }));
    } catch (e) {
      setQuickForms(prev => ({
        ...prev,
        [tableName]: { ...prev[tableName], loading: false, error: e.message || 'Greška pri dohvatu stupaca.' },
      }));
    }
  }, [service]);

  const closeQuickForm = useCallback((tableName) => {
    setQuickForms(prev => { const n = { ...prev }; delete n[tableName]; return n; });
  }, []);

  const updateQuickForm = useCallback((tableName, key, val) => {
    setQuickForms(prev => ({
      ...prev,
      [tableName]: { ...prev[tableName], form: { ...prev[tableName].form, [key]: val } },
    }));
  }, []);

  const updateQuickDisplayName = useCallback((tableName, idx, val) => {
    setQuickForms(prev => {
      const qf = prev[tableName];
      const arr = [...qf.form.columnDisplayNames];
      arr[idx] = val;
      return { ...prev, [tableName]: { ...qf, form: { ...qf.form, columnDisplayNames: arr } } };
    });
  }, []);

  const submitQuickForm = useCallback(async (tableName) => {
    const qf = quickForms[tableName];
    if (!qf?.form) return;
    const form = qf.form;

    if (!form.categoryId) {
      setQuickForms(prev => ({ ...prev, [tableName]: { ...prev[tableName], error: 'Odaberite kategoriju.' } })); return;
    }
    if (form.geomType !== 'Polygon' && !form.iconId) {
      setQuickForms(prev => ({ ...prev, [tableName]: { ...prev[tableName], error: 'Odaberite ikonu.' } })); return;
    }
    if (form.geomType === 'Polygon' && !/^#[0-9A-Fa-f]{6}$/.test(form.color)) {
      setQuickForms(prev => ({ ...prev, [tableName]: { ...prev[tableName], error: 'Unesite valjanu hex boju.' } })); return;
    }

    const selIcon = meta.icons.find(ic => (ic.id ?? ic.Id) === form.iconId);
    const imageUrl = selIcon ? (selIcon.image || selIcon.Image) : null;
    const colCount = form.columnNames.length;
    const displayNames = [...form.columnDisplayNames].slice(0, colCount);
    while (displayNames.length < colCount) displayNames.push(form.columnNames[displayNames.length]);

    setQuickForms(prev => ({ ...prev, [tableName]: { ...prev[tableName], saving: true, error: null } }));
    try {
      await service.createConfiguration({ ...form, image: imageUrl, columnDisplayNames: displayNames });
      setQuickForms(prev => ({ ...prev, [tableName]: { ...prev[tableName], saving: false, saved: true } }));
      // Refresh the full list after a moment
      setTimeout(() => load(), 800);
    } catch (e) {
      setQuickForms(prev => ({
        ...prev,
        [tableName]: { ...prev[tableName], saving: false, error: e.message || 'Greška pri kreiranju konfiguracije.' },
      }));
    }
  }, [quickForms, meta.icons, service, load]);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="calc-container">
      <div className="calc-header">
        <div>
          <h2>Kalkulacije — uključenost tablica</h2>
          <p>
            Uključite ili isključite tablice iz scoring kalkulacije.
            Isključene tablice i dalje se prikazuju na karti ali se
            ne računaju u ukupnu ocjenu lokacije.
          </p>
        </div>
        <div className="calc-summary-badge">
          <span className="calc-summary-num">{includedCount}</span>
          <span className="calc-summary-label">/ {totalCount} uključeno</span>
        </div>
      </div>

      {error && (
        <div className="calc-error">
          ⚠️ {error}
          <button onClick={() => setError(null)} className="calc-error-close">✕</button>
        </div>
      )}

      {loading && (
        <div className="calc-loading">
          <div className="calc-spinner" />
          Učitavam konfiguracije…
        </div>
      )}

      {!loading && totalCount === 0 && unconfiguredTables.length === 0 && (
        <div className="calc-empty">
          Nema konfiguriranih ni dostupnih tablica.
        </div>
      )}

      {/* ── Section 1: Configured tables ── */}
      {!loading && totalCount > 0 && (
        <>
          {Object.entries(grouped).map(([category, items]) => {
            const catIncluded = items.filter(c => c.includeInTotals !== false).length;
            return (
              <div key={category} className="calc-group">
                <div className="calc-group-header">
                  <span className="calc-group-name">{category}</span>
                  <span className="calc-group-count">{catIncluded}/{items.length}</span>
                </div>
                <div className="calc-table-wrapper">
                  <table className="calc-table">
                    <thead>
                      <tr>
                        <th>Uključi u kalkulaciju</th>
                        <th>Tablica</th>
                        <th>Tip geometrije</th>
                        <th>Type Column</th>
                        <th>Show to client</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map(config => {
                        const included  = config.includeInTotals !== false;
                        const isBusy    = togglingIds.has(config.id);
                        const justSaved = saved.has(config.id);
                        return (
                          <tr key={config.id}
                            className={`calc-row${!included ? ' calc-row--excluded' : ''}${justSaved ? ' calc-row--saved' : ''}`}>
                            <td className="calc-toggle-cell">
                              <button
                                className={`calc-toggle${included ? ' calc-toggle--on' : ' calc-toggle--off'}${isBusy ? ' calc-toggle--busy' : ''}`}
                                onClick={() => handleToggle(config)} disabled={isBusy}
                                title={included ? 'Klikni za isključivanje' : 'Klikni za uključivanje'}
                              >
                                {isBusy ? <span className="calc-toggle-spinner" /> : <span className="calc-toggle-knob" />}
                              </button>
                              <span className={`calc-toggle-label${included ? ' calc-toggle-label--on' : ''}`}>
                                {included ? 'Uključeno' : 'Isključeno'}
                              </span>
                            </td>
                            <td className="calc-table-name">
                              <strong>{config.tableName}</strong>
                              {justSaved && <span className="calc-saved-badge">✓ Saved</span>}
                            </td>
                            <td>
                              <span className={`geom-badge ${config.geomType?.toLowerCase()}`}>{config.geomType}</span>
                            </td>
                            <td className="calc-type-col">
                              {config.typeColumn || <span className="calc-na">—</span>}
                            </td>
                            <td>
                              {config.showToClient !== false
                                ? <span className="calc-yes">✓ Da</span>
                                : <span className="calc-no">Ne</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          <div className="calc-footer">
            <button className="calc-refresh-btn" onClick={load}>↻ Osvježi</button>
          </div>
        </>
      )}

      {/* ── Section 2: Unconfigured tables ── */}
      {!loading && unconfiguredTables.length > 0 && (
        <div className="calc-unconfigured-section">
          <div className="calc-unconfigured-header">
            <div className="calc-unconfigured-title">
              <span className="calc-unconfigured-icon">⚠️</span>
              <div>
                <h3>Nekonfigurirane tablice</h3>
                <p>
                  {unconfiguredTables.length} {unconfiguredTables.length === 1 ? 'tablica' : 'tablica'} u bazi
                  {unconfiguredTables.length === 1 ? ' nema' : ' nemaju'} konfiguraciju — ne prikazuju se na karti.
                </p>
              </div>
            </div>
          </div>

          {unconfiguredTables.map(tableName => {
            const qf = quickForms[tableName];
            return (
              <div key={tableName} className="calc-unconf-row">
                <div className="calc-unconf-row-header">
                  <span className="calc-unconf-table-name">{tableName}</span>
                  {!qf && (
                    <button className="calc-btn-configure" onClick={() => openQuickForm(tableName)}>
                      + Kreiraj konfiguraciju
                    </button>
                  )}
                  {qf && !qf.saved && (
                    <button className="calc-btn-cancel" onClick={() => closeQuickForm(tableName)}>
                      Zatvori ✕
                    </button>
                  )}
                </div>

                {/* Loading columns */}
                {qf?.loading && (
                  <div className="calc-qf-loading">
                    <div className="calc-spinner calc-spinner--sm" />
                    Učitavam stupce iz tablice…
                  </div>
                )}

                {/* Error in quick form */}
                {qf && !qf.loading && qf.error && !qf.form && (
                  <div className="calc-qf-error">⚠️ {qf.error}</div>
                )}

                {/* Saved success */}
                {qf?.saved && (
                  <div className="calc-qf-saved">
                    ✅ Konfiguracija kreirana — tablica je sada dostupna na karti.
                  </div>
                )}

                {/* Quick-create form */}
                {qf?.form && !qf.saved && (
                  <div className="calc-qf-form">
                    {qf.error && <div className="calc-qf-error">⚠️ {qf.error}</div>}

                    <div className="calc-qf-grid">
                      {/* geomType */}
                      <div className="calc-qf-field">
                        <label className="calc-qf-label">Tip geometrije</label>
                        <select className="calc-qf-select" value={qf.form.geomType}
                          onChange={e => updateQuickForm(tableName, 'geomType', e.target.value)}>
                          {['Point','PolygonPoint','Polygon'].map(o => <option key={o} value={o}>{o}</option>)}
                        </select>
                      </div>

                      {/* category */}
                      <div className="calc-qf-field">
                        <label className="calc-qf-label">Kategorija <span className="calc-qf-req">*</span></label>
                        <select className="calc-qf-select" value={qf.form.categoryId}
                          onChange={e => updateQuickForm(tableName, 'categoryId', e.target.value)}>
                          <option value="">— Odaberite —</option>
                          {meta.categories.map(cat => (
                            <option key={cat.id ?? cat.Id} value={cat.id ?? cat.Id}>
                              {getCategoryDisplayName(
                                { id: cat.id ?? cat.Id, name: cat.name || cat.Name },
                                t
                              )}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* typeColumn */}
                      <div className="calc-qf-field">
                        <label className="calc-qf-label">Type Column <span className="calc-qf-opt">(opt.)</span></label>
                        <input className="calc-qf-input" type="text" list={`calc-typecol-${tableName}`}
                          value={qf.form.typeColumn} placeholder="npr. vrsta, tip…"
                          onChange={e => updateQuickForm(tableName, 'typeColumn', e.target.value)} />
                        <datalist id={`calc-typecol-${tableName}`}>
                          {qf.form.columnNames.map(n => <option key={n} value={n} />)}
                        </datalist>
                      </div>

                      {/* color / icon */}
                      {qf.form.geomType === 'Polygon' ? (
                        <div className="calc-qf-field">
                          <label className="calc-qf-label">Boja <span className="calc-qf-req">*</span></label>
                          <div className="calc-qf-color-row">
                            <input type="color" className="calc-qf-color-swatch"
                              value={qf.form.color} onChange={e => updateQuickForm(tableName, 'color', e.target.value)} />
                            <input type="text" className="calc-qf-input calc-qf-input--mono"
                              value={qf.form.color} maxLength={7}
                              onChange={e => { const v = e.target.value; if (/^#[0-9A-Fa-f]{0,6}$/.test(v)) updateQuickForm(tableName, 'color', v); }} />
                          </div>
                        </div>
                      ) : (
                        <div className="calc-qf-field calc-qf-field--full">
                          <label className="calc-qf-label">Ikona <span className="calc-qf-req">*</span></label>
                          {meta.icons.length === 0
                            ? <p className="calc-qf-hint">Nema ikona.</p>
                            : (
                              <div className="calc-qf-icon-grid">
                                {meta.icons.map(icon => {
                                  const id  = icon.id ?? icon.Id;
                                  const src = icon.image || icon.Image;
                                  const sel = qf.form.iconId === id;
                                  return (
                                    <div key={id}
                                      className={`calc-qf-icon-item${sel ? ' calc-qf-icon-item--selected' : ''}`}
                                      onClick={() => updateQuickForm(tableName, 'iconId', id)}
                                      title={`Icon ${id}`}
                                    >
                                      {src ? <img src={src} alt={`Icon ${id}`} /> : <span>?</span>}
                                    </div>
                                  );
                                })}
                              </div>
                            )
                          }
                        </div>
                      )}
                    </div>

                    {/* Column display names (compact) */}
                    {qf.form.columnNames.length > 0 && (
                      <div className="calc-qf-cols">
                        <label className="calc-qf-label">Prikaz stupaca</label>
                        <div className="calc-qf-cols-grid">
                          {qf.form.columnNames.map((col, idx) => (
                            <div key={col} className="calc-qf-col-item">
                              <span className="calc-qf-col-db" title={col}>{col}</span>
                              <input className="calc-qf-input calc-qf-input--sm" type="text"
                                value={qf.form.columnDisplayNames[idx] ?? col}
                                onChange={e => updateQuickDisplayName(tableName, idx, e.target.value)}
                                placeholder={col} />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Checkboxes + submit */}
                    <div className="calc-qf-footer">
                      <div className="calc-qf-checks">
                        <label className="calc-qf-check">
                          <input type="checkbox" checked={qf.form.showToClient}
                            onChange={e => updateQuickForm(tableName, 'showToClient', e.target.checked)} />
                          Prikaži klijentima
                        </label>
                        <label className="calc-qf-check">
                          <input type="checkbox" checked={qf.form.includeInTotals}
                            onChange={e => updateQuickForm(tableName, 'includeInTotals', e.target.checked)} />
                          Uključi u zbroj
                        </label>
                      </div>
                      <button className="calc-btn-save" onClick={() => submitQuickForm(tableName)} disabled={qf.saving}>
                        {qf.saving ? <><span className="calc-qf-spinner" />Spremam…</> : '✓ Kreiraj konfiguraciju'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CalculationsManager;
