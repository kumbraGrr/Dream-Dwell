import React from 'react';
import { mapStyles } from './MapStyles';
import ToggleSwitch from './ToggleSwitch';
import { useTranslation } from 'react-i18next';

const ContourTogglePanel = ({ 
  showPedestrianContours, 
  showCarContours, 
  onPedestrianToggle, 
  onCarToggle 
}) => {
  const { t } = useTranslation();

  return (
    <div style={{
    marginBottom: '20px',
    marginLeft: '20px',
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    padding: '15px',
    borderRadius: '8px',
    boxShadow: '0 2px 10px rgba(0,0,0,0.1)',
    fontSize: '14px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    zIndex: 500,
    minWidth: '200px'
  }}>
    <h6 style={{ margin: '0 0 15px 0', color: '#2c3e50', fontWeight: '600' }}>
      🎛️ {t('map.contourControls')}
    </h6>
    
    {/* Pedestrian Toggle */}
    <ToggleSwitch
      label={`🚶‍♂️ ${t('map.walking')}`}
      checked={showPedestrianContours}
      onChange={onPedestrianToggle}
      activeColor="#228B22"
      style={{ marginBottom: '10px' }}
    />
    
    {/* Car Toggle */}
    <ToggleSwitch
      label={`🚗 ${t('map.driving')}`}
      checked={showCarContours}
      onChange={onCarToggle}
      activeColor="#DC143C"
    />
  </div>
  );
};

export default ContourTogglePanel;
