import React from 'react';

/**
 * Custom POI Popup Component
 * Displays POI information with action buttons (Edit/Delete)
 */
const PoiPopup = ({ popupContent, onEdit, onDelete, onClose, onGoogleMaps, onValidate, onValid }) => {
  if (!popupContent) return null;

  const handleAction = (action, recordId) => {
    switch (action) {
      case 'edit':
        onEdit(recordId);
        break;
      case 'delete':
        onDelete(recordId);
        break;
      case 'google':
        onGoogleMaps(popupContent.recordId);
        break;
      case 'validate':
        onValidate(recordId);
        break;
      case 'valid':
        onValid(recordId);
        break;
      default:
        break;
    }
  };

  return (
    <div className="poi-popup">
      <div className="poi-popup-header">
        <h4>{popupContent.title}</h4>
        <button 
          className="poi-popup-close" 
          onClick={onClose}
          title="Close"
        >
          ×
        </button>
      </div>
      
      <div className="poi-popup-content">
        <pre>{popupContent.content}</pre>
        
        {/* Quick Edit Dropdowns */}
        <div className="poi-popup-quick-edit">
          <div className="quick-edit-group">
            <label htmlFor="popup-validated">Validated:</label>
            <select 
              id="popup-validated"
              value={popupContent.validated ? 'validated' : 'not-validated'}
              onChange={(e) => {
                const newValidated = e.target.value === 'validated';
                onValidate(popupContent.recordId, newValidated);
              }}
              className="quick-edit-dropdown"
            >
              <option value="not-validated">❌ Not Validated</option>
              <option value="validated">✅ Validated</option>
            </select>
          </div>
          
          <div className="quick-edit-group">
            <label htmlFor="popup-valid">Valid:</label>
            <select 
              id="popup-valid"
              value={popupContent.isValid === null ? 'unknown' : (popupContent.isValid ? 'valid' : 'invalid')}
              onChange={(e) => {
                let newValid;
                if (e.target.value === 'valid') newValid = true;
                else if (e.target.value === 'invalid') newValid = false;
                else newValid = null;
                onValid(popupContent.recordId, newValid);
              }}
              className="quick-edit-dropdown"
            >
              <option value="unknown">❓ Unknown</option>
              <option value="valid">✅ Valid</option>
              <option value="invalid">❌ Invalid</option>
            </select>
          </div>
        </div>
      </div>
      
      {popupContent.actions && popupContent.actions.length > 0 && (
        <div className="poi-popup-actions">
          {popupContent.actions.map((action, index) => (
            <button
              key={index}
              className={`poi-popup-action poi-popup-action-${action.action}`}
              onClick={() => handleAction(action.action, popupContent.recordId)}
              title={action.label}
            >
              <span className="poi-popup-action-icon">{action.icon}</span>
              <span className="poi-popup-action-label">{action.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default PoiPopup;
