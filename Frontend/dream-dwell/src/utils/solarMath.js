import { union as turfUnion } from '@turf/turf';
import { facadeSeesSun } from './facades.js';

const RAD = Math.PI / 180;

/**
 * Sunčeva pozicija (azimut ° od sjevera u smjeru kazaljke, elevacija ° iznad horizonta)
 * za UTC milisekunde i WGS84 koordinate. Low-precision NOAA jednadžbe (~0.1°).
 */
export function sunPosition(dateMs, latDeg, lonDeg) {
  const jd = dateMs / 86400000 + 2440587.5;
  const n = jd - 2451545.0;

  const meanLon = (280.46 + 0.9856474 * n) % 360;
  const meanAnom = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const eclipLon =
    (meanLon + 1.915 * Math.sin(meanAnom) + 0.02 * Math.sin(2 * meanAnom)) * RAD;
  const obliq = (23.439 - 0.0000004 * n) * RAD;

  const rightAsc = Math.atan2(Math.cos(obliq) * Math.sin(eclipLon), Math.cos(eclipLon));
  const decl = Math.asin(Math.sin(obliq) * Math.sin(eclipLon));

  const gmstHours = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (gmstHours * 15 + lonDeg) * RAD;
  const phi = latDeg * RAD;

  const cosD = Math.cos(decl);
  const sx = cosD * Math.cos(rightAsc);
  const sy = cosD * Math.sin(rightAsc);
  const sz = Math.sin(decl);

  const sinT = Math.sin(lst);
  const cosT = Math.cos(lst);
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);

  const east = -sx * sinT + sy * cosT;
  const north = -sx * sinP * cosT - sy * sinP * sinT + sz * cosP;
  const up = sx * cosP * cosT + sy * cosP * sinT + sz * sinP;

  const elevation = Math.asin(Math.max(-1, Math.min(1, up))) / RAD;
  let azimuth = Math.atan2(east, north) / RAD;
  if (azimuth < 0) azimuth += 360;

  return { azimuth, elevation };
}

export function makeLocalDate(year, month, day, minutesFromMidnight) {
  const h = Math.floor(minutesFromMidnight / 60);
  const m = minutesFromMidnight % 60;
  return new Date(year, month - 1, day, h, m, 0, 0);
}

/**
 * Trenutak u vremenskoj zoni LOKACIJE, u UTC milisekundama.
 *
 * `makeLocalDate` gradi datum u zoni PREGLEDNIKA. Na karti to je uglavnom
 * ispravno — korisnik gleda svoj grad. U podijeljenom izvještaju nije: link
 * otvoren u Londonu prikazao bi zagrebačke sjene pomaknute za sat vremena, što
 * je oko 15° po azimutu Sunca. Dovoljno da jutarnja sjena padne na krivu
 * stranu ulice.
 *
 * Zona se zato zamrzne uz snimku i ovdje se pretvara natrag. Ljetno računanje
 * vremena rješava se u dva prolaza: prvi pogodak daje približan pomak, drugi
 * ga ispravi ako je prvi pao s krive strane prijelaza.
 *
 * @param {string|null} timeZone IANA zona (npr. 'Europe/Zagreb'); bez nje se
 *        vraća ponašanje `makeLocalDate`.
 */
export function makeZonedDateMs(year, month, day, minutesFromMidnight, timeZone) {
  const h = Math.floor(minutesFromMidnight / 60);
  const mi = minutesFromMidnight % 60;
  if (!timeZone) return makeLocalDate(year, month, day, minutesFromMidnight).getTime();

  const wallUtc = Date.UTC(year, month - 1, day, h, mi, 0, 0);
  try {
    const offsetAt = (ms) => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(new Date(ms));
      const g = {};
      for (const p of parts) g[p.type] = p.value;
      // 'hour' zna biti 24 za ponoć u nekim okruženjima.
      const asUtc = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute, +g.second);
      return asUtc - ms;
    };
    const firstPass = wallUtc - offsetAt(wallUtc);
    return wallUtc - offsetAt(firstPass);
  } catch {
    // Nevaljana zona (stara snimka, tipfeler) ne smije srušiti prikaz.
    return makeLocalDate(year, month, day, minutesFromMidnight).getTime();
  }
}

/** Minimalna elevacija Sunca koju još tretiramo kao dan (granična vrsta svjetla). */
const DAY_ELEVATION = 0.8;
/** Ispod ove elevacije sjene postaju iznimno duge i nepouzdane za vizualizaciju. */
const SHADOW_MIN_ELEVATION = 2;

/**
 * Ispod ove elevacije sunce je „nisko uz obzor" (zadaća B, točka 3): sjena je
 * ~10× duža od visine i u gradu gotovo uvijek negdje zapne. Sati u tom pojasu
 * se BROJE ODVOJENO (`lowSunHours` u `computeMonthlyExposure`) — ne smiju se
 * miješati s upotrebljivom osunčanošću, ali se ne smiju ni sakriti, jer bi
 * nula onda tvrdila da sunca uopće nema. Šest stupnjeva je prag iz zadaće: pri
 * 2,6° sjena je ~22× visina, pri 6° već ~9,5× — prijelaz prema upotrebljivom.
 */
export const LOW_SUN_ELEVATION_DEG = 6;

export function isDaylight(elevation) {
  return elevation > DAY_ELEVATION;
}

export function metersToDeg(eastM, northM, latDeg) {
  return {
    dLat: northM / 111132,
    dLon: eastM / (111132 * Math.cos(latDeg * RAD)),
  };
}

/**
 * Pomak sjene na tlu za objekt visine heightM: sjena pada na suprotnu stranu
 * od horizontalnog smjera Sunca.
 */
export function shadowOffsetDeg(heightM, elevationDeg, azimuthDeg, latDeg) {
  const lenM = heightM / Math.tan(elevationDeg * RAD);
  const azR = azimuthDeg * RAD;
  return metersToDeg(-Math.sin(azR) * lenM, -Math.cos(azR) * lenM, latDeg);
}

export function convexHull(points) {
  if (points.length < 3) return points;
  const pts = points.slice().sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

export function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Poligon sjene jedne zgrade: konveksni omotač footprinta + footprinta pomaknutog
 * za pomak sjene (aproksimacija volumena sjene za vizualni prikaz).
 */
export function buildingShadowRing(ring, dLon, dLat) {
  const all = [];
  for (const p of ring) all.push(p);
  for (const p of ring) all.push([p[0] + dLon, p[1] + dLat]);
  return convexHull(all);
}

/* ── Egzaktna sjena za konkavne (L, T, U) footprinte ──────────────────────
 *
 * Prava sjena izbačene zgrade na tlo je ∪ t∈[0,1] (P + t·v) — Minkowski suma
 * poligona i segmenta. Konveksni omotač (buildingShadowRing) tu regiju
 * za konkavne zgrade "zalije" i dvorište L-a je cijeli dan u sjeni.
 */

function orient(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, p) {
  return (
    p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])
  );
}

export function segmentsIntersect(p1, p2, q1, q2) {
  const o1 = orient(p1, p2, q1);
  const o2 = orient(p1, p2, q2);
  const o3 = orient(q1, q2, p1);
  const o4 = orient(q1, q2, p2);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, p2, q2)) return true;
  if (o3 === 0 && onSegment(q1, q2, p1)) return true;
  if (o4 === 0 && onSegment(q1, q2, p2)) return true;
  return false;
}

/** Presjeca li segment [p1,p2] poligon (njegovu unutrašnjost ili rub). */
export function segmentIntersectsRing(p1, p2, ring) {
  if (pointInRing(p1, ring) || pointInRing(p2, ring)) return true;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    if (segmentsIntersect(p1, p2, a, b)) return true;
  }
  return false;
}

/**
 * Točka je u sjeni zgrade s footprintom ring i pomakom sjene (dLon,dLat)
 * iff segment od toče prema suncu (duljine punog pomaka sjene) presijeca
 * footprint — egzaktno i za konkavne oblike (dvorište L-a ostaje sunčano
 * dok god zrak sunca ne prolazi kroz krilo).
 */
export function pointInBuildingShadow(pt, ring, dLon, dLat) {
  return segmentIntersectsRing(
    [pt[0], pt[1]],
    [pt[0] - dLon, pt[1] - dLat],
    ring
  );
}

function signedArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
  }
  return s / 2;
}

/**
 * Sjena kao Minkowski suma footprinta i segmenta [0, v]: unija P, P+v i
 * paralelograma koje "prednje" ivice (normala u smjeru v) pomakom prebrišu.
 * Vraća polje poligona (svaki = polje prstenova) za MultiPolygon GeoJSON,
 * ili null kad se ne može izračunati (fallback: konveksni omotač).
 */
export function buildingShadowPolygons(ring, dLon, dLat) {
  const cacheKey = `${dLon.toFixed(8)}|${dLat.toFixed(8)}`;
  let perRing = shadowPolyCache.get(ring);
  if (!perRing) {
    perRing = new Map();
    shadowPolyCache.set(ring, perRing);
  }
  if (perRing.has(cacheKey)) return perRing.get(cacheKey);

  let result = null;
  try {
    const area = signedArea(ring);
    const orientSign = area >= 0 ? 1 : -1;

    const parts = [];
    // P
    parts.push(ring.map((p) => [p[0], p[1]]));
    // P + v
    parts.push(ring.map((p) => [p[0] + dLon, p[1] + dLat]));
    // prednje ivice → paralelogram [a, b, b+v, a+v]
    const n = ring.length - 1; // zadnja točka = prva (zatvoren prsten)
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      if (ex === 0 && ey === 0) continue;
      // vanjska normala ovisno o orientaciji prstena
      const nx = ey * orientSign;
      const ny = -ex * orientSign;
      if (nx * dLon + ny * dLat <= 0) continue; // ivica koja "beži" od sjene
      parts.push([
        [a[0], a[1]],
        [b[0], b[1]],
        [b[0] + dLon, b[1] + dLat],
        [a[0] + dLon, a[1] + dLat],
        [a[0], a[1]],
      ]);
    }

    // turf 7: union prima FeatureCollection i spaja sve u jednom pozivu.
    // (Običan niz feature-a NE valja — geomEach ga krivo protumači.)
    const acc = turfUnion({
      type: 'FeatureCollection',
      features: parts.map((r) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [r] },
      })),
    });

    if (acc?.geometry?.type === 'MultiPolygon') {
      result = acc.geometry.coordinates;
    } else if (acc?.geometry?.type === 'Polygon') {
      result = [acc.geometry.coordinates];
    }
  } catch {
    result = null;
  }

  if (result == null) {
    const hull = buildingShadowRing(ring, dLon, dLat);
    result = hull && hull.length >= 4 ? [[hull]] : null;
  }

  if (perRing.size > 600) perRing.clear();
  perRing.set(cacheKey, result);
  return result;
}

const shadowPolyCache = new WeakMap();

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * 111132;
  const dLon = (lon2 - lon1) * 111132 * Math.cos(((lat1 + lat2) / 2) * RAD);
  return Math.sqrt(dLat * dLat + dLon * dLon);
}

function dayLength(year, month, day, lat, lon) {
  let sunrise = null;
  let sunset = null;
  for (let m = 0; m <= 24 * 60; m += 5) {
    const d = makeLocalDate(year, month, day, m);
    const { elevation } = sunPosition(d.getTime(), lat, lon);
    if (sunrise === null && elevation > DAY_ELEVATION) sunrise = m;
    if (elevation > DAY_ELEVATION) sunset = m;
  }
  return { sunrise, sunset };
}

function isPointShaded(buildings, point, pointHeightM, sun, excludeId, distCache) {
  if (sun.elevation <= SHADOW_MIN_ELEVATION) return true;
  const t = Math.tan(sun.elevation * RAD);
  const azR = sun.azimuth * RAD;
  const sinAz = -Math.sin(azR);
  const cosAz = -Math.cos(azR);
  const pt = [point.lon, point.lat];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.id === excludeId) continue;
    const hEff = b.height - pointHeightM;
    if (hEff <= 1) continue;
    const lenM = hEff / t;
    if (distCache[i] - b.rMeters > lenM) continue;
    const off = metersToDeg(sinAz * lenM, cosAz * lenM, point.lat);
    // Egzaktni test: zrak od točke prema suncu (u tlujnoj projekciji segment
    // duljine sjene) presijeca footprint? Radi i za L/U/T oblike.
    if (pointInBuildingShadow(pt, b.ring, off.dLon, off.dLat)) return true;
  }
  return false;
}

/**
 * Profil osunčanosti jednog dana: polje koraka { minutes, state }
 * gdje je state 'sun' | 'shade' | 'night'.
 */
/**
 * @param {number|null} facadeAzimuth  azimut vanjske normale fasade, ili null
 *        za točku bez orijentacije (krov, dvorište).
 *
 * Kad je zadan, Sunce iza pročelja se broji kao sjena — zgrada zaklanja samu
 * sebe. Bez toga svi stanovi u zgradi dobiju istu, najbolju izloženost, jer je
 * vlastita zgrada isključena iz sjenčanja preko `excludeId`.
 */
export function computeDayProfile(
  buildings,
  point,
  pointHeightM,
  year,
  month,
  day,
  excludeId = null,
  stepMin = 20,
  facadeAzimuth = null
) {
  const distCache = buildings.map((b) => distanceMeters(point.lat, point.lon, b.cLat, b.cLon));
  const steps = [];
  for (let m = 3 * 60; m <= 22 * 60; m += stepMin) {
    const d = makeLocalDate(year, month, day, m);
    const sun = sunPosition(d.getTime(), point.lat, point.lon);
    let state = 'night';
    if (sun.elevation > DAY_ELEVATION) {
      if (facadeAzimuth != null && !facadeSeesSun(sun.azimuth, facadeAzimuth)) {
        // Sunce je iza pročelja — nije stvar susjeda, nego same zgrade.
        state = 'shade';
      } else {
        state = isPointShaded(buildings, point, pointHeightM, sun, excludeId, distCache)
          ? 'shade'
          : 'sun';
      }
    }
    steps.push({ minutes: m, state, elevation: sun.elevation, azimuth: sun.azimuth });
  }
  return steps;
}

/** Ukupni sunčani sati po mjesecu (isti dan u mjesecu, grublji korak).
 *
 * Od zadaće B: uz `sunnyHours` nosi i `lowSunHours` — sati kad SUNCE VIDI
 * pročelje, ali stoji ispod `LOW_SUN_ELEVATION_DEG`. Odvojeni su namjerno:
 * nisko sunce kroz gusto izgrađeno okolišje rijetko koristi, pa ih miješanje s
 * upotrebljivom osunčanošću ugodilo brojku; ali njihovo brisanje bi tvrdilo da
 * ih nema. Zbroj se ne mijenja — postojeći potrošači (SolarLayer, panel) ne
 * znaju za novo polje i ne moraju.
 */
export function computeMonthlyExposure(
  buildings,
  point,
  pointHeightM,
  year,
  day,
  excludeId = null,
  facadeAzimuth = null
) {
  const totals = [];
  for (let month = 1; month <= 12; month++) {
    const lastDay = new Date(year, month, 0).getDate();
    const d = Math.min(day, lastDay);
    const stepMin = 30;
    const steps = computeDayProfile(
      buildings,
      point,
      pointHeightM,
      year,
      month,
      d,
      excludeId,
      stepMin,
      facadeAzimuth
    );
    const sunny = steps.filter((s) => s.state === 'sun').length;
    const lowSun = steps.filter(
      (s) => s.state === 'sun' && s.elevation < LOW_SUN_ELEVATION_DEG
    ).length;
    totals.push({
      month,
      sunnyHours: (sunny * stepMin) / 60,
      daylightHours: steps.filter((s) => s.state !== 'night').length * (stepMin / 60),
      lowSunHours: (lowSun * stepMin) / 60,
    });
  }
  return totals;
}

/**
 * Toplinska karta osunčanosti tla: mreža stanica oko sidra, za svaku broj
 * sunčanih sati u danu (bez vlastite sjene — samo sjene okolnih zgrada).
 */
export function computeGroundHeatmap(
  buildings,
  anchor,
  extentM,
  year,
  month,
  day,
  gridN = 32,
  stepMin = 30
) {
  const suns = [];
  for (let m = 5 * 60; m <= 21 * 60; m += stepMin) {
    const d = makeLocalDate(year, month, day, m);
    const s = sunPosition(d.getTime(), anchor.lat, anchor.lon);
    if (s.elevation > DAY_ELEVATION) suns.push(s);
  }

  const half = extentM / 2;
  const step = extentM / gridN;
  const cells = [];

  for (let i = 0; i < gridN; i++) {
    for (let j = 0; j < gridN; j++) {
      const east = -half + step * (i + 0.5);
      const north = -half + step * (j + 0.5);
      const { dLat, dLon } = metersToDeg(east, north, anchor.lat);
      const lat = anchor.lat + dLat;
      const lon = anchor.lon + dLon;
      const point = { lat, lon };
      const distCache = buildings.map((b) => distanceMeters(lat, lon, b.cLat, b.cLon));

      let sunCount = 0;
      for (const s of suns) {
        if (!isPointShaded(buildings, point, 0, s, null, distCache)) sunCount++;
      }

      cells.push({
        lat,
        lon,
        hours: (sunCount * stepMin) / 60,
        maxHours: (suns.length * stepMin) / 60,
      });
    }
  }

  return cells;
}

export function getDayLength(year, month, day, lat, lon) {
  return dayLength(year, month, day, lat, lon);
}

export function formatMinutesClock(minutes) {
  if (minutes == null) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function dayOfYearToDate(year, doy) {
  const d = new Date(year, 0, 1);
  d.setDate(d.getDate() + doy - 1);
  return { month: d.getMonth() + 1, day: d.getDate() };
}

export function dateToDayOfYear(year, month, day) {
  const d = new Date(year, month - 1, day);
  const start = new Date(year, 0, 1);
  return Math.round((d - start) / 86400000) + 1;
}

export const MONTH_NAMES_HR = [
  'siječanj', 'veljača', 'ožujak', 'travanj', 'svibanj', 'lipanj',
  'srpanj', 'kolovoz', 'rujan', 'listopad', 'studeni', 'prosinac',
];

export function shadowVisible(elevationDeg) {
  return elevationDeg >= SHADOW_MIN_ELEVATION;
}
