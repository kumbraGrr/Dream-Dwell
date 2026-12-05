import { useState, useCallback, useMemo } from 'react';
import ConfigurationManagerService from '../../services/ConfigurationManagerService';

/**
 * Custom hook for managing configuration form state and operations
 */
export const useConfigurationForm = (configurations, icons, categories, loadConfigurations) => {
  const [showForm, setShowForm] = useState(false);
  const [editingConfig, setEditingConfig] = useState(null);
  const [formData, setFormData] = useState({
    tableName: '',
    typeColumn: '',
    columnNames: [],
    columnDisplayNames: [],
    geomType: '',
    image: '',
    typeValues: [null], // Start with [null] instead of empty array
    category: '',
    categoryId: '',
    iconId: '',
    color: '#3b82f6', // Default color for polygons
    showToClient: true,
    includeInTotals: true,
    isInformationOnly: false,
    onlyCountWhenContainsLocation: false,
    analysisRadiusMeters: '',
    noteWhenContainsLocation: '',
    noteWhenNotContainsLocation: '',
    overridesGenericFclasses: []
  });
  const [formErrors, setFormErrors] = useState({});

  const configService = useMemo(() => new ConfigurationManagerService(), []);

  const resetForm = useCallback(() => {
    setFormData({
      tableName: '',
      typeColumn: '',
      columnNames: [],
      columnDisplayNames: [],
      geomType: '',
      image: '',
      typeValues: [null], // Start with [null] instead of empty array
      category: '',
      categoryId: '',
      iconId: '',
      color: '#3b82f6',
      showToClient: true,
      includeInTotals: true,
      isInformationOnly: false,
      onlyCountWhenContainsLocation: false,
      analysisRadiusMeters: '',
      noteWhenContainsLocation: '',
      noteWhenNotContainsLocation: '',
      overridesGenericFclasses: []
    });
    setEditingConfig(null);
    setFormErrors({});
  }, []);

  const closeForm = useCallback(() => {
    resetForm();
    setShowForm(false);
  }, [resetForm]);

  const openForm = useCallback(() => {
    resetForm();
    setShowForm(true);
  }, [resetForm]);

  const handleFormChange = useCallback((field, value) => {
    setFormData(prev => {
      const updated = {
        ...prev,
        [field]: value
      };
      
      // If geometry type is changed to Polygon, clear iconId and image, set default color
      if (field === 'geomType' && value === 'Polygon') {
        updated.iconId = '';
        updated.image = '';
        if (!updated.color) {
          updated.color = '#3b82f6'; // Set default color for Polygon
        }
      }
      
      // If geometry type is changed away from Polygon, clear color
      if (field === 'geomType' && value !== 'Polygon') {
        updated.color = '';
      }
      
      return updated;
    });
    
    // Clear field-specific error
    if (formErrors[field]) {
      setFormErrors(prev => ({
        ...prev,
        [field]: null
      }));
    }
  }, [formErrors]);

  const handleArrayFieldChange = useCallback((field, index, value) => {
    setFormData(prev => ({
      ...prev,
      [field]: prev[field].map((item, i) => i === index ? value : item)
    }));
  }, []);

  const addArrayItem = useCallback((field) => {
    setFormData(prev => ({
      ...prev,
      [field]: [...prev[field], '']
    }));
  }, []);

  const removeArrayItem = useCallback((field, index) => {
    setFormData(prev => {
      const newArray = prev[field].filter((_, i) => i !== index);
      // For typeValues, ensure we always have at least [null] if empty
      if (field === 'typeValues' && newArray.length === 0) {
        return {
          ...prev,
          [field]: [null]
        };
      }
      return {
        ...prev,
        [field]: newArray
      };
    });
  }, []);

  const handleEdit = useCallback((config) => {
    setEditingConfig(config);
    
    // Get the category and icon IDs (camelCase from backend serializer)
    const categoryId = config.categoryId;
    const iconId = config.iconId;
    
    setFormData({
      tableName: config.tableName || '',
      typeColumn: config.typeColumn || '',
      columnNames: [...(config.columnNames || [])],
      columnDisplayNames: [...(config.columnDisplayNames || [])],
      geomType: config.geomType || '',
      image: config.image || config.iconUrl || '',
      typeValues: config.typeValues && config.typeValues.length > 0 
        ? [...config.typeValues] 
        : (config.typeValues === null || config.typeValues === undefined ? [null] : []),
      category: config.category || '',
      categoryId: categoryId ? String(categoryId) : '',
      iconId: iconId ? String(iconId) : '',
      color: config.color || '#3b82f6',
      showToClient: config.showToClient !== false,
      includeInTotals: config.includeInTotals !== false,
      isInformationOnly: config.isInformationOnly === true || config.IsInformationOnly === true,
      onlyCountWhenContainsLocation: config.onlyCountWhenContainsLocation === true,
      analysisRadiusMeters: config.analysisRadiusMeters != null && config.analysisRadiusMeters !== '' ? String(config.analysisRadiusMeters) : '',
      noteWhenContainsLocation: config.noteWhenContainsLocation ?? config.NoteWhenContainsLocation ?? '',
      noteWhenNotContainsLocation: config.noteWhenNotContainsLocation ?? config.NoteWhenNotContainsLocation ?? '',
      overridesGenericFclasses: Array.isArray(config.overridesGenericFclasses ?? config.OverridesGenericFclasses)
        ? [...(config.overridesGenericFclasses ?? config.OverridesGenericFclasses)]
        : []
    });
    
    setShowForm(true);
  }, []);

  const handleSubmit = useCallback(async (e) => {
    e.preventDefault();
    setFormErrors({});

    // Prepare form data - clear iconId for Polygon geometry types
    const submitData = { ...formData };
    if (submitData.geomType === 'Polygon') {
      submitData.iconId = null;
      submitData.image = '';
    }
    
    // Ensure typeValues is [null] if empty or contains only empty/null values
    if (!submitData.typeValues || submitData.typeValues.length === 0) {
      submitData.typeValues = [null];
    } else {
      // Filter out empty strings and keep null values
      const filteredValues = submitData.typeValues
        .map(v => v === '' ? null : v)
        .filter(v => v !== ''); // Remove empty strings
      
      // If all values are null or empty, set to [null]
      if (filteredValues.length === 0 || filteredValues.every(v => v === null)) {
        submitData.typeValues = [null];
      } else {
        submitData.typeValues = filteredValues;
      }
    }

    // Validate form data
    const validation = configService.validateConfiguration(submitData);
    if (!validation.isValid) {
      // Parse validation errors into field-specific errors
      const fieldErrors = {};
      validation.errors.forEach(error => {
        if (error.includes('Table name')) {
          fieldErrors.tableName = error;
        } else if (error.includes('Column names')) {
          fieldErrors.columnNames = error;
        } else if (error.includes('Column display names')) {
          fieldErrors.columnDisplayNames = error;
        } else if (error.includes('Geometry type')) {
          fieldErrors.geomType = error;
        } else if (error.includes('Image') || error.includes('Icon')) {
          fieldErrors.image = error;
        } else if (error.includes('Color')) {
          fieldErrors.color = error;
        } else if (error.includes('Category')) {
          fieldErrors.category = error;
        } else {
          // For any other errors, add to general
          fieldErrors.general = fieldErrors.general 
            ? `${fieldErrors.general}, ${error}` 
            : error;
        }
      });
      setFormErrors(fieldErrors);
      return;
    }

    try {
      if (editingConfig) {
        // Update existing configuration
        await configService.updateConfiguration(editingConfig.id, submitData);
      } else {
        // Create new configuration
        await configService.createConfiguration(submitData);
      }

      // Reload configurations to get updated data
      await loadConfigurations();
      
      // Reset form and close
      closeForm();
    } catch (err) {
      setFormErrors({ general: `Failed to ${editingConfig ? 'update' : 'create'} configuration: ${err.message}` });
    }
  }, [formData, editingConfig, configService, loadConfigurations, closeForm]); // configService is stable (useMemo)

  return {
    showForm,
    editingConfig,
    formData,
    formErrors,
    handleEdit,
    handleSubmit,
    handleFormChange,
    handleArrayFieldChange,
    addArrayItem,
    removeArrayItem,
    resetForm,
    closeForm,
    openForm
  };
};
