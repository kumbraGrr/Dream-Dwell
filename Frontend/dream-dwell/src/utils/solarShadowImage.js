/**
 * Slike sjena za izvještaj — nacrtane iz geometrije, bez karte.
 *
 * ZAŠTO NE SNIMKA KARTE
 * ─────────────────────
 * Karte u 1.2 i 1.3 hvataju se `html2canvas`-om s ekrana, što znači da karta
 * mora biti otvorena i učitana. Sjene su upravo ono što je do sada ovisilo o
 * tome je li operater otvorio sloj — i zato ih u izvještaju nije bilo.
 *
 * Ovdje se crta iz istih podataka iz kojih se računa osunčanost: tlocrti,
 * visine i položaj Sunca. Nijedan DOM, nijedna mrežna karta, nijedan klik.
 * Zbog toga slika izgleda isto bez obzira tko i kad generira izvještaj.
 *
 * ŠTO SLIKA POKAZUJE
 * ──────────────────
 * Tlocrte okolnih zgrada i sjene koje bacaju u određeni sat referentnog dana.
 * Zgrada subjekta je istaknuta, adresa označena. Sjever je gore — bez toga
 * strana svijeta na slici ne znači ništa.
 *
 * ŠTO NE POKAZUJE
 * ───────────────
 * Reljef i vegetaciju. Isto ograničenje kao i sam izračun osunčanosti; slika
 * ga ne smije prešutjeti, pa ga napomena uz sekciju navodi.
 */

import {
  sunPosition,
  makeLocalDate,
  buildingShadowPolygons,
  shadowOffsetDeg,
  shadowVisible,
} from './solarMath';

/** Sati koji se crtaju. Jutro, podne i poslijepodne — tri različite strane. */
export const SHADOW_HOURS = [9, 12, 15];

/** Stranica slike u pikselima. Dovoljno za pola stranice Worda, a ne napuhuje payload. */
const SIZE = 420;

/** Pola strane kvadrata koji se crta, u metrima od adrese. */
const HALF_EXTENT_M = 140;

const COLORS = {
  bg: '#f8fafc',
  grid: '#e2e8f0',
  shadow: 'rgba(30, 41, 59, 0.38)',
  building: '#cbd5e1',
  buildingEdge: '#94a3b8',
  subject: '#f59e0b',
  subjectEdge: '#b45309',
  point: '#dc2626',
  text: '#475569',
};

/**
 * Nacrtaj jedan sat.
 *
 * @returns {{label: string, dataUrl: string, width: number, height: number,
 *            sunUp: boolean, elevationDeg: number}|null}
 */
function renderHour({ buildings, subjectId, point, year, month, day, hour }) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const { lat, lon } = point;
  // Stupnjevi po metru na ovoj širini — kvadrat u metrima, ne u stupnjevima,
  // inače bi slika bila rastegnuta (1° lon je na 45° širine ~0,7× 1° lat).
  const degLat = HALF_EXTENT_M / 111320;
  const degLon = HALF_EXTENT_M / (111320 * Math.cos(lat * (Math.PI / 180)));

  // Sjever gore: y raste prema dolje, pa se latituda obrće.
  const px = (p) => [
    ((p[0] - (lon - degLon)) / (2 * degLon)) * SIZE,
    SIZE - ((p[1] - (lat - degLat)) / (2 * degLat)) * SIZE,
  ];

  const date = makeLocalDate(year, month, day, hour * 60);
  const sun = sunPosition(date.getTime(), lat, lon);
  const sunUp = shadowVisible(sun.elevation);

  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const poly = (ring, fill, stroke) => {
    if (!Array.isArray(ring) || ring.length < 3) return;
    ctx.beginPath();
    ring.forEach((p, i) => {
      const [x, y] = px(p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  };

  /* Sjene prvo, pa zgrade preko njih — inače bi sjena susjeda prekrila tlocrt
     i izgledalo bi kao da je zgrada u vlastitoj sjeni. */
  if (sunUp) {
    /* `shadowOffsetDeg` vraća OBJEKT `{dLat, dLon}`, ne niz — i računa se za
       jedan metar visine pa množi visinom zgrade, kao na karti. Pomak je
       linearan u visini, pa je to isto kao poziv s punom visinom, ali ostaje
       jedan izraz po sceni umjesto jednog po zgradi. */
    const off = shadowOffsetDeg(1, sun.elevation, sun.azimuth, lat);
    for (const b of buildings) {
      if (!Array.isArray(b?.ring) || !Number.isFinite(b?.height)) continue;
      /* Povratna vrijednost su koordinate MULTIPOLIGONA: niz poligona, a svaki
         poligon niz prstenova (prvi je vanjski). Prva verzija ovoga crtala je
         poligon kao da je prsten — jedna razina ugniježđenja premalo, pa bi
         `moveTo` dobio niz umjesto broja i sjena bi bila prazna. */
      const polys = buildingShadowPolygons(b.ring, off.dLon * b.height, off.dLat * b.height);
      if (!Array.isArray(polys)) continue;
      polys.forEach((rings) => {
        if (Array.isArray(rings) && Array.isArray(rings[0])) poly(rings[0], COLORS.shadow, null);
      });
    }
  }

  for (const b of buildings) {
    if (!Array.isArray(b?.ring)) continue;
    const isSubject = subjectId != null && b.id === subjectId;
    poly(b.ring, isSubject ? COLORS.subject : COLORS.building,
      isSubject ? COLORS.subjectEdge : COLORS.buildingEdge);
  }

  // Adresa.
  const [ax, ay] = px([lon, lat]);
  ctx.beginPath();
  ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.point;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Sjever i sat — bez njih slika ne govori ni stranu ni vrijeme.
  ctx.fillStyle = COLORS.text;
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('S ↑', 10, 20);
  ctx.font = '12px sans-serif';
  ctx.fillText(
    sunUp ? `${hour}:00 · Sunce ${Math.round(sun.elevation)}°` : `${hour}:00 · Sunce ispod horizonta`,
    10, SIZE - 10
  );

  return {
    label: `${hour}:00`,
    dataUrl: canvas.toDataURL('image/png'),
    width: SIZE,
    height: SIZE,
    sunUp,
    elevationDeg: Math.round(sun.elevation),
  };
}

/**
 * Tri slike sjena za referentni dan.
 *
 * Vraća `null` kad crtanje nije moguće (nema canvasa — npr. u testu bez DOM-a)
 * ili kad nema nijedne zgrade. Sekcija tada ide bez slika; tablica i dalje
 * stoji, jer ona ne ovisi o crtanju.
 */
export function renderShadowPanels({
  buildings,
  subjectId = null,
  point,
  year,
  month,
  day,
  hours = SHADOW_HOURS,
} = {}) {
  if (!Array.isArray(buildings) || buildings.length === 0) return null;
  if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lon))) return null;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

  try {
    const panels = hours
      .map((hour) => renderHour({
        buildings, subjectId,
        point: { lat: Number(point.lat), lon: Number(point.lon) },
        year, month, day, hour,
      }))
      .filter(Boolean);
    return panels.length > 0 ? panels : null;
  } catch (err) {
    // Slika je dodatak; sekcija bez nje i dalje nosi brojke.
    // eslint-disable-next-line no-console
    console.warn('Slike sjena nisu nacrtane; sekcija ide bez njih', err);
    return null;
  }
}
