import React, { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ZAGREB_SKB_TRANSPORT_ORDER,
  ZAGREB_SKB_TRANSPORT_I18N_KEYS,
  ZAGREB_SKB_TIME_SLOT_VALUES,
  ZAGREB_SKB_TIME_SLOTS,
} from './map/MapConstants';
import { formatSkbDbCell } from '../utils/wmsSkbFormat';
import { fetchSkbNoiseForLocation } from '../utils/wmsSkbFetch';

/**
 * Strategijska karta buke (WMS) — dohvat iz panela detalja; tablica razine u dB.
 */
export default function SkbNoiseSection({
  info,
  selectedLocation,
  onSkbResult,
  variant = 'card',
}) {
  const { t, i18n } = useTranslation();
  const [timeSlot, setTimeSlot] = useState('Lday');

  const handleFetch = useCallback(async () => {
    if (!selectedLocation || !onSkbResult) return;
    const lat = selectedLocation.lat;
    const lon = selectedLocation.lon;
    onSkbResult({
      lat,
      lng: lon,
      loading: true,
      error: null,
      byTransport: null,
      noiseRazinaDb: null,
      timeSlot,
    });
    try {
      const data = await fetchSkbNoiseForLocation(lat, lon, timeSlot);
      onSkbResult(data);
    } catch (e) {
      let msg = e?.message || String(e);
      if (msg === 'MISSING_MAP_OR_LOCATION' || msg === 'INVALID_COORDINATES') {
        msg = t('details.skbNeedsMap');
      }
      onSkbResult({
        lat,
        lng: lon,
        loading: false,
        error: msg,
        byTransport: null,
        noiseRazinaDb: null,
        timeSlot,
      });
    }
  }, [selectedLocation, onSkbResult, timeSlot, t]);

  const wrapperStyle =
    variant === 'embedded'
      ? {
          borderTop: '1px solid #e5e7eb',
          padding: '12px 16px',
          background: '#fafafa',
        }
      : {
          backgroundColor: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          margin: '16px 0',
          padding: '12px 16px',
        };

  const latDisplay = info?.lat ?? selectedLocation?.lat;
  const lngDisplay = info?.lng ?? selectedLocation?.lon;

  return (
    <div style={wrapperStyle}>
      <h3 style={{ margin: '0 0 8px 0', fontSize: '0.9375rem', fontWeight: 600, color: '#111827' }}>
        {t('map.noiseSectionTitle')}
      </h3>
      <p style={{ margin: '0 0 10px 0', fontSize: '0.75rem', color: '#6b7280' }}>
        {t('details.skbIntro')}
      </p>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '10px',
          marginBottom: 12,
        }}
      >
        <label style={{ fontSize: '0.75rem', color: '#4b5563', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>{t('details.skbTimeSlotLabel')}</span>
          <select
            value={timeSlot}
            onChange={(e) => setTimeSlot(e.target.value)}
            style={{
              fontSize: '0.8125rem',
              padding: '4px 8px',
              borderRadius: 6,
              border: '1px solid #d1d5db',
            }}
          >
            {ZAGREB_SKB_TIME_SLOTS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void handleFetch()}
          disabled={!selectedLocation || info?.loading}
          style={{
            fontSize: '0.8125rem',
            fontWeight: 600,
            padding: '6px 12px',
            borderRadius: 6,
            border: 'none',
            cursor: !selectedLocation || info?.loading ? 'default' : 'pointer',
            backgroundColor: !selectedLocation || info?.loading ? '#e5e7eb' : '#0f766e',
            color: !selectedLocation || info?.loading ? '#9ca3af' : '#fff',
          }}
        >
          {info?.loading ? t('map.wmsLoading') : t('details.skbFetchButton')}
        </button>
      </div>
      <p style={{ margin: '0 0 10px 0', fontSize: '0.75rem', color: '#6b7280' }}>
        {t('map.noiseRazinaSubtitle')}
        {latDisplay != null && lngDisplay != null
          ? ` · ${Number(latDisplay).toFixed(5)}, ${Number(lngDisplay).toFixed(5)}`
          : ''}
      </p>
      {info?.loading && (
        <div style={{ fontSize: '0.875rem', color: '#6b7280' }}>{t('map.wmsLoading')}</div>
      )}
      {!info?.loading && info?.error && (
        <div style={{ fontSize: '0.875rem', color: '#b91c1c' }}>
          {t('map.wmsError')}: {info.error}
        </div>
      )}
      {!info?.loading && !info?.error && info?.noiseRazinaDb && (
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '0.8125rem',
            marginTop: 4,
          }}
        >
          <thead>
            <tr>
              <th
                style={{
                  textAlign: 'left',
                  padding: '6px 8px',
                  borderBottom: '1px solid #e5e7eb',
                  color: '#6b7280',
                  fontWeight: 600,
                }}
              />
              {ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => (
                <th
                  key={ts}
                  style={{
                    textAlign: 'right',
                    padding: '6px 8px',
                    borderBottom: '1px solid #e5e7eb',
                    color: ts === (info.timeSlot || '') ? '#111827' : '#6b7280',
                    fontWeight: ts === (info.timeSlot || '') ? 700 : 600,
                  }}
                >
                  {ts}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ZAGREB_SKB_TRANSPORT_ORDER.map((key) => (
              <tr key={key}>
                <td
                  style={{
                    padding: '6px 8px',
                    fontWeight: 600,
                    color: '#374151',
                    borderBottom: '1px solid #f3f4f6',
                  }}
                >
                  {t(ZAGREB_SKB_TRANSPORT_I18N_KEYS[key], key)}
                </td>
                {ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => {
                  const v = info.noiseRazinaDb[key]?.[ts];
                  return (
                    <td
                      key={ts}
                      style={{
                        textAlign: 'right',
                        padding: '6px 8px',
                        color: '#1f2937',
                        borderBottom: '1px solid #f3f4f6',
                      }}
                    >
                      {formatSkbDbCell(v, i18n.language)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p style={{ margin: '12px 0 0', fontSize: '0.65rem', color: '#9ca3af' }}>{t('map.wmsAttribution')}</p>
    </div>
  );
}
