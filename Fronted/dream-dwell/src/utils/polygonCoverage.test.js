/**
 * Pokrivenost po sloju — brojka koja se ne provjerava pogledom.
 *
 * „12% zelenila" nitko neće izmjeriti, ali ta ista brojka ulazi u stručni
 * komentar i u prag na kojem zaključak lokaciju naziva zelenom. Greška se zato
 * ne vidi kao kriva tablica nego kao krivi TEKST o adresi — a tekst zvuči
 * jednako uvjerljivo u oba slučaja.
 *
 * PROVJERENO DA PADAJU (pravilo 5): kad se makne sažimanje po ključu, pada
 * „fragmenti istog sloja daju JEDAN redak"; kad se makne uvjet na
 * `analysisRadiusMeters`, pada „redak bez radijusa se izostavlja".
 */

import { buildCoverageByConfiguration } from './polygonCoverage';

const frag = (over = {}) => ({
  tableName: 'sume',
  categoryId: 4,
  categoryName: 'Šume',
  userFriendlyName: 'Šume i park-šume',
  includeInTotals: true,
  coveragePercent: 23,
  analysisRadiusMeters: 1000,
  ...over,
});

describe('sažimanje', () => {
  it('fragmenti istog sloja daju JEDAN redak', () => {
    // Sloj vraća 30 fragmenata šume, a pokrivenost je izračunata na razini
    // SLOJA — ista na svakom. Bez sažimanja tablica ima 30 identičnih redaka i
    // izgleda kao da je nešto pobrojano 30 puta.
    const rows = buildCoverageByConfiguration(
      [frag(), frag(), frag()],
      null
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].coveragePercent).toBe(23);
  });

  it('isti sloj u DVA radijusa ostaje dva retka', () => {
    // 23% u krugu od 300 m i 23% u krugu od 2 km su različite vijesti.
    const rows = buildCoverageByConfiguration(
      [frag({ analysisRadiusMeters: 300 }), frag({ analysisRadiusMeters: 2000 })],
      null
    );
    expect(rows).toHaveLength(2);
  });
});

describe('što ne ulazi', () => {
  it('redak bez radijusa se izostavlja', () => {
    // „Pokrivenost 23%" bez navedenog kruga je brojka bez mjerila.
    expect(buildCoverageByConfiguration([frag({ analysisRadiusMeters: null })], null)).toEqual([]);
  });

  it('redak bez postotka se izostavlja', () => {
    expect(buildCoverageByConfiguration([frag({ coveragePercent: null })], null)).toEqual([]);
  });

  it('nula posto NIJE isto što i nema podatka', () => {
    // 0% je nalaz („nema zelenila u krugu"); `null` je izostanak mjerenja.
    const rows = buildCoverageByConfiguration([frag({ coveragePercent: 0 })], null);
    expect(rows).toHaveLength(1);
    expect(rows[0].coveragePercent).toBe(0);
  });

  it('sloj izvan zbroja se preskače, informativni ne', () => {
    expect(buildCoverageByConfiguration([frag({ includeInTotals: false })], null)).toEqual([]);
    expect(
      buildCoverageByConfiguration([frag({ includeInTotals: false, isInformationOnly: true })], null)
    ).toHaveLength(1);
  });

  it('podnosi prazan i nedostajući ulaz', () => {
    expect(buildCoverageByConfiguration(null, null)).toEqual([]);
    expect(buildCoverageByConfiguration([], null)).toEqual([]);
  });
});

describe('poredak', () => {
  it('uži krug ide prvi', () => {
    const rows = buildCoverageByConfiguration(
      [
        frag({ tableName: 'a', categoryName: 'A', analysisRadiusMeters: 2000 }),
        frag({ tableName: 'b', categoryName: 'B', analysisRadiusMeters: 300 }),
      ],
      null
    );
    // Čitatelj ide od „oko same zgrade" prema širem krugu; obrnuto miješa
    // 300 m i 2 km u istoj tablici.
    expect(rows.map((r) => r.analysisRadiusMeters)).toEqual([300, 2000]);
  });

  it('unutar istog kruga poredak je abecedni', () => {
    const rows = buildCoverageByConfiguration(
      [
        frag({ tableName: 'z', categoryName: 'Z', userFriendlyName: 'Zelenilo' }),
        frag({ tableName: 'p', categoryName: 'P', userFriendlyName: 'Parkovi' }),
      ],
      null
    );
    expect(rows.map((r) => r.displayName)).toEqual(['Parkovi', 'Zelenilo']);
  });
});

describe('selectGreenCoverage — travnate površine (Korajca 37)', () => {
  // eslint-disable-next-line global-require
  const { selectGreenCoverage } = require('./polygonCoverage');
  const cov = [
    { displayName: 'Visoko rastinje', categoryName: 'Zelenilo', coveragePercent: 21.4 },
    { displayName: 'Travnate površine', categoryName: 'Travnjaci', coveragePercent: 20.0 },
    { displayName: 'Javna parkirališta', categoryName: 'Parking', coveragePercent: 3 },
    { displayName: 'Vrtići', categoryName: 'Vrtić', coveragePercent: 1 },
  ];

  it('travnjaci su zelenilo, parkirališta i vrtići nisu', () => {
    expect(selectGreenCoverage(cov).map((c) => c.displayName)).toEqual([
      'Visoko rastinje',
      'Travnate površine',
    ]);
  });

  it('semantička oznaka pobjeđuje naziv', () => {
    const meta = { 7: { id: 7, semanticTags: ['green'] } };
    expect(selectGreenCoverage([{ displayName: 'X', categoryId: 7 }], meta)).toHaveLength(1);
  });
});
