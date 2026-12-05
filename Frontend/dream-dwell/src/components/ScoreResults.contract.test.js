/**
 * `/map` — ugovor o tome ODAKLE dolazi ocjena.
 *
 * ZAŠTO OVAJ TEST POSTOJI
 * ───────────────────────
 * Ista adresa je davala različitu ocjenu na `/map`, `/analiza` i na ekranu za
 * ugađanje, jer se ULAZ za izračun sastavljao na tri mjesta
 * (`NALAZ-cetiri-ocjene.md`). Karta je bila zadnji preostali sastavljač: slagala
 * je `pointPois`/`polygonPois` iz markera na karti i slala ih na
 * `calculate-science`.
 *
 * Testovi zato čuvaju ugovor, ne izgled:
 *  • karta zove `POST /Score/for-location` i NIKAD ne šalje POI-je u tijelu —
 *    ovo je jedini test koji sprječava povratak trećeg sastavljača;
 *  • odabrani tlocrt zgrade putuje u zahtjev (bez njega sadržavanje zone ide po
 *    točki, a to je za rizične kategorije razlika od nekoliko bodova);
 *  • ocjena se računa i kad karta NEMA nijedan marker — prije je uvjet
 *    `hasPoiData` u toj situaciji ostavljao ekran bez ocjene;
 *  • u `hybrid` načinu ukupna ocjena dolazi IZ API-ja, a iz hexa samo
 *    percentili; pad hexa (404) ne smije ostaviti lokaciju bez ocjene.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';

// eslint-disable-next-line import/first
import ScoreResults from './ScoreResults';
// eslint-disable-next-line import/first
import { setUserScoringSourceOverride } from '../config/scoringConfig';

const LOCATION = { lat: 45.8131, lon: 15.9775 };

const FOOTPRINT = {
  type: 'Polygon',
  coordinates: [[[15.977, 45.813], [15.978, 45.813], [15.978, 45.814], [15.977, 45.813]]],
};

/** Markeri kakve karta drži — smiju postojati, ali NE SMIJU otići u ocjenu. */
const MARKERS = [
  {
    categoryId: 1,
    categoryName: 'Osnovne škole',
    includeInTotals: true,
    markers: [{ reprojectedX: 15.977, reprojectedY: 45.813, latitude: 45.813, longitude: 15.977 }],
  },
];

const SCORE_BODY = {
  totalScore: 6.4,
  penaltyApplied: null,
  footprintSource: 'client',
  categories: [
    {
      categoryId: 1,
      categoryName: 'Osnovne škole',
      userFriendlyName: 'Osnovne škole',
      score: 6.4,
      weightPercent: 100,
      count: 3,
      includeInTotals: true,
    },
  ],
};

const HEX_BODY = {
  h3Index: '8a1e0d2b',
  totalScore: 9.9, // NAMJERNO drukčije od API-ja — ako se ikad prikaže, test pada
  percentileRank: 82,
  primaryZoneKey: 'city_zagreb',
  zonePercentiles: { city_zagreb: 82 },
  categoryScores: {},
};

const captured = { requests: [] };

/** @param {{ hexOk?: boolean, source?: string }} opts */
const installRouter = ({ hexOk = true, source = 'api' } = {}) => {
  captured.requests = [];
  global.fetch = jest.fn(async (url, init) => {
    const u = String(url);
    captured.requests.push({
      url: u,
      method: init?.method || 'GET',
      body: init?.body ? JSON.parse(init.body) : null,
    });

    if (u.includes('/config/client-scoring')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          locationScoreSource: source,
          hexResolution: 10,
          hexScoringVersion: '1.2',
          zoneRanking: null,
        }),
      };
    }
    if (u.includes('/Score/for-location')) {
      return { ok: true, status: 200, json: async () => SCORE_BODY };
    }
    if (u.includes('/hexscore/location')) {
      return hexOk
        ? { ok: true, status: 200, json: async () => HEX_BODY }
        : { ok: false, status: 404, text: async () => 'no hex', json: async () => ({}) };
    }
    if (u.includes('/AiInsight')) {
      return { ok: true, status: 200, json: async () => ({ configured: false }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
};

const scoreCalls = () => captured.requests.filter((r) => r.url.includes('/Score/for-location'));

/** Ukupna ocjena kako je ekran ispiše. Broj i „/10" su zasebni čvorovi, pa
 *  `getByText('6,4')` ne pogađa — čita se cijeli tekst istaknutog bloka. */
const totalText = (container) =>
  container.querySelector('.score-total-prominent')?.textContent ?? '';

const renderMapScores = (props = {}) =>
  render(
    <ScoreResults
      location={LOCATION}
      genericMarkers={MARKERS}
      genericTypedMarkers={[]}
      configPolygons={[]}
      buildingGeometry={FOOTPRINT}
      categoryMetaById={{}}
      {...props}
    />
  );

beforeEach(() => {
  setUserScoringSourceOverride(null);
  window.localStorage.clear();
  jest.resetModules();
});

afterEach(() => {
  jest.clearAllMocks();
});

describe('/map ocjenu traži od servera', () => {
  test('zove Score/for-location i NE šalje POI-je u tijelu', async () => {
    installRouter();
    renderMapScores();

    await waitFor(() => expect(scoreCalls().length).toBeGreaterThan(0));

    const req = scoreCalls()[0];
    expect(req.method).toBe('POST');

    /* DOKAZ DA PADA: vrati u ScoreResults sastavljanje `pointPoiGroups` i poziv
       `calculateScoresFromData` — tijelo opet dobije pointPois/polygonPois i
       ove tri tvrdnje puknu. */
    expect(req.body).not.toHaveProperty('pointPois');
    expect(req.body).not.toHaveProperty('polygonPois');
    expect(
      captured.requests.some((r) => r.url.includes('/Score/calculate-science'))
    ).toBe(false);
  });

  test('odabrani tlocrt zgrade putuje u zahtjev', async () => {
    installRouter();
    renderMapScores();

    await waitFor(() => expect(scoreCalls().length).toBeGreaterThan(0));
    expect(scoreCalls()[0].body.buildingGeometry).toEqual(FOOTPRINT);
  });

  test('ocjena se računa i bez ijednog markera na karti', async () => {
    installRouter();
    renderMapScores({ genericMarkers: [], genericTypedMarkers: [], configPolygons: [] });

    /* DOKAZ DA PADA: vrati `hasPoiData` uvjet — bez markera se poziv nikad ne
       pošalje i ekran ostane bez ocjene, iako server zna izračunati. */
    await waitFor(() => expect(scoreCalls().length).toBeGreaterThan(0));
  });
});

describe('hybrid: ocjena iz API-ja, percentili iz hexa', () => {
  test('ukupna ocjena je API-jeva, ne hexova', async () => {
    installRouter({ source: 'hybrid' });
    const { container } = renderMapScores();

    await waitFor(() => expect(scoreCalls().length).toBeGreaterThan(0));

    /* Hex nudi 9,9, API 6,4. Hexov total je 15-minutni gradski indeks i ne čita
       nijednu težinu iz `Categories` — kad bi se prikazao, zbroj kategorija se
       ne bi slagao s ukupnom ocjenom. */
    await waitFor(() => expect(totalText(container)).toContain('6,4'));
    expect(container.textContent).not.toContain('9,9');
  });

  test('pad hexa (404) ne ostavlja lokaciju bez ocjene', async () => {
    installRouter({ source: 'hybrid', hexOk: false });
    const { container } = renderMapScores();

    /* DOKAZ DA PADA: makni `.catch()` oko hex fetcha u
       `scoreForLocationWithZones` — 404 se pretvori u grešku i ocjena nestane. */
    await waitFor(() => expect(totalText(container)).toContain('6,4'));
  });
});
