import React from 'react';
import { CONTOUR_COLORS } from './MapConstants';
import { mapStyles } from './MapStyles';
import { useTranslation } from 'react-i18next';

const swatch = (color) => ({
  width: '11px',
  height: '11px',
  backgroundColor: color,
  borderRadius: '3px',
  border: '1px solid rgba(15, 23, 42, 0.12)',
  flexShrink: 0,
});

const groupTitle = {
  fontWeight: 600,
  color: '#334155',
  marginBottom: '5px',
  fontSize: '11.5px',
};

const rowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '7px',
  marginBottom: '3px',
};

const labelStyle = { fontSize: '11px', color: '#64748b', fontWeight: 500 };

const ContourLegend = ({ showPedestrianContours, showCarContours }) => {
  const { t } = useTranslation();

  return (
    <div style={mapStyles.controlSection}>
      <h6 style={mapStyles.sectionTitle}>{t('map.legendTitle')}</h6>
      <div style={{ display: 'flex', gap: '16px' }}>
        {showPedestrianContours && (
          <div>
            <div style={groupTitle}>{t('map.walking')}</div>
            {[5, 10, 15, 30].map((time) => (
              <div key={time} style={rowStyle}>
                <div style={swatch(CONTOUR_COLORS.pedestrian[time])} />
                <span style={labelStyle}>{time} min</span>
              </div>
            ))}
          </div>
        )}
        {showCarContours && (
          <div>
            <div style={groupTitle}>{t('map.driving')}</div>
            {[5, 10, 15].map((time) => (
              <div key={time} style={rowStyle}>
                <div style={swatch(CONTOUR_COLORS.car[time])} />
                <span style={labelStyle}>{time} min</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ContourLegend;
