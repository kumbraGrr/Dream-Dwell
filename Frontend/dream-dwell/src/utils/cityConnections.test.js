/**
 * Prometna povezanost (sekcija 2) — ugovor dohvata i jedan izvor za sve.
 *
 * Nađeno u izdanom izvještaju (Vilima Korajca 37, 28.9.2026.):
 *   Centar  „08:00 jutarnja gužva" 24 min = „12:00" 24 min, „17:00" 22 min
 *   Automobil 19 min (promet u trenutku klika „Generiraj")
 */

import {
  CONNECTION_SAMPLES,
  centerConnection,
  clearCityConnectionsCache,
  connectionSampleDates,
  fetchCityConnections,
  formatTravelMinutes,
  normalizeCityConnections,
  wallClock,
} from './cityConnections';
import { buildShareReportSnapshot } from './buildShareReportSnapshot';

// Red čekanja za TomTom (210 ms po pozivu) nije predmet ovog testa.
jest.mock('./tomTomRateLimit', () => ({ enqueueTomTom: (fn) => fn() }));

const local = (y, m, d, hh, mm = 0) => new Date(y, m - 1, d, hh, mm, 0, 0);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('termini', () => {
  it('ponedjeljak 09:30 — 08:00 je prošlo, pa su svi radni termini u utorak', () => {
    const { weekday, saturday } = connectionSampleDates(local(2026, 9, 28, 9, 30));
    expect(ymd(weekday)).toBe('2026-09-29');
    expect(ymd(saturday)).toBe('2026-10-03');
  });

  it('ponedjeljak 07:00 — još ništa nije prošlo, ostaje danas', () => {
    expect(ymd(connectionSampleDates(local(2026, 9, 28, 7, 0)).weekday)).toBe('2026-09-28');
  });

  it('petak navečer → ponedjeljak; subota poslije 11 → sljedeća subota', () => {
    expect(ymd(connectionSampleDates(local(2026, 10, 2, 18, 0)).weekday)).toBe('2026-10-05');
    expect(ymd(connectionSampleDates(local(2026, 10, 3, 12, 0)).saturday)).toBe('2026-10-10');
    expect(ymd(connectionSampleDates(local(2026, 10, 3, 10, 0)).saturday)).toBe('2026-10-03');
  });

  it('zidni sat ide BEZ zone — TomTom ga tumači u zoni ishodišta', () => {
    expect(wallClock(local(2026, 9, 29, 0), 8)).toBe('2026-09-29T08:00:00');
    expect(wallClock(local(2026, 9, 29, 0), 8)).not.toMatch(/Z|[+-]\d{2}:\d{2}$/);
  });

  it('format minuta', () => {
    expect(formatTravelMinutes(19.4)).toBe('19 min');
    expect(formatTravelMinutes(98)).toBe('1 h 38 min');
    expect(formatTravelMinutes(120)).toBe('2 h');
    expect(formatTravelMinutes(null)).toBe('');
  });
});

/** Lažni servis: bilježi pozive, vraća vožnju ovisno o satu (gužva u 8 i 17). */
function fakeService() {
  const calls = { tomtom: [], otp: [], walk: 0 };
  return {
    calls,
    getTomTomCarRoute: jest.fn(async (_locs, departAt) => {
      calls.tomtom.push(departAt);
      const hh = Number(String(departAt).slice(11, 13));
      return { distanceKm: 9.6, travelTimeMin: hh === 8 ? 31 : hh === 17 ? 29 : 22 };
    }),
    getOtpTripPlan: jest.fn(async (vars) => {
      calls.otp.push(vars);
      return { data: { plan: { itineraries: [{ duration: 47 * 60, legs: [{ mode: 'WALK' }, { mode: 'TRAM', route: { shortName: '11' } }] }] } } };
    }),
    getPedestrianRoute: jest.fn(async () => {
      calls.walk += 1;
      return { trip: { summary: { length: 8.3, time: 98 * 60 } } };
    }),
  };
}

describe('fetchCityConnections', () => {
  beforeEach(() => clearCityConnectionsCache());
  const home = { lat: 45.803697, lon: 15.883242 };
  const now = local(2026, 9, 28, 9, 30);

  it('svaki TomTom poziv ima termin — nijedan nije „sada"', async () => {
    const svc = fakeService();
    await fetchCityConnections({ service: svc, home, now });
    expect(svc.calls.tomtom).toHaveLength(4 * CONNECTION_SAMPLES.length);
    for (const at of svc.calls.tomtom) {
      expect(at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/);
      expect(new Date(at) > now).toBe(true);
    }
    expect(new Set(svc.calls.tomtom.map((a) => a.slice(11, 13)))).toEqual(new Set(['08', '12', '17', '11']));
  });

  it('javni prijevoz pita iste termine kao auto', async () => {
    const svc = fakeService();
    await fetchCityConnections({ service: svc, home, now });
    const otpSlots = new Set(svc.calls.otp.map((v) => `${v.date}T${v.time}:00`));
    const carSlots = new Set(svc.calls.tomtom);
    expect(otpSlots).toEqual(carSlots);
  });

  it('PDF pa Word za istu adresu ne plaćaju TomTom dvaput', async () => {
    const svc = fakeService();
    await fetchCityConnections({ service: svc, home, now });
    await fetchCityConnections({ service: svc, home, now });
    expect(svc.calls.tomtom).toHaveLength(4 * CONNECTION_SAMPLES.length);
  });

  it('bez servisa ili koordinata — null, ne izmišljene brojke', async () => {
    expect(await fetchCityConnections({ service: null, home, now })).toBeNull();
    expect(await fetchCityConnections({ service: fakeService(), home: {}, now })).toBeNull();
  });
});

describe('model: jedan izvor za 2.x, centar i stručni komentar', () => {
  let model;
  let connections;
  beforeAll(async () => {
    clearCityConnectionsCache();
    const raw = await fetchCityConnections({
      service: fakeService(),
      home: { lat: 45.8037, lon: 15.8832 },
      now: local(2026, 9, 28, 9, 30),
    });
    connections = normalizeCityConnections(raw);
    model = buildShareReportSnapshot({
      selectedLocation: { lat: 45.8037, lon: 15.8832 },
      selectedAddress: 'Ulica Vilima Korajca 37, Zagreb',
      selectedAddressDetails: { road: 'Ulica Vilima Korajca', house_number: '37', city: 'Zagreb' },
      configPolygons: [],
      scoresData: { totalLocationScore: 8.2, percentileRank: 91, scores: [] },
      coverageByConfiguration: [],
      locationNotesByEntity: [],
      commuteJobs: [],
      groupItemsByCategory: () => ({}),
      totalItems: 0,
      contours: [],
      cityConnections: raw,
    });
  });

  it('„Automobil" je prognoza za tipičan termin, i to piše', () => {
    const c = centerConnection(model.cityConnections);
    expect(c.car.minutes).toBe(22);
    expect(model.cityConnections.typicalCarLabel).toBe('radni dan, 12:00');
  });

  it('gužva se vidi: 08:00 i 17:00 dulje od podneva', () => {
    const centar = model.cityConnections.destinations.find((d) => d.key === 'centar');
    const m = Object.fromEntries(centar.carByTime.map((t) => [t.key, t.minutes]));
    expect(m['weekday-08']).toBeGreaterThan(m['weekday-12']);
    expect(m['weekday-17']).toBeGreaterThan(m['weekday-12']);
  });

  it('stručni komentar koristi ISTU vožnju do centra, s terminom', () => {
    expect(model.expertComment).toContain('Procijenjeno vrijeme vožnje do centra iznosi 22 min (radni dan, 12:00).');
  });

  it('snimka nosi normalizirani oblik', () => {
    expect(model.cityConnections).toEqual(connections);
  });

  it('kad nijedan smjer nema podatak — polje je null, ne tablica crtica', () => {
    expect(normalizeCityConnections({ samples: [], destinations: [{ key: 'centar', label: 'C', transitByTime: [], carByTime: [] }] })).toBeNull();
  });

  it('mapOverlays ostaje zadnji ključ', () => {
    expect(Object.keys(model).pop()).toBe('mapOverlays');
  });
});
