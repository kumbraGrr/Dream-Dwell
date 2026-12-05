/**
 * Tests for noise auto-fetch during report generation.
 *
 * Desired behaviour (not derived from code — from requirements):
 *   1. Only fetch for locations inside Zagreb metro bbox.
 *   2. Skip fetch if data already loaded (noiseRazinaDb present).
 *   3. Skip fetch if a previous error is already recorded.
 *   4. Always request all 4 time slots (Lday default covers matrix).
 *   5. On fetch failure → return { error: '...' } so report shows a note.
 *   6. Do NOT sync data back to UI panel.
 *   7. Return null for locations outside Zagreb (section omitted entirely).
 *   8. Return null when coordinates are missing or invalid.
 */

import { isInZagrebArea, ensureNoiseDataForReport, ZAGREB_BBOX } from './noiseAutoFetch';

// ── Mock the WMS fetch ───────────────────────────────────────────────────
const mockFetch = jest.fn();
jest.mock('./wmsSkbFetch', () => ({
  fetchSkbNoiseForLocation: (...args) => mockFetch(...args),
}));

beforeEach(() => mockFetch.mockReset());

// ═══════════════════════════════════════════════════════════════════════
// isInZagrebArea
// ═══════════════════════════════════════════════════════════════════════

describe('isInZagrebArea', () => {
  test('Jordanovac (central Zagreb) is inside', () => {
    expect(isInZagrebArea(45.8305, 15.9968)).toBe(true);
  });

  test('Trg bana Jelacica (dead-center Zagreb) is inside', () => {
    expect(isInZagrebArea(45.8131, 15.9775)).toBe(true);
  });

  test('Split is outside', () => {
    expect(isInZagrebArea(43.5081, 16.4402)).toBe(false);
  });

  test('Rijeka is outside', () => {
    expect(isInZagrebArea(45.3271, 14.4422)).toBe(false);
  });

  test('Osijek is outside', () => {
    expect(isInZagrebArea(45.5550, 18.6955)).toBe(false);
  });

  test('null coordinates → false', () => {
    expect(isInZagrebArea(null, null)).toBe(false);
  });

  test('undefined coordinates → false', () => {
    expect(isInZagrebArea(undefined, 15.99)).toBe(false);
  });

  test('NaN coordinate → false', () => {
    expect(isInZagrebArea(NaN, 15.99)).toBe(false);
  });

  test('string coordinates that parse to Zagreb → true', () => {
    expect(isInZagrebArea('45.83', '15.99')).toBe(true);
  });

  test('bbox corners are inclusive', () => {
    expect(isInZagrebArea(ZAGREB_BBOX.south, ZAGREB_BBOX.west)).toBe(true);
    expect(isInZagrebArea(ZAGREB_BBOX.north, ZAGREB_BBOX.east)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// ensureNoiseDataForReport
// ═══════════════════════════════════════════════════════════════════════

describe('ensureNoiseDataForReport', () => {
  // ── Already loaded ───────────────────────────────────────────────────

  test('returns existing data unchanged when noiseRazinaDb is present', async () => {
    const existing = {
      lat: 45.83,
      lng: 15.99,
      noiseRazinaDb: { cesta: { Lday: 55 } },
    };
    const result = await ensureNoiseDataForReport(existing, 45.83, 15.99);
    expect(result).toBe(existing); // exact same reference
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('does not re-fetch when previous error is recorded', async () => {
    const existing = { error: 'HTTP 503', noiseRazinaDb: null };
    const result = await ensureNoiseDataForReport(existing, 45.83, 15.99);
    expect(result).toBe(existing);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // ── Outside Zagreb ───────────────────────────────────────────────────

  test('returns null for Split (outside Zagreb) — section omitted', async () => {
    const result = await ensureNoiseDataForReport(null, 43.51, 16.44);
    expect(result).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('returns null for Osijek — no WMS call made', async () => {
    const result = await ensureNoiseDataForReport(null, 45.55, 18.70);
    expect(result).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // ── Missing / invalid coordinates ────────────────────────────────────

  test('returns null when lat is null', async () => {
    const result = await ensureNoiseDataForReport(null, null, 15.99);
    expect(result).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('returns null when lon is null', async () => {
    const result = await ensureNoiseDataForReport(null, 45.83, null);
    expect(result).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('returns existing (unchanged) when both coords null but existing has no data', async () => {
    const existing = { loading: false };
    const result = await ensureNoiseDataForReport(existing, null, null);
    // No coords → can't fetch, return existing as-is
    expect(result).toBe(existing);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // ── Successful auto-fetch ────────────────────────────────────────────

  test('fetches noise data for Zagreb location when nothing loaded', async () => {
    const fakeResult = {
      lat: 45.83,
      lng: 15.99,
      loading: false,
      error: null,
      noiseRazinaDb: {
        cesta: { Lday: 62, Lden: 65, Leve: 58, Lnight: 50 },
        industrija: { Lday: null, Lden: null, Leve: null, Lnight: null },
        tramvaj: { Lday: 55, Lden: 57, Leve: 52, Lnight: 45 },
        zeljeznica: { Lday: null, Lden: null, Leve: null, Lnight: null },
      },
    };
    mockFetch.mockResolvedValue(fakeResult);

    const result = await ensureNoiseDataForReport(null, 45.83, 15.99);
    expect(result).toBe(fakeResult);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(45.83, 15.99, 'Lday');
  });

  test('fetches when existing is empty object (no noiseRazinaDb, no error)', async () => {
    const fakeResult = { noiseRazinaDb: { cesta: { Lday: 60 } } };
    mockFetch.mockResolvedValue(fakeResult);

    const result = await ensureNoiseDataForReport({}, 45.83, 15.99);
    expect(result).toBe(fakeResult);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  // ── Failed auto-fetch ────────────────────────────────────────────────

  test('returns error object on network failure — report shows "no data" note', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));

    const result = await ensureNoiseDataForReport(null, 45.83, 15.99);
    expect(result).not.toBeNull();
    expect(result.error).toBe('Network error');
    expect(result.noiseRazinaDb).toBeNull();
    expect(result.lat).toBeCloseTo(45.83);
    expect(result.lng).toBeCloseTo(15.99);
  });

  test('returns error object on timeout — does not throw', async () => {
    mockFetch.mockRejectedValue(new Error('Timeout'));

    const result = await ensureNoiseDataForReport(null, 45.83, 15.99);
    expect(result.error).toBe('Timeout');
    expect(result.noiseRazinaDb).toBeNull();
  });

  test('returns error object when fetch throws non-Error', async () => {
    mockFetch.mockRejectedValue('WMS unavailable');

    const result = await ensureNoiseDataForReport(null, 45.83, 15.99);
    expect(result.error).toBeTruthy();
    expect(result.noiseRazinaDb).toBeNull();
  });

  // ── All 4 time slots ────────────────────────────────────────────────

  test('fetched result contains all 4 time slots per transport', async () => {
    const fullMatrix = {
      noiseRazinaDb: {
        cesta: { Lday: 62, Lden: 65, Leve: 58, Lnight: 50 },
        industrija: { Lday: 40, Lden: 42, Leve: 38, Lnight: 35 },
        tramvaj: { Lday: 55, Lden: 57, Leve: 52, Lnight: 45 },
        zeljeznica: { Lday: 48, Lden: 50, Leve: 44, Lnight: 40 },
      },
    };
    mockFetch.mockResolvedValue(fullMatrix);

    const result = await ensureNoiseDataForReport(null, 45.83, 15.99);
    const slots = Object.keys(result.noiseRazinaDb.cesta);
    expect(slots).toContain('Lday');
    expect(slots).toContain('Lden');
    expect(slots).toContain('Leve');
    expect(slots).toContain('Lnight');
    expect(Object.keys(result.noiseRazinaDb)).toHaveLength(4); // 4 transport types
  });

  // ── No UI sync ───────────────────────────────────────────────────────

  test('function signature has no callback parameter — report-only by design', () => {
    // ensureNoiseDataForReport takes (existing, lat, lon) — no onUpdate callback
    expect(ensureNoiseDataForReport.length).toBe(3);
  });
});
