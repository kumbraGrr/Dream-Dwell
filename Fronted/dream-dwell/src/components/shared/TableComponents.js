import React from 'react';

// Table Component
export const Table = ({ 
  children, 
  className = '', 
  striped = false, 
  hover = false,
  bordered = false,
  responsive = true 
}) => {
  const tableClasses = [
    'table',
    striped && 'table-striped',
    hover && 'table-hover',
    bordered && 'table-bordered',
    className
  ].filter(Boolean).join(' ');

  const table = (
    <table className={tableClasses}>
      {children}
    </table>
  );

  if (responsive) {
    return (
      <div className="table-responsive">
        {table}
      </div>
    );
  }

  return table;
};

// Table Header Component
export const TableHeader = ({ children, className = '' }) => (
  <thead className={className}>
    {children}
  </thead>
);

// Table Body Component
export const TableBody = ({ children, className = '' }) => (
  <tbody className={className}>
    {children}
  </tbody>
);

// Table Row Component
export const TableRow = ({ 
  children, 
  className = '', 
  onClick, 
  selected = false,
  ...props 
}) => {
  const rowClasses = [
    'table-row',
    selected && 'selected',
    onClick && 'clickable',
    className
  ].filter(Boolean).join(' ');

  return (
    <tr 
      className={rowClasses} 
      onClick={onClick}
      {...props}
    >
      {children}
    </tr>
  );
};

// Table Header Cell Component
export const TableHeaderCell = ({ 
  children, 
  className = '', 
  sortable = false,
  sortDirection = null,
  onSort,
  ...props 
}) => {
  const headerClasses = [
    'table-header-cell',
    sortable && 'sortable',
    sortDirection && `sort-${sortDirection}`,
    className
  ].filter(Boolean).join(' ');

  const handleClick = () => {
    if (sortable && onSort) {
      onSort();
    }
  };

  return (
    <th 
      className={headerClasses} 
      onClick={handleClick}
      {...props}
    >
      <div className="header-content">
        {children}
        {sortable && (
          <span className="sort-indicator">
            {sortDirection === 'asc' && '↑'}
            {sortDirection === 'desc' && '↓'}
            {!sortDirection && '↕'}
          </span>
        )}
      </div>
    </th>
  );
};

// Table Cell Component
export const TableCell = ({ 
  children, 
  className = '', 
  ...props 
}) => (
  <td className={`table-cell ${className}`} {...props}>
    {children}
  </td>
);

// Action Buttons Component
export const ActionButtons = ({ 
  actions, 
  className = '' 
}) => (
  <div className={`action-buttons ${className}`}>
    {actions.map((action, index) => (
      <button
        key={index}
        className={`btn btn-sm btn-${action.variant || 'secondary'}`}
        onClick={action.onClick}
        title={action.title}
        disabled={action.disabled}
      >
        {action.icon && <span className="action-icon">{action.icon}</span>}
        {action.label}
      </button>
    ))}
  </div>
);

// Pagination Component
export const Pagination = ({ 
  currentPage, 
  totalPages, 
  onPageChange, 
  showInfo = true,
  className = '' 
}) => {
  const handlePrevious = () => {
    if (currentPage > 1) {
      onPageChange(currentPage - 1);
    }
  };

  const handleNext = () => {
    if (currentPage < totalPages) {
      onPageChange(currentPage + 1);
    }
  };

  return (
    <div className={`pagination ${className}`}>
      <button 
        onClick={handlePrevious}
        disabled={currentPage === 1}
        className="btn btn-outline"
      >
        Previous
      </button>
      
      {showInfo && (
        <span className="page-info">
          Page {currentPage} of {totalPages}
        </span>
      )}
      
      <button 
        onClick={handleNext}
        disabled={currentPage >= totalPages}
        className="btn btn-outline"
      >
        Next
      </button>
    </div>
  );
};

// Empty State Component
export const EmptyState = ({ 
  message = 'No data available', 
  icon = '📭',
  action = null,
  className = '' 
}) => (
  <div className={`empty-state ${className}`}>
    <div className="empty-icon">{icon}</div>
    <div className="empty-message">{message}</div>
    {action && (
      <div className="empty-action">
        {action}
      </div>
    )}
  </div>
);
