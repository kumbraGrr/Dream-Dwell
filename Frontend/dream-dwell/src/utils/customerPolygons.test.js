/**
 * Poligoni s karte → ulaz u tekst izvještaja.
 *
 * Ovo je prijevod oblika, a takvi se lome najtiše: sve se nacrta, nigdje nema
 * greške, samo sekcija „Teritorijalna pripadnost" ostane prazna — ili, gore,
 * navede zonu kojoj adresa ne pripada. Zato se ovdje ne provjerava broj polja
 * nego ono što o njima OVISI: prolazi li zapis kroz `selectPlanZonesUnique`
 * kako treba.
 *
 * PROVJERENO DA PADAJU (pravilo 5): kad `flattenPolygonGroups` prestane
 * prepisivati `containsSearchedLocation` s grupe na poligon, padnu testovi
 * „zona koja sadrži lokaciju prolazi" i „zona koja je ne sadrži ispada" —
 * dakle upravo razlika između točne i lažne tvrdnje o pripadnosti.
 */

import { flattenPolygonGroups, locationNotesFromGroups, polygonCategoryItems } from './customerPolygons';
import { selectPlanZonesUnique } from './relevantPolygons';

const planGroup = (over) => ({
  tableName: 'gup_namjena',
  categoryId: 5,
  categoryName: 'Namjena površina',
  columnNames: ['Namjena'],
  includeInTotals: true,
  containsSearchedLocation: true,
  polygonGenericModel: [{ id: 1, columnValues: ['M1 - mješovita namjena'] }],
  ...over,
});

describe('prijevod oblika', () => {
  it('polja grupe se prepisuju na svaki poligon', () => {
    const flat = flattenPolygonGroups([
      { ...planGroup(), polygonGenericModel: [{ id: 1, columnValues: ['A'] }, { id: 2, columnValues: ['B'] }] },
    ]);
    expect(flat).toHaveLength(2);
    // Model čita `tableName` i `containsSearchedLocation` s POJEDINOG zapisa;
    // da ostanu samo na grupi, svaki bi zapis izgledao kao da ne sadrži lokaciju.
    flat.forEach((p) => {
      expect(p.tableName).toBe('gup_namjena');
      expect(p.containsSearchedLocation).toBe(true);
    });
    expect(flat.map((p) => p.columnValues[0])).toEqual(['A', 'B']);
  });

  it('grupa bez poligona ostaje ako nosi napomenu', () => {
    // „Lokacija NIJE u zoni poplave" je nalaz, ne prazan odgovor.
    const flat = flattenPolygonGroups([
      { tableName: 'poplave', locationNote: 'Lokacija nije u zoni poplave.', polygonGenericModel: [] },
    ]);
    expect(flat).toHaveLength(1);
    expect(flat[0].noteOnly).toBe(true);
  });

  it('grupa bez poligona i bez napomene ne ostavlja trag', () => {
    expect(flattenPolygonGroups([{ tableName: 'prazno', polygonGenericModel: [] }])).toEqual([]);
  });

  it('podnosi prazan i nedostajući ulaz', () => {
    expect(flattenPolygonGroups(null)).toEqual([]);
    expect(flattenPolygonGroups([])).toEqual([]);
  });

  it('prenosi `allowMultipleContaining`', () => {
    // Bez toga zgrada koja leži preko dvije namjene dobije samo jednu.
    const [p] = flattenPolygonGroups([planGroup({ allowMultipleContaining: true })]);
    expect(p.allowMultipleContaining).toBe(true);
  });
});

describe('rezultat stvarno prolazi kroz model', () => {
  it('zona koja sadrži lokaciju prolazi', () => {
    const zones = selectPlanZonesUnique(flattenPolygonGroups([planGroup()]));
    expect(zones.map((z) => z.name)).toEqual(['M1 - mješovita namjena']);
    expect(zones[0].status).toBe('Unutar zone');
  });

  it('zona koja je ne sadrži ispada', () => {
    const zones = selectPlanZonesUnique(
      flattenPolygonGroups([planGroup({ containsSearchedLocation: false })])
    );
    // Susjedna zona nije činjenica o adresi. Ovo je isti previd zbog kojeg je
    // vlasnik na karti vidio zgradu u sedam naselja.
    expect(zones).toEqual([]);
  });

  it('sloj koji nije plan ne ulazi u pripadnost', () => {
    const zones = selectPlanZonesUnique(flattenPolygonGroups([planGroup({ tableName: 'trgovine' })]));
    expect(zones).toEqual([]);
  });
});

describe('napomene operatera', () => {
  const META = { 5: { id: 5, userFriendlyName: 'Prostorni plan' } };

  it('uzima napomenu s grupe i imenuje je iz mete', () => {
    const notes = locationNotesFromGroups(META, [
      { categoryId: 5, categoryName: 'Namjena', tableName: 'gup', locationNote: 'Unutar zone M1.' },
    ]);
    expect(notes).toHaveLength(1);
    expect(notes[0].displayName).toBe('Prostorni plan');
    expect(notes[0].note).toBe('Unutar zone M1.');
  });

  it('ista napomena iz točaka i poligona je jedan redak', () => {
    const g = { categoryId: 5, categoryName: 'Namjena', tableName: 'gup', locationNote: 'Unutar zone M1.' };
    // Dvaput isti tekst jedan ispod drugoga kupac čita kao grešku u podacima.
    expect(locationNotesFromGroups(META, [g], [g])).toHaveLength(1);
  });

  it('sloj izvan zbroja se preskače, informativni ne', () => {
    const base = { categoryId: 5, tableName: 't', categoryName: 'C', locationNote: 'Tekst.' };
    expect(locationNotesFromGroups(META, [{ ...base, includeInTotals: false }])).toEqual([]);
    // Informativni sloj POSTOJI zbog napomene — isključiti ga značilo bi
    // izgubiti jedini razlog zbog kojeg je konfiguriran.
    expect(
      locationNotesFromGroups(META, [{ ...base, includeInTotals: false, isInformationOnly: true }])
    ).toHaveLength(1);
  });

  it('`key` se slaže po istom pravilu kao interni put', () => {
    // Po `key`-u izvještaj izbacuje napomene sloja naselja. Drukčiji ključ =
    // kupcu osvane redak kojeg u prodanom dokumentu nema.
    const [n] = locationNotesFromGroups(null, [
      { categoryId: 9, tableName: 'Settlements', categoryName: 'Naselja', locationNote: 'Lokacija pripada naselju X' },
    ]);
    expect(n.key).toBe('Settlements-Naselja-Lokacija pripada naselju X');
  });
});

describe('poligoni kao stavke kategorija (informativni slojevi)', () => {
  /* HTRS96 kvadrat ~200 m sjeverno od LOCATION (458808, 5074597). */
  const LOCATION = { lat: 45.81, lon: 15.97 };
  const square = (dN) => ({
    id: 1,
    columnValues: ['Zona A'],
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [458708, 5074497 + dN], [458908, 5074497 + dN],
        [458908, 5074697 + dN], [458708, 5074697 + dN], [458708, 5074497 + dN],
      ]],
    },
  });

  const infoGroup = (over = {}) => ({
    tableName: 'namjena',
    categoryId: 7,
    categoryName: 'Namjena prostora',
    columnNames: ['Zona'],
    isInformationOnly: true,
    containsSearchedLocation: true,
    polygonGenericModel: [square(0)],
    ...over,
  });

  it('poligon postaje stavka kategorije, s oznakom tipa', () => {
    const byCat = polygonCategoryItems([infoGroup()], LOCATION);
    expect(Object.keys(byCat)).toEqual(['Namjena prostora']);
    const [item] = byCat['Namjena prostora'];
    // `type: 'polygon'` je ono po čemu snimka razlikuje „Sadržaje" (samo točke)
    // od informativnih slojeva (sve). Bez njega bi zone ušle u broj sadržaja.
    expect(item.type).toBe('polygon');
    expect(item.isInformationOnly).toBe(true);
    expect(item.columnValues).toEqual(['Zona A']);
  });

  it('udaljenost je stvarna i raste s odmakom', () => {
    const blizu = polygonCategoryItems([infoGroup()], LOCATION)['Namjena prostora'][0];
    const daleko = polygonCategoryItems(
      [infoGroup({ polygonGenericModel: [square(3000)] })], LOCATION
    )['Namjena prostora'][0];
    expect(daleko.distance).toBeGreaterThan(blizu.distance);
    // Kilometri, ne metri — snimka množi s 1000.
    expect(daleko.distance).toBeGreaterThan(2.5);
    expect(daleko.distance).toBeLessThan(3.5);
  });

  it('poredak unutar kategorije je po udaljenosti', () => {
    const g = infoGroup({ polygonGenericModel: [square(3000), square(0)] });
    const items = polygonCategoryItems([g], LOCATION)['Namjena prostora'];
    // Bez sortiranja bi isti sloj na dva ekrana nabrajao fragmente drukčijim
    // redom — a interni put sortira.
    expect(items[0].distance).toBeLessThan(items[1].distance);
    expect(items[0].isClosest).toBe(true);
    expect(items[1].isClosest).toBe(false);
  });

  it('poligon bez upotrebljivog prstena se preskače', () => {
    const g = infoGroup({ polygonGenericModel: [{ id: 2, columnValues: ['X'] }, square(0)] });
    expect(polygonCategoryItems([g], LOCATION)['Namjena prostora']).toHaveLength(1);
  });

  it('bez lokacije se i dalje vraćaju stavke, samo bez udaljenosti', () => {
    // Sloj postoji i bez izračunate udaljenosti; izostaviti ga značilo bi
    // izgubiti napomenu operatera zbog nečega što se ni ne prikazuje.
    const items = polygonCategoryItems([infoGroup()], null)['Namjena prostora'];
    expect(items).toHaveLength(1);
    expect(items[0].distance).toBe(0);
  });

  it('grupa bez imena kategorije nema kamo', () => {
    expect(polygonCategoryItems([{ polygonGenericModel: [square(0)] }], LOCATION)).toEqual({});
  });

  it('geometrija se NE prenosi u stavku', () => {
    const [item] = polygonCategoryItems([infoGroup()], LOCATION)['Namjena prostora'];
    // Prsten je poslužio za težište i odbačen — stotine vrhova po sloju su
    // trošak koji mobitel plati, a model ih ne čita.
    expect(item.geometry).toBeUndefined();
    expect(item.coordinates).toBeUndefined();
  });
});

describe('udio tlocrta u zoni (overlapRatio)', () => {
  const LOCATION = { lat: 45.81, lon: 15.97 };
  const withRatio = (ratio) => ({
    tableName: 'namjena',
    categoryId: 7,
    categoryName: 'Namjena prostora',
    containsSearchedLocation: true,
    polygonGenericModel: [{
      id: 1,
      columnValues: ['M1'],
      overlapRatio: ratio,
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [458708, 5074497], [458908, 5074497],
          [458908, 5074697], [458708, 5074697], [458708, 5074497],
        ]],
      },
    }],
  });

  it('omjer prolazi kroz oba prijevoda oblika', () => {
    // O njemu ovisi izbor zone s najvećim preklapanjem i rečenica s postocima;
    // da ispadne u prijevodu, cijeli lanac tiho dobije `null` kao i prije.
    expect(flattenPolygonGroups([withRatio(0.6)])[0].overlapRatio).toBe(0.6);
    expect(polygonCategoryItems([withRatio(0.6)], LOCATION)['Namjena prostora'][0].overlapRatio)
      .toBe(0.6);
  });

  it('bez omjera ostaje null, ne nula', () => {
    // Nula bi značila „ništa se ne preklapa"; null znači „tlocrt nije poslan".
    expect(flattenPolygonGroups([withRatio(undefined)])[0].overlapRatio).toBeNull();
  });
});
