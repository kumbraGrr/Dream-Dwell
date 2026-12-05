import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getCategoryDisplayName } from '../utils/categoryLabel';
import './CategoryManager.css';
import { 
  Table, 
  TableHeader, 
  TableBody, 
  TableRow, 
  TableHeaderCell, 
  TableCell, 
  ActionButtons 
} from './shared/TableComponents';
import API_BASE_URL from '../config/api';

/**
 * CategoryManager Component - Refactored
 * Manages Category entities with full CRUD operations
 * Provides interface for viewing, editing, creating, and deleting categories
 */
const CategoryManager = () => {
  const { t } = useTranslation();
  // State management
  const [categories, setCategories] = useState([]);
  /** List fetch only — do not tie to modal submit (Create was disabled until load finished). */
  const [listLoading, setListLoading] = useState(false);
  /** Create / update in progress */
  const [saving, setSaving] = useState(false);
  /** Delete in progress */
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  
  // Sorting state
  const [sortField, setSortField] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  
  // Form states
  const [showForm, setShowForm] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    /* ⚠ `userFriendlyName` MORA biti u obrascu, i to nije kozmetika.
       `ConfigurationRepository.ApplyCategoryUpdate` preslikava polje po polje:
           existing.UserFriendlyName = category.UserFriendlyName;
       Dok ovo polje nije bilo u payloadu, SVAKO spremanje kategorije brisalo je
       kupcu vidljiv hrvatski naziv na `null` — tiho, jer se u obrascu nije ni
       vidjelo da postoji.

       Ista datoteka nosi komentare o dva ranija slučaja istog kvara
       (`NegativeImpactMaxDistanceKm`, `PenalizeAbsence`). Ovo je bio treći.
       Pravilo koje iz toga slijedi: ako repozitorij polje PREPISUJE, obrazac ga
       mora SLATI — inače je spremanje brisanje. */
    userFriendlyName: '',
    section: '',
    semanticTagsCsv: '',
    defaultWeight: 0.0,
    countWeight: 0.0,
    distanceWeight: 0.0,
    noPresentWeight: 0.0,
    penalizeAbsence: false,
    /* `ShowInReport` — repozitorij ga PREPISUJE, pa ga obrazac mora slati
       (v. napomenu uz `userFriendlyName`). Zadano TRUE: nova kategorija se
       prikazuje u izvještaju dok je operater ne ugasi. */
    showInReport: true,
    isNegative: false,
    onlyCountWhenContainsLocation: false,
    noteWhenContainsLocation: '',
    noteWhenNotContainsLocation: '',
    distanceDecayFactorKm: '',
    countSaturationK: '',
    totalScoreWeight: '',
    negativeImpactMaxDistanceKm: '',
    topNPois: '',
    referenceAccessibilityA: '',
    useAreaScoring: false,
    maxExpectedArea: ''
  });
  const [formErrors, setFormErrors] = useState({});

  // API base URL
  const CATEGORY_API_URL = `${API_BASE_URL}/category`;

  /**
   * Get headers for API requests
   */
  const getHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${window.keycloak?.token || ''}`
  });

  /**
   * Clear success and error messages
   */
  const clearMessages = useCallback(() => {
    setError(null);
    setSuccess(null);
  }, []);

  /**
   * Load all categories from the API
   */
  const loadCategories = useCallback(async () => {
    setListLoading(true);
    setError(null);
    
    try {
      const response = await fetch(CATEGORY_API_URL, {
        method: 'GET',
        headers: getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      setCategories(data);
    } catch (err) {
      if (err.message.includes('Failed to fetch') || err.message.includes('ERR_CONNECTION_REFUSED')) {
        setError('Backend server is not running. Please start the backend API server.');
      } else {
        setError(`Failed to load categories: ${err.message}`);
      }
    } finally {
      setListLoading(false);
    }
  }, [CATEGORY_API_URL]);

  /**
   * Handle form submission for create/update
   */
  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});
    setError(null);

    // Validate form data
    if (!formData.name.trim()) {
      setFormErrors({ name: 'Category name is required' });
      return;
    }

    setSaving(true);

    try {
      const url = editingCategory ? `${CATEGORY_API_URL}/${editingCategory.id}` : CATEGORY_API_URL;
      const method = editingCategory ? 'PUT' : 'POST';
      
      // Ensure backend receives ID in body for PUT to avoid ID mismatch (400)
      const parseOpt = (v) => (v === '' || v == null) ? null : parseFloat(v);
      // Polje se ZOVE „negativeImpact…", ali ga bodovatelj čita za SVE
      // kategorije (`ScienceBasedScoring.ResolveParams` → maxKm). Ranije se
      // ovdje za pozitivne kategorije slalo `null`, a i backend ga je brisao,
      // pa se domet pozitivne kategorije nije dao postaviti ni iz sučelja.
      const negMaxPayload = parseOpt(formData.negativeImpactMaxDistanceKm);
      const parseTags = (v) =>
        String(v || '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      const semanticTags = parseTags(formData.semanticTagsCsv);
      const payload = editingCategory
        ? { 
            id: editingCategory.id, 
            name: formData.name,
            // Prazan niz → null, ne '' : `CategoryDisplay.GetDisplayName` pada na
            // `Name` tek kad je vrijednost null/prazna, pa je '' i null isto —
            // ali null je ono što baza već ima za nepostavljene.
            userFriendlyName: (formData.userFriendlyName || '').trim() || null,
            section: (formData.section || '').trim() || null,
            semanticTags: semanticTags.length > 0 ? semanticTags : null,
            defaultWeight: parseFloat(formData.defaultWeight) || 0.0,
            countWeight: parseFloat(formData.countWeight) || 0.0,
            distanceWeight: parseFloat(formData.distanceWeight) || 0.0,
            noPresentWeight: parseFloat(formData.noPresentWeight) || 0.0,
            penalizeAbsence: formData.penalizeAbsence || false,
            showInReport: formData.showInReport !== false,
            isNegative: formData.isNegative || false,
            onlyCountWhenContainsLocation: formData.onlyCountWhenContainsLocation || false,
            noteWhenContainsLocation: formData.noteWhenContainsLocation || null,
            noteWhenNotContainsLocation: formData.noteWhenNotContainsLocation || null,
            distanceDecayFactorKm: parseOpt(formData.distanceDecayFactorKm),
            countSaturationK: parseOpt(formData.countSaturationK),
            totalScoreWeight: parseOpt(formData.totalScoreWeight),
            negativeImpactMaxDistanceKm: negMaxPayload,
            topNPois: formData.topNPois === '' ? null : parseInt(formData.topNPois, 10),
            referenceAccessibilityA: parseOpt(formData.referenceAccessibilityA),
            useAreaScoring: formData.useAreaScoring,
            maxExpectedArea: parseOpt(formData.maxExpectedArea)
          }
        : { 
            name: formData.name,
            userFriendlyName: (formData.userFriendlyName || '').trim() || null,
            section: (formData.section || '').trim() || null,
            semanticTags: semanticTags.length > 0 ? semanticTags : null,
            defaultWeight: parseFloat(formData.defaultWeight) || 0.0,
            countWeight: parseFloat(formData.countWeight) || 0.0,
            distanceWeight: parseFloat(formData.distanceWeight) || 0.0,
            noPresentWeight: parseFloat(formData.noPresentWeight) || 0.0,
            penalizeAbsence: formData.penalizeAbsence || false,
            showInReport: formData.showInReport !== false,
            isNegative: formData.isNegative || false,
            onlyCountWhenContainsLocation: formData.onlyCountWhenContainsLocation || false,
            noteWhenContainsLocation: formData.noteWhenContainsLocation || null,
            noteWhenNotContainsLocation: formData.noteWhenNotContainsLocation || null,
            distanceDecayFactorKm: parseOpt(formData.distanceDecayFactorKm),
            countSaturationK: parseOpt(formData.countSaturationK),
            totalScoreWeight: parseOpt(formData.totalScoreWeight),
            negativeImpactMaxDistanceKm: negMaxPayload,
            topNPois: formData.topNPois === '' ? null : parseInt(formData.topNPois, 10),
            referenceAccessibilityA: parseOpt(formData.referenceAccessibilityA),
            useAreaScoring: formData.useAreaScoring,
            maxExpectedArea: parseOpt(formData.maxExpectedArea)
          };
      
      const response = await fetch(url, {
        method: method,
        headers: getHeaders(),
        body: JSON.stringify(payload)
      });

      const rawBody = await response.text();
      if (!response.ok) {
        let detail = rawBody || `HTTP ${response.status}`;
        try {
          const j = JSON.parse(rawBody);
          if (typeof j === 'string') detail = j;
          else if (j?.title) detail = j.title;
          else if (j?.message) detail = j.message;
          else if (j?.errors) detail = JSON.stringify(j.errors);
        } catch (_) {
          /* use rawBody */
        }
        throw new Error(detail);
      }

      let result = {};
      if (rawBody && rawBody.trim()) {
        try {
          result = JSON.parse(rawBody);
        } catch (_) {
          throw new Error('Invalid JSON from server');
        }
      }
      
      if (editingCategory) {
        setCategories(prev => 
          prev.map(cat => cat.id === editingCategory.id ? result : cat)
        );
        setSuccess('Category updated successfully!');
      } else {
        setCategories(prev => [...prev, result]);
        setSuccess('Category created successfully!');
      }

      resetForm();
      setShowForm(false);
    } catch (err) {
      const msg = err?.message || String(err);
      setFormErrors({ general: msg });
      setError(`Failed to ${editingCategory ? 'update' : 'create'} category: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  /**
   * Handle delete category
   */
  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this category?')) {
      return;
    }

    setDeleting(true);
    setError(null);

    try {
      const response = await fetch(`${CATEGORY_API_URL}/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      setCategories(prev => prev.filter(cat => cat.id !== id));
      setSuccess('Category deleted successfully!');
    } catch (err) {
      setError(`Failed to delete category: ${err.message}`);
    } finally {
      setDeleting(false);
    }
  };

  /**
   * Handle edit category
   */
  const handleEdit = (category) => {
    setEditingCategory(category);
    setFormData({
      name: category.name || '',
      userFriendlyName: category.userFriendlyName ?? category.UserFriendlyName ?? '',
      section: category.section ?? category.Section ?? '',
      semanticTagsCsv: Array.isArray(category.semanticTags ?? category.SemanticTags)
        ? (category.semanticTags ?? category.SemanticTags).join(', ')
        : '',
      defaultWeight: category.defaultWeight ?? category.DefaultWeight ?? 0.0,
      countWeight: category.countWeight ?? category.CountWeight ?? 0.0,
      distanceWeight: category.distanceWeight ?? category.DistanceWeight ?? 0.0,
      noPresentWeight: category.noPresentWeight ?? category.NoPresentWeight ?? 0.0,
      penalizeAbsence: category.penalizeAbsence ?? category.PenalizeAbsence ?? false,
      // Nepoznato (stari backend bez stupca) = prikazuje se, kao i na serveru.
      showInReport: (category.showInReport ?? category.ShowInReport) !== false,
      isNegative: category.isNegative ?? category.IsNegative ?? false,
      onlyCountWhenContainsLocation: category.onlyCountWhenContainsLocation ?? category.OnlyCountWhenContainsLocation ?? false,
      noteWhenContainsLocation: category.noteWhenContainsLocation ?? category.NoteWhenContainsLocation ?? '',
      noteWhenNotContainsLocation: category.noteWhenNotContainsLocation ?? category.NoteWhenNotContainsLocation ?? '',
      distanceDecayFactorKm: category.distanceDecayFactorKm ?? category.DistanceDecayFactorKm ?? '',
      countSaturationK: category.countSaturationK ?? category.CountSaturationK ?? '',
      totalScoreWeight: category.totalScoreWeight ?? category.TotalScoreWeight ?? '',
      negativeImpactMaxDistanceKm: category.negativeImpactMaxDistanceKm ?? category.NegativeImpactMaxDistanceKm ?? '',
      topNPois: category.topNPois ?? category.TopNPois ?? '',
      referenceAccessibilityA: category.referenceAccessibilityA ?? category.ReferenceAccessibilityA ?? '',
      useAreaScoring: category.useAreaScoring ?? category.UseAreaScoring ?? false,
      maxExpectedArea: category.maxExpectedArea ?? category.MaxExpectedArea ?? ''
    });
    setShowForm(true);
  };

  /**
   * Handle form field changes
   */
  const handleFormChange = (field, value) => {
    if (formErrors.general) {
      setFormErrors((prev) => ({ ...prev, general: null }));
    }
    // Ranije je isključivanje „Is Negative" brisalo i maksimalnu udaljenost.
    // To je pratilo staru pretpostavku da polje vrijedi samo za hazard —
    // a bodovatelj ga čita za sve kategorije. Brisanje je maknuto: prag se
    // sada čisti samo kad ga operater sam isprazni.
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
    
    // Clear field-specific error
    if (formErrors[field]) {
      setFormErrors(prev => ({
        ...prev,
        [field]: null
      }));
    }
  };

  /**
   * Reset form to initial state
   */
  const resetForm = () => {
    setFormData({
      name: '',
      userFriendlyName: '',
      section: '',
      semanticTagsCsv: '',
      defaultWeight: 0.0,
      countWeight: 0.0,
      distanceWeight: 0.0,
      noPresentWeight: 0.0,
      penalizeAbsence: false,
      showInReport: true,
      isNegative: false,
      onlyCountWhenContainsLocation: false,
      noteWhenContainsLocation: '',
      noteWhenNotContainsLocation: '',
      distanceDecayFactorKm: '',
      countSaturationK: '',
      totalScoreWeight: '',
      negativeImpactMaxDistanceKm: '',
      topNPois: '',
      referenceAccessibilityA: '',
      useAreaScoring: false,
      maxExpectedArea: ''
    });
    setEditingCategory(null);
    setFormErrors({});
  };

  /**
   * Close form modal
   */
  const closeForm = () => {
    resetForm();
    setShowForm(false);
  };

  /**
   * Open form modal for new category
   */
  const openForm = () => {
    resetForm();
    setShowForm(true);
  };

  /**
   * Handle sorting
   */
  const handleSort = useCallback((field) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  }, [sortField, sortDirection]);

  /**
   * Get sorted categories
   */
  const getSortedCategories = useCallback(() => {
    const sorted = [...categories];
    
    sorted.sort((a, b) => {
      let aValue, bValue;
      
      // Get values based on field name
      switch (sortField) {
        case 'id':
          aValue = a.id;
          bValue = b.id;
          break;
        case 'name':
          aValue = (a.name || '').toLowerCase();
          bValue = (b.name || '').toLowerCase();
          break;
        case 'defaultWeight':
          aValue = a.defaultWeight ?? a.DefaultWeight ?? 0.0;
          bValue = b.defaultWeight ?? b.DefaultWeight ?? 0.0;
          break;
        case 'noPresentWeight':
          aValue = a.noPresentWeight ?? a.NoPresentWeight ?? 0.0;
          bValue = b.noPresentWeight ?? b.NoPresentWeight ?? 0.0;
          break;
        case 'penalizeAbsence':
          aValue = a.penalizeAbsence ?? a.PenalizeAbsence ?? false;
          bValue = b.penalizeAbsence ?? b.PenalizeAbsence ?? false;
          break;
        case 'isNegative':
          aValue = a.isNegative ?? a.IsNegative ?? false;
          bValue = b.isNegative ?? b.IsNegative ?? false;
          break;
        case 'onlyCountWhenContainsLocation':
          aValue = a.onlyCountWhenContainsLocation ?? a.OnlyCountWhenContainsLocation ?? false;
          bValue = b.onlyCountWhenContainsLocation ?? b.OnlyCountWhenContainsLocation ?? false;
          break;
        default:
          aValue = a.name || '';
          bValue = b.name || '';
      }
      
      // Handle numeric comparison
      if (sortField === 'id' || sortField === 'defaultWeight' ||
          sortField === 'noPresentWeight') {
        const numA = Number(aValue);
        const numB = Number(bValue);
        if (sortDirection === 'asc') {
          return numA - numB;
        } else {
          return numB - numA;
        }
      }
      
      // Handle boolean comparison
      if (sortField === 'isNegative' || sortField === 'onlyCountWhenContainsLocation' ||
          sortField === 'penalizeAbsence') {
        const boolA = Boolean(aValue);
        const boolB = Boolean(bValue);
        if (sortDirection === 'asc') {
          return boolA === boolB ? 0 : boolA ? 1 : -1;
        } else {
          return boolA === boolB ? 0 : boolA ? -1 : 1;
        }
      }
      
      // Handle string comparison
      if (sortDirection === 'asc') {
        return String(aValue).localeCompare(String(bValue));
      } else {
        return String(bValue).localeCompare(String(aValue));
      }
    });
    
    return sorted;
  }, [categories, sortField, sortDirection]);

  // Load categories on component mount
  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  return (
    <>
    <div className="category-manager">
      {/* Header */}
      <div className="category-header">
        <h2>Category Manager</h2>
        <p>Manage categories for your application</p>
      </div>

      {/* Success/Error Messages */}
      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button onClick={clearMessages} className="close-btn">×</button>
        </div>
      )}
      
      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button onClick={clearMessages} className="close-btn">×</button>
        </div>
      )}

      {/* Controls */}
      <div className="controls">
        <button 
          onClick={openForm}
          className="btn btn-primary"
        >
          Add New Category
        </button>
      </div>

      {/* Categories Table */}
      <div className="categories-table-container">
        {listLoading && <div className="loading">Loading categories...</div>}
        
        {!listLoading && categories.length === 0 && (
          <div className="no-data">No categories found</div>
        )}
        
        {!listLoading && categories.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <Table striped hover bordered>
              <TableHeader>
                <TableRow>
                  <TableHeaderCell 
                    sortable
                    sortDirection={sortField === 'id' ? sortDirection : null}
                    onSort={() => handleSort('id')}
                  >
                    ID
                  </TableHeaderCell>
                  <TableHeaderCell 
                    sortable
                    sortDirection={sortField === 'name' ? sortDirection : null}
                    onSort={() => handleSort('name')}
                  >
                    Name
                  </TableHeaderCell>
                  <TableHeaderCell title="Konfigurabilne semantičke grupe">
                    Semantic tags
                  </TableHeaderCell>
                  <TableHeaderCell 
                    sortable
                    sortDirection={sortField === 'defaultWeight' ? sortDirection : null}
                    onSort={() => handleSort('defaultWeight')}
                  >
                    Default Weight
                  </TableHeaderCell>
                  <TableHeaderCell 
                    sortable
                    sortDirection={sortField === 'noPresentWeight' ? sortDirection : null}
                    onSort={() => handleSort('noPresentWeight')}
                  >
                    No Present Weight
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortable
                    sortDirection={sortField === 'penalizeAbsence' ? sortDirection : null}
                    onSort={() => handleSort('penalizeAbsence')}
                    title="Prazna kategorija ulazi u ocjenu i snižava je"
                  >
                    Kažnjava odsutnost
                  </TableHeaderCell>
                  <TableHeaderCell
                    title="Prikazuje se u izvještaju (4.1, prednosti/nedostaci). Ocjenu ne mijenja."
                  >
                    U izvještaju
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortable
                    sortDirection={sortField === 'isNegative' ? sortDirection : null}
                    onSort={() => handleSort('isNegative')}
                  >
                    Is Negative
                  </TableHeaderCell>
                  <TableHeaderCell title="Negativni max udaljenost (km)">Neg. max (km)</TableHeaderCell>
                  <TableHeaderCell 
                    sortable
                    sortDirection={sortField === 'onlyCountWhenContainsLocation' ? sortDirection : null}
                    onSort={() => handleSort('onlyCountWhenContainsLocation')}
                  >
                    Only when contains location
                  </TableHeaderCell>
                  <TableHeaderCell title="Distance decay km">Decay (km)</TableHeaderCell>
                  <TableHeaderCell title="Total score weight">Total W</TableHeaderCell>
                  <TableHeaderCell>Note (inside)</TableHeaderCell>
                  <TableHeaderCell>Note (outside)</TableHeaderCell>
                  <TableHeaderCell>Actions</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {getSortedCategories().map(category => {
                  const getActionButtons = () => {
                    const actions = [
                      {
                        label: '✏️ Edit',
                        title: 'Edit category',
                        variant: 'secondary',
                        disabled: deleting,
                        onClick: () => handleEdit(category)
                      },
                      {
                        label: '🗑️ Delete',
                        title: 'Delete category',
                        variant: 'danger',
                        disabled: deleting,
                        onClick: () => handleDelete(category.id)
                      }
                    ];
                    return <ActionButtons actions={actions} />;
                  };

                  return (
                    <TableRow key={category.id} className="category-row">
                      <TableCell className="category-id">{category.id}</TableCell>
                      <TableCell className="category-name">
                        <strong>
                          {getCategoryDisplayName(
                            {
                              id: category.id ?? category.Id,
                              name: category.name ?? category.Name,
                            },
                            t
                          )}
                        </strong>
                      </TableCell>
                      <TableCell className="category-semantic-tags">
                        {Array.isArray(category.semanticTags ?? category.SemanticTags)
                          ? (category.semanticTags ?? category.SemanticTags).join(', ')
                          : '—'}
                      </TableCell>
                      <TableCell className="category-weight">
                        {category.defaultWeight ?? category.DefaultWeight ?? 0.0}
                      </TableCell>
                      <TableCell className="category-weight">
                        {category.noPresentWeight ?? category.NoPresentWeight ?? 0.0}
                      </TableCell>
                      <TableCell className="category-penalize-absence">
                        <span className={`negative-badge ${category.penalizeAbsence ?? category.PenalizeAbsence ? 'yes' : 'no'}`}>
                          {category.penalizeAbsence ?? category.PenalizeAbsence ? 'Da' : 'Ne'}
                        </span>
                      </TableCell>
                      <TableCell className="category-show-in-report">
                        {/* Badge `yes` = istaknuto: ovdje je istaknuta IZNIMKA (skriveno). */}
                        <span className={`negative-badge ${(category.showInReport ?? category.ShowInReport) === false ? 'yes' : 'no'}`}>
                          {(category.showInReport ?? category.ShowInReport) === false ? 'Skriveno' : 'Da'}
                        </span>
                      </TableCell>
                      <TableCell className="category-negative">
                        <span className={`negative-badge ${category.isNegative ?? category.IsNegative ? 'yes' : 'no'}`}>
                          {category.isNegative ?? category.IsNegative ? 'Yes' : 'No'}
                        </span>
                      </TableCell>
                      <TableCell className="category-neg-max">
                        {category.negativeImpactMaxDistanceKm ?? category.NegativeImpactMaxDistanceKm ?? '—'}
                      </TableCell>
                      <TableCell className="category-only-contains">
                        <span className={`negative-badge ${category.onlyCountWhenContainsLocation ?? category.OnlyCountWhenContainsLocation ? 'yes' : 'no'}`}>
                          {category.onlyCountWhenContainsLocation ?? category.OnlyCountWhenContainsLocation ? 'Yes' : 'No'}
                        </span>
                      </TableCell>
                      <TableCell className="category-decay">
                        {category.distanceDecayFactorKm ?? category.DistanceDecayFactorKm ?? '—'}
                      </TableCell>
                      <TableCell className="category-total-w">
                        {category.totalScoreWeight ?? category.TotalScoreWeight ?? '—'}
                      </TableCell>
                      <TableCell className="category-note-inside">
                        {(category.noteWhenContainsLocation ?? category.NoteWhenContainsLocation) || '—'}
                      </TableCell>
                      <TableCell className="category-note-outside">
                        {(category.noteWhenNotContainsLocation ?? category.NoteWhenNotContainsLocation) || '—'}
                      </TableCell>
                      <TableCell className="category-actions">
                        {getActionButtons()}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>

    {/* Category Form Modal - Rendered outside main container */}
    {showForm && (
      <div 
        className="category-modal-overlay" 
        style={{ 
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
          width: '100vw',
          height: '100vh'
        }}
        onClick={closeForm}
      >
        <div 
          className="category-modal" 
          style={{ 
            backgroundColor: 'white', 
            padding: '20px',
            borderRadius: '8px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
            maxWidth: '560px',
            width: '90%',
            maxHeight: '90vh',
            overflow: 'auto',
            position: 'relative',
            zIndex: 10000,
            margin: 'auto',
            display: 'block'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="category-modal-header">
            <h3>{editingCategory ? 'Edit Category' : 'Add New Category'}</h3>
            <button 
              onClick={closeForm}
              className="close-btn"
            >
              ×
            </button>
          </div>
          
          <form onSubmit={handleSubmit} className="category-modal-body">
            {formErrors.general && (
              <div className="error-text" style={{ marginBottom: 16, padding: '10px 12px', background: '#fef2f2', borderRadius: 6, border: '1px solid #fecaca' }}>
                {formErrors.general}
              </div>
            )}
            <div className="form-group">
              <label htmlFor="name">Category Name *</label>
              <input
                type="text"
                id="name"
                value={formData.name}
                onChange={(e) => handleFormChange('name', e.target.value)}
                className={`form-control ${formErrors.name ? 'error' : ''}`}
                placeholder="Enter category name"
                required
              />
              {formErrors.name && <div className="error-text">{formErrors.name}</div>}
            </div>

            <div className="form-group">
              <label htmlFor="userFriendlyName">Naziv za kupca</label>
              <input
                type="text"
                id="userFriendlyName"
                value={formData.userFriendlyName}
                onChange={(e) => handleFormChange('userFriendlyName', e.target.value)}
                className="form-control"
                placeholder="npr. Javni prijevoz"
              />
              <small className="category-field-help">
                Ime koje kupac vidi u izvještaju, na karti i u ocjenama. Prazno →
                prikazuje se <code>Category Name</code>. Do 6. 9. 2026. ovo polje
                nije bilo u obrascu, pa je svako spremanje kategorije brisalo
                naziv — ako ga negdje nema, upiši ga ovdje.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="section">Section (grupa u Detaljima)</label>
              <input
                type="text"
                id="section"
                value={formData.section}
                onChange={(e) => handleFormChange('section', e.target.value)}
                className="form-control"
                placeholder="npr. Mobilnost, Obrazovanje, Zdravstvo"
              />
              <small className="category-field-help">
                Slobodan tekst grupe po kojoj se kategorije slažu u bočnoj ploči Detalja i izvještajima.
                Kategorije s istom sekcijom grupiraju se zajedno. Ostavite prazno za skupinu „Ostalo”.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="semanticTagsCsv">Semantic tags (zarezom odvojeno)</label>
              <input
                type="text"
                id="semanticTagsCsv"
                value={formData.semanticTagsCsv}
                onChange={(e) => handleFormChange('semanticTagsCsv', e.target.value)}
                className="form-control"
                placeholder="npr. walkability-shops, education, transport"
              />
              <small className="category-field-help">
                Konfigurabilne semantičke grupe za report logiku (bez hardcoded keyworda).
                Primjeri: <code>walkability-shops</code>, <code>walkability-food</code>,{' '}
                <code>walkability-transit</code>, <code>walkability-edu</code>,{' '}
                <code>walkability-health</code>, <code>walkability-parks</code>,{' '}
                <code>education</code>, <code>education-primary</code>, <code>transport</code>, <code>green</code>.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="defaultWeight">Default Weight (zadana težina)</label>
              <input
                type="number"
                id="defaultWeight"
                step="0.1"
                value={formData.defaultWeight}
                onChange={(e) => handleFormChange('defaultWeight', e.target.value)}
                className="form-control"
                placeholder="0.0"
              />
              <small className="category-field-help">
                <strong>Što radi:</strong> osnovna važnost kategorije u backend formuli. <strong>Što znači:</strong> u
                ukupnoj ocjeni lokacije (karta, <code>calculate-science</code>) koristi se kao ponder ako polje
                „Ukupna težina score-a” ostane prazno — veći broj = ova kategorija jače vuče ukupni rezultat u odnosu
                na druge (relativno, kao i eksplicitna ukupna težina).
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="noPresentWeight">No Present Weight (kad nema POI)</label>
              <input
                type="number"
                id="noPresentWeight"
                step="0.1"
                value={formData.noPresentWeight}
                onChange={(e) => handleFormChange('noPresentWeight', e.target.value)}
                className="form-control"
                placeholder="0.0"
              />
              <small className="category-field-help">
                <strong>Što radi:</strong> zamišljeno kao kazna kad u <em>pozitivnoj</em> kategoriji nema nijednog POI.{' '}
                <strong>Ne djeluje samo za sebe:</strong> kategorija bez ijednog sadržaja se do ove težine uopće ne
                probije — filtar prije nje izbaci prazne kategorije iz ocjene. Da bi vrijednost imala učinak, ispod
                mora biti uključeno „Kažnjavaj odsutnost”.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="penalizeAbsence" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="checkbox"
                  id="penalizeAbsence"
                  checked={formData.penalizeAbsence}
                  onChange={(e) => handleFormChange('penalizeAbsence', e.target.checked)}
                  disabled={formData.isNegative}
                />
                Kažnjavaj odsutnost (prazna kategorija ulazi u ocjenu)
              </label>
              <small className="category-field-help" style={{ marginLeft: 0 }}>
                <strong>Isključeno (zadano):</strong> ako u krugu nema nijednog sadržaja ove kategorije, kategorija
                ispada iz ocjene i <em>ne snižava</em> je — nedostatak se ne broji.{' '}
                <strong>Uključeno:</strong> prazna kategorija ulazi u prosjek s najnižom ocjenom i time snižava ukupnu.
                Uključi ondje gdje je nedostatak stvaran nalaz o lokaciji (npr. nema škole, nema trgovine), a ostavi
                isključeno ondje gdje odsutnost nije mana (npr. turizam, noćni život).{' '}
                <strong>Vrijedi samo za sloj koji je doista upitan:</strong> ako dohvat podataka padne, to je izostanak
                podatka, ne nalaz, i kazne nema. Za negativne kategorije nema smisla (nema opasnosti = dobro), pa je
                ondje onemogućeno.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="showInReport" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="checkbox"
                  id="showInReport"
                  checked={formData.showInReport !== false}
                  onChange={(e) => handleFormChange('showInReport', e.target.checked)}
                />
                Prikaži u izvještaju
              </label>
              <small className="category-field-help" style={{ marginLeft: 0 }}>
                <strong>Isključeno:</strong> kategorija izlazi iz izvještaja (Word, PDF, web link) — iz traka
                ocjena u 4.1, iz „Najjače / Slabije kategorije” i iz prednosti/nedostataka. Za sporedne kategorije
                (smještaj, turizam, praonice) koje kupcu ne govore ništa o stanu.{' '}
                <strong>Ocjena se ne mijenja:</strong> kategorija i dalje ulazi u ukupnu ocjenu i ostaje u tablici
                sadržaja u pješačkom dosegu; skriva se samo iz popisa. Već podijeljeni linkovi se ne mijenjaju.
              </small>
            </div>

            <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid #ddd' }}>
              <strong style={{ color: '#555', fontSize: '0.95em' }}>Napredno ocjenjivanje (karta)</strong>
              <small style={{ color: '#888', display: 'block', marginBottom: '12px' }}>
                Polja „Decay” i „Ukupna težina” koriste se na karti. Prazan decay = automatski (npr. transport ~0.5 km,
                trgovine ~0.8 km, škole ~1.5 km).
              </small>
            </div>
            <div className="form-group">
              <label htmlFor="distanceDecayFactorKm">Distance Decay — L (km)</label>
              <input
                type="number"
                id="distanceDecayFactorKm"
                step="0.1"
                min="0.1"
                value={formData.distanceDecayFactorKm}
                onChange={(e) => handleFormChange('distanceDecayFactorKm', e.target.value)}
                className="form-control"
                placeholder="npr. 0.5, 0.8, 1.5"
              />
              <small className="category-field-help">
                <strong>Što radi:</strong> parametar <em>L</em> u <code>exp(-udaljenost_km / L)</code> za svaki POI.{' '}
                <strong>Što znači:</strong> manji <em>L</em> = važna je samo vrlo bliska udaljenost (stroži „mora biti
                blizu”). Veći <em>L</em> = i dalji POI-ovi još doprinose. Prazno = automatski ili globalni zadani faktor.
              </small>
            </div>
            <div className="form-group">
              <label htmlFor="totalScoreWeight">Total Score Weight (ukupna težina)</label>
              <input
                type="number"
                id="totalScoreWeight"
                step="0.1"
                min="0"
                value={formData.totalScoreWeight}
                onChange={(e) => handleFormChange('totalScoreWeight', e.target.value)}
                className="form-control"
                placeholder="= Default Weight ako prazno"
              />
              <small className="category-field-help">
                <strong>Što radi:</strong> eksplicitna težina u <em>ponderiranom prosjeku ukupne ocjene lokacije</em> na
                karti. <strong>Što znači:</strong> ako je prazno, koristi se „Default Weight”. Veći broj = ta kategorija
                jače vuče ukupni rezultat (npr. škole 2.0, kafić 0.8).
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="topNPois">TOP-N najbližih POI-a</label>
              <input
                type="number"
                id="topNPois"
                min="1"
                step="1"
                value={formData.topNPois}
                onChange={(e) => handleFormChange('topNPois', e.target.value)}
                className="form-control"
                placeholder="prazno = zadana vrijednost"
              />
            </div>

            <div className="form-group">
              <label htmlFor="referenceAccessibilityA">Referentna pristupačnost A</label>
              <input
                type="number"
                id="referenceAccessibilityA"
                min="0.01"
                step="0.1"
                value={formData.referenceAccessibilityA}
                onChange={(e) => handleFormChange('referenceAccessibilityA', e.target.value)}
                className="form-control"
                placeholder="prazno = automatski"
              />
            </div>

            <div className="form-group">
              <label htmlFor="useAreaScoring" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="checkbox"
                  id="useAreaScoring"
                  checked={formData.useAreaScoring}
                  onChange={(e) => handleFormChange('useAreaScoring', e.target.checked)}
                />
                Koristi površinsko ocjenjivanje
              </label>
            </div>

            <div className="form-group">
              <label htmlFor="maxExpectedArea">Maksimalna očekivana površina</label>
              <input
                type="number"
                id="maxExpectedArea"
                min="0"
                step="0.1"
                value={formData.maxExpectedArea}
                onChange={(e) => handleFormChange('maxExpectedArea', e.target.value)}
                className="form-control"
                placeholder="prazno = zadana vrijednost"
                disabled={!formData.useAreaScoring}
              />
            </div>

            <div className="form-group">
              <label htmlFor="isNegative" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="checkbox"
                  id="isNegative"
                  checked={formData.isNegative}
                  onChange={(e) => handleFormChange('isNegative', e.target.checked)}
                />
                Is Negative (negativna kategorija)
              </label>
              <small className="category-field-help" style={{ marginLeft: 0 }}>
                <strong>Što radi:</strong> označava kategoriju kao „opasnost / neželjeno u blizini”. <strong>Što znači:</strong>{' '}
                na karti se ocjena računa drugačije (više bliskih POI = lošije); nije ista logika kao za pozitivne
                kategorije kad nema POI.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="negativeImpactMaxDistanceKm">Max udaljenost — tvrdi prag (km)</label>
              <input
                type="number"
                id="negativeImpactMaxDistanceKm"
                step="0.01"
                min="0"
                value={formData.negativeImpactMaxDistanceKm}
                onChange={(e) => handleFormChange('negativeImpactMaxDistanceKm', e.target.value)}
                className="form-control"
                placeholder="npr. 0.1 = 100 m; prazno = ugrađena vrijednost"
              />
              <small className="category-field-help">
                <strong>Što radi:</strong> objekti dalji od ove udaljenosti <em>uopće ne ulaze</em> u izračun
                (tvrdi prag).{' '}
                <strong>Vrijedi za sve kategorije</strong> — unatoč nazivu kolone u bazi
                (<code>NegativeImpactMaxDistanceKm</code>), bodovatelj je čita i za pozitivne, kao gornju granicu
                dometa. Kod negativnih: <code>0.1</code> = samo unutar 100 m smanjuje ocjenu; na 860 m kao da nema
                utjecaja. Kod pozitivnih: sadržaj dalji od praga ne donosi bodove. Prazno = koristi se ugrađena
                vrijednost za tu kategoriju iz koda.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="onlyCountWhenContainsLocation" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="checkbox"
                  id="onlyCountWhenContainsLocation"
                  checked={formData.onlyCountWhenContainsLocation}
                  onChange={(e) => handleFormChange('onlyCountWhenContainsLocation', e.target.checked)}
                />
                Samo kad poligon sadrži lokaciju
              </label>
              <small className="category-field-help" style={{ marginLeft: 0 }}>
                <strong>Što radi:</strong> za konfiguracije poligona u ovoj kategoriji broji i prikazuje samo one poligone
                koji sadrže traženu adresu. <strong>Što znači:</strong> korisno za zone (školske, gradske); može se
                nadjačati po pojedinoj konfiguraciji.
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="noteWhenContainsLocation">Note when searched location is inside category polygons</label>
              <textarea
                id="noteWhenContainsLocation"
                rows={2}
                value={formData.noteWhenContainsLocation}
                onChange={(e) => handleFormChange('noteWhenContainsLocation', e.target.value)}
                className="form-control"
                placeholder="Optional default note (inside)"
              />
            </div>

            <div className="form-group">
              <label htmlFor="noteWhenNotContainsLocation">Note when searched location is outside category polygons</label>
              <textarea
                id="noteWhenNotContainsLocation"
                rows={2}
                value={formData.noteWhenNotContainsLocation}
                onChange={(e) => handleFormChange('noteWhenNotContainsLocation', e.target.value)}
                className="form-control"
                placeholder="Optional default note (outside)"
              />
            </div>

            <div className="category-modal-actions">
              <button 
                type="submit" 
                className="btn btn-primary"
                disabled={saving}
              >
                {saving ? 'Saving...' : (editingCategory ? 'Update' : 'Create')}
              </button>
              <button 
                type="button" 
                className="btn btn-secondary"
                onClick={closeForm}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
  </>
  );
};

export default CategoryManager;