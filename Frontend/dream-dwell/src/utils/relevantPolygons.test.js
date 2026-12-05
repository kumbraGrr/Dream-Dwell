/**
 * Relevantnost podloga (PLAN-analiza-v3, BLOK B).
 *
 * Ovi testovi čuvaju JEDNU definiciju „koja je podloga važna" za kartu i
 * izvještaj. Povod: referentni izvještaj stavio je jednu zgradu u 7 naselja i
 * dugačak popis planskih zona — prostorno nemoguće — i time uništio povjerenje
 * u svaku drugu brojku u dokumentu. Kupac koji vidi sedam zona preko svoje
 * zgrade ne pomisli „prikaz je nespretan" nego „ovi ne znaju što rade".
 *
 * Pravila se ne izmišljaju ovdje: naselje točno jedno, namjene više samo uz
 * AllowMultipleContaining, planovi po tablici, dalje od 0.5 km ispadaju.
 *
 * Svi su trokuti/kvadrati građeni kroz istu proj4 pretvorbu koju koristi
 * produkcija — ručno prepisane HTRS96 koordinate u testu bile bi drugi izvor
 * istine o projekciji.
 */

import proj4 from 'proj4';
import {
  selectRelevantPolygonGroups,
  selectPlanZonesUnique,
  polygonRelationLabel,
  ZONE_NEARBY_MAX_KM,
} from './relevantPolygons';
import { HTRS96 } from './htrs96';

const LOCATION = { lat: 45.81, lon: 15.97 };

/** Kvadrat u HTRS96 (oblik `get-polygons` geometrije) oko dane WGS84 točke. */
function htrsSquare(lon, lat, halfDeg) {
  const corners = [
    [lon - halfDeg, lat - halfDeg],
    [lon + halfDeg, lat - halfDeg],
    [lon + halfDeg, lat + halfDeg],
    [lon - halfDeg, lat + halfDeg],
  ];
  const ring = corners.map(([lo, la]) => proj4('EPSG:4326', HTRS96, [lo, la]));
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
}

const polygon = (lon, lat, halfDeg, columnValues) => ({
  columnValues: columnValues || [],
  geometry: htrsSquare(lon, lat, halfDeg),
});

describe('naselja — točka je u točno JEDNOM naselju', () => {
  // Tri preklapajuća naselja, sva tri sadrže lokaciju. Bez sažimanja karta
  // crta sva tri i tvrdi prostornu nemogućnost.
  const groups = [{
    tableName: 'settlements',
    categoryName: 'Naselja',
    polygonGenericModel: [
      polygon(LOCATION.lon, LOCATION.lat, 0.004, ['Vrapče']),
      polygon(LOCATION.lon, LOCATION.lat, 0.003, ['Črnomerec']),
      polygon(LOCATION.lon, LOCATION.lat, 0.002, ['Medveščak']),
    ],
  }];

  it('tri preklapajuća naselja daju jedno', () => {
    const res = selectRelevantPolygonGroups({ polygonGroups: groups, location: LOCATION });
    expect(res.containing).toHaveLength(1);
    expect(res.nearby).toHaveLength(0);
  });

  it('adresa bira ime: naselje iz adrese pobjeđuje prvi u odgovoru', () => {
    const res = selectRelevantPolygonGroups({
      polygonGroups: groups,
      location: LOCATION,
      addressSettlement: 'Črnomerec',
    });
    expect(res.containing).toHaveLength(1);
    expect(res.containing[0].name).toBe('Črnomerec');
  });

  it('naziv nosi vrijednost iz sloja, ne ime tablice', () => {
    const res = selectRelevantPolygonGroups({ polygonGroups: groups, location: LOCATION });
    expect(res.containing[0].name).not.toBe('settlements');
    expect(['Vrapče', 'Črnomerec', 'Medveščak']).toContain(res.containing[0].name);
  });
});

describe('namjene — više samo uz AllowMultipleContaining', () => {
  // Namjenska tablica („koristenje_povrsina") po heuristici `resolveLayerKind`
  // vodi se kao landuse i bez zastavice — to je pravilo izvještaja i ovdje ga
  // se ne redefinira. Zastavica se testira na tablici koja NIJE namjenska:
  // bez nje se dvije sadržavajuće zone sažimaju u jednu, s njom ostaju obje.
  const twoContaining = [{
    tableName: 'rizicna_podrucja',
    categoryName: 'Zone',
    polygonGenericModel: [
      polygon(LOCATION.lon, LOCATION.lat, 0.003, ['Stambena']),
      polygon(LOCATION.lon, LOCATION.lat, 0.002, ['Poslovna']),
    ],
  }];

  it('bez zastavice se dvije sadržavajuće zone sažimaju u jednu', () => {
    const res = selectRelevantPolygonGroups({ polygonGroups: twoContaining, location: LOCATION });
    expect(res.containing).toHaveLength(1);
  });

  it('uz AllowMultipleContaining ostaju obje — tlocrt smije premoštivati', () => {
    const res = selectRelevantPolygonGroups({
      polygonGroups: [{ ...twoContaining[0], allowMultipleContaining: true }],
      location: LOCATION,
    });
    expect(res.containing).toHaveLength(2);
    expect(res.containing.map((p) => p.name).sort()).toEqual(['Poslovna', 'Stambena']);
  });
});

describe('udaljenost — kontekst ili ništa', () => {
  it('poligon na 2 km se NE crta', () => {
    // ~2 km istočno: 2 km / (111.32 km/° × cos 45.81°) ≈ 0.0258°
    const far = polygon(LOCATION.lon + 0.0258, LOCATION.lat, 0.004, ['Daleka zona']);
    const res = selectRelevantPolygonGroups({
      polygonGroups: [{ tableName: 'park_suma', categoryName: 'Park-šuma', polygonGenericModel: [far] }],
      location: LOCATION,
    });
    expect(res.containing).toHaveLength(0);
    expect(res.nearby).toHaveLength(0);
  });

  it('najbliži poligon unutar 0.5 km je kontekst (nearby), s udaljenosti', () => {
    // ~200 m istočno
    const near = polygon(LOCATION.lon + 0.0026, LOCATION.lat, 0.002, ['Bliska zona']);
    const res = selectRelevantPolygonGroups({
      polygonGroups: [{ tableName: 'park_suma', categoryName: 'Park-šuma', polygonGenericModel: [near] }],
      location: LOCATION,
    });
    expect(res.containing).toHaveLength(0);
    expect(res.nearby).toHaveLength(1);
    expect(res.nearby[0].name).toBe('Bliska zona');
    // Granica konteksta je konstanta koju dijeli izvještaj.
    expect(res.nearby[0].distanceKm).toBeLessThanOrEqual(ZONE_NEARBY_MAX_KM);
    expect(res.nearby[0].distanceKm).toBeGreaterThan(0);
  });

  it('kad lokaciju sadrži jedan poligon, ostali iz sloja ne dolaze kao kontekst', () => {
    const groups = [{
      tableName: 'park_suma',
      categoryName: 'Park-šuma',
      polygonGenericModel: [
        polygon(LOCATION.lon, LOCATION.lat, 0.003, ['Park u kojem je adresa']),
        polygon(LOCATION.lon + 0.0026, LOCATION.lat, 0.002, ['Drugi park 200 m dalje']),
      ],
    }];
    const res = selectRelevantPolygonGroups({ polygonGroups: groups, location: LOCATION });
    // Činjenica o adresi je JEDAN park; drugi bi ponovno napravio „zgrada u
    // dva parka".
    expect(res.containing).toHaveLength(1);
    expect(res.nearby).toHaveLength(0);
  });
});

describe('planske zone — sažimanje po tablici (razini plana)', () => {
  it('dvije konfiguracije iste tablice daju JEDNU zonu', () => {
    const groups = [
      {
        tableName: 'urbanisticki_plan_uu',
        categoryName: 'Plan',
        polygonGenericModel: [polygon(LOCATION.lon, LOCATION.lat, 0.003, ['Stambena zona'])],
      },
      {
        tableName: 'urbanisticki_plan_uu',
        categoryName: 'Plan',
        polygonGenericModel: [polygon(LOCATION.lon, LOCATION.lat, 0.0025, ['Drugačiji naziv iz iste tablice'])],
      },
    ];
    const res = selectRelevantPolygonGroups({ polygonGroups: groups, location: LOCATION });
    expect(res.containing).toHaveLength(1);
  });
});

describe('selectPlanZonesUnique — isto pravilo za izvještaj', () => {
  it('zadržava samo sadržavajuće, po jednoj zoni po tablici', () => {
    const flat = [
      { tableName: 'prostorni_plan_2031', containsSearchedLocation: true, columnValues: ['Zona A'], includeInTotals: true },
      { tableName: 'prostorni_plan_2031', containsSearchedLocation: true, columnValues: ['Zona B'], includeInTotals: true },
      { tableName: 'prostorni_plan_2031', containsSearchedLocation: false, columnValues: ['Zona C'], includeInTotals: true },
    ];
    const zones = selectPlanZonesUnique(flat);
    expect(zones).toHaveLength(1);
    expect(zones[0].status).toBe('Unutar zone');
  });
});

describe('odnos prema lokaciji, riječima', () => {
  it('unutra / udaljenost u metrima', () => {
    expect(polygonRelationLabel({ contains: true })).toBe('lokacija je unutar');
    expect(polygonRelationLabel({ distanceKm: 0 })).toBe('lokacija je unutar');
    expect(polygonRelationLabel({ distanceKm: 0.1523 })).toBe('150 m');
    expect(polygonRelationLabel({ distanceKm: null })).toBe('');
  });
});

describe('obrana', () => {
  it('bez lokacije nema ničega — karta bez ishodišta ne bira podloge', () => {
    const res = selectRelevantPolygonGroups({
      polygonGroups: [{ tableName: 'settlements', polygonGenericModel: [polygon(0, 0, 1, ['X'])] }],
      location: null,
    });
    expect(res.containing).toHaveLength(0);
    expect(res.nearby).toHaveLength(0);
  });

  it('poligon s neispravnom geometrijom se preskače, ne ruši ostale', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const res = selectRelevantPolygonGroups({
      polygonGroups: [{
        tableName: 'settlements',
        categoryName: 'Naselja',
        polygonGenericModel: [
          { columnValues: ['Pokvareno'], geometry: { type: 'Polygon', coordinates: [[[1, 2], [3, 4]]] } },
          polygon(LOCATION.lon, LOCATION.lat, 0.003, ['Dobro']),
        ],
      }],
      location: LOCATION,
    });
    expect(res.containing).toHaveLength(1);
    expect(res.containing[0].name).toBe('Dobro');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
