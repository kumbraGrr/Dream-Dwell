import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';

const WORLD_RING = [
  [-180, -90],
  [180, -90],
  [180, 90],
  [-180, 90],
  [-180, -90]
];

const getBoundaryRings = (geometry) => {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    return geometry.coordinates ? [geometry.coordinates[0]] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates ? geometry.coordinates.map((poly) => poly[0]) : [];
  }
  return [];
};

const BoundaryLayer = ({ boundaryFeature }) => {
  if (!boundaryFeature?.geometry) {
    return null;
  }

  const boundaryRings = getBoundaryRings(boundaryFeature.geometry);
  const maskCoordinates = [
    WORLD_RING,
    ...boundaryRings
  ];

  return (
    <>
      <Source
        id="zagreb-boundary-mask-source"
        type="geojson"
        data={{
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: maskCoordinates
          }
        }}
      >
        <Layer
          id="zagreb-boundary-mask-fill"
          type="fill"
          paint={{
            'fill-color': '#0f172a',
            'fill-opacity': 0.45
          }}
        />
      </Source>
      <Source
        id="zagreb-boundary"
        type="geojson"
        data={{
          type: "Feature",
          geometry: boundaryFeature.geometry,
          properties: boundaryFeature.properties || {}
        }}
      >
        <Layer
          id="zagreb-boundary-fill"
          type="fill"
          paint={{
            'fill-color': '#2563eb',
            'fill-opacity': 0.04
          }}
        />
        <Layer
          id="zagreb-boundary-line"
          type="line"
          layout={{
            'line-join': 'round',
            'line-cap': 'round'
          }}
          paint={{
            'line-color': '#2563eb',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              9, 1.5,
              13, 2.5,
              17, 4
            ],
            'line-opacity': 0.8
          }}
        />
      </Source>
    </>
  );
};

export default BoundaryLayer;
