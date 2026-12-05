import React from 'react';
import { FormInput, FormSelect } from '../shared/FormComponents';

const PoiFilters = ({
  searchTerm,
  onSearchChange,
  validatedFilter,
  onValidatedFilterChange,
  validFilter,
  onValidFilterChange,
  classFilter,
  onClassFilterChange,
  onClearFilters,
  className = ''
}) => {
  const validatedOptions = [
    { value: 'all', label: 'All' },
    { value: 'validated', label: '✅ Validated' },
    { value: 'not-validated', label: '❌ Not Validated' }
  ];

  const validOptions = [
    { value: 'all', label: 'All' },
    { value: 'valid', label: '✅ Valid' },
    { value: 'invalid', label: '❌ Invalid' },
    { value: 'unknown', label: '❓ Unknown' }
  ];

  return (
    <div className={`poi-filters ${className}`}>
      <div className="filter-group">
        <FormInput
          label="Search Records:"
          type="text"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search records..."
          className="search-input"
        />
      </div>
      
      <div className="filter-group">
        <FormSelect
          label="Validated Status:"
          value={validatedFilter}
          onChange={(e) => onValidatedFilterChange(e.target.value)}
          options={validatedOptions}
          className="filter-dropdown"
        />
      </div>
      
      <div className="filter-group">
        <FormSelect
          label="Valid Status:"
          value={validFilter}
          onChange={(e) => onValidFilterChange(e.target.value)}
          options={validOptions}
          className="filter-dropdown"
        />
      </div>
      
      <div className="filter-group">
        <FormInput
          label="Class Filter:"
          type="text"
          value={classFilter === 'all' ? '' : classFilter}
          onChange={(e) => onClassFilterChange(e.target.value || 'all')}
          placeholder="Filter by class..."
          className="filter-input"
        />
      </div>
      
      <div className="filter-actions">
        <button 
          onClick={onClearFilters}
          className="btn btn-sm btn-secondary"
        >
          Clear Filters
        </button>
      </div>
    </div>
  );
};

export default PoiFilters;
