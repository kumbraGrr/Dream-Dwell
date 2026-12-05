/**
 * Behavioural spec for computeWalkability.
 *
 * Three execution modes:
 *   1. Isochrones available → use point-in-polygon membership.
 *   2. No isochrones → fall back to straight-line distance buckets
 *      (5 min ≤ 0.4 km, 10 min ≤ 0.85 km, 15 min ≤ 1.2 km).
 *   3. Mixed (some isochrones missing) → use whatever is available per band.
 */

import {
  computeWalkability,
  WALKABILITY_ESSENTIALS,
  STRAIGHT_LINE_BUCKETS_KM,
} from './walkability';

// ─── Helpers ───────────────────────────────────────────────────────────
const entry = (category, items) => ({ category, items });
const item = (distanceKm, extra = {}) => ({ distance: distanceKm, reprojectedX: 0, reprojectedY: 0, ...extra });

describe('computeWalkability — straight-line fallback (no isochrones)', () => {
  test('All 6 essentials within 5-min radius → satisfiedAt15 = 6, all t5/t10/t15 true', () => {
    const data = WALKABILITY_ESSENTIALS.map((ess) =>
      entry(ess.keywords[0], [item(0.1)])
    );

    const res = computeWalkability(data, {}, null);

    expect(res.satisfiedAt15).toBe(6);
    expect(res.total).toBe(6);
    expect(res.rows).toHaveLength(6);
    for (const r of res.rows) {
      expect(r.t5).toBe(true);
      expect(r.t10).toBe(true);
      expect(r.t15).toBe(true);
    }
  });

  test('4 essentials within 15-min, 2 missing entirely → satisfiedAt15 = 4', () => {
    const data = [
      entry('shops', [item(0.5)]),
      entry('food', [item(0.7)]),
      entry('transit', [item(1.0)]),
      entry('edu', [item(1.1)]),
      // health + parks: no entries
    ];

    const res = computeWalkability(data, {}, null);

    expect(res.satisfiedAt15).toBe(4);
    const byKey = Object.fromEntries(res.rows.map((r) => [r.key, r]));
    expect(byKey.shops.t15).toBe(true);
    expect(byKey.health.t15).toBe(false);
    expect(byKey.parks.t15).toBe(false);
  });

  test('Item beyond 15-min radius does NOT count', () => {
    // 2.0 km is well beyond the 1.2 km / 15-min bucket.
    const data = [entry('shops', [item(2.0)])];

    const res = computeWalkability(data, {}, null);

    expect(res.satisfiedAt15).toBe(0);
    expect(res.rows.find((r) => r.key === 'shops').t15).toBe(false);
  });

  test('Empty category entries → satisfiedAt15 = 0, all rows false', () => {
    const res = computeWalkability([], {}, null);

    expect(res.satisfiedAt15).toBe(0);
    expect(res.rows).toHaveLength(6);
    for (const r of res.rows) {
      expect(r.t5).toBe(false);
      expect(r.t10).toBe(false);
      expect(r.t15).toBe(false);
    }
  });

  test('Distance thresholds at the bucket edges', () => {
    // 0.4 km — exactly on the 5-min edge, should count for 5-min.
    const data5 = [entry('shops', [item(0.4)])];
    const res5 = computeWalkability(data5, {}, null);
    expect(res5.rows.find((r) => r.key === 'shops').t5).toBe(true);

    // 0.85 km — exactly on 10-min edge, should count for 10-min but not 5.
    const data10 = [entry('shops', [item(0.85)])];
    const res10 = computeWalkability(data10, {}, null);
    const shops10 = res10.rows.find((r) => r.key === 'shops');
    expect(shops10.t5).toBe(false);
    expect(shops10.t10).toBe(true);

    // 1.2 km — on 15-min edge.
    const data15 = [entry('shops', [item(1.2)])];
    const res15 = computeWalkability(data15, {}, null);
    const shops15 = res15.rows.find((r) => r.key === 'shops');
    expect(shops15.t10).toBe(false);
    expect(shops15.t15).toBe(true);
  });
});

describe('computeWalkability — isochrone mode', () => {
  test('isPointInIsochrone is consulted when isochronePolygons is non-empty', () => {
    // Item at (10, 20). Only the 15-min isochrone returns true for it.
    const isPoint = (lon, lat, mode, minutes) => {
      expect(mode).toBe('pedestrian');
      return minutes === 15;
    };
    const data = [entry('shops', [item(0.5, { reprojectedX: 10, reprojectedY: 20 })])];
    const iso = { 'pedestrian-5': {}, 'pedestrian-10': {}, 'pedestrian-15': {} };

    const res = computeWalkability(data, iso, isPoint);

    const shops = res.rows.find((r) => r.key === 'shops');
    expect(shops.t5).toBe(false);
    expect(shops.t10).toBe(false);
    expect(shops.t15).toBe(true);
    expect(res.satisfiedAt15).toBe(1);
  });

  test('Items missing reprojected coords are skipped in isochrone mode', () => {
    const isPoint = () => true; // would say yes to everything
    const data = [entry('shops', [{ distance: 0.5 }])]; // no reprojectedX/Y
    const iso = { 'pedestrian-15': {} };

    const res = computeWalkability(data, iso, isPoint);

    // Falls back to distance-bucket for items without coords.
    const shops = res.rows.find((r) => r.key === 'shops');
    expect(shops.t15).toBe(true); // 0.5 km is within 1.2 km bucket
  });
});

describe('computeWalkability — keyword matching', () => {
  test('Croatian display label "Restorani i kafići" matches food essential', () => {
    const data = [entry('Restorani i kafići', [item(0.3)])];
    const res = computeWalkability(data, {}, null);

    expect(res.rows.find((r) => r.key === 'food').t15).toBe(true);
  });

  test('Category key alone is enough — display label not required', () => {
    // Entry has only `category` (raw key), no display fields.
    const data = [{ category: 'public_transport', items: [item(0.2)] }];
    const res = computeWalkability(data, {}, null);

    expect(res.rows.find((r) => r.key === 'transit').t15).toBe(true);
  });

  test('Unrelated category does NOT satisfy any essential', () => {
    const data = [entry('Klizišta', [item(0.1)])]; // landslides
    const res = computeWalkability(data, {}, null);

    expect(res.satisfiedAt15).toBe(0);
  });

  test('Croatian diacritics: "Dućani i tržnice" matches shops essential', () => {
    const data = [entry('Dućani i tržnice', [item(0.5)])];
    const res = computeWalkability(data, {}, null);

    expect(res.rows.find((r) => r.key === 'shops').t15).toBe(true);
  });

  test('Croatian diacritics: "Osnovna škola" matches edu essential', () => {
    const data = [entry('Osnovna škola', [item(0.5)])];
    const res = computeWalkability(data, {}, null);

    expect(res.rows.find((r) => r.key === 'edu').t15).toBe(true);
  });

  test('"Supermarketi" matches shops essential via "market" keyword', () => {
    const data = [entry('Supermarketi', [item(0.5)])];
    const res = computeWalkability(data, {}, null);

    expect(res.rows.find((r) => r.key === 'shops').t15).toBe(true);
  });
});

describe('computeWalkability — verdict band', () => {
  test('6/6 essentials satisfied → verdict "all"', () => {
    const data = WALKABILITY_ESSENTIALS.map((ess) => entry(ess.keywords[0], [item(0.5)]));
    expect(computeWalkability(data, {}, null).verdict).toBe('all');
  });

  test('5/6 satisfied → verdict "almost-all"', () => {
    const data = WALKABILITY_ESSENTIALS
      .slice(0, 5)
      .map((ess) => entry(ess.keywords[0], [item(0.5)]));
    expect(computeWalkability(data, {}, null).verdict).toBe('almost-all');
  });

  test('3/6 satisfied → verdict "partial"', () => {
    const data = WALKABILITY_ESSENTIALS
      .slice(0, 3)
      .map((ess) => entry(ess.keywords[0], [item(0.5)]));
    expect(computeWalkability(data, {}, null).verdict).toBe('partial');
  });

  test('1/6 satisfied → verdict "car-dependent"', () => {
    const data = [entry(WALKABILITY_ESSENTIALS[0].keywords[0], [item(0.5)])];
    expect(computeWalkability(data, {}, null).verdict).toBe('car-dependent');
  });

  test('0/6 satisfied → verdict "car-dependent"', () => {
    expect(computeWalkability([], {}, null).verdict).toBe('car-dependent');
  });
});

describe('computeWalkability — robustness', () => {
  test('Null / undefined inputs produce a result, not a throw', () => {
    expect(() => computeWalkability(null, null, null)).not.toThrow();
    expect(() => computeWalkability(undefined, undefined, undefined)).not.toThrow();
  });

  test('Item with non-numeric distance is skipped', () => {
    const data = [entry('shops', [{ distance: 'foo' }, item(0.1)])];
    const res = computeWalkability(data, {}, null);
    expect(res.rows.find((r) => r.key === 'shops').t15).toBe(true);
  });
});
