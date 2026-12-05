import React from 'react';
import { useTranslation } from 'react-i18next';
import { getCategoryDisplayName } from '../../utils/categoryLabel';
import { FormModal, FormInput, FormSelect, FormButton, FormActions } from '../shared/FormComponents';

const ConfigurationForm = ({
  isOpen,
  onClose,
  onSubmit,
  formData,
  onFormChange,
  onArrayFieldChange,
  addArrayItem,
  removeArrayItem,
  editingConfig,
  loading,
  errors,
  categories = [],
  icons = []
}) => {
  const { t } = useTranslation();
  const geometryTypeOptions = [
    { value: '', label: 'Select geometry type' },
    { value: 'Point', label: 'Point' },
    { value: 'PolygonPoint', label: 'Polygon Point' },
    { value: 'Polygon', label: 'Polygon' }
  ];

  return (
    <FormModal
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdropClick={false}
      title={editingConfig ? 'Edit Configuration' : 'Add New Configuration'}
    >
      <form onSubmit={onSubmit}>
        {errors.general && (
          <div
            className="error-text"
            style={{
              marginBottom: 16,
              padding: '10px 12px',
              background: '#fef2f2',
              borderRadius: 6,
              border: '1px solid #fecaca',
            }}
          >
            {errors.general}
          </div>
        )}
        <FormInput
          label="Table Name"
          type="text"
          value={formData.tableName}
          onChange={(e) => onFormChange('tableName', e.target.value)}
          error={errors.tableName}
          required
        />

        <FormInput
          label="User-friendly name"
          type="text"
          value={formData.userFriendlyName ?? ''}
          onChange={(e) => onFormChange('userFriendlyName', e.target.value)}
          error={errors.userFriendlyName}
          placeholder="Prikazni naziv u detaljima iznad atributa (npr. hrvatski)"
        />

        <FormInput
          label="Type Column"
          type="text"
          value={formData.typeColumn}
          onChange={(e) => onFormChange('typeColumn', e.target.value)}
          error={errors.typeColumn}
          required
        />

        <FormSelect
          label="Geometry Type"
          value={formData.geomType}
          onChange={(e) => onFormChange('geomType', e.target.value)}
          options={geometryTypeOptions}
          error={errors.geomType}
          required
        />

        <div className="form-group">
          <label>Category *</label>
          <select
            value={formData.categoryId === '' || formData.categoryId == null ? '' : String(formData.categoryId)}
            onChange={(e) => {
              const raw = e.target.value;
              const selectedCategory = categories.find(
                (cat) => String(cat.id) === String(raw)
              );
              onFormChange('categoryId', raw === '' ? '' : raw);
              onFormChange('category', selectedCategory ? selectedCategory.name : '');
            }}
            className="form-control"
            required
          >
            <option value="">Select category</option>
            {categories.length > 0 ? categories.map(cat => (
              <option key={cat.id} value={String(cat.id)}>
                {getCategoryDisplayName(cat, t)}
              </option>
            )) : (
              <option value="" disabled>No categories available</option>
            )}
          </select>
          {formData.category && (
            <div className="category-preview" style={{ marginTop: '10px' }}>
              <label>Selected:</label>
              <span style={{ 
                marginLeft: '10px',
                padding: '4px 8px',
                backgroundColor: '#f0f0f0',
                borderRadius: '4px',
                fontSize: '0.9em'
              }}>
                {getCategoryDisplayName(
                  {
                    categoryId: formData.categoryId ? parseInt(formData.categoryId, 10) : null,
                    categoryName: formData.category,
                  },
                  t
                )}
              </span>
            </div>
          )}
          {errors.category && <div className="error-text">{errors.category}</div>}
        </div>

        {/* Visibility & scoring — odmah ispod kategorije (lako uočljivo) */}
        <div className="form-group" style={{ marginTop: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={formData.showToClient !== false}
              onChange={(e) => onFormChange('showToClient', e.target.checked)}
            />
            <span>Show to client (display this data on the map for end users)</span>
          </label>
          <small style={{ color: '#666', marginTop: '4px', display: 'block', marginLeft: '28px' }}>
            When unchecked, this configuration is hidden from the client map; only admins see it in Configuration Manager.
          </small>
        </div>

        <div className="form-group" style={{ marginTop: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={formData.includeInTotals !== false}
              onChange={(e) => onFormChange('includeInTotals', e.target.checked)}
            />
            <span>Uključi u zbroj (include count in totals)</span>
          </label>
          <small style={{ color: '#666', marginTop: '4px', display: 'block', marginLeft: '28px' }}>
            Kad je isključeno, broj POI-a / poligona <strong>neće</strong> biti prikazan u zbroju u blizini —
            ali karta i pokrivenost (coverage %) i dalje rade normalno.
            Primjer: šume — ne prikazuj &quot;X šuma u blizini&quot;, ali prikaži pokrivenost površinom.
          </small>
        </div>

        <div className="form-group" style={{ marginTop: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={formData.isInformationOnly === true}
              onChange={(e) => onFormChange('isInformationOnly', e.target.checked)}
            />
            <span>Samo informativno (information only — ne utječe na ocjenu)</span>
          </label>
          <small style={{ color: '#666', marginTop: '4px', display: 'block', marginLeft: '28px' }}>
            Kad je uključeno, podaci iz ove konfiguracije prikazuju se korisniku (karta, lista, pokrivenost),
            ali se <strong>ne uključuju</strong> u izračun ocjene lokacije. U panelu detalja: napomene kad je lokacija
            unutra/izvan (ako su definirane na konfiguraciji) te svi stupci i vrijednosti za informativne slojeve.
          </small>
        </div>

        {/* Color picker - only show for Polygon geometry types */}
        {formData.geomType === 'Polygon' && (
        <div className="form-group">
          <label>Polygon Color *</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <input
              type="color"
              value={formData.color || '#3b82f6'}
              onChange={(e) => onFormChange('color', e.target.value)}
              style={{
                width: '60px',
                height: '40px',
                border: '2px solid #ddd',
                borderRadius: '4px',
                cursor: 'pointer'
              }}
            />
            <input
              type="text"
              value={formData.color || '#3b82f6'}
              onChange={(e) => {
                // Validate hex color format
                const value = e.target.value;
                if (/^#[0-9A-Fa-f]{6}$/.test(value) || value === '') {
                  onFormChange('color', value || '#3b82f6');
                }
              }}
              placeholder="#3b82f6"
              style={{
                flex: 1,
                padding: '8px 12px',
                border: '2px solid #ddd',
                borderRadius: '4px',
                fontFamily: 'monospace',
                fontSize: '14px'
              }}
            />
          </div>
          <small style={{ color: '#666', marginTop: '5px', display: 'block' }}>
            Choose a color for displaying polygons on the map
          </small>
          {errors.color && <div className="error-text">{errors.color}</div>}
        </div>
        )}

        {/* Only count when contains location - Polygon only */}
        {formData.geomType === 'Polygon' && (
          <div className="form-group" style={{ marginTop: '12px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={formData.onlyCountWhenContainsLocation === true}
                onChange={(e) => onFormChange('onlyCountWhenContainsLocation', e.target.checked)}
              />
              <span>Count only when polygon contains the searched location</span>
            </label>
            <small style={{ color: '#666', marginTop: '4px', display: 'block', marginLeft: '28px' }}>
              When enabled, this layer only shows and counts polygons that actually contain the address point (e.g. park only if the point is inside the park).
            </small>
          </div>
        )}

        {/* Analysis radius for coverage % - Polygon only */}
        {formData.geomType === 'Polygon' && (
          <div className="form-group" style={{ marginTop: '12px' }}>
            <label htmlFor="analysisRadiusMeters">Analysis radius (m)</label>
            <input
              id="analysisRadiusMeters"
              type="number"
              min="0"
              step="50"
              placeholder="e.g. 500"
              value={formData.analysisRadiusMeters ?? ''}
              onChange={(e) => onFormChange('analysisRadiusMeters', e.target.value === '' ? '' : e.target.value)}
              style={{ maxWidth: '120px' }}
            />
            <small style={{ color: '#666', marginTop: '4px', display: 'block' }}>
              Optional. When set, coverage is computed within this radius (e.g. &quot;within 500 m, forests 10%, grass 5%&quot;). Leave empty to use default isochrone.
            </small>
          </div>
        )}

        {/* Context notes for Polygon-only contains logic */}
        {formData.geomType === 'Polygon' && (
          <div className="form-group" style={{ marginTop: '12px' }}>
            <label htmlFor="noteWhenContainsLocation">Note when searched location is inside polygon</label>
            <textarea
              id="noteWhenContainsLocation"
              rows={2}
              value={formData.noteWhenContainsLocation || ''}
              onChange={(e) => onFormChange('noteWhenContainsLocation', e.target.value)}
              placeholder="Optional informational note shown when location is inside"
              style={{ width: '100%' }}
            />
          </div>
        )}

        {formData.geomType === 'Polygon' && (
          <div className="form-group" style={{ marginTop: '12px' }}>
            <label htmlFor="noteWhenNotContainsLocation">Note when searched location is outside polygon</label>
            <textarea
              id="noteWhenNotContainsLocation"
              rows={2}
              value={formData.noteWhenNotContainsLocation || ''}
              onChange={(e) => onFormChange('noteWhenNotContainsLocation', e.target.value)}
              placeholder="Optional informational note shown when location is outside"
              style={{ width: '100%' }}
            />
          </div>
        )}

        {/* Icon selector - only show for non-Polygon geometry types */}
        {formData.geomType !== 'Polygon' && (
        <div className="form-group">
          <label>Icon *</label>
          <div className="icon-selector">
            <div className="icon-grid">
              {icons.length > 0 ? icons.map(icon => (
                <div
                  key={icon.id}
                  className={`icon-option ${formData.iconId == icon.id ? 'selected' : ''}`}
                  onClick={() => {
                    onFormChange('iconId', icon.id);
                    onFormChange('image', icon.image || icon.Image);
                  }}
                >
                  <img 
                    src={icon.image || icon.Image} 
                    alt={`Icon ${icon.id}`}
                    onError={(e) => {
                      e.target.style.display = 'none';
                      e.target.nextSibling.style.display = 'block';
                    }}
                  />
                  <div 
                    style={{ 
                      display: 'none',
                      width: '24px', 
                      height: '24px',
                      backgroundColor: '#ccc',
                      borderRadius: '2px',
                      fontSize: '12px',
                      textAlign: 'center',
                      lineHeight: '24px'
                    }}
                  >
                    ?
                  </div>
                  <span>
                    {`Icon ${icon.id}`}
                  </span>
                </div>
              )) : (
                <div style={{ 
                  gridColumn: '1 / -1', 
                  textAlign: 'center', 
                  padding: '20px',
                  color: '#666'
                }}>
                  No icons available
                </div>
              )}
            </div>
            
            {formData.image && (
              <div className="selected-icon-preview">
                <label>Selected Icon:</label>
                <div>
                  <img 
                    src={formData.image} 
                    alt="Selected icon" 
                    onError={(e) => {
                      e.target.style.display = 'none';
                    }}
                  />
                  <span>
                    {`Icon ${formData.iconId}`}
                  </span>
                </div>
              </div>
            )}
          </div>
          {errors.image && <div className="error-text">{errors.image}</div>}
        </div>
        )}

        {/* Column Names */}
        <div className="form-group">
          <label>Column Names *</label>
          {formData.columnNames.map((name, index) => (
            <div key={index} className="array-item">
              <input
                type="text"
                value={name}
                onChange={(e) => onArrayFieldChange('columnNames', index, e.target.value)}
              />
              <button 
                type="button" 
                onClick={() => removeArrayItem('columnNames', index)}
                className="btn-remove"
              >
                Remove
              </button>
            </div>
          ))}
          <button 
            type="button" 
            onClick={() => addArrayItem('columnNames')}
            className="btn-add"
          >
            Add Column Name
          </button>
        </div>

        {/* Column Display Names */}
        <div className="form-group">
          <label>Column Display Names *</label>
          {formData.columnDisplayNames.map((name, index) => (
            <div key={index} className="array-item">
              <input
                type="text"
                value={name}
                onChange={(e) => onArrayFieldChange('columnDisplayNames', index, e.target.value)}
              />
              <button 
                type="button" 
                onClick={() => removeArrayItem('columnDisplayNames', index)}
                className="btn-remove"
              >
                Remove
              </button>
            </div>
          ))}
          <button 
            type="button" 
            onClick={() => addArrayItem('columnDisplayNames')}
            className="btn-add"
          >
            Add Display Name
          </button>
        </div>

        {/* Type Values */}
        <div className="form-group">
          <label>Type Values *</label>
          {formData.typeValues.map((value, index) => (
            <div key={index} className="array-item">
              <input
                type="text"
                value={value === null ? '' : (value || '')}
                placeholder={value === null ? 'No type filter (null)' : 'Enter type value'}
                onChange={(e) => {
                  const newValue = e.target.value.trim();
                  onArrayFieldChange('typeValues', index, newValue === '' ? null : newValue);
                }}
              />
              <button 
                type="button" 
                onClick={() => removeArrayItem('typeValues', index)}
                className="btn-remove"
              >
                Remove
              </button>
            </div>
          ))}
          <button 
            type="button" 
            onClick={() => addArrayItem('typeValues')}
            className="btn-add"
          >
            Add Type Value
          </button>
        </div>

        {/* Overrides Generic Fclasses */}
        <div className="form-group">
          <label>
            Overrides Generic POI Fclasses
            <span
              title="When set, this configuration is the authoritative source for these fclass/type values. Any other configuration returning points with these type values will have them suppressed. Use on dedicated-table configs (e.g. ElementarySchool) to prevent generic POI tables (e.g. POI_point) from returning duplicate data."
              style={{ marginLeft: 6, cursor: 'help', opacity: 0.6, fontSize: '0.85em' }}
            >ⓘ</span>
          </label>
          {(formData.overridesGenericFclasses || []).map((value, index) => (
            <div key={index} className="array-item">
              <input
                type="text"
                value={value || ''}
                placeholder="e.g. school, primary_school"
                onChange={(e) => {
                  const newValue = e.target.value.trim();
                  onArrayFieldChange('overridesGenericFclasses', index, newValue);
                }}
              />
              <button
                type="button"
                onClick={() => removeArrayItem('overridesGenericFclasses', index)}
                className="btn-remove"
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => addArrayItem('overridesGenericFclasses')}
            className="btn-add"
          >
            Add Override Fclass
          </button>
        </div>

        <FormActions>
          <FormButton 
            type="submit" 
            variant="primary" 
            loading={loading}
            disabled={loading}
          >
            {loading ? 'Saving...' : (editingConfig ? 'Update' : 'Create')}
          </FormButton>
          <FormButton 
            type="button" 
            variant="secondary"
            onClick={onClose}
          >
            Cancel
          </FormButton>
        </FormActions>
      </form>
    </FormModal>
  );
};

export default ConfigurationForm;
