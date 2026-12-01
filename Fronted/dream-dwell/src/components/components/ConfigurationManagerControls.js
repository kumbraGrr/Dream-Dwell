import React, { useState } from 'react';

/**
 * Configuration Manager Controls Component
 */
export const ConfigurationManagerControls = ({
  filterType,
  searchTerm,
  groupByCategory,
  showDuplicates,
  showTypeColumns,
  onFilterChange,
  onSearchChange,
  onGroupToggle,
  onDuplicateToggle,
  onTypeColumnsToggle,
  onAddNew,
  onClearFilters,
  totalConfigurations,
  filteredConfigurations
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div className="configuration-manager-controls">
      <div className="collapsible-section">
        <div 
          className="section-header" 
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <span className="section-title">⚙️ Controls & Filters</span>
          <span className={`expand-icon ${isExpanded ? 'expanded' : ''}`}>
            ▼
          </span>
        </div>
        <div 
          className={`section-content ${isExpanded ? 'expanded' : 'collapsed'}`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Filter Controls */}
          <div className="controls-section">
            <h4 className="controls-section-title">🔍 Filters & Search</h4>
            <div className="filter-controls">
              <div className="filter-group">
                <label>Filter by Type:</label>
                <select 
                  value={filterType} 
                  onChange={(e) => onFilterChange(e.target.value)}
                  className="form-control"
                >
                  <option value="all">All Configurations</option>
                  <option value="points">Points Only</option>
                  <option value="polygonpoints">Polygon Points Only</option>
                  <option value="polygon">Polygon Only</option>
                </select>
              </div>

              <div className="search-group">
                <label>Search:</label>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search configurations..."
                  className="form-control"
                />
              </div>
            </div>
          </div>

          {/* View Controls */}
          <div className="controls-section">
            <h4 className="controls-section-title">👁️ View Options</h4>
            <div className="view-controls">
              <div className="toggle-group">
                <label className="toggle-label modern-switch">
                  <input
                    type="checkbox"
                    checked={groupByCategory}
                    onChange={onGroupToggle}
                  />
                  <span className="switch-slider" aria-hidden="true"></span>
                  <span className="switch-label">Group by Category</span>
                </label>

                <label className="toggle-label modern-switch">
                  <input
                    type="checkbox"
                    checked={showDuplicates}
                    onChange={onDuplicateToggle}
                  />
                  <span className="switch-slider" aria-hidden="true"></span>
                  <span className="switch-label">Show Duplicates</span>
                </label>

                <label className="toggle-label modern-switch">
                  <input
                    type="checkbox"
                    checked={showTypeColumns}
                    onChange={onTypeColumnsToggle}
                  />
                  <span className="switch-slider" aria-hidden="true"></span>
                  <span className="switch-label">Type Columns View</span>
                </label>
              </div>
            </div>
          </div>

          {/* Action Controls */}
          <div className="controls-section">
            <h4 className="controls-section-title">⚡ Actions</h4>
            <div className="action-controls">
              <button 
                onClick={onAddNew}
                className="btn btn-primary"
              >
                Add New Configuration
              </button>
              
              <button 
                onClick={onClearFilters}
                className="btn btn-secondary"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {/* Summary */}
          {totalConfigurations > 0 && (
            <div className="controls-section">
              <h4 className="controls-section-title">📊 Summary</h4>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                <div className="summary-stats">
                  <span className="stat-item">
                    <strong>{filteredConfigurations}</strong> of <strong>{totalConfigurations}</strong> configurations
                  </span>
                  {filterType !== 'all' && (
                    <span className="stat-item filter-active">
                      Filtered by: <strong>{filterType}</strong>
                    </span>
                  )}
                  {searchTerm && (
                    <span className="stat-item search-active">
                      Search: <strong>"{searchTerm}"</strong>
                    </span>
                  )}
                </div>
                <div className="summary-actions">
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearFilters();
                    }}
                    className="btn btn-sm btn-secondary"
                  >
                    Clear Filters
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
