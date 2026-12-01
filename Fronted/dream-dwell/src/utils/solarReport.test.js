/**
 * Osunčanost u izvještaju.
 *
 * Dvije stvari koje ovi testovi čuvaju:
 *
 * 1. SEKCIJA IZOSTAJE UMJESTO DA LAŽE. Polovična snimka (bez mjeseci, s NaN
 *    prosjekom) tiho bi se pretvorila u praznu tablicu u Wordu. Model je zato
 *    odbacuje, a renderer koji čita `model.solar` jednostavno ne nacrta ništa.
 *
 * 2. KROVNE BROJKE NISU BROJKE STANA. Krov ljeti ima 15 h, sjeverna soba 6 h.
 *    Ako se ta razlika izgubi u tekstu, izvještaj tvrdi nešto što nije istina
 *    ni za jedan stan u zgradi — zato `scope: 'roof'` mora nositi izričitu
 *    ogradu.
 */

import {
  buildSolarReportSnapshot,
  sunWindows,
  solarVerdict,
  solarHeadline,
  solarSectionTitle,
  solarMonthlyRows,
  solarNotes,
} from './solarReport';
import { buildingFacades } from './facades';
import { computeDayProfile, computeMonthlyExposure } from './solarMath';

const LAT = 45.81;
const LON = 15.97;
const M_PER_LON = 111132 * Math.cos((LAT * Math.PI) / 180);
const P = (eM, nM) => [LON + eM / M_PER_LON, LAT + nM / 111132];
const RECT = [P(0, 0), P(20, 0), P(20, 10), P(0, 10), P(0, 0)];

/** Snimka iz stvarnog računa, ne iz izmišljenih brojeva. */
function realSnapshot({ facadeKey = null, month = 6, day = 21 } = {}) {
  const facades = buildingFacades(RECT, LAT);
  const facade = facadeKey ? facades.find((f) => f.compass.key === facadeKey) : null;
  const point = facade ? facade.sample : { lat: LAT, lon: LON };
  const az = facade ? facade.azimuth : null;
  const exposure = {
    dayProfile: computeDayProfile([], point, 5, 2026, month, day, null, 20, az),
    monthly: computeMonthlyExposure([], point, 5, 2026, day, null, az),
  };
  return buildSolarReportSnapshot({
    building: { id: 1, height: 15, levels: 5, heightIsEstimated: false },
    point,
    floor: 2,
    facade,
    exposure,
    year: 2026,
    month,
    day,
  });
}

describe('snimka za izvještaj', () => {
  it('bez profila nema snimke', () => {
    expect(buildSolarReportSnapshot({ exposure: null, point: { lat: LAT, lon: LON } })).toBeNull();
    expect(
      buildSolarReportSnapshot({ exposure: { dayProfile: [] }, point: { lat: LAT, lon: LON } })
    ).toBeNull();
  });

  it('bez valjane točke nema snimke', () => {
    const exposure = { dayProfile: [{ minutes: 600, state: 'sun' }], monthly: [] };
    expect(buildSolarReportSnapshot({ exposure, point: null })).toBeNull();
    expect(buildSolarReportSnapshot({ exposure, point: { lat: 'x', lon: LON } })).toBeNull();
  });

  it('krov nosi scope roof i nema fasadu', () => {
    const s = realSnapshot();
    expect(s.scope).toBe('roof');
    expect(s.facade).toBeNull();
  });

  it('odabrana strana nosi puni naziv i azimut', () => {
    const s = realSnapshot({ facadeKey: 'J' });
    expect(s.scope).toBe('facade');
    expect(s.facade.compassLabel).toBe('Jug');
    expect(s.facade.compassShort).toBe('J');
    expect(Math.abs(s.facade.azimuth - 180)).toBeLessThan(1);
  });

  it('dvanaest mjeseci i konačan prosjek', () => {
    const s = realSnapshot({ facadeKey: 'J' });
    expect(s.monthly).toHaveLength(12);
    expect(Number.isFinite(s.avgMonthlySunnyHours)).toBe(true);
    expect(s.bestMonth.sunnyHours).toBeGreaterThanOrEqual(s.worstMonth.sunnyHours);
  });

  // Ovo je razlika zbog koje cijela značajka postoji.
  it('krov dobiva bitno više sunca od sjeverne strane', () => {
    const roof = realSnapshot();
    const north = realSnapshot({ facadeKey: 'S' });
    expect(roof.sunnyHoursOnDate).toBeGreaterThan(north.sunnyHoursOnDate + 3);
  });
});

describe('intervali sunca', () => {
  it('zadnji korak pokriva interval, ne trenutak', () => {
    const prof = [
      { minutes: 540, state: 'sun' },
      { minutes: 560, state: 'sun' },
      { minutes: 580, state: 'shade' },
    ];
    expect(sunWindows(prof, 20)).toEqual([
      { fromMinutes: 540, toMinutes: 580, from: '09:00', to: '09:40' },
    ]);
  });

  it('prekid daje dva intervala, a sunce do kraja se zatvara', () => {
    const prof = [
      { minutes: 540, state: 'sun' },
      { minutes: 560, state: 'shade' },
      { minutes: 580, state: 'sun' },
      { minutes: 600, state: 'sun' },
    ];
    const w = sunWindows(prof, 20);
    expect(w).toHaveLength(2);
    expect(w[1].to).toBe('10:20');
  });

  it('sjeverna strana ljeti ima dva odvojena intervala', () => {
    const s = realSnapshot({ facadeKey: 'S' });
    expect(s.sunWindows.length).toBeGreaterThanOrEqual(2);
  });
});

describe('ocjena', () => {
  it.each([
    [0.5, 'veryPoor'], [3, 'poor'], [5, 'fair'], [7, 'good'], [9, 'excellent'],
  ])('%f h/dan → %s', (h, key) => {
    expect(solarVerdict(h).key).toBe(key);
  });

  it('null i NaN ne izmišljaju ocjenu', () => {
    expect(solarVerdict(null)).toBeNull();
    expect(solarVerdict(undefined)).toBeNull();
    expect(solarVerdict(NaN)).toBeNull();
  });
});

describe('tekst koji dijele sva tri formata', () => {
  it('krov nosi izričitu ogradu da nije stan', () => {
    const notes = solarNotes(realSnapshot());
    expect(notes.join(' ')).toMatch(/pojedini stan dobiva manje/i);
  });

  it('fasada spominje svoju stranu, ne krov', () => {
    const s = realSnapshot({ facadeKey: 'J' });
    // Nazivi strana se ne sklanjaju — vidi napomenu o jeziku u solarReport.js.
    expect(solarSectionTitle(s)).toBe('Modelirana osunčanost — pročelje: Jug (180°)');
    expect(solarHeadline(s)).toMatch(/azimut 180°/);
    expect(solarSectionTitle(s)).not.toMatch(/jug strana/i);
    expect(solarNotes(s).join(' ')).not.toMatch(/pojedini stan dobiva manje/i);
  });

  it('naslov, uvod i redci su isti bez obzira tko ih traži', () => {
    const s = realSnapshot({ facadeKey: 'JZ' });
    // Renderer ne smije dobiti različit tekst ovisno o pozivu.
    expect(solarHeadline(s)).toBe(solarHeadline(s));
    expect(solarMonthlyRows(s)).toHaveLength(12);
    expect(solarMonthlyRows(s, { short: true })[0][0]).toBe('I');
    expect(solarMonthlyRows(s)[0][0]).toBe('siječanj');
  });

  it('kat se ispisuje kao prizemlje kad je nula', () => {
    const facades = buildingFacades(RECT, LAT);
    const f = facades.find((x) => x.compass.key === 'J');
    const s = buildSolarReportSnapshot({
      building: { id: 1, height: 9 },
      point: f.sample,
      floor: 0,
      facade: f,
      exposure: {
        dayProfile: computeDayProfile([], f.sample, 1.5, 2026, 6, 21, null, 20, f.azimuth),
        monthly: computeMonthlyExposure([], f.sample, 1.5, 2026, 21, null, f.azimuth),
      },
      year: 2026,
      month: 6,
      day: 21,
    });
    expect(solarHeadline(s)).toMatch(/prizemlje/);
  });
});
