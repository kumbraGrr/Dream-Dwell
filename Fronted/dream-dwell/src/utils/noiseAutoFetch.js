/**
 * Auto-fetch WMS noise data for report generation.
 *
 * Rules:
 *   1. Only fetch for locations inside the Zagreb metropolitan bbox
 *      (the SKB strategic noise map only covers Zagreb).
 *   2. Skip if data is already loaded (noiseRazinaDb present) or has an error.
 *   3. Always request all 4 time slots (Lday, Lden, Leve, Lnight).
 *   4. On failure → return an error object so section 1.6 renders
 *      "Podaci o buci nisu dostupni" instead of being silently omitted.
 *   5. Do NOT sync fetched data back to the UI panel — report only.
 */

import { fetchSkbNoiseForLocation } from './wmsSkbFetch';

/**
 * Approximate bounding box of the City of Zagreb administrative area.
 * Used to skip the WMS call entirely for locations outside Zagreb
 * (the SKB noise map has no data there).
 */
export const ZAGREB_BBOX = {
  south: 45.72,
  north: 45.90,
  west: 15.82,
  east: 16.17,
};

/** True if (lat, lon) falls inside the Zagreb metro bounding box. */
export function isInZagrebArea(lat, lon) {
  if (lat == null || lon == null) return false;
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  return (
    la >= ZAGREB_BBOX.south &&
    la <= ZAGREB_BBOX.north &&
    lo >= ZAGREB_BBOX.west &&
    lo <= ZAGREB_BBOX.east
  );
}

/**
 * Ensure noise data is available for a report.
 *
 * @param {object|null} existing  Current zagrebSkbWmsInfo (may be null)
 * @param {number|null} lat
 * @param {number|null} lon
 * @returns {object|null}  The noise info to pass to the report generator.
 *   - If data was already loaded, returns it unchanged.
 *   - If location is outside Zagreb, returns null (section omitted).
 *   - If fetch succeeds, returns the full noiseRazinaDb result.
 *   - If fetch fails, returns { error: '...' } so the report shows a note.
 */
export async function ensureNoiseDataForReport(existing, lat, lon) {
  // Already loaded — reuse
  if (existing?.noiseRazinaDb) return existing;

  // Already has an error from a previous attempt — pass it through
  if (existing?.error) return existing;

  // No coordinates → nothing to fetch
  if (lat == null || lon == null) return existing ?? null;

  // Outside Zagreb → SKB has no coverage, skip
  if (!isInZagrebArea(lat, lon)) return null;

  try {
    const data = await fetchSkbNoiseForLocation(lat, lon, 'Lday');
    return data;
  } catch (e) {
    return {
      lat: Number(lat),
      lng: Number(lon),
      loading: false,
      error: e?.message || String(e),
      byTransport: null,
      noiseRazinaDb: null,
      timeSlot: null,
    };
  }
}
