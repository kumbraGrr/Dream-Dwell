/**
 * Vrijeme u zoni LOKACIJE, ne čitatelja.
 *
 * ZAŠTO JE OVO VAŽNO
 * ──────────────────
 * `makeLocalDate` gradi datum u zoni preglednika. Na karti to prolazi jer
 * korisnik gleda svoj grad. U podijeljenom izvještaju ne prolazi: isti link
 * otvoren u Londonu prikazao bi zagrebačke sjene pomaknute za sat vremena, a
 * Sunce prijeđe ~15° azimuta po satu. To je dovoljno da jutarnja sjena padne
 * na krivu stranu ulice.
 *
 * Testovi se izvode uz TZ=UTC (postavlja ih Jest okruženje ili CI), pa se
 * razlika između zone preglednika i zone lokacije stvarno vidi.
 */

import { makeZonedDateMs, makeLocalDate, sunPosition } from './solarMath';

const ZAGREB = 'Europe/Zagreb';

describe('pretvorba u zonu lokacije', () => {
  it('ljetno vrijeme: 12:00 u Zagrebu je 10:00 UTC', () => {
    const ms = makeZonedDateMs(2026, 6, 21, 12 * 60, ZAGREB);
    expect(new Date(ms).toISOString()).toBe('2026-06-21T10:00:00.000Z');
  });

  it('zimsko vrijeme: 12:00 u Zagrebu je 11:00 UTC', () => {
    const ms = makeZonedDateMs(2026, 12, 21, 12 * 60, ZAGREB);
    expect(new Date(ms).toISOString()).toBe('2026-12-21T11:00:00.000Z');
  });

  // Isti sat, ista zona, druga strana prijelaza na ljetno vrijeme — pomak se
  // mora razlikovati. Jednoprolazni izračun ovdje promaši za sat.
  it('prijelaz na ljetno vrijeme ne pomakne sat', () => {
    const beforeDst = makeZonedDateMs(2026, 3, 20, 12 * 60, ZAGREB);
    const afterDst = makeZonedDateMs(2026, 4, 10, 12 * 60, ZAGREB);
    expect(new Date(beforeDst).getUTCHours()).toBe(11);
    expect(new Date(afterDst).getUTCHours()).toBe(10);
  });

  it('bez zone se ponaša kao makeLocalDate', () => {
    expect(makeZonedDateMs(2026, 6, 21, 600, null))
      .toBe(makeLocalDate(2026, 6, 21, 600).getTime());
  });

  it('nevaljana zona ne ruši prikaz starog linka', () => {
    const ms = makeZonedDateMs(2026, 6, 21, 600, 'Ne/Postoji');
    expect(Number.isFinite(ms)).toBe(true);
  });
});

describe('posljedica na položaj Sunca', () => {
  const LAT = 45.81;
  const LON = 15.97;

  it('sat razlike pomakne azimut za oko 15°', () => {
    const correct = sunPosition(makeZonedDateMs(2026, 6, 21, 8 * 60, ZAGREB), LAT, LON);
    const offByAnHour = sunPosition(makeZonedDateMs(2026, 6, 21, 9 * 60, ZAGREB), LAT, LON);
    const delta = Math.abs(offByAnHour.azimuth - correct.azimuth);
    expect(delta).toBeGreaterThan(10);
    expect(delta).toBeLessThan(25);
  });

  it('podne po lokalnom vremenu ljeti daje Sunce blizu juga', () => {
    // Zagreb je istočno od 15° meridijana, uz ljetno vrijeme podne je oko 13:05.
    const s = sunPosition(makeZonedDateMs(2026, 6, 21, 13 * 60 + 5, ZAGREB), LAT, LON);
    expect(Math.abs(s.azimuth - 180)).toBeLessThan(6);
    expect(s.elevation).toBeGreaterThan(60);
  });
});
