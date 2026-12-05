import React from 'react';
import { Table, TableHeader, TableBody, TableRow, TableHeaderCell, TableCell } from '../shared/TableComponents';
import { LoadingAlert } from '../shared/AlertComponents';

const TypeColumnsView = ({
  isVisible,
  typeColumns,
  typeColumnsStats,
  loading,
  className = ''
}) => {
  if (!isVisible) return null;

  return (
    <div className={`type-columns-view ${className}`}>
      <div className="type-columns-header">
        <h3>Available Type Columns</h3>
        <p>Overview of all type columns used in configurations</p>
      </div>
      
      {loading && <LoadingAlert message="Loading type columns..." />}
      
      {!loading && typeColumns.length === 0 && (
        <div className="no-data">
          <p>No type columns found. Create some configurations first.</p>
        </div>
      )}
      
      {!loading && typeColumns.length > 0 && (
        <div className="type-columns-content">
          {/* Simple list view */}
          <div className="type-columns-list">
            <h4>All Type Columns ({typeColumns.length})</h4>
            <div className="type-columns-grid">
              {typeColumns.map((column, index) => (
                <div key={index} className="type-column-item">
                  <span className="type-column-name">{column}</span>
                </div>
              ))}
            </div>
          </div>
          
          {/* Statistics view */}
          {typeColumnsStats.length > 0 && (
            <div className="type-columns-stats">
              <h4>Usage Statistics</h4>
              <Table striped hover bordered>
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>Type Column</TableHeaderCell>
                    <TableHeaderCell>Usage Count</TableHeaderCell>
                    <TableHeaderCell>Tables</TableHeaderCell>
                    <TableHeaderCell>Categories</TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {typeColumnsStats.map((stat, index) => (
                    <TableRow key={index}>
                      <TableCell className="type-column-name">
                        <strong>{stat.typeColumn}</strong>
                      </TableCell>
                      <TableCell className="usage-count">
                        <span className="count-badge">{stat.usageCount}</span>
                      </TableCell>
                      <TableCell className="tables">
                        <div className="tables-list">
                          {stat.tables.map((table, idx) => (
                            <span key={idx} className="table-tag">{table}</span>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="categories">
                        <div className="categories-list">
                          {stat.categories.map((category, idx) => (
                            <span key={idx} className="category-tag">{category}</span>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TypeColumnsView;
