/**
 * Za negativne kategorije s postavljenim NegativeImpactMaxDistanceKm (km):
 * ako je najbliži objekt dalji od praga, kategorija se ne prikazuje u UI i ne treba ući u izvještaje.
 *
 * @param {Record<string, Array>} catMap rezultat groupItemsByCategory()
 * @param {Record<number, object>} categoryMetaById ključ = categoryId iz API-ja (Configuration)
 * @returns {Record<string, Array>} filtrirana mapa
 */
export function filterNegativeCategoriesBeyondRadius(catMap, categoryMetaById) {
  if (!catMap || !categoryMetaById || Object.keys(categoryMetaById).length === 0) {
    return catMap || {};
  }
  const out = { ...catMap };
  for (const name of Object.keys(out)) {
    const items = out[name];
    const id = items[0]?.categoryId;
    if (id == null) continue;
    const meta = categoryMetaById[id];
    if (!meta) continue;
    const isNeg = meta.isNegative ?? meta.IsNegative;
    const maxKm = meta.negativeImpactMaxDistanceKm ?? meta.NegativeImpactMaxDistanceKm;
    if (!isNeg || !(maxKm > 0)) continue;
    const distances = items
      .map((i) => (typeof i.distance === 'number' ? i.distance : null))
      .filter((d) => d != null && !Number.isNaN(d));
    if (distances.length === 0) continue;
    const minD = Math.min(...distances);
    if (minD > maxKm) {
      delete out[name];
    }
  }
  return out;
}
