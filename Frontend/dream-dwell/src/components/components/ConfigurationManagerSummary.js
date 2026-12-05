import React, { useState } from 'react';

/**
 * Configuration Manager Summary Component
 */
export const ConfigurationManagerSummary = ({
  totalConfigurations,
  filteredConfigurations,
  filterType,
  searchTerm,
  onClearFilters
}) => {
  const [isExpanded, setIsExpanded] = useState(true);

  if (totalConfigurations === 0) {
    return null;
  }

  return (
    <div className="configurations-summary collapsible-section">
      <div 
        className="section-header" 
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <span className="section-title">📊 Summary</span>
        <span className={`expand-icon ${isExpanded ? 'expanded' : ''}`}>
          ▼
        </span>
      </div>
      <div className={`section-content ${isExpanded ? 'expanded' : 'collapsed'}`}>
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
    </div>
  );
};
