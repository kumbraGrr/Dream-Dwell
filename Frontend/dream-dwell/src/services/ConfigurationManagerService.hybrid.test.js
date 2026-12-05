/**
 * Hibridni izvor ocjene: OCJENA IZ API-ja, PERCENTILI IZ HEXA.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Vlasnik je 6. 9. 2026. prijavio da ista lokacija u analizi daje 8,0, a na
 * ekranu za ugađanje 4,7. Nije bio kvar u izračunu nego DVA RAZLIČITA MODELA:
 *
 *   • `hex_scores` je od v2 „Transform Transport 15-minute City Score"
 *     (`backend/Scripts/hex_scores/HEX_SCORE_V2_REFERENCE.md`): osam makrogrupa
 *     JEDNAKE važnosti, najbliža udaljenost → vrijeme hoda → `exp(-λt)`.
 *     Ne čita NIJEDNU težinu iz `Categories`.
 *   • znanstveni model (`POST /Score/calculate-science`) čita sve težine, i
 *     njime se računa ono što KUPAC dobiva
 *     (`CustomerScoreController` → `IScienceScoreCalculator`, uvijek).
 *
 * Zatečeni `hybrid` je uzimao kategorije iz API-ja, a ukupnu ocjenu iz hexa —
 * pa se zbroj prikazanih kategorija nije slagao s prikazanom ocjenom, a
 * operater na `/map` je prosuđivao lokaciju po metrici koju kupac nikad ne vidi.
 *
 * Sada: ocjena i kategorije iz API-ja, a iz hexa samo ono što samo on ima —
 * percentili, zona i h3.
 *
 * DOKAZI DA PADAJU (svaki provjeren mutacijom i vraćen):
 *  • „ukupna ocjena dolazi iz API-ja" — vrati `totalScore: total` gdje je
 *    `total = hexNorm.totalScore`: ocjena postane hexova i test padne.
 *  • „percentili dolaze iz hexa" — makni `percentileRank` iz odgovora.
 *  • „pad hexa ne ruši ocjenu" — vrati `throw` na `!hexRes.ok`.
 */

import ConfigurationManagerService from './ConfigurationManagerService';

jest.mock('../config/scoringConfig', () => ({
  getEffectiveScoringConfig: jest.fn(),
  normalizeHexLocationToScienceResult: (dto) => ({
    totalScore: dto.totalScore,
    percentileRank: dto.percentileRank,
    primaryZoneKey: dto.primaryZoneKey ?? null,
    zonePercentiles: dto.zonePercentiles ?? null,
    h3Index: dto.h3Index ?? null,
    _imputedMeta: null,
  }),
}));

// eslint-disable-next-line import/first
import { getEffectiveScoringConfig } from '../config/scoringConfig';

const API_ODGOVOR = {
  totalScore: 4.7,
  categories: [
    { categoryId: 1, categoryName: 'Osnovne škole', score: 4.2 },
    { categoryId: 2, categoryName: 'Parkovi', score: 5.1 },
  ],
};

/** Hex daje BITNO drukčiju ocjenu — to je i bit prijave (8,0 naspram 4,7). */
const HEX_ODGOVOR = {
  totalScore: 8.0,
  percentileRank: 93,
  primaryZoneKey: 'city_zagreb',
  zonePercentiles: { city_zagreb: 93 },
  h3Index: '8a1e2b3c4d5ffff',
};

const ZAHTJEV = {
  location: { latitude: 45.81, longitude: 15.98 },
  pointPois: [],
  polygonPois: [],
};

const installFetch = ({ hexOk = true, hexStatus = 200 } = {}) => {
  global.fetch = jest.fn(async (url) => {
    if (String(url).includes('calculate-science')) {
      return { ok: true, status: 200, json: async () => API_ODGOVOR };
    }
    if (String(url).includes('hexscore/location')) {
      return hexOk
        ? { ok: true, status: 200, json: async () => HEX_ODGOVOR }
        : { ok: false, status: hexStatus, text: async () => 'nema podataka' };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
};

describe('hibridni izvor: ocjena iz API-ja, percentili iz hexa', () => {
  let service;

  beforeEach(() => {
    getEffectiveScoringConfig.mockReturnValue({
      locationScoreSource: 'hybrid',
      hexResolution: 10,
      hexScoringVersion: '1.1',
    });
    installFetch();
    service = new ConfigurationManagerService();
  });

  it('ukupna ocjena dolazi iz API-ja, NE iz hexa', async () => {
    const res = await service.calculateScoresFromData(ZAHTJEV);

    // 4,7 je znanstveni model (isti koji dobiva kupac); 8,0 je 15-minutni indeks.
    expect(res.totalScore).toBe(4.7);
    expect(res.totalScore).not.toBe(8.0);
  });

  it('kategorije dolaze iz API-ja', async () => {
    const res = await service.calculateScoresFromData(ZAHTJEV);
    expect(res.categories).toHaveLength(2);
    expect(res.categories[0].categoryName).toBe('Osnovne škole');
  });

  it('percentili i zona dolaze iz hexa — to je jedino što samo on ima', async () => {
    const res = await service.calculateScoresFromData(ZAHTJEV);
    expect(res.percentileRank).toBe(93);
    expect(res.primaryZoneKey).toBe('city_zagreb');
    expect(res.h3Index).toBe('8a1e2b3c4d5ffff');
  });

  it('pad hexa NE ruši ocjenu — percentili se izostave', async () => {
    /* Prije je 404 („nema precomputed hexa za ovu lokaciju") bacao grešku i
       lokacija nije dobivala NIKAKVU ocjenu, iako je API uredno odgovorio.
       Pravilo projekta: izostavi, ne procjenjuj. */
    installFetch({ hexOk: false, hexStatus: 404 });

    const res = await service.calculateScoresFromData(ZAHTJEV);

    expect(res.totalScore).toBe(4.7);
    expect(res.categories).toHaveLength(2);
    expect(res.percentileRank).toBeNull();
    expect(res.zonePercentiles).toBeNull();
  });

  it('pad API-ja i dalje JEST greška — ocjene tada doista nema', async () => {
    global.fetch = jest.fn(async (url) => (
      String(url).includes('calculate-science')
        ? { ok: false, status: 500, text: async () => 'boom' }
        : { ok: true, status: 200, json: async () => HEX_ODGOVOR }
    ));

    await expect(service.calculateScoresFromData(ZAHTJEV)).rejects.toThrow();
  });
});
