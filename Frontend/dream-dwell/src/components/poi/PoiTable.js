import React from 'react';
import { 
  Table, 
  TableHeader, 
  TableBody, 
  TableRow, 
  TableHeaderCell, 
  TableCell, 
  ActionButtons 
} from '../shared/TableComponents';
import { poiRecordKey } from '../../utils/poiRecordKey';

const PoiTable = ({
  data,
  onShowOnMap,
  onEdit,
  onDelete,
  className = ''
}) => {
  const getValidationStatus = (record) => {
    if (record.validated !== undefined) {
      return (
        <span className={`validation-status ${record.validated ? 'validated' : 'not-validated'}`}>
          {record.validated ? '✅ Yes' : '❌ No'}
        </span>
      );
    }
    return <span className="validation-status unknown">❓ N/A</span>;
  };

  const getValidStatus = (record) => {
    if (record.isValid !== undefined) {
      return (
        <span className={`validation-status ${record.isValid === null ? 'unknown' : (record.isValid ? 'valid' : 'not-valid')}`}>
          {record.isValid === null ? '❓ Unknown' : (record.isValid ? '✅ Yes' : '❌ No')}
        </span>
      );
    }
    return <span className="validation-status unknown">❓ N/A</span>;
  };

  const getTimestamp = (timestamp) => {
    if (timestamp) {
      return (
        <span className="timestamp">
          {new Date(timestamp).toLocaleString()}
        </span>
      );
    }
    return <span className="timestamp unknown">N/A</span>;
  };

  const getActionButtons = (record) => {
    // Get record ID - try multiple possible field names
    // Jedan izvod ključa za cijeli vizualizator — v. utils/poiRecordKey.
    const recordId = poiRecordKey(record);
    
    const actions = [
      {
        label: '🗺️',
        title: 'Show on map',
        variant: 'info',
        onClick: () => onShowOnMap([record])
      },
      {
        label: '✏️',
        title: 'Edit record',
        variant: 'secondary',
        onClick: () => onEdit(record)
      },
      {
        label: '🗑️',
        title: 'Delete record',
        variant: 'danger',
        onClick: () => onDelete(recordId)
      }
    ];

    return <ActionButtons actions={actions} />;
  };

  // Get all column names from the first record, excluding internal fields
  const getColumns = () => {
    if (!data || data.length === 0) return [];
    
    const firstRecord = data[0];
    const excludedFields = ['geom', 'geometry', 'Geom', 'Geometry']; // Exclude geometry objects
    
    return Object.keys(firstRecord)
      .filter(key => {
        // Exclude geometry objects
        if (excludedFields.includes(key)) return false;
        
        const value = firstRecord[key];
        // Include primitive values, null, arrays, and empty objects
        // Exclude complex objects (like geometry)
        if (value === null || value === undefined) return true;
        if (typeof value !== 'object') return true; // strings, numbers, booleans
        if (Array.isArray(value)) return true;
        // For objects, only include if they're simple (empty or have simple values)
        if (typeof value === 'object') {
          const keys = Object.keys(value);
          // Exclude if it looks like a geometry object (has coordinates, type, etc.)
          if (keys.includes('coordinates') || keys.includes('type') || keys.includes('crs')) {
            return false;
          }
          return true; // Include other objects
        }
        return false;
      })
      .sort((a, b) => {
        // Put id fields first
        if (a.toLowerCase().includes('id') && !b.toLowerCase().includes('id')) return -1;
        if (!a.toLowerCase().includes('id') && b.toLowerCase().includes('id')) return 1;
        return a.localeCompare(b);
      });
  };

  const formatCellValue = (value) => {
    if (value === null || value === undefined) return 'N/A';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'object') {
      if (Array.isArray(value)) return `[${value.length} items]`;
      return '[Object]';
    }
    return String(value);
  };

  const formatColumnName = (columnName) => {
    // Convert snake_case and camelCase to Title Case
    return columnName
      .replace(/_/g, ' ')
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, str => str.toUpperCase())
      .trim();
  };

  if (!data || data.length === 0) {
    return (
      <div className={`poi-table-container ${className}`}>
        <div className="no-data">
          <p>No POI data found</p>
        </div>
      </div>
    );
  }

  const columns = getColumns();

  return (
    <div className={`poi-table-container ${className}`}>
      <div style={{ overflowX: 'auto' }}>
        <Table striped hover bordered>
          <TableHeader>
            <TableRow>
              {columns.map(column => (
                <TableHeaderCell key={column}>
                  {formatColumnName(column)}
                </TableHeaderCell>
              ))}
              <TableHeaderCell>Actions</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((record, index) => {
              // Get record ID - try multiple possible field names
              const recordId = poiRecordKey(record, index);
              
              return (
                <TableRow key={recordId} className="poi-record-row">
                  {columns.map(column => (
                    <TableCell key={column} className={`record-${column.toLowerCase().replace(/_/g, '-')}`}>
                      {formatCellValue(record[column])}
                    </TableCell>
                  ))}
                  <TableCell className="record-actions">
                    {getActionButtons(record)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default PoiTable;
