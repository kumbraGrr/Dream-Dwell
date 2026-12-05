function parseNumericProperty(value) {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const s = String(value).trim().replace(/\s/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Izvlači razinu buke (dB) iz prvog featurea GeoJSON odgovora GetFeatureInfo.
 * Traži svojstvo `razina` (case-insensitive) ili bilo koji ključ koji sadrži "razina".
 */
export function extractSkbRazinaDb(geoJson) {
  if (!geoJson || typeof geoJson !== 'object') return null;
  if (!Array.isArray(geoJson.features) || geoJson.features.length === 0) return null;
  const p = geoJson.features[0].properties || {};
  const keys = Object.keys(p);
  let key = keys.find((k) => k.toLowerCase() === 'razina');
  if (!key) key = keys.find((k) => /razina/i.test(k));
  if (!key) return null;
  return parseNumericProperty(p[key]);
}

/** Prikaz ćelije tablice buke (dB); prazno ako nema vrijednosti. */
export function formatSkbDbCell(value, locale = 'hr-HR') {
  if (value == null || Number.isNaN(value)) return '—';
  return `${Number(value).toLocaleString(locale, { maximumFractionDigits: 1 })} dB`;
}

/** Sažetak GeoJSON odgovora WMS GetFeatureInfo (strategijska karta buke) */
export function skbGeoJsonSnippet(json) {
  if (!json || typeof json !== 'object') return '—';
  if (Array.isArray(json.features)) {
    if (json.features.length === 0) return '';
    const p = json.features[0].properties || {};
    return Object.entries(p)
      .slice(0, 12)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');
  }
  if (json.raw != null) return String(json.raw).slice(0, 500);
  return JSON.stringify(json).slice(0, 500);
}
