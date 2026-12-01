/**
 * Slike karte za Word izvještaj — zgrada, dohvat autom, dohvat pješice.
 *
 * ZAŠTO NE SNIMKA EKRANA
 * ──────────────────────
 * Word je dosad imao jednu sliku: snimku korisnikove karte kakva je u tom
 * trenutku — s onim zumom, podlogom i slojevima koje je korisnik ostavio, i s
 * konturama auta i pješaka jednu preko druge. Referentni izvještaj ima tri
 * zasebne slike (zgrada na satelitu, auto 5/10/15, pješice 5/10/15/30), svaku
 * uokvirenu na ono što prikazuje.
 *
 * Zato se svaka slika crta u SKRIVENOJ karti: vlastiti kontejner izvan ekrana,
 * vlastita podloga i okvir, samo slojevi koji pripadaju slici. Korisnikova
 * karta se ne dira (nema treptanja, promjene zuma ni vraćanja stanja).
 *
 * Crtež je resurs, ne podatak (kao logo i font): pločice podloge se dohvaćaju,
 * ali nijedna brojka izvještaja ne dolazi odavde.
 */

import { BASEMAP_OPTIONS, CONTOUR_COLORS } from '../components/map/MapConstants';

const PED_TIMES = [30, 15, 10, 5];   // crtanje od najveće prema najmanjoj
const CAR_TIMES = [15, 10, 5];

const FILL_OPACITY = {
  pedestrian: { 5: 0.45, 10: 0.4, 15: 0.35, 30: 0.3 },
  car: { 5: 0.4, 10: 0.35, 15: 0.3 },
};

function basemapStyle(value) {
  return BASEMAP_OPTIONS.find((o) => o.value === value)?.url
    || BASEMAP_OPTIONS[0].url;
}

/**
 * Stil spreman za skrivenu karticu.
 *
 * Stil zadan kao OBJEKT (satelit) MapLibre učitava tek nakon jednog okvira
 * animacije (`Style.loadJSON` → `frameAsync`), a isto vrijedi za rasterski
 * izvor s ugrađenim `tiles` (`loadTileJson`). Kartica u pozadini okvir ne
 * dobiva, pa satelitska slika nikad ne nastane (provjereno u pregledniku).
 * Stil i izvor zadani kao URL toga čekanja nemaju — zato oba dobivaju blob
 * URL s istim sadržajem. Stil se kopira: `BASEMAP_OPTIONS` dijeli i živa karta.
 *
 * @returns {{style: object|string, blobUrls: string[]}}
 */
function styleForOffscreen(style) {
  if (!style || typeof style !== 'object' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return { style, blobUrls: [] };
  }
  const copy = JSON.parse(JSON.stringify(style));
  const blobUrls = [];
  const asBlobUrl = (obj) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
    blobUrls.push(url);
    return url;
  };
  Object.values(copy.sources || {}).forEach((src) => {
    if (src && src.type === 'raster' && Array.isArray(src.tiles) && !src.url) {
      src.url = asBlobUrl({ tilejson: '2.2.0', tiles: src.tiles, attribution: src.attribution || '' });
      delete src.tiles;
    }
  });
  return { style: asBlobUrl(copy), blobUrls };
}

function publicUrl(path) {
  const base = (typeof process !== 'undefined' && process.env && process.env.PUBLIC_URL) || '';
  return `${base}${path}`;
}

function closeRing(coords) {
  const ring = (coords || []).map((c) => [Number(c[0]), Number(c[1])]);
  if (ring.length < 3) return null;
  const [fx, fy] = ring[0];
  const [lx, ly] = ring[ring.length - 1];
  if (fx !== lx || fy !== ly) ring.push([fx, fy]);
  return ring;
}

function contourFeature(contour) {
  const ring = closeRing(contour?.coordinates);
  if (!ring) return null;
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

/** [[minLon, minLat], [maxLon, maxLat]] preko svih koordinata geometrije. */
function boundsOfCoords(coordsList) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const visit = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]);
      return;
    }
    c.forEach(visit);
  };
  coordsList.forEach(visit);
  if (!Number.isFinite(minX)) return null;
  return [[minX, minY], [maxX, maxY]];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Tjera kartu sinkronim `redraw()` dok uvjet ne bude ispunjen.
 *
 * MapLibre crta (i tek tada traži pločice i javlja 'load'/'idle') samo na
 * requestAnimationFrame — a kartica u pozadini ga NE dobiva. Tko je za vrijeme
 * izvoza prešao na drugu karticu, dobio bi tri prazne karte nakon minute
 * čekanja (provjereno). `redraw()` crta odmah, bez okvira animacije.
 */
async function pumpUntil(map, done, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { map.redraw(); } catch { /* stil još nije spreman */ }
    if (done()) return true;
    await sleep(120);
  }
  return false;
}

/**
 * Iscrtaj jednu sliku karte u skrivenom kontejneru.
 *
 * @returns {Promise<{dataUrl:string, width:number, height:number}|null>}
 *   null kad crtanje nije uspjelo (nema WebGL-a, podloga nije stigla na vrijeme…)
 *   — pozivatelj tada ispiše napomenu, izvještaj se ne ruši.
 */
export async function renderMapImage({
  basemap = 'dark',
  bounds = null,
  center = null,
  zoom = 16,
  padding = 36,
  polygons = [],
  home = null,
  width = 1100,
  height = 760,
  pixelRatio = 1.5,
  timeoutMs = 20000,
} = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  let maplibregl;
  try {
    maplibregl = (await import('maplibre-gl')).default;
  } catch {
    return null;
  }

  const container = document.createElement('div');
  Object.assign(container.style, {
    position: 'fixed',
    left: '-30000px',
    top: '0px',
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: 'none',
  });
  document.body.appendChild(container);

  let map = null;
  const { style, blobUrls } = styleForOffscreen(basemapStyle(basemap));
  try {
    map = new maplibregl.Map({
      container,
      style,
      interactive: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0,
      pixelRatio,
      ...(bounds
        ? { bounds, fitBoundsOptions: { padding } }
        : { center: center ? [center.lon, center.lat] : [15.9819, 45.815], zoom }),
    });

    if (!(await pumpUntil(map, () => !!map.isStyleLoaded(), timeoutMs))) return null;

    polygons.forEach((p, i) => {
      const id = `dd-poly-${i}`;
      map.addSource(id, { type: 'geojson', data: p.data });
      map.addLayer({
        id: `${id}-fill`,
        type: 'fill',
        source: id,
        paint: { 'fill-color': p.color, 'fill-opacity': p.fillOpacity ?? 0.35 },
      });
      map.addLayer({
        id: `${id}-line`,
        type: 'line',
        source: id,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': p.lineColor || p.color, 'line-width': p.lineWidth ?? 2 },
      });
    });

    if (home && home.lat != null && home.lon != null) {
      const point = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [home.lon, home.lat] } };
      map.addSource('dd-home', { type: 'geojson', data: point });
      let iconOk = false;
      try {
        const img = await map.loadImage(publicUrl('/home.png'));
        map.addImage('dd-home-icon', img.data);
        map.addLayer({
          id: 'dd-home',
          type: 'symbol',
          source: 'dd-home',
          layout: { 'icon-image': 'dd-home-icon', 'icon-size': 0.085, 'icon-allow-overlap': true },
        });
        iconOk = true;
      } catch { /* ikona nije stigla — krug ispod */ }
      if (!iconOk) {
        map.addLayer({
          id: 'dd-home',
          type: 'circle',
          source: 'dd-home',
          paint: {
            'circle-radius': 9,
            'circle-color': '#14B8A6',
            'circle-stroke-color': '#0F2A44',
            'circle-stroke-width': 3,
          },
        });
      }
    }

    // Pločice podloge koje ne stignu na vrijeme ne ruše sliku: konture i
    // oznaka su ono što slika dokazuje, podloga je kontekst.
    await pumpUntil(map, () => map.loaded() && map.areTilesLoaded(), timeoutMs);
    map.redraw();
    const canvas = map.getCanvas();
    // JPEG: satelitska podloga u PNG-u je 3–4 MB po slici, a Word ih nosi tri.
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), width: canvas.width, height: canvas.height };
  } catch {
    return null;
  } finally {
    try { if (map) map.remove(); } catch { /* već uklonjena */ }
    container.remove();
    blobUrls.forEach((u) => URL.revokeObjectURL(u));
  }
}

/** Legenda za kartu izokrona: [{label, color}] u redoslijedu 5 → 30. */
export function isochroneLegend(type, contours) {
  const times = type === 'car' ? [...CAR_TIMES].reverse() : [...PED_TIMES].reverse();
  const have = new Set((contours || []).filter((c) => c.type === type).map((c) => Number(c.timeMinutes)));
  return times
    .filter((t) => have.has(t))
    .map((t) => ({ label: `${t} min`, color: CONTOUR_COLORS[type]?.[t] || '#888888' }));
}

/**
 * Tri slike za sekciju 1 Worda. Svaka je null kad nema što prikazati ili
 * crtanje nije uspjelo; ostale se i dalje crtaju.
 *
 * @param {object} p
 * @param {{lat:number, lon:number}} p.location
 * @param {object|null} p.buildingGeometry GeoJSON (Multi)Polygon odabrane zgrade
 * @param {Array} p.contours konture s karte ({type, timeMinutes, coordinates})
 */
export async function renderReportMapImages({ location, buildingGeometry = null, contours = [] } = {}) {
  const home = location && location.lat != null ? { lat: location.lat, lon: location.lon } : null;

  // 1.1 — zgrada na satelitu. Bez tlocrta: ista podloga, uži zum na točku.
  const buildingPolys = [];
  let buildingBounds = null;
  if (buildingGeometry && buildingGeometry.type && buildingGeometry.coordinates) {
    buildingPolys.push({
      data: { type: 'Feature', properties: {}, geometry: buildingGeometry },
      color: '#2563EB',
      lineColor: '#1E3A8A',
      fillOpacity: 0.55,
      lineWidth: 2.5,
    });
    const b = boundsOfCoords([buildingGeometry.coordinates]);
    if (b) {
      // Zgrada u sredini, s okolicom od ~250 m sa svake strane.
      const padLat = 0.0023;
      const padLon = 0.0034;
      buildingBounds = [[b[0][0] - padLon, b[0][1] - padLat], [b[1][0] + padLon, b[1][1] + padLat]];
    }
  }
  const buildingJob = home
    ? renderMapImage({
        basemap: 'satellite',
        bounds: buildingBounds,
        center: buildingBounds ? null : home,
        zoom: 16.5,
        padding: 10,
        polygons: buildingPolys,
        home,
        height: 640,
      })
    : Promise.resolve(null);

  const isoImage = async (type, times) => {
    const byTime = new Map(
      (contours || [])
        .filter((c) => c.type === type)
        .map((c) => [Number(c.timeMinutes), contourFeature(c)])
        .filter(([, f]) => f)
    );
    const layers = times
      .filter((t) => byTime.has(t))
      .map((t) => ({
        data: byTime.get(t),
        color: CONTOUR_COLORS[type]?.[t] || '#888888',
        fillOpacity: FILL_OPACITY[type]?.[t] ?? 0.3,
        lineWidth: 2,
      }));
    if (layers.length === 0) return null;
    // Okvir je najveća kontura (prva u popisu), ne sve zajedno.
    const bounds = boundsOfCoords([layers[0].data.geometry.coordinates]);
    return renderMapImage({ basemap: 'dark', bounds, polygons: layers, home });
  };

  // Usporedo: tri neovisne skrivene karte, ukupno čekanje = najsporija.
  const [building, car, pedestrian] = await Promise.all([
    buildingJob,
    isoImage('car', CAR_TIMES),
    isoImage('pedestrian', PED_TIMES),
  ]);

  return { building, car, pedestrian };
}
