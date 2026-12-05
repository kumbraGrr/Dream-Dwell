/**
 * Karta na kupčevoj stranici je za GLEDANJE.
 *
 * Pravilo se lako izgubi: netko doda `onClick` koji bira lokaciju, ili proslijedi
 * kartu kroz komponentu internog alata, i kupčeva stranica odjednom ima kontrolu
 * koja mijenja podatke. Nijedan prevodilac to ne hvata, a na ekranu izgleda kao
 * poboljšanje. Zato test gleda ŠTO JE PROSLIJEĐENO karti, ne kako izgleda.
 *
 * `react-map-gl` se ovdje zamjenjuje lažnim komponentama koje samo zapišu svoje
 * propse — pravi maplibre traži WebGL, kojeg u jsdom-u nema, a ni ne zanima nas
 * crtanje nego ugovor.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
// Izravni poziv handlera (oblačići) traži `act` da se DOM presloži prije
// asercije; `fireEvent` to radi sam, ali ovdje nema elementa za klik.
// eslint-disable-next-line import/first
import { act } from 'react-dom/test-utils';

/** Zabilježeni propsi zadnje montirane karte i slojeva. */
const captured = { map: null, layers: [], sources: [], markers: 0, contours: [], fullscreen: null };
/** Propsi zadnjeg oblačića — smještaj se ne vidi u tekstu, a mijenja se
 *  najlakše od svega (jedan atribut) pa ga čuva zaseban test. */
const capturedPopup = {};

jest.mock('react-map-gl/maplibre', () => ({
  __esModule: true,
  default: ({ children, ...props }) => {
    captured.map = props;
    return <div data-testid="map">{children}</div>;
  },
  Marker: ({ children }) => { captured.markers += 1; return <div data-testid="marker">{children}</div>; },
  Popup: ({ children, ...props }) => {
    Object.assign(capturedPopup, props);
    return <div data-testid="popup">{children}</div>;
  },
  Source: ({ children, ...props }) => { captured.sources.push(props); return <div>{children}</div>; },
  Layer: (props) => { captured.layers.push(props); return null; },
  /* Kontrole za gledanje. Bez njih u lažnom modulu React dobije `undefined` kao
     tip elementa i cijeli render pukne — pa se ova tri imena moraju držati
     usklađena s uvozom u komponenti. */
  NavigationControl: () => <div data-testid="ctl-nav" />,
  ScaleControl: () => <div data-testid="ctl-scale" />,
  FullscreenControl: (props) => { captured.fullscreen = props; return <div data-testid="ctl-fullscreen" />; },
  // `MapTerrain3D` (3D teren) traži kartu kroz `useMap`; lažna karta je nema.
  useMap: () => ({ current: null }),
}));

jest.mock('maplibre-gl', () => ({ __esModule: true, default: {} }));

jest.mock('../map/ContourLayer', () => ({
  __esModule: true,
  default: (props) => { captured.contours.push(props.contourData); return null; },
}));

// eslint-disable-next-line import/first
import ReadOnlyMap from './ReadOnlyMap';
/* Tablica „Javni prijevoz u blizini" imenuje stajališta OVIM izborom; test
   asimetrije uspoređuje kartu s njim, a ne s prepisanim očekivanjem. */
// eslint-disable-next-line import/first
import { selectTransitStops } from '../../utils/transitStops';
/* Konfiguracija izvora visina — test uspoređuje s NJOM, ne s prepisanim URL-om:
   prepisan URL bi prošao i kad bi komponenta i dalje imala vlastitu konstantu. */
// eslint-disable-next-line import/first
import { TERRAIN_TILES_URL, TERRAIN_ENCODING, TERRAIN_MAXZOOM } from '../../config/terrainConfig';

const LOCATION = { lat: 45.81, lon: 15.97 };

/* Dvije kategorije, jedna s dvije točke — dovoljno za sloj i legendu.

   Koordinate su u HTRS96 (kao i sve što stiže s backenda), blizu LOCATION
   (458808, 5074597). Prva verzija je ovdje imala WGS84 brojeve (15.97, 45.81);
   `pointGeometryToWgs84` ih je uredno reprojicirao KAO METRE i točke su
   završile kod ekvatora. Brojanje značajki to nije primijetilo — primijetio je
   tek test granica kretanja, kad je okvir ispao širok četiri stupnja. */
const POINT_GROUPS = [
  {
    categoryId: 1,
    categoryName: 'Škole',
    pointGenericModel: [
      { geometry: { type: 'Point', coordinates: [458900, 5074700] } },
      { geometry: { type: 'Point', coordinates: [459000, 5074800] } },
    ],
  },
  {
    categoryId: 2,
    categoryName: 'Parkovi',
    pointGenericModel: [{ geometry: { type: 'Point', coordinates: [458700, 5074500] } }],
  },
];

/* Poligoni u HTRS96 oko LOCATION (u HTRS96: 458808, 5074597).
   TRI slučaja, jer ih pravilo relevantnosti razlikuje:
     SADRŽI  — kvadrat oko same lokacije,
     BLIZU   — ~0,42–0,71 km, dakle unutar ZONE_NEARBY_MAX_KM (0,5) po najbližem rubu,
     DALEKO  — ~4,2 km, mora ispasti. */
const POLYGON_CONTAINING = {
  categoryId: 7,
  categoryName: 'Park-šuma',
  color: '#22c55e',
  polygonGenericModel: [{
    geometry: {
      type: 'Polygon',
      coordinates: [[[458608, 5074397], [459008, 5074397], [459008, 5074797], [458608, 5074797], [458608, 5074397]]],
    },
    // `ColumnValues` je s backenda `List<string>` — ravan niz nizova, ne objekti.
    columnValues: ['Park-šuma'],
  }],
};

const POLYGON_NEARBY = {
  categoryId: 8,
  categoryName: 'Područje ugroženo bukom',
  polygonGenericModel: [{
    geometry: {
      type: 'Polygon',
      coordinates: [[[459108, 5074897], [459308, 5074897], [459308, 5075097], [459108, 5075097], [459108, 5074897]]],
    },
  }],
};

const POLYGON_FAR = {
  categoryId: 9,
  categoryName: 'Nebitna zona',
  polygonGenericModel: [{
    geometry: {
      type: 'Polygon',
      coordinates: [[[461808, 5077597], [462008, 5077597], [462008, 5077797], [461808, 5077597]]],
    },
  }],
};

/* Sloj čije se IME razlikuje od imena zone — jedini slučaj u kojem oblačić
   smije ispisati oba retka („Črnomerec" / „Gradske četvrti").
   `POLYGON_CONTAINING` namjerno ima oba jednaka i pokriva obrnuti slučaj. */
const POLYGON_NAMED_LAYER = {
  categoryId: 12,
  categoryName: 'Gradske četvrti',
  polygonGenericModel: [{
    geometry: {
      type: 'Polygon',
      coordinates: [[[458608, 5074397], [459008, 5074397], [459008, 5074797], [458608, 5074797], [458608, 5074397]]],
    },
    columnValues: ['Črnomerec'],
  }],
};

const POLYGON_GROUPS = [POLYGON_CONTAINING, POLYGON_NEARBY, POLYGON_FAR];

const CONTOURS = [
  { type: 'pedestrian', timeMinutes: 15, coordinates: [[15.96, 45.80], [15.98, 45.80], [15.98, 45.82], [15.96, 45.80]] },
];

/* TRI pojasa istog načina — za prekidače po pojasu. Zajednički `CONTOURS` je
   namjerno ostavljen s jednim: po njemu vise testovi granica kretanja i
   početnog kadra, a mijenjanje broja pojaseva ondje pomaknulo bi okvir. */
const CONTOURS_BANDS = [
  { type: 'pedestrian', timeMinutes: 5, coordinates: [[15.968, 45.808], [15.972, 45.808], [15.972, 45.812], [15.968, 45.808]] },
  { type: 'pedestrian', timeMinutes: 10, coordinates: [[15.965, 45.805], [15.975, 45.805], [15.975, 45.815], [15.965, 45.805]] },
  { type: 'pedestrian', timeMinutes: 15, coordinates: [[15.96, 45.80], [15.98, 45.80], [15.98, 45.82], [15.96, 45.80]] },
];

beforeEach(() => {
  captured.map = null;
  captured.layers = [];
  captured.sources = [];
  captured.markers = 0;
  captured.contours = [];
  captured.fullscreen = null;
  // Propsi oblačića se BRIŠU, ne prepisuju: `Object.assign` bi inače pustio
  // `anchor` iz prethodnog testa da tvrdi da ga i ovaj render ima.
  Object.keys(capturedPopup).forEach((k) => delete capturedPopup[k]);
});

describe('karta ne nudi nijednu kontrolu koja mijenja podatke', () => {
  it('karti se ne predaje nijedan handler osim gledanja', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS} />);

    const handlers = Object.keys(captured.map).filter((k) => /^on[A-Z]/.test(k));
    /* `onLoad` namješta kadar, `onClick` otvara naziv sadržaja, `onError`
       zabilježi pad vanjskog izvora u konzolu — sve troje je GLEDANJE: nijedan
       ništa ne mijenja i ništa ne ostaje kad kupac ode.

       Popis je namjerno iscrpan, ne „sadrži". Svaki novi handler mora ovdje pasti
       i biti izričito propušten — osobito bilo što s „move", „drag" ili
       „dblclick", jer to je oblik kojim bi se biranje lokacije uvuklo na kupčevu
       kartu a da nitko ne primijeti. */
    expect(handlers.sort()).toEqual(['onClick', 'onError', 'onLoad']);
  });

  it('nema poveznica na interni alat ni Manager', () => {
    const { container } = render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    // eslint-disable-next-line testing-library/no-node-access
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });

  it('bez lokacije se ne crta ništa — karta bez ishodišta nije karta', () => {
    const { container } = render(<ReadOnlyMap location={null} pointGroups={POINT_GROUPS} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('sadržaji i doseg', () => {
  it('sve točke idu u JEDAN sloj, ne u marker po točki', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);

    const poiSource = captured.sources.find((s) => s.id === 'ro-poi-src');
    expect(poiSource.data.features).toHaveLength(3);
    // Marker je samo analizirana lokacija. Marker po točki zaledi mobitel na
    // kategoriji s nekoliko stotina sadržaja.
    expect(captured.markers).toBe(1);
  });

  it('kategorija zadržava istu boju bez obzira na redoslijed u odgovoru', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const first = captured.sources.find((s) => s.id === 'ro-poi-src').data.features
      .map((f) => f.properties.color);

    captured.sources = [];
    render(<ReadOnlyMap location={LOCATION} pointGroups={[...POINT_GROUPS].reverse()} />);
    const reversed = captured.sources.find((s) => s.id === 'ro-poi-src').data.features
      .map((f) => f.properties.color);

    // Boja se bira po `categoryId`, ne po indeksu — inače ista adresa dvaput
    // otvorena daje drugu boju istoj kategoriji i legenda prestaje značiti.
    expect(new Set(first)).toEqual(new Set(reversed));
  });

  it('popis slojeva nabraja kategorije s brojem sadržaja', () => {
    /* Broj se prije ispisivao u zagradama unutar retka („Škole (2)"); u popisu
       stoji u vlastitom, desno poravnatom stupcu. Promijenjen je SELEKTOR, ne
       tvrdnja: i dalje se traži da uz ime kategorije stoji njezin broj.

       DOKAZ DA PADA: makni `<span className="ro-map-count">` iz retka. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.getByText('Škole')).toBeInTheDocument();

    const row = screen.getByRole('button', { name: /Škole/ });
    expect(row.querySelector('.ro-map-count')).toHaveTextContent('2');
  });

  it('izokrone se crtaju kad su plaćene', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS} showContours />);
    expect(captured.contours).toHaveLength(1);
    // ContourLayer traži identitet; bez njega se sloj ne bi ni pojavio.
    expect(captured.contours[0].sourceId).toBeTruthy();
  });

  it('bez prava na izokrone karta ostaje, pojasevi nestaju', () => {
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS} showContours={false} />
    );
    expect(captured.contours).toHaveLength(0);
    // Karta je zasebna stavka ponude i mora preživjeti gašenje izokrona.
    expect(screen.getByTestId('map')).toBeInTheDocument();
  });

  it('nepravilan prsten se preskače umjesto da sruši sloj', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        contours={[{ type: 'car', timeMinutes: 10, coordinates: [[15.9, 45.8]] }]}
        showContours
      />
    );
    expect(captured.contours).toHaveLength(0);
  });
});

describe('poligoni pokrivenosti', () => {
  /* Pravilo je promijenjeno namjerno (PLAN-analiza-v3, BLOK B): prije se crtalo
     SVE što `get-polygons` vrati. Vlasnik je otvorio stranicu i vidio hrpu
     nebitnih podloga — ista greška koju je izvještaj već jednom napravio, kad je
     jedna zgrada ispala unutar sedam naselja i „uništila povjerenje u ostatak
     dokumenta" (`buildShareReportSnapshot.js`).

     Zato ovi testovi više NE tvrde da se poligon crta, nego da se crta
     ISPRAVAN podskup. Stari fixture je bio 1,8 km od lokacije i test je tvrdio
     da mora biti na karti — dakle kodificirao je baš ono na što se vlasnik
     požalio. */

  it('daleka zona se NE crta — to je cijela poanta filtra', () => {
    render(<ReadOnlyMap location={LOCATION} polygonGroups={[POLYGON_FAR]} />);
    expect(captured.sources.find((s) => s.id === 'ro-polygons-src')).toBeUndefined();
  });

  it('zona koja sadrži lokaciju i ona u blizini se crtaju, daleka ne', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} polygonGroups={POLYGON_GROUPS} />);

    const src = captured.sources.find((s) => s.id === 'ro-polygons-src');
    expect(src.data.features).toHaveLength(2);
    expect(src.data.features.map((f) => f.properties.name).sort())
      .toEqual(['Park-šuma', 'Područje ugroženo bukom']);
  });

  it('zone se crtaju ispod sadržaja', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} polygonGroups={POLYGON_GROUPS} />);

    // Zona je podloga; da se doda poslije točaka, ispuna bi prekrila krugove.
    const ids = captured.layers.map((l) => l.id);
    const polyAt = ids.indexOf('ro-polygons');
    const poiAt = ids.indexOf('ro-poi');
    // Oba sloja MORAJU postojati prije usporedbe. Bez ovoga test prolazi i kad
    // se poligoni uopće ne nacrtaju: `indexOf` vrati −1, a −1 je manji od svega.
    expect(polyAt).toBeGreaterThanOrEqual(0);
    expect(poiAt).toBeGreaterThanOrEqual(0);
    expect(polyAt).toBeLessThan(poiAt);
  });

  it('konfigurirana boja ima prednost pred paletom', () => {
    render(<ReadOnlyMap location={LOCATION} polygonGroups={[POLYGON_CONTAINING]} />);
    const f = captured.sources.find((s) => s.id === 'ro-polygons-src').data.features[0];
    // Operater ju je postavio da bi zona bila prepoznatljiva; karta ne smije
    // birati svoju.
    expect(f.properties.color).toBe('#22c55e');
  });

  it('bez prava na pokrivenost zone nestaju, karta ostaje', () => {
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} polygonGroups={POLYGON_GROUPS} showPolygons={false} />
    );
    expect(captured.sources.find((s) => s.id === 'ro-polygons-src')).toBeUndefined();
    expect(screen.getByTestId('map')).toBeInTheDocument();
    // Ni u legendi ne smije ostati trag onoga što se ne crta.
    expect(screen.queryByText('Park-šuma')).not.toBeInTheDocument();
  });

  it('legenda imenuje svaku nacrtanu podlogu i njezin odnos prema lokaciji', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} polygonGroups={POLYGON_GROUPS} />);
    // Zahtjev je bio doslovan: „treba info koja je koja podloga".
    expect(screen.getByText('Park-šuma')).toBeInTheDocument();
    expect(screen.getByText('Područje ugroženo bukom')).toBeInTheDocument();
    expect(screen.getByText('Škole')).toBeInTheDocument();
    expect(screen.queryByText('Nebitna zona')).not.toBeInTheDocument();
  });

  it('poligon bez upotrebljivog prstena se preskače, sloj preživi', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        polygonGroups={[{
          categoryId: 7,
          categoryName: 'Zona',
          polygonGenericModel: [
            { geometry: { type: 'Polygon', coordinates: [[[458608, 5074397], [459008, 5074397]]] } },
            POLYGON_CONTAINING.polygonGenericModel[0],
          ],
        }]}
      />
    );
    expect(captured.sources.find((s) => s.id === 'ro-polygons-src').data.features).toHaveLength(1);
  });
});

describe('prekidači slojeva', () => {
  it('gašenje sloja skriva i sloj i njegov dio legende', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} polygonGroups={POLYGON_GROUPS} />);
    expect(screen.getByText('Škole')).toBeInTheDocument();

    // Mock skuplja izvore kroz SVE rendere; bez čišćenja bi se našao onaj od
    // prije klika i test bi prošao lažno u oba smjera.
    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: 'Sadržaji' }));

    expect(captured.sources.find((s) => s.id === 'ro-poi-src')).toBeUndefined();
    // Legenda mora pratiti kartu; natuknica o sloju koji se ne crta je laž.
    expect(screen.queryByText('Škole')).not.toBeInTheDocument();
  });

  it('prekidač NE može otkriti ono što kupac nije platio', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={POLYGON_GROUPS}
        showPolygons={false}
      />
    );
    // Bez prava nema ni prekidača — inače bi kupac vidio gumb koji obećava
    // sloj koji nikad neće doći.
    expect(screen.queryByRole('button', { name: 'Podloge' })).not.toBeInTheDocument();
    expect(captured.sources.find((s) => s.id === 'ro-polygons-src')).toBeUndefined();
  });

  it('prekidač se ne nudi za sloj koji ne postoji', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    // Nema izokrona u propsima → nema ni gumba za njih.
    expect(screen.queryByRole('button', { name: /Doseg/i })).not.toBeInTheDocument();
  });

  it('ponovni klik vraća sloj', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const btn = screen.getByRole('button', { name: 'Sadržaji' });
    fireEvent.click(btn);
    captured.sources = [];
    fireEvent.click(btn);
    expect(captured.sources.find((s) => s.id === 'ro-poi-src')).toBeDefined();
  });
});

describe('kretanje karte je slobodno, ali omeđeno', () => {
  it('karta dobiva granice iz opsega podataka', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS} showContours />);

    const b = captured.map.maxBounds;
    expect(Array.isArray(b)).toBe(true);
    // Lokacija mora biti unutar okvira, inače se karta odbija od granice na
    // samom otvaranju.
    expect(b[0][0]).toBeLessThan(LOCATION.lon);
    expect(b[1][0]).toBeGreaterThan(LOCATION.lon);
    expect(b[0][1]).toBeLessThan(LOCATION.lat);
    expect(b[1][1]).toBeGreaterThan(LOCATION.lat);
    // Okvir mora biti stvarno omeđen, a ne pola zemlje.
    expect(b[1][0] - b[0][0]).toBeLessThan(0.5);
  });

  it('pomicanje i zumiranje NISU isključeni — samo omeđeni', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    // `dragPan={false}` bi ovdje bio krivi popravak: kupac mora moći pogledati
    // oko sebe. Granicu drži `maxBounds`, ne gašenje geste.
    expect(captured.map.dragPan).toBeUndefined();
    expect(captured.map.scrollZoom).toBeUndefined();
    expect(captured.map.minZoom).toBe(11);
  });
});

/* Stajališta javnog prijevoza (BLOK D1). `categoryId: 3` je u META označen kao
   prijevoz; skup se karti PREDAJE, ona ga ne pogađa. */
const TRANSIT_GROUP = {
  categoryId: 3,
  categoryName: 'Tramvajska stajališta',
  columnNames: ['Šifra', 'Naziv'],
  pointGenericModel: [
    { geometry: { type: 'Point', coordinates: [458808, 5074837] }, columnValues: ['1042', 'Trg bana Jelačića'] },
  ],
};

const TRANSIT_IDS = new Set([3]);

describe('javni prijevoz je zaseban sloj', () => {
  it('stajališta ne idu u sloj ostalih sadržaja', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    // Tri školska/parkovna sadržaja ostaju u svom sloju; stajalište ide u svoj.
    expect(captured.sources.find((s) => s.id === 'ro-poi-src').data.features).toHaveLength(3);
    expect(captured.sources.find((s) => s.id === 'ro-transit-src').data.features).toHaveLength(1);
  });

  it('stajališta imaju boju izvan palete kategorija', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    const transitColor = captured.sources.find((s) => s.id === 'ro-transit-src')
      .data.features[0].properties.color;
    const otherColors = captured.sources.find((s) => s.id === 'ro-poi-src')
      .data.features.map((f) => f.properties.color);
    // Da prijevoz uzima boju iz palete po `categoryId`, kupac ga ne bi mogao
    // naći očima — a to je jedini sloj koji traži prije nego pročita legendu.
    expect(otherColors).not.toContain(transitColor);
  });

  it('stajalište nosi svoje ime, ne ime kategorije', () => {
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={[TRANSIT_GROUP]} transitCategoryIds={TRANSIT_IDS} />
    );
    expect(captured.sources.find((s) => s.id === 'ro-transit-src').data.features[0].properties.name)
      .toBe('Trg bana Jelačića');
  });

  it('crta se IZNAD ostalih sadržaja', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    const poi = captured.layers.findIndex((l) => l.id === 'ro-poi');
    const transit = captured.layers.findIndex((l) => l.id === 'ro-transit');
    // Oba moraju postojati: `indexOf` od −1 bi inače prošao „manji je" vacuozno.
    expect(poi).toBeGreaterThanOrEqual(0);
    expect(transit).toBeGreaterThanOrEqual(0);
    expect(transit).toBeGreaterThan(poi);
  });

  it('bez predanog skupa karta NE pogađa što je prijevoz', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]} />);
    // Kad javni prijevoz nije plaćen, stranica ne šalje skup — stajališta tada
    // ostaju obični sadržaj, bez istaknutog sloja koji sekcija nije dobila.
    expect(captured.sources.find((s) => s.id === 'ro-transit-src')).toBeUndefined();
    expect(captured.sources.find((s) => s.id === 'ro-poi-src').data.features).toHaveLength(4);
  });

  it('prekidač gasi samo prijevoz, ostali sadržaji ostaju', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: 'Javni prijevoz' }));
    expect(captured.sources.find((s) => s.id === 'ro-transit-src')).toBeUndefined();
    expect(captured.sources.find((s) => s.id === 'ro-poi-src')).toBeDefined();
  });

  it('legenda prati prekidač', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    expect(screen.getByText('Tramvajska stajališta')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Javni prijevoz' }));
    // Natpis za ugašeni sloj objašnjava boju koje na karti nema.
    expect(screen.queryByText('Tramvajska stajališta')).not.toBeInTheDocument();
  });

  it('prekidač se ne nudi kad stajališta nema', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} transitCategoryIds={TRANSIT_IDS} />);
    expect(screen.queryByRole('button', { name: 'Javni prijevoz' })).not.toBeInTheDocument();
  });
});

/* `showToClient` je operaterska odluka ŠTO SE CRTA na karti.

   Interna karta ju je oduvijek poštovala (`AssetMapRefactored`,
   `ClusteredMarkerLayer`); kupčeva nije — pa je operater mogao maknuti sloj s
   karte, a on je i dalje stajao na `/analiza`. Razlika se ne vidi u kodu nego
   samo usporedbom dvaju ekrana, što nitko ne radi.

   NIJE brava po sekcijama: `RequiresSection` briše retke na serveru, ovo samo
   ne crta. Zato test gleda kartu, ne dohvat. */
const HIDDEN_POINTS = [
  { ...POINT_GROUPS[0], showToClient: false },
  POINT_GROUPS[1],
];

describe('sloj označen kao „ne prikazuj klijentu" se ne crta', () => {
  it('skrivena kategorija ne ulazi u sloj sadržaja', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={HIDDEN_POINTS} />);
    // Škole (2 točke) su skrivene; ostaje samo Parkovi (1 točka).
    expect(captured.sources.find((s) => s.id === 'ro-poi-src').data.features).toHaveLength(1);
  });

  it('skrivena kategorija nestaje i iz legende', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={HIDDEN_POINTS} />);
    // Natpis za sloj koji se ne crta objašnjava boju koje na karti nema.
    expect(screen.queryByText('Škole')).not.toBeInTheDocument();
    expect(screen.getByText('Parkovi')).toBeInTheDocument();
  });

  it('skriveno stajalište ne dobiva ni vlastiti sloj', () => {
    const hiddenTransit = { ...TRANSIT_GROUP, showToClient: false };
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, hiddenTransit]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    // Prijevoz ima istaknutu boju i vlastiti prekidač — utoliko je gore ako
    // se pojavi sloj koji je operater maknuo.
    expect(captured.sources.find((s) => s.id === 'ro-transit-src')).toBeUndefined();
  });

  it('skrivena podloga se ne crta ni kad SADRŽI lokaciju', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={[{ ...POLYGON_CONTAINING, showToClient: false }]}
        showPolygons
      />
    );
    expect(captured.sources.find((s) => s.id === 'ro-polygons-src')).toBeUndefined();
  });

  it('sloj bez izričite oznake se crta — zadano je `true`', () => {
    // Stare konfiguracije nemaju polje; gašenje po izostanku obrisalo bi kartu.
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(captured.sources.find((s) => s.id === 'ro-poi-src').data.features).toHaveLength(3);
  });
});

/* ── Podloga ──────────────────────────────────────────────────────────────── */

/**
 * Izbor podloge je GLEDANJE, pa smije stajati na kupčevoj karti — ali mora
 * ostati gledanje. Dvije stvari se ovdje lako pokvare tiho:
 *
 *  1. netko prepiše popis podloga umjesto da uzme `BASEMAP_OPTIONS`, pa satelit
 *     na `/analiza` i satelit na `/map` pokazuju dvije različite snimke;
 *  2. `mapStyle` se gradi u renderu, pa satelit (objekt stila, ne URL) dobiva
 *     novu referencu svaki put — maplibre onda zove `setStyle()` bez razloga i
 *     karta trepće, a slojevi se ponovno slažu.
 *
 * PROVJERENO DA PADAJU: test o stabilnoj referenci pao je kad sam `basemapStyle`
 * privremeno vratio na `BASEMAPS.find(...)` bez `useMemo`.
 */
describe('izbor podloge', () => {
  const { BASEMAP_OPTIONS } = jest.requireActual('../map/MapConstants');

  it('zadana podloga je ista blijeda karta koju stranica ima od početka', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(captured.map.mapStyle).toBe(
      BASEMAP_OPTIONS.find((b) => b.value === 'streets').url
    );
  });

  it('nudi svaku podlogu koju ima interna karta', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const group = screen.getByRole('radiogroup', { name: /podloga/i });
    // Popis se NE prepisuje: podloga dodana na `/map` mora se ovdje pojaviti
    // sama, inače kupčev izbor tiho zaostane za internim.
    expect(within(group).getAllByRole('radio')).toHaveLength(BASEMAP_OPTIONS.length);
  });

  it('klik na satelit mijenja stil karte', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Satelit' }));
    expect(captured.map.mapStyle).toBe(
      BASEMAP_OPTIONS.find((b) => b.value === 'satellite').url
    );
  });

  it('stil je stabilna referenca — ponovni render ne mijenja objekt', () => {
    const { rerender } = render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Reljef' }));
    const first = captured.map.mapStyle;
    // Isti propsi, novi render: bez `useMemo` bi ovdje stigao NOVI objekt
    // stila i maplibre bi ponovno slagao cijelu kartu.
    rerender(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(captured.map.mapStyle).toBe(first);
  });

  it('natpisi su hrvatski, bez emojija iz internog alata', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    // Interni popis glasi „🛰️ Satellite"; kupčeva stranica je hrvatska.
    expect(screen.getByRole('radio', { name: 'Satelit' })).toBeInTheDocument();
    expect(screen.queryByText(/Satellite/)).not.toBeInTheDocument();
  });

  it('podloga ostaje odabrana kad se sloj ugasi', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Tamna' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sadržaji' }));
    expect(captured.map.mapStyle).toBe(
      BASEMAP_OPTIONS.find((b) => b.value === 'dark').url
    );
  });
});

/**
 * Kontrole za gledanje. Test ne provjerava izgled nego da su ondje: mjerilo je
 * jedini način da kupac s karte pročita udaljenost, a cijeli zaslon jedini
 * način da na mobitelu vidi doseg pješice u okviru od 380 px.
 */
describe('kontrole karte', () => {
  it('karta ima zum, cijeli zaslon i mjerilo', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.getByTestId('ctl-nav')).toBeInTheDocument();
    expect(screen.getByTestId('ctl-fullscreen')).toBeInTheDocument();
    expect(screen.getByTestId('ctl-scale')).toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Zahtjevi vlasnika (31. 8. 2026.): „na mapi adresa unesena treba biti
   izrazenija — tesko je zakljuciti u masi poi-ja", „ne vide se poligoni",
   „po kategorijama da se moze paliti/gasiti", „default podloga reljef i malo
   preglednija mapa".
   ═══════════════════════════════════════════════════════════════════════════ */

describe('analizirana adresa se razaznaje od sadržaja', () => {
  const findSourceLayer = (id) => captured.layers.find((l) => l.id === id);

  it('oznaka adrese nosi ime adrese, vidljivo bez prelaska mišem', () => {
    /* Prije je adresa bila `title` atribut — tooltip koji na dodirnom zaslonu
       ne postoji. DOKAZ DA PADA: vrati `<div className="ro-map-pin" title=… />`
       i natpisa nema u dokumentu. */
    render(<ReadOnlyMap location={LOCATION} addressLabel="Ilica 5, Zagreb" pointGroups={POINT_GROUPS} />);
    expect(screen.getByText('Ilica 5, Zagreb')).toBeInTheDocument();
  });

  it('bez imena adrese natpis kaže što je točka, ne ostaje prazan', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.getByText('Analizirana lokacija')).toBeInTheDocument();
  });

  it('oznaka adrese NE koristi boju iz palete kategorija', () => {
    /* Ovo je bio uzrok pritužbe: pin je bio `#2563eb`, a to je točno
       `CATEGORY_COLORS[0]` — ista boja kao prva kategorija POI-ja.
       DOKAZ DA PADA: vrati `background: #2563eb` u `.ro-map-pin`/`.ro-map-subject-pin`
       u `report.css` i boja se opet poklopi s bojom sloja. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const poi = findSourceLayer('ro-poi');
    const css = require('fs').readFileSync(`${__dirname}/report.css`, 'utf8');
    const subject = css.slice(css.indexOf('.ro-map-subject-pin'));
    expect(subject).toContain('#111827');
    expect(subject.slice(0, subject.indexOf('}'))).not.toContain('#2563eb');
    // Sloj sadržaja i dalje boji po podatku — nije dirnut.
    expect(poi.paint['circle-color']).toEqual(['get', 'color']);
  });
});

describe('podloga: reljef bez gubitka čitljivosti', () => {
  it('svijetla podloga dobiva zasjenjenje terena', () => {
    /* Vlasnik je tražio „reljef", ali i „preglednija mapa". Zasjenjenje daje
       nagib bez guste topografske podloge.
       DOKAZ DA PADA: makni `<Source id={TERRAIN_SOURCE_ID}>` blok. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(captured.layers.some((l) => l.type === 'hillshade')).toBe(true);
    const dem = captured.sources.find((s) => s.type === 'raster-dem');
    expect(dem).toBeTruthy();
    expect(dem.encoding).toBe('terrarium');
  });

  it('na satelitu i reljefu zasjenjenja NEMA — bio bi drugi sloj istog podatka', () => {
    /* DOKAZ DA PADA: zamijeni `HILLSHADE_ON.has(basemap)` s `true`. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    // Satelit postoji u dvije inačice (sa i bez naziva) — nijedna ne dobiva zasjenjenje.
    const satellites = screen.queryAllByRole('radio', { name: /satelit/i });
    for (const satellite of satellites) {
      captured.layers = [];
      fireEvent.click(satellite);
      expect(captured.layers.some((l) => l.type === 'hillshade')).toBe(false);
    }
  });
});

describe('poligoni se moraju vidjeti', () => {
  it('ispuna i rub su jači nego prije — 0,07 je bilo nevidljivo', () => {
    /* DOKAZ DA PADA: vrati `0.07, 0.18` odnosno `0.8, 1.4`. Brojke su ovdje
       pribijene namjerno: „pojačaj malo" bez broja se pri idućem dodiru vrati
       na staro i nitko ne primijeti. */
    render(<ReadOnlyMap location={LOCATION} polygonGroups={POLYGON_GROUPS} />);
    const fill = captured.layers.find((l) => l.id === 'ro-polygons');
    const stroke = captured.layers.find((l) => l.id === 'ro-polygons-stroke');

    expect(fill.paint['fill-opacity']).toEqual(['case', ['==', ['get', 'tier'], 'nearby'], 0.14, 0.28]);
    expect(stroke.paint['line-width']).toEqual(['case', ['==', ['get', 'tier'], 'nearby'], 1.2, 2.2]);
  });
});

describe('paljenje i gašenje PO KATEGORIJI', () => {
  /* Izvor se traži PO ID-u i uzima se ZADNJI zabilježeni.
     `captured.sources` se puni kroz sve rendere, pa bi „prvi koji ima točke"
     nakon gašenja svega vratio staro stanje — test bi prošao na podacima koji
     više nisu na ekranu. Na to sam se već jednom nasadio pišući ovaj test. */
  const poiData = () => {
    const all = captured.sources.filter((s) => s.id === 'ro-poi-src');
    return all.length ? all[all.length - 1].data : null;
  };

  const categoriesOnMap = () => {
    const d = poiData();
    return [...new Set((d?.features || []).map((f) => f.properties.category))].sort();
  };

  it('legenda nudi prekidač po kategoriji, ne samo natpis', () => {
    /* DOKAZ DA PADA: vrati `<li>` bez `<button>` — `getByRole('button', …)`
       ne nađe ništa. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.getByRole('button', { name: /Škole/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Parkovi/ })).toBeInTheDocument();
  });

  it('gašenje kategorije makne BAŠ njezine točke, ostale ostaju', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(categoriesOnMap()).toEqual(['Parkovi', 'Škole']);

    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: /Škole/ }));

    expect(categoriesOnMap()).toEqual(['Parkovi']);
  });

  it('ugašena kategorija OSTAJE u legendi — inače se ne može upaliti natrag', () => {
    /* Ovo je jedina nepovratna greška u cijeloj značajki: da natpis nestane sa
       slojem, kupac bi kategoriju ugasio zauvijek (do ponovnog učitavanja).
       DOKAZ DA PADA: u `legend` dodaj `if (!categoryVisible(g?.categoryId)) return;`. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const skole = screen.getByRole('button', { name: /Škole/ });
    fireEvent.click(skole);

    const still = screen.getByRole('button', { name: /Škole/ });
    expect(still).toBeInTheDocument();
    expect(still).toHaveAttribute('aria-pressed', 'false');
  });

  it('ponovni klik vraća kategoriju', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    fireEvent.click(screen.getByRole('button', { name: /Škole/ }));
    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: /Škole/ }));
    expect(categoriesOnMap()).toEqual(['Parkovi', 'Škole']);
  });

  it('„Sakrij sve" isprazni sadržaje, „Prikaži sve" ih vrati', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);

    /* Kad nema nijedne točke, komponenta uopće NE crta izvor sadržaja
       (`poiFeatures.features.length > 0`). Zato se ovdje ne gleda sadržaj
       izvora nego to da ga u zadnjem renderu NEMA — brisanje zabilježenog
       prije klika je dio provjere, ne priprema. */
    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: /Sakrij sve/ }));
    expect(captured.sources.some((s) => s.id === 'ro-poi-src')).toBe(false);

    captured.sources = [];
    fireEvent.click(screen.getByRole('button', { name: /Prikaži sve/ }));
    expect(categoriesOnMap()).toEqual(['Parkovi', 'Škole']);
  });

  it('isti natpis i ISTA kategorija iz dvije grupe → jedan redak, brojka je ZBROJ (C2)', () => {
    /* Isti sadržaj u OSM-u legitimno postoji i kao čvor (POI_fresh) i kao
       tlocrt (POI_polygon) — dvije grupe u odgovoru. Prije zbroja popis je
       pokazao brojku PRVE grupe, a na karti su stajale točke obje.
       DOKAZ DA PADA: vrati ponašanje „prva pobjeđuje" (u legendi odmah `return`
       kad natpis postoji) — brojka padne na 12 umjesto zbroja 20. */
    const freshAndPolygon = [
      { categoryId: 7, categoryName: 'Pošte', pointGenericModel: Array.from({ length: 12 }, (_, i) => ({ geometry: { type: 'Point', coordinates: [458900 + i, 5074700 + i] } })) },
      { categoryId: 7, categoryName: 'Pošte', pointGenericModel: Array.from({ length: 8 }, (_, i) => ({ geometry: { type: 'Point', coordinates: [459000 + i, 5074800 + i] } })) },
    ];
    render(<ReadOnlyMap location={LOCATION} pointGroups={freshAndPolygon} />);

    // Na karti su točke OBJE grupa…
    expect(captured.sources.find((s) => s.id === 'ro-poi-src').data.features)
      .toHaveLength(20);
    // …a legenda ima JEDAN redak sa ZBROJOM, ne brojku prve grupe.
    // (Legenda danas ispisuje goli broj — v. `ro-map-count` u renderu.)
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.queryByText('12')).not.toBeInTheDocument();
  });

  it('isti natpis, RAZLIČITA kategorija → ostaje prvi redak (čeka konfiguraciju)', () => {
    /* Namjerno NE spajamo: „Javni sadržaji" pod dvije kategorije čeka
       konfiguracijsku odluku (v. otvorena pitanja). Spajanje po imenu bez
       obzira na kategoriju sakrilo bi da su to možda dvije različite stvari. */
    const twoCategories = [
      { categoryId: 7, categoryName: 'Javni sadržaji', pointGenericModel: [{ geometry: { type: 'Point', coordinates: [458900, 5074700] } }] },
      { categoryId: 8, categoryName: 'Javni sadržaji', pointGenericModel: [{ geometry: { type: 'Point', coordinates: [459000, 5074800] } }] },
    ];
    render(<ReadOnlyMap location={LOCATION} pointGroups={twoCategories} />);

    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('javni prijevoz nema drugi prekidač — ima svoj grupni', () => {
    /* Dva prekidača za istu stvar znače dva stanja koja se mogu razići: kupac
       ugasi jedan, sloj ostaje, i to izgleda kao kvar.
       DOKAZ DA PADA: makni `!transit &&` iz `toggleable`. */
    const transitGroups = [
      { categoryId: 5, categoryName: 'Stajališta', pointGenericModel: [{ geometry: { type: 'Point', coordinates: [458900, 5074700] } }] },
    ];
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={transitGroups}
        transitCategoryIds={new Set([5])}
      />
    );
    expect(screen.queryByRole('button', { name: /Stajališta/ })).toBeNull();
    expect(screen.getByText(/Stajališta/)).toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Oblačići (zadatak 1, 1. 9. 2026.): „popravi popup-e. Očajni su."

   Oblačić se testira pozivom `captured.map.onClick` sa složenim klikom —
   lažni modul bilježi handler, pa se događaj može odigrati izravno, bez
   simuliranog maplibrea. Tvrdnje idu na TEKST u dokumentu.

   PROVJERE DA PADAJU (proven, vraćeno):
   • „zračno": makni riječ iz rečenice u popup JSX-u — prvi test pada.
   • 0 m: zamijeni `popup.distanceKm != null` s `popup.distanceKm` — broj 0
     postaje lažno-nedostajući i test „0 m" pada.
   • ime bez ponavljanja: vrati `name: stopNameFrom(g, p) || category` u
     `poiFeatures` — POI bez imena dobije kategoriju kao ime i test
     „nema ponovljene riječi" pada.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('oblačić sadržaja: ime, kategorija, zračna udaljenost', () => {
  /* Izravni poziv handlera ide kroz `act`: postavlja stanje pa se DOM mora
     stići presložiti prije asercije — bez toga se popup traži prije nego
     postoji. (fireClick to radi sam, ali ovdje nema elementa za klik.) */
  const clickFeature = (properties, geometryType = 'Point') => {
    // eslint-disable-next-line react-hooks/rules-of-hooks, testing-library/no-unnecessary-act
    act(() => {
      captured.map.onClick({
        features: [{
          geometry: { type: geometryType, coordinates: [15.97, 45.81] },
          properties,
        }],
        lngLat: { lng: 15.97, lat: 45.81 },
      });
    });
  };

  it('POI s imenom pokazuje IME i kategoriju, uz „zračno" udaljenost', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({
      name: 'Konzum',
      category: 'Dućani i svakodnevna opskrba',
      color: '#2563eb',
      distanceKm: 0.32,
    });

    const popup = screen.getByTestId('popup');
    expect(popup).toHaveTextContent('Konzum');
    expect(popup).toHaveTextContent('Dućani i svakodnevna opskrba');
    // „ZRAČNO" je jedina razlika između podatka i krive tvrdnje: na karti stoje
    // pješačke izokrone, pa gola brojka obećava vrijeme hoda koje ne postoji.
    expect(popup).toHaveTextContent(/zračno 320 m od adrese/);
  });

  it('POI BEZ imena pokazuje samo kategoriju — bez praznog redka i bez ponovljene riječi', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({
      name: null,
      category: 'Parkovi',
      color: '#059669',
      distanceKm: 0.15,
    });

    const popup = screen.getByTestId('popup');
    expect(popup).toHaveTextContent('Parkovi');
    // Ni prazan redak nadnaslova ni „Parkovi" dvaput (name fallback bi dao
    // naslov „Parkovi" iznad retka „Parkovi").
    expect(popup.textContent.match(/Parkovi/g)).toHaveLength(1);
  });

  it('točka NA adresi pokazuje „zračno 0 m" — nula je mjerenje, ne „nema podatka"', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Kiosk na adresi', category: 'Ostalo', distanceKm: 0 });

    // Zamka koju je ovaj projekt platio pet puta: `Number(null) === 0`, a
    // obrnuto `0` je falsy — provjera istinitošću bi progutala pravu nulu.
    expect(screen.getByTestId('popup')).toHaveTextContent(/zračno 0 m/);
  });

  it('poligon pokazuje ime i odnos, bez retka udaljenosti', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Park-šuma', relation: 'lokacija je unutar' }, 'Polygon');

    const popup = screen.getByTestId('popup');
    expect(popup).toHaveTextContent('Park-šuma');
    expect(popup).toHaveTextContent('lokacija je unutar');
    // Poligon nema jednu točku; redak „zračno X" bi izmislio mjesto mjerenja.
    expect(popup).not.toHaveTextContent(/zračno/);
  });

  it('POI iz sloja NOSI ime iz columnValues i udaljenost u svojstvima', () => {
    const named = [{
      categoryId: 4,
      categoryName: 'Dućani',
      columnNames: ['Šifra', 'Naziv'],
      pointGenericModel: [
        { geometry: { type: 'Point', coordinates: [458900, 5074700] }, columnValues: ['77', 'Konzum Maksimir'] },
        { geometry: { type: 'Point', coordinates: [458700, 5074500] } },
      ],
    }];
    render(<ReadOnlyMap location={LOCATION} pointGroups={named} />);

    const feats = captured.sources.find((s) => s.id === 'ro-poi-src').data.features;
    // Ime dolazi iz `stopNameFrom` — isti izvod kao tablica stajališta; bez
    // imena ostaje NULL (ne kategorija).
    expect(feats[0].properties.name).toBe('Konzum Maksimir');
    expect(feats[1].properties.name).toBeNull();
    // Udaljenost je izračunata i konačna (0 je legitimna vrijednost).
    feats.forEach((f) => {
      expect(Number.isFinite(f.properties.distanceKm)).toBe(true);
    });
  });

  it('POI sloj BEZ imenskog stupca ne dobiva „ime" iz prvog stupca (zadatak 3)', () => {
    /* Rezervni put `stopNameFrom`-a („prva upotrebljiva vrijednost") pisan je
       za stajališta; na proizvoljnom sloju bi kao PODEBLJANI NASLOV oblačića
       stala vrsta objekta ili „da". Krivo ime je gore od nikakvog — prikaz bez
       imena ispravno pokazuje samo kategoriju.
       DOKAZ DA PADA: makni `{ strict: true }` iz poziva u `poiFeatures` —
       rezerva vrati „javna zelena površina" i test padne. */
    const noNameColumn = [{
      categoryId: 6,
      categoryName: 'Zelene površine',
      columnNames: ['Vrsta', 'Status'],
      pointGenericModel: [
        { geometry: { type: 'Point', coordinates: [458900, 5074700] }, columnValues: ['javna zelena površina', 'da'] },
      ],
    }];
    render(<ReadOnlyMap location={LOCATION} pointGroups={noNameColumn} />);

    const f = captured.sources.find((s) => s.id === 'ro-poi-src').data.features[0];
    expect(f.properties.name).toBeNull();
  });

  it('stajalište NE ide striktno — karta i tablica moraju imenovati isto', () => {
    /* Asimetrija prema POI sloju iznad je namjerna, i ovo je test koji je čuva.

       `selectTransitStops` (tablica „Javni prijevoz u blizini" na ISTOJ
       stranici) zove `stopNameFrom` nestriktno. Da karta ide striktno,
       stajalište sa stupcima `Šifra` / `Oznaka` imalo bi ime u tablici, a na
       karti ne — razlika u imenu iste stvari na istoj stranici čita se kao
       kvar u podacima, i baš zbog nje se ime čita zajedničkom funkcijom.

       DOKAZ DA PADA: dodaj `{ strict: true }` u poziv u `transitFeatures` —
       ime postane `null`, a tablica ga i dalje ima, pa test padne. */
    const oddColumns = {
      categoryId: 3,
      categoryName: 'Tramvajska stajališta',
      columnNames: ['Šifra', 'Oznaka'],
      pointGenericModel: [
        { geometry: { type: 'Point', coordinates: [458808, 5074837] }, columnValues: ['1042', 'Trg bana Jelačića'] },
      ],
    };
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[oddColumns]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );

    const onMap = captured.sources.find((s) => s.id === 'ro-transit-src').data.features[0];
    // Ista funkcija kojom tablica imenuje stajalište — ne prepisano očekivanje.
    const inTable = selectTransitStops([oddColumns], null, LOCATION, 8)[0];
    expect(onMap.properties.name).toBe('Trg bana Jelačića');
    expect(onMap.properties.name).toBe(inTable.name);
  });

  /* ── Oblačić i prekidači (5. 9. 2026.) ──────────────────────────────────
     Zatečeno: klik na sadržaj otvori oblačić, kupac ugasi tu kategoriju u
     popisu slojeva — točka nestane, a OBLAČIĆ OSTANE visjeti nad praznom
     kartom i dalje tvrdi „Konzum · 320 m". Isto je radilo „Sakrij sve" i
     grupni prekidači. Oblačić je tvrdnja o nečemu što se vidi; kad se to
     prestane vidjeti, tvrdnja mora otići s njim.

     DOKAZ DA PADAJU: makni `useEffect` koji gasi oblačić u `ReadOnlyMap`
     (onaj s `stillDrawn`) — sva tri testa niže padnu. */

  it('gašenje KATEGORIJE zatvara oblačić o njezinoj točki', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Konzum', category: 'Škole', distanceKm: 0.32, kind: 'poi', categoryId: 1 });
    expect(screen.getByTestId('popup')).toHaveTextContent('Konzum');

    fireEvent.click(screen.getByRole('button', { name: /Škole/ }));
    expect(screen.queryByTestId('popup')).toBeNull();
  });

  it('gašenje DRUGE kategorije ostavlja oblačić — gasi se samo ono što je nestalo', () => {
    /* Bez ovog testa bi „zatvori uvijek kad se bilo što prekopča" prošlo kao
       ispravak, a to je drugi kvar: oblačić koji nestane bez razloga. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Konzum', category: 'Škole', distanceKm: 0.32, kind: 'poi', categoryId: 1 });

    fireEvent.click(screen.getByRole('button', { name: /Parkovi/ }));
    expect(screen.getByTestId('popup')).toHaveTextContent('Konzum');
  });

  it('gašenje GRUPNOG prekidača „Podloge" zatvara oblačić o poligonu', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={POLYGON_GROUPS}
        showPolygons
      />
    );
    clickFeature({ name: 'Park-šuma', relation: 'lokacija je unutar', kind: 'polygon' }, 'Polygon');
    expect(screen.getByTestId('popup')).toHaveTextContent('Park-šuma');

    fireEvent.click(screen.getByRole('button', { name: 'Podloge' }));
    expect(screen.queryByTestId('popup')).toBeNull();
  });

  it('oblačić nepoznate vrste NE nestaje pri prekopčavanju', () => {
    /* Rezervni put: značajka bez `kind` (starija snimka, drugi izvor) mora
       preživjeti — nestanak bez razloga je gori kvar od zaostalog oblačića.
       DOKAZ DA PADA: zamijeni zadnju granu `stillDrawn` s `false`. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Nešto', category: 'Škole', distanceKm: 0.1 });

    fireEvent.click(screen.getByRole('button', { name: /Škole/ }));
    expect(screen.getByTestId('popup')).toHaveTextContent('Nešto');
  });

  it('Escape zatvara oblačić', () => {
    /* Križić je 22 px, a „klikni u prazno" na gustoj karti znači promašiti
       stotinu krugova iz prve.
       DOKAZ DA PADA: makni `keydown` slušatelj. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Konzum', category: 'Škole', distanceKm: 0.32, kind: 'poi', categoryId: 1 });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('popup')).toBeNull();
  });

  it('oblačić se ne prilijepi za jedan rub karte i ne pokriva svoju točku', () => {
    /* Bilo je `anchor="bottom"` — oblačić UVIJEK iznad točke, pa je klik na
       sadržaj pri gornjem rubu karte (visoke 380 px) davao odrezan
       pravokutnik. Bez sidra maplibre bira stranu koja stane.
       DOKAZ DA PADA: vrati `anchor="bottom"` ili makni `offset`. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    clickFeature({ name: 'Konzum', category: 'Škole', distanceKm: 0.32, kind: 'poi', categoryId: 1 });

    expect(capturedPopup.anchor).toBeUndefined();
    expect(capturedPopup.offset).toBe(14);
  });

  it('poligon uz ime zone nosi i IME SLOJA — „Črnomerec" sam ne kaže čega je zona', () => {
    /* DOKAZ DA PADA: makni `layerLabel` iz `polygonFeatures`. */
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={[POLYGON_NAMED_LAYER]}
        showPolygons
      />
    );
    const feats = captured.sources.find((s) => s.id === 'ro-polygons-src').data.features;
    const named = feats.find((f) => f.properties.name === 'Črnomerec');
    expect(named.properties.layerLabel).toBe('Gradske četvrti');
  });

  it('ime sloja se NE ponavlja kad je jednako imenu zone', () => {
    /* Poligon bez vlastitog imena dobiva ime sloja — dvaput ispisano bi bilo
       „Park-šuma / Park-šuma". Ista zamka kao POI `name || category`.
       DOKAZ DA PADA: makni uvjet `p.layerLabel !== p.name`. */
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={[{
          categoryId: 11,
          categoryName: 'Zona bez imena',
          polygonGenericModel: [{
            geometry: {
              type: 'Polygon',
              coordinates: [[[458608, 5074397], [459008, 5074397], [459008, 5074797], [458608, 5074797], [458608, 5074397]]],
            },
          }],
        }]}
        showPolygons
      />
    );
    const f = captured.sources.find((s) => s.id === 'ro-polygons-src').data.features[0];
    expect(f.properties.name).toBe('Zona bez imena');
    expect(f.properties.layerLabel).toBeNull();
  });

  it('i stajališta nose udaljenost — dosljednost s ostalim točkama', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={[...POINT_GROUPS, TRANSIT_GROUP]}
        transitCategoryIds={TRANSIT_IDS}
      />
    );
    const t = captured.sources.find((s) => s.id === 'ro-transit-src').data.features[0];
    expect(Number.isFinite(t.properties.distanceKm)).toBe(true);
    expect(t.properties.name).toBe('Trg bana Jelačića');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Pojasevi dosega se pale i gase pojedinačno (5. 9. 2026.)

   Zahtjev vlasnika: „za mapu bih odvojio paljenje i gašenje izohrona."
   Zatečeno: „Doseg pješice" je palio i gasio SVE pojaseve odjednom, pa se
   5-minutni krug nije dao pogledati bez 15-minutnog preko njega.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('pojasevi dosega se gase pojedinačno', () => {
  it('svaki pojas ima svoj redak', () => {
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS_BANDS} showContours />
    );
    // Grupni prekidač ostaje, a ispod njega su pojasevi.
    expect(screen.getByRole('button', { name: /^Doseg pješice$/ })).toBeInTheDocument();
    // Tri pojasa iz fixturea → tri retka, i to poredana po vremenu.
    const bands = screen.getAllByRole('button', { name: /Pješice \d+ min/ });
    expect(bands.map((b) => b.textContent.trim()))
      .toEqual(['Pješice 5 min', 'Pješice 10 min', 'Pješice 15 min']);
  });

  it('gašenje JEDNOG pojasa ne dira ostale', () => {
    /* DOKAZ DA PADA: filtriraj `visibleContours` samo po načinu kretanja
       (makni `!offContours.has(...)`) — ugašeni pojas se i dalje crta. */
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS_BANDS} showContours />
    );
    const prije = captured.contours.length;
    expect(prije).toBeGreaterThan(1);

    captured.contours = [];
    fireEvent.click(screen.getAllByRole('button', { name: /Pješice \d+ min/ })[0]);

    // Ostane sve osim tog jednog pojasa — ne nula, i ne sve.
    expect(captured.contours.length).toBe(prije - 1);
  });

  it('gašenje pojasa NE mijenja granice kretanja', () => {
    /* Ista zamka koja je čuvala razdvajanje pješice/autom: `maxBounds` se
       računa iz `contourData` (sve plaćeno), ne iz `visibleContours`. Karta
       koja odjednom odbije pomicanje izgleda kao kvar.
       DOKAZ DA PADA: računaj `maxBounds` iz `visibleContours` — ⚠ I U LISTI
       OVISNOSTI, ne samo u tijelu. Sama izmjena tijela ne obori test jer je
       `useMemo` vezan uz `contourData`, pa se nikad ne preračuna; test bi
       prošao nad kodom koji je pokvaren. (I to je uhvaćeno mutacijom, ne
       pregledom.) */
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS_BANDS} showContours />
    );
    const prije = JSON.stringify(captured.map.maxBounds);

    /* Gasi se NAJVEĆI pojas (15 min), ne najmanji. Prva verzija ovog testa
       gasila je 5-minutni i zato NIJE mogla pasti: najmanji pojas leži unutar
       najvećeg, pa okvir ne bi pomaknuo ni kad bi se `maxBounds` doista
       računao iz vidljivih izokrona. Mutacija ga je razotkrila kao test koji
       ništa ne tvrdi. */
    const bands = screen.getAllByRole('button', { name: /Pješice \d+ min/ });
    fireEvent.click(bands[bands.length - 1]);
    expect(JSON.stringify(captured.map.maxBounds)).toBe(prije);
  });

  it('gašenje NAČINA sakriva i njegove pojaseve iz popisa', () => {
    /* Prekidač za pojas ugašenog načina ne bi promijenio ništa na karti, a
       stajao bi upaljen — dva stanja koja se raziđu.
       DOKAZ DA PADA: makni filtar po `layerOn.contoursWalk` iz `contourRows`. */
    render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} contours={CONTOURS_BANDS} showContours />
    );
    expect(screen.getAllByRole('button', { name: /Pješice \d+ min/ }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /^Doseg pješice$/ }));
    expect(screen.queryByRole('button', { name: /Pješice \d+ min/ })).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Zasjenjenje terena (zadatak 4, 5. 9. 2026.)

   Pločice visina dolaze s tuđeg javnog servisa. Dosad je URL bio konstanta u
   komponenti, a pad servisa se nije vidio NIGDJE — ovisnost u plaćenom
   proizvodu bez ijednog mjerenja. Testovi čuvaju dvoje: da izvor dolazi iz
   konfiguracije i da se njegov pad zabilježi.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('izvor visina je konfiguracija, a njegov pad se bilježi', () => {
  it('DEM izvor uzima URL, kodiranje i maxzoom iz konfiguracije', () => {
    /* DOKAZ DA PADA: vrati zakucani `tiles={['https://s3.amazonaws.com/…']}`
       i `encoding="terrarium"` — vrijednosti se raziđu s konfiguracijom. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);

    const dem = captured.sources.find((src) => src.id === 'ro-terrain-dem');
    expect(dem.tiles).toEqual([TERRAIN_TILES_URL]);
    expect(dem.encoding).toBe(TERRAIN_ENCODING);
    expect(dem.maxzoom).toBe(TERRAIN_MAXZOOM);
  });

  it('pad izvora visina se ZABILJEŽI, a karta ostaje', () => {
    /* Tiho gutanje je zatečeno stanje i razlog zbog kojeg se pad nikad nije
       vidio. Poruka ide u konzolu, ne kupcu: zasjenjenje je kontekst i njegov
       izostanak ne mijenja nijednu tvrdnju izvještaja.
       DOKAZ DA PADA: makni `onError={handleMapError}` s karte. */
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);

    // eslint-disable-next-line testing-library/no-unnecessary-act
    act(() => {
      captured.map.onError({ sourceId: 'ro-terrain-dem', error: new Error('503') });
    });

    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0].join(' ')).toMatch(/visina/i);
    // Karta se NE ruši i ne nestaje — pad konteksta nije pad proizvoda.
    expect(screen.getByTestId('map')).toBeInTheDocument();
    warn.mockRestore();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Zahtjev vlasnika (1. 9. 2026.): „kategorije prikazi u malo intuitivnijoj
   semi. Kao listu ili nesto" — dvije skupine prekidača (traka + legenda)
   spojene su u JEDAN popis sa sekcijama.
   ═══════════════════════════════════════════════════════════════════════════ */

describe('slojevi su JEDAN popis, ne dvije kontrole', () => {
  it('stara traka prekidača više ne postoji', () => {
    /* DOKAZ DA PADA: vrati `<div className="ro-map-layers">` — dvije skupine
       prekidača opet stoje jedna iznad druge, što je i bila pritužba. */
    const { container } = render(
      <ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />
    );
    expect(container.querySelector('.ro-map-layers')).toBeNull();
    expect(container.querySelector('.ro-layers')).toBeTruthy();
  });

  it('popis ima naslove sekcija za ono čega ima', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={POLYGON_GROUPS}
        contours={CONTOURS}
        showContours
      />
    );
    // „Sadržaji" i „Podloge" su i naslovi sekcija i skupni prekidači, pa se
    // traži barem jedan element s tim tekstom.
    expect(screen.getAllByText('Sadržaji').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Podloge').length).toBeGreaterThan(0);
    expect(screen.getByText('Doseg')).toBeInTheDocument();
  });

  it('sekcija bez ijednog retka se NE crta', () => {
    /* Prazan naslov je obećanje sadržaja kojeg nema.
       DOKAZ DA PADA: makni `if (groups.length === 0 && items.length === 0) return null;`. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.queryByText('Doseg')).toBeNull();
    expect(screen.queryByText('Javni prijevoz')).toBeNull();
  });

  it('skupni prekidač nosi stanje u aria-pressed, ne samo u boji', () => {
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const btn = screen.getByRole('button', { name: 'Sadržaji' });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: 'Sadržaji' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('pristupačno ime skupnog prekidača je gola riječ, bez kvačice', () => {
    /* Kvačica je `aria-hidden`: stanje već nosi `aria-pressed`, pa bi je čitač
       ekrana inače pročitao dvaput („kvačica Sadržaji, pritisnuto").
       DOKAZ DA PADA: makni `aria-hidden` s `.ro-layers-mark` — ime postane
       „☑ Sadržaji" i `{ name: 'Sadržaji' }` više ne pogađa. */
    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    expect(screen.getByRole('button', { name: 'Sadržaji' })).toBeInTheDocument();
  });
});

describe('paleta kategorija je provjerena, ne procijenjena', () => {
  /* Boje kategorija su UGOVOR prema daltonistima, ne ukras.
     Prijašnja paleta je padala: `#4d7c0f` (maslinasta) i `#be123c` (grimizna)
     imale su ΔE 2,6 za deuteranopiju — za oko 8 % muškaraca ista boja, a bile
     su susjedne u paleti pa su ih dvije kategorije redovito dobivale.

     Ovaj test NE računa ΔE (to radi validator iz `dataviz` skilla, pokrenut
     ručno pri izmjeni). Čuva ono što se u kodu može tiho pokvariti: da netko
     „samo malo popravi boju" i vrati par koji je pao.

     DOKAZ DA PADA: vrati `#4d7c0f` ili `#be123c` u `CATEGORY_COLORS`. */
  const BANNED = ['#4d7c0f', '#be123c', '#059669'];

  it('ne sadrži boje koje su pale na provjeri razdvojivosti', () => {
    const src = require('fs').readFileSync(`${__dirname}/ReadOnlyMap.js`, 'utf8');
    const block = src.slice(src.indexOf('const CATEGORY_COLORS'), src.indexOf('const colorForCategory'));
    BANNED.forEach((hex) => expect(block).not.toContain(hex));
  });

  it('ima točno 10 boja — deveta kategorija se ne izmišlja u hodu', () => {
    /* Paleta se dijeli po ostatku (`categoryId % duljina`), pa promjena
       DULJINE prebroji sve kategorije u druge boje. Broj je zato dio ugovora,
       ne slučajnost. */
    const src = require('fs').readFileSync(`${__dirname}/ReadOnlyMap.js`, 'utf8');
    const block = src.slice(src.indexOf('const CATEGORY_COLORS'), src.indexOf('const colorForCategory'));
    expect(block.match(/#[0-9a-f]{6}/gi)).toHaveLength(10);
  });

  it('boja analizirane adrese nije nijedna boja kategorije', () => {
    const src = require('fs').readFileSync(`${__dirname}/ReadOnlyMap.js`, 'utf8');
    const block = src.slice(src.indexOf('const CATEGORY_COLORS'), src.indexOf('const colorForCategory'));
    const css = require('fs').readFileSync(`${__dirname}/report.css`, 'utf8');
    const pin = css.slice(css.indexOf('.ro-map-subject-pin'));
    const pinColor = pin.slice(0, pin.indexOf('}')).match(/#[0-9a-f]{6}/i)[0];
    expect(block.toLowerCase()).not.toContain(pinColor.toLowerCase());
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Cijeli zaslon (zadatak 1, 5. 9. 2026.): „cijeli zaslon guta popis slojeva".

   Bez `containerId` maplibre u cijeli zaslon šalje SAMO spremnik karte, a
   popis slojeva mu je brat — kupcu ostaju krugovi bez ijednog objašnjenja,
   baš na mjestu gdje mu legenda najviše treba (mobitel, 380 px).

   DOKAZ DA PADA: makni `containerId={wrapId}` s `<FullscreenControl>` —
   `containerId` postane undefined, `getElementById(undefined)` vrati null i
   obje tvrdnje padaju.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('cijeli zaslon obuhvaća i popis slojeva', () => {
  it('cilj cijelog zaslona je omotač koji SADRŽI popis slojeva', () => {
    render(
      <ReadOnlyMap
        location={LOCATION}
        pointGroups={POINT_GROUPS}
        polygonGroups={POLYGON_GROUPS}
      />
    );

    const targetId = captured.fullscreen?.containerId;
    expect(targetId).toBeTruthy();

    const target = document.getElementById(targetId);
    expect(target).not.toBeNull();
    // Popis slojeva mora biti UNUTAR cilja: inače ga cijeli zaslon ostavi vani.
    const layers = screen.getByRole('group', { name: 'Slojevi na karti' });
    expect(target.contains(layers)).toBe(true);
    // I sama karta — cilj je omotač, ne samo jedan od njegovih dijeva.
    expect(target.querySelector('.ro-map')).not.toBeNull();
  });

  it('dvije karte na stranici imaju različite ciljeve (usporedba lokacija)', () => {
    const { unmount } = render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const first = captured.fullscreen?.containerId;
    unmount();

    render(<ReadOnlyMap location={LOCATION} pointGroups={POINT_GROUPS} />);
    const second = captured.fullscreen?.containerId;

    // `useId` po instanci: zajednički bi id značio da obje kontrole otvaraju
    // u istu (prvu) kartu, a druga ostala bez cilja.
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });
});

