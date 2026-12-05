import React, { useState, useEffect } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { CONTOUR_COLORS } from './MapConstants';

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

const ContourLayer = ({
  contourData,
  showPedestrianContours,
  showCarContours,
  /** Redoslijed crtanja (0 = prvi) — kratko kašnjenje između slojeva */
  staggerIndex = 0,
}) => {
  const isPedestrian = contourData.type === 'pedestrian';
  const isCar = contourData.type === 'car';
  const shouldShow = (isPedestrian && showPedestrianContours) || (isCar && showCarContours);

  const [reveal, setReveal] = useState(0);

  useEffect(() => {
    if (!shouldShow) {
      setReveal(0);
      return undefined;
    }
    setReveal(0);
    const delayMs = staggerIndex * 72;
    const durationMs = 640;
    let raf;
    let cancelled = false;
    const t0 = performance.now() + delayMs;

    const tick = (now) => {
      if (cancelled) return;
      // Before stagger delay, (now - t0) is negative; clamp so easeOutCubic never receives u < 0
      // (Mapbox rejects negative fill-opacity / line-opacity).
      const u = Math.min(1, Math.max(0, (now - t0) / durationMs));
      setReveal(easeOutCubic(u));
      if (u < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
    };
  }, [contourData.id, contourData.sourceId, shouldShow, staggerIndex]);

  const fillColor = CONTOUR_COLORS[contourData.type]?.[contourData.timeMinutes] || '#088';
  const baseFillOpacity = getContourOpacity(contourData.type, contourData.timeMinutes, shouldShow);
  const fillOpacity = shouldShow ? baseFillOpacity * reveal : 0;
  const lineOpacity = shouldShow ? 0.78 * reveal : 0;
  const lineWidth = 1.2 + reveal * 1.1;

  return (
    <Source
      key={contourData.sourceId}
      id={contourData.sourceId}
      type="geojson"
      data={{
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [contourData.coordinates],
        },
      }}
    >
      <Layer
        id={contourData.id}
        type="fill"
        paint={{
          'fill-color': fillColor,
          'fill-opacity': fillOpacity,
        }}
      />
      <Layer
        id={`${contourData.id}-stroke`}
        type="line"
        layout={{ 'line-join': 'round', 'line-cap': 'round' }}
        paint={{
          'line-color': fillColor,
          'line-width': lineWidth,
          'line-opacity': lineOpacity,
        }}
      />
    </Source>
  );
};

const getContourOpacity = (type, timeMinutes, shouldShow) => {
  const baseOpacity = {
    pedestrian: { 5: 0.3, 10: 0.35, 15: 0.4, 30: 0.45 },
    car: { 5: 0.25, 10: 0.3, 15: 0.35 },
  };

  return shouldShow ? baseOpacity[type]?.[timeMinutes] || 0.3 : 0;
};

export default ContourLayer;
