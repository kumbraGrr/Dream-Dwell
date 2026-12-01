import React, { useCallback, useMemo } from 'react';
import { Source, Layer, Popup } from 'react-map-gl/maplibre';

const CLUSTER_MAX_ZOOM = 16;
const CLUSTER_RADIUS = 60;

function markersToGeoJson(markerGroups, categoryVisibility, categoryOpacity = {}) {
  const features = [];
  if (!markerGroups) return { type: 'FeatureCollection', features };

  markerGroups.forEach((group) => {
    if (!Array.isArray(group)) return;
    group.forEach((m) => {
      if (m.showToClient === false) return;
      const category = m.categoryName || m.tableName || 'Uncategorized';
      if (categoryVisibility[category] === false) return;
      const lon = m.reprojectedX;
      const lat = m.reprojectedY;
      if (typeof lon !== 'number' || typeof lat !== 'number' || Number.isNaN(lon) || Number.isNaN(lat)) return;

      const ddOpacity = categoryOpacity[category] ?? 1;

      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: {
          name: m.name || m.popupContent?.title || '',
          category,
          categoryId: m.categoryId ?? null,
          popupHtml: typeof m.popupContent === 'string' ? m.popupContent
            : (m.popupContent?.content || ''),
          tableName: m.tableName || '',
          ddOpacity,
        },
      });
    });
  });

  return { type: 'FeatureCollection', features };
}

const clusterCircleLayer = {
  id: 'dd-clusters',
  type: 'circle',
  filter: ['has', 'point_count'],
  paint: {
    'circle-color': [
      'step', ['get', 'point_count'],
      '#51bbd6', 50,
      '#f1f075', 200,
      '#f28cb1'
    ],
    'circle-radius': [
      'step', ['get', 'point_count'],
      18, 50,
      24, 200,
      30
    ],
    'circle-stroke-width': 2,
    'circle-stroke-color': '#fff',
    'circle-opacity': 0.85,
  },
};

const clusterCountLayer = {
  id: 'dd-cluster-count',
  type: 'symbol',
  filter: ['has', 'point_count'],
  layout: {
    'text-field': '{point_count_abbreviated}',
    'text-font': ['Open Sans Semibold'],
    'text-size': 13,
    'text-allow-overlap': true,
  },
  paint: {
    'text-color': '#1e293b',
  },
};

const unclusteredPointLayer = {
  id: 'dd-unclustered-point',
  type: 'circle',
  filter: ['!', ['has', 'point_count']],
  paint: {
    'circle-color': '#2563eb',
    'circle-radius': 6,
    'circle-stroke-width': 2,
    'circle-stroke-color': '#fff',
    'circle-opacity': ['*', 0.9, ['coalesce', ['get', 'ddOpacity'], 1]],
  },
};

const ClusteredMarkerLayer = ({
  sourceId,
  genericMarkers = [],
  genericTypedMarkers = [],
  categoryVisibility = {},
  categoryOpacity = {},
  mapRef,
  popup,
  onPopupOpen,
  onPopupClose,
}) => {
  const allGroups = useMemo(() => [
    ...(genericMarkers || []),
    ...(genericTypedMarkers || []),
  ], [genericMarkers, genericTypedMarkers]);

  const geojson = useMemo(
    () => markersToGeoJson(allGroups, categoryVisibility, categoryOpacity),
    [allGroups, categoryVisibility, categoryOpacity]
  );

  const handleClick = useCallback((e) => {
    if (!mapRef?.current) return;
    const map = mapRef.current;

    const clusterFeatures = map.queryRenderedFeatures(e.point, { layers: ['dd-clusters'] });
    if (clusterFeatures.length > 0) {
      const clusterId = clusterFeatures[0].properties.cluster_id;
      const src = map.getSource(sourceId);
      if (src && typeof src.getClusterExpansionZoom === 'function') {
        src.getClusterExpansionZoom(clusterId, (err, zoom) => {
          if (err) return;
          map.easeTo({
            center: clusterFeatures[0].geometry.coordinates,
            zoom: Math.min(zoom, 18),
            duration: 500,
          });
        });
      }
      return;
    }

    const pointFeatures = map.queryRenderedFeatures(e.point, { layers: ['dd-unclustered-point'] });
    if (pointFeatures.length > 0) {
      const feat = pointFeatures[0];
      const [lng, lat] = feat.geometry.coordinates;
      if (onPopupOpen) {
        onPopupOpen({
          lng, lat,
          html: feat.properties.popupHtml || `<strong>${feat.properties.name || feat.properties.category}</strong>`,
        });
      }
    }
  }, [mapRef, sourceId, onPopupOpen]);

  const handleMouseEnter = useCallback(() => {
    if (mapRef?.current) mapRef.current.getCanvas().style.cursor = 'pointer';
  }, [mapRef]);

  const handleMouseLeave = useCallback(() => {
    if (mapRef?.current) mapRef.current.getCanvas().style.cursor = '';
  }, [mapRef]);

  if (geojson.features.length === 0) return null;

  return (
    <>
      <Source
        id={sourceId}
        type="geojson"
        data={geojson}
        cluster={true}
        clusterMaxZoom={CLUSTER_MAX_ZOOM}
        clusterRadius={CLUSTER_RADIUS}
      >
        <Layer {...clusterCircleLayer} />
        <Layer {...clusterCountLayer} />
        <Layer {...unclusteredPointLayer} />
      </Source>

      {popup && (
        <Popup
          longitude={popup.lng}
          latitude={popup.lat}
          anchor="bottom"
          closeButton={true}
          closeOnClick={false}
          onClose={onPopupClose}
          maxWidth="400px"
          className="dd-cluster-popup"
        >
          <div
            className="dd-poi-popup-body"
            style={{
              padding: '14px 16px',
              maxHeight: '320px',
              overflowY: 'auto',
              fontSize: '14px',
              lineHeight: 1.55,
              color: '#1f2937',
            }}
            dangerouslySetInnerHTML={{ __html: popup.html }}
          />
        </Popup>
      )}
    </>
  );
};

export default ClusteredMarkerLayer;
export { markersToGeoJson };
