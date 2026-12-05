/**
 * Utility functions for configuration management
 */

/**
 * Validate configuration form data
 * @param {Object} formData - The form data to validate
 * @returns {Object} - Validation result with isValid boolean and errors array
 */
export const validateConfiguration = (formData) => {
  const errors = [];

  if (!formData.tableName?.trim()) {
    errors.push('Table name is required');
  }

  if (!formData.geomType?.trim()) {
    errors.push('Geometry type is required');
  }

  if (!formData.columnNames?.length) {
    errors.push('At least one column name is required');
  }

  if (!formData.columnDisplayNames?.length) {
    errors.push('At least one column display name is required');
  }

  if (formData.columnNames?.length !== formData.columnDisplayNames?.length) {
    errors.push('Column names and display names must have the same length');
  }

  return {
    isValid: errors.length === 0,
    errors
  };
};

/**
 * Format configuration for display
 * @param {Object} config - Configuration object
 * @returns {Object} - Formatted configuration
 */
export const formatConfiguration = (config) => {
  return {
    ...config,
    displayName: config.tableName || 'Unnamed Configuration',
    categoryDisplay: config.category || 'Uncategorized',
    typeValuesCount: config.typeValues?.length || 0,
    hasIcon: !!(config.image || config.iconUrl)
  };
};

/**
 * Get configuration statistics
 * @param {Array} configurations - Array of configurations
 * @returns {Object} - Statistics object
 */
export const getConfigurationStats = (configurations) => {
  const stats = {
    total: configurations.length,
    byType: {},
    byCategory: {},
    withIcons: 0,
    withTypeValues: 0
  };

  configurations.forEach(config => {
    // Count by geometry type
    const geomType = config.geomType || 'Unknown';
    stats.byType[geomType] = (stats.byType[geomType] || 0) + 1;

    // Count by category
    const category = config.category || 'Uncategorized';
    stats.byCategory[category] = (stats.byCategory[category] || 0) + 1;

    // Count configurations with icons
    if (config.image || config.iconUrl) {
      stats.withIcons++;
    }

    // Count configurations with type values
    if (config.typeValues?.length > 0) {
      stats.withTypeValues++;
    }
  });

  return stats;
};

/**
 * Sort configurations by a given field
 * @param {Array} configurations - Array of configurations
 * @param {string} field - Field to sort by
 * @param {string} direction - Sort direction ('asc' or 'desc')
 * @returns {Array} - Sorted configurations
 */
export const sortConfigurations = (configurations, field, direction = 'asc') => {
  return [...configurations].sort((a, b) => {
    let aValue = a[field];
    let bValue = b[field];

    // Handle array fields
    if (Array.isArray(aValue)) {
      aValue = aValue.join(', ');
    }
    if (Array.isArray(bValue)) {
      bValue = bValue.join(', ');
    }

    // Convert to strings for comparison
    aValue = String(aValue || '').toLowerCase();
    bValue = String(bValue || '').toLowerCase();

    if (direction === 'asc') {
      return aValue.localeCompare(bValue);
    } else {
      return bValue.localeCompare(aValue);
    }
  });
};

/**
 * Filter configurations by search term
 * @param {Array} configurations - Array of configurations
 * @param {string} searchTerm - Search term
 * @returns {Array} - Filtered configurations
 */
export const filterConfigurations = (configurations, searchTerm) => {
  if (!searchTerm?.trim()) {
    return configurations;
  }

  const term = searchTerm.toLowerCase();
  return configurations.filter(config =>
    config.tableName?.toLowerCase().includes(term) ||
    config.category?.toLowerCase().includes(term) ||
    config.geomType?.toLowerCase().includes(term) ||
    config.typeColumn?.toLowerCase().includes(term)
  );
};
