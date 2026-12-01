/**
 * ScoreTuner (zadaća „ekran za ugađanje ocjene — slajderi + karta").
 *
 * Testovi čuvaju UGOVOR, ne izgled:
 *  • klizač šalje CategoryOverrides (APSOLUTNE zamjene), nikad
 *    CategoryImportance (množitelje — oni ne znaju ugoditi oblik krivulje);
 *  • debounce 250 ms: tri brza pomaka = JEDAN zahtjev po lokaciji;
 *  • POI-ji se dohvaćaju JEDNOM po prikvačenoj lokaciji — pomak klizača ne
 *    smije pokrenuti get-points (to je test koji čuva brzinu ekrana);
 *  • „Primijeni" šalje CIJELI objekt (id + userFriendlyName — njegovo
 *    izostavljanje briše kupčev hrvatski naziv, kvar upravo popravljen) i to
 *    samo za DIRANE kategorije;
 *  • ekran radi na 'api' izvoru i kad je globalna postavka 'hex'.
 *
 * PROVIDER: mrežni sloj je mockan globalnim `fetch` routerom — komponenta se
 * montira pravom, a svaki poziv se hvata po URL-u.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const captured = { map: null, requests: [] };

jest.mock('react-map-gl/maplibre', () => ({
  __esModule: true,
  default: (props) => {
    captured.map = props;
    return <div data-testid="map" />;
  },
  Marker: ({ children }) => <div data-testid="marker">{children}</div>,
  NavigationControl: () => <div data-testid="ctl-nav" />,
}));

// eslint-disable-next-line import/first
import ScoreTuner from './ScoreTuner';
// eslint-disable-next-line import/first
import { setUserScoringSourceOverride } from '../config/scoringConfig';

/** Kategorije kao iz GET /category — CIJELI objekti (payload mora nositi sve). */
const CATEGORIES = [
  {
    id: 1,
    name: 'Osnovne skole',
    userFriendlyName: 'Osnovne škole',
    defaultWeight: 8,
    totalScoreWeight: 6,
    distanceDecayFactorKm: 0.8,
    topNPois: 5,
    referenceAccessibilityA: 1.0,
    noPresentWeight: 0,
    penalizeAbsence: false,
    isNegative: false,
    semanticTags: ['education'],
  },
  {
    id: 2,
    name: 'Parkovi',
    userFriendlyName: 'Parkovi',
    defaultWeight: 6,
    totalScoreWeight: 5,
    distanceDecayFactorKm: 0.8,
    topNPois: 5,
    referenceAccessibilityA: 1.0,
    noPresentWeight: 0,
    penalizeAbsence: false,
    isNegative: false,
    semanticTags: ['green'],
  },
];

const HTRS_POINT = [458900, 5074700]; // HTRS96 metri blizu Zagreba

const POI_POINTS_BODY = [
  {
    categoryId: 1,
    categoryName: 'Osnovne škole',
    columnNames: ['Naziv'],
    pointGenericModel: Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      geometry: { type: 'Point', coordinates: [458900 + i * 5, 5074700 + i * 5] },
      columnValues: [`Škola ${i}`],
    })),
  },
];

/* POI fixturi ostaju samo za rute koje ekran više ne zove — router ih drži da
   bi test „ekran UOPĆE ne dohvaća POI-je" imao što ne pogoditi. */
const POI_POLYGONS_BODY = [];

/** Fetch router: for-location (ocjena) / category (GET, PUT). */
const installRouter = () => {
  captured.requests = [];
  global.fetch = jest.fn(async (url, init) => {
    const u = String(url);
    captured.requests.push({ url: u, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });

    if (u.endsWith('/category')) {
      return { ok: true, status: 200, json: async () => CATEGORIES };
    }
    if (u.match(/\/category\/\d+$/) && init?.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (u.includes('/Config/get-points')) {
      return { ok: true, status: 200, json: async () => POI_POINTS_BODY };
    }
    if (u.includes('/Config/get-polygons')) {
      return { ok: true, status: 200, json: async () => POI_POLYGONS_BODY };
    }
    if (u.includes('/Score/for-location')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          totalScore: 5.5,
          penaltyApplied: null,
          /* Poredak po OCJENI je namjerno OBRNUT od poretka po UDJELU:
             samo tako test „poredano po udjelu" može pasti ako netko sortira
             po `score`. Jedna kategorija je i negativna, radi obrnute skale. */
          categories: [
            { categoryId: 3, categoryName: 'Tržnice', userFriendlyName: 'Tržnice',
              score: 9.1, weightPercent: 5, count: 2, includeInTotals: true },
            { categoryId: 1, categoryName: 'Osnovne škole', userFriendlyName: 'Obrazovne ustanove',
              score: 5.5, weightPercent: 40, count: 10, includeInTotals: true },
            { categoryId: 2, categoryName: 'Buka', userFriendlyName: 'Buka',
              score: 7.2, weightPercent: 25, count: 1, isNegative: true, includeInTotals: true },
            { categoryId: 9, categoryName: 'Razno', userFriendlyName: 'Razno',
              score: 4.0, weightPercent: 1, count: 1, includeInTotals: false },
          ],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
};

const calcRequests = () => captured.requests.filter((r) => r.url.includes('/Score/for-location'));
const poiRequests = () => captured.requests.filter((r) => r.url.includes('Config/get-points'));

const addPinByMapClick = () => {
  act(() => {
    captured.map.onClick({ lngLat: { lat: 45.81, lng: 15.97 } });
  });
};

const moveSlider = (catId, field, value) => {
  const input = screen.getAllByRole('slider').find(
    (el) => el.getAttribute('aria-label')?.includes(field)
  );
  fireEvent.change(input, { target: { value: String(value) } });
};

const flushDebounce = async () => {
  act(() => { jest.advanceTimersByTime(260); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

const waitForPinReady = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  await waitFor(() => expect(calcRequests().length).toBeGreaterThan(0));
};

describe('ScoreTuner — prikvačene lokacije i klizači', () => {
  beforeEach(() => {
    captured.map = null;
    captured.requests = [];
    installRouter();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('pomak klizača šalje CategoryOverrides, NE CategoryImportance', async () => {
    /* DOKAZ DA PADA: zamijeni `categoryOverrides` s `categoryImportance` u
       zahtjevu ScoreTunera — množitelji ne znaju ugoditi oblik krivulje i
       test padne na odsutnosti overridea. */
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();

    captured.requests = [];
    moveSlider(1, 'Težina', 3);
    await flushDebounce();

    const body = calcRequests()[0]?.body;
    expect(body).toBeTruthy();
    // SAMO dirano polje: 'null znači uzmi iz baze' — netaknuti
    // noPresentWeight NE smije biti u payloadu.
    expect(body.categoryOverrides).toEqual({ '1': { totalScoreWeight: 3 } });
    /* `null`, ne `undefined`: novi klijent šalje izričito „nema množitelja"
       umjesto da polje izostavi. Tvrdnja je ista — tuner ugađa APSOLUTNE
       parametre, a ne skalira postojeće težine. */
    expect(body.categoryImportance).toBeNull();
  });

  it('dvije prikvačene lokacije → DVA zahtjeva po pomaku, oba s istim overrideom', async () => {
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();
    addPinByMapClick();
    await waitForPinReady();

    captured.requests = [];
    moveSlider(1, 'Težina', 4);
    await flushDebounce();

    const reqs = calcRequests();
    expect(reqs).toHaveLength(2);
    expect(reqs[0].body.categoryOverrides).toEqual(reqs[1].body.categoryOverrides);
  });

  it('debounce: tri brza pomaka daju JEDAN zahtjev po lokaciji', async () => {
    /* DOKAZ DA PADA: makni debounce (recalc odmah na onChange) — tri pomaka
       triput pokrenu izračun i test padne. */
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();

    captured.requests = [];
    moveSlider(1, 'Težina', 2);
    moveSlider(1, 'Težina', 5);
    moveSlider(1, 'Težina', 8);
    await flushDebounce();

    expect(calcRequests()).toHaveLength(1);
    expect(calcRequests()[0].body.categoryOverrides['1'].totalScoreWeight).toBe(8);
  });

  it('ekran UOPĆE ne dohvaća POI-je — ulaz gradi server', async () => {
    /* Do 6. 9. 2026. je tuner sam slagao POI grupe i slao ih u izračun. Bio je
       to TREĆI sastavljač ulaza u sustavu (uz `ScoreResults.js` i
       `CustomerScoreService`) i upravo je zato ista adresa davala tri
       različite ocjene.

       Sada ulaz gradi `POST /api/Score/for-location`. Ovaj test čuva da se
       klijentski dohvat ne vrati — jer bi s njim došlo i razilaženje.

       DOKAZ DA PADA: vrati `fetchLocationPois` u `addPin` — pojavi se poziv na
       `/Config/get-points` i test pocrveni. */
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();

    /* ⚠ NE briše se `captured.requests` prije provjere. Prva verzija ovog
       testa jest — i time je gledala samo pomak klizača, pa je dohvat pri
       PRIKVAČIVANJU prolazio nezapaženo. Mutacija ga nije obarala; test je
       tvrdio više nego što je provjeravao. */
    moveSlider(1, 'Težina', 4);
    await flushDebounce();

    // Nijedan poziv na POI rute — ni pri prikvačivanju ni pri pomaku.
    expect(poiRequests()).toHaveLength(0);
    expect(captured.requests.filter((r) => r.url.includes('/Config/get-polygons'))).toHaveLength(0);
    expect(calcRequests().length).toBeGreaterThan(0);
  });
});

describe('ScoreTuner — spremanje (Primijeni / Odbaci)', () => {
  beforeEach(() => {
    captured.map = null;
    captured.requests = [];
    installRouter();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const addPinAndTune = async () => {
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();
    moveSlider(1, 'Težina', 3);
    await flushDebounce();
  };

  it('„Primijeni" šalje userFriendlyName, id i CIJELI objekt — samo za dirane', async () => {
    /* DOKAZ DA PADA: izostavi `userFriendlyName` iz payloada — backend
       preslikava polje po polje i kupčev hrvatski naziv ode na null (kvar
       upravo popravljen u CategoryManageru). */
    await addPinAndTune();

    fireEvent.click(screen.getByRole('button', { name: /Primijeni/ }));
    await waitFor(() => {
      expect(captured.requests.some((r) => r.method === 'PUT')).toBe(true);
    });

    const puts = captured.requests.filter((r) => r.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toContain('/category/1');
    expect(puts[0].body.id).toBe(1);
    expect(puts[0].body.userFriendlyName).toBe('Osnovne škole');
    // Dirano polje je prepisano:
    expect(puts[0].body.totalScoreWeight).toBe(3);
    // Kategorija 2 NIJE dirana — PUT za nju ne smije postojati.
    expect(puts.some((r) => r.url.includes('/category/2'))).toBe(false);
  });

  it('„Odbaci" vraća klizače na vrijednosti iz baze', async () => {
    /* DOKAZ DA PADA: ne.dirano — makni `setDrafts({})`/`setTouched({})` iz
       `discardTuning` — klizač ostane na 3 i tvrdnja padne. */
    await addPinAndTune();

    moveSlider(1, 'Težina', 3);
    fireEvent.click(screen.getByRole('button', { name: 'Odbaci' }));

    const input = screen.getAllByRole('slider').find(
      (el) => el.getAttribute('aria-label') === 'Osnovne škole — Težina'
    );
    expect(input).toHaveValue('6'); // vrijednost iz baze
  });

  it('radi na API izvoru i kad je globalna postavka hex', async () => {
    /* hex je precomputed i NE reagira na težine — tuner ga mora zaobići.
       DOKAZ DA PADA: makni `{ source: 'api' }` iz poziva servisa — grana po
       globalnoj postavci pošalje zahtjev na /hexscore/location i test padne. */
    setUserScoringSourceOverride('hex');
    await addPinAndTune();

    await flushDebounce();
    expect(calcRequests().length).toBeGreaterThan(0);
    expect(captured.requests.some((r) => r.url.includes('/hexscore/location'))).toBe(false);
    setUserScoringSourceOverride(null);
  });
});


describe('ScoreTuner — razrada ocjene', () => {
  beforeEach(() => {
    captured.map = null;
    captured.requests = [];
    installRouter();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /* „Ocjene su čudne iskreno koje vidim" — vlasnik, 6. 9. 2026.
     Ekran je pokazivao da je ocjena pala s 5,80 na 5,40 i ništa više. Razrada
     po kategorijama STIŽE U ISTOM ODGOVORU (`calculate-science` vraća
     `categories` s `score`, `weightPercent`, `count`), a odbacivala se.

     DOKAZ DA PADAJU: makni `cats:` iz oba `setPins` — gumb „Zašto ova ocjena?"
     se ne pojavi jer je uvjetovan `pin.cats`. */

  it('nudi razradu tek kad ima prikvačenu lokaciju s kategorijama', async () => {
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();
    expect(await screen.findByRole('button', { name: /Zašto ova ocjena/i })).toBeInTheDocument();
  });

  it('razrada je poredana po UDJELU, ne po ocjeni', async () => {
    /* Kategorija s ocjenom 10 i udjelom 0,1 % ne objašnjava ništa; ona s
       ocjenom 3 i udjelom 9 % objašnjava sve. Zato `weightPercent` silazno.
       DOKAZ DA PADA: sortiraj po `score`. */
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();
    fireEvent.click(await screen.findByRole('button', { name: /Zašto ova ocjena/i }));

    const imena = [...document.querySelectorAll('.st-bd-name')].map((n) => n.textContent);
    expect(imena.length).toBeGreaterThan(1);
    const udjeli = [...document.querySelectorAll('.st-bd-share')]
      .map((n) => parseInt(n.textContent, 10));
    const sortirani = [...udjeli].sort((a, b) => b - a);
    expect(udjeli).toEqual(sortirani);
    // Kategorija izvan zbrojeva ne objašnjava ocjenu — ne smije biti u razradi.
    expect(imena).not.toContain('Razno');
  });

  it('razrada se otvara po JEDNOJ lokaciji', async () => {
    /* Tri otvorene razrade od po 12 redaka su opet zid brojki.
       DOKAZ DA PADA: drži `openBreakdown` kao skup umjesto jedne vrijednosti. */
    render(<ScoreTuner />);
    addPinByMapClick();
    await waitForPinReady();
    const gumb = await screen.findByRole('button', { name: /Zašto ova ocjena/i });
    fireEvent.click(gumb);
    expect(document.querySelectorAll('.st-breakdown').length).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: /Sakrij razradu/i }));
    expect(document.querySelectorAll('.st-breakdown').length).toBe(0);
  });
});


/* UKLONJEN: „ScoreTuner — sadržavanje poligona".
 *
 * Test je 6. 9. 2026. čuvao da tuner šalje po-poligonsku zastavicu umjesto
 * grupne. Postao je bespredmetan istog dana: klijent više uopće ne slaže
 * poligone — ulaz gradi server (`POST /api/Score/for-location`).
 *
 * Pravilo koje je taj test čuvao živi dalje, ali na jednom mjestu i za sve
 * pozivatelje: `Core.Geo.PolygonOverlap.ContainsLocation`, testovi u
 * `DreamDwell.Tests/PolygonContainmentSharedTests.cs`. Ondje je i strože —
 * pokriva prag preklapanja i centroidnu rezervu, što se s klijenta nije ni
 * moglo provjeriti. */
