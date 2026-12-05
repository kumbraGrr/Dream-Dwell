import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import proj4 from 'proj4';
import JSZip from 'jszip';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import { getCategoryDisplayName } from '../utils/categoryLabel';
import './ShapefileImportManager.css';

// ── proj4 definitions ─────────────────────────────────────────────────────────
proj4.defs('EPSG:3765',
  '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 ' +
  '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs'
);

const TO_SRID   = 'EPSG:4326';
const DYNAMIC_PRJ_KEY = 'SHAPEFILE_IMPORT_SRC';

/** Read .prj matching the first .shp in the ZIP (or any .prj as fallback). */
async function readPrjFromZip(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const shpName = names.find((n) => /\.shp$/i.test(n));
  if (shpName) {
    const base = shpName.replace(/\.shp$/i, '');
    const paired = names.find(
      (n) => n.replace(/\\/g, '/').toLowerCase() === `${base.replace(/\\/g, '/').toLowerCase()}.prj`
    );
    if (paired) return zip.file(paired).async('string');
  }
  const anyPrj = names.find((n) => /\.prj$/i.test(n));
  if (anyPrj) return zip.file(anyPrj).async('string');
  return null;
}

/** All EPSG codes mentioned in OGC WKT / WKT2 (.prj). */
function extractEpsgAuthorities(prjText) {
  if (!prjText) return [];
  const re = /AUTHORITY\s*\[\s*"EPSG"\s*,\s*"(\d+)"\s*\]/gi;
  const codes = [];
  let m;
  while ((m = re.exec(prjText)) !== null) {
    codes.push(m[1]);
  }
  return codes;
}

/** Projected CRS uses PROJCS (WKT1) or PROJCRS (WKT2 / ISO 19162). */
function isProjectedCrsWkt(prjText) {
  const u = prjText.toUpperCase();
  return /\bPROJCS\b/.test(u) || /\bPROJCRS\b/.test(u);
}

/**
 * ESRI ArcGIS .prj za HTRS96 / Croatia TM često nema AUTHORITY["EPSG","3765"].
 * Primjer: PROJCS["HTRS96_Croatia_TM",GEOGCS["GCS_HTRS96",DATUM["D_Croatian_Terrestrial_Reference_System",...
 */
function isEsriHtrs96CroatiaTmPrj(prjText) {
  if (!prjText) return false;
  const u = prjText.toUpperCase();
  const nameHit =
    u.includes('HTRS96_CROATIA_TM') ||
    u.includes('HTRS96 / CROATIA TM') ||
    /\bCROATIA[_\s]?TM\b/i.test(prjText);
  const datumHit =
    /\bGCS_HTRS96\b/i.test(prjText) ||
    /D_Croatian_Terrestrial_Reference_System/i.test(prjText) ||
    /Croatian_Terrestrial_Reference_System/i.test(prjText);
  const tmParamsHit =
    /TRANSVERSE_MERCATOR/i.test(u) &&
    /16\.5/.test(prjText) &&
    /500000/.test(prjText);
  if (nameHit && (datumHit || tmParamsHit)) return true;
  if (datumHit && tmParamsHit) return true;
  return false;
}

/**
 * True only for geographic lon/lat WGS84 .prj — not for HTRS96/TM or other projected CRS.
 * WKT2 often uses PROJCRS instead of PROJCS; without checking that, EPSG:3765 was misread as WGS84.
 */
function isLikelyWgs84Geographic(prjText) {
  if (!prjText || !String(prjText).trim()) return false;
  const codes = extractEpsgAuthorities(prjText);
  if (codes.includes('3765') || codes.includes('3766')) return false;
  if (isProjectedCrsWkt(prjText)) return false;
  if (/AUTHORITY\s*\[\s*"EPSG"\s*,\s*"4326"\s*\]/i.test(prjText)) return true;
  const t = prjText.toUpperCase();
  if ((/\bGEOGCS\b/.test(t) || /\bGEOGCRS\b/.test(t)) && /WGS_?84|WGS_1984|GCS_WGS/i.test(prjText)) {
    return true;
  }
  return false;
}

/** Croatia TM: easting/northing in metres (rough bounds). */
function looksLikeHtrs96TmMetres(x, y) {
  return (
    typeof x === 'number' && typeof y === 'number' &&
    x >= 200000 && x <= 900000 &&
    y >= 4500000 && y <= 5300000
  );
}

/** Typical WGS84 degrees (not TM metres). */
function looksLikeWgs84Degrees(x, y) {
  return typeof x === 'number' && typeof y === 'number' &&
    Math.abs(x) <= 180 && Math.abs(y) <= 90;
}

/**
 * Shapefile X,Y sometimes come as [lat, lon] from bad exports — GeoJSON must be [lon, lat].
 * Hrvatska: lat ~42–48, lon ~13–20. Wrong: [45.8, 16.0] → točka u Africi kao (lon,lat).
 */
function shouldSwapLatLonForGeoJson(x, y) {
  if (!looksLikeWgs84Degrees(x, y)) return false;
  return x >= 42 && x <= 48 && y >= 13 && y <= 22;
}

/** First [x,y] leaf in GeoJSON coordinates (for heuristics). */
function sampleFirstPosition(geom) {
  if (!geom?.coordinates) return null;
  const walk = (c) => {
    if (!Array.isArray(c)) return null;
    if (c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      return [c[0], c[1]];
    }
    for (const item of c) {
      const p = walk(item);
      if (p) return p;
    }
    return null;
  };
  return walk(geom.coordinates);
}

/**
 * Resolves proj4 source id and human label.
 * @param {string|null} prjText
 * @param {[number,number]|null} sampleXY — first vertex from .shp (for .prj fallback)
 */
function resolveSourceCrs(prjText, sampleXY) {
  if (!prjText || !String(prjText).trim()) {
    if (sampleXY && looksLikeHtrs96TmMetres(sampleXY[0], sampleXY[1])) {
      return { proj4Id: 'EPSG:3765', label: 'EPSG:3765 — HTRS96/TM (pretpostavka iz koordinata, nema .prj)' };
    }
    return { proj4Id: 'EPSG:4326', label: 'EPSG:4326 — WGS 84 (pretpostavka, nema .prj)' };
  }
  const trimmed = prjText.trim();
  const epsgCodes = extractEpsgAuthorities(trimmed);

  // Explicit EPSG from .prj — ako koordinate izgledaju kao stupnjevi, ne vjeruj .prj (česti krivi exporti)
  if (epsgCodes.includes('3765')) {
    if (
      sampleXY &&
      looksLikeWgs84Degrees(sampleXY[0], sampleXY[1]) &&
      !looksLikeHtrs96TmMetres(sampleXY[0], sampleXY[1])
    ) {
      return {
        proj4Id: 'EPSG:4326',
        label: 'EPSG:4326 — WGS 84 (koordinate u stupnjevima; .prj kaže 3765 — korigirano)',
      };
    }
    return {
      proj4Id: 'EPSG:3765',
      label: 'EPSG:3765 — HTRS96 / Croatia TM (iz .prj)',
    };
  }

  // ESRI: isti CRS, ali bez AUTHORITY bloka u WKT-u
  if (isEsriHtrs96CroatiaTmPrj(trimmed)) {
    if (
      sampleXY &&
      looksLikeWgs84Degrees(sampleXY[0], sampleXY[1]) &&
      !looksLikeHtrs96TmMetres(sampleXY[0], sampleXY[1])
    ) {
      return {
        proj4Id: 'EPSG:4326',
        label: 'EPSG:4326 — WGS 84 (stupnjevi u .shp; ESRI .prj kaže TM — korigirano)',
      };
    }
    return {
      proj4Id: 'EPSG:3765',
      label: 'EPSG:3765 — HTRS96 / Croatia TM (ESRI .prj, bez EPSG koda)',
    };
  }
  if (epsgCodes.includes('4326') && !isProjectedCrsWkt(trimmed)) {
    return {
      proj4Id: 'EPSG:4326',
      label: 'EPSG:4326 — WGS 84 (iz .prj)',
    };
  }

  if (isLikelyWgs84Geographic(trimmed)) {
    return { proj4Id: 'EPSG:4326', label: 'EPSG:4326 — WGS 84 (heuristika, .prj)' };
  }
  try {
    proj4.defs(DYNAMIC_PRJ_KEY, trimmed);
    return {
      proj4Id: DYNAMIC_PRJ_KEY,
      label: `Iz .prj (WKT)${epsgCodes.length ? ` — EPSG: [${epsgCodes.join(', ')}]` : ''}`,
    };
  } catch (e) {
    console.warn('Shapefile .prj parse failed', e);
    if (sampleXY && looksLikeHtrs96TmMetres(sampleXY[0], sampleXY[1])) {
      return { proj4Id: 'EPSG:3765', label: 'EPSG:3765 — HTRS96/TM (neispravan .prj, pretpostavka iz koordinata)' };
    }
    if (sampleXY && looksLikeWgs84Degrees(sampleXY[0], sampleXY[1])) {
      return { proj4Id: 'EPSG:4326', label: 'EPSG:4326 — WGS 84 (neispravan .prj, pretpostavka iz koordinata)' };
    }
    return { proj4Id: 'EPSG:4326', label: 'EPSG:4326 — WGS 84 (neispravan .prj, pretpostavka)' };
  }
}

/** Chooses PostGIS geometry type from all features (MultiPolygon wins over Polygon, etc.). */
function inferGeomTypeFromFeatures(features) {
  const types = new Set();
  for (const f of features) {
    const t = f?.geometry?.type;
    if (t) types.add(t);
  }
  if (types.size === 0) return 'Geometry';
  if (types.has('GeometryCollection')) return 'GeometryCollection';
  if (types.has('MultiPolygon')) return 'MultiPolygon';
  if (types.has('Polygon')) return 'Polygon';
  if (types.has('MultiLineString')) return 'MultiLineString';
  if (types.has('LineString')) return 'LineString';
  if (types.has('MultiPoint')) return 'MultiPoint';
  if (types.has('Point')) return 'Point';
  return 'Geometry';
}

/** Merge FeatureCollections when shp-js returns one per layer in the ZIP. */
function flattenShapefileGeoJson(geojson) {
  const collections = Array.isArray(geojson) ? geojson : [geojson];
  const features = [];
  for (const c of collections) {
    if (c?.features?.length) features.push(...c.features);
  }
  return features;
}

// ── lazy-load shpjs from CDN ──────────────────────────────────────────────────
let shpjsPromise = null;
function loadShpjs() {
  if (!shpjsPromise) {
    shpjsPromise = new Promise((resolve, reject) => {
      if (window.shp) { resolve(window.shp); return; }
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/shpjs/3.6.3/shp.min.js';
      script.onload  = () => resolve(window.shp);
      script.onerror = () => reject(new Error('Failed to load shpjs from CDN.'));
      document.head.appendChild(script);
    });
  }
  return shpjsPromise;
}

const mapGeomType = (rawType) => {
  if (!rawType) return 'Point';
  const t = rawType.toLowerCase();
  if (t.includes('polygon')) return 'Polygon';
  return 'Point';
};

const GEOM_TYPE_OPTIONS = ['Point', 'PolygonPoint', 'Polygon'];

const EMPTY_CFG = {
  loading: false, loaded: false, saving: false, saved: false,
  error: null, categories: [], icons: [], form: null,
};

const ShapefileImportManager = () => {
  const { t } = useTranslation();
  const service = useMemo(() => new ConfigurationManagerService(), []);

  const [step, setStep]               = useState('upload');
  const [file, setFile]               = useState(null);
  const [dragOver, setDragOver]       = useState(false);
  const [parsedData, setParsedData]   = useState(null);
  const [selectedFields, setSelectedFields] = useState({});
  const [tableName, setTableName]     = useState('');
  const [tableNameError, setTableNameError] = useState('');
  const [existingTables, setExistingTables] = useState([]);
  const [importResult, setImportResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [loading, setLoading]         = useState(false);
  const [loadingMsg, setLoadingMsg]   = useState('');
  const [cfgState, setCfgState]       = useState(EMPTY_CFG);

  const fileInputRef = useRef(null);

  useEffect(() => { loadShpjs().catch(() => {}); }, []);

  // Load categories + icons once import finishes
  useEffect(() => {
    if (step !== 'done' || !importResult || cfgState.loaded || cfgState.loading) return;
    setCfgState(prev => ({ ...prev, loading: true }));
    (async () => {
      try {
        const data = await service.getAllConfigurations();
        const colNames = parsedData?.fields
          .filter(f => selectedFields[f.name])
          .map(f => f.name) ?? [];
        setCfgState(prev => ({
          ...prev,
          loading: false, loaded: true,
          categories: data.categories || [],
          icons:      data.icons      || [],
          form: {
            tableName:          importResult.tableName,
            geomType:           mapGeomType(importResult.geometryType),
            typeColumn:         '',
            categoryId:         '',
            iconId:             null,
            color:              '#3b82f6',
            columnNames:        colNames,
            columnDisplayNames: colNames.slice(),
            typeValues:         [],
            showToClient:       true,
            includeInTotals:    true,
          },
        }));
      } catch (e) {
        setCfgState(prev => ({ ...prev, loading: false, loaded: true, error: 'Greška pri učitavanju kategorija/ikona.' }));
      }
    })();
  }, [step, importResult]); // eslint-disable-line

  const updateCfgForm = useCallback((key, val) => {
    setCfgState(prev => ({ ...prev, form: { ...prev.form, [key]: val } }));
  }, []);

  const updateDisplayName = useCallback((idx, val) => {
    setCfgState(prev => {
      const arr = [...prev.form.columnDisplayNames];
      arr[idx] = val;
      return { ...prev, form: { ...prev.form, columnDisplayNames: arr } };
    });
  }, []);

  const handleSubmitCfg = useCallback(async () => {
    const form = cfgState.form;
    if (!form) return;
    if (!form.categoryId) {
      setCfgState(prev => ({ ...prev, error: 'Odaberite kategoriju.' })); return;
    }
    if (form.geomType !== 'Polygon' && !form.iconId) {
      setCfgState(prev => ({ ...prev, error: 'Odaberite ikonu.' })); return;
    }
    if (form.geomType === 'Polygon' && !/^#[0-9A-Fa-f]{6}$/.test(form.color)) {
      setCfgState(prev => ({ ...prev, error: 'Unesite valjanu hex boju (npr. #3b82f6).' })); return;
    }
    if (form.columnNames.length === 0) {
      setCfgState(prev => ({ ...prev, error: 'Nema stupaca za konfiguraciju.' })); return;
    }
    const selIcon = cfgState.icons.find(ic => (ic.id ?? ic.Id) === form.iconId);
    const imageUrl = selIcon ? (selIcon.image || selIcon.Image) : null;
    const colCount = form.columnNames.length;
    const displayNames = [...form.columnDisplayNames].slice(0, colCount);
    while (displayNames.length < colCount) displayNames.push(form.columnNames[displayNames.length]);

    setCfgState(prev => ({ ...prev, saving: true, error: null }));
    try {
      await service.createConfiguration({ ...form, image: imageUrl, columnDisplayNames: displayNames });
      setCfgState(prev => ({ ...prev, saving: false, saved: true }));
    } catch (e) {
      setCfgState(prev => ({ ...prev, saving: false, error: e.message || 'Greška pri kreiranju konfiguracije.' }));
    }
  }, [cfgState, service]);

  const handleFileChange = useCallback((selectedFile) => {
    if (!selectedFile) return;
    if (!selectedFile.name.toLowerCase().endsWith('.zip')) {
      setErrorMessage('Please upload a .zip file containing the shapefile (.shp, .dbf, .prj).');
      setStep('error'); return;
    }
    setFile(selectedFile);
    setErrorMessage('');
    parseShapefile(selectedFile);
  }, []); // eslint-disable-line

  const handleInputChange = (e) => handleFileChange(e.target.files?.[0]);
  const handleDrop = (e) => { e.preventDefault(); setDragOver(false); handleFileChange(e.dataTransfer.files?.[0]); };
  const handleDragOver  = (e) => { e.preventDefault(); setDragOver(true); };
  const handleDragLeave = () => setDragOver(false);

  const inferType = (value) => {
    if (value === null || value === undefined) return 'text';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'float';
    if (value instanceof Date)  return 'date';
    return 'text';
  };

  const parseShapefile = async (f) => {
    setLoading(true); setLoadingMsg('Loading shapefile library…');
    try {
      const shp = await loadShpjs();
      setLoadingMsg('Čitam .prj i shapefile…');
      const buffer  = await f.arrayBuffer();
      let prjText = null;
      try {
        prjText = await readPrjFromZip(buffer);
      } catch (e) {
        console.warn('Could not read .prj from zip', e);
      }
      const geojson = await shp(buffer);
      const rawFeatures = flattenShapefileGeoJson(geojson);
      if (!rawFeatures.length) throw new Error('No features found in the shapefile.');

      const sampleXY = rawFeatures[0]?.geometry
        ? sampleFirstPosition(rawFeatures[0].geometry)
        : null;
      const { proj4Id: sourceCrs, label: crsLabel } = resolveSourceCrs(prjText, sampleXY);

      setLoadingMsg(`${crsLabel} → WGS84 (lon/lat), u bazi EPSG:3765…`);
      const reprojectCoords = (coords) => {
        if (!Array.isArray(coords)) return coords;
        if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
          let x = coords[0];
          let y = coords[1];
          if (shouldSwapLatLonForGeoJson(x, y)) {
            [x, y] = [y, x];
          }
          const [lon, lat] = proj4(sourceCrs, TO_SRID, [x, y]);
          return coords.length > 2 ? [lon, lat, ...coords.slice(2)] : [lon, lat];
        }
        return coords.map(reprojectCoords);
      };
      const reprojectGeometry = (geom) => {
        if (!geom || !geom.coordinates) return geom;
        return { ...geom, coordinates: reprojectCoords(geom.coordinates) };
      };
      const reprojectFeature = (feature) => ({
        ...feature,
        geometry: reprojectGeometry(feature.geometry),
      });
      const features = rawFeatures.map((feat) => reprojectFeature(feat));

      const sampleProps = features[0]?.properties ?? {};
      const fields = Object.keys(sampleProps).map(name => ({ name, type: inferType(sampleProps[name]) }));
      const geomType = inferGeomTypeFromFeatures(features);
      setParsedData({
        fields,
        geomType,
        features,
        crsLabel,
      });
      const sel = {};
      fields.forEach(fld => { sel[fld.name] = true; });
      setSelectedFields(sel);
      const base = f.name.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9_]/g, '_');
      setTableName(base.toLowerCase());
      try {
        const tables = await service.getAvailableTables();
        setExistingTables(tables.map(t => t.toLowerCase()));
      } catch (_) { setExistingTables([]); }
      setStep('preview');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to parse shapefile.');
      setStep('error');
    } finally { setLoading(false); setLoadingMsg(''); }
  };

  const toggleField = (name) => setSelectedFields(prev => ({ ...prev, [name]: !prev[name] }));
  const selectAll   = () => { const s = {}; parsedData.fields.forEach(f => { s[f.name] = true;  }); setSelectedFields(s); };
  const deselectAll = () => { const s = {}; parsedData.fields.forEach(f => { s[f.name] = false; }); setSelectedFields(s); };

  const validateTableName = (name) => {
    if (!name) return 'Table name is required.';
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) return 'Only letters, digits and underscores. Must start with a letter or _.';
    return '';
  };

  const handleImport = async () => {
    const err = validateTableName(tableName);
    if (err) { setTableNameError(err); return; }
    setTableNameError('');
    const chosenFieldObjects = parsedData.fields.filter(f => selectedFields[f.name]);
    const chosenNames = new Set(chosenFieldObjects.map(f => f.name));
    const trimmedFeatures = parsedData.features.map(f => ({
      geometry: f.geometry,
      properties: Object.fromEntries(Object.entries(f.properties || {}).filter(([k]) => chosenNames.has(k)))
    }));
    setStep('importing'); setLoading(true);
    try {
      const result = await service.importShapefile({
        tableName,
        geometryType: parsedData.geomType,
        selectedFields: chosenFieldObjects,
        features: trimmedFeatures,
      });
      setImportResult(result); setStep('done');
    } catch (e) {
      setErrorMessage(e.message || 'Import failed.'); setStep('error');
    } finally { setLoading(false); }
  };

  const reset = () => {
    setStep('upload'); setFile(null); setParsedData(null);
    setSelectedFields({}); setTableName(''); setTableNameError('');
    setImportResult(null); setErrorMessage(''); setCfgState(EMPTY_CFG);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const chosenCount = Object.values(selectedFields).filter(Boolean).length;

  return (
    <div className="sfm-container">
      <div className="sfm-header">
        <h2>Uvoz shapefilova</h2>
        <p>
          Uploadajte ZIP arhivu koja sadrži shapefile (.shp, .dbf; <strong>.prj</strong> je važan).
          CRS se čita iz .prj; koordinate se uvijek pretvaraju u <strong>WGS84 (lon/lat)</strong> za GeoJSON,
          zatim u bazu kao <strong>EPSG:3765</strong>. Ako nema .prj, CRS se nagađa iz prvog vrha (metri TM
          vs. stupnjevi). Krivi redoslijed lat/lon u exportu automatski se ispravlja za područje Hrvatske.
        </p>
      </div>

      <div className="sfm-steps">
        <StepBubble n={1} label="Upload" active={step === 'upload'} done={['preview','importing','done'].includes(step)} />
        <div className="sfm-step-line" />
        <StepBubble n={2} label="Pregled polja" active={step === 'preview'} done={['importing','done'].includes(step)} />
        <div className="sfm-step-line" />
        <StepBubble n={3} label="Uvoz" active={step === 'importing' || step === 'done'} done={step === 'done'} />
      </div>

      {/* STEP 1 */}
      {step === 'upload' && (
        <div
          className={`sfm-dropzone${dragOver ? ' sfm-dropzone--over' : ''}${loading ? ' sfm-dropzone--loading' : ''}`}
          onDrop={handleDrop} onDragOver={handleDragOver} onDragLeave={handleDragLeave}
          onClick={() => !loading && fileInputRef.current?.click()}
          role="button" tabIndex={0}
          onKeyPress={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
        >
          <input ref={fileInputRef} type="file" accept=".zip" style={{ display: 'none' }} onChange={handleInputChange} />
          {loading ? (
            <><div className="sfm-spinner" /><p className="sfm-drop-primary">{loadingMsg || 'Obrađujem shapefile…'}</p></>
          ) : (
            <>
              <div className="sfm-drop-icon">📂</div>
              <p className="sfm-drop-primary">Povucite .zip ovdje ili kliknite za odabir</p>
              <p className="sfm-drop-secondary">Obavezno .shp i .dbf; .prj za točan CRS (bez njega pretpostavlja se EPSG:3765)</p>
            </>
          )}
        </div>
      )}

      {/* STEP 2 */}
      {step === 'preview' && parsedData && (
        <div className="sfm-preview">
          <div className="sfm-info-strip">
            <InfoPill icon="📄" label="Datoteka"       value={file?.name ?? ''} />
            <InfoPill icon="📐" label="Tip geometrije" value={parsedData.geomType} />
            <InfoPill icon="🌍" label="Izvorni CRS" value={parsedData.crsLabel ?? '—'} />
            <InfoPill
              icon="⇄"
              label="GeoJSON → baza"
              value="WGS84 → EPSG:3765 (HTRS96/TM)"
            />
            <InfoPill icon="🗄️" label="CRS u bazi (PostGIS)" value="EPSG:3765 — HTRS96 / Croatia TM" />
            <InfoPill icon="🔢" label="Zapisa"         value={parsedData.features.length.toLocaleString()} />
            <InfoPill icon="🔣" label="Atributa"       value={parsedData.fields.length} />
          </div>

          <div className="sfm-section">
            <label className="sfm-label">
              Naziv tablice u bazi
              <span className="sfm-hint"> (slova, brojke, podcrta; mora početi slovom ili _)</span>
            </label>
            <input
              className={`sfm-input${tableNameError ? ' sfm-input--error' : ''}`}
              type="text" value={tableName} autoFocus
              onChange={(e) => { setTableName(e.target.value); setTableNameError(''); }}
              placeholder="npr. parcele_zagreb"
            />
            {tableNameError && <p className="sfm-field-error">{tableNameError}</p>}
            {!tableNameError && tableName && existingTables.includes(tableName.toLowerCase()) && (
              <div className="sfm-table-warning">
                ⚠️ Tablica <strong>"{tableName}"</strong> već postoji u bazi.
                Razmotrite korištenje drugog naziva.
              </div>
            )}
          </div>

          <div className="sfm-section">
            <div className="sfm-fields-header">
              <span className="sfm-label">
                Odabir atributnih polja
                <span className="sfm-hint"> ({chosenCount}/{parsedData.fields.length} odabrano)</span>
              </span>
              <div className="sfm-fields-actions">
                <button className="sfm-btn-link" onClick={selectAll}>Sve</button>
                <span className="sfm-sep">·</span>
                <button className="sfm-btn-link" onClick={deselectAll}>Ništa</button>
              </div>
            </div>
            <div className="sfm-fields-grid">
              {parsedData.fields.map(field => (
                <label key={field.name} className="sfm-field-row">
                  <input type="checkbox" checked={!!selectedFields[field.name]} onChange={() => toggleField(field.name)} />
                  <span className="sfm-field-name">{field.name}</span>
                  <span className={`sfm-field-type sfm-field-type--${field.type}`}>{field.type}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="sfm-actions">
            <button className="sfm-btn sfm-btn--secondary" onClick={reset}>← Nazad</button>
            <button className="sfm-btn sfm-btn--primary" onClick={handleImport} disabled={chosenCount === 0}>
              Uvezi {parsedData.features.length.toLocaleString()} zapisa →
            </button>
          </div>
        </div>
      )}

      {/* STEP 3 – importing */}
      {step === 'importing' && (
        <div className="sfm-status sfm-status--loading">
          <div className="sfm-spinner sfm-spinner--large" />
          <h3>Uvoz u tijeku…</h3>
          <p>Zapisujem u tablicu <strong>"{tableName}"</strong>. Pričekajte…</p>
        </div>
      )}

      {/* STEP 4 – done */}
      {step === 'done' && importResult && (
        <div className="sfm-done-wrapper">
          {/* Success summary */}
          <div className="sfm-status sfm-status--done">
            <div className="sfm-done-icon">✅</div>
            <h3>Uvoz uspješan!</h3>
            <p>{importResult.message}</p>
            <div className="sfm-result-grid">
              <ResultCell label="Tablica"         value={importResult.tableName}                        mono />
              <ResultCell label="Uvezenih zapisa" value={importResult.recordsInserted?.toLocaleString()} />
              <ResultCell label="Tip geometrije"  value={importResult.geometryType} />
            </div>
            <div className="sfm-actions" style={{ justifyContent: 'center' }}>
              <button className="sfm-btn sfm-btn--secondary" onClick={reset}>Uvezi još jedan shapefile</button>
            </div>
          </div>

          {/* Inline cfg – loading */}
          {cfgState.loading && (
            <div className="sfm-cfg-card sfm-cfg-card--loading">
              <div className="sfm-spinner" />
              <span>Učitavam kategorije i ikone…</span>
            </div>
          )}

          {/* Inline cfg – already saved */}
          {cfgState.loaded && cfgState.saved && (
            <div className="sfm-cfg-card sfm-cfg-card--saved">
              <div className="sfm-cfg-saved-icon">🎉</div>
              <h4>Konfiguracija kreirana!</h4>
              <p>Tablica <code>{importResult.tableName}</code> odmah je dostupna na karti i u kalkulacijama.</p>
            </div>
          )}

          {/* Inline cfg – form */}
          {cfgState.loaded && !cfgState.saved && cfgState.form && (
            <div className="sfm-cfg-card">
              <div className="sfm-cfg-card-header">
                <h4>Konfiguriraj tablicu <code>{importResult.tableName}</code></h4>
                <p>Popunite osnovne podatke da se tablica odmah prikaže na karti.</p>
              </div>

              {cfgState.error && <div className="sfm-cfg-error">⚠️ {cfgState.error}</div>}

              <div className="sfm-cfg-body">

                {/* geomType */}
                <div className="sfm-cfg-row">
                  <label className="sfm-cfg-label">Tip geometrije</label>
                  <select className="sfm-cfg-select" value={cfgState.form.geomType}
                    onChange={e => updateCfgForm('geomType', e.target.value)}>
                    {GEOM_TYPE_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                </div>

                {/* category */}
                <div className="sfm-cfg-row">
                  <label className="sfm-cfg-label">Kategorija <span className="sfm-cfg-required">*</span></label>
                  <select className="sfm-cfg-select" value={cfgState.form.categoryId}
                    onChange={e => updateCfgForm('categoryId', e.target.value)}>
                    <option value="">— Odaberite kategoriju —</option>
                    {cfgState.categories.map(cat => (
                      <option key={cat.id ?? cat.Id} value={cat.id ?? cat.Id}>
                        {getCategoryDisplayName(
                          { id: cat.id ?? cat.Id, name: cat.name || cat.Name },
                          t
                        )}
                      </option>
                    ))}
                  </select>
                  {cfgState.categories.length === 0 && (
                    <p className="sfm-cfg-hint">Nema kategorija. Dodajte ih u tabu Categories.</p>
                  )}
                </div>

                {/* typeColumn */}
                <div className="sfm-cfg-row">
                  <label className="sfm-cfg-label">Type Column <span className="sfm-cfg-optional">(opcionalno)</span></label>
                  <input className="sfm-cfg-input" type="text" list="sfm-typecol-list"
                    value={cfgState.form.typeColumn} placeholder="npr. vrsta, tip…"
                    onChange={e => updateCfgForm('typeColumn', e.target.value)} />
                  <datalist id="sfm-typecol-list">
                    {cfgState.form.columnNames.map(n => <option key={n} value={n} />)}
                  </datalist>
                </div>

                {/* Icon grid – non-Polygon */}
                {cfgState.form.geomType !== 'Polygon' && (
                  <div className="sfm-cfg-row">
                    <label className="sfm-cfg-label">Ikona <span className="sfm-cfg-required">*</span></label>
                    {cfgState.icons.length === 0
                      ? <p className="sfm-cfg-hint">Nema dostupnih ikona.</p>
                      : (
                        <div className="sfm-cfg-icon-grid">
                          {cfgState.icons.map(icon => {
                            const id  = icon.id ?? icon.Id;
                            const src = icon.image || icon.Image;
                            const sel = cfgState.form.iconId === id;
                            return (
                              <div key={id}
                                className={`sfm-cfg-icon-item${sel ? ' sfm-cfg-icon-item--selected' : ''}`}
                                onClick={() => updateCfgForm('iconId', id)}
                                title={`Icon ${id}`}
                              >
                                {src ? <img src={src} alt={`Icon ${id}`} /> : <span className="sfm-cfg-icon-fallback">?</span>}
                              </div>
                            );
                          })}
                        </div>
                      )
                    }
                  </div>
                )}

                {/* Color picker – Polygon */}
                {cfgState.form.geomType === 'Polygon' && (
                  <div className="sfm-cfg-row">
                    <label className="sfm-cfg-label">Boja poligona <span className="sfm-cfg-required">*</span></label>
                    <div className="sfm-cfg-color-row">
                      <input type="color" className="sfm-cfg-color-swatch"
                        value={cfgState.form.color} onChange={e => updateCfgForm('color', e.target.value)} />
                      <input type="text" className="sfm-cfg-input sfm-cfg-input--mono"
                        value={cfgState.form.color} maxLength={7} placeholder="#3b82f6"
                        onChange={e => { const v = e.target.value; if (/^#[0-9A-Fa-f]{0,6}$/.test(v)) updateCfgForm('color', v); }} />
                    </div>
                  </div>
                )}

                {/* Column display names */}
                {cfgState.form.columnNames.length > 0 && (
                  <div className="sfm-cfg-row">
                    <label className="sfm-cfg-label">Nazivi stupaca <span className="sfm-cfg-optional">— prikaz korisnicima</span></label>
                    <div className="sfm-cfg-cols-table">
                      <div className="sfm-cfg-cols-thead">
                        <span>DB stupac</span>
                        <span>Prikaz</span>
                      </div>
                      {cfgState.form.columnNames.map((col, idx) => (
                        <div key={col} className="sfm-cfg-cols-row">
                          <span className="sfm-cfg-col-db">{col}</span>
                          <input className="sfm-cfg-input sfm-cfg-input--sm" type="text"
                            value={cfgState.form.columnDisplayNames[idx] ?? col}
                            onChange={e => updateDisplayName(idx, e.target.value)}
                            placeholder={col} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Checkboxes */}
                <div className="sfm-cfg-row sfm-cfg-row--checks">
                  <label className="sfm-cfg-check">
                    <input type="checkbox" checked={cfgState.form.showToClient}
                      onChange={e => updateCfgForm('showToClient', e.target.checked)} />
                    Prikaži klijentima
                  </label>
                  <label className="sfm-cfg-check">
                    <input type="checkbox" checked={cfgState.form.includeInTotals}
                      onChange={e => updateCfgForm('includeInTotals', e.target.checked)} />
                    Uključi u zbroj bodova
                  </label>
                </div>
              </div>

              <div className="sfm-cfg-footer">
                <button className="sfm-btn sfm-btn--primary" onClick={handleSubmitCfg} disabled={cfgState.saving}>
                  {cfgState.saving
                    ? <><span className="sfm-cfg-spinner" />Spremam…</>
                    : '✓ Kreiraj konfiguraciju'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Error */}
      {step === 'error' && (
        <div className="sfm-status sfm-status--error">
          <div className="sfm-error-icon">❌</div>
          <h3>Greška</h3>
          <p className="sfm-error-text">{errorMessage}</p>
          <div className="sfm-actions">
            <button className="sfm-btn sfm-btn--secondary" onClick={reset}>Pokušaj ponovo</button>
          </div>
        </div>
      )}
    </div>
  );
};

const StepBubble = ({ n, label, active, done }) => (
  <div className={`sfm-step${active ? ' sfm-step--active' : ''}${done ? ' sfm-step--done' : ''}`}>
    <div className="sfm-step-bubble">{done ? '✓' : n}</div>
    <div className="sfm-step-label">{label}</div>
  </div>
);

const InfoPill = ({ icon, label, value }) => (
  <div className="sfm-info-pill">
    <span className="sfm-info-icon">{icon}</span>
    <span className="sfm-info-label">{label}:</span>
    <span className="sfm-info-value">{value}</span>
  </div>
);

const ResultCell = ({ label, value, mono }) => (
  <div className="sfm-result-cell">
    <div className="sfm-result-label">{label}</div>
    <div className={`sfm-result-value${mono ? ' sfm-result-value--mono' : ''}`}>{value}</div>
  </div>
);

export default ShapefileImportManager;
