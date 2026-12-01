/**
 * „Top 4 %" mora biti provjerljivo iz samog dokumenta.
 *
 * Prije ove rečenice čitatelj iz izvještaja nije mogao doznati koliko je
 * lokacija uspoređeno ni koliki je prosjek — brojka koja zvuči impresivno, a
 * ne da se provjeriti, u plaćenom izvještaju je slabost.
 */

import { formatScoreBenchmarkNote } from './scoreBenchmark';
import { zoneLabelFor } from './zoneLabels';

const BM = { locationCount: 41250, avgScore: 6.23, minScore: 1, maxScore: 9.84, version: '3.1' };

describe('formatScoreBenchmarkNote', () => {
  test('navodi broj usporednih točaka, prosjek i raspon', () => {
    const note = formatScoreBenchmarkNote(BM);
    expect(note).toContain('6,2/10');
    expect(note).toContain('1,0–9,8');
    expect(note).toMatch(/41[\s. ]?250/); // hrvatski tisućni razmak
    expect(note).toContain('istom verzijom ocjenjivanja');
  });

  test('zona ulazi samo kad je poznata', () => {
    expect(formatScoreBenchmarkNote(BM, { zoneLabel: 'Grad Zagreb' })).toContain('„Grad Zagreb”');
    expect(formatScoreBenchmarkNote(BM)).not.toContain('unutar područja');
  });

  test('bez raspona rečenica i dalje stoji', () => {
    const note = formatScoreBenchmarkNote({ locationCount: 100, avgScore: 5, minScore: null, maxScore: null });
    expect(note).toContain('5,0/10');
    expect(note).not.toContain('Raspon');
  });

  /* Nepoznato nije prosjek 0 — ista zamka koja je jednom dala „0 €/m²" kao
     medijan i „top 100 % lokacija" kao percentil. Kad podatka nema, rečenica
     izostaje, a ne tvrdi nulu. */
  test.each([
    ['null', null],
    ['bez prosjeka', { locationCount: 100, avgScore: null }],
    ['bez uzorka', { locationCount: 0, avgScore: 6.2 }],
  ])('%s → prazna rečenica, sekcija izostaje', (_label, input) => {
    expect(formatScoreBenchmarkNote(input)).toBe('');
  });
});

/**
 * Zona se ne pogađa: `primaryZoneKey` dolazi iz `ST_Intersects` nad
 * `Admin_areas`, pa adresa u poligonu grada dobiva gradski prosjek, a ona u
 * županiji županijski. Ovdje se čuva samo da natpis ne odluta i da rečenica
 * prizna kad usporedba NIJE zonska.
 */
describe('zona uz prosjek', () => {
  test('natpis dolazi iz konfiguracije kad je ima', () => {
    expect(zoneLabelFor('city_zagreb', { zoneLabels: { city_zagreb: 'Zagreb (grad)' } }))
      .toBe('Zagreb (grad)');
  });

  test('bez konfiguracije vrijedi ugrađena rezerva, ne goli ključ', () => {
    expect(zoneLabelFor('city_zagreb')).toBe('Grad Zagreb');
    expect(zoneLabelFor('county_zagrebacka_wo_city')).toBe('Zagrebačka županija (bez grada)');
  });

  test('nepoznata zona → null, ništa se ne imenuje', () => {
    expect(zoneLabelFor(null)).toBeNull();
    expect(zoneLabelFor('')).toBeNull();
  });

  /* Kad zona nije poznata, usporedba je nad cijelom mrežom — a ona uključuje
     prazna polja. Rečenica to mora reći, inače „top 1 %" zvuči kao usporedba
     s gradskim lokacijama. */
  test('bez zone rečenica priznaje da mjeri cijelu mrežu', () => {
    const note = formatScoreBenchmarkNote(BM);
    expect(note).toContain('cijela mreža, uključujući neizgrađena područja');
  });

  test('sa zonom rečenica imenuje područje i ne spominje cijelu mrežu', () => {
    const note = formatScoreBenchmarkNote(BM, { zoneLabel: zoneLabelFor('city_zagreb') });
    expect(note).toContain('„Grad Zagreb”');
    expect(note).not.toContain('neizgrađena');
  });
});
