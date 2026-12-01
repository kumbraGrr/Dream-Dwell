/**
 * Vozni red je brojka koju kupac ne može provjeriti pogledom.
 *
 * Zato se ovdje ne provjerava izgled tablice nego ono što se tiho lomi: pita li
 * se za ISPRAVAN datum, razlikuju li se smjerovi, i što se prikaže kad OTP ne
 * odgovori. Prazna tablica i tablica puna crtica izgledaju slično, a znače
 * suprotno — jedno je „nema veze", drugo „nismo uspjeli pitati".
 *
 * `planTrip` je ubrizgan, pa se mreža ne mocka — testira se izračun, ne fetch.
 *
 * PROVJERENO DA PADAJU (pravilo 5): kad se makne zaštita `anyResult ? flat : []`
 * i kad se drugi smjer zamijeni prvim, padnu tri testa — „pita za oba smjera",
 * „smjerovi se ne miješaju" i „kad NIJEDAN termin ne uspije". Ostali su
 * provjereni istim postupkom nad svojom granom.
 */

import {
  buildOtpSchedules,
  dateForSlot,
  formatLocalDate,
  planOneDirection,
  OTP_TIME_SLOTS,
  OTP_DAY_TYPES,
} from './otpSchedules';

/** OTP odgovor s jednom itinerarijom bez vlaka, zadanog trajanja. */
const planWith = (durationSec, mode = 'TRAM') => ({
  data: {
    plan: {
      itineraries: [{
        duration: durationSec,
        walkTime: 300,
        legs: [
          { mode: 'WALK', distance: 200 },
          { mode, distance: 3000, route: { shortName: '13' } },
        ],
      }],
    },
  },
});

describe('datum termina', () => {
  it('vikendski termin pada na subotu ili nedjelju', () => {
    // Srijeda, 19.08.2026.
    const now = new Date(2026, 7, 19, 12, 0, 0);
    const d = dateForSlot('08:00', 'weekend', now);
    expect([0, 6]).toContain(d.getDay());
    expect(d.getHours()).toBe(8);
  });

  it('termin za radni dan ne pada na vikend', () => {
    // Subota, 22.08.2026 — traži se radni dan, mora preskočiti i nedjelju.
    const now = new Date(2026, 7, 22, 12, 0, 0);
    const d = dateForSlot('08:00', 'weekday', now);
    expect([0, 6]).not.toContain(d.getDay());
  });

  it('termin je uvijek u budućnosti', () => {
    // 20:00 je već prošlo; 08:00 mora otići na sljedeći dan te vrste.
    const now = new Date(2026, 7, 19, 21, 0, 0);
    expect(dateForSlot('08:00', 'weekday', now).getTime()).toBeGreaterThan(now.getTime());
  });

  it('datum se piše u LOKALNOJ zoni', () => {
    // 23:30 lokalno je u UTC-u već sutra. `toISOString().slice(0,10)` bi ovdje
    // dao 20. i tražio bi vozni red za krivi dan.
    const d = new Date(2026, 7, 19, 23, 30, 0);
    expect(formatLocalDate(d)).toBe('2026-08-19');
  });
});

describe('jedan smjer', () => {
  it('vraća trajanje i linije', async () => {
    const res = await planOneDirection(() => Promise.resolve(planWith(1800)), {}, {}, '2026-08-19', '08:00');
    expect(res.durationSec).toBe(1800);
    expect(res.modes).toBeTruthy();
  });

  it('greška u odgovoru daje null, ne nulu', async () => {
    // Nula bi se u tablici pročitala kao „stigneš odmah".
    const res = await planOneDirection(
      () => Promise.resolve({ errors: [{ message: 'nope' }] }), {}, {}, '2026-08-19', '08:00'
    );
    expect(res).toBeNull();
  });

  it('pad mreže ne ruši račun', async () => {
    const res = await planOneDirection(() => Promise.reject(new Error('offline')), {}, {}, '2026-08-19', '08:00');
    expect(res).toBeNull();
  });
});

describe('cijela tablica', () => {
  const home = { lat: 45.81, lon: 15.97 };
  const work = { lat: 45.80, lon: 16.02 };

  it('pita za oba smjera, oba tipa dana i sve termine', async () => {
    const calls = [];
    const planTrip = (vars) => { calls.push(vars); return Promise.resolve(planWith(1200)); };

    const rows = await buildOtpSchedules({ home, work, planTrip });

    expect(rows).toHaveLength(OTP_TIME_SLOTS.length * OTP_DAY_TYPES.length);
    expect(calls).toHaveLength(OTP_TIME_SLOTS.length * OTP_DAY_TYPES.length * 2);
    // Oba smjera stvarno idu: bez povratka bi tablica imala stupac „Povratak"
    // koji uvijek piše „—", a izgledala bi ispravno.
    expect(calls.some((c) => c.fromLat === home.lat)).toBe(true);
    expect(calls.some((c) => c.fromLat === work.lat)).toBe(true);
  });

  it('smjerovi se ne miješaju', async () => {
    const planTrip = (vars) => Promise.resolve(planWith(vars.fromLat === home.lat ? 1200 : 2400));
    const rows = await buildOtpSchedules({ home, work, planTrip });
    rows.forEach((r) => {
      expect(r.toDurationSec).toBe(1200);
      expect(r.fromDurationSec).toBe(2400);
    });
  });

  it('kad NIJEDAN termin ne uspije, tablice nema', async () => {
    // Osam redaka punih „—" izgleda kao tvrdnja da javnog prijevoza nema, a
    // znači da OTP nije odgovorio. To su dvije različite vijesti.
    const rows = await buildOtpSchedules({ home, work, planTrip: () => Promise.resolve(null) });
    expect(rows).toEqual([]);
  });

  it('djelomičan neuspjeh zadržava ono što je izračunato', async () => {
    const planTrip = (vars) => Promise.resolve(vars.time === '08:00' ? planWith(1500) : null);
    const rows = await buildOtpSchedules({ home, work, planTrip });
    expect(rows.length).toBeGreaterThan(0);
    const eight = rows.filter((r) => r.time === '08:00');
    expect(eight.every((r) => r.toDurationSec === 1500)).toBe(true);
    // Ostali termini ostaju prazni, ali se PRIKAZUJU — kupac vidi da je pitano.
    expect(rows.some((r) => r.time !== '08:00' && r.toDurationSec == null)).toBe(true);
  });

  it('bez odredišta se ne poziva ništa', async () => {
    const planTrip = jest.fn();
    expect(await buildOtpSchedules({ home, work: null, planTrip })).toEqual([]);
    expect(planTrip).not.toHaveBeenCalled();
  });
});
