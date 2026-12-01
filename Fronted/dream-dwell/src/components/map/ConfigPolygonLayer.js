import React, { useEffect } from 'react';
import { Source, Layer, useMap } from 'react-map-gl/maplibre';
import { getConfigPolygonLayerIds } from './configPolygonLayerIds';
import { DEBUG_MAP_POLYGONS, debugLog } from '../../utils/frontendDebug';

const ConfigPolygonLayer = ({ polygonData, onPolygonPopupOpen, layerOpacity = 1 }) => {
  const { current: mapRef } = useMap();

  const isParkCategory = (polygonData) => {
    const label = `${polygonData.categoryName || ''} ${polygonData.tableName || ''}`.toLowerCase();
    return /park|green|outdoor|recreation|parkovi|zelene|zelenilo/.test(label);
  };

  // Use configured color if available, otherwise generate based on category
  const getPolygonColor = (polygonData) => {
    // If color is configured, use it
    if (polygonData.color && /^#[0-9A-Fa-f]{6}$/i.test(polygonData.color)) {
      return polygonData.color;
    }

    if (isParkCategory(polygonData)) {
      return '#22c55e';
    }
    
    // Modern, clean color palette
    const colors = [
      '#3b82f6', // Blue
      '#10b981', // Green
      '#f59e0b', // Amber
      '#ef4444', // Red
      '#8b5cf6', // Purple
      '#ec4899', // Pink
      '#06b6d4', // Cyan
      '#84cc16', // Lime
      '#f97316', // Orange
      '#6366f1', // Indigo
    ];
    return colors[polygonData.categoryId % colors.length] || '#3b82f6';
  };

  // Convert hex to RGB for opacity calculations
  const hexToRgb = (hex) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
      r: parseInt(result[1], 16),
      g: parseInt(result[2], 16),
      b: parseInt(result[3], 16)
    } : null;
  };

  const baseColor = getPolygonColor(polygonData);
  const rgb = hexToRgb(baseColor);
  
  const isPark = isParkCategory(polygonData);

  // Modern styling with layered approach
  // Base fill with subtle opacity
  const fillColor = baseColor;
  const fillOpacity = (isPark ? 0.25 : 0.15) * layerOpacity; // Stronger for parks
  
  // Stroke colors - darker for better definition
  const strokeColor = baseColor;
  const strokeWidth = isPark ? 3.2 : 2.5; // Slightly thicker for parks
  const strokeOpacity = (isPark ? 0.95 : 0.9) * layerOpacity;
  
  // Outer boundary for modern look
  const boundaryColor = rgb 
    ? `rgba(${Math.max(0, rgb.r - 30)}, ${Math.max(0, rgb.g - 30)}, ${Math.max(0, rgb.b - 30)}, 0.4)`
    : baseColor;
  const boundaryWidth = isPark ? 1.4 : 1;
  const lo = layerOpacity;

  const handlePolygonClick = (e) => {
    if (e?.originalEvent?.stopPropagation) {
      e.originalEvent.stopPropagation();
    }
    if (onPolygonPopupOpen) {
      // Clone lng/lat values (do not keep map event object reference).
      onPolygonPopupOpen({
        lng: e.lngLat.lng,
        lat: e.lngLat.lat,
        popupContent: polygonData.popupContent
      });
    }
  };

  useEffect(() => {
    const map = mapRef?.getMap ? mapRef.getMap() : mapRef;
    if (!map) return;

    const layerIds = getConfigPolygonLayerIds(polygonData.id);

    // Reliable fallback: global map click and explicit feature hit-test.
    // This avoids edge-cases where layer-bound click listeners are not triggered.
    const handleMapClick = (e) => {
      const activeLayerIds = layerIds.filter((layerId) => !!map.getLayer(layerId));
      if (activeLayerIds.length === 0) {
        debugLog(DEBUG_MAP_POLYGONS, 'no layers mounted yet', polygonData.id, polygonData.tableName);
        return;
      }

      const features = map.queryRenderedFeatures(e.point, { layers: activeLayerIds });
      debugLog(DEBUG_MAP_POLYGONS, 'map click hit-test', {
        tableName: polygonData.tableName,
        polygonId: polygonData.polygonId,
        layerBaseId: polygonData.id,
        featureCount: features?.length ?? 0,
        popupLen: (polygonData.popupContent || '').length,
      });
      if (!features || features.length === 0) return;
      handlePolygonClick(e);
    };

    const handleMouseMove = (e) => {
      const activeLayerIds = layerIds.filter((layerId) => !!map.getLayer(layerId));
      if (activeLayerIds.length === 0) return;
      const features = map.queryRenderedFeatures(e.point, { layers: activeLayerIds });
      map.getCanvas().style.cursor = features && features.length > 0 ? 'pointer' : '';
    };

    map.on('click', handleMapClick);
    map.on('mousemove', handleMouseMove);

    return () => {
      map.off('click', handleMapClick);
      map.off('mousemove', handleMouseMove);
      map.getCanvas().style.cursor = '';
    };
  }, [mapRef, polygonData.id, polygonData.tableName, polygonData.polygonId, polygonData.popupContent]);

  // Ensure coordinates are in the correct format
  // Polygon coordinates should be an array of rings (exterior + holes)
  // Each ring is an array of [lon, lat] pairs
  // GeoJSON Polygon format: [[[lon, lat], [lon, lat], ...]] - array of rings, each ring is array of coords
  let polygonCoordinates = null;
  
  if (Array.isArray(polygonData.coordinates)) {
    // Check if it's already in GeoJSON Polygon format (array of rings)
    if (polygonData.coordinates.length > 0 && Array.isArray(polygonData.coordinates[0])) {
      if (Array.isArray(polygonData.coordinates[0][0])) {
        // Already in correct format: [[[lon, lat], ...]]
        polygonCoordinates = polygonData.coordinates;
      } else if (polygonData.coordinates[0].length >= 2 && typeof polygonData.coordinates[0][0] === 'number') {
        // It's a single ring: [[lon, lat], [lon, lat], ...]
        polygonCoordinates = [polygonData.coordinates];
      }
    }
  }
  
  if (!polygonCoordinates || !polygonCoordinates[0] || polygonCoordinates[0].length < 3) {
    console.warn('Invalid polygon coordinates in ConfigPolygonLayer:', {
      coordinates: polygonData.coordinates,
      coordinatesType: typeof polygonData.coordinates,
      isArray: Array.isArray(polygonData.coordinates),
      length: polygonData.coordinates?.length,
      polygonData: polygonData
    });
    return null;
  }
  
  // Remove debug logging for production
  // console.log('ConfigPolygonLayer - Valid coordinates:', {
  //   ringsCount: polygonCoordinates.length,
  //   exteriorRingLength: polygonCoordinates[0].length,
  //   sampleCoords: polygonCoordinates[0].slice(0, 3)
  // });

  return (
    <>
      <Source
        key={polygonData.sourceId}
        id={polygonData.sourceId}
        type="geojson"
        data={{
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: polygonCoordinates
          },
          properties: {
            tableName: polygonData.tableName,
            columnNames: polygonData.columnNames,
            columnValues: polygonData.columnValues,
            polygonId: polygonData.polygonId
          }
        }}
      >
        {/* Base fill layer */}
        <Layer
          id={polygonData.id}
          type="fill"
          paint={{
            'fill-color': fillColor,
            'fill-opacity': fillOpacity,
            'fill-antialias': true,
          }}
          onClick={handlePolygonClick}
        />
        
        {/* White outer border for clean modern look */}
        <Layer
          id={`${polygonData.id}-white-border`}
          type="line"
          layout={{
            'line-join': 'round',
            'line-cap': 'round',
          }}
          paint={{
            'line-color': '#ffffff',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, 3.5,
              15, 4,
              20, 4.5
            ],
            'line-opacity': 0.9 * lo,
          }}
          onClick={handlePolygonClick}
        />
        
        {/* Outer boundary for depth */}
        <Layer
          id={`${polygonData.id}-boundary`}
          type="line"
          layout={{
            'line-join': 'round',
            'line-cap': 'round',
          }}
          paint={{
            'line-color': boundaryColor,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, boundaryWidth + 0.5,
              15, boundaryWidth + 1,
              20, boundaryWidth + 1.5
            ],
            'line-opacity': 0.4 * lo,
          }}
          onClick={handlePolygonClick}
        />
        
        {/* Main stroke - clean and defined */}
        <Layer
          id={`${polygonData.id}-stroke`}
          type="line"
          layout={{
            'line-join': 'round',
            'line-cap': 'round',
          }}
          paint={{
            'line-color': strokeColor,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, strokeWidth,
              15, strokeWidth + 0.5,
              20, strokeWidth + 1
            ],
            'line-opacity': strokeOpacity,
          }}
          onClick={handlePolygonClick}
        />
        
        {/* Inner highlight for modern look */}
        <Layer
          id={`${polygonData.id}-highlight`}
          type="line"
          layout={{
            'line-join': 'round',
            'line-cap': 'round',
          }}
          paint={{
            'line-color': rgb 
              ? `rgba(${Math.min(255, rgb.r + 40)}, ${Math.min(255, rgb.g + 40)}, ${Math.min(255, rgb.b + 40)}, 0.6)`
              : baseColor,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, 0.5,
              15, 0.75,
              20, 1
            ],
            'line-opacity': 0.6 * lo,
            'line-offset': -1,
          }}
          onClick={handlePolygonClick}
        />
      </Source>
    </>
  );
};

export default ConfigPolygonLayer;

