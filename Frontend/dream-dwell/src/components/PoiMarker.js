import React, { useState } from 'react';
import { Popup, Marker } from 'react-map-gl/maplibre';
import PoiPopup from './PoiPopup';

/**
 * Custom POI Marker Component
 * Displays POI markers with custom popup that includes edit/delete actions
 */
const PoiMarker = ({ longitude, latitude, color = '#007bff', popupContent, onEdit, onDelete, onGoogleMaps, onValidate, onValid }) => {
  const [showPopup, setShowPopup] = useState(false);

  const handleMarkerClick = () => {
    setShowPopup(true);
  };

  const handleClosePopup = () => {
    setShowPopup(false);
  };

  const handleEdit = () => {
    if (onEdit && popupContent.recordId) {
      onEdit(popupContent.recordId);
    }
    setShowPopup(false);
  };

  const handleDelete = () => {
    if (onDelete && popupContent.recordId) {
      onDelete(popupContent.recordId);
    }
    setShowPopup(false);
  };

  return (
    <>
      {/* Marker */}
      <Marker
        longitude={longitude}
        latitude={latitude}
        anchor="center"
        onClick={handleMarkerClick}
      >
        <div
          style={{
            width: '20px',
            height: '20px',
            borderRadius: '50%',
            background: color,
            border: '2px solid white',
            boxShadow: '0 2px 4px rgba(0,0,0,0.3)',
            cursor: 'pointer',
            transition: 'all 0.2s ease'
          }}
          onMouseEnter={(e) => {
            e.target.style.transform = 'scale(1.3)';
          }}
          onMouseLeave={(e) => {
            e.target.style.transform = 'scale(1)';
          }}
        />
      </Marker>

      {/* Popup */}
      {showPopup && (
        <Popup
          longitude={longitude}
          latitude={latitude}
          anchor="bottom"
          offset={[0, -10]}
          closeButton={false}
          closeOnClick={false}
          onClose={handleClosePopup}
        >
          <PoiPopup
            popupContent={popupContent}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onClose={handleClosePopup}
            onGoogleMaps={onGoogleMaps}
            onValidate={onValidate}
            onValid={onValid}
          />
        </Popup>
      )}
    </>
  );
};

export default PoiMarker;
