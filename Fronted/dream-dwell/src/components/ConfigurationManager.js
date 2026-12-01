import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import ConfigurationForm from './config/ConfigurationForm';
import { getCategoryDisplayName } from '../utils/categoryLabel';
import './CategoryManager.css';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
} from './shared/TableComponents';

const emptyForm = () => ({
  tableName: '',
  userFriendlyName: '',
  typeColumn: '',
  geomType: 'Point',
  columnNames: [''],
  columnDisplayNames: [''],
  typeValues: [null],
  categoryId: '',
  category: '',
  iconId: null,
  image: '',
  color: '#3b82f6',
  showToClient: true,
  includeInTotals: true,
  isInformationOnly: false,
  onlyCountWhenContainsLocation: false,
  analysisRadiusMeters: '',
  noteWhenContainsLocation: '',
  noteWhenNotContainsLocation: '',
  overridesGenericFclasses: [],
});

function yn(v) {
  return v ? 'Yes' : 'No';
}

function fmtList(arr, maxLen = 48) {
  if (!arr || !Array.isArray(arr) || arr.length === 0) return '—';
  const s = arr.filter((x) => x != null && x !== '').join(', ');
  if (!s) return '—';
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}…`;
}

function fmtNote(s, maxLen = 36) {
  if (s == null || String(s).trim() === '') return '—';
  const t = String(s).trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, maxLen)}…`;
}

function mapApiConfigToForm(c) {
  const colNames = c.columnNames ?? c.ColumnNames;
  const dispNames = c.columnDisplayNames ?? c.ColumnDisplayNames;
  const tvals = c.typeValues ?? c.TypeValues;
  return {
    ...emptyForm(),
    tableName: c.tableName ?? c.TableName ?? '',
    userFriendlyName: String(
      c.userFriendlyName ?? c.UserFriendlyName ?? ''
    ).trim(),
    typeColumn: c.typeColumn ?? c.TypeColumn ?? '',
    geomType: c.geomType ?? c.GeomType ?? 'Point',
    columnNames: Array.isArray(colNames) && colNames.length ? [...colNames] : [''],
    columnDisplayNames: Array.isArray(dispNames) && dispNames.length ? [...dispNames] : [''],
    typeValues:
      tvals != null && Array.isArray(tvals) && tvals.length
        ? [...tvals]
        : [null],
    categoryId: c.categoryId ?? c.CategoryId ?? '',
    category: '',
    iconId: c.iconId ?? c.IconId ?? null,
    image: c.image ?? c.iconUrl ?? '',
    color: c.color ?? c.Color ?? '#3b82f6',
    showToClient: (c.showToClient ?? c.ShowToClient) !== false,
    includeInTotals: (c.includeInTotals ?? c.IncludeInTotals) !== false,
    isInformationOnly: !!(c.isInformationOnly ?? c.IsInformationOnly),
    onlyCountWhenContainsLocation: !!(c.onlyCountWhenContainsLocation ?? c.OnlyCountWhenContainsLocation),
    analysisRadiusMeters:
      c.analysisRadiusMeters ?? c.AnalysisRadiusMeters ?? '',
    noteWhenContainsLocation:
      c.noteWhenContainsLocation ?? c.NoteWhenContainsLocation ?? '',
    noteWhenNotContainsLocation:
      c.noteWhenNotContainsLocation ?? c.NoteWhenNotContainsLocation ?? '',
    overridesGenericFclasses:
      Array.isArray(c.overridesGenericFclasses ?? c.OverridesGenericFclasses)
        ? [...(c.overridesGenericFclasses ?? c.OverridesGenericFclasses)]
        : [],
    _editId: c.id ?? c.Id,
  };
}

/**
 * Admin lista i CRUD za /api/Configuration — uključuje polje „Samo informativno“ (isInformationOnly).
 */
const ConfigurationManager = () => {
  const { t } = useTranslation();
  const [configurations, setConfigurations] = useState([]);
  const [icons, setIcons] = useState([]);
  const [categories, setCategories] = useState([]);
  const [listLoading, setListLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** GET /Configuration/:id while opening edit — full row incl. userFriendlyName */
  const [editFormLoading, setEditFormLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editingConfig, setEditingConfig] = useState(null);
  const [formData, setFormData] = useState(() => emptyForm());
  const [formErrors, setFormErrors] = useState({});
  /** Modal: preview POI rows for a table (Data button) */
  const [poiModal, setPoiModal] = useState(null);

  const loadAll = useCallback(async () => {
    setListLoading(true);
    setError(null);
    try {
      const svc = new ConfigurationManagerService();
      const data = await svc.getAllConfigurations();
      setConfigurations(data.configurations || []);
      setIcons(data.icons || []);
      setCategories(data.categories || []);
    } catch (e) {
      setError(e.message || 'Failed to load configurations');
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const resetForm = () => {
    setFormData(emptyForm());
    setEditingConfig(null);
    setFormErrors({});
    setEditFormLoading(false);
  };

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const applyCategoryLabel = (mapped, sourceRow) => {
    const cid = mapped.categoryId;
    if (cid === '' || cid == null) {
      mapped.category = '';
      return;
    }
    const cat = categories.find((x) => String(x.id ?? x.Id) === String(cid));
    if (cat) {
      mapped.category = cat.name ?? cat.Name ?? '';
      return;
    }
    const nested =
      sourceRow?.Category?.Name ??
      sourceRow?.Category?.name ??
      sourceRow?.category?.name;
    mapped.category = nested || '';
  };

  const openEdit = async (row) => {
    const id = row.id ?? row.Id;
    if (id == null) return;
    setFormErrors({});
    setShowForm(true);
    setEditFormLoading(true);
    setFormData(emptyForm());
    setEditingConfig(row);

    const svc = new ConfigurationManagerService();
    try {
      const full = await svc.getConfigurationById(id);
      const mapped = mapApiConfigToForm(full);
      applyCategoryLabel(mapped, full);
      setFormData(mapped);
      setEditingConfig(full);
    } catch (e) {
      const mapped = mapApiConfigToForm(row);
      applyCategoryLabel(mapped, row);
      setFormData(mapped);
      setEditingConfig(row);
      setFormErrors({
        general:
          (e && e.message) ||
          'Could not load full configuration from API; showing row from the list.',
      });
    } finally {
      setEditFormLoading(false);
    }
  };

  const closeForm = () => {
    resetForm();
    setShowForm(false);
  };

  const onFormChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setFormErrors((prev) => {
      const next = { ...prev, [field]: null };
      if (prev.general) next.general = null;
      return next;
    });
  };

  const onArrayFieldChange = (field, index, value) => {
    setFormData((prev) => {
      const arr = [...(prev[field] || [])];
      arr[index] = value;
      return { ...prev, [field]: arr };
    });
  };

  const addArrayItem = (field) => {
    setFormData((prev) => {
      if (field === 'typeValues') {
        return { ...prev, typeValues: [...(prev.typeValues || []), null] };
      }
      return { ...prev, [field]: [...(prev[field] || []), ''] };
    });
  };

  const removeArrayItem = (field, index) => {
    setFormData((prev) => {
      const arr = [...(prev[field] || [])];
      arr.splice(index, 1);
      if (field === 'typeValues') {
        return { ...prev, typeValues: arr.length ? arr : [null] };
      }
      return { ...prev, [field]: arr.length ? arr : [''] };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const svc = new ConfigurationManagerService();
    const validation = svc.validateConfiguration(formData);
    if (!validation.isValid) {
      setFormErrors({ general: validation.errors.join('; ') });
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);
    setFormErrors((prev) => ({ ...prev, general: null }));
    try {
      const id = formData._editId ?? editingConfig?.id ?? editingConfig?.Id;
      if (editingConfig && id != null) {
        await svc.updateConfiguration(id, { ...formData, id });
        setSuccess('Configuration updated.');
      } else {
        await svc.createConfiguration(formData);
        setSuccess('Configuration created.');
      }
      closeForm();
      await loadAll();
    } catch (err) {
      const msg = err.message || 'Save failed';
      setError(msg);
      setFormErrors((prev) => ({ ...prev, general: msg }));
    } finally {
      setSaving(false);
    }
  };

  const openPoiData = async (tableName) => {
    if (!tableName) return;
    setPoiModal({ tableName, rows: null, loading: true, error: null });
    try {
      const svc = new ConfigurationManagerService();
      const rows = await svc.getPoiData(tableName, 80, 0);
      setPoiModal({ tableName, rows: Array.isArray(rows) ? rows : [], loading: false, error: null });
    } catch (e) {
      setPoiModal({ tableName, rows: null, loading: false, error: e.message || 'Failed to load data' });
    }
  };

  const handleDelete = async (row) => {
    const id = row.id ?? row.Id;
    if (id == null) return;
    if (!window.confirm(`Delete configuration #${id} (${row.tableName || row.TableName})?`)) return;
    setDeleting(true);
    setError(null);
    try {
      const svc = new ConfigurationManagerService();
      await svc.deleteConfiguration(id);
      setSuccess('Configuration deleted.');
      await loadAll();
    } catch (err) {
      setError(err.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const sorted = [...configurations].sort((a, b) => {
    const an = String(a.tableName ?? a.TableName ?? '').toLowerCase();
    const bn = String(b.tableName ?? b.TableName ?? '').toLowerCase();
    return an.localeCompare(bn);
  });

  return (
    <div className="category-manager">
      <div className="category-header">
        <h2>Configuration Manager</h2>
        <p>
          Typed layers and flags. Column <strong>Information only</strong> (API: <code>isInformationOnly</code>) means
          the layer is shown on the map / details but <strong>excluded from the location score</strong>.
        </p>
      </div>

      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button type="button" onClick={() => setSuccess(null)} className="close-btn">×</button>
        </div>
      )}
      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="close-btn">×</button>
        </div>
      )}

      <div className="controls">
        <button type="button" onClick={openCreate} className="btn btn-primary">
          Add configuration
        </button>
        <button
          type="button"
          onClick={loadAll}
          className="btn btn-secondary"
          style={{ marginLeft: 8 }}
          disabled={listLoading}
        >
          Refresh
        </button>
      </div>

      <div className="categories-table-container">
        {listLoading && !configurations.length && <div className="loading">Loading…</div>}
        {!listLoading && sorted.length === 0 && (
          <div className="no-data">No configurations. Add one or check API auth.</div>
        )}
        {sorted.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <Table striped hover bordered>
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>Id</TableHeaderCell>
                  <TableHeaderCell>Name / table</TableHeaderCell>
                  <TableHeaderCell>Type Column</TableHeaderCell>
                  <TableHeaderCell>Geometry Type</TableHeaderCell>
                  <TableHeaderCell>Category</TableHeaderCell>
                  <TableHeaderCell>Columns</TableHeaderCell>
                  <TableHeaderCell>Type Values</TableHeaderCell>
                  <TableHeaderCell>Show to client</TableHeaderCell>
                  <TableHeaderCell>Include in totals</TableHeaderCell>
                  <TableHeaderCell
                    style={{
                      background: '#fef9c3',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                    title="isInformationOnly — does not affect location score"
                  >
                    Information only
                  </TableHeaderCell>
                  <TableHeaderCell>Only when contains location</TableHeaderCell>
                  <TableHeaderCell>Analysis radius (m)</TableHeaderCell>
                  <TableHeaderCell>Note (inside)</TableHeaderCell>
                  <TableHeaderCell>Note (outside)</TableHeaderCell>
                  <TableHeaderCell>Polygon color</TableHeaderCell>
                  <TableHeaderCell>Image</TableHeaderCell>
                  <TableHeaderCell>Actions</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((row) => {
                  const id = row.id ?? row.Id;
                  const catId = row.categoryId ?? row.CategoryId;
                  const cat = categories.find((c) => (c.id ?? c.Id) === catId);
                  const infoOnly = !!(row.isInformationOnly ?? row.IsInformationOnly);
                  const colNames = row.columnNames ?? row.ColumnNames;
                  const dispNames = row.columnDisplayNames ?? row.ColumnDisplayNames;
                  const tvals = row.typeValues ?? row.TypeValues;
                  const geom = (row.geomType ?? row.GeomType ?? '').toString();
                  const geomUpper = geom.toUpperCase();
                  const noteIn = row.noteWhenContainsLocation ?? row.NoteWhenContainsLocation;
                  const noteOut = row.noteWhenNotContainsLocation ?? row.NoteWhenNotContainsLocation;
                  const onlyContains = !!(row.onlyCountWhenContainsLocation ?? row.OnlyCountWhenContainsLocation);
                  const radius = row.analysisRadiusMeters ?? row.AnalysisRadiusMeters;
                  const color = row.color ?? row.Color;
                  const iconId = row.iconId ?? row.IconId;
                  const iconRow = icons.find((ic) => (ic.id ?? ic.Id) === iconId);
                  const rawImg = iconRow?.image ?? iconRow?.Image;
                  const imgSrc =
                    rawImg && typeof rawImg === 'string'
                      ? rawImg.startsWith('data:')
                        ? rawImg
                        : `data:image/png;base64,${rawImg}`
                      : null;
                  const tableName = row.tableName ?? row.TableName ?? '';
                  const friendly = String(row.userFriendlyName ?? row.UserFriendlyName ?? '').trim();
                  return (
                    <TableRow key={id}>
                      <TableCell style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>{id}</TableCell>
                      <TableCell
                        style={{ maxWidth: 220, verticalAlign: 'top' }}
                        title={friendly ? `${friendly} — ${tableName}` : tableName}
                      >
                        {friendly ? (
                          <>
                            <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a', lineHeight: 1.3 }}>
                              {friendly}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 4, fontFamily: 'ui-monospace, monospace' }}>
                              {tableName}
                            </div>
                          </>
                        ) : (
                          <span style={{ fontSize: '0.85rem', fontFamily: 'ui-monospace, monospace' }}>{tableName}</span>
                        )}
                      </TableCell>
                      <TableCell style={{ maxWidth: 100 }} title={row.typeColumn ?? row.TypeColumn ?? ''}>
                        <span style={{ fontSize: '0.8rem' }}>{row.typeColumn ?? row.TypeColumn ?? '—'}</span>
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 6,
                            fontSize: '0.7rem',
                            fontWeight: 600,
                            letterSpacing: '0.04em',
                            backgroundColor:
                              geomUpper === 'POLYGON' || geom === 'Polygon'
                                ? '#fef08a'
                                : '#bfdbfe',
                            color: '#1e293b',
                          }}
                        >
                          {geomUpper || '—'}
                        </span>
                      </TableCell>
                      <TableCell style={{ maxWidth: 140 }} title={cat ? cat.name ?? cat.Name : ''}>
                        {cat
                          ? getCategoryDisplayName(
                              { categoryId: catId, categoryName: cat.name ?? cat.Name },
                              t
                            )
                          : '—'}
                      </TableCell>
                      <TableCell>
                        <div style={{ fontSize: '0.7rem', lineHeight: 1.35 }}>
                          <div>
                            <span style={{ color: '#64748b' }}>NAMES: </span>
                            {fmtList(colNames, 56)}
                          </div>
                          <div style={{ marginTop: 4 }}>
                            <span style={{ color: '#64748b' }}>DISPLAY: </span>
                            {fmtList(dispNames, 56)}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell style={{ maxWidth: 120 }} title={Array.isArray(tvals) ? tvals.map((x) => x ?? 'null').join(', ') : ''}>
                        <span style={{ fontSize: '0.75rem' }}>{fmtList(tvals, 40)}</span>
                      </TableCell>
                      <TableCell>
                        <span className={`negative-badge ${(row.showToClient ?? row.ShowToClient) !== false ? 'yes' : 'no'}`}>
                          {yn((row.showToClient ?? row.ShowToClient) !== false)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className={`negative-badge ${(row.includeInTotals ?? row.IncludeInTotals) !== false ? 'yes' : 'no'}`}>
                          {yn((row.includeInTotals ?? row.IncludeInTotals) !== false)}
                        </span>
                      </TableCell>
                      <TableCell
                        style={{
                          background: infoOnly ? '#fffbeb' : undefined,
                          fontWeight: infoOnly ? 600 : undefined,
                        }}
                        title="isInformationOnly"
                      >
                        <span className={`negative-badge ${infoOnly ? 'yes' : 'no'}`}>
                          {infoOnly ? 'Yes' : 'No'}
                        </span>
                      </TableCell>
                      <TableCell>
                        {geom === 'Polygon' || geomUpper === 'POLYGON' ? (
                          <span className={`negative-badge ${onlyContains ? 'yes' : 'no'}`}>
                            {yn(onlyContains)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>{radius != null && radius !== '' ? radius : '—'}</TableCell>
                      <TableCell style={{ maxWidth: 140 }} title={noteIn != null ? String(noteIn) : ''}>
                        <span style={{ fontSize: '0.72rem' }}>{fmtNote(noteIn, 44)}</span>
                      </TableCell>
                      <TableCell style={{ maxWidth: 140 }} title={noteOut != null ? String(noteOut) : ''}>
                        <span style={{ fontSize: '0.72rem' }}>{fmtNote(noteOut, 44)}</span>
                      </TableCell>
                      <TableCell style={{ fontSize: '0.75rem' }}>{color || '—'}</TableCell>
                      <TableCell>
                        {imgSrc ? (
                          <img
                            alt=""
                            src={imgSrc}
                            style={{ width: 32, height: 32, objectFit: 'contain', borderRadius: 4 }}
                          />
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ background: '#2563eb', color: '#fff', marginRight: 6 }}
                          onClick={() => openPoiData(tableName)}
                        >
                          Data
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={deleting || listLoading}
                          onClick={() => openEdit(row)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          style={{ marginLeft: 6 }}
                          disabled={deleting || listLoading}
                          onClick={() => handleDelete(row)}
                        >
                          Delete
                        </button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {poiModal && (
        <div
          role="presentation"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setPoiModal(null)}
        >
          <div
            role="dialog"
            style={{
              background: '#fff',
              borderRadius: 8,
              maxWidth: 'min(960px, 100%)',
              maxHeight: '85vh',
              overflow: 'auto',
              padding: 16,
              boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: '1rem' }}>POI sample: {poiModal.tableName}</h3>
              <button type="button" className="btn btn-sm" onClick={() => setPoiModal(null)}>
                Close
              </button>
            </div>
            {poiModal.loading && <p>Loading…</p>}
            {poiModal.error && (
              <p style={{ color: '#b91c1c' }}>{poiModal.error}</p>
            )}
            {!poiModal.loading && poiModal.rows && (
              <pre
                style={{
                  fontSize: '0.75rem',
                  maxHeight: '60vh',
                  overflow: 'auto',
                  background: '#f8fafc',
                  padding: 12,
                  borderRadius: 6,
                }}
              >
                {JSON.stringify(poiModal.rows, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      <ConfigurationForm
        isOpen={showForm}
        onClose={closeForm}
        onSubmit={handleSubmit}
        formData={formData}
        onFormChange={onFormChange}
        onArrayFieldChange={onArrayFieldChange}
        addArrayItem={addArrayItem}
        removeArrayItem={removeArrayItem}
        editingConfig={editingConfig}
        loading={saving || editFormLoading}
        errors={formErrors}
        categories={categories.map((c) => ({
          id: c.id ?? c.Id,
          name: c.name ?? c.Name,
        }))}
        icons={icons.map((i) => ({
          id: i.id ?? i.Id,
          image: i.image ?? i.Image,
        }))}
      />
    </div>
  );
};

export default ConfigurationManager;
