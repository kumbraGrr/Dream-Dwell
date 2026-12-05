/**
 * Behavioural spec for collapsePolygonInfoLayer + formatMultiZoneSummary.
 *
 * These tests express the business rules from the report spec:
 *   - Settlements: 1 result, prefer address match.
 *   - Land-use: keep multiple zones with percentages when overlap ≥ 10 %.
 *   - Other: 1 result, prefer largest overlap.
 *   - No containing polygons → fall back to nearest.
 */

import {
  collapsePolygonInfoLayer,
  formatMultiZoneSummary,
  MIN_OVERLAP_RATIO,
} from './infoLayerCollapse';

// ─── Helpers ───────────────────────────────────────────────────────────
const polygon = ({ name = 'Z', inside = true, overlap = null, distance = null, attrs = {} } = {}) => ({
  type: 'polygon',
  userFriendlyName: name,
  containsSearchedLocation: inside,
  overlapRatio: overlap,
  distance,
  ...attrs,
});

// ═══════════════════════════════════════════════════════════════════════
// Settlements — single ground-truth match
// ═══════════════════════════════════════════════════════════════════════
describe('collapsePolygonInfoLayer — settlements', () => {
  test('Eight settlements all "inside" → keep only the one matching address', () => {
    const items = [
      polygon({ name: 'Dobri Dol' }),
      polygon({ name: 'Dinko Šimunović' }),
      polygon({ name: 'Petrova' }),       // ← matches address
      polygon({ name: 'Mašićeva' }),
      polygon({ name: 'Ružmarinka' }),
      polygon({ name: 'Voćarska' }),
      polygon({ name: 'Maksimir' }),
      polygon({ name: 'Kozjak' }),
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'settlements',
      addressSettlement: 'Petrova',
    });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('Petrova');
  });

  test('Multiple inside, NONE match address → fallback to largest overlap', () => {
    const items = [
      polygon({ name: 'Foo', overlap: 0.2 }),
      polygon({ name: 'Bar', overlap: 0.7 }),  // ← largest
      polygon({ name: 'Baz', overlap: 0.4 }),
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'settlements',
      addressSettlement: 'Petrova',
    });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('Bar');
  });

  test('Address match wins even when another polygon has higher overlap', () => {
    const items = [
      polygon({ name: 'Foo', overlap: 0.9 }),
      polygon({ name: 'Petrova', overlap: 0.3 }),  // ← matches address (wins)
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'settlements',
      addressSettlement: 'Petrova',
    });

    expect(result[0].userFriendlyName).toBe('Petrova');
  });

  test('Address match is case- and quote-insensitive', () => {
    const items = [
      polygon({ name: '"Dinko Šimunović"' }),
      polygon({ name: 'Petrova' }),
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'settlements',
      addressSettlement: 'dinko šimunović',  // lowercase, no quotes
    });

    expect(result[0].userFriendlyName).toBe('"Dinko Šimunović"');
  });

  test('No inside polygons → return single nearest (by distance)', () => {
    const items = [
      polygon({ inside: false, name: 'A', distance: 0.500 }),
      polygon({ inside: false, name: 'B', distance: 0.120 }),  // closest
      polygon({ inside: false, name: 'C', distance: 0.300 }),
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'settlements',
      addressSettlement: 'X',
    });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('B');
  });

  test('Empty items → empty result', () => {
    expect(
      collapsePolygonInfoLayer({ items: [], layerKind: 'settlements', addressSettlement: 'X' })
    ).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Land-use — KEEP multiple zones with percentages
// ═══════════════════════════════════════════════════════════════════════
describe('collapsePolygonInfoLayer — land-use (multi-zone)', () => {
  test('Building straddles two zones (70/30) → both kept, sorted desc', () => {
    const items = [
      polygon({ name: 'Stambena',         overlap: 0.70 }),
      polygon({ name: 'Park',             overlap: 0.30 }),
    ];

    const result = collapsePolygonInfoLayer({
      items,
      layerKind: 'landuse',
    });

    expect(result).toHaveLength(2);
    expect(result[0].userFriendlyName).toBe('Stambena');
    expect(result[1].userFriendlyName).toBe('Park');
  });

  test('Building 100 % in one zone → only that one', () => {
    const items = [polygon({ name: 'Stambena', overlap: 1.0 })];

    const result = collapsePolygonInfoLayer({ items, layerKind: 'landuse' });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('Stambena');
  });

  test('Three zones, one below 10 % threshold → only the two above threshold', () => {
    const items = [
      polygon({ name: 'Big',   overlap: 0.65 }),
      polygon({ name: 'Mid',   overlap: 0.30 }),
      polygon({ name: 'Tiny',  overlap: 0.05 }),  // ← dropped (below MIN_OVERLAP_RATIO)
    ];

    const result = collapsePolygonInfoLayer({ items, layerKind: 'landuse' });

    expect(result.map((r) => r.userFriendlyName)).toEqual(['Big', 'Mid']);
  });

  test('No overlapRatio available → fallback to all inside polygons in input order', () => {
    // Legacy data shape from before the backend started returning ratios.
    const items = [
      polygon({ name: 'A', overlap: null }),
      polygon({ name: 'B', overlap: null }),
    ];

    const result = collapsePolygonInfoLayer({ items, layerKind: 'landuse' });

    expect(result.map((r) => r.userFriendlyName)).toEqual(['A', 'B']);
  });

  test('No inside polygons in land-use → single nearest (as fallback context)', () => {
    const items = [
      polygon({ inside: false, name: 'A', distance: 0.500 }),
      polygon({ inside: false, name: 'B', distance: 0.150 }),
    ];

    const result = collapsePolygonInfoLayer({ items, layerKind: 'landuse' });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('B');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Other (default) — single, prefer largest overlap
// ═══════════════════════════════════════════════════════════════════════
describe('collapsePolygonInfoLayer — other layers', () => {
  test('Multiple inside polygons → single result (largest overlap)', () => {
    const items = [
      polygon({ name: 'X', overlap: 0.3 }),
      polygon({ name: 'Y', overlap: 0.6 }),  // ← largest
    ];

    const result = collapsePolygonInfoLayer({ items, layerKind: 'other' });

    expect(result).toHaveLength(1);
    expect(result[0].userFriendlyName).toBe('Y');
  });

  test('Default layerKind when omitted is "other"', () => {
    const items = [polygon({ name: 'A', overlap: 0.9 })];
    const result = collapsePolygonInfoLayer({ items });
    expect(result).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// formatMultiZoneSummary
// ═══════════════════════════════════════════════════════════════════════
describe('formatMultiZoneSummary', () => {
  test('Two zones → "70 % Stambena, 30 % Park"', () => {
    expect(
      formatMultiZoneSummary([
        { label: 'Stambena', overlapRatio: 0.7 },
        { label: 'Park',     overlapRatio: 0.3 },
      ])
    ).toBe('70 % Stambena, 30 % Park');
  });

  test('One zone → "100 % Stambena"', () => {
    expect(formatMultiZoneSummary([{ label: 'Stambena', overlapRatio: 1.0 }]))
      .toBe('100 % Stambena');
  });

  test('Three zones → joined by comma', () => {
    expect(
      formatMultiZoneSummary([
        { label: 'A', overlapRatio: 0.5 },
        { label: 'B', overlapRatio: 0.3 },
        { label: 'C', overlapRatio: 0.2 },
      ])
    ).toBe('50 % A, 30 % B, 20 % C');
  });

  test('Empty list → empty string', () => {
    expect(formatMultiZoneSummary([])).toBe('');
  });

  test('Percentages are rounded to whole numbers', () => {
    expect(
      formatMultiZoneSummary([
        { label: 'A', overlapRatio: 0.666 },
        { label: 'B', overlapRatio: 0.334 },
      ])
    ).toBe('67 % A, 33 % B');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Constant alignment
// ═══════════════════════════════════════════════════════════════════════
describe('Constants', () => {
  test('MIN_OVERLAP_RATIO matches the backend value (0.10)', () => {
    expect(MIN_OVERLAP_RATIO).toBe(0.10);
  });
});
