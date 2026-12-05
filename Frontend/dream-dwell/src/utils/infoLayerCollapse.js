/**
 * Information-layer polygon collapse rules for the report.
 *
 * Background: when the user's address (or selected building) falls near a
 * boundary between admin polygons — settlements, land-use zones, planning
 * areas — the backend can legitimately return MULTIPLE polygons that
 * "contain" the location. We need to decide how to render that:
 *
 *  • Settlements / Naselja: a point can only be in ONE settlement
 *    semantically. We collapse to the one whose name matches the address-
 *    resolved settlement; if no match, the polygon with the largest overlap
 *    ratio (or the first, when no ratios are available).
 *
 *  • Land-use / planning / Koristenje_povrsina: a building can LEGITIMATELY
 *    straddle two zones (e.g. partial residential / partial park). In that
 *    case, we render BOTH zones with their overlap percentages so the reader
 *    sees "70 % Stambena, 30 % Park". Only zones with overlap ≥ 10 % are
 *    rendered (boundary noise is dropped — same threshold as the backend).
 *
 *  • Other (default): collapse to one polygon, preferring the largest
 *    overlap ratio. If no ratios available, the first containing polygon.
 *
 *  • When no polygon contains the point: return the single nearest polygon
 *    (so the report shows "U blizini" rather than a long list of distant
 *    zones).
 */

/** Same as the backend constant — keep them aligned. */
export const MIN_OVERLAP_RATIO = 0.10;

/**
 * Collapse a list of polygon items for one info-layer category.
 *
 * @param {Object} opts
 * @param {Array}  opts.items          Polygon items as delivered by the API.
 * @param {string} opts.layerKind      'settlements' | 'landuse' | 'other'
 * @param {string} [opts.addressSettlement] Address-resolved settlement name
 *   (used only when layerKind === 'settlements').
 *
 * @returns {Array} The polygon items that should be rendered, in the order
 *   they should appear. Each retains its original shape; the only addition
 *   is that `overlapRatio` (when known) is preserved so the renderer can
 *   show percentages for landuse cases.
 */
export function collapsePolygonInfoLayer({ items = [], layerKind = 'other', addressSettlement } = {}) {
  if (!items || items.length === 0) return [];

  const insideItems = items.filter((i) => i.containsSearchedLocation !== false);

  // No containing polygons → return the single nearest as fallback context.
  if (insideItems.length === 0) {
    const withDist = items.filter((i) => i.distance != null);
    const pool = withDist.length > 0 ? withDist : items;
    const nearest = pool.reduce((a, b) =>
      (a.distance ?? Infinity) <= (b.distance ?? Infinity) ? a : b
    );
    return [nearest];
  }

  if (layerKind === 'settlements') {
    // Try to match the address-resolved settlement name (case- and quote-insensitive).
    if (addressSettlement) {
      const normalise = (s) =>
        String(s ?? '')
          .replace(/['"«»„"]/g, '')
          .trim()
          .toLowerCase();
      const target = normalise(addressSettlement);
      /* Ime naselja je VRIJEDNOST stupca (`Ime`), ne `userFriendlyName` —
         taj je naziv sloja („Naselja") i nikad se nije podudarao. Zato je
         1.9 pisala „Stenjevec - jug" dok je naslovnica pisala „Špansko - jug". */
      const candidates = (i) => [
        i.userFriendlyName,
        i.name,
        ...(Array.isArray(i.columnValues) ? i.columnValues : []),
      ];
      const match = insideItems.find((i) => candidates(i).some((v) => normalise(v) === target));
      if (match) return [match];
    }
    // Fallback: largest overlap ratio, or first item when no ratios are available.
    const withRatio = insideItems.filter((i) => i.overlapRatio != null);
    if (withRatio.length > 0) {
      const best = withRatio.reduce((a, b) =>
        a.overlapRatio >= b.overlapRatio ? a : b
      );
      return [best];
    }
    return [insideItems[0]];
  }

  if (layerKind === 'landuse') {
    const withRatio = insideItems.filter((i) => i.overlapRatio != null);
    if (withRatio.length > 0) {
      return withRatio
        .filter((i) => i.overlapRatio >= MIN_OVERLAP_RATIO)
        .sort((a, b) => b.overlapRatio - a.overlapRatio);
    }
    // Legacy data: no ratios — keep all inside items in input order.
    return [...insideItems];
  }

  // 'other' (default): single result, prefer largest overlap ratio.
  const withRatio = insideItems.filter((i) => i.overlapRatio != null);
  if (withRatio.length > 0) {
    const best = withRatio.reduce((a, b) =>
      a.overlapRatio >= b.overlapRatio ? a : b
    );
    return [best];
  }
  return [insideItems[0]];
}

/**
 * Format a small list of (zone, ratio) pairs into a one-line summary string
 * for the report: e.g. "70 % Stambena, 30 % Park".
 *
 * @param {Array<{label: string, overlapRatio: number}>} zones
 */
export function formatMultiZoneSummary(zones) {
  if (!zones || zones.length === 0) return '';
  return zones
    .map((z) => `${Math.round(z.overlapRatio * 100)} % ${z.label}`)
    .join(', ');
}
