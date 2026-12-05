/**
 * Regresije iz izvještaja za Ulicu Vilima Korajca 37 (27. 9. 2026.).
 */
import { extractEarthquakeIntensity, findSettlementPolygon } from './reportContent';
import { buildScoreVerdict } from './reportConclusion';
import { humanizeColumnLabel } from './categoryLabel';

// Kvadrat oko točke i jedan pored njega (WGS84 [lon, lat]).
const square = (lon, lat, d = 0.01) => [
  [lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d],
];
const HERE = { lat: 45.8037, lon: 15.8832 };

describe('potres — sloj s tri poligona za cijeli Zagreb', () => {
  const layer = (over) => ({
    tableName: 'najveci_intenzitet_potresa_poligoni',
    columnNames: ['Opis zone', 'Najveći intenzitet (MCS)'],
    containsSearchedLocation: true,
    ...over,
  });

  it('bira poligon u kojem je adresa, ne prvi', () => {
    const polys = [
      layer({ coordinates: square(16.1, 45.8), columnValues: ['Istok', 'VII'] }),
      layer({ coordinates: square(HERE.lon, HERE.lat), columnValues: ['Zapad', 'VIII'] }),
    ];
    expect(extractEarthquakeIntensity(polys, HERE).intenzitet).toBe('VIII');
  });

  it('radi i kad backend nije postavio zastavicu', () => {
    const polys = [layer({ containsSearchedLocation: false, coordinates: square(HERE.lon, HERE.lat), columnValues: ['x', 'VII'] })];
    expect(extractEarthquakeIntensity(polys, HERE).intenzitet).toBe('VII');
  });

  it('prepoznaje intenzitet po obliku kad naziv stupca ništa ne govori', () => {
    const polys = [layer({ columnNames: ['Naziv', 'Vrijednost'], coordinates: square(HERE.lon, HERE.lat), columnValues: ['Zona B', 'VII-VIII'] })];
    expect(extractEarthquakeIntensity(polys, HERE).intenzitet).toBe('VII-VIII');
  });

  it('bez ičega prepoznatljivog vraća null', () => {
    expect(extractEarthquakeIntensity([layer({ columnValues: ['abc'] })], HERE)).toBeNull();
  });
});

describe('naselje — po geometriji, ne prvi poligon sa zastavicom', () => {
  it('naslovnica i 1.9 dobivaju isto naselje', () => {
    const s = (name, coords) => ({ tableName: 'Settlements', containsSearchedLocation: true, columnValues: [name], coordinates: coords });
    const polys = [s('Špansko - jug', square(15.95, 45.8)), s('Stenjevec - jug', square(HERE.lon, HERE.lat))];
    expect(findSettlementPolygon(polys, HERE).columnValues[0]).toBe('Stenjevec - jug');
  });
});

describe('verdikt — jedan postotak', () => {
  it('„bolja od X %" koristi zonu adrese, ne maksimum', () => {
    const v = buildScoreVerdict({
      totalScore: 8,
      percentileRank: 99,
      zonePercentiles: { city_zagreb: 94 },
      primaryZoneKey: 'city_zagreb',
    });
    expect(v.text || JSON.stringify(v)).toContain('94 %');
    expect(JSON.stringify(v)).not.toContain('99 %');
  });
});

describe('nazivi stupaca', () => {
  it.each([
    ['Skupno_koristenja', 'Skupno koristenja'],
    ['VRSTA', 'Vrsta'],
    ['KATEGORIJA', 'Kategorija'],
    ['Ime', 'Ime'],
    ['Namjena', 'Namjena'],
    ['Opis zone', 'Opis zone'],
  ])('%s → %s', (a, b) => expect(humanizeColumnLabel(a)).toBe(b));
});

describe('potres — stvarni zagrebački sloj (samo PODKATEGOR)', () => {
  // eslint-disable-next-line global-require
  const { intensityFromText } = require('./reportContent');
  const TEXT = 'Područje najvećeg intenziteta potresa (VII i viši stupanj MCS ljestvice)';

  it('izvlači intenzitet iz teksta podkategorije', () => {
    expect(intensityFromText(TEXT)).toBe('VII i viši stupanj MCS ljestvice');
    expect(intensityFromText('bez broja')).toBeNull();
  });

  it('cijeli put: sloj s jednim stupcem PODKATEGOR', () => {
    const q = extractEarthquakeIntensity([{
      tableName: 'najveci_intenzitet_potresa_poligoni',
      columnNames: ['PODKATEGOR'],
      containsSearchedLocation: true,
      coordinates: square(HERE.lon, HERE.lat),
      columnValues: [TEXT],
    }], HERE);
    expect(q.intenzitet).toBe('VII i viši stupanj MCS ljestvice');
    expect(q.podkategorija).toBeNull(); // ne ponavlja isti tekst
  });
});

describe('naslovnica — činjenice, bez kontradikcije s prijetnjama', () => {
  // eslint-disable-next-line global-require
  const { buildCoverSummary } = require('./reportContent');
  const threats = [
    'Povišena buka — Strategijska karta buke: Cestovni promet, Lday ≥ 65 dB.',
    'Seizmička ugroženost — očekivani intenzitet VII i viši stupanj MCS ljestvice.',
  ];

  it('s bukom i potresom ne tvrdi da su rizici niski', () => {
    const s = buildCoverSummary({ totalScore: 8.2, greenCoveragePercent: 20.7, nearestTransitKm: 0.471, threats });
    expect(s).not.toMatch(/niski|povoljan položaj/);
    expect(s).toMatch(/65 dB/);
    expect(s).toMatch(/VII i viši/);
    expect(s).toMatch(/471 m/);
  });

  it('bez popisa prijetnji o rizicima šuti', () => {
    expect(buildCoverSummary({ totalScore: 8.2 })).not.toMatch(/rizi/i);
  });

  it('verdikt navodi skup usporedbe, ne „bolja od"', () => {
    const v = buildScoreVerdict({
      totalScore: 8.2, percentileRank: 99, zonePercentiles: { city_zagreb: 92 },
      primaryZoneKey: 'city_zagreb', zoneLabel: 'Grad Zagreb', benchmarkCount: 41322,
    });
    expect(v.text).toMatch(/viša od ocjene 92 % analiziranih mrežnih točaka u području „Grad Zagreb”/);
    expect(v.text).toMatch(/41\.322 točaka, isti algoritam/);
    expect(v.text).not.toMatch(/vrlo dobra|Bolja je od/);
  });
});
