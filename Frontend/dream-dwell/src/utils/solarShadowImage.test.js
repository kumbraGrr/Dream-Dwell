/**
 * Slike sjena — crtanje iz geometrije.
 *
 * jsdom nema 2D kontekst, pa se ovdje podmeće platno koje BILJEŽI pozive.
 * To nije kozmetika: prva verzija ovog modula imala je dvije greške koje se
 * vide samo u pozivima crtanja, a ne u tipovima —
 *
 *   • `shadowOffsetDeg` vraća objekt `{dLat, dLon}`, a kod ga je destrukturirao
 *     kao niz, pa je pomak bio `undefined`;
 *   • `buildingShadowPolygons` vraća koordinate MULTIPOLIGONA (niz poligona,
 *     svaki niz prstenova), a kod je poligon crtao kao prsten.
 *
 * Oba bi prošla svaki tip-check i dala praznu ili posve krivu sliku.
 */

import { renderShadowPanels, SHADOW_HOURS } from './solarShadowImage';

const LAT = 45.8038;
const LON = 15.8832;

const square = (lat, lon, d = 0.00012) => [
  [lon - d, lat - d],
  [lon + d, lat - d],
  [lon + d, lat + d],
  [lon - d, lat + d],
  [lon - d, lat - d],
];

const building = (id, lat, lon, height = 20) => ({
  id, ring: square(lat, lon), height, cLat: lat, cLon: lon,
});

/** Platno koje pamti svaku točku predanu `moveTo`/`lineTo` i broji `fill()`. */
function installRecordingCanvas() {
  const calls = { moveTo: [], lineTo: [], fills: 0, arcs: 0, texts: [] };
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '',
    fillRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: (x, y) => calls.moveTo.push([x, y]),
    lineTo: (x, y) => calls.lineTo.push([x, y]),
    fill: () => { calls.fills += 1; },
    stroke: () => {},
    arc: () => { calls.arcs += 1; },
    fillText: (t) => calls.texts.push(t),
  };
  const spy = jest
    .spyOn(window.HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(ctx);
  const url = jest
    .spyOn(window.HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/png;base64,AAAA');
  return { calls, restore: () => { spy.mockRestore(); url.mockRestore(); } };
}

describe('renderShadowPanels', () => {
  test('crta sjene i tlocrte — ne prazno platno', () => {
    const rec = installRecordingCanvas();
    try {
      const panels = renderShadowPanels({
        buildings: [building('way/1', LAT, LON), building('way/2', LAT + 0.0004, LON, 30)],
        subjectId: 'way/1',
        point: { lat: LAT, lon: LON },
        year: 2026, month: 3, day: 21,
      });

      expect(panels).toHaveLength(SHADOW_HOURS.length);
      expect(panels[0].dataUrl).toMatch(/^data:image\/png/);

      /* Dvije zgrade × (tlocrt + barem jedan poligon sjene) — bez ispravnog
         ugniježđenja ovaj broj padne na nulu ili na broj tlocrta. */
      expect(rec.calls.fills).toBeGreaterThan(4);

      // Svaka nacrtana točka mora pasti unutar platna; NaN bi značio da je
      // pomak sjene bio `undefined`.
      const all = [...rec.calls.moveTo, ...rec.calls.lineTo];
      expect(all.length).toBeGreaterThan(20);
      all.forEach(([x, y]) => {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
      });
    } finally {
      rec.restore();
    }
  });

  test('sjever i sat su ispisani — bez njih slika ne govori ni stranu ni vrijeme', () => {
    const rec = installRecordingCanvas();
    try {
      renderShadowPanels({
        buildings: [building('way/1', LAT, LON)],
        point: { lat: LAT, lon: LON },
        year: 2026, month: 3, day: 21,
        hours: [12],
      });
      expect(rec.calls.texts.join(' ')).toContain('S ↑');
      expect(rec.calls.texts.join(' ')).toContain('12:00');
    } finally {
      rec.restore();
    }
  });

  test('noćni sat: Sunce ispod horizonta, bez sjena', () => {
    const rec = installRecordingCanvas();
    try {
      const [panel] = renderShadowPanels({
        buildings: [building('way/1', LAT, LON)],
        point: { lat: LAT, lon: LON },
        year: 2026, month: 12, day: 21,
        hours: [2],
      });
      expect(panel.sunUp).toBe(false);
      expect(rec.calls.texts.join(' ')).toContain('ispod horizonta');
    } finally {
      rec.restore();
    }
  });

  /* Slika je dodatak. Kad se ne može nacrtati, sekcija ide bez nje — tablica
     s brojkama o crtanju ne ovisi. */
  test.each([
    ['bez zgrada', { buildings: [], point: { lat: LAT, lon: LON } }],
    ['bez točke', { buildings: [{ ring: [], height: 1 }], point: null }],
    ['NaN koordinate', { buildings: [{ ring: [], height: 1 }], point: { lat: Number.NaN, lon: LON } }],
  ])('%s → null', (_l, args) => {
    expect(renderShadowPanels({ ...args, year: 2026, month: 3, day: 21 })).toBeNull();
  });

  test('bez 2D konteksta (jsdom) → null, bez iznimke', () => {
    const spy = jest.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      expect(renderShadowPanels({
        buildings: [building('way/1', LAT, LON)],
        point: { lat: LAT, lon: LON },
        year: 2026, month: 3, day: 21,
      })).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
