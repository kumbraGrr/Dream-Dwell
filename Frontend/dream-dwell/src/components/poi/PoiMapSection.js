import React from 'react';
import Map from 'react-map-gl/maplibre';
import PoiMarker from '../PoiMarker';
import maplibre from 'maplibre-gl';
import * as maplibregl from 'maplibre-gl';

const PoiMapSection = ({
  mapMarkers,
  selectedRecords,
  filteredData,
  poiData,
  onEdit,
  onDelete,
  onValidate,
  onValid,
  onGoogleMaps,
  className = ''
}) => {
  const mapRef = React.useRef(null);

  const handleMapLoad = (event) => {
    const map = event.target;
    
    // Fit map to show all markers
    if (mapMarkers.length > 0) {
      const coordinates = mapMarkers.map(marker => [marker.longitude, marker.latitude]);
      
      if (coordinates.length > 0) {
        try {
          const bounds = coordinates.reduce((bounds, coord) => {
            return bounds.extend(coord);
          }, new maplibregl.LngLatBounds(coordinates[0], coordinates[0]));
          
          map.fitBounds(bounds, { padding: 50 });
        } catch (error) {
          // Error fitting bounds
        }
      }
    }
  };

  return (
    <div className={`poi-map-section ${className}`}>
      <div className="map-header">
        <h4>🗺️ POI Map Visualization</h4>
        <p>Showing {mapMarkers.length} POI record(s) on the map
          {filteredData.length !== poiData.length && (
            <span> (filtered from {poiData.length} total)</span>
          )}
        </p>
        <div className="map-legend">
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#28a745' }}></span>
            Valid
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#dc3545' }}></span>
            Invalid
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#808080' }}></span>
            Not Validated
          </span>
        </div>
      </div>
      
      <div className="map-container">
        <Map
          ref={mapRef}
          mapLib={maplibre}
          initialViewState={{
            longitude: 15.9819,
            latitude: 45.8150,
            zoom: 12
          }}
          style={{ width: '100%', height: '100%' }}
          mapStyle="https://tiles.stadiamaps.com/styles/osm_bright/style.json"
          onLoad={handleMapLoad}
        >
          {/* Render POI markers */}
          {mapMarkers.map((marker, index) => {
            return (
              <PoiMarker
                key={`poi-${marker.id || index}`}
                longitude={marker.longitude}
                latitude={marker.latitude}
                color={marker.color}
                popupContent={marker.popupContent}
                onEdit={(recordId) => {
                  const record = selectedRecords.find(r => r.id === recordId);
                  if (record) {
                    onEdit(record);
                  }
                }}
                onDelete={(recordId) => {
                  // Confirm deletion
                  if (window.confirm('Are you sure you want to delete this POI record?')) {
                    onDelete(recordId);
                  }
                }}
                onValidate={(recordId, newValidatedStatus) => {
                  onValidate(recordId, newValidatedStatus);
                }}
                onValid={(recordId, newValidStatus) => {
                  onValid(recordId, newValidStatus);
                }}
                onGoogleMaps={(recordId) => {
                  const record = selectedRecords.find(r => r.id === recordId);
                  if (record && record.longitude && record.latitude) {
                    onGoogleMaps({ longitude: record.longitude, latitude: record.latitude });
                  }
                }}
              />
            );
          })}
        </Map>
      </div>
    </div>
  );
};

export default PoiMapSection;
