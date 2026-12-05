import React, { useState, useCallback, useRef, forwardRef, useImperativeHandle } from 'react';
import { Marker } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { decodeValhallaShape } from '../utils/routeUtils';
import { computeIsochroneBoundsFromContourResponses } from '../utils/mapContourBounds';
import { useTranslation } from 'react-i18next';
import API_BASE_URL from '../config/api';
import { DEBUG_MAP_POLYGONS, debugLog } from '../utils/frontendDebug';
import { normalizeGeocodingResponse } from '../utils/normalizeGeocodingResponse';
/* Dohvat POI-ja (točke + poligoni) i reprojekcija HTRS96→WGS84 — jedan izvod,
   dijeli ga i ScoreTuner (zadaća „ekran za ugađanje ocjene", korak 1). */
import { fetchLocationPois } from '../utils/fetchLocationPois';

function apiAuthHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// SearchBox Component — ref.runLocationAnalysis(lat,lon) pokreće POI, poligone, izohrone (nakon odabira lokacije)
const SearchBox = forwardRef(({
  map, 
  setMarker, 
  setGenericMarkers, 
  setGenericTypedMarkers,
  addContour,
  addPolygon,
  clearContours,
  clearPolygons,
  addRoute,
  onAddressSelect,
  /** Nakon odabira adrese: učitaj građevine u radijusu (glavna karta → App / Details). */
  onNearbyBuildingsLoaded = null,
  onLoadingChange,
  /** Kad je true, klik na kartu postavlja lokaciju (App prosljeđuje onMapLocationPick). */
  mapClickSearchEnabled = false,
  onMapClickSearchEnabledChange = null,
}, ref) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [error, setError] = useState(null);
  const [routeMode, setRouteMode] = useState(false);
  const [startPoint, setStartPoint] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const rootRef = useRef(null);

  const routePickBlockRef = useRef({ routeMode: false, startPoint: null });
  const analysisRunRef = useRef(0);
  const locationSelectionRef = useRef(0);
  const onLoadingChangeRef = useRef(onLoadingChange);
  routePickBlockRef.current = { routeMode, startPoint };
  onLoadingChangeRef.current = onLoadingChange;

  React.useEffect(() => () => {
    analysisRunRef.current += 1;
    locationSelectionRef.current += 1;
    if (onLoadingChangeRef.current) onLoadingChangeRef.current(false);
  }, []);

  // Klik izvan search boxa (input + dropdown) zatvara preporuke.
  React.useEffect(() => {
    if (!suggestions || suggestions.length === 0) return;

    const onMouseDown = (e) => {
      const root = rootRef.current;
      if (!root) return;
      if (!root.contains(e.target)) {
        setSuggestions([]);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [suggestions]);

  const handleSearch = async () => {
    setError(null);
    setSuggestions([]);
    const q = (query || '').trim();
    if (!q) {
      setSuggestions([{ display_name: t('searchBox.enterAddressHint', 'Upišite adresu za pretragu.'), isNoResults: true }]);
      return;
    }
    setIsLoading(true);
    if (onLoadingChange) onLoadingChange(true);
    
    try {
      const response = await fetch(`${API_BASE_URL}/Geocoding/raw-forward?q=${encodeURIComponent(q)}&format=json`);
      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }
      const payload = await response.json();
      const { results, error: upstreamError } = normalizeGeocodingResponse(payload);
      if (upstreamError) {
        throw new Error(upstreamError);
      }
      if (results.length === 0) {
        setSuggestions([{ display_name: t('common.noResults'), isNoResults: true }]);
      } else {
        setSuggestions(results);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
      if (onLoadingChange) onLoadingChange(false);
    }
  };

  const applySelectedLocation = useCallback(
    async (lat, lon, displayName, addressDetails = null) => {
      const selectionId = ++locationSelectionRef.current;
      const isCurrentSelection = () => locationSelectionRef.current === selectionId;
      // Selecting a new address invalidates any analysis still writing layers
      // for the previous address.
      analysisRunRef.current += 1;
      setError(null);
      setStartPoint({ lat, lon });
      setQuery(displayName);

      if (onAddressSelect) {
        onAddressSelect(displayName, { lat, lon }, addressDetails);
      }

      setMarker(
        <Marker longitude={lon} latitude={lat} anchor="bottom">
          <img src="/home.png" alt="Home Icon" style={{ width: '40px', height: '40px' }} />
        </Marker>
      );

      if (map?.flyTo) {
        map.flyTo({
          center: [lon, lat],
          zoom: 16,
        });
      }

      if (onLoadingChange) onLoadingChange(true);

      if (clearContours) clearContours();
      if (clearPolygons) clearPolygons();

      const loadBuildingsNear = async () => {
        if (!onNearbyBuildingsLoaded) return;
        try {
          const params = new URLSearchParams({
            latitude: String(lat),
            longitude: String(lon),
            radiusMeters: '200',
            limit: '40',
          });
          const res = await fetch(`${API_BASE_URL}/Buildings/near?${params}`, { headers: apiAuthHeaders() });
          if (!isCurrentSelection()) return;
          if (!res.ok) {
            onNearbyBuildingsLoaded({
              lat,
              lon,
              buildings: [],
              error: res.status === 401 ? 'unauthorized' : `http_${res.status}`,
            });
            return;
          }
          const data = await res.json();
          if (!isCurrentSelection()) return;
          onNearbyBuildingsLoaded({
            lat,
            lon,
            buildings: Array.isArray(data) ? data : [],
          });
        } catch {
          if (!isCurrentSelection()) return;
          onNearbyBuildingsLoaded({ lat, lon, buildings: [], error: 'network' });
        }
      };

      try {
        await loadBuildingsNear();
      } catch {
        /* ignore */
      } finally {
        if (isCurrentSelection()) {
          setIsLoading(false);
          if (onLoadingChange) onLoadingChange(false);
        }
      }

      if (isCurrentSelection()) setSuggestions([]);
    },
    [
      map,
      onAddressSelect,
      setMarker,
      onLoadingChange,
      clearContours,
      clearPolygons,
      onNearbyBuildingsLoaded,
    ]
  );

  const handleSuggestionClick = async (suggestion) => {
    if (suggestion.isNoResults || !suggestion.lat || !suggestion.lon) {
      return;
    }

    const lat = parseFloat(suggestion.lat);
    const lon = parseFloat(suggestion.lon);

    if (isNaN(lat) || isNaN(lon)) {
      setError(t('searchBox.invalidCoordinates'));
      return;
    }

    await applySelectedLocation(lat, lon, suggestion.display_name, suggestion.address || null);
  };

  const findTypedGenericPoints = async (lat, lon, setMarkers, buildingGeometry = null, isCurrent = () => true) => {
    try {
      /* Dohvat i reprojekcija žive u `utils/fetchLocationPois` — JEDAN izvod
         transformacije (proj4 je bio kopiran na dva mjesta, a točke su jednom
         zbog toga završile na ekvatoru) i dva pozivatelja: SearchBox i
         ScoreTuner. Ovdje je samo preslikavanje u markere; oblik koji se
         prosljeđuje dalje nije mijenjan. */
      // Samo točke: pad poligona ne smije pobrisati sadržaje (v. fetchLocationPois).
      const { pointGroups } = await fetchLocationPois(lat, lon, { buildingGeometry, polygons: false });

      const newMarkers = [];
      for (const element of pointGroups) {
        const points = Array.isArray(element.pointGenericModel)
          ? element.pointGenericModel
          : [];
        if (points.length === 0) continue;

        const oneTypeMarkers = points.map((el) => {
          let popupContent = createPopupContent(el.columnValues, element.columnNames);
          if (element.locationNote) {
            popupContent += `<div style="margin-top:8px;padding:8px 10px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:6px;font-size:13px;color:#374151;"><strong>Note:</strong> ${escapeHtml(String(element.locationNote))}</div>`;
          }

          const iconUrl = element.image;
          const iconSize = [25, 25];

          return {
            reprojectedX: el.reprojectedX,
            reprojectedY: el.reprojectedY,
            iconUrl,
            iconSize,
            popupContent,
            tableName: element.tableName,
            columnNames: element.columnNames,
            columnValues: el.columnValues,
            id: el.id,
            type: el.type,
            categoryId: element.categoryId,
            categoryName: element.categoryName,
            userFriendlyName: element.userFriendlyName ?? element.UserFriendlyName,
            iconId: element.iconId,
            showToClient: element.showToClient !== false,
            includeInTotals: element.includeInTotals !== false,
            containsSearchedLocation: element.containsSearchedLocation === true,
            locationNote: element.locationNote || null,
          };
        });

        newMarkers.push(oneTypeMarkers);
      }
      if (isCurrent()) setMarkers(newMarkers);
    } catch (err) {
      console.error('Error fetching points:', err);
      throw err;
    }
  };

  const findTypedGenericPolygons = async (lat, lon, addPolygonCallback, buildingGeometry = null, isCurrent = () => true) => {
    try {
      const { polygonGroups } = await fetchLocationPois(lat, lon, { buildingGeometry, points: false });

      for (const element of polygonGroups) {
        const polygons = Array.isArray(element.polygonGenericModel)
          ? element.polygonGenericModel
          : [];
        
        if (polygons.length === 0) {
          if (element.locationNote && addPolygonCallback && isCurrent()) {
            addPolygonCallback({
              id: `polygon-note-${element.tableName}`,
              sourceId: `polygon-note-source-${element.tableName}`,
              tableName: element.tableName,
              categoryId: element.categoryId,
              categoryName: element.categoryName,
              userFriendlyName: element.userFriendlyName ?? element.UserFriendlyName,
              iconId: element.iconId,
              onlyCountWhenContainsLocation: element.onlyCountWhenContainsLocation === true,
              includeInTotals: element.includeInTotals !== false,
              containsSearchedLocation: element.containsSearchedLocation === true,
              locationNote: element.locationNote,
              showToClient: false,
              noteOnly: true,
              polygonId: null,
              coordinates: []
            });
          }
          continue;
        }

        // Process each polygon
        polygons.forEach((polygon, polygonIndex) => {
          try {
            /* Koordinate su već WGS84 vanjski prsten iz fetchLocationPois
               (reprojekcija na JEDNOM mjestu u utilsu). */
            const exteriorRing = polygon.coordinates;

            if (!Array.isArray(exteriorRing) || exteriorRing.length < 3) {
              console.warn('Invalid polygon coordinates:', exteriorRing);
              return;
            }

            // Create polygon data for the map
            const sourceId = `polygon-${element.tableName}-${polygon.id}-${polygonIndex}`;
            const layerId = `polygon-layer-${element.tableName}-${polygon.id}-${polygonIndex}`;
            
            let popupContent = createPopupContent(polygon.columnValues, element.columnNames, {
              userFriendlyName: element.userFriendlyName ?? element.UserFriendlyName,
              tableName: element.tableName,
              categoryName: element.categoryName,
              polygonId: polygon.id,
            });
            if (element.coveragePercent != null && element.analysisRadiusMeters != null) {
              popupContent += `<div style="margin-top:8px;font-weight:600;color:#0d6efd;">Within ${escapeHtml(String(element.analysisRadiusMeters))} m: ${escapeHtml(Number(element.coveragePercent).toFixed(1))}% coverage</div>`;
            }
            if (element.locationNote) {
              popupContent += `<div style="margin-top:8px;padding:8px 10px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:6px;font-size:13px;color:#374151;"><strong>Note:</strong> ${escapeHtml(String(element.locationNote))}</div>`;
            }
            const polygonData = {
              id: layerId,
              sourceId: sourceId,
              coordinates: exteriorRing, // Use exterior ring
              tableName: element.tableName,
              columnNames: element.columnNames,
              columnDisplayNames: element.columnDisplayNames ?? element.columnNames,
              columnValues: polygon.columnValues,
              // Udio tlocrta zgrade u ovom poligonu. Po njemu se bira zona s
              // najvećim preklapanjem i ispisuje podjela („60 % M1, 40 % Z1").
              overlapRatio: polygon.overlapRatio ?? null,
              polygonId: polygon.id,
              type: polygon.type || 'polygon',
              categoryId: element.categoryId,
              categoryName: element.categoryName,
              userFriendlyName: element.userFriendlyName ?? element.UserFriendlyName,
              iconId: element.iconId,
              color: element.color, // Include color from configuration
              coveragePercent: element.coveragePercent,
              analysisRadiusMeters: element.analysisRadiusMeters,
              onlyCountWhenContainsLocation: element.onlyCountWhenContainsLocation === true,
              includeInTotals: element.includeInTotals !== false,
              isInformationOnly: element.isInformationOnly === true,
              containsSearchedLocation: element.containsSearchedLocation === true,
              // Backend ovo šalje otkad postoji `AllowMultipleContaining`, a
              // ovdje se dosad gubilo — pa je `selectPlanZonesUnique` svaki
              // sloj tretirao kao „samo jedna zona može sadržavati točku" i
              // zgradi koja stvarno leži preko dvije namjene prikazivao samo
              // jednu. Kupčeva stranica čita isto polje (`customerPolygons.js`);
              // da je dodano samo ondje, dva ekrana bi za istu adresu navela
              // različit broj zona.
              allowMultipleContaining: element.allowMultipleContaining === true,
              locationNote: element.locationNote || null,
              showToClient: element.showToClient !== false,
              popupContent
            };

            if (addPolygonCallback && isCurrent()) {
              addPolygonCallback(polygonData);
            }
          } catch (err) {
            console.error('Error processing polygon:', err, polygon);
          }
        });
      }
    } catch (err) {
      console.error('Error fetching polygons:', err);
      throw err;
    }
  };

  
  const addContours = async (lat, lon, isCurrent = () => true) => {
    const contourFetchOpts = { headers: apiAuthHeaders() };
    const pedestrianResponse = await fetch(
      `${API_BASE_URL}/Contours/pedestrian-contours?lat=${lat}&lon=${lon}`,
      contourFetchOpts
    );
    const carResponse = await fetch(
      `${API_BASE_URL}/Contours/car-contours?lat=${lat}&lon=${lon}`,
      contourFetchOpts
    );

    if (!pedestrianResponse.ok) {
      throw new Error(`HTTP error! Status: ${pedestrianResponse.status}`);
    }

    if (!carResponse.ok) {
      throw new Error(`HTTP error! Status: ${carResponse.status}`);
    }

    // Add polygon for each contour
    const pedestrianResponseJson = await pedestrianResponse.json();
    const carResponseJson = await carResponse.json();
    if (!Array.isArray(pedestrianResponseJson) || !Array.isArray(carResponseJson)) {
      throw new Error('Invalid contours response');
    }

    // The backend now ships `properties.minutes` on each feature so we never
    // have to guess the cutoff from list order. Old fallback `[5,10,15,30][i]`
    // silently inverted the accessibility tables on responses where Valhalla
    // returned shells largest-to-smallest. If `minutes` is missing (older
    // backend), we still fall back to the index map so nothing crashes.
    const PED_FALLBACK_MINUTES = [5, 10, 15, 30];
    const CAR_FALLBACK_MINUTES = [5, 10, 15];

    // Add pedestrian contours
    for (let i = 0; i < pedestrianResponseJson.length; i++) {
      const feat = pedestrianResponseJson[i];
      const minutesFromApi = feat?.properties?.minutes;
      const timeMinutes =
        typeof minutesFromApi === 'number' ? minutesFromApi : PED_FALLBACK_MINUTES[i];
      const coordinates = feat?.geometry?.coordinates?.[0];
      if (!isCurrent()) return;
      if (!Array.isArray(coordinates)) continue;
      addContour({
        coordinates,
        sourceId: `pedestrian-contour-${timeMinutes}`,
        layerId: `pedestrian-contour-layer-${timeMinutes}`,
        type: 'pedestrian',
        timeMinutes,
      });
    }

    // Add car contours
    for (let i = 0; i < carResponseJson.length; i++) {
      const feat = carResponseJson[i];
      const minutesFromApi = feat?.properties?.minutes;
      const timeMinutes =
        typeof minutesFromApi === 'number' ? minutesFromApi : CAR_FALLBACK_MINUTES[i];
      const coordinates = feat?.geometry?.coordinates?.[0];
      if (!isCurrent()) return;
      if (!Array.isArray(coordinates)) continue;
      addContour({
        coordinates,
        sourceId: `car-contour-${timeMinutes}`,
        layerId: `car-contour-layer-${timeMinutes}`,
        type: 'car',
        timeMinutes,
      });
    }

    if (!isCurrent()) return;
    const mapEngine = map?.getMap?.() ?? map;
    if (mapEngine?.fitBounds) {
      try {
        const bounds = computeIsochroneBoundsFromContourResponses(
          pedestrianResponseJson,
          carResponseJson,
          lat,
          lon
        );
        mapEngine.fitBounds(bounds, {
          padding: { top: 72, bottom: 96, left: 52, right: 52 },
          maxZoom: 13.2,
          duration: 1700,
          essential: true,
        });
      } catch (e) {
        console.warn('fitBounds isochrones', e);
      }
    }
  };

  // Function to add routes (both car and pedestrian)
  const addRoutes = useCallback(async (startLat, startLon, endLat, endLon) => {
    try {
      const locations = [
        { lat: startLat, lon: startLon },
        { lat: endLat, lon: endLon }
      ];

      // Fetch both car and pedestrian routes
      const [carRouteResponse, pedestrianRouteResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/Routing/car-route`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ locations }),
        }),
        fetch(`${API_BASE_URL}/Routing/pedestrian-route`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ locations }),
        })
      ]);

      if (!carRouteResponse.ok || !pedestrianRouteResponse.ok) {
        const carText = await carRouteResponse.text();
        const pedestrianText = await pedestrianRouteResponse.text();
        throw new Error(`Failed to fetch routes: Car ${carRouteResponse.status}, Pedestrian ${pedestrianRouteResponse.status}`);
      }

      const carRoute = await carRouteResponse.json();
      const pedestrianRoute = await pedestrianRouteResponse.json();

      // Add car route
      if (carRoute.trip && carRoute.trip.legs && carRoute.trip.legs.length > 0) {
        const carRouteData = {
          id: 'car-route',
          sourceId: 'car-route-source',
          coordinates: decodeValhallaShape(carRoute.trip.legs[0].shape),
          type: 'car',
          color: '#dc3545' // Red for car route
        };
        addRoute(carRouteData);
      }

      // Add pedestrian route
      if (pedestrianRoute.trip && pedestrianRoute.trip.legs && pedestrianRoute.trip.legs.length > 0) {
        const pedestrianRouteData = {
          id: 'pedestrian-route',
          sourceId: 'pedestrian-route-source',
          coordinates: decodeValhallaShape(pedestrianRoute.trip.legs[0].shape),
          type: 'pedestrian',
          color: '#28a745' // Green for pedestrian route
        };
        addRoute(pedestrianRouteData);
      }
    } catch (error) {
      // Error fetching routes
    }
  }, [addRoute]);

  // Function to toggle route mode
  const toggleRouteMode = () => {
    setRouteMode(!routeMode);
    if (routeMode) {
      setStartPoint(null);
    }
  };

  // Add map click listener when route mode is active
  React.useEffect(() => {
    if (!map) return;

    const handleMapClick = (event) => {
      if (!routeMode || !startPoint) return;
      
      const { lng, lat } = event.lngLat;
      
      // Add routes between start and end points
      addRoutes(startPoint.lat, startPoint.lon, lat, lng);
      
      // Reset route mode
      setRouteMode(false);
      setStartPoint(null);
    };

    if (routeMode) {
      map.on('click', handleMapClick);
    }

    return () => {
      map.off('click', handleMapClick);
    };
  }, [map, routeMode, startPoint, addRoutes]);
  
  const escapeHtml = (raw) => {
    if (raw == null) return '';
    return String(raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  };

  /**
   * @param {unknown[]} columnValues
   * @param {string[]} columnNames
   * @param {{ userFriendlyName?: string, UserFriendlyName?: string, tableName?: string, categoryName?: string, polygonId?: string|number }} [meta]
   */
  const createPopupContent = (columnValues, columnNames, meta = {}) => {
    const names = Array.isArray(columnNames) ? columnNames : [];
    const cols = Array.isArray(columnValues) ? columnValues : [];
    let inner = '';
    cols.forEach((column, index) => {
      const value = column != null ? column : 'Nepoznato';
      const label = names[index] != null ? names[index] : `Stupac ${index + 1}`;
      inner += `
        <div style="margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid #e5e7eb;">
          <h4 style="margin: 0 0 4px 0; font-size: 14px; font-weight: 600; color: #374151; text-transform: uppercase; letter-spacing: 0.5px;">${escapeHtml(label)}</h4>
          <p style="margin: 0; font-size: 16px; color: #1f2937; font-weight: 500;">${escapeHtml(String(value))}</p>
        </div>
      `;
    });

    if (cols.length === 0) {
      const friendly = String(meta.userFriendlyName ?? meta.UserFriendlyName ?? '').trim();
      const title = friendly || meta.categoryName || meta.tableName || 'Poligon';
      const pid = meta.polygonId != null ? String(meta.polygonId) : '';
      inner += `
        <div style="padding: 4px 0; color: #374151;">
          <p style="margin: 0 0 6px 0; font-size: 15px; font-weight: 600;">${escapeHtml(title)}</p>
          ${meta.tableName ? `<p style="margin: 0; font-size: 13px; color: #64748b;">${escapeHtml(meta.tableName)}${pid ? ` · id ${escapeHtml(pid)}` : ''}</p>` : ''}
          <p style="margin: 10px 0 0 0; font-size: 13px; color: #64748b;">API nije vratio stupce za ovaj poligon (prazan columnValues). Provjerite konfiguraciju tablice / backend.</p>
        </div>
      `;
      debugLog(DEBUG_MAP_POLYGONS, 'createPopupContent: no columns', {
        tableName: meta.tableName,
        polygonId: meta.polygonId,
        friendly,
      });
    }

    return `<div style="font-family: system-ui, -apple-system, sans-serif; line-height: 1.5;">${inner}</div>`;
  };

  const analysisDepsRef = useRef({});
  analysisDepsRef.current = {
    setGenericTypedMarkers,
    addPolygon,
    addContour,
    clearContours,
    clearPolygons,
    onLoadingChange,
    findTypedGenericPoints,
    findTypedGenericPolygons,
    addContours,
  };

  useImperativeHandle(
    ref,
    () => ({
      async runLocationAnalysis(lat, lon, buildingGeometry = null) {
        const d = analysisDepsRef.current;
        const runId = ++analysisRunRef.current;
        const isCurrent = () => analysisRunRef.current === runId;
        setError(null);
        if (d.onLoadingChange) d.onLoadingChange(true);
        if (d.clearContours) d.clearContours();
        if (d.clearPolygons) d.clearPolygons();
        try {
          /* allSettled, ne all: tri dijela su neovisna, a poruka mora reći
             KOJI nije stigao. Prije je istek poligona javljao „analizu nije
             moguće učitati" iako su sadržaji bili na karti — a izvještaj se
             ipak dao izvesti, bez zona i zelenila, bez ikakvog traga. */
          const [pointsRes, polygonsRes, contoursRes] = await Promise.allSettled([
            // Pass the selected building's footprint so backend can do real
            // polygon-on-polygon overlap (instead of point-in-polygon) for
            // containsSearchedLocation / onlyCountWhenContainsLocation logic.
            d.findTypedGenericPoints(lat, lon, d.setGenericTypedMarkers, buildingGeometry, isCurrent),
            d.findTypedGenericPolygons(lat, lon, d.addPolygon, buildingGeometry, isCurrent),
            d.addContours(lat, lon, isCurrent),
          ]);
          const failed = [
            pointsRes.status === 'rejected' && t('searchBox.partPoints', 'sadržaji'),
            polygonsRes.status === 'rejected' && t('searchBox.partPolygons', 'zone i zelenilo'),
            contoursRes.status === 'rejected' && t('searchBox.partContours', 'izokrone'),
          ].filter(Boolean);
          [pointsRes, polygonsRes, contoursRes]
            .filter((r) => r.status === 'rejected')
            .forEach((r) => console.error('runLocationAnalysis', r.reason));
          if (failed.length > 0 && isCurrent()) {
            setError(
              failed.length === 3
                ? t('searchBox.analysisFailed', 'Analizu nije moguće učitati. Pokušajte ponovno.')
                : t('searchBox.analysisPartial', {
                    defaultValue: 'Nije učitano: {{parts}}. Izvještaj bi bio nepotpun — pokrenite analizu ponovno.',
                    parts: failed.join(', '),
                  })
            );
          }
        } catch (e) {
          console.error('runLocationAnalysis', e);
          if (isCurrent()) {
            setError(t('searchBox.analysisFailed', 'Analizu nije moguće učitati. Pokušajte ponovno.'));
          }
        } finally {
          if (isCurrent() && d.onLoadingChange) d.onLoadingChange(false);
        }
      },
      /** Ista logika kao odabir adrese iz pretrage — klik na kartu u App/AssetMap */
      selectLocationFromMap(lat, lon) {
        const la = parseFloat(lat);
        const lo = parseFloat(lon);
        if (!Number.isFinite(la) || !Number.isFinite(lo)) {
          return Promise.resolve();
        }
        const label = t('searchBox.mapPickLabel', {
          lat: la.toFixed(5),
          lon: lo.toFixed(5),
        });
        return applySelectedLocation(la, lo, label, null);
      },
      /** Kad je aktivan način rute i odabrana polazna točka — sljedeći klik je odredište, ne nova lokacija. */
      isBlockingMapLocationPick() {
        const { routeMode: rm, startPoint: sp } = routePickBlockRef.current;
        return rm && !!sp;
      },
    }),
    [applySelectedLocation, t]
  );

  return (
    <>
      <style>
        {`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}
      </style>
      <div
        ref={rootRef}
        style={{
        position: 'relative',
        zIndex: 1000,
        backgroundColor: 'transparent',
        padding: '0',
        minWidth: '240px',
        width: '100%',
      }}>
      <div style={{
        display: 'flex',
        gap: '6px',
        alignItems: 'center',
      }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchBox.placeholder')}
            style={{
              padding: '7px 12px 7px 34px',
              width: '100%',
              border: '1px solid #d1d5db',
              borderRadius: '8px',
              fontSize: '14px',
              outline: 'none',
              backgroundColor: 'white',
              transition: 'all 0.15s ease',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              boxSizing: 'border-box',
            }}
            onFocus={(e) => {
              e.target.style.borderColor = '#3b82f6';
              e.target.style.boxShadow = '0 0 0 2px rgba(59, 130, 246, 0.12)';
            }}
            onBlur={(e) => {
              e.target.style.borderColor = '#d1d5db';
              e.target.style.boxShadow = 'none';
            }}
          />
          <div style={{
            position: 'absolute',
            left: '10px',
            top: '50%',
            transform: 'translateY(-50%)',
            color: '#94a3b8',
            fontSize: '14px',
            pointerEvents: 'none',
          }}>
            🔍
          </div>
        </div>
        <button
          onClick={handleSearch}
          disabled={isLoading}
          style={{
            padding: '6px 12px',
            backgroundColor: isLoading ? '#9ca3af' : '#2563eb',
            color: 'white',
            border: 'none',
            borderRadius: '7px',
            cursor: isLoading ? 'not-allowed' : 'pointer',
            fontSize: '12px',
            fontWeight: '600',
            transition: 'all 0.15s ease',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            opacity: isLoading ? 0.7 : 1,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            if (!isLoading) e.currentTarget.style.backgroundColor = '#1d4ed8';
          }}
          onMouseLeave={(e) => {
            if (!isLoading) e.currentTarget.style.backgroundColor = '#2563eb';
          }}
        >
          {isLoading ? (
            <>
              <div style={{
                width: '12px',
                height: '12px',
                border: '2px solid transparent',
                borderTop: '2px solid white',
                borderRadius: '50%',
                animation: 'spin 1s linear infinite'
              }} />
              {t('common.searching')}
            </>
          ) : (
            t('common.search')
          )}
        </button>
        <button
          onClick={toggleRouteMode}
          style={{
            padding: '6px 10px',
            backgroundColor: routeMode ? '#10b981' : '#64748b',
            color: 'white',
            border: 'none',
            borderRadius: '7px',
            cursor: 'pointer',
            fontSize: '12px',
            fontWeight: '600',
            transition: 'all 0.15s ease',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = routeMode ? '#059669' : '#475569';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = routeMode ? '#10b981' : '#64748b';
          }}
        >
          {routeMode ? `✕ ${t('common.close')}` : `🗺️ ${t('searchBox.route')}`}
        </button>

        {/* Map-click toggle — compact crosshair icon */}
        {typeof onMapClickSearchEnabledChange === 'function' && (
          <button
            onClick={() => onMapClickSearchEnabledChange(!mapClickSearchEnabled)}
            title={t('searchBox.enableMapClickPickHint')}
            style={{
              width: 30, height: 30, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: mapClickSearchEnabled ? '1.5px solid #2563eb' : '1px solid #d1d5db',
              borderRadius: '7px',
              background: mapClickSearchEnabled ? 'rgba(37,99,235,0.10)' : 'white',
              color: mapClickSearchEnabled ? '#2563eb' : '#94a3b8',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              padding: 0,
            }}
            onMouseEnter={(e) => {
              if (!mapClickSearchEnabled) {
                e.currentTarget.style.borderColor = '#93c5fd';
                e.currentTarget.style.color = '#3b82f6';
              }
            }}
            onMouseLeave={(e) => {
              if (!mapClickSearchEnabled) {
                e.currentTarget.style.borderColor = '#d1d5db';
                e.currentTarget.style.color = '#94a3b8';
              }
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
            </svg>
          </button>
        )}
      </div>
      
      {/* Route-mode & error banners — absolute so they don't push the header */}
      {(routeMode || error) && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0, right: 0,
          marginTop: 4,
          zIndex: 1001,
          display: 'flex', flexDirection: 'column', gap: 4,
        }}>
          {routeMode && (
            <div style={{
              background: 'rgba(240, 253, 244, 0.97)',
              padding: '8px 12px',
              borderRadius: '8px',
              border: '1px solid rgba(22, 163, 74, 0.25)',
              boxShadow: '0 4px 12px rgba(15,23,42,0.10)',
              backdropFilter: 'blur(8px)',
            }}>
              <p style={{ margin: '0 0 2px 0', fontSize: '12px', fontWeight: '700', color: '#16a34a' }}>
                🗺️ {t('searchBox.routeModeActive')}
              </p>
              <p style={{ margin: '0', fontSize: '11px', color: '#6c757d' }}>
                {startPoint ? t('searchBox.destinationHint') : t('searchBox.startPointHint')}
              </p>
            </div>
          )}

          {error && (
            <div style={{
              background: 'rgba(254, 242, 242, 0.97)',
              padding: '8px 12px',
              borderRadius: '8px',
              border: '1px solid rgba(220, 53, 69, 0.25)',
              boxShadow: '0 4px 12px rgba(15,23,42,0.10)',
              backdropFilter: 'blur(8px)',
            }}>
              <p style={{ color: '#dc2626', margin: '0', fontSize: '12px', fontWeight: '500' }}>
                ⚠️ {t('searchBox.errorPrefix')}: {error}
              </p>
            </div>
          )}
        </div>
      )}
      
      {suggestions.length > 0 && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: '0',
          right: '0',
          background: 'white',
          borderRadius: '8px',
          border: '1px solid rgba(0, 123, 255, 0.2)',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.15)',
          maxHeight: '300px',
          overflowY: 'auto',
          zIndex: 1001,
          marginTop: '5px'
        }}>
          <ul style={{ 
            listStyleType: 'none', 
            padding: '8px', 
            margin: 0 
          }}>
            {suggestions.map((suggestion, index) => {
              const isNoResults = suggestion.isNoResults || !suggestion.lat || !suggestion.lon;
              return (
                <li
                  key={index}
                  style={{ 
                    padding: '10px 12px', 
                    cursor: isNoResults ? 'default' : 'pointer',
                    borderRadius: '6px',
                    fontSize: '13px',
                    color: isNoResults ? '#6b7280' : '#374151',
                    transition: 'all 0.2s ease',
                    borderBottom: index < suggestions.length - 1 ? '1px solid rgba(0, 0, 0, 0.05)' : 'none',
                    backgroundColor: isNoResults ? 'rgba(0, 0, 0, 0.02)' : 'transparent',
                    fontStyle: isNoResults ? 'italic' : 'normal'
                  }}
                  onClick={() => !isNoResults && handleSuggestionClick(suggestion)}
                  onMouseEnter={(e) => {
                    if (!isNoResults) {
                      e.target.style.backgroundColor = 'rgba(0, 123, 255, 0.1)';
                      e.target.style.color = '#007bff';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isNoResults) {
                      e.target.style.backgroundColor = 'transparent';
                      e.target.style.color = '#374151';
                    }
                  }}
                >
                  {suggestion.display_name}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      </div>
    </>
  );
});

SearchBox.displayName = 'SearchBox';

export default SearchBox;
