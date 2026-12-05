import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';

const RouteLayer = ({ routeData }) => {
  const isPedestrian = routeData.type === 'pedestrian' || routeData.type === 'walk';
  const baseWidth = isPedestrian ? 3.5 : 4.5;
  const dashStyle = isPedestrian ? { 'line-dasharray': [1.2, 1.2] } : {};

  return (
    <Source
      key={routeData.sourceId}
      id={routeData.sourceId}
      type="geojson"
      data={{
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: routeData.coordinates
        }
      }}
    >
      {/* Soft glow underlay */}
      <Layer
        id={`${routeData.id}-glow`}
        type="line"
        layout={{
          'line-cap': 'round',
          'line-join': 'round'
        }}
        paint={{
          'line-color': routeData.color,
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10, baseWidth + 6,
            14, baseWidth + 8,
            18, baseWidth + 10
          ],
          'line-opacity': 0.25,
          'line-blur': 2.2,
          ...dashStyle
        }}
      />

      {/* Dark casing for contrast */}
      <Layer
        id={`${routeData.id}-casing`}
        type="line"
        layout={{
          'line-cap': 'round',
          'line-join': 'round'
        }}
        paint={{
          'line-color': '#0f172a',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10, baseWidth + 3.5,
            14, baseWidth + 5,
            18, baseWidth + 6.5
          ],
          'line-opacity': 0.5,
          'line-blur': 0.6,
          ...dashStyle
        }}
      />

      {/* Main route */}
      <Layer
        id={routeData.id}
        type="line"
        layout={{
          'line-cap': 'round',
          'line-join': 'round'
        }}
        paint={{
          'line-color': routeData.color,
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10, baseWidth,
            14, baseWidth + 1.5,
            18, baseWidth + 3
          ],
          'line-opacity': 0.95,
          'line-blur': 0.1,
          ...dashStyle
        }}
      />
    </Source>
  );
};

export default RouteLayer;
