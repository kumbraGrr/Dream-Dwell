/**
 * HTRS96 → WGS84.
 *
 * Ova pretvorba je nevidljiva kad je kriva. Tipfeler u jednoj znamenki
 * definicije (`+lon_0=16.5`, `+x_0=500000`) pomakne SVE točke za stotine
 * metara: ništa ne pukne, karta izgleda normalno, a udaljenosti — dakle i
 * ocjena lokacije — postanu netočne.
 *
 * Zato test provjerava POZNATU točku, a ne samo da funkcija nešto vrati.
 */

import { htrs96ToWgs84, pointGeometryToWgs84, polygonGeometryToWgs84, HTRS96 } from './htrs96';

describe('pretvorba u WGS84', () => {
  it('ishodište projekcije pada na 16.5° istočno', () => {
    // x_0 = 500000 znači da je 500000 točno na središnjem meridijanu (16.5°),
    // a y = 0 je ekvator. Ovo hvata pomak u x_0 i lon_0.
    const p = htrs96ToWgs84(500000, 0);
    expect(p.lon).toBeCloseTo(16.5, 4);
    expect(p.lat).toBeCloseTo(0, 4);
  });

  it('Zagreb pada u Zagreb, ne u more', () => {
    // Središte Zagreba u HTRS96 ≈ (458000, 5073000). Široka granica jer je
    // poanta uhvatiti pomak od kilometara, ne od metara.
    const p = htrs96ToWgs84(458000, 5073000);
    expect(p.lat).toBeGreaterThan(45.6);
    expect(p.lat).toBeLessThan(46.0);
    expect(p.lon).toBeGreaterThan(15.7);
    expect(p.lon).toBeLessThan(16.3);
  });

  it('sjevernije u projekciji znači sjevernije u stvarnosti', () => {
    // Zamjena x i y je najčešća greška; ovo je hvata.
    const jug = htrs96ToWgs84(458000, 5070000);
    const sjever = htrs96ToWgs84(458000, 5080000);
    expect(sjever.lat).toBeGreaterThan(jug.lat);
  });

  it('istočnije u projekciji znači istočnije u stvarnosti', () => {
    const zapad = htrs96ToWgs84(450000, 5073000);
    const istok = htrs96ToWgs84(470000, 5073000);
    expect(istok.lon).toBeGreaterThan(zapad.lon);
  });

  it('neispravan ulaz vraća null umjesto da sruši analizu', () => {
    expect(htrs96ToWgs84(null, 5073000)).toBeNull();
    expect(htrs96ToWgs84('abc', 5073000)).toBeNull();
    expect(htrs96ToWgs84(NaN, NaN)).toBeNull();
  });
});

describe('geometrija s backenda', () => {
  it('GeoJSON Point se pretvara', () => {
    const p = pointGeometryToWgs84({ type: 'Point', coordinates: [458000, 5073000] });
    expect(p.lat).toBeGreaterThan(45.6);
    expect(p.lon).toBeGreaterThan(15.7);
  });

  it('geometrija koje nema ne ruši ništa', () => {
    expect(pointGeometryToWgs84(null)).toBeNull();
    expect(pointGeometryToWgs84({})).toBeNull();
    expect(pointGeometryToWgs84({ coordinates: [1] })).toBeNull();
  });
});

describe('definicija projekcije', () => {
  it('nosi parametre HTRS96 / Croatia TM', () => {
    // Ako netko promijeni broj, ovo pada — i to je svrha.
    expect(HTRS96).toContain('+lon_0=16.5');
    expect(HTRS96).toContain('+k=0.9999');
    expect(HTRS96).toContain('+x_0=500000');
    expect(HTRS96).toContain('+ellps=GRS80');
  });
});

describe('poligoni s backenda', () => {
  /** Kvadrat oko Zagreba u HTRS96, zatvoren prsten. */
  const RING = [[458000, 5073000], [458100, 5073000], [458100, 5073100], [458000, 5073100], [458000, 5073000]];

  it('Polygon daje vanjski prsten kao [lon, lat]', () => {
    const ring = polygonGeometryToWgs84({ type: 'Polygon', coordinates: [RING] });
    expect(ring).toHaveLength(5);
    const [lon, lat] = ring[0];
    // Redoslijed je [lon, lat] — zamjena mjesta je najčešća greška, a karta bi
    // poligon odnijela u Indijski ocean umjesto da glasno pukne.
    expect(lon).toBeGreaterThan(15.7);
    expect(lon).toBeLessThan(16.3);
    expect(lat).toBeGreaterThan(45.6);
    expect(lat).toBeLessThan(46.1);
  });

  it('MultiPolygon daje vanjski prsten PRVOG poligona', () => {
    const other = [[460000, 5075000], [460100, 5075000], [460100, 5075100], [460000, 5075000]];
    const ring = polygonGeometryToWgs84({ type: 'MultiPolygon', coordinates: [[RING], [other]] });
    // Isto pravilo koje primjenjuje SearchBox; drukčije ovdje značilo bi da
    // isti poligon na dva ekrana ima dva oblika.
    expect(ring).toHaveLength(5);
  });

  it('podnosi PascalCase iz starijih odgovora', () => {
    expect(polygonGeometryToWgs84({ Coordinates: [RING] })).toHaveLength(5);
  });

  it('jedna loša točka se preskače, prsten preživi', () => {
    const dirty = [[458000, 5073000], null, [458100, 5073000], [458100, 5073100], [458000, 5073100]];
    expect(polygonGeometryToWgs84({ coordinates: [dirty] })).toHaveLength(4);
  });

  it('premalo točaka za oblik daje null, ne polovičan poligon', () => {
    expect(polygonGeometryToWgs84({ coordinates: [[[458000, 5073000], [458100, 5073000]]] })).toBeNull();
    expect(polygonGeometryToWgs84(null)).toBeNull();
    expect(polygonGeometryToWgs84({ coordinates: [] })).toBeNull();
  });
});
