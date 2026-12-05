import React from 'react';
import { useTranslation } from 'react-i18next';
import './ShowControlsButton.css';

const ShowControlsButton = ({ onShowControls }) => {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      onClick={onShowControls}
      className="show-controls-btn"
      title={t('map.optionsPanel')}
      aria-label={t('map.optionsPanel')}
    >
      <svg
        className="show-controls-btn-icon"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <polygon points="12 2 2 7 12 12 22 7 12 2" />
        <polyline points="2 17 12 22 22 17" />
        <polyline points="2 12 12 17 22 12" />
      </svg>
      <span className="show-controls-btn-text">{t('map.optionsPanel')}</span>
    </button>
  );
};

export default ShowControlsButton;
