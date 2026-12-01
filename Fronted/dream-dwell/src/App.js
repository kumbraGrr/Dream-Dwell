import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Marker } from 'react-map-gl/maplibre';
import 'bootstrap/dist/css/bootstrap.min.css';
import './App.css';
import { Container, Row, Col } from 'react-bootstrap';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './components/Login';
import Homepage from './components/Homepage';
import AssetMap from './components/AssetMapRefactored';
import AssetDetails from './components/Details';
import CustomerAnalysis from './components/CustomerAnalysis';
import SearchBox from './components/SearchBox';
import Manager from './components/Manager';
import SharedReportView from './components/SharedReportView';
import BottomSheet from './components/BottomSheet';

function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < breakpoint);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const handler = (e) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    setIsMobile(mq.matches);
    return () => mq.removeEventListener('change', handler);
  }, [breakpoint]);
  return isMobile;
}

// Map Page Component
const MapPage = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const isCompactDesktop = useIsMobile(1200);
  const [selectedAddress, setSelectedAddress] = useState(null);
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [selectedAddressDetails, setSelectedAddressDetails] = useState(null);
  /** Nakon geokoda: građevine u radijusu + sidro za „samo adresa” ({@link SearchBox}) */
  const [nearbyBuildingsCtx, setNearbyBuildingsCtx] = useState(null);
  /** Nakon „Pokreni analizu”: samo adresa → bez poligona; građevina → na karti samo taj footprint */
  const [locationAnalysisTarget, setLocationAnalysisTarget] = useState(null);
  /**
   * GeoJSON tlocrta zgrade koju analiza opisuje, zamrznut u trenutku pokretanja
   * analize. Null kad je predmet gola adresa. Ulazi u ocjenu preko
   * `Details → ScoreResults → Score/for-location`; v. handleRunLocationAnalysis.
   */
  const [analysisBuildingGeometry, setAnalysisBuildingGeometry] = useState(null);
  const [genericMarkers, setGenericMarkers] = useState([]);
  const [genericTypedMarkers, setGenericTypedMarkers] = useState([]);
  const [configPolygons, setConfigPolygons] = useState([]);
  const [contours, setContours] = useState([]);
  const [showPedestrianContours, setShowPedestrianContours] = useState(true);
  const [showCarContours, setShowCarContours] = useState(true);
  const [showCarRoutes, setShowCarRoutes] = useState(true);
  const [showPedestrianRoutes, setShowPedestrianRoutes] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [mapInstance, setMapInstance] = useState(null);
  const [mapPanePercent, setMapPanePercent] = useState(42);
  const isDraggingRef = useRef(false);
  const splitContainerRef = useRef(null);
  const [marker, setMarker] = useState(null);
  /** Strategijska karta buke (WMS) — dohvat u panelu detalja */
  const [zagrebSkbWmsInfo, setZagrebSkbWmsInfo] = useState(null);
  /* Osunčanost odabrana na karti, kad korisnik kvačicom traži da uđe u
     izvještaj. Živi ovdje jer karta i Details su sestre, ne roditelj i dijete. */
  const [solarReport, setSolarReport] = useState(null);

  const handleAddressSelect = useCallback((address, location, addressDetails) => {
    assetMapRef.current?.clearCommuteRoutes?.();
    setSelectedAddress(address);
    setSelectedLocation(location);
    setSelectedAddressDetails(addressDetails || null);
    setNearbyBuildingsCtx(null);
    setLocationAnalysisTarget(null);
    // Tlocrt prethodne adrese mora pasti zajedno s ciljem analize — inače bi
    // sljedeća ocjena zonsko sadržavanje računala preko TUĐE zgrade.
    setAnalysisBuildingGeometry(null);
    setZagrebSkbWmsInfo(null);
  }, []);

  const handleNearbyBuildingsLoaded = useCallback(({ lat, lon, buildings, error }) => {
    setNearbyBuildingsCtx({
      anchor: { lat, lon },
      buildings: Array.isArray(buildings) ? buildings : [],
      error: error || null,
      selectedId: null,
    });
  }, []);

  const handleMarkersUpdate = (generic, typed) => {
    setGenericMarkers(generic);
    setGenericTypedMarkers(typed);
  };

  // Get raw data from AssetMap for Details component
  const getMarkersData = () => {
    if (assetMapRef.current) {
      return {
        genericMarkers: assetMapRef.current.getGenericMarkersData(),
        genericTypedMarkers: assetMapRef.current.getGenericTypedMarkersData(),
        configPolygons: assetMapRef.current.getConfigPolygonsData()
      };
    }
    return { genericMarkers: [], genericTypedMarkers: [], configPolygons: [] };
  };

  const handleLoadingChange = (loading) => {
    setIsLoading(loading);
  };

  const handleMapInstance = (map) => {
    setMapInstance(map);
  };

  const assetMapRef = useRef(null);
  const searchBoxRef = useRef(null);
  /** Klik na kartu za lokaciju samo kad korisnik uključi checkbox u SearchBoxu */
  const [mapClickSearchEnabled, setMapClickSearchEnabled] = useState(false);

  const handleMapLocationPick = useCallback((lat, lon) => {
    if (searchBoxRef.current?.isBlockingMapLocationPick?.()) return;
    searchBoxRef.current?.selectLocationFromMap?.(lat, lon);
  }, []);

  useEffect(() => {
    const handleMouseMove = (event) => {
      if (!isDraggingRef.current || !splitContainerRef.current) {
        return;
      }
      const rect = splitContainerRef.current.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const percent = (x / rect.width) * 100;
      const clamped = Math.min(80, Math.max(35, percent));
      setMapPanePercent(clamped);
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    if (isCompactDesktop && !isMobile) {
      setMapPanePercent(52);
    }
  }, [isCompactDesktop, isMobile]);

  // Handlers that will be connected to AssetMap
  const handleAddContour = useCallback((polygonData) => {
    if (assetMapRef.current) {
      assetMapRef.current.addContour(polygonData);
    }
  }, []);

  const handleClearContours = useCallback(() => {
    if (assetMapRef.current) {
      assetMapRef.current.clearContours();
    }
  }, []);

  const handleAddPolygon = useCallback((polygonData) => {
    if (assetMapRef.current) {
      assetMapRef.current.addPolygon(polygonData);
      // Sync polygons after adding
      setTimeout(() => {
        if (assetMapRef.current) {
          const polygons = assetMapRef.current.getConfigPolygonsData();
          setConfigPolygons(polygons);
        }
      }, 100);
    }
  }, []);

  const handleClearPolygons = useCallback(() => {
    if (assetMapRef.current) {
      assetMapRef.current.clearPolygons();
      setConfigPolygons([]);
    }
  }, []);

  const handleAddRoute = useCallback((routeData) => {
    if (assetMapRef.current) {
      assetMapRef.current.addRoute(routeData);
    }
  }, []);

  const handleRemoveCommuteRoute = useCallback((routeIdBase) => {
    assetMapRef.current?.removeCommuteRoutesByBase?.(routeIdBase);
  }, []);

  const handleToggleCommuteRouteVisibility = useCallback((routeIdBase, visible) => {
    assetMapRef.current?.toggleCommuteRouteVisibility?.(routeIdBase, visible);
  }, []);

  const handleSetMarker = useCallback((markerData) => {
    if (assetMapRef.current) {
      assetMapRef.current.setMarker(markerData);
    }
  }, []);

  const homeMarkerElement = useCallback(
    (lat, lon) => (
      <Marker longitude={lon} latitude={lat} anchor="bottom">
        <img src="/home.png" alt="" style={{ width: '40px', height: '40px' }} />
      </Marker>
    ),
    []
  );

  const handlePickNearbyBuilding = useCallback(
    (b) => {
      const clat = Number(b.centroidLat ?? b.CentroidLat);
      const clon = Number(b.centroidLon ?? b.CentroidLon);
      if (Number.isNaN(clat) || Number.isNaN(clon)) return;
      const id = b.id1 ?? b.Id1;
      if (locationAnalysisTarget?.kind === 'address') {
        setLocationAnalysisTarget(null);
      } else if (
        locationAnalysisTarget?.kind === 'building' &&
        id != null &&
        id !== locationAnalysisTarget.id1
      ) {
        setLocationAnalysisTarget(null);
      }
      setSelectedLocation({ lat: clat, lon: clon });
      handleSetMarker(homeMarkerElement(clat, clon));
      setNearbyBuildingsCtx((prev) =>
        prev ? { ...prev, selectedId: id ?? null } : prev
      );
      if (mapInstance?.flyTo) {
        mapInstance.flyTo({ center: [clon, clat], zoom: 17, duration: 900 });
      }
    },
    [mapInstance, homeMarkerElement, handleSetMarker, locationAnalysisTarget]
  );

  const handleUseGeocodePointOnly = useCallback(() => {
    const anchor = nearbyBuildingsCtx?.anchor;
    if (!anchor) return;
    const { lat, lon } = anchor;
    setSelectedLocation({ lat, lon });
    handleSetMarker(homeMarkerElement(lat, lon));
    if (mapInstance?.flyTo) {
      mapInstance.flyTo({ center: [lon, lat], zoom: 13, duration: 800 });
    }
    setNearbyBuildingsCtx((prev) => prev ? { ...prev, selectedId: null } : prev);
    setLocationAnalysisTarget(null);
  }, [nearbyBuildingsCtx, mapInstance, homeMarkerElement, handleSetMarker]);

  const handleDismissNearbyBuildings = useCallback(() => {
    setNearbyBuildingsCtx(null);
  }, []);

  const buildingPickGeoJson = useMemo(() => {
    if (!nearbyBuildingsCtx?.buildings?.length) {
      return { type: 'FeatureCollection', features: [] };
    }
    if (locationAnalysisTarget?.kind === 'address') {
      return { type: 'FeatureCollection', features: [] };
    }
    let list = nearbyBuildingsCtx.buildings;
    if (locationAnalysisTarget?.kind === 'building') {
      const aid = locationAnalysisTarget.id1;
      list = list.filter((b) => (b.id1 ?? b.Id1) === aid);
    }
    const features = list
      .map((b) => {
        const g = b.geometry || b.Geometry;
        const id = b.id1 ?? b.Id1;
        if (!g?.type) return null;
        return {
          type: 'Feature',
          properties: {
            id1: id,
            sel: id === nearbyBuildingsCtx.selectedId,
          },
          geometry: g,
        };
      })
      .filter(Boolean);
    return { type: 'FeatureCollection', features };
  }, [nearbyBuildingsCtx, locationAnalysisTarget]);

  const handleBuildingMapPickById = useCallback(
    (id1) => {
      const b = nearbyBuildingsCtx?.buildings?.find((x) => (x.id1 ?? x.Id1) === id1);
      if (b) handlePickNearbyBuilding(b);
    },
    [nearbyBuildingsCtx, handlePickNearbyBuilding]
  );

  const handleRunLocationAnalysis = useCallback(() => {
    if (!selectedLocation) return;
    const selId = nearbyBuildingsCtx?.selectedId ?? null;
    // If a building is selected, pass its footprint geometry to the analysis
    // backend so polygon-on-polygon overlap (not point-in-polygon) is used for
    // zone / settlement / land-use containment checks. Without this, clicks
    // near a building edge can land in the wrong settlement on the report.
    let buildingGeometry = null;
    if (selId != null && nearbyBuildingsCtx?.buildings?.length) {
      setLocationAnalysisTarget({ kind: 'building', id1: selId });
      const b = nearbyBuildingsCtx.buildings.find((x) => (x.id1 ?? x.Id1) === selId);
      const g = b?.geometry || b?.Geometry;
      if (g && g.type) buildingGeometry = g;
    } else {
      setLocationAnalysisTarget({ kind: 'address' });
    }
    // Tlocrt više nije samo ulaz u dohvat POI-a — ide i u OCJENU
    // (`Score/for-location`), pa mora preživjeti ovaj poziv i doći do
    // ScoreResults. Dok je bio lokalna varijabla, ocjena je zonsko sadržavanje
    // računala po točki iako je karta imala tlocrt.
    setAnalysisBuildingGeometry(buildingGeometry);
    searchBoxRef.current?.runLocationAnalysis?.(
      selectedLocation.lat,
      selectedLocation.lon,
      buildingGeometry
    );
  }, [selectedLocation, nearbyBuildingsCtx]);

  const handleSetGenericMarkers = useCallback((markerTypes) => {
    if (assetMapRef.current) {
      assetMapRef.current.setGenericMarkers(markerTypes);
    }
  }, []);

  const handleSetGenericTypedMarkers = useCallback((markerTypes) => {
    if (assetMapRef.current) {
      assetMapRef.current.setGenericTypedMarkers(markerTypes);
    }
  }, []);

  /** Privremeni pulsirajući pin na karti — highlight stavke na koju je kliknuto. */
  const [mapPing, setMapPing] = useState(null);

  useEffect(() => {
    if (!mapPing) return undefined;
    const t = setTimeout(() => setMapPing(null), 6500);
    return () => clearTimeout(t);
  }, [mapPing]);

  const handleItemClick = (item) => {
    if (mapInstance) {
      if (item.type === 'polygon' && Array.isArray(item.coordinates) && item.coordinates.length > 0) {
        // Support both polygon coordinate shapes:
        // - [[lon, lat], ...] (single ring)
        // - [[[lon, lat], ...], ...] (GeoJSON polygon rings)
        const first = item.coordinates[0];
        const ring = Array.isArray(first?.[0]) ? first : item.coordinates;
        const validCoords = (Array.isArray(ring) ? ring : []).filter(
          (c) => Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number'
        );

        if (validCoords.length > 0) {
          let minLon = Infinity;
          let minLat = Infinity;
          let maxLon = -Infinity;
          let maxLat = -Infinity;

          validCoords.forEach(([lon, lat]) => {
            if (lon < minLon) minLon = lon;
            if (lat < minLat) minLat = lat;
            if (lon > maxLon) maxLon = lon;
            if (lat > maxLat) maxLat = lat;
          });

          const isSinglePoint = minLon === maxLon && minLat === maxLat;
          if (isSinglePoint) {
            mapInstance.flyTo({
              center: [minLon, minLat],
              zoom: 16,
            });
          } else {
            mapInstance.fitBounds(
              [[minLon, minLat], [maxLon, maxLat]],
              { padding: 80, maxZoom: 16, duration: 800 }
            );
          }
          setMapPing({ lon: (minLon + maxLon) / 2, lat: (minLat + maxLat) / 2 });
        }
      } else if (
        typeof item.reprojectedX === 'number' &&
        typeof item.reprojectedY === 'number' &&
        !Number.isNaN(item.reprojectedX) &&
        !Number.isNaN(item.reprojectedY)
      ) {
        mapInstance.flyTo({
          center: [item.reprojectedX, item.reprojectedY],
          zoom: 16,
        });
        setMapPing({ lon: item.reprojectedX, lat: item.reprojectedY });
      }
    }
  };

  const handleCategoryVisibilityChange = (category, isVisible) => {
    if (assetMapRef.current) {
      assetMapRef.current.setCategoryVisibility(category, isVisible);
    }
  };

  // Sync polygons and contours from AssetMap periodically
  useEffect(() => {
    const interval = setInterval(() => {
      if (assetMapRef.current) {
        const polygons = assetMapRef.current.getConfigPolygonsData();
        setConfigPolygons(polygons);
        const contoursData = assetMapRef.current.getContoursData();
        setContours(contoursData || []);
        setShowCarRoutes(assetMapRef.current.getShowCarRoutes?.() ?? true);
        setShowPedestrianRoutes(assetMapRef.current.getShowPedestrianRoutes?.() ?? true);
      }
    }, 500); // Check every 500ms

    return () => clearInterval(interval);
  }, []);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const detailsNode = (
    <AssetDetails 
      selectedAddress={selectedAddress}
      selectedLocation={selectedLocation}
      selectedAddressDetails={selectedAddressDetails}
      genericMarkers={genericMarkers}
      genericTypedMarkers={genericTypedMarkers}
      configPolygons={configPolygons}
      analysisBuildingGeometry={analysisBuildingGeometry}
      analysisStarted={locationAnalysisTarget != null}
      contours={contours}
      showPedestrianContours={showPedestrianContours}
      showCarContours={showCarContours}
      onPedestrianContourToggle={(e) => setShowPedestrianContours(e.target.checked)}
      onCarContourToggle={(e) => setShowCarContours(e.target.checked)}
      showCarRoutes={showCarRoutes}
      showPedestrianRoutes={showPedestrianRoutes}
      isLoading={isLoading}
      mapInstance={mapInstance}
      onItemClick={handleItemClick}
      onCategoryVisibilityChange={handleCategoryVisibilityChange}
      onAddCommuteRoute={handleAddRoute}
      onRemoveCommuteRoute={handleRemoveCommuteRoute}
      onToggleCommuteRouteVisibility={handleToggleCommuteRouteVisibility}
      assetMapRef={assetMapRef}
      nearbyBuildingsCtx={nearbyBuildingsCtx}
      onPickNearbyBuilding={handlePickNearbyBuilding}
      onUseGeocodePointOnly={handleUseGeocodePointOnly}
      onDismissNearbyBuildings={handleDismissNearbyBuildings}
      onRunLocationAnalysis={handleRunLocationAnalysis}
      zagrebSkbWmsInfo={zagrebSkbWmsInfo}
      onZagrebSkbWmsInfoChange={setZagrebSkbWmsInfo}
      solarReport={solarReport}
    />
  );

  const mapNode = (
    <AssetMap 
      ref={assetMapRef}
      onMapLocationPick={mapClickSearchEnabled ? handleMapLocationPick : undefined}
      onMarkersUpdate={handleMarkersUpdate}
      onLoadingChange={handleLoadingChange}
      onMapInstance={handleMapInstance}
      showPedestrianContours={showPedestrianContours}
      showCarContours={showCarContours}
      onPedestrianContourToggle={(e) => setShowPedestrianContours(e.target.checked)}
      onCarContourToggle={(e) => setShowCarContours(e.target.checked)}
      buildingPickGeoJson={buildingPickGeoJson}
      onBuildingPickById={handleBuildingMapPickById}
      highlight={mapPing}
      // 3D zgrade se dohvaćaju oko adrese, ne oko kamere (SolarLayer `focus`).
      focusLocation={selectedLocation}
      /* Bez ovoga sekcija osunčanosti NE MOŽE ući u izvještaj, i to bez ijedne
         greške: `solarReport` je stajao u stanju, prosljeđivao se u `Details` i
         dalje u model — ali ga nitko nije postavljao. `SolarLayer` uz to gasi i
         samu kvačicu „u izvještaj" kad ovaj poziv nedostaje
         (`onInReportToggle={onSolarReportChange ? setInReport : null}`), pa je
         korisnik kvačicu mogao kliknuti bez ikakvog učinka. */
      onSolarReportChange={setSolarReport}
    />
  );

  /* ── Single tree for both layouts ───────────────────────────────────
   *
   * There used to be `if (isMobile) return (<mobile tree/>)` here followed by a
   * separate desktop tree. Because the two trees had different shapes, crossing
   * the 768 px breakpoint — which happens simply by maximising the browser
   * window — made React unmount and remount AssetMap and SearchBox.
   *
   * That is destructive rather than cosmetic: the isochrones, config polygons
   * and markers all live in AssetMap's `useState`, so they reset to empty and
   * the map went blank with no console error. SearchBox lost its `suggestions`
   * and `query` the same way, which is why the address dropdown vanished.
   *
   * Now there is ONE tree. `isMobile` only switches styles and class names, so
   * every component instance — and its state — survives a resize.
   * ────────────────────────────────────────────────────────────────── */

  const searchBoxNode = (
    <SearchBox
      ref={searchBoxRef}
      map={mapInstance}
      setMarker={handleSetMarker}
      setGenericMarkers={handleSetGenericMarkers}
      setGenericTypedMarkers={handleSetGenericTypedMarkers}
      addContour={handleAddContour}
      addPolygon={handleAddPolygon}
      clearContours={handleClearContours}
      clearPolygons={handleClearPolygons}
      addRoute={handleAddRoute}
      onAddressSelect={handleAddressSelect}
      onNearbyBuildingsLoaded={handleNearbyBuildingsLoaded}
      onLoadingChange={handleLoadingChange}
      mapClickSearchEnabled={mapClickSearchEnabled}
      onMapClickSearchEnabledChange={setMapClickSearchEnabled}
    />
  );

  /* ── Design tokens (matches Homepage) ─────────────────────────────── */
  const brand      = '#2563eb';
  const brandDark  = '#1d4ed8';
  const ink        = '#0b1220';
  const textMuted  = '#475569';
  const textFaint  = '#94a3b8';
  const border     = 'rgba(15,23,42,0.08)';
  const surface    = '#ffffff';

  // Mobile is treated as an extreme of the compact layout: same tree, stacked.
  const stacked = isCompactDesktop || isMobile;

  return (
    <div
      className={isMobile ? 'App map-page dd-mobile' : 'App map-page'}
      style={{ height: '100vh', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
    >
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header style={{
        background: 'rgba(255,255,255,0.95)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        borderBottom: `1px solid ${border}`,
        padding: stacked ? '8px 12px' : '0 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: stacked ? 'wrap' : 'nowrap',
        gap: isMobile ? 8 : 16,
        height: stacked ? 'auto' : 48,
        minHeight: stacked ? 56 : 48,
        boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
        flexShrink: 0,
        // `backdrop-filter` makes this header a stacking context, so the search
        // suggestions' own z-index:1000 cannot escape it. Without a z-index
        // here the header is a z-index:auto flex item painted BEFORE <main>,
        // and the address dropdown rendered behind the map — invisible at any
        // width above the mobile breakpoint, where CSS
        // `.dd-mobile-header { z-index: 100 }` used to compensate.
        // Must stay above the details pane (z-index: 10).
        position: 'relative',
        zIndex: 1100,
      }}>
        {/* Left: logo + nav */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0, minWidth: 0 }}>
          <div
            onClick={() => navigate('/home')}
            style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', textDecoration: 'none' }}
          >
            <div style={{
              width: 30, height: 30, borderRadius: 8,
              background: `linear-gradient(135deg, ${brand}, ${brandDark})`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'white', fontWeight: 900, fontSize: 14,
              boxShadow: '0 2px 8px rgba(37,99,235,0.25)',
              flexShrink: 0,
            }}>D</div>
            <span style={{ fontSize: 16, fontWeight: 800, color: ink, letterSpacing: '-0.02em' }}>
              DreamDwell
            </span>
          </div>

          {/* Nav pills — hidden on phones, but kept mounted so the header
              children keep stable indices across the breakpoint. */}
          <div style={{ display: isMobile ? 'none' : 'flex', alignItems: 'center', gap: 2, marginLeft: 4 }}>
            {/* Karta (active) */}
            <span style={{
              fontSize: 13, fontWeight: 600, color: brand,
              background: 'rgba(37,99,235,0.08)',
              padding: '4px 12px', borderRadius: 999,
            }}>Karta</span>

            <button
              onClick={() => navigate('/manager')}
              style={{
                fontSize: 13, fontWeight: 600, color: textMuted,
                background: 'transparent', border: 'none', cursor: 'pointer',
                padding: '4px 12px', borderRadius: 999,
                transition: 'all .15s',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(15,23,42,0.04)'; e.currentTarget.style.color = ink; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = textMuted; }}
            >Upravljanje</button>
          </div>
        </div>

        {/* Center: SearchBox — ONE instance for every layout. */}
        <div
          style={{
            flex: stacked ? '1 1 100%' : '1 1 auto',
            order: stacked ? 3 : 0,
            maxWidth: stacked ? '100%' : 560,
            minWidth: stacked ? 0 : 200,
          }}
        >
          {searchBoxNode}
        </div>

        {/* Right: user pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, marginLeft: stacked ? 'auto' : 0 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            background: surface, border: `1px solid ${border}`,
            borderRadius: 999, padding: '4px 12px 4px 4px',
            boxShadow: '0 1px 3px rgba(15,23,42,0.06)',
            cursor: 'default',
          }}>
            <span style={{
              width: 26, height: 26, borderRadius: '50%',
              background: `linear-gradient(135deg, ${brand}, ${brandDark})`,
              color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11, fontWeight: 700, flexShrink: 0,
            }}>{(user?.name || '?').trim().slice(0, 1).toUpperCase()}</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: textMuted, display: stacked ? 'none' : 'inline' }}>
              {user?.name || 'User'}
            </span>
          </div>
          <button
            onClick={handleLogout}
            style={{
              background: 'transparent', border: `1px solid ${border}`,
              borderRadius: 8, padding: '5px 10px', cursor: 'pointer',
              fontSize: 12, fontWeight: 600, color: textFaint,
              transition: 'all .15s',
              display: 'flex', alignItems: 'center', gap: 4,
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#dc2626'; e.currentTarget.style.borderColor = '#fecaca'; e.currentTarget.style.background = '#fef2f2'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = textFaint; e.currentTarget.style.borderColor = border; e.currentTarget.style.background = 'transparent'; }}
            title="Odjava"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        </div>
      </header>

      {/* ── Split pane ─────────────────────────────────────────────────── */}
      <main style={{ flex: 1, overflow: 'hidden' }}>
        <div
          ref={splitContainerRef}
          style={{
            display: 'flex',
            flexDirection: stacked ? 'column' : 'row',
            width: '100%',
            height: '100%',
          }}
        >
          {/* Map pane. On phones the details sheet floats over it, so the map
              takes the full height instead of a stacked 52 %. */}
          <div
            style={{
              width: stacked ? '100%' : `${mapPanePercent}%`,
              height: isMobile ? '100%' : stacked ? '52%' : '100%',
              minHeight: stacked && !isMobile ? 260 : 0,
              minWidth: stacked ? 0 : 420,
              overflow: 'hidden',
            }}
          >
            {mapNode}
          </div>

          {/* Separator */}
          {!stacked && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={() => { isDraggingRef.current = true; }}
              style={{
                width: 5,
                cursor: 'col-resize',
                background: '#e2e8f0',
                transition: 'background .15s, width .15s',
                flexShrink: 0,
                position: 'relative',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#94a3b8'; e.currentTarget.style.width = '6px'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = '#e2e8f0'; e.currentTarget.style.width = '5px'; }}
              title="Povuci za promjenu veličine"
            />
          )}

          {/* Details pane. BottomSheet is always mounted: on phones it is the
              draggable sheet, elsewhere a plain pane. Same component instance
              either way, so Details keeps its state (commute jobs, expanded
              categories) when the window is resized across a breakpoint. */}
          <BottomSheet
            active={isMobile}
            inactiveStyle={{
              width: stacked ? '100%' : `${100 - mapPanePercent}%`,
              height: stacked ? '48%' : '100%',
              minWidth: stacked ? 0 : 360,
              minHeight: 0,
              position: 'relative',
              zIndex: 10,
              backgroundColor: '#ffffff',
              borderLeft: stacked ? 'none' : `1px solid ${border}`,
              borderTop: stacked ? `1px solid ${border}` : 'none',
            }}
          >
            <div
              className="asset-details-container"
              style={isMobile ? { border: 'none', boxShadow: 'none', borderRadius: 0 } : undefined}
            >
              {detailsNode}
            </div>
          </BottomSheet>
        </div>
      </main>
    </div>
  );
};

function App() {
  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/home" element={
            <ProtectedRoute>
              <Homepage />
            </ProtectedRoute>
          } />
          <Route path="/map" element={
            <ProtectedRoute>
              <MapPage />
            </ProtectedRoute>
          } />
          <Route path="/manager" element={
            <ProtectedRoute>
              <Manager />
            </ProtectedRoute>
          } />
          <Route path="/report/:id" element={<SharedReportView />} />
          {/* Kupčeva stranica. NAMJERNO izvan ProtectedRoute: kupac nema
              Keycloak račun, vjerodajnica je token u fragmentu linka
              (`/analiza#t=...`). Provjeru radi sama stranica preko
              /api/customer/session. */}
          <Route path="/analiza" element={<CustomerAnalysis />} />
          <Route path="/" element={<Navigate to="/home" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
