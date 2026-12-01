import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import './PoiDataManager.css';
import { poiRecordKey as recordKey } from '../utils/poiRecordKey';

// Import shared components
import { SuccessAlert, ErrorAlert, LoadingAlert } from './shared/AlertComponents';
import { FormModal, FormInput, FormSelect, FormButton, FormActions } from './shared/FormComponents';
import { Pagination } from './shared/TableComponents';

// Import POI-specific components
import PoiFilters from './poi/PoiFilters';
import PoiTable from './poi/PoiTable';
import PoiMapSection from './poi/PoiMapSection';

/**
 * PoiDataManager Component
 * Manages POI data from database tables with CRUD operations and map visualization
 */
const PoiDataManager = ({ onClose, selectedTable }) => {
  // State management
  const [poiData, setPoiData] = useState([]);
  const [filteredData, setFilteredData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [availableTables, setAvailableTables] = useState([]);
  
  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalRecords, setTotalRecords] = useState(0);
  
  // Filter and search states
  const [searchTerm, setSearchTerm] = useState('');
  
  // Form states
  const [showForm, setShowForm] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [formData, setFormData] = useState({});
  
  // Map integration states
  const [selectedRecords, setSelectedRecords] = useState([]);
  const [mapMarkers, setMapMarkers] = useState([]);
  
  // Boolean column filters
  const [validatedFilter, setValidatedFilter] = useState('all');
  const [validFilter, setValidFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  
  /* Tipkanje ne smije udarati bazu na svaki znak. 350 ms je dovoljno da se
     riječ dovrši, a dovoljno kratko da se ne čini zaglavljeno. */
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 350);
    return () => clearTimeout(t);
  }, [searchTerm]);

  /* Filtar koji ide SERVERU. `isValid` namjerno nije ovdje: računa ga backend
     tek nakon upita (ispravnost geometrije), pa ne može u SQL. */
  const serverFilters = useMemo(() => ({
    fclass: classFilter === 'all' ? null : classFilter,
    search: debouncedSearch || null,
    validated: validatedFilter === 'all' ? null : validatedFilter === 'validated',
  }), [classFilter, debouncedSearch, validatedFilter]);

  // Service instance
  const configService = useMemo(() => new ConfigurationManagerService(), []);

  /**
   * Load available tables from the API
   */
  const loadAvailableTables = useCallback(async () => {
    try {
      const tables = await configService.getAvailableTables();
      setAvailableTables(tables);
    } catch (err) {
      // Error loading available tables
    }
  }, [configService]);

  /**
   * Load POI data from the API
   */
  const loadPoiData = useCallback(async () => {
    if (!selectedTable) return;

    setLoading(true);
    setError(null);

    try {
      const offset = (currentPage - 1) * pageSize;
      /* Filtar ide s upitom, a ukupan broj se PITA umjesto da se pogađa.
         Dva zahtjeva idu usporedno — broj ne smije odgađati prikaz tablice. */
      const [data, total] = await Promise.all([
        configService.getPoiData(selectedTable, pageSize + 1, offset, serverFilters),
        configService.getPoiDataCount(selectedTable, serverFilters),
      ]);

      console.log('POI Data loaded:', data);
      console.log('Data length:', data?.length);
      console.log('First record:', data?.[0]);

      if (Array.isArray(data)) {
        const hasNextPage = data.length > pageSize;
        // Store only up to pageSize records
        setPoiData(hasNextPage ? data.slice(0, pageSize) : data);
        /* Stvaran broj kad ga server da; inače staro, procijenjeno ponašanje —
           nepoznat broj nije nula. */
        if (total != null) {
          setTotalRecords(total);
        } else if (hasNextPage) {
          setTotalRecords(offset + pageSize + 1);
        } else {
          setTotalRecords(offset + data.length);
        }
      } else {
        setPoiData([]);
        setTotalRecords(0);
      }
    } catch (err) {
      const msg = err?.message ?? '';
      if (msg.includes('Failed to fetch') || msg.includes('ERR_CONNECTION_REFUSED')) {
        setError('Backend server is not running. Please start the backend API server on port 5212.');
      } else if (msg.includes('does not exist')) {
        setError(`Table Error: ${msg}`);
        // Load available tables to show alternatives
        loadAvailableTables();
      } else {
        setError(`Failed to load POI data: ${msg}`);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedTable, currentPage, pageSize, configService, loadAvailableTables, serverFilters]);

  /**
   * Process and filter data
   */
  const processData = useCallback(() => {
    let processed = [...poiData];

    /* Pretraga, vrsta i `validated` filtriraju se U BAZI (v. `serverFilters`).
       Ovdje su nekad stajale sve tri i radile nad VEĆ DOHVAĆENOM stranicom —
       nad `POI_fresh` sa stotinama tisuća redaka i stranicom od 2000 to je
       značilo da filtar gotovo nikad ništa ne nađe, jer traženi redci nisu na
       toj stranici. Korisniku je to izgledalo kao filtar koji ne radi. */

    /* `isValid` OSTAJE ovdje: backend ga izvodi tek nakon upita, iz WKT-a
       geometrije (`ProcessPoiData`), pa ne postoji kao stupac nad kojim bi SQL
       mogao filtrirati. Posljedica je da ovaj jedan filtar i dalje gleda samo
       tekuću stranicu — i to je točno ono što prikazuje. */
    if (validFilter !== 'all') {
      processed = processed.filter(record => {
        if (validFilter === 'valid') return record.isValid === true;
        if (validFilter === 'invalid') return record.isValid === false;
        if (validFilter === 'unknown') return record.isValid === null;
        return true;
      });
    }

    /* Poredak dolazi iz baze (`ORDER BY` po primarnom ključu). Ovdje se više
       NE sortira: stara usporedba je čitala `a.id`, a tablice uvezene kroz
       ogr2ogr — među njima i `POI_fresh` — imaju `id_0`. Obje su strane bile
       `undefined`, pa je usporedba za svaki par vraćala 1. To nije samo
       „ne sortira" nego nekonzistentan komparator, čiji je ishod po
       specifikaciji neodređen — redoslijed se znao mijenjati između prikaza. */

    setFilteredData(processed);
  }, [poiData, validFilter]);

  /* Promjena filtra mora vratiti na prvu stranicu. Bez toga filtar koji vrati
     40 redaka, dok je korisnik na 7. stranici, prikaže prazno — i izgleda kao
     da nije našao ništa. */
  useEffect(() => {
    setCurrentPage(1);
  }, [serverFilters]);

  /**
   * Handle record deletion
   */
  const handleDelete = async (recordId) => {
    if (!window.confirm('Are you sure you want to delete this record?')) {
      return;
    }
    
    try {
      setLoading(true);
      await configService.deletePoiRecord(selectedTable, recordId);
      setSuccess('Record deleted successfully');
      await loadPoiData(); // Reload data
    } catch (err) {
      setError(`Failed to delete record: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle record editing
   */
  const handleEdit = (record) => {
    setEditingRecord(record);
    
    // Filter out complex objects and only include simple data types for editing
    const editableData = {};
    Object.entries(record).forEach(([key, value]) => {
      // Skip system/read-only fields
      if (key === 'id' || key === 'id_0' || key === 'geom' || key === 'geom_wkt' || key === 'geometry_type' || 
          key === 'has_valid_coordinates' || key === 'coordinate_status' || 
          key === 'longitude' || key === 'latitude') {
        return;
      }
      
      // Only include simple data types that can be edited
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
        editableData[key] = value;
      }
    });
    
    setFormData(editableData);
    setShowForm(true);
  };

  /**
   * Handle form submission
   */
  const handleFormSubmit = async (e) => {
    e.preventDefault();
    
    try {
      if (editingRecord) {
        // Filter formData to only include simple data types and editable fields
        const filteredFormData = {};
        Object.entries(formData).forEach(([key, value]) => {
          // Skip only system/read-only fields, but allow editable fields like name, fclass, etc.
          if (key === 'id' || key === 'id_0' || key === 'geom' || key === 'geom_wkt' || key === 'geometry_type' || 
              key === 'has_valid_coordinates' || key === 'coordinate_status' || 
              key === 'longitude' || key === 'latitude') {
            return;
          }
          
          // Only include simple data types
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
            filteredFormData[key] = value;
          } else {
            // Skip complex fields
          }
        });
        
        await configService.updatePoiRecord(selectedTable, recordKey(editingRecord), filteredFormData);
        setSuccess('Record updated successfully');
      }
      
      setShowForm(false);
      setEditingRecord(null);
      setFormData({});
      try {
        await loadPoiData(); // Reload data
      } catch (reloadErr) {
        // Ignore reload errors — the update itself succeeded
      }
    } catch (err) {
      setError(`Failed to update record: ${err.message}`);
    }
  };

  /**
   * Convert POI records to map markers using backend-processed coordinates
   */
  const convertToMapMarkers = useCallback((records) => {
    const validRecords = records.filter(record => record.has_valid_coordinates === true);
    
    const markers = validRecords.map((record, index) => {
      // Determine marker color based on validation status
      // Priority: Valid (green) > Invalid (red) > Not validated (gray)
      let markerColor;
      
      
      // Check if record is not validated (validated = false or null/undefined)
      if (record.validated === false || record.validated === null || record.validated === undefined) {
        markerColor = '#808080'; // Gray for not validated
      } else if (record.isValid === true) {
        markerColor = '#28a745'; // Green for valid
      } else if (record.isValid === false) {
        markerColor = '#dc3545'; // Red for invalid
      } else {
        // Fallback to gray for any other case
        markerColor = '#808080'; // Gray for not validated
      }
      
      return {
        id: `poi-${recordKey(record) ?? index}`,
        longitude: record.longitude,
        latitude: record.latitude,
        name: record.name || record.fclass || `POI ${recordKey(record) ?? index}`,
        type: record.fclass || record.type || 'unknown',
        coordinateStatus: record.coordinate_status || 'valid',
        color: markerColor,
        validated: record.validated,
        isValid: record.isValid,
        popupContent: {
          recordId: recordKey(record),
          title: record.name || record.fclass || 'POI',
          content: `Type: ${record.fclass || record.type || 'N/A'}
ID: ${recordKey(record) ?? '—'}
Coordinates: ${record.longitude ? record.longitude.toFixed(6) : 'N/A'}, ${record.latitude ? record.latitude.toFixed(6) : 'N/A'}
Geometry Type: ${record.geometry_type || 'Unknown'}
Status: ${record.coordinate_status || 'valid'}${record.validated !== undefined ? `
Validated: ${record.validated ? 'Yes' : 'No'}` : ''}${record.validatedAt ? `
Validated At: ${new Date(record.validatedAt).toLocaleString()}` : ''}${record.isValid !== undefined ? `
Valid: ${record.isValid === null ? 'Unknown' : (record.isValid ? 'Yes' : 'No')}` : ''}${record.amenity ? `
Amenity: ${record.amenity}` : ''}`,
          actions: [
            {
              label: 'Edit',
              action: 'edit',
              icon: '✏️'
            },
            {
              label: 'Delete',
              action: 'delete',
              icon: '🗑️'
            },
            {
              label: 'Google Maps',
              action: 'google',
              icon: '🗺️'
            },
            ...(record.validated !== undefined ? [{
              label: record.validated ? 'Unvalidate' : 'Validate',
              action: 'validate',
              icon: record.validated ? '❌' : '✅'
            }] : []),
            ...(record.isValid !== undefined ? [{
              label: record.isValid === null ? 'Mark Valid' : (record.isValid ? 'Mark Invalid' : 'Mark Valid'),
              action: 'valid',
              icon: record.isValid === null ? '❓' : (record.isValid ? '❌' : '✅')
            }] : [])
          ],
          coordinates: {
            longitude: record.longitude,
            latitude: record.latitude
          },
          validated: record.validated,
          isValid: record.isValid
        }
      };
    });
    
    return markers;
  }, []);

  /**
   * Handle map visualization
   */
  const handleShowOnMap = (records) => {
    setSelectedRecords(records);
    const markers = convertToMapMarkers(records);
    setMapMarkers(markers);
  };

  /**
   * Handle Google Maps search
   */
  const handleGoogleMaps = (coordinates) => {
    if (coordinates && coordinates.longitude && coordinates.latitude) {
      const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${coordinates.latitude},${coordinates.longitude}`;
      window.open(googleMapsUrl, '_blank');
    }
  };

  /**
   * Handle POI validation toggle
   */
  const handleValidate = async (recordId, newValidatedStatus = null) => {
    try {
      setLoading(true);
      // Find the current record in the full unfiltered dataset
      const record = poiData.find(r => recordKey(r) === recordId);
      if (!record) {
        setError('Record not found');
        return;
      }

      // Use provided status or toggle the current status
      const validatedStatus = newValidatedStatus !== null ? newValidatedStatus : !record.validated;
      await configService.updatePoiRecord(selectedTable, recordId, { validated: validatedStatus });
      
      setSuccess(`Record ${validatedStatus ? 'validated' : 'unvalidated'} successfully`);
      await loadPoiData(); // Reload data to show updated status
    } catch (err) {
      setError(`Failed to update validation status: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle POI valid status cycle (null → true → false → null)
   */
  const handleValid = async (recordId, newValidStatus = null) => {
    try {
      setLoading(true);
      // Find the current record in the full unfiltered dataset
      const record = poiData.find(r => recordKey(r) === recordId);
      if (!record) {
        setError('Record not found');
        return;
      }

      let validStatus;
      let statusMessage;
      
      if (newValidStatus !== null) {
        // Direct value provided
        validStatus = newValidStatus;
        statusMessage = validStatus === null ? 'unknown' : (validStatus ? 'valid' : 'invalid');
      } else {
        // Cycle through the three states: null → true → false → null
        if (record.isValid === null) {
          validStatus = true;
          statusMessage = 'valid';
        } else if (record.isValid === true) {
          validStatus = false;
          statusMessage = 'invalid';
        } else {
          validStatus = null;
          statusMessage = 'unknown';
        }
      }

      await configService.updatePoiRecord(selectedTable, recordId, { isValid: validStatus });
      
      setSuccess(`Record marked as ${statusMessage} successfully`);
      await loadPoiData(); // Reload data to show updated status
    } catch (err) {
      setError(`Failed to update valid status: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Clear messages
   */
  const clearMessages = () => {
    setSuccess(null);
    setError(null);
  };

  /**
   * Clear all filters
   */
  const clearFilters = () => {
    setValidatedFilter('all');
    setValidFilter('all');
    setClassFilter('all');
    setSearchTerm('');
  };

  // Reset pagination when the selected table changes
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedTable]);

  // Load data when component mounts or dependencies change
  useEffect(() => {
    if (selectedTable) {
      loadPoiData();
    }
  }, [selectedTable, loadPoiData]);

  // Process data when data or filters change
  useEffect(() => {
    processData();
  }, [processData]);

  // Update map markers when filtered data changes
  useEffect(() => {
    if (filteredData && filteredData.length > 0) {
      const newMarkers = convertToMapMarkers(filteredData);
      setMapMarkers(newMarkers);
    } else {
      setMapMarkers([]);
    }
  }, [filteredData, convertToMapMarkers]);

  if (!selectedTable) {
    return (
      <div className="poi-data-manager">
        <div className="poi-data-header">
          <h3>POI Data Manager</h3>
          <p>Select a table from the Configuration Manager to view and manage its data.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="poi-data-manager">
      <div className="poi-data-header">
        <h3>POI Data Manager - {selectedTable}</h3>
        <p>Manage data from the {selectedTable} table</p>
        <button onClick={onClose} className="btn btn-secondary">
          ← Back to Configurations
        </button>
      </div>

      {/* Success/Error Messages */}
      {success && (
        <SuccessAlert message={success} onClose={clearMessages} />
      )}
      
      {error && (
        <ErrorAlert onClose={clearMessages}>
          <div>
            {error}
            {availableTables.length > 0 && (
              <div className="available-tables-info">
                <h5>Available Tables:</h5>
                <ul>
                  {availableTables.map((table, index) => (
                    <li key={index} className="table-suggestion">
                      {table}
                      {table === 'POI_point' && selectedTable === 'POI_polygon' && (
                        <span className="recommendation"> (Recommended for POI data)</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </ErrorAlert>
      )}

      {/* Controls */}
      <div className="poi-controls">
        <div className="search-controls">
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="page-size-select"
          >
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
            <option value={100}>100 per page</option>
          </select>
        </div>
        
        <div className="action-controls">
          <span className="map-info">
            🗺️ Map showing {mapMarkers.length} POI records
            {filteredData.length !== poiData.length && (
              <span className="filter-info"> (filtered from {poiData.length} total)</span>
            )}
          </span>
        </div>
      </div>

      {/* Main Content Layout - Side by Side */}
      <div className="poi-main-content">
        {/* Left Side - Table */}
        <div className="poi-table-section">
          {/* Filters */}
          <PoiFilters
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            validatedFilter={validatedFilter}
            onValidatedFilterChange={setValidatedFilter}
            validFilter={validFilter}
            onValidFilterChange={setValidFilter}
            classFilter={classFilter}
            onClassFilterChange={setClassFilter}
            onClearFilters={clearFilters}
          />

          {/* Data Table */}
          <div className="poi-data-table-container">
            {loading && <LoadingAlert message="Loading POI data..." />}
            
            {!loading && poiData.length === 0 && filteredData.length === 0 && (
              <div className="no-data">
                <p>No POI data found for table {selectedTable}</p>
                <p style={{ fontSize: '12px', color: '#666', marginTop: '10px' }}>
                  {error ? `Error: ${error}` : 'The table may be empty or the data structure may not match expected format.'}
                </p>
              </div>
            )}
            
            {!loading && poiData.length > 0 && filteredData.length === 0 && (
              <div className="no-data">
                <p>No data matches the current filters</p>
                <button onClick={clearFilters} className="btn btn-sm btn-outline" style={{ marginTop: '10px' }}>
                  Clear Filters
                </button>
              </div>
            )}
            
            {!loading && filteredData.length > 0 && (
              <PoiTable
                data={filteredData}
                onShowOnMap={handleShowOnMap}
                onEdit={handleEdit}
                onDelete={handleDelete}
              />
            )}
          </div>

          {/* Pagination */}
          {totalRecords > pageSize && (
            <Pagination
              currentPage={currentPage}
              totalPages={Math.ceil(totalRecords / pageSize)}
              onPageChange={setCurrentPage}
            />
          )}
        </div>

        {/* Right Side - Map */}
        <PoiMapSection
          mapMarkers={mapMarkers}
          selectedRecords={selectedRecords}
          filteredData={filteredData}
          poiData={poiData}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onValidate={handleValidate}
          onValid={handleValid}
          onGoogleMaps={handleGoogleMaps}
        />
      </div>

      {/* Edit Form Modal */}
      <FormModal
        isOpen={showForm}
        onClose={() => {
          setShowForm(false);
          setEditingRecord(null);
          setFormData({});
        }}
        title="Edit Record"
      >
        <form onSubmit={handleFormSubmit}>
          {Object.entries(formData).map(([key, value]) => {
            // Skip only system/read-only fields
            if (key === 'id' || key === 'id_0' || key === 'geom' || key === 'geom_wkt' || 
                key === 'geometry_type' || key === 'has_valid_coordinates' || 
                key === 'coordinate_status' || key === 'longitude' || key === 'latitude') {
              return null;
            }

            // Special handling for boolean fields (only if they exist)
            if (key === 'validated' && value !== undefined) {
              return (
                <FormSelect
                  key={key}
                  label="Validated:"
                  value={value ? 'validated' : 'not-validated'}
                  onChange={(e) => setFormData(prev => ({
                    ...prev,
                    [key]: e.target.value === 'validated'
                  }))}
                  options={[
                    { value: 'not-validated', label: '❌ Not Validated' },
                    { value: 'validated', label: '✅ Validated' }
                  ]}
                />
              );
            }

            if (key === 'isValid' && value !== undefined) {
              return (
                <FormSelect
                  key={key}
                  label="Valid:"
                  value={value === null ? 'unknown' : (value ? 'valid' : 'invalid')}
                  onChange={(e) => {
                    let newValue;
                    if (e.target.value === 'valid') newValue = true;
                    else if (e.target.value === 'invalid') newValue = false;
                    else newValue = null;
                    setFormData(prev => ({
                      ...prev,
                      [key]: newValue
                    }));
                  }}
                  options={[
                    { value: 'unknown', label: '❓ Unknown' },
                    { value: 'valid', label: '✅ Valid' },
                    { value: 'invalid', label: '❌ Invalid' }
                  ]}
                />
              );
            }

            // Default text input for other fields
            return (
              <FormInput
                key={key}
                label={`${key}:`}
                type="text"
                value={value || ''}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  [key]: e.target.value
                }))}
              />
            );
          })}
          
          <FormActions>
            <FormButton type="submit" variant="primary">
              Update Record
            </FormButton>
            <FormButton 
              type="button" 
              variant="secondary"
              onClick={() => {
                setShowForm(false);
                setEditingRecord(null);
                setFormData({});
              }}
            >
              Cancel
            </FormButton>
          </FormActions>
        </form>
      </FormModal>
    </div>
  );
};

export default PoiDataManager;
