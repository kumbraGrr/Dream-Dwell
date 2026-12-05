import { useState, useCallback, useEffect } from 'react';

/**
 * Custom hook for managing configuration filters and sorting
 */
export const useConfigurationFilters = (configurations) => {
  const [filteredConfigurations, setFilteredConfigurations] = useState([]);
  const [filterType, setFilterType] = useState('all'); // 'all', 'points', 'polygonpoints', 'polygon'
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState('tableName');
  const [sortDirection, setSortDirection] = useState('asc');
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);

  /**
   * Filter and sort configurations based on current filters and sort settings
   */
  const processConfigurations = useCallback(() => {
    let processed = [...configurations];

    // Apply geometry type filter
    if (filterType === 'points') {
      processed = processed.filter(config => config.geomType === 'Point');
    } else if (filterType === 'polygonpoints') {
      processed = processed.filter(config => config.geomType === 'PolygonPoint');
    } else if (filterType === 'polygon') {
      processed = processed.filter(config => config.geomType === 'Polygon');
    }

    // Apply search filter
    if (searchTerm) {
      processed = processed.filter(config =>
        config.tableName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (config.category && config.category.toLowerCase().includes(searchTerm.toLowerCase())) ||
        config.geomType.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    // Apply sorting
    processed.sort((a, b) => {
      if (sortField === 'isInformationOnly') {
        const av = a.isInformationOnly === true || a.IsInformationOnly === true ? 1 : 0;
        const bv = b.isInformationOnly === true || b.IsInformationOnly === true ? 1 : 0;
        return sortDirection === 'asc' ? av - bv : bv - av;
      }

      let aValue = a[sortField];
      let bValue = b[sortField];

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

      if (sortDirection === 'asc') {
        return aValue.localeCompare(bValue);
      } else {
        return bValue.localeCompare(aValue);
      }
    });

    setFilteredConfigurations(processed);
  }, [configurations, filterType, searchTerm, sortField, sortDirection]);

  // Process configurations when dependencies change
  useEffect(() => {
    processConfigurations();
  }, [processConfigurations]);

  const handleFilterChange = useCallback((newFilterType) => {
    setFilterType(newFilterType);
  }, []);

  const handleSearchChange = useCallback((newSearchTerm) => {
    setSearchTerm(newSearchTerm);
  }, []);

  const handleSort = useCallback((field) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  }, [sortField, sortDirection]);

  const handleGroupToggle = useCallback(() => {
    setGroupByCategory(prev => !prev);
  }, []);

  const handleDuplicateToggle = useCallback(() => {
    setShowDuplicates(prev => !prev);
  }, []);

  const clearFilters = useCallback(() => {
    setSearchTerm('');
    setFilterType('all');
    setSortField('tableName');
    setSortDirection('asc');
  }, []);

  return {
    filteredConfigurations,
    filterType,
    searchTerm,
    sortField,
    sortDirection,
    groupByCategory,
    showDuplicates,
    handleFilterChange,
    handleSearchChange,
    handleSort,
    handleGroupToggle,
    handleDuplicateToggle,
    clearFilters
  };
};
