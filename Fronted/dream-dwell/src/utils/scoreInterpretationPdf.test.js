/**
 * Razred zaključka (karta, Word, PDF) — zona adrese je mjerodavna.
 *
 * Ukupni postotak je nad cijelom mrežom, većinom poljima izvan grada: ocjena
 * 6,0 ondje je „bolja od 95 %", a u gradu „od 74 %". Dok se uzimao maksimum
 * obaju, karta je lokaciju zvala „izvrsnom" uz gradski rang koji to ne
 * opravdava, a izvještaj (`buildScoreVerdict`) za istu adresu nije.
 */

import { computeVerdictKey, primaryZonePercentile } from './scoreInterpretationPdf';

describe('computeVerdictKey', () => {
  it('uzima postotak ZONE, ne veći od dva', () => {
    // 8,7 uz 99 % ukupno, ali 80 % u gradu: nije „izvrsna", nego „vrlo dobra".
    expect(computeVerdictKey(8.7, 99, 80)).toBe('interpretationVeryGood');
  });

  it('bez zone vrijedi ukupni', () => {
    expect(computeVerdictKey(8.7, 95, null)).toBe('interpretationExcellent');
  });

  it('nepostojeći postotak nije 0 — pada na ljestvicu bez ranga', () => {
    expect(computeVerdictKey(7.5, null, null)).toBe('interpretationGood');
    expect(computeVerdictKey(7.5, null, 75)).toBe('interpretationVeryGood');
  });
});

describe('primaryZonePercentile', () => {
  it('zona bez ranga je null, ne 0', () => {
    expect(primaryZonePercentile('city_zagreb', { city_zagreb: null })).toBeNull();
    expect(primaryZonePercentile('city_zagreb', { city_zagreb: 0 })).toBe(0);
  });
});
