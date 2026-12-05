/**
 * 3D scena za podijeljeni izvještaj — zamrznuti tlocrti okolnih zgrada.
 *
 * ZAŠTO SE ZAMRZAVA
 * ─────────────────
 * Podijeljeni izvještaj je snimka: link koji netko otvori za pola godine mora
 * pokazati ono što je autor vidio. Da 3D karta dohvaća zgrade iz Overpassa u
 * trenutku gledanja, izvještaj bi se mijenjao sam od sebe — i pucao svaki put
 * kad je Overpass spor ili mrtav, što nije rijetko. Tlocrti zato ulaze u
 * snimku, kao i izokrone.
 *
 * CIJENA I KAKO SE DRŽI POD KONTROLOM
 * ───────────────────────────────────
 * Sirovi OSM tlocrti su skupi: zgrada zna imati 40 točaka na uglovima koje na
 * 3D bloku nitko ne razlikuje. Tri mjere:
 *   1. Ramer-Douglas-Peucker s tolerancijom u METRIMA (ne u stupnjevima —
 *      stupanj geografske dužine u Zagrebu je 77 km, u širini 111 km, pa bi
 *      tolerancija u stupnjevima bila anizotropna);
 *   2. zaokruživanje na 6 decimala (~11 cm) — ispod toga se troše bajtovi na
 *      preciznost koju sama OSM geometrija nema;
 *   3. tvrda granica veličine: zgrade se dodaju od najbliže prema daljoj i
 *      staje se kad se dosegne proračun. Daleka zgrada koja otpadne baca sjenu
 *      koja ionako rijetko dopire do lokacije.
 *
 * PORTABILNOST
 * ────────────
 * Ništa nije vezano uz grad. Ulaz su tlocrti i sidro; sve granice su parametri
 * s razumnim zadanim vrijednostima.
 */

import { distanceMeters } from './solarMath';

const RAD = Math.PI / 180;

/** Zadane granice — mijenjaju se argumentom, ne kodom. */
export const SCENE_DEFAULTS = {
  /** Tolerancija pojednostavljenja tlocrta. 1 m se na 3D bloku ne vidi. */
  simplifyToleranceM: 1.0,
  /** Decimale koordinata. 6 ≈ 11 cm. */
  coordPrecision: 6,
  /** Gornja granica broja zgrada. */
  maxBuildings: 300,
  /** Proračun veličine u bajtovima serijaliziranog JSON-a. */
  maxBytes: 260 * 1024,
  /** Zgrade manje od ovoga su šupe i garaže — sjenu daju zanemarivu. */
  minAreaM2: 12,
};

/** Zona preglednika u kojem se izvještaj dijeli — to je zona lokacije. */
function resolveTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Okomita udaljenost točke od pravca AB, u metrima. */
function perpDistanceM(p, a, b, mPerLon) {
  const px = p[0] * mPerLon;
  const py = p[1] * 111132;
  const ax = a[0] * mPerLon;
  const ay = a[1] * 111132;
  const bx = b[0] * mPerLon;
  const by = b[1] * 111132;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Ramer-Douglas-Peucker nad otvorenim nizom točaka. */
function rdp(points, toleranceM, mPerLon) {
  if (points.length < 3) return points;
  let maxD = 0;
  let idx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistanceM(points[i], points[0], points[points.length - 1], mPerLon);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= toleranceM) return [points[0], points[points.length - 1]];
  const left = rdp(points.slice(0, idx + 1), toleranceM, mPerLon);
  const right = rdp(points.slice(idx), toleranceM, mPerLon);
  return left.slice(0, -1).concat(right);
}

/**
 * Pojednostavi zatvoreni tlocrt.
 *
 * Prsten se obrađuje kao otvoren niz pa se zatvori natrag — RDP nad zatvorenim
 * prstenom uvijek vraća prvu i zadnju točku (koje su ista točka) i degenerira.
 * Ako pojednostavljenje ostavi manje od 3 različite točke, vraća se izvornik:
 * bolje nekoliko bajtova više nego zgrada koja nestane.
 */
export function simplifyRing(ring, latDeg, toleranceM = SCENE_DEFAULTS.simplifyToleranceM, precision = SCENE_DEFAULTS.coordPrecision) {
  if (!Array.isArray(ring) || ring.length < 4) return ring;
  const mPerLon = 111132 * Math.cos(latDeg * RAD);
  const open = ring.slice(0, -1);
  const simplified = rdp(open, toleranceM, mPerLon);
  if (simplified.length < 3) return ring;

  const f = 10 ** precision;
  const round = (p) => [Math.round(p[0] * f) / f, Math.round(p[1] * f) / f];
  const out = simplified.map(round);
  out.push(out[0]);
  return out;
}

/**
 * Zamrznuta scena za snimku.
 *
 * @returns {object|null} null kad nema nijedne zgrade — sekcija tada izostane
 *          umjesto da se prikaže prazna karta.
 */
export function buildSceneSnapshot({
  buildings,
  anchor,
  radiusM,
  subjectBuildingId = null,
  /** Odakle tlocrti i visine — `utils/buildingSources.js`. */
  source = null,
  options = {},
}) {
  const cfg = { ...SCENE_DEFAULTS, ...options };
  if (!Array.isArray(buildings) || buildings.length === 0) return null;
  if (!anchor || !Number.isFinite(Number(anchor.lat)) || !Number.isFinite(Number(anchor.lon))) return null;

  const lat = Number(anchor.lat);
  const lon = Number(anchor.lon);

  const sorted = buildings
    .filter((b) => Array.isArray(b.ring) && b.ring.length >= 4)
    .filter((b) => (b.areaM2 ?? Infinity) >= cfg.minAreaM2 || b.id === subjectBuildingId)
    .map((b) => ({
      ...b,
      distM: Number.isFinite(b.distM) ? b.distM : distanceMeters(lat, lon, b.cLat, b.cLon),
    }))
    // Zgrada koja je predmet analize ide prva pa je proračun nikad ne odsiječe.
    .sort((a, b) => {
      if (a.id === subjectBuildingId) return -1;
      if (b.id === subjectBuildingId) return 1;
      return a.distM - b.distM;
    });

  const kept = [];
  let bytes = 0;
  for (const b of sorted) {
    if (kept.length >= cfg.maxBuildings) break;
    const ring = simplifyRing(b.ring, lat, cfg.simplifyToleranceM, cfg.coordPrecision);
    const entry = {
      i: b.id,
      h: Math.round(b.height * 10) / 10,
      r: ring,
    };
    if (b.id === subjectBuildingId) entry.s = 1;
    /* Visina je u `h`; `u` označava NEPOZNATU visinu (nema `height` ni
       `building:levels` — 10 m je pretpostavka, ne mjerenje). Ide do panela
       osunčanosti, koji uz nulu piše zašto je nula: dio zgrada u sceni nosi
       procijenjenu visinu pa su njihove sjene mogu precijenjene. Kratki ključ
       jer se ponavlja stotinama puta. */
    if (b.heightUnknown) entry.u = 1;
    const size = JSON.stringify(entry).length;
    if (bytes + size > cfg.maxBytes && kept.length > 0) break;
    bytes += size;
    kept.push(entry);
  }

  if (kept.length === 0) return null;

  return {
    /** Verzija oblika — stari linkovi moraju ostati čitljivi kad se ovo mijenja. */
    v: 1,
    anchor: { lat, lon },
    /* Zona LOKACIJE, ne čitatelja. Bez nje bi link otvoren u drugoj zoni
       pokazao sjene pomaknute za sat — oko 15° azimuta Sunca. */
    timeZone: cfg.timeZone ?? resolveTimeZone(),
    radiusM: Math.round(radiusM),
    /* Izvor podataka. Napomena ispod karte tvrdi ODAKLE su visine, a ta se
       tvrdnja zamrzava u snimku i završava u dokumentu koji je netko platio —
       pa se mora zamrznuti i izvor, ne samo brojke. */
    source: source ?? null,
    subjectId: subjectBuildingId ?? null,
    /** Koliko ih je otpalo zbog granice — prikazuje se kao napomena, ne šuti se. */
    omitted: Math.max(0, sorted.length - kept.length),
    buildings: kept,
    approxBytes: bytes,
  };
}

/**
 * Odakle su visine u ovoj sceni.
 *
 * ZAŠTO STARE SNIMKE DOBIVAJU `'osm'`, A NE „nepoznato"
 * ────────────────────────────────────────────────────
 * Snimke izdane prije uvođenja vlastite tablice NEMAJU polje `source` — ali
 * nije riječ o nepoznanici: tada je postojao samo jedan izvor i bio je
 * OpenStreetMap. Vratiti „nepoznato" značilo bi promijeniti tvrdnju u
 * dokumentu koji je kupac već platio, i to u smjeru manje pouzdanog.
 *
 * Zato je pretpostavka `'osm'` i mora takva ostati i kad se doda treći izvor.
 */
export function sceneSource(scene) {
  return scene?.source === 'dgu' ? 'dgu' : 'osm';
}

/**
 * Iz zamrznute scene natrag u oblik koji razumije solarMath i sloj karte.
 *
 * Snimka koristi kratke ključeve (`i`, `h`, `r`) jer se ponavljaju stotinama
 * puta; ostatak koda radi s punim imenima. Pretvorba je ovdje, na jednom mjestu.
 */
export function sceneToBuildings(scene) {
  if (!scene || !Array.isArray(scene.buildings)) return [];
  const { lat, lon } = scene.anchor;
  return scene.buildings.map((b) => {
    let cLat = 0;
    let cLon = 0;
    for (const p of b.r) {
      cLon += p[0];
      cLat += p[1];
    }
    cLat /= b.r.length;
    cLon /= b.r.length;
    let rMeters = 0;
    for (const p of b.r) rMeters = Math.max(rMeters, distanceMeters(cLat, cLon, p[1], p[0]));
    return {
      id: b.i,
      ring: b.r,
      height: b.h,
      levels: null,
      /* NEPOZNATA visina (zadatak B): panel uz to piše da su sjene takvih
         zgrada procijenjene. Stari snimci bez `u` → undefined = falsy ✓
         (stari linkovi ne počinju nositi upozorenje koje njihove visine ne
         zaslužuju). */
      heightUnknown: b.u === 1,
      cLat,
      cLon,
      rMeters,
      distM: distanceMeters(lat, lon, cLat, cLon),
      isSubject: b.s === 1,
    };
  });
}

/** Prsten koji pokazuje dokle su zgrade uzete u obzir. */
export function radiusRingGeoJson(anchor, radiusM, steps = 96) {
  if (!anchor || !Number.isFinite(radiusM)) return { type: 'FeatureCollection', features: [] };
  const mPerLon = 111132 * Math.cos(anchor.lat * RAD);
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([
      anchor.lon + (Math.cos(a) * radiusM) / mPerLon,
      anchor.lat + (Math.sin(a) * radiusM) / 111132,
    ]);
  }
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }],
  };
}
