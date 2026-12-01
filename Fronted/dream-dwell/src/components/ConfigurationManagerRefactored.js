import React, { useState, useEffect, useCallback, useMemo } from 'react';
// import ConfigurationManagerService from '../services/ConfigurationManagerService'; // Moved to hooks
import PoiDataManager from './PoiDataManagerRefactored';
import './ConfigurationManager.css';
// import { processConfigurationsWithIcons } from '../utils/iconUtils'; // Moved to useConfigurationData hook

// Import shared components
import { SuccessAlert, ErrorAlert } from './shared/AlertComponents';

// Import configuration-specific components
import ConfigurationForm from './config/ConfigurationForm';
import ConfigurationTable from './config/ConfigurationTable';
import TypeColumnsView from './config/TypeColumnsView';

// Import custom hooks
import { useConfigurationData } from './hooks/useConfigurationData';
import { useConfigurationFilters } from './hooks/useConfigurationFilters';
import { useConfigurationForm } from './hooks/useConfigurationForm';
import { useTypeColumns } from './hooks/useTypeColumns';

// Import utility functions
import { ConfigurationManagerControls } from './components/ConfigurationManagerControls';
import { ConfigurationManagerSummary } from './components/ConfigurationManagerSummary';

/**
 * ConfigurationManager Component - Refactored Version
 * Manages ConfigurationTypedModel entities with full CRUD operations
 * Provides interface for viewing, editing, creating, and deleting typed configurations
 */
const ConfigurationManager = () => {
  // Custom hooks for state management
  const {
    configurations,
    icons,
    categories,
    loading,
    error,
    success,
    loadConfigurations,
    handleDelete,
    clearMessages
  } = useConfigurationData();

  const {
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
  } = useConfigurationFilters(configurations);

  const {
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
    closeForm,
    openForm
  } = useConfigurationForm(configurations, icons, categories, loadConfigurations);

  const {
    showTypeColumns,
    typeColumns,
    typeColumnsStats,
    typeColumnsLoading,
    handleTypeColumnsToggle,
    loadTypeColumns
  } = useTypeColumns();

  // POI data management states
  const [showPoiData, setShowPoiData] = useState(false);
  const [selectedTableForPoi, setSelectedTableForPoi] = useState(null);
  
  // Service instance (moved to hooks)
  // const configService = useMemo(() => new ConfigurationManagerService(), []);

  // Duplicate detection — build the map once per configurations change
  const duplicateMap = useMemo(() => {
    const duplicates = new Map();

    configurations.forEach(config => {
      if (config.typeValues && config.typeValues.length > 0) {
        config.typeValues.forEach(value => {
          const key = `${config.category}:${value}`;
          if (!duplicates.has(key)) {
            duplicates.set(key, []);
          }
          duplicates.get(key).push(config);
        });
      }
    });

    return duplicates;
  }, [configurations]);

  const getDuplicateValues = useCallback((config) => {
    const duplicateValues = new Set();

    if (config.typeValues && config.typeValues.length > 0) {
      config.typeValues.forEach(value => {
        const key = `${config.category}:${value}`;
        if (duplicateMap.has(key) && duplicateMap.get(key).length > 1) {
          duplicateValues.add(value);
        }
      });
    }

    return Array.from(duplicateValues);
  }, [duplicateMap]);

  // POI data handlers
  const handleOpenPoiData = useCallback((tableName) => {
    // Normalize common table naming: prefer point table when polygon has no direct data
    const normalizedTable = typeof tableName === 'string' && tableName.toLowerCase().includes('polygon')
      ? tableName.replace(/polygon/i, 'point')
      : tableName;
    setSelectedTableForPoi(normalizedTable);
    setShowPoiData(true);
  }, []);

  const handleClosePoiData = useCallback(() => {
    setShowPoiData(false);
    setSelectedTableForPoi(null);
  }, []);

  // Load configurations on component mount
  useEffect(() => {
    loadConfigurations(filterType);
  }, [loadConfigurations, filterType]);

  // Load type columns when showTypeColumns changes
  useEffect(() => {
    if (showTypeColumns) {
      loadTypeColumns();
    }
  }, [showTypeColumns, loadTypeColumns]);

  return (
    <div className="configuration-manager">
      {/* Alerts */}
      {error && <ErrorAlert message={error} onClose={clearMessages} />}
      {success && <SuccessAlert message={success} onClose={clearMessages} />}

      {/* Configuration Form */}
      <ConfigurationForm
        isOpen={showForm}
        onClose={closeForm}
        onSubmit={handleSubmit}
        formData={formData}
        onFormChange={handleFormChange}
        onArrayFieldChange={handleArrayFieldChange}
        addArrayItem={addArrayItem}
        removeArrayItem={removeArrayItem}
        editingConfig={editingConfig}
        loading={loading}
        errors={formErrors}
        categories={categories}
        icons={icons}
      />

      {/* Compact toolbar - always visible */}
      <div className="config-toolbar">
        <div className="config-toolbar-left">
          <select
            value={filterType}
            onChange={(e) => handleFilterChange(e.target.value)}
            className="config-toolbar-select"
          >
            <option value="all">All</option>
            <option value="points">Points</option>
            <option value="polygonpoints">PolygonPoints</option>
            <option value="polygon">Polygon</option>
          </select>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search..."
            className="config-toolbar-search"
          />
          <span className="config-toolbar-count">
            {filteredConfigurations.length} / {configurations.length}
          </span>
        </div>
        <div className="config-toolbar-right">
          <button onClick={openForm} className="config-toolbar-btn config-toolbar-btn-primary">
            + Add New
          </button>
          <button onClick={clearFilters} className="config-toolbar-btn config-toolbar-btn-secondary">
            Clear
          </button>
        </div>
      </div>

      {/* Advanced Controls - collapsed by default */}
      <ConfigurationManagerControls
        filterType={filterType}
        searchTerm={searchTerm}
        groupByCategory={groupByCategory}
        showDuplicates={showDuplicates}
        showTypeColumns={showTypeColumns}
        onFilterChange={handleFilterChange}
        onSearchChange={handleSearchChange}
        onGroupToggle={handleGroupToggle}
        onDuplicateToggle={handleDuplicateToggle}
        onTypeColumnsToggle={handleTypeColumnsToggle}
        onAddNew={openForm}
        onClearFilters={clearFilters}
        totalConfigurations={configurations.length}
        filteredConfigurations={filteredConfigurations.length}
      />

      {/* Configuration Table - main content, always expanded */}
      <div className="table-section">
        <div className="configurations-table-container">
          {loading && <div className="loading">Loading configurations...</div>}

          {!loading && filteredConfigurations.length === 0 && (
            <div className="no-data">No configurations found</div>
          )}

          {!loading && filteredConfigurations.length > 0 && (
            <ConfigurationTable
              configurations={filteredConfigurations}
              groupByCategory={groupByCategory}
              showDuplicates={showDuplicates}
              getDuplicateValues={getDuplicateValues}
              sortField={sortField}
              sortDirection={sortDirection}
              onSort={handleSort}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onOpenPoiData={handleOpenPoiData}
              showCategory={true}
            />
          )}
        </div>
      </div>

      {/* Type Columns View */}
      <TypeColumnsView
        isVisible={showTypeColumns}
        typeColumns={typeColumns}
        typeColumnsStats={typeColumnsStats}
        loading={typeColumnsLoading}
      />

      {/* POI Data Manager */}
      {showPoiData && (
        <PoiDataManager 
          onClose={handleClosePoiData}
          selectedTable={selectedTableForPoi}
        />
      )}
    </div>
  );
};

export default ConfigurationManager;