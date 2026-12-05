import React from 'react';
import { useTranslation } from 'react-i18next';
import { getCategoryDisplayName } from '../../utils/categoryLabel';
import { 
  Table, 
  TableHeader, 
  TableBody, 
  TableRow, 
  TableHeaderCell, 
  TableCell, 
  ActionButtons 
} from '../shared/TableComponents';

const ConfigurationTable = ({
  configurations,
  groupByCategory,
  showDuplicates,
  getDuplicateValues,
  sortField,
  sortDirection,
  onSort,
  onEdit,
  onDelete,
  onOpenPoiData,
  showCategory = false,
  className = ''
}) => {
  const { t } = useTranslation();
  const getActionButtons = (config) => {
    const actions = [
      {
        label: '📊 Data',
        title: 'Manage POI data',
        variant: 'info',
        onClick: () => onOpenPoiData(config.tableName)
      },
      {
        label: '✏️ Edit',
        title: 'Edit configuration',
        variant: 'secondary',
        onClick: () => onEdit(config)
      },
      {
        label: '🗑️ Delete',
        title: 'Delete configuration',
        variant: 'danger',
        onClick: () => onDelete(config.id)
      }
    ];

    return <ActionButtons actions={actions} />;
  };

  const renderTypeValues = (config) => {
    if (!config.typeValues || config.typeValues.length === 0) {
      return 'N/A';
    }

    return (
      <div className="type-values-list">
        {config.typeValues.map((value, index) => {
          const duplicateValues = getDuplicateValues(config);
          const isDuplicate = showDuplicates && duplicateValues.includes(value);
          return (
            <span 
              key={index} 
              className={`type-value-tag ${isDuplicate ? 'duplicate' : ''}`}
              title={isDuplicate ? 'Duplicate value in this category' : ''}
            >
              {value}
            </span>
          );
        })}
      </div>
    );
  };

  const renderImage = (config) => {
    // Polygons don't have icons
    if (config.geomType === 'Polygon') {
      return <span className="no-image" style={{ fontStyle: 'italic', color: '#666' }}>N/A (Polygon)</span>;
    }
    
    // Use iconUrl if available, otherwise fall back to image
    const imageSrc = config.iconUrl || config.image;
    
    if (!imageSrc) {
      return <span className="no-image">No Image</span>;
    }

    return (
      <img 
        src={imageSrc} 
        alt={config.tableName} 
        className="config-image-small"
        onError={(e) => {
          e.target.style.display = 'none';
          e.target.nextSibling.style.display = 'inline';
        }}
      />
    );
  };

  const renderTable = (configs, showCategory = false) => {
    return (
    <Table striped hover bordered>
      <TableHeader>
        <TableRow>
          <TableHeaderCell 
            sortable
            sortDirection={sortField === 'tableName' ? sortDirection : null}
            onSort={() => onSort('tableName')}
          >
            Name / table
          </TableHeaderCell>
          <TableHeaderCell 
            sortable
            sortDirection={sortField === 'typeColumn' ? sortDirection : null}
            onSort={() => onSort('typeColumn')}
          >
            Type Column
          </TableHeaderCell>
          <TableHeaderCell 
            sortable
            sortDirection={sortField === 'geomType' ? sortDirection : null}
            onSort={() => onSort('geomType')}
          >
            Geometry Type
          </TableHeaderCell>
          {showCategory && (
            <TableHeaderCell 
              sortable
              sortDirection={sortField === 'category' ? sortDirection : null}
              onSort={() => onSort('category')}
            >
              Category
            </TableHeaderCell>
          )}
          <TableHeaderCell>Columns</TableHeaderCell>
          <TableHeaderCell>Type Values</TableHeaderCell>
          <TableHeaderCell title="Shown on client map">Show to client</TableHeaderCell>
          <TableHeaderCell title="When unchecked, counts are excluded from summary totals (map and coverage still work)">Include in totals</TableHeaderCell>
          <TableHeaderCell
            sortable
            sortDirection={sortField === 'isInformationOnly' ? sortDirection : null}
            onSort={() => onSort('isInformationOnly')}
            title="Shown on map/details but excluded from location score (isInformationOnly)"
            style={{ background: '#fffbeb', fontWeight: 700 }}
          >
            Information only
          </TableHeaderCell>
          <TableHeaderCell title="Polygon: count only if it contains the searched location">Only when contains location</TableHeaderCell>
          <TableHeaderCell title="Polygon: radius in metres for coverage % (e.g. 500)">Analysis radius (m)</TableHeaderCell>
          <TableHeaderCell title="Shown when searched location is inside polygon">Note (inside)</TableHeaderCell>
          <TableHeaderCell title="Shown when searched location is outside polygon">Note (outside)</TableHeaderCell>
          <TableHeaderCell>Image</TableHeaderCell>
          <TableHeaderCell>Actions</TableHeaderCell>
        </TableRow>
      </TableHeader>
      <TableBody>
        {configs.map(config => (
          <TableRow key={config.id} className="configuration-row">
            <TableCell className="table-name">
              {(() => {
                const friendly = String(config.userFriendlyName ?? config.UserFriendlyName ?? '').trim();
                const tn = config.tableName;
                return friendly ? (
                  <>
                    <div style={{ fontWeight: 600, color: '#0f172a' }}>{friendly}</div>
                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 4, fontFamily: 'ui-monospace, monospace' }}>{tn}</div>
                  </>
                ) : (
                  <strong>{tn}</strong>
                );
              })()}
            </TableCell>
            <TableCell className="type-column">
              {config.typeColumn}
            </TableCell>
            <TableCell className="geom-type">
              <span className={`geom-badge ${config.geomType.toLowerCase()}`}>
                {config.geomType}
              </span>
            </TableCell>
            {showCategory && (
              <TableCell className="category">
                {getCategoryDisplayName(
                  {
                    categoryId: config.categoryId ?? config.CategoryId,
                    categoryName: config.category || config.Category?.Name || 'Uncategorized',
                  },
                  t
                )}
              </TableCell>
            )}
            <TableCell className="columns">
              <div className="columns-info">
                <div className="column-names">
                  <strong>Names:</strong> {config.columnNames?.join(', ') || 'N/A'}
                </div>
                <div className="column-display-names">
                  <strong>Display:</strong> {config.columnDisplayNames?.join(', ') || 'N/A'}
                </div>
              </div>
            </TableCell>
            <TableCell className="type-values">
              {renderTypeValues(config)}
            </TableCell>
            <TableCell className="show-to-client">
              {config.showToClient !== false ? (
                <span style={{ color: 'var(--bs-success)', fontWeight: 600 }}>✓ Yes</span>
              ) : (
                <span style={{ color: '#6c757d' }}>No</span>
              )}
            </TableCell>
            <TableCell className="include-in-totals">
              {config.includeInTotals !== false ? (
                <span style={{ color: 'var(--bs-success)', fontWeight: 600 }}>✓ Yes</span>
              ) : (
                <span style={{ color: '#6c757d' }}>No</span>
              )}
            </TableCell>
            <TableCell className="information-only" title="isInformationOnly — no effect on location score">
              {config.isInformationOnly === true || config.IsInformationOnly === true ? (
                <span style={{ color: '#b45309', fontWeight: 700 }}>✓ Yes</span>
              ) : (
                <span style={{ color: '#6c757d' }}>No</span>
              )}
            </TableCell>
            <TableCell className="only-contains-location">
              {config.geomType === 'Polygon' ? (
                config.onlyCountWhenContainsLocation ? (
                  <span style={{ color: 'var(--bs-success)', fontWeight: 600 }}>✓ Yes</span>
                ) : (
                  <span style={{ color: '#6c757d' }}>No</span>
                )
              ) : (
                <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>
              )}
            </TableCell>
            <TableCell className="analysis-radius">
              {config.geomType === 'Polygon' ? (
                config.analysisRadiusMeters != null && config.analysisRadiusMeters !== '' ? (
                  <span>{config.analysisRadiusMeters} m</span>
                ) : (
                  <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>
                )
              ) : (
                <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>
              )}
            </TableCell>
            <TableCell className="note-inside">
              {config.geomType === 'Polygon'
                ? ((config.noteWhenContainsLocation ?? config.NoteWhenContainsLocation) || <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>)
                : <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>}
            </TableCell>
            <TableCell className="note-outside">
              {config.geomType === 'Polygon'
                ? ((config.noteWhenNotContainsLocation ?? config.NoteWhenNotContainsLocation) || <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>)
                : <span style={{ color: '#adb5bd', fontStyle: 'italic' }}>—</span>}
            </TableCell>
            <TableCell className="image-cell">
              {renderImage(config)}
            </TableCell>
            <TableCell className="actions">
              {getActionButtons(config)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    );
  };

  if (groupByCategory) {
    // Group configurations by category
    const grouped = {};
    configurations.forEach(config => {
      const category = config.category || config.Category?.Name || 'Uncategorized';
      if (!grouped[category]) {
        grouped[category] = [];
      }
      grouped[category].push(config);
    });

    return (
      <div className={`configuration-table-container ${className}`}>
        {Object.entries(grouped).map(([category, configs]) => (
          <div key={category} className="category-group">
            <div className="category-header">
              <h3>
                {getCategoryDisplayName(
                  {
                    categoryId: configs[0]?.categoryId ?? configs[0]?.CategoryId,
                    categoryName: category,
                  },
                  t
                )}{' '}
                ({configs.length} configurations)
              </h3>
            </div>
            {renderTable(configs, false)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={`configuration-table-container ${className}`}>
      {renderTable(configurations, showCategory)}
    </div>
  );
};

export default ConfigurationTable;
