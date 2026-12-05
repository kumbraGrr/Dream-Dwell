import React, { useState, useCallback, forwardRef, useImperativeHandle, useRef, useEffect, useMemo } from 'react';
import Map from 'react-map-gl/maplibre';
import { Popup, Source, Layer, NavigationControl, ScaleControl, Marker } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import MarkerWithPopup from './MarkerComponents';
import maplibre from 'maplibre-gl';

import { 
  DEFAULT_POSITION, 
  DEFAULT_ZOOM, 
  BASEMAP_OPTIONS,
} from './map/MapConstants';
import ControlPanel from './map/ControlPanel';
import ShowControlsButton from './map/ShowControlsButton';
import MapTerrain3D from './map/MapTerrain3D';
import { hasTerrainSource } from '../config/terrainConfig';
import ContourLayer from './map/ContourLayer';
import RouteLayer from './map/RouteLayer';
import ConfigPolygonLayer from './map/ConfigPolygonLayer';
import BoundaryLayer from './map/BoundaryLayer';
import ClusteredMarkerLayer from './map/ClusteredMarkerLayer';
import SolarLayer from './map/SolarLayer';
import { convertBase64ToDataUrl } from '../utils/iconUtils';
import API_BASE_URL from '../config/api';
import { getConfigPolygonLayerIds } from './map/configPolygonLayerIds';
import { DEBUG_MAP_POLYGONS, debugLog } from '../utils/frontendDebug';

const CLUSTER_THRESHOLD = 80;

const STORAGE_SHOW_COVERAGE_BOUNDARY = 'dd_show_coverage_boundary';
const STORAGE_SOLAR_3D = 'dd_solar_3d';
/* 3D teren — samo prikaz. Pamti se kao i ostali slojevi karte. */
const STORAGE_TERRAIN_3D = 'dd_terrain_3d';

function readShowCoverageBoundary() {
  try {
    const v = localStorage.getItem(STORAGE_SHOW_COVERAGE_BOUNDARY);
    if (v === null) return true;
    return v === '1' || v === 'true';
  } catch {
    return true;
  }
}

function readSolar3d() {
  try {
    return localStorage.getItem(STORAGE_SOLAR_3D) === '1';
  } catch {
    return false;
  }
}

function readTerrain3d() {
  try {
    return localStorage.getItem(STORAGE_TERRAIN_3D) === '1';
  } catch {
    return false;
  }
}

const AssetMap = forwardRef(({
  onMarkersUpdate,
  onLoadingChange,
  onMapInstance,
  showPedestrianContours: propShowPedestrianContours,
  showCarContours: propShowCarContours,
  onPedestrianContourToggle: propOnPedestrianToggle,
  onCarContourToggle: propOnCarToggle,
  /** GeoJSON građevina za odabir klikom (nakon pretrage adrese). */
  buildingPickGeoJson = null,
  onBuildingPickById = null,
  /** Prazan klik na kartu — postavi lokaciju kao pri odabiru adrese (SearchBox). */
  onMapLocationPick = null,
  /** Snimka osunčanosti za izvještaj (null = kvačica ugašena). */
  onSolarReportChange = null,
  /** Privremeni highlight stavke ({lon, lat}) — pulsirajući pin iznad svega. */
  highlight = null,
  /** Odabrana adresa ({lat, lon}) — 3D zgrade i sjene stoje oko nje, ne oko središta karte. */
  focusLocation = null,
}, ref) => {
  // ============================================================================
  // STATE
  // ============================================================================
  const [openPopupKey, setOpenPopupKey] = useState(null);
  const [marker, setMarker] = useState(null);
  // Rendered markers are derived from data arrays at render-time
  // to ensure props like isOpen are up-to-date
  const [genericMarkersData, setGenericMarkersData] = useState([]);
  const [genericTypedMarkersData, setGenericTypedMarkersData] = useState([]);
  const [contour, setContour] = useState([]);
  const [configPolygons, setConfigPolygons] = useState([]);
  const [boundaryFeature, setBoundaryFeature] = useState(null);
  const [showCoverageBoundary, setShowCoverageBoundary] = useState(readShowCoverageBoundary);
  const [solarOn, setSolarOn] = useState(readSolar3d);
  const [terrainOn, setTerrainOn] = useState(readTerrain3d);
  const solarClickHandlerRef = useRef(null);
  const [showBuildingPick, setShowBuildingPick] = useState(true);
  const [showPoiMarkers, setShowPoiMarkers] = useState(true);
  // Svi konfiguracijski poligoni odjednom. Gašenje po kategoriji ostaje u
  // mapCategoryVisibility; ovo je prekidač iznad njega.
  const [showConfigPolygons, setShowConfigPolygons] = useState(true);
  const [routes, setRoutes] = useState([]);
  const [polygonPopup, setPolygonPopup] = useState(null);
  const [showCarRoutes, setShowCarRoutes] = useState(true);
  const [showPedestrianRoutes, setShowPedestrianRoutes] = useState(true);
  const [internalShowPedestrianContours, setInternalShowPedestrianContours] = useState(true);
  const [internalShowCarContours, setInternalShowCarContours] = useState(true);

  const showPedestrianContours = propShowPedestrianContours ?? internalShowPedestrianContours;
  const showCarContours = propShowCarContours ?? internalShowCarContours;
  const [selectedBasemap, setSelectedBasemap] = useState('satellite');
  const [showControls, setShowControls] = useState(false);
  const [selectedCategory] = useState(null);
  const [mapCategoryVisibility, setMapCategoryVisibility] = useState({});
  const [categoryOpacity, setCategoryOpacity] = useState({});
  const [clusterPopup, setClusterPopup] = useState(null);
  const mapRef = useRef(null);
  const categoryOpacityRef = useRef({});
  const categoryFadeRafRef = useRef({});
  const openPopupKeyRef = useRef(openPopupKey);

  useEffect(() => {
    categoryOpacityRef.current = categoryOpacity;
  }, [categoryOpacity]);

  useEffect(() => {
    openPopupKeyRef.current = openPopupKey;
  }, [openPopupKey]);

  useEffect(() => () => {
    Object.keys(categoryFadeRafRef.current).forEach((category) => {
      const id = categoryFadeRafRef.current[category];
      if (id != null) cancelAnimationFrame(id);
    });
    categoryFadeRafRef.current = {};
  }, []);

  const FADE_MS = 320;
  const easeOutCubic = (t) => 1 - (1 - t) ** 3;

  const cancelCategoryFade = useCallback((category) => {
    const id = categoryFadeRafRef.current[category];
    if (id != null) cancelAnimationFrame(id);
    delete categoryFadeRafRef.current[category];
  }, []);

  const runCategoryOpacityAnim = useCallback((category, from, to, onComplete) => {
    cancelCategoryFade(category);
    const start = performance.now();
    const tick = () => {
      const elapsed = performance.now() - start;
      const t = Math.min(1, elapsed / FADE_MS);
      const v = from + (to - from) * easeOutCubic(t);
      setCategoryOpacity((prev) => ({ ...prev, [category]: v }));
      if (t < 1) {
        categoryFadeRafRef.current[category] = requestAnimationFrame(tick);
      } else {
        delete categoryFadeRafRef.current[category];
        setCategoryOpacity((prev) => {
          const n = { ...prev };
          if (to === 1) delete n[category];
          else n[category] = 0;
          return n;
        });
        onComplete?.();
      }
    };
    categoryFadeRafRef.current[category] = requestAnimationFrame(tick);
  }, [cancelCategoryFade]);

  const applyAnimatedCategoryVisibility = useCallback((category, isVisible) => {
    if (isVisible) {
      cancelCategoryFade(category);
      setMapCategoryVisibility((prev) => ({ ...prev, [category]: true }));
      setCategoryOpacity((prev) => ({ ...prev, [category]: 0 }));
      requestAnimationFrame(() => {
        runCategoryOpacityAnim(category, 0, 1, null);
      });
    } else {
      cancelCategoryFade(category);
      const from = categoryOpacityRef.current[category] ?? 1;
      runCategoryOpacityAnim(category, from, 0, () => {
        setMapCategoryVisibility((prev) => ({ ...prev, [category]: false }));
        setCategoryOpacity((prev) => {
          const n = { ...prev };
          delete n[category];
          return n;
        });
      });
    }
  }, [cancelCategoryFade, runCategoryOpacityAnim]);

  const totalMarkerCount = useMemo(() => {
    let count = 0;
    genericMarkersData.forEach(g => { if (Array.isArray(g)) count += g.length; });
    genericTypedMarkersData.forEach(g => { if (Array.isArray(g)) count += g.length; });
    return count;
  }, [genericMarkersData, genericTypedMarkersData]);
  const useClustering = totalMarkerCount >= CLUSTER_THRESHOLD;

  const buildingPickData = useMemo(() => {
    if (!buildingPickGeoJson?.features?.length) return null;
    return buildingPickGeoJson;
  }, [buildingPickGeoJson]);

  const buildingPickLayerIds = useMemo(
    () => (buildingPickData ? ['dd-building-pick-fill'] : []),
    [buildingPickData]
  );

  const interactiveLayerIdsCombined = useMemo(() => {
    const ids = [...buildingPickLayerIds];
    if (useClustering) ids.push('dd-clusters', 'dd-unclustered-point');
    return ids;
  }, [buildingPickLayerIds, useClustering]);

  /** Same visibility rules as ConfigPolygonLayer render — used so unified map click does not steal hits. */
  const configPolygonClickLayerIds = useMemo(() => {
    if (!showConfigPolygons) return [];
    return configPolygons.flatMap((p) => {
      if (p.noteOnly === true || p.showToClient === false) return [];
      const category = p.categoryName || p.tableName || 'Uncategorized';
      if (mapCategoryVisibility[category] === false) return [];
      return getConfigPolygonLayerIds(p.id);
    });
  }, [configPolygons, mapCategoryVisibility, showConfigPolygons]);

  const hasConfigPolygons = useMemo(
    () => configPolygons.some((p) => p.noteOnly !== true && p.showToClient !== false),
    [configPolygons]
  );

  const handleConfigPolygonsToggle = useCallback(() => {
    // Popup bi inače ostao visjeti nad poligonom kojeg više nema.
    if (showConfigPolygons) setPolygonPopup(null);
    setShowConfigPolygons(!showConfigPolygons);
  }, [showConfigPolygons]);

  const handleUnifiedMapClick = useCallback(
    (e) => {
      const map = mapRef.current;
      if (!map) return false;

      // Solar 3D layer first: klik na OSM zgradu bira je za procjenu osunčanosti.
      const solarHandler = solarClickHandlerRef.current;
      if (solarHandler && solarHandler(e)) {
        return true;
      }

      const polyLayersReady = configPolygonClickLayerIds.filter((id) => map.getLayer(id));
      if (polyLayersReady.length > 0) {
        const polyHits = map.queryRenderedFeatures(e.point, { layers: polyLayersReady });
        if (polyHits && polyHits.length > 0) {
          debugLog(DEBUG_MAP_POLYGONS, 'unified map click: polygon under cursor — skip location pick / cluster', {
            topLayerId: polyHits[0]?.layer?.id,
          });
          return false;
        }
      }

      if (buildingPickLayerIds.length > 0 && onBuildingPickById) {
        const hits = map.queryRenderedFeatures(e.point, { layers: buildingPickLayerIds });
        if (hits.length > 0) {
          const raw = hits[0].properties?.id1;
          const id = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
          if (Number.isFinite(id)) {
            onBuildingPickById(id);
            return true;
          }
        }
      }
      if (useClustering) {
        const clusterFeats = map.queryRenderedFeatures(e.point, { layers: ['dd-clusters'] });
        if (clusterFeats.length > 0) {
          const clusterId = clusterFeats[0].properties.cluster_id;
          const src = map.getSource('dd-poi-cluster');
          if (src && src.getClusterExpansionZoom) {
            src.getClusterExpansionZoom(clusterId, (err, zoom) => {
              if (err) return;
              map.easeTo({ center: clusterFeats[0].geometry.coordinates, zoom: Math.min(zoom, 18), duration: 500 });
            });
          }
          return true;
        }
        const pointFeats = map.queryRenderedFeatures(e.point, { layers: ['dd-unclustered-point'] });
        if (pointFeats.length > 0) {
          const feat = pointFeats[0];
          const [lng, lat] = feat.geometry.coordinates;
          setClusterPopup({
            lng,
            lat,
            html: feat.properties.popupHtml || `<strong>${feat.properties.name || feat.properties.category}</strong>`,
          });
          return true;
        }
      }
      if (onMapLocationPick) {
        const { lng, lat } = e.lngLat;
        onMapLocationPick(lat, lng);
        return true;
      }
      return false;
    },
    [configPolygonClickLayerIds, buildingPickLayerIds, onBuildingPickById, useClustering, onMapLocationPick]
  );

  const mapClickEnabled = Boolean(onMapLocationPick) || buildingPickLayerIds.length > 0 || useClustering || solarOn;

  const handleSolarToggle = useCallback((e) => {
    const next = typeof e === 'boolean' ? e : e?.target?.checked === true;
    setSolarOn(next);
    try {
      localStorage.setItem(STORAGE_SOLAR_3D, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  /* 3D teren. Bez nagiba se reljef ne vidi, pa ga uključivanje nagne (isti
     potez kao sloj sjena); gašenje vraća ravni pogled samo ako ni sjene nisu
     upaljene — one drže svoj nagib. Teren je PRIKAZ: sjene i osunčanost se
     i dalje računaju za ravno tlo. */
  const handleTerrainToggle = useCallback((e) => {
    const next = typeof e === 'boolean' ? e : e?.target?.checked === true;
    setTerrainOn(next);
    try {
      localStorage.setItem(STORAGE_TERRAIN_3D, next ? '1' : '0');
    } catch {
      /* ignore */
    }
    const map = mapRef.current;
    try {
      if (next && map && map.getPitch() < 30) {
        map.easeTo({ pitch: 55, bearing: map.getBearing() || -18, duration: 700 });
      } else if (!next && !solarOn && map && map.getPitch() > 5) {
        map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
      }
    } catch {
      /* karta još nije spremna */
    }
  }, [solarOn]);

  useEffect(() => {
    const loadBoundary = async () => {
      try {
        const k = typeof window !== 'undefined' ? window.keycloak : null;
        const response = await fetch(`${API_BASE_URL}/boundary/zagreb`, {
          headers: k?.token ? { Authorization: `Bearer ${k.token}` } : {},
        });
        if (!response.ok) {
          return;
        }
        const feature = await response.json();
        setBoundaryFeature(feature);
      } catch {
        // Ignore boundary load failures
      }
    };
    loadBoundary();
  }, []);

  const handleCoverageBoundaryToggle = useCallback((e) => {
    const next = e.target.checked;
    setShowCoverageBoundary(next);
    try {
      localStorage.setItem(STORAGE_SHOW_COVERAGE_BOUNDARY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  // ============================================================================
  // COMPUTED VALUES
  // ============================================================================
  
  // Helper function to process markers with category filtering
  const processMarkerWithCategory = useCallback((marker, markerIndex, index, prefix = '') => {
    // Process icon data to create iconUrl
    let iconUrl = marker.iconUrl;
    if (!iconUrl && marker.icon && marker.icon.image) {
      iconUrl = convertBase64ToDataUrl(marker.icon.image);
    }

    // Add category information to marker
    const markerWithCategory = {
      ...marker,
      category: marker.categoryName || marker.tableName || 'Uncategorized',
      categoryId: marker.categoryId,
      iconUrl: iconUrl
    };

    // Filter by selected category if any
    if (selectedCategory && markerWithCategory.category !== selectedCategory) {
      return null;
    }

    const popupKey = `${prefix}${markerIndex}-${index}`;
    const isOpen = openPopupKeyRef.current === popupKey;
    const handleOpen = () => setOpenPopupKey(popupKey);
    const handleClose = () => setOpenPopupKey(null);
    const cat = markerWithCategory.category;
    const markerOpacity = categoryOpacityRef.current[cat] ?? 1;

    return (
      <MarkerWithPopup
        key={popupKey}
        longitude={marker.reprojectedX}
        latitude={marker.reprojectedY}
        iconUrl={iconUrl}
        iconSize={marker.iconSize}
        popupContent={marker.popupContent}
        fallbackIcon={marker.fallbackIcon}
        isOpen={isOpen}
        onOpen={handleOpen}
        onClose={handleClose}
        opacity={markerOpacity}
      />
    );
  }, [selectedCategory]);
  
  const selectedBasemapUrl = BASEMAP_OPTIONS.find(basemap => basemap.value === selectedBasemap)?.url || BASEMAP_OPTIONS[0].url;
  // Dvije različite stvari, koje su se prije miješale:
  //   hasContours       — konture UOPĆE postoje → pokaži prekidače
  //   hasActiveContours — barem jedna je vidljiva → pokaži legendu
  // Da prekidači ovise o drugome, gašenjem obiju nestali bi i sami prekidači.
  const hasContours = contour.length > 0;
  const hasActiveContours = hasContours && (showPedestrianContours || showCarContours);
  

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================
  
  const handleMapLoad = useCallback((event) => {
    mapRef.current = event.target;
    onMapInstance?.(event.target);
    
    // Add error handling for tile loading - suppress "Failed to fetch" console spam
    mapRef.current.on('error', (e) => {
      if (e?.error?.message === 'Failed to fetch' && typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
    });
  }, [onMapInstance]);

  const handleBasemapChange = useCallback((basemap) => {
    setSelectedBasemap(basemap);
  }, []);
  
  const handleToggleControls = useCallback(() => {
    setShowControls(prev => !prev);
  }, []);

  const handlePedestrianToggle = useCallback((e) => {
    if (propOnPedestrianToggle) {
      propOnPedestrianToggle(e);
    } else {
      setInternalShowPedestrianContours(e.target.checked);
    }
  }, [propOnPedestrianToggle]);

  const handleCarToggle = useCallback((e) => {
    if (propOnCarToggle) {
      propOnCarToggle(e);
    } else {
      setInternalShowCarContours(e.target.checked);
    }
  }, [propOnCarToggle]);

  const handleCarRouteToggle = useCallback((e) => {
    setShowCarRoutes(e.target.checked);
  }, []);

  const handlePedestrianRouteToggle = useCallback((e) => {
    setShowPedestrianRoutes(e.target.checked);
  }, []);

  // ============================================================================
  // MARKER HANDLERS
  // ============================================================================
  
  const handleGenericMarkersAdd = useCallback((markerTypes) => {
    setGenericMarkersData(markerTypes);
    onMarkersUpdate?.(markerTypes, genericTypedMarkersData);
  }, [genericTypedMarkersData, onMarkersUpdate]);

  const handleGenericTypedMarkersAdd = useCallback((markerTypes) => {
    setGenericTypedMarkersData(markerTypes);
    onMarkersUpdate?.(genericMarkersData, markerTypes);
  }, [genericMarkersData, onMarkersUpdate]);

  // ============================================================================
  // CONTOUR HANDLERS
  // ============================================================================
  
  const handleGenericPolygonAdd = useCallback((polygonData) => {
    const newContour = {
      id: polygonData.layerId,
      sourceId: polygonData.sourceId,
      coordinates: polygonData.coordinates,
      type: polygonData.type,
      timeMinutes: polygonData.timeMinutes
    };

    setContour(prevContours => [...prevContours, newContour]);
  }, []);

  const handleClearContours = useCallback(() => {
    setContour([]);
  }, []);

  const handlePolygonAdd = useCallback((polygonData) => {
    const newPolygon = {
      id: polygonData.id,
      sourceId: polygonData.sourceId,
      coordinates: polygonData.coordinates,
      tableName: polygonData.tableName,
      columnNames: polygonData.columnNames,
      columnDisplayNames: polygonData.columnDisplayNames ?? polygonData.columnNames,
      columnValues: polygonData.columnValues,
      polygonId: polygonData.polygonId,
      type: polygonData.type,
      categoryId: polygonData.categoryId,
      categoryName: polygonData.categoryName,
      userFriendlyName: polygonData.userFriendlyName ?? polygonData.UserFriendlyName,
      iconId: polygonData.iconId,
      color: polygonData.color, // Include color from configuration
      popupContent: polygonData.popupContent,
      showToClient: polygonData.showToClient !== false,
      includeInTotals: polygonData.includeInTotals !== false,
      isInformationOnly: polygonData.isInformationOnly === true,
      onlyCountWhenContainsLocation: polygonData.onlyCountWhenContainsLocation === true,
      containsSearchedLocation: polygonData.containsSearchedLocation === true,
      locationNote: polygonData.locationNote || null,
      noteOnly: polygonData.noteOnly === true,
      coveragePercent: polygonData.coveragePercent,
      analysisRadiusMeters: polygonData.analysisRadiusMeters
    };
    setConfigPolygons(prevPolygons => {
      const exists = prevPolygons.some(p => p.id === newPolygon.id);
      if (exists) return prevPolygons;
      return [...prevPolygons, newPolygon];
    });
  }, []);

  const handleClearPolygons = useCallback(() => {
    setConfigPolygons([]);
  }, []);


  // ============================================================================
  // ROUTE HANDLERS
  // ============================================================================
  
  const handleRouteAdd = useCallback((routeData) => {
    const newRoute = {
      id: routeData.id,
      sourceId: routeData.sourceId,
      coordinates: routeData.coordinates,
      type: routeData.type,
      color: routeData.color
    };

    setRoutes((prevRoutes) => {
      const idx = prevRoutes.findIndex((r) => r.id === newRoute.id);
      if (idx >= 0) {
        const next = [...prevRoutes];
        next[idx] = newRoute;
        return next;
      }
      // Više commute ruta (jedinstven id po poslu): ne briši ostale istog tipa.
      return [...prevRoutes, newRoute];
    });
  }, []);

  const handleClearCommuteRoutes = useCallback(() => {
    setRoutes((prev) =>
      prev.filter(
        (r) =>
          !String(r.id).startsWith('commute-car-') &&
          !String(r.id).startsWith('commute-walk-')
      )
    );
  }, []);

  const handleRemoveCommuteRoutesByBase = useCallback((routeIdBase) => {
    setRoutes((prev) =>
      prev.filter(
        (r) =>
          r.id !== `commute-car-${routeIdBase}` &&
          r.id !== `commute-walk-${routeIdBase}`
      )
    );
  }, []);

  const handleToggleCommuteRouteVisibility = useCallback((routeIdBase, visible) => {
    setRoutes((prev) =>
      prev.map((r) => {
        if (
          r.id === `commute-car-${routeIdBase}` ||
          r.id === `commute-walk-${routeIdBase}`
        ) {
          return { ...r, hidden: !visible };
        }
        return r;
      })
    );
  }, []);

  // ============================================================================
  // EXPOSE METHODS TO PARENT
  // ============================================================================
  
  useImperativeHandle(ref, () => ({
    addContour: handleGenericPolygonAdd,
    clearContours: handleClearContours,
    addPolygon: handlePolygonAdd,
    clearPolygons: handleClearPolygons,
    addRoute: handleRouteAdd,
    clearCommuteRoutes: handleClearCommuteRoutes,
    removeCommuteRoutesByBase: handleRemoveCommuteRoutesByBase,
    toggleCommuteRouteVisibility: handleToggleCommuteRouteVisibility,
    setMarker: setMarker,
    setGenericMarkers: handleGenericMarkersAdd,
    setGenericTypedMarkers: handleGenericTypedMarkersAdd,
    getGenericMarkersData: () => genericMarkersData,
    getGenericTypedMarkersData: () => genericTypedMarkersData,
    getConfigPolygonsData: () => configPolygons,
    getContoursData: () => contour,
    getShowCarRoutes: () => showCarRoutes,
    getShowPedestrianRoutes: () => showPedestrianRoutes,
    setCategoryVisibility: applyAnimatedCategoryVisibility,
  }), [handleGenericPolygonAdd, handleClearContours, handlePolygonAdd, handleClearPolygons, handleRouteAdd, handleClearCommuteRoutes, handleRemoveCommuteRoutesByBase, handleToggleCommuteRouteVisibility, handleGenericMarkersAdd, handleGenericTypedMarkersAdd, genericMarkersData, genericTypedMarkersData, configPolygons, contour, showCarRoutes, showPedestrianRoutes, applyAnimatedCategoryVisibility]);

  // ============================================================================
  // RENDER
  // ============================================================================
  
  return (
    <div className="asset-map-card" style={{ marginTop: 12 }}>
      <div className="asset-map-body">
      <style>
        {`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          @keyframes ddPingPulse {
            0% { transform: scale(0.35); opacity: 0.85; }
            70% { transform: scale(2.6); opacity: 0; }
            100% { transform: scale(2.6); opacity: 0; }
          }
          .dd-map-ping {
            position: relative;
            width: 18px;
            height: 18px;
            pointer-events: none;
          }
          .dd-map-ping::before {
            content: '';
            position: absolute;
            inset: 0;
            border-radius: 50%;
            background: rgba(37, 99, 235, 0.45);
            animation: ddPingPulse 1.6s ease-out infinite;
          }
          .dd-map-ping::after {
            content: '';
            position: absolute;
            left: 50%;
            top: 50%;
            width: 11px;
            height: 11px;
            margin: -5.5px 0 0 -5.5px;
            border-radius: 50%;
            background: #2563eb;
            border: 2px solid #ffffff;
            box-shadow: 0 1px 6px rgba(15, 23, 42, 0.45);
          }
        `}
      </style>
      <Map
        initialViewState={{
          longitude: DEFAULT_POSITION[1],
          latitude: DEFAULT_POSITION[0],
          zoom: DEFAULT_ZOOM,
        }}
        style={{ width: '100%', height: '100%' }}
        mapStyle={selectedBasemapUrl}
        mapLib={maplibre}
        preserveDrawingBuffer={true}
        onLoad={handleMapLoad}
        onClick={mapClickEnabled ? handleUnifiedMapClick : undefined}
        interactiveLayerIds={interactiveLayerIdsCombined}
        maxZoom={18}
        minZoom={1}
      >
        <NavigationControl position="bottom-right" showCompass={false} />
        <ScaleControl position="bottom-left" maxWidth={120} unit="metric" />
        <div className="asset-map-controls-floating">
          {/* Brzi toggle za 3D sjene — uvijek vidljiv, i kad je ControlPanel otvoren */}
          <button
            type="button"
            className={`solar-quick-toggle${solarOn ? ' solar-active' : ''}`}
            onClick={() => handleSolarToggle(!solarOn)}
            title="3D sjene i osunčanost (OSM zgrade oko središta karte)"
            aria-pressed={solarOn}
          >
            ☀ <span>Sjene</span>
          </button>
          {hasTerrainSource() && (
            <button
              type="button"
              className={`solar-quick-toggle${terrainOn ? ' terrain-active' : ''}`}
              onClick={() => handleTerrainToggle(!terrainOn)}
              title="3D teren (reljef iz visinskog modela) — samo prikaz, izračun sjena je za ravno tlo"
              aria-pressed={terrainOn}
            >
              ⛰ <span>Teren</span>
            </button>
          )}
          {showControls ? (
            <ControlPanel
              selectedBasemap={selectedBasemap}
              onBasemapChange={handleBasemapChange}
              onToggleControls={handleToggleControls}
              hasActiveContours={hasActiveContours}
              hasContours={hasContours}
              showPedestrianContours={showPedestrianContours}
              showCarContours={showCarContours}
              onPedestrianContourToggle={handlePedestrianToggle}
              onCarContourToggle={handleCarToggle}
              showCarRoutes={showCarRoutes}
              showPedestrianRoutes={showPedestrianRoutes}
              onCarRouteToggle={handleCarRouteToggle}
              onPedestrianRouteToggle={handlePedestrianRouteToggle}
              showCoverageBoundary={showCoverageBoundary}
              onCoverageBoundaryToggle={handleCoverageBoundaryToggle}
              hasCoverageBoundary={Boolean(boundaryFeature)}
              solarOn={solarOn}
              onSolarToggle={handleSolarToggle}
              terrainOn={terrainOn}
              onTerrainToggle={hasTerrainSource() ? handleTerrainToggle : null}
              showBuildingPick={showBuildingPick}
              onBuildingPickToggle={() => setShowBuildingPick((v) => !v)}
              hasBuildingPick={Boolean(buildingPickData)}
              showPoiMarkers={showPoiMarkers}
              onPoiMarkersToggle={() => setShowPoiMarkers((v) => !v)}
              hasPoiMarkers={totalMarkerCount > 0}
              showConfigPolygons={showConfigPolygons}
              onConfigPolygonsToggle={handleConfigPolygonsToggle}
              hasConfigPolygons={hasConfigPolygons}
            />
          ) : (
            <ShowControlsButton onShowControls={handleToggleControls} />
          )}
        </div>

        {boundaryFeature && showCoverageBoundary && (
          <BoundaryLayer boundaryFeature={boundaryFeature} />
        )}

        {/* 3D teren — izvor ostaje montiran, prekidač samo pali/gasi teren. */}
        <MapTerrain3D enabled={terrainOn} />

        {/* Sjene 3D + osunčanost (OSM zgrade oko središta karte) */}
        <SolarLayer
          active={solarOn}
          mapRef={mapRef}
          clickHandlerRef={solarClickHandlerRef}
          onSolarReportChange={onSolarReportChange}
          focus={focusLocation}
        />
        {buildingPickData && showBuildingPick && (
          <Source id="dd-building-pick" type="geojson" data={buildingPickData}>
            <Layer
              id="dd-building-pick-fill"
              type="fill"
              paint={{
                'fill-color': [
                  'case',
                  [
                    'any',
                    ['==', ['get', 'sel'], true],
                    ['==', ['get', 'sel'], 'true'],
                  ],
                  '#1d4ed8',
                  '#334155',
                ],
                'fill-opacity': [
                  'case',
                  [
                    'any',
                    ['==', ['get', 'sel'], true],
                    ['==', ['get', 'sel'], 'true'],
                  ],
                  0.55,
                  0.36,
                ],
              }}
            />
            <Layer
              id="dd-building-pick-line-halo"
              type="line"
              layout={{ 'line-join': 'round', 'line-cap': 'round' }}
              paint={{
                'line-color': '#f8fafc',
                'line-width': 5,
                'line-opacity': 0.55,
              }}
            />
            <Layer
              id="dd-building-pick-line"
              type="line"
              layout={{ 'line-join': 'round', 'line-cap': 'round' }}
              paint={{
                'line-color': [
                  'case',
                  [
                    'any',
                    ['==', ['get', 'sel'], true],
                    ['==', ['get', 'sel'], 'true'],
                  ],
                  '#1e3a8a',
                  '#0f172a',
                ],
                'line-width': [
                  'case',
                  [
                    'any',
                    ['==', ['get', 'sel'], true],
                    ['==', ['get', 'sel'], 'true'],
                  ],
                  3.2,
                  2,
                ],
                'line-opacity': 0.92,
              }}
            />
          </Source>
        )}
        {marker}

        {showPoiMarkers && (useClustering ? (
          <ClusteredMarkerLayer
            sourceId="dd-poi-cluster"
            genericMarkers={genericMarkersData}
            genericTypedMarkers={genericTypedMarkersData}
            categoryVisibility={mapCategoryVisibility}
            categoryOpacity={categoryOpacity}
            mapRef={mapRef}
            popup={clusterPopup}
            onPopupOpen={setClusterPopup}
            onPopupClose={() => setClusterPopup(null)}
          />
        ) : (
          <>            {genericMarkersData.map((markers, markerIndex) => (
              markers.map((m, index) => {
                const category = m.categoryName || m.tableName || 'Uncategorized';
                const isVisible = mapCategoryVisibility[category] !== false;
                if (!isVisible || m.showToClient === false) return null;
                return processMarkerWithCategory(m, markerIndex, index, 'generic-');
              })
            ))}
            {genericTypedMarkersData.map((markers, markerIndex) => (
              markers.map((m, index) => {
                const category = m.categoryName || m.tableName || 'Uncategorized';
                const isVisible = mapCategoryVisibility[category] !== false;
                if (!isVisible || m.showToClient === false) return null;
                return processMarkerWithCategory(m, markerIndex, index, 'typed-');
              })
            ))}
          </>
        ))}
        
        {/* Routes */}
        {routes.map(routeData => {
          if (routeData.hidden) return null;
          if (routeData.type === 'car' && !showCarRoutes) return null;
          if ((routeData.type === 'pedestrian' || routeData.type === 'walk') && !showPedestrianRoutes) return null;
          return <RouteLayer key={routeData.id} routeData={routeData} />;
        })}
        
        {/* Contours */}
        {contour.map((contourData, contourIdx) => (
          <ContourLayer
            key={contourData.id}
            contourData={contourData}
            showPedestrianContours={showPedestrianContours}
            showCarContours={showCarContours}
            staggerIndex={contourIdx}
          />
        ))}
        
        {/* Configuration Polygons */}
        {showConfigPolygons && configPolygons.map(polygonData => {
          if (polygonData.noteOnly === true) return null;
          const category = polygonData.categoryName || polygonData.tableName || 'Uncategorized';
          const isVisible = mapCategoryVisibility[category] !== false;
          if (!isVisible || polygonData.showToClient === false) return null;
          return (
            <ConfigPolygonLayer 
              key={polygonData.id} 
              polygonData={polygonData}
              onPolygonPopupOpen={(popup) => setPolygonPopup(popup)}
              layerOpacity={categoryOpacity[category] ?? 1}
            />
          );
        })}

        {polygonPopup && (
          <Popup
            longitude={polygonPopup.lng}
            latitude={polygonPopup.lat}
            anchor="bottom"
            closeButton={true}
            closeOnClick={false}
            onClose={() => setPolygonPopup(null)}
            maxWidth="420px"
            className="dd-polygon-popup"
          >
            <div
              className="dd-poi-popup-body"
              style={{
                padding: '14px 16px',
                maxHeight: '360px',
                overflowY: 'auto',
                fontSize: '14px',
                lineHeight: 1.55,
                color: '#1f2937',
              }}
              dangerouslySetInnerHTML={{ __html: polygonPopup.popupContent || '' }}
            />
          </Popup>
        )}

        {/* Pulsirajući pin — highlight stavke na koju je kliknuto u Details listi */}
        {highlight && Number.isFinite(highlight?.lon) && Number.isFinite(highlight?.lat) && (
          <Marker longitude={highlight.lon} latitude={highlight.lat} anchor="center">
            <div className="dd-map-ping" />
          </Marker>
        )}

      </Map>
      </div>
    </div>
  );
});

export default AssetMap;
