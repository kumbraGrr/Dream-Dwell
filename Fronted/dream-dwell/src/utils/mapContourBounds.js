/**
 * Bounding box [[minLon, minLat], [maxLon, maxLat]] za Valhalla/geojson izokrone (lista poligona).
 */
export function computeIsochroneBoundsFromContourResponses(pedestrianFeatures, carFeatures, centerLat, centerLon) {
  const rings = [];
  const pushRing = (coords) => {
    if (Array.isArray(coords?.[0]) && typeof coords[0][0] === 'number') {
      rings.push(coords);
    } else if (Array.isArray(coords?.[0]) && Array.isArray(coords[0][0])) {
      rings.push(coords[0]);
    }
  };

  for (const arr of [pedestrianFeatures, carFeatures]) {
    if (!Array.isArray(arr)) continue;
    for (const feat of arr) {
      const g = feat?.geometry;
      if (!g) continue;
      if (g.type === 'Polygon' && g.coordinates?.[0]) {
        pushRing(g.coordinates[0]);
      } else if (g.type === 'MultiPolygon' && g.coordinates?.length) {
        g.coordinates.forEach((poly) => {
          if (poly?.[0]) pushRing(poly[0]);
        });
      }
    }
  }

  if (rings.length === 0) {
    const pad = 0.025;
    return [
      [centerLon - pad, centerLat - pad * 0.8],
      [centerLon + pad, centerLat + pad * 0.8],
    ];
  }

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const ring of rings) {
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minLon) minLon = x;
      if (y < minLat) minLat = y;
      if (x > maxLon) maxLon = x;
      if (y > maxLat) maxLat = y;
    }
  }

  if (!Number.isFinite(minLon) || minLon === Infinity) {
    const pad = 0.025;
    return [
      [centerLon - pad, centerLat - pad * 0.8],
      [centerLon + pad, centerLat + pad * 0.8],
    ];
  }

  const padLon = Math.max(0.004, (maxLon - minLon) * 0.06);
  const padLat = Math.max(0.003, (maxLat - minLat) * 0.06);

  return [
    [minLon - padLon, minLat - padLat],
    [maxLon + padLon, maxLat + padLat],
  ];
}
