/**
 * Configuration stores which DB columns are exposed as "display" columns via
 * ColumnDisplayNames (and ColumnNames). Values from the API arrive in columnValues
 * in the same order. This returns only those name/value pairs (the configured subset).
 *
 * @param {object} item — marker or polygon from API (camelCase or PascalCase)
 * @returns {{ name: string, value: string }[]}
 */
export function getConfigurableColumnPairs(item) {
  if (!item) return [];
  const rawVals = item.columnValues ?? item.ColumnValues;
  const displayNames = item.columnDisplayNames ?? item.ColumnDisplayNames;
  const colNames = item.columnNames ?? item.ColumnNames;
  if (!rawVals?.length) return [];

  const labels =
    displayNames?.length > 0
      ? displayNames
      : colNames?.length > 0
        ? colNames
        : [];
  if (!labels.length) return [];

  const n = Math.min(labels.length, rawVals.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    const label = labels[i];
    if (label == null || String(label).trim() === '') continue;
    const v = rawVals[i];
    out.push({
      name: String(label),
      value: v != null && String(v).trim() !== '' ? String(v) : '—',
    });
  }
  return out;
}

/** PostGIS / generic noise that should not be used as the only row title. */
const GEOMETRY_LABEL_NOISE = /^(polygon|multipolygon|linestring|point|geometrycollection)$/i;

/**
 * Short label for a polygon row in Details (prefers first meaningful configured attribute value).
 */
export function getPolygonItemTitle(item) {
  const friendly = String(item?.userFriendlyName ?? item?.UserFriendlyName ?? '').trim();
  if (friendly) return friendly;

  const pairs = getConfigurableColumnPairs(item);
  for (const p of pairs) {
    const v = (p.value || '').trim();
    if (!v || v === '—') continue;
    if (GEOMETRY_LABEL_NOISE.test(v)) continue;
    return v;
  }
  if (pairs.length > 0 && pairs[0].value) return pairs[0].value;
  const pcv = item.columnValues ?? item.ColumnValues;
  if (pcv?.length > 0 && pcv[0]) return String(pcv[0]);
  return item.name || (item.polygonId != null ? `Polygon ${item.polygonId}` : 'Polygon');
}
