import proj4 from 'proj4';
import API_BASE_URL from '../config/api';
import { apiAuthHeaders } from './apiAuth';

/**
 * Dohvat POI-ja (točaka i poligona) oko lokacije — IZDVOJENO iz `SearchBox.js`
 * (zadaća „ekran za ugađanje ocjene", korak 1).
 *
 * ZAŠTO POSTOJI: `findTypedGenericPoints` i `findTypedGenericPolygons` bile su
 * zapetljane s `setMarkers`/`addPolygonCallback` i radile su reprojekciju U
 * SEBI. Dvije kopije proj4 transformacije (HTRS96 → EPSG:4326) su način na
 * koji su točke jednom već završile na ekvatoru. Ovdje je sada jedan izvod.
 *
 * OBA pozivatelja zovu ovu funkciju:
 *  • `SearchBox` — dalje slaže svoje markere i poligone (isti oblik naniže,
 *    `ScoreResults` i `Details` ovise o njemu);
 *  • `ScoreTuner` — gradi zahtjev za `calculate-science` po prikvačenoj
 *    lokaciji.
 *
 * `signal` se prosljeđuje u `fetch` — ugađanje ocjene prekida dohvat kad se
 * prikvačena lokacija obriše dok je odgovor još u zraku.
 */

const HTRS96 = '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';

/**
 * @param {number} lat
 * @param {number} lon
 * @param {object} [opts]
 * @param {object|string|null} [opts.buildingGeometry] — GeoJSON tlocrt subjekta;
 *        backend onda radi poligon-na-poligon preklapanje umjesto točka-u-poligonu.
 * @param {AbortSignal} [opts.signal]
 * @param {boolean} [opts.points=true]   — dohvati `get-points`
 * @param {boolean} [opts.polygons=true] — dohvati `get-polygons`
 *
 * ZAŠTO SE DIJELOVI MOGU TRAŽITI ZASEBNO: `SearchBox` zove ovo dvaput (točke
 * pa poligoni). Dok su oba poziva slala OBA zahtjeva, poligoni su se na
 * serveru računali dvaput, a kad je `get-polygons` istekao (Gospodska 32,
 * 27. 10. 2026.: 72 s), greška je srušila i poziv za točke — koje su
 * stigle s 200. Izvještaj je tada imao 0/6 sadržaja, bez škola i parkova.
 * Nedohvaćen dio vraća se kao prazan niz.
 * @returns {Promise<{pointGroups: Array, polygonGroups: Array}>}
 *   Grupe u obliku backenda, samo s DODANIM WGS84 koordinatama:
 *     točke:   `reprojectedX` / `reprojectedY` (lon/lat);
 *     poligoni: `coordinates` = WGS84 vanjski prsten.
 *   Sve ostalo (categoryId, columnNames/Values, zastavice prikaza) putuje
 *   kroz nepromijenjeno.
 */
export async function fetchLocationPois(
  lat,
  lon,
  { buildingGeometry = null, signal, points = true, polygons = true } = {}
) {
  const body = { Lat: lat, Lon: lon };
  if (buildingGeometry) {
    body.BuildingGeometry = typeof buildingGeometry === 'string'
      ? buildingGeometry
      : JSON.stringify(buildingGeometry);
  }

  const requestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...apiAuthHeaders(),
    },
    body: JSON.stringify(body),
    signal,
  };

  const fetchGroups = async (path, label) => {
    const res = await fetch(`${API_BASE_URL}${path}`, requestInit);
    if (!res.ok) throw new Error(`${label} failed: HTTP ${res.status}`);
    return res.json();
  };

  const [pointGroups, polygonGroups] = await Promise.all([
    points ? fetchGroups('/Config/get-points', 'get-points') : Promise.resolve([]),
    polygons ? fetchGroups('/Config/get-polygons', 'get-polygons') : Promise.resolve([]),
  ]);

  if (!Array.isArray(pointGroups) || !Array.isArray(polygonGroups)) {
    throw new Error('Invalid POI response shape');
  }

  return {
    pointGroups: pointGroups.map((group) => ({
      ...group,
      pointGenericModel: (group.pointGenericModel || []).map((p) => {
        const coords = p?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) return p;
        const [reprojectedX, reprojectedY] = proj4(HTRS96, 'EPSG:4326', [coords[0], coords[1]]);
        return { ...p, reprojectedX, reprojectedY };
      }),
    })),
    polygonGroups: polygonGroups.map((group) => ({
      ...group,
      polygonGenericModel: (group.polygonGenericModel || []).map((poly) => {
        const ring = firstExteriorRing(poly);
        if (!ring) return poly;
        return {
          ...poly,
          // WGS84 vanjski prsten — isti oblik koji SearchBox dalje očekuje u
          // `polygonData.coordinates`.
          coordinates: ring.map(([x, y]) => proj4(HTRS96, 'EPSG:4326', [x, y])),
        };
      }),
    })),
  };
}

/** Vanjski prven prsten iz GeoJSON-a ili NTS serializacije (Polygon ili MultiPolygon). */
function firstExteriorRing(polygon) {
  const g = polygon?.geometry ?? polygon?.Geometry;
  let coords = null;
  if (Array.isArray(g?.coordinates)) coords = g.coordinates;
  else if (Array.isArray(g?.Coordinates)) coords = g.Coordinates;
  else if (Array.isArray(polygon?.coordinates)) coords = polygon.coordinates;
  if (!Array.isArray(coords) || coords.length === 0) return null;

  const first = coords[0];
  if (Array.isArray(first) && Array.isArray(first[0]) && Array.isArray(first[0][0])) {
    return first[0]; // MultiPolygon → prvi poligon, vanjski prsten
  }
  if (Array.isArray(first) && Array.isArray(first[0])) {
    return first; // Polygon → vanjski prsten
  }
  return null;
}
