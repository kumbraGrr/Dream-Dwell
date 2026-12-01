/**
 * Ključ POI retka.
 *
 * Tablica i upravljački zaslon su ovo rješavali svaki za sebe — jedan lancem
 * `||`, drugi `??`. Redak s ključem `0` prošao bi kroz `||` i pao na indeks,
 * pa bi se brisanje odnosilo na drugi redak nego onaj na koji je korisnik
 * kliknuo.
 */

import { poiRecordKey } from './poiRecordKey';

describe('poiRecordKey', () => {
  test('obična tablica: `id`', () => {
    expect(poiRecordKey({ id: 42, name: 'X' })).toBe(42);
  });

  test('ogr2ogr uvoz (POI_fresh): `id_0`', () => {
    expect(poiRecordKey({ id_0: 7, fclass: 'university' })).toBe(7);
  });

  /* Ovo je razlog zbog kojeg modul postoji: `||` bi nulu propustio dalje. */
  test('nula je legitiman ključ, ne izostanak', () => {
    expect(poiRecordKey({ id_0: 0 })).toBe(0);
    expect(poiRecordKey({ id: 0 }, 99)).toBe(0);
  });

  test('`id` ima prednost pred `id_0`', () => {
    expect(poiRecordKey({ id: 1, id_0: 2 })).toBe(1);
  });

  test('bez ijednog ključa → rezerva (indeks retka), zadano null', () => {
    expect(poiRecordKey({ name: 'bez kljuca' })).toBeNull();
    expect(poiRecordKey({ name: 'bez kljuca' }, 5)).toBe(5);
    expect(poiRecordKey(null)).toBeNull();
    expect(poiRecordKey(undefined, 3)).toBe(3);
  });
});
