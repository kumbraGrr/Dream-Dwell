import React from 'react';
import { BASEMAP_OPTIONS } from './MapConstants';
import { mapStyles } from './MapStyles';
import ContourLegend from './ContourLegend';
import { useTranslation } from 'react-i18next';

/** Strip the legacy emoji prefix from a basemap label ("🛰️ Satellite" → "Satellite"). */
const cleanLabel = (label) => String(label || '').replace(/^[^\p{L}\p{N}]+\s*/u, '');

const ControlPanel = ({
  selectedBasemap,
  onBasemapChange,
  onToggleControls,
  hasActiveContours,
  hasContours,
  showPedestrianContours,
  showCarContours,
  onPedestrianContourToggle = null,
  onCarContourToggle = null,
  showCarRoutes,
  showPedestrianRoutes,
  onCarRouteToggle,
  onPedestrianRouteToggle,
  showCoverageBoundary = true,
  onCoverageBoundaryToggle,
  hasCoverageBoundary = false,
  solarOn = false,
  onSolarToggle = null,
  terrainOn = false,
  onTerrainToggle = null,
  showBuildingPick = true,
  onBuildingPickToggle = null,
  hasBuildingPick = false,
  showPoiMarkers = true,
  onPoiMarkersToggle = null,
  hasPoiMarkers = false,
  showConfigPolygons = true,
  onConfigPolygonsToggle = null,
  hasConfigPolygons = false,
}) => {
  const { t } = useTranslation();

  return (
    <div style={mapStyles.controlPanel}>
      {/* Header */}
      <div style={mapStyles.controlPanelHeader}>
        <h6 style={mapStyles.controlPanelTitle}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2563eb"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 17 12 22 22 17" />
            <polyline points="2 12 12 17 22 12" />
          </svg>
          {t('map.controls')}
        </h6>
        <button
          onClick={onToggleControls}
          style={mapStyles.toggleButton}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = '#0f172a';
            e.currentTarget.style.borderColor = 'rgba(15, 23, 42, 0.25)';
            e.currentTarget.style.backgroundColor = '#f8fafc';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = '#64748b';
            e.currentTarget.style.borderColor = 'rgba(15, 23, 42, 0.12)';
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
          title={t('map.hideShowControls')}
          aria-label={t('map.hideShowControls')}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            aria-hidden
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div style={mapStyles.controlsContent}>
        {/* Basemap picker — 2×2 segmented grid */}
        <div style={mapStyles.controlSection}>
          <h6 style={mapStyles.sectionTitle}>{t('map.basemap')}</h6>
          <div style={mapStyles.basemapGrid} role="radiogroup" aria-label={t('map.basemap')}>
            {BASEMAP_OPTIONS.map((option, index) => {
              const active = option.value === selectedBasemap;
              // An odd option out takes the whole last row instead of half of it.
              const spansRow = index === BASEMAP_OPTIONS.length - 1 && BASEMAP_OPTIONS.length % 2 === 1;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onBasemapChange(option.value)}
                  style={{
                    ...mapStyles.basemapOption,
                    ...(active ? mapStyles.basemapOptionActive : {}),
                    ...(spansRow ? { gridColumn: '1 / -1' } : {}),
                  }}
                  onMouseEnter={(e) => {
                    if (!active) e.currentTarget.style.borderColor = '#cbd5e1';
                  }}
                  onMouseLeave={(e) => {
                    if (!active) e.currentTarget.style.borderColor = '#e2e8f0';
                  }}
                >
                  {cleanLabel(option.label)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Sjene 3D + osunčanost */}
        {onSolarToggle && (
          <div style={mapStyles.controlSection}>
            <h6 style={mapStyles.sectionTitle}>{t('map.solar', 'Sunce i sjene')}</h6>
            <label style={mapStyles.checkRow}>
              <input
                type="checkbox"
                style={{ ...mapStyles.checkInput, accentColor: '#f59e0b' }}
                checked={solarOn}
                onChange={onSolarToggle}
              />
              <span>{t('map.solar3d', '☀ 3D sjene i osunčanost')}</span>
            </label>
            <div style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>
              {t('map.solar3dHint', 'Zgrade oko središta karte (OSM); klikni zgradu za osunčanost.')}
            </div>
            {onTerrainToggle && (
              <>
                <label style={{ ...mapStyles.checkRow, marginTop: '6px' }}>
                  <input
                    type="checkbox"
                    style={{ ...mapStyles.checkInput, accentColor: '#10b981' }}
                    checked={terrainOn}
                    onChange={onTerrainToggle}
                  />
                  <span>{t('map.terrain3d', '⛰ 3D teren')}</span>
                </label>
                <div style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>
                  {t('map.terrain3dHint', 'Samo prikaz — sjene i osunčanost računaju se za ravno tlo.')}
                </div>
              </>
            )}
          </div>
        )}

        {/* Izokrone — prekidači.
            Prije je karta imala samo legendu: konture si vidio, ali ih odavde
            nisi mogao ugasiti ni upaliti, nego samo iz desnog panela. Handleri
            u AssetMapRefactored su postojali, ali ih nitko nije zvao.

            Uvjet je `hasContours` (postoje li konture uopće), a NE
            `hasActiveContours` (je li barem jedna vidljiva). Da je potonje,
            gašenjem obiju prekidači bi nestali i ne bi ih se imalo čime vratiti.

            Stanje živi u App.js i dijeli se s desnim panelom, pa su oba prikaza
            uvijek usklađena — promjena ovdje odmah se vidi ondje i obrnuto. */}
        {hasContours && onPedestrianContourToggle && onCarContourToggle && (
          <div style={mapStyles.controlSection}>
            <h6 style={mapStyles.sectionTitle}>{t('map.isochrones', 'Izokrone')}</h6>
            <label style={mapStyles.checkRow}>
              <input
                type="checkbox"
                style={{ ...mapStyles.checkInput, accentColor: '#2563eb' }}
                checked={showPedestrianContours}
                onChange={onPedestrianContourToggle}
              />
              <span>{t('map.pedestrianContours', '🚶 Pješice')}</span>
            </label>
            <label style={mapStyles.checkRow}>
              <input
                type="checkbox"
                style={{ ...mapStyles.checkInput, accentColor: '#16a34a' }}
                checked={showCarContours}
                onChange={onCarContourToggle}
              />
              <span>{t('map.carContours', '🚗 Automobilom')}</span>
            </label>
          </div>
        )}

        {/* Slojevi analize — građevine uz adresu + POI markeri */}
        {(onBuildingPickToggle || onPoiMarkersToggle || onConfigPolygonsToggle) && (
          <div style={mapStyles.controlSection}>
            <h6 style={mapStyles.sectionTitle}>{t('map.analysisLayers', 'Slojevi analize')}</h6>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {onBuildingPickToggle && (
                <label
                  style={{
                    ...mapStyles.checkRow,
                    opacity: hasBuildingPick ? 1 : 0.55,
                    cursor: hasBuildingPick ? 'pointer' : 'default',
                  }}
                >
                  <input
                    type="checkbox"
                    style={mapStyles.checkInput}
                    checked={showBuildingPick && hasBuildingPick}
                    onChange={onBuildingPickToggle}
                    disabled={!hasBuildingPick}
                  />
                  <span>{t('map.buildingPickLayer', 'Građevine uz adresu')}</span>
                </label>
              )}
              {onPoiMarkersToggle && (
                <label
                  style={{
                    ...mapStyles.checkRow,
                    opacity: hasPoiMarkers ? 1 : 0.55,
                    cursor: hasPoiMarkers ? 'pointer' : 'default',
                  }}
                >
                  <input
                    type="checkbox"
                    style={mapStyles.checkInput}
                    checked={showPoiMarkers && hasPoiMarkers}
                    onChange={onPoiMarkersToggle}
                    disabled={!hasPoiMarkers}
                  />
                  <span>{t('map.poiLayer', 'POI markeri na karti')}</span>
                </label>
              )}
              {onConfigPolygonsToggle && (
                <label
                  style={{
                    ...mapStyles.checkRow,
                    opacity: hasConfigPolygons ? 1 : 0.55,
                    cursor: hasConfigPolygons ? 'pointer' : 'default',
                  }}
                >
                  <input
                    type="checkbox"
                    style={mapStyles.checkInput}
                    checked={showConfigPolygons && hasConfigPolygons}
                    onChange={onConfigPolygonsToggle}
                    disabled={!hasConfigPolygons}
                  />
                  <span>{t('map.polygonLayer', 'Poligoni na karti')}</span>
                </label>
              )}
            </div>
            {!hasBuildingPick && !hasPoiMarkers && !hasConfigPolygons && (
              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                {t('map.analysisLayersEmpty', 'Pokrenite analizu lokacije za prikaz slojeva.')}
              </div>
            )}
          </div>
        )}

        {/* Contour Legend */}
        {hasActiveContours && (
          <ContourLegend
            showPedestrianContours={showPedestrianContours}
            showCarContours={showCarContours}
          />
        )}

        {onCoverageBoundaryToggle && (
          <div style={mapStyles.controlSection}>
            <h6 style={mapStyles.sectionTitle}>{t('map.coverageArea', 'Područje pokrivenosti')}</h6>
            <label
              style={{
                ...mapStyles.checkRow,
                opacity: hasCoverageBoundary ? 1 : 0.55,
                cursor: hasCoverageBoundary ? 'pointer' : 'default',
              }}
            >
              <input
                type="checkbox"
                style={mapStyles.checkInput}
                checked={showCoverageBoundary}
                onChange={onCoverageBoundaryToggle}
                disabled={!hasCoverageBoundary}
              />
              <span>
                {t('map.showCoverageBoundary', 'Prikaži granice područja koje pokrivamo')}
              </span>
            </label>
            {!hasCoverageBoundary && (
              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                {t('map.coverageBoundaryUnavailable', 'Granice nisu učitane.')}
              </div>
            )}
          </div>
        )}

        {/* Route visibility toggles */}
        <div style={mapStyles.controlSection}>
          <h6 style={mapStyles.sectionTitle}>{t('map.commuteRoutes')}</h6>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <label style={mapStyles.checkRow}>
              <input
                type="checkbox"
                style={mapStyles.checkInput}
                checked={showCarRoutes}
                onChange={onCarRouteToggle}
              />
              <span>{t('map.showCarRoutes')}</span>
            </label>
            <label style={mapStyles.checkRow}>
              <input
                type="checkbox"
                style={mapStyles.checkInput}
                checked={showPedestrianRoutes}
                onChange={onPedestrianRouteToggle}
              />
              <span>{t('map.showWalkingRoutes')}</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ControlPanel;
