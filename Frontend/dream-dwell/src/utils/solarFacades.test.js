/**
 * Usporedba pročelja u izvještaju.
 *
 * Osunčanost se već računala po strani svijeta — fasade se izvode iz tlocrta s
 * azimutom i duljinom — ali je izvještaj nosio SAMO onu koju je korisnik
 * kliknuo. Kupac je dobivao „pročelje jug: 5,8 h" bez ičega s čime bi to
 * usporedio, a upravo razlika između strana iste zgrade odlučuje o kupnji.
 */

import {
  buildSolarReportSnapshot,
  solarFacadeRows,
  solarFacadeSpreadNote,
  SOLAR_FACADE_COLUMNS,
} from './solarReport';

/** 12 mjeseci s konstantnim brojem sati — dovoljno za prosjek i krajnosti. */
const monthly = (hours, { bestMonth = 7, bestHours = null } = {}) =>
  Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    sunnyHours: bestHours != null && i + 1 === bestMonth ? bestHours : hours,
    daylightHours: 12,
  }));

const facade = (azimuth, key, label, short, lengthM = 20) => ({
  azimuth,
  compass: { key, label, short },
  lengthM,
  sample: { lat: 45.8, lon: 15.9 },
});

const SOUTH = facade(180, 'J', 'Jug', 'J');
const NORTH = facade(0, 'S', 'Sjever', 'S');
const EAST = facade(90, 'I', 'Istok', 'I');

const snapshot = (facadeExposures) =>
  buildSolarReportSnapshot({
    building: { id: 1, height: 18, levels: 6 },
    point: { lat: 45.8, lon: 15.9 },
    floor: 3,
    facade: SOUTH,
    exposure: { dayProfile: [{ minutes: 600, state: 'sun' }], monthly: monthly(6) },
    facadeExposures,
    year: 2026,
    month: 6,
    day: 21,
    stepMin: 20,
  });

describe('byFacade', () => {
  test('poredano od najosunčanije prema najmanje, ne po azimutu', () => {
    const s = snapshot([
      { facade: NORTH, monthly: monthly(2.1) },
      { facade: SOUTH, monthly: monthly(6.4) },
      { facade: EAST, monthly: monthly(4.0) },
    ]);
    expect(s.byFacade.map((f) => f.compassKey)).toEqual(['J', 'I', 'S']);
    expect(s.byFacade[0].avgSunnyHours).toBe(6.4);
  });

  test('svaka strana nosi ocjenu, duljinu i krajnje mjesece', () => {
    const s = snapshot([{ facade: SOUTH, monthly: monthly(3, { bestMonth: 7, bestHours: 9 }) }]);
    const row = s.byFacade[0];
    expect(row.lengthM).toBe(20);
    expect(row.azimuth).toBe(180);
    expect(row.bestMonth).toEqual({ month: 7, sunnyHours: 9 });
    expect(row.worstMonth.sunnyHours).toBe(3);
    expect(row.verdict.key).toBe('poor'); // prosjek 3,5 h
  });

  /* Nemjereno nije nula: kad karta nije računala sve strane (sekcija nije bila
     uključena u izvještaj), tablica izostaje umjesto da se izmisli. */
  test.each([
    ['null', null],
    ['prazan niz', []],
  ])('%s → byFacade je null, tablica izostaje', (_l, input) => {
    const s = snapshot(input);
    expect(s.byFacade).toBeNull();
    expect(solarFacadeRows(s)).toEqual([]);
    expect(solarFacadeSpreadNote(s)).toBe('');
  });
});

describe('solarFacadeRows', () => {
  test('redak ima stupac za svako zaglavlje', () => {
    const s = snapshot([{ facade: SOUTH, monthly: monthly(6.4) }]);
    const rows = solarFacadeRows(s);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(SOLAR_FACADE_COLUMNS.length);
    expect(rows[0][0]).toBe('Jug (180°)');
    expect(rows[0][1]).toBe('6,4');
  });

  test('kratki oblik koristi rimske mjesece (za PDF)', () => {
    const s = snapshot([{ facade: SOUTH, monthly: monthly(3, { bestMonth: 7, bestHours: 9 }) }]);
    expect(solarFacadeRows(s, { short: true })[0][2]).toContain('VII');
    expect(solarFacadeRows(s)[0][2]).toContain('srpanj');
  });
});

describe('solarFacadeSpreadNote', () => {
  test('imenuje raspon između najbolje i najlošije strane', () => {
    const note = solarFacadeSpreadNote(
      snapshot([
        { facade: SOUTH, monthly: monthly(6.4) },
        { facade: NORTH, monthly: monthly(2.1) },
      ])
    );
    expect(note).toContain('4,3 h');
    expect(note).toContain('Jug');
    expect(note).toContain('Sjever');
    expect(note).toContain('3. kat');
  });

  test('jedno pročelje nema što usporediti', () => {
    expect(solarFacadeSpreadNote(snapshot([{ facade: SOUTH, monthly: monthly(6.4) }]))).toBe('');
  });
});
