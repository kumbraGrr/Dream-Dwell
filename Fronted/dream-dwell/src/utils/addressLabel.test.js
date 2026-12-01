/**
 * Adresa je prvo što kupac pročita.
 *
 * NAĐENO NA PRODUKCIJI: zaglavlje i kartica „Lokacija" pisali su
 *
 *   „100, Ilica, Mjesni odbor Petar Zrinski, Gradska četvrt Donji grad,
 *    Zagreb, Grad Zagreb, 10000, Hrvatska"
 *
 * dok su PDF i DOCX za istu analizu pisali „Ilica 100". Razlog: isti izvod je
 * stajao tri puta u generatorima, a kupčev ekran ga nije imao uopće.
 *
 * PROVJERENO DA PADAJU: `formatAddressLabel` vraćen na `fallback` obara prva
 * dva testa; izbacivanje provjere `street === city` obara „Zagreb, Zagreb".
 */

import { formatStreetLabel, formatAddressLabel, cityLabel } from './addressLabel';

/** Sastavnice kakve stvarno stižu iz geokodera za Ilicu 100. */
const ILICA = {
  house_number: '100',
  road: 'Ilica',
  city_district: 'Gradska četvrt Donji grad',
  city: 'Zagreb',
  postcode: '10000',
  country: 'Hrvatska',
};

const RAW = '100, Ilica, Mjesni odbor Petar Zrinski, Gradska četvrt Donji grad, Zagreb, Grad Zagreb, 10000, Hrvatska';

describe('ulica i broj', () => {
  it('broj ide IZA ulice, kako se piše', () => {
    // Geokoder vraća „100, Ilica" — poredak stroja, ne čovjeka.
    expect(formatStreetLabel(ILICA)).toBe('Ilica 100');
  });

  it('ulica bez broja je i dalje ulica', () => {
    expect(formatStreetLabel({ road: 'Ilica' })).toBe('Ilica');
  });

  it('bez sastavnica vraća ono što imamo, ne izmišlja', () => {
    /* Sirovi ispis je ružan, ali istinit. Skraćivati ga pogađanjem značilo bi
       kupcu pokazati adresu koju nitko nije potvrdio. */
    expect(formatStreetLabel(null, RAW)).toBe(RAW);
    expect(formatStreetLabel({}, null)).toBe('Nije dostupno');
  });
});

describe('jedan redak za zaglavlje', () => {
  it('spaja ulicu i grad', () => {
    expect(formatAddressLabel(ILICA)).toBe('Ilica 100, Zagreb');
  });

  it('ne ponavlja grad kad je ulica već grad', () => {
    // Inače „Zagreb, Zagreb" na adresama bez ulice.
    expect(formatAddressLabel({ road: 'Zagreb', city: 'Zagreb' })).toBe('Zagreb');
  });

  it('bez grada ostaje sama ulica', () => {
    expect(formatAddressLabel({ road: 'Ilica', house_number: '100' })).toBe('Ilica 100');
  });

  it('prihvaća i mjesto i selo, ne samo grad', () => {
    expect(formatAddressLabel({ road: 'Trg', house_number: '1', town: 'Samobor' }))
      .toBe('Trg 1, Samobor');
    expect(formatAddressLabel({ road: 'Put', village: 'Kupinec' })).toBe('Put, Kupinec');
  });

  it('NIKAD ne vraća puni ispis geokodera kad sastavnice postoje', () => {
    const out = formatAddressLabel(ILICA, RAW);
    expect(out).not.toMatch(/Mjesni odbor/);
    expect(out).not.toMatch(/Hrvatska/);
    expect(out).toBe('Ilica 100, Zagreb');
  });
});

describe('„Grad Zagreb" je ime županije, ne grada (B3)', () => {
  it('prefiks „Grad " se skida', () => {
    /* Dokaz da pada: vrati `const city = addr.city || …` bez `cityLabel` —
       vrati se „Ilica 100, Grad Zagreb", što je i stajalo na živoj stranici. */
    expect(formatAddressLabel({ road: 'Ilica', house_number: '100', city: 'Grad Zagreb' }))
      .toBe('Ilica 100, Zagreb');
  });

  it('„Općina " isto', () => {
    expect(formatAddressLabel({ road: 'Trg', house_number: '1', city: 'Općina Bistra' }))
      .toBe('Trg 1, Bistra');
  });

  it('mjesto koje se DOISTA zove samo „Grad" se ne gubi', () => {
    /* Prefiks se skida samo ako iza njega ostane ime. Tiho izgubljen grad je
       gori od predugog imena. */
    expect(cityLabel('Grad')).toBe('Grad');
    expect(cityLabel('Grad ')).toBe('Grad');
  });

  it('usporedba s ulicom ide nad OČIŠĆENIM imenom', () => {
    // Inače bi „Zagreb" (ulica) i „Grad Zagreb" (grad) prošli kao dvije
    // različite stvari i vratili „Zagreb, Zagreb".
    expect(formatAddressLabel({ road: 'Zagreb', city: 'Grad Zagreb' })).toBe('Zagreb');
  });

  it('obična imena ostaju netaknuta', () => {
    expect(cityLabel('Zagreb')).toBe('Zagreb');
    expect(cityLabel('Velika Gorica')).toBe('Velika Gorica');
    expect(cityLabel('Gradec')).toBe('Gradec');       // nije prefiks „Grad "
    expect(cityLabel('')).toBeNull();
    expect(cityLabel(null)).toBeNull();
  });
});
