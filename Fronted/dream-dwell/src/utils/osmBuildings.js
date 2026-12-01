import { distanceMeters, metersToDeg, pointInRing } from './solarMath';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const DEFAULT_HEIGHT_M = 10;
const MAX_BUILDINGS = 400;

function parseHeightMeters(tags) {
  if (!tags) return null;
  if (tags.height) {
    const h = parseFloat(String(tags.height).replace(',', '.'));
    if (!Number.isNaN(h) && h > 0 && h < 300) return h;
  }
  if (tags['building:levels']) {
    const lv = parseFloat(String(tags['building:levels']).replace(',', '.'));
    if (!Number.isNaN(lv) && lv > 0 && lv < 100) return lv * 3;
  }
  if (tags.est_height) {
    const h = parseFloat(String(tags.est_height).replace(',', '.'));
    if (!Number.isNaN(h) && h > 0 && h < 300) return h;
  }
  return null;
}

function ringAreaM2(ring, lat) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x1 = (ring[j][0] - ring[0][0]) * 111132 * Math.cos(lat * Math.PI / 180);
    const y1 = (ring[j][1] - ring[0][1]) * 111132;
    const x2 = (ring[i][0] - ring[0][0]) * 111132 * Math.cos(lat * Math.PI / 180);
    const y2 = (ring[i][1] - ring[0][1]) * 111132;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/* Izvezeno za testove: označavanje nepoznate visine se dokazuje izravno nad
   ovom čistom funkcijom (bez Overpassa). */
export function elementToBuilding(el, anchorLat, anchorLon) {
  if (!el || el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 4) {
    return null;
  }
  let ring = el.geometry.map((p) => [Number(p.lon), Number(p.lat)]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring = ring.concat([first]);
  if (ring.length < 4) return null;

  let cLat = 0;
  let cLon = 0;
  for (const p of ring) {
    cLon += p[0];
    cLat += p[1];
  }
  cLat /= ring.length;
  cLon /= ring.length;

  let rMeters = 0;
  for (const p of ring) {
    rMeters = Math.max(rMeters, distanceMeters(cLat, cLon, p[1], p[0]));
  }

  const height = parseHeightMeters(el.tags) ?? DEFAULT_HEIGHT_M;
  const levels = el.tags?.['building:levels'] ? parseInt(el.tags['building:levels'], 10) : null;

  /* NEPOZNATA VISINA (zadaća B, točka 1): zgrada bez `height` i bez
     `building:levels` NEMA podataka — 10 m je pretpostavka, ne mjerenje. Pri
     niskom suncu (sjeverna pročelja, elevacija 2–6°) dužina sjene je
     visina/tan(elevacije) ≈ 20× visina, pa je razlika između kuće od 4 m i
     pretpostavljenih 10 m razlika između 88 i 220 m sjene — i uvijek u smjeru
     previše sjene. Visina ostaje 10 (konzervativna sjena; izbaciti zgradu iz
     scene bi lažno „osunčalo" lokaciju), ali sada s OZNAKOM koja putuje do
     prikaza. */
  const heightUnknown = !el.tags?.height && !el.tags?.['building:levels'];

  return {
    id: el.id,
    ring,
    height,
    levels: Number.isNaN(levels) ? null : levels,
    heightUnknown,
    cLat,
    cLon,
    rMeters,
    areaM2: ringAreaM2(ring, cLat),
    distM: distanceMeters(anchorLat, anchorLon, cLat, cLon),
    heightIsEstimated: !parseHeightMeters(el.tags),
  };
}

export async function fetchOsmBuildings(lat, lon, radiusM) {
  const r = Math.max(50, Math.min(600, radiusM));
  const query = `[out:json][timeout:25];(way(around:${r},${lat},${lon})["building"];);out geom tags;`;

  let lastError = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const buildings = (data.elements || [])
        .map((el) => elementToBuilding(el, lat, lon))
        .filter(Boolean)
        .sort((a, b) => a.distM - b.distM)
        .slice(0, MAX_BUILDINGS);
      return buildings;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('Overpass nije dostupan');
}

export function buildingsToGeoJson(buildings, selectedId) {
  return {
    type: 'FeatureCollection',
    features: buildings.map((b) => ({
      type: 'Feature',
      id: b.id,
      properties: {
        id: b.id,
        height: b.height,
        levels: b.levels,
        selected: b.id === selectedId,
      },
      geometry: { type: 'Polygon', coordinates: [b.ring] },
    })),
  };
}

export function findBuildingAtPoint(buildings, lng, lat) {
  for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i];
    if (pointInRing([lng, lat], b.ring)) return b;
  }
  return null;
}

export function movePointMeters(lat, lon, eastM, northM) {
  const { dLat, dLon } = metersToDeg(eastM, northM, lat);
  return { lat: lat + dLat, lon: lon + dLon };
}
