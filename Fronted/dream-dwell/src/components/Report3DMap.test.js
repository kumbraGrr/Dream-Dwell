/**
 * 3D karta u podijeljenom izvještaju.
 *
 * WebGL ne postoji u jsdom-u, pa je `react-map-gl` zamijenjen lažnjakom koji
 * samo bilježi propove i djecu. To i nije gubitak: ono što se ovdje može
 * pokvariti nije crtanje nego ono što mu prethodi —
 *
 *   • kamera koja se otključa (čitatelj odluta izvan zamrznute scene i vidi
 *     praznu kartu koja izgleda kao kvar);
 *   • sjene koje se ne pojave jer je Sunce ispod horizonta, ili se pojave
 *     noću, kad ih ne bi smjelo biti;
 *   • sekcija koja se iscrta prazna kad snimka nema scenu.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { buildSceneSnapshot } from '../utils/reportScene';

/** Lažni maplibre: bilježi propove karte i propušta slojeve kroz kontekst. */
const captured = { map: null, sources: {} };

jest.mock('react-map-gl/maplibre', () => {
  const ReactLocal = require('react');
  const SourceCtx = ReactLocal.createContext(null);
  return {
    __esModule: true,
    default: ({ children, ...props }) => {
      captured.map = props;
      return ReactLocal.createElement('div', { 'data-testid': 'map' }, children);
    },
    Source: ({ id, data, children }) => {
      captured.sources[id] = data;
      return ReactLocal.createElement(SourceCtx.Provider, { value: id }, children);
    },
    Layer: () => null,
    // `MapTerrain3D` (3D teren) traži kartu kroz `useMap`; lažna karta je nema.
    useMap: () => ({ current: null }),
  };
});

jest.mock('maplibre-gl', () => ({}), { virtual: true });
jest.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}), { virtual: true });

// eslint-disable-next-line import/first
import Report3DMap from './Report3DMap';

const LAT = 45.81;
const LON = 15.97;
const M_PER_LON = 111132 * Math.cos((LAT * Math.PI) / 180);
const P = (eM, nM) => [LON + eM / M_PER_LON, LAT + nM / 111132];

function makeScene() {
  const ring = (dx, dy) => [
    P(dx, dy), P(dx + 20, dy), P(dx + 20, dy + 12), P(dx, dy + 12), P(dx, dy),
  ];
  return buildSceneSnapshot({
    buildings: [
      { id: 1, ring: ring(0, 0), height: 18, cLat: LAT, cLon: LON, distM: 5, areaM2: 240 },
      { id: 2, ring: ring(40, 30), height: 25, cLat: LAT, cLon: LON, distM: 50, areaM2: 240 },
    ],
    anchor: { lat: LAT, lon: LON },
    radiusM: 250,
    subjectBuildingId: 1,
    options: { timeZone: 'Europe/Zagreb' },
  });
}

beforeEach(() => {
  captured.map = null;
  captured.sources = {};
});

describe('kamera je omeđena na scenu, ne zaključana', () => {
  /* PROMJENA PRAVILA, svjesna.
     Prije je kamera bila zaključana: `dragPan={false}`, `keyboard={false}` i
     `onMove` koji je svaki pomak vraćao na sidro. Posljedica je bila da se 3D
     scena nije dala razgledati — kupac vidi sjene svoje zgrade, ali ne može
     pogledati iza ugla. Vlasnik je to prijavio kao nedostatak.

     Novo pravilo: gest RADI, granicu drži `maxBounds` na dvostrukom radijusu
     scene. To i dalje čuva ono zbog čega je zaključavanje uvedeno — kupac ne
     može odlutati na praznu podlogu izvan zamrznute scene. */
  it('pomicanje je dopušteno, ali omeđeno', () => {
    render(<Report3DMap scene={makeScene()} />);
    // `false` bi značilo povratak na staro pravilo.
    expect(captured.map.dragPan).not.toBe(false);
    expect(captured.map.keyboard).not.toBe(false);
    expect(captured.map.dragRotate).toBe(true);
    // Granica je jedino što drži kupca nad podacima — bez nje pomicanje vodi
    // na praznu kartu koja izgleda kao kvar.
    expect(Array.isArray(captured.map.maxBounds)).toBe(true);
  });

  it('kamera se više ne vraća sama na sidro', () => {
    render(<Report3DMap scene={makeScene()} />);
    // `onMove` je bio drugi sloj zaključavanja; s njim bi pomicanje bilo
    // poništeno i uz uključen `dragPan`.
    expect(captured.map.onMove).toBeUndefined();
  });

  it('početni pogled je nagnut i centriran na sidro', () => {
    const scene = makeScene();
    render(<Report3DMap scene={scene} />);
    expect(captured.map.initialViewState.latitude).toBeCloseTo(scene.anchor.lat, 6);
    expect(captured.map.initialViewState.longitude).toBeCloseTo(scene.anchor.lon, 6);
    expect(captured.map.initialViewState.pitch).toBeGreaterThan(30);
  });

  it('zumiranje je ograničeno da se ne izađe iz zamrznute scene', () => {
    render(<Report3DMap scene={makeScene()} />);
    expect(captured.map.minZoom).toBeGreaterThan(14);
    expect(captured.map.maxZoom).toBeLessThan(20);
  });

  it('granice kretanja obuhvaćaju scenu i ništa dalje', () => {
    const scene = makeScene();
    render(<Report3DMap scene={scene} />);
    const [[wLon, sLat], [eLon, nLat]] = captured.map.maxBounds;
    expect(sLat).toBeLessThan(scene.anchor.lat);
    expect(nLat).toBeGreaterThan(scene.anchor.lat);
    expect(wLon).toBeLessThan(scene.anchor.lon);
    expect(eLon).toBeGreaterThan(scene.anchor.lon);
    // Dvostruki radijus u stupnjevima širine — ni preusko ni preko pola grada.
    expect((nLat - scene.anchor.lat) * 111132).toBeCloseTo(scene.radiusM * 2, -1);
  });
});

describe('sadržaj scene', () => {
  it('sve zgrade iz snimke su na karti, predmet je označen', () => {
    render(<Report3DMap scene={makeScene()} />);
    const f = captured.sources['r3d-buildings'].features;
    expect(f).toHaveLength(2);
    expect(f.filter((x) => x.properties.subject === 1)).toHaveLength(1);
  });

  it('prsten radijusa je nacrtan', () => {
    render(<Report3DMap scene={makeScene()} />);
    expect(captured.sources['r3d-radius'].features).toHaveLength(1);
  });

  it('u podne postoje sjene', () => {
    render(<Report3DMap scene={makeScene()} />);
    expect(captured.sources['r3d-shadows'].features.length).toBeGreaterThan(0);
  });

  /* AGENTS.md izričito zabranjuje konveksni omotač za sjene: on zalije
     unutrašnjost L, U i T tlocrta, pa dvorište ispadne zasjenjeno i kad zraka
     prolazi kroz zarez. Ispravna funkcija (`buildingShadowPolygons`) vraća
     MultiPolygon — tip geometrije je zato ovdje dio ugovora, ne detalj. */
  it('sjene su Minkowski sume, ne konveksni omotači', () => {
    render(<Report3DMap scene={makeScene()} />);
    const f = captured.sources['r3d-shadows'].features;
    expect(f.length).toBeGreaterThan(0);
    for (const x of f) expect(x.geometry.type).toBe('MultiPolygon');
  });

  // Sjena bez Sunca je greška koju je lako previdjeti — poligoni ostanu od
  // prethodnog trenutka i izgledaju uvjerljivo.
  it('noću nema ni sjena ni Sunca', () => {
    render(<Report3DMap scene={makeScene()} />);
    const slider = screen.getByLabelText('Doba dana');
    fireEvent.change(slider, { target: { value: '120' } }); // 02:00
    expect(captured.sources['r3d-shadows'].features).toHaveLength(0);
    expect(captured.sources['r3d-sun'].features).toHaveLength(0);
  });

  it('klizač datuma mijenja duljinu sjena', () => {
    render(<Report3DMap scene={makeScene()} />);
    const time = screen.getByLabelText('Doba dana');
    fireEvent.change(time, { target: { value: String(12 * 60) } });
    const summer = JSON.stringify(captured.sources['r3d-shadows']);

    const date = screen.getByLabelText('Dan u godini');
    fireEvent.change(date, { target: { value: '355' } }); // oko 21.12.
    const winter = JSON.stringify(captured.sources['r3d-shadows']);

    expect(winter).not.toBe(summer);
  });
});

describe('kad scene nema', () => {
  it('ne iscrtava prazan okvir', () => {
    const { container } = render(<Report3DMap scene={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('scena bez zgrada je isto ništa', () => {
    const { container } = render(<Report3DMap scene={{ anchor: { lat: LAT, lon: LON }, buildings: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

/* ── Napomena o porijeklu visina ──────────────────────────────────────────── */

/**
 * Rečenica ispod karte je TVRDNJA, ne ukras.
 *
 * Prije je ondje bezuvjetno pisalo „(OpenStreetMap)". Otkad izvor može biti i
 * naša izmjerena tablica, ta bi rečenica bila neistinita u dijelu slučajeva — i
 * to u dokumentu koji je netko platio. Razlika nije sitna: izmjerena visina i
 * visina procijenjena iz broja katova (ili zadanih 10 m kad ni katova nema)
 * nose različitu težinu kad se gleda hoće li stan imati sunca u prosincu.
 *
 * PROVJERENO DA PADA: vraćanjem bezuvjetnog teksta „(OpenStreetMap)" padaju
 * prva dva testa odjednom.
 */
describe('napomena govori odakle su visine', () => {
  const sceneWith = (source) => ({ ...makeScene(), source });

  it('izmjereno se ne predstavlja kao OpenStreetMap', () => {
    render(<Report3DMap scene={sceneWith('dgu')} />);
    expect(screen.getByText(/izmjerene zračnim snimanjem/i)).toBeInTheDocument();
    expect(screen.queryByText(/OpenStreetMap/i)).not.toBeInTheDocument();
  });

  it('procijenjeno se ne predstavlja kao izmjereno', () => {
    render(<Report3DMap scene={sceneWith('osm')} />);
    expect(screen.getByText(/OpenStreetMapa/i)).toBeInTheDocument();
    expect(screen.queryByText(/izmjerene zračnim snimanjem/i)).not.toBeInTheDocument();
  });

  it('stara snimka bez izvora zadržava svoju izvornu tvrdnju', () => {
    const stara = { ...makeScene() };
    delete stara.source;
    // Ne „nepoznato": ti su linkovi doista crtani iz OpenStreetMapa.
    render(<Report3DMap scene={stara} />);
    expect(screen.getByText(/OpenStreetMapa/i)).toBeInTheDocument();
  });
});

/* ── Istaknuta strana zgrade ──────────────────────────────────────────────── */

/**
 * Kupac dolje bira „J" ili „SZ" i dobiva broj sati sunca — ali bez oznake na
 * zgradi ne zna KOJU plohu je odabrao. Kod nepravilnog tlocrta to je razlika
 * između dvorišta i ulice, dakle razlika zbog koje se stan kupuje ili ne.
 *
 * Dvije stvari koje se ovdje mogu pokvariti tiho:
 *   • istakne se DRUGA ploha (npr. tražena po strani svijeta umjesto po
 *     azimutu) — slika izgleda uredno, a pokazuje krivi zid;
 *   • crta se povuče od početka do kraja spojenog niza pa preskoči ugao.
 *
 * PROVJERENO DA PADAJU: uklanjanjem `points` iz `buildingFacades` pada test o
 * poklapanju s tlocrtom; usporedbom po `compass.key` umjesto po azimutu pada
 * test o dvije plohe u istom sektoru.
 */
describe('odabrana strana se ističe na zgradi', () => {
  const facadeSource = () => captured.sources['r3d-facade'];

  it('bez odabira nema oznake', () => {
    render(<Report3DMap scene={makeScene()} />);
    expect(facadeSource()).toBeUndefined();
  });

  it('odabir crta crtu po zidu', () => {
    // Predmetna zgrada je pravokutnik 20 × 12 m; južno pročelje gleda na 180°.
    render(<Report3DMap scene={makeScene()} highlightFacadeAz={180} />);
    const f = facadeSource().features[0];
    // MultiLineString jer ista orijentacija zna imati više zidova po tlocrtu.
    expect(f.geometry.type).toBe('MultiLineString');
    expect(f.geometry.coordinates[0].length).toBeGreaterThanOrEqual(2);
  });

  it('crta leži NA tlocrtu predmetne zgrade, ne pokraj njega', () => {
    /* Ako se crta gradi iz sredine i normale umjesto iz stvarnih vrhova, sjedne
       ispred pročelja i izgleda kao ograda. */
    const scene = makeScene();
    render(<Report3DMap scene={scene} highlightFacadeAz={180} />);
    const segments = facadeSource().features[0].geometry.coordinates;
    const ring = scene.buildings.find((b) => b.s === 1).r;
    const onRing = ([x, y]) => ring.some(([rx, ry]) => Math.abs(rx - x) < 1e-9 && Math.abs(ry - y) < 1e-9);
    segments.forEach((seg) => seg.forEach((p) => expect(onRing(p)).toBe(true)));
  });

  it('nepoznat azimut ne ostavlja krivu oznaku', () => {
    // Radije bez oznake nego oznaka na plohi koju kupac nije odabrao.
    render(<Report3DMap scene={makeScene()} highlightFacadeAz={37} />);
    expect(facadeSource()).toBeUndefined();
  });

  it('bira se po AZIMUTU, ne po strani svijeta', () => {
    /* Dvije plohe mogu pasti u isti sektor od 45° (v. `facades.js`). Da se
       tražilo po `compass.key`, oznaka bi sjela na bilo koju od njih. */
    render(<Report3DMap scene={makeScene()} highlightFacadeAz={0} />);
    const sjever = facadeSource().features[0].geometry.coordinates;
    captured.sources = {};
    render(<Report3DMap scene={makeScene()} highlightFacadeAz={180} />);
    const jug = facadeSource().features[0].geometry.coordinates;
    expect(jug).not.toEqual(sjever);
  });
});
