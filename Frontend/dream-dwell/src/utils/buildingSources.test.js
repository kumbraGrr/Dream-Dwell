/**
 * Lanac izvora: naša baza, pa tek onda OpenStreetMap.
 *
 * ZAŠTO SE OVO TESTIRA, A NE SAMO PROČITA
 * ───────────────────────────────────────
 * Svaka od tri greške ovdje je TIHA — scena se svejedno nacrta i izgleda
 * uredno:
 *
 *   • zovu se OBA izvora → plaćamo Overpass i kad imamo vlastite podatke, a
 *     zgrade se udvostruče ondje gdje se pokrivanja preklapaju;
 *   • rezerva se NE pokrene na praznom odgovoru → prva adresa izvan pokrivenog
 *     područja dobije praznu 3D sekciju umjesto OSM prikaza;
 *   • izvor se krivo upiše → napomena ispod karte tvrdi da su visine izmjerene
 *     kad su procijenjene, i to u dokumentu koji je netko platio.
 *
 * PROVJERENO DA PADAJU: test „baza vrati zgrade → OSM se NE zove" pao je kad
 * sam maknuo `if (buildings.length > 0) return …`; test o izvoru pao je kad sam
 * `BUILDING_SOURCE.DGU` privremeno zamijenio s `OSM`.
 */

jest.mock('./osmBuildings', () => ({
  fetchOsmBuildings: jest.fn(),
}));

// eslint-disable-next-line import/first
import { fetchBuildingsForScene, BUILDING_SOURCE } from './buildingSources';
// eslint-disable-next-line import/first
import { fetchOsmBuildings } from './osmBuildings';

const LOC = { lat: 45.81, lon: 15.97, radiusM: 250 };

/** Prsten oko lokacije — četiri točke i zatvaranje, kao što šalje backend. */
const RING = [
  [15.9700, 45.8100],
  [15.9702, 45.8100],
  [15.9702, 45.8102],
  [15.9700, 45.8102],
  [15.9700, 45.8100],
];

const dbRow = (over = {}) => ({
  id: 42,
  ring: RING,
  height: 18.4,
  baseElevationM: 116.5,
  areaM2: 1249.8,
  cLat: 45.8101,
  cLon: 15.9701,
  distM: 12.3,
  heightIsEstimated: false,
  ...over,
});

const osmBuilding = (over = {}) => ({
  id: 'way/999',
  ring: RING,
  height: 10,
  levels: null,
  cLat: 45.8101,
  cLon: 15.9701,
  areaM2: 1200,
  distM: 20,
  heightIsEstimated: true,
  ...over,
});

beforeEach(() => {
  fetchOsmBuildings.mockResolvedValue([osmBuilding()]);
});

describe('baza ima podatke', () => {
  it('uzima ih i NE zove Overpass', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([dbRow()]);
    const res = await fetchBuildingsForScene({ ...LOC, fetchFromDb });

    expect(res.source).toBe(BUILDING_SOURCE.DGU);
    expect(res.buildings).toHaveLength(1);
    /* Ovo je pola razloga zbog kojeg lanac postoji: Overpass je vanjski servis
       s ograničenjem, i zvati ga kad imamo vlastite podatke znači trošiti tuđu
       kvotu bez ijedne koristi. */
    expect(fetchOsmBuildings).not.toHaveBeenCalled();
  });

  it('visina je izmjerena, ne procijenjena', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([dbRow()]);
    const [b] = (await fetchBuildingsForScene({ ...LOC, fetchFromDb })).buildings;

    expect(b.height).toBe(18.4);
    // Razlika nosi napomenu ispod karte; `true` bi ondje napisalo neistinu.
    expect(b.heightIsEstimated).toBe(false);
  });

  it('identitet iz baze se ne može zamijeniti s OSM identitetom', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([dbRow({ id: 999 })]);
    const [b] = (await fetchBuildingsForScene({ ...LOC, fetchFromDb })).buildings;

    /* `findBuildingAtPoint` i `subjectId` biraju zgradu po `id`. Goli broj 999
       iz baze i OSM-ov `way/999` su različite zgrade; bez prefiksa bi snimka
       znala istaknuti krivu. */
    expect(b.id).toBe('dgu/999');
    expect(b.id).not.toBe(999);
  });

  it('polumjer i točka se predaju dohvatu nepromijenjeni', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([dbRow()]);
    await fetchBuildingsForScene({ ...LOC, fetchFromDb });

    expect(fetchFromDb).toHaveBeenCalledWith({ lat: 45.81, lon: 15.97, radiusM: 250 });
  });
});

describe('baza nema podatke za tu adresu', () => {
  it('prazan odgovor pokreće rezervu — to je rub pokrivenosti, ne kvar', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([]);
    const res = await fetchBuildingsForScene({ ...LOC, fetchFromDb });

    // DGU pokriva Zagreb; prva adresa izvan njega inače bi ostala bez 3D-a.
    expect(fetchOsmBuildings).toHaveBeenCalledWith(45.81, 15.97, 250);
    expect(res.source).toBe(BUILDING_SOURCE.OSM);
    expect(res.buildings).toHaveLength(1);
  });

  it('redci bez upotrebljive geometrije ili visine se ne broje kao pokrivenost', async () => {
    const fetchFromDb = jest.fn().mockResolvedValue([
      dbRow({ ring: [[15.97, 45.81]] }),   // prekratak prsten
      dbRow({ height: 0 }),                // nema visine
      dbRow({ height: null }),
    ]);
    const res = await fetchBuildingsForScene({ ...LOC, fetchFromDb });

    /* Da se ovakvi redci broje, rezerva se ne bi pokrenula i scena bi ostala
       prazna — a baza bi „imala podatke". */
    expect(res.source).toBe(BUILDING_SOURCE.OSM);
  });

  it('pad baze pokreće rezervu i ostavlja trag u konzoli', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetchFromDb = jest.fn().mockRejectedValue(new Error('HTTP 500'));
      const res = await fetchBuildingsForScene({ ...LOC, fetchFromDb });

      expect(res.source).toBe(BUILDING_SOURCE.OSM);
      /* Bez zapisa bi se rezerva tiho pretvorila u glavni put: sve radi, sve
         izgleda isto, a mi mjesecima ne bismo znali da vlastitu tablicu uopće
         ne koristimo. */
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('bez predanog dohvata ide ravno na OSM, bez posebne grane u pozivatelju', async () => {
    const res = await fetchBuildingsForScene({ ...LOC });
    expect(res.source).toBe(BUILDING_SOURCE.OSM);
  });
});

describe('oba izvora padnu', () => {
  it('greška se propušta pozivatelju umjesto da se proguta', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetchFromDb = jest.fn().mockRejectedValue(new Error('baza'));
      fetchOsmBuildings.mockRejectedValue(new Error('Overpass 429'));

      /* Pozivatelj iz ovoga radi `sceneState = 'failed'` i poruku „izvor je
         zauzet". Da se greška ovdje proguta i vrati prazno, kupac bi dobio
         „ova adresa nema tlocrta" — što je neistina o njegovoj adresi. */
      await expect(fetchBuildingsForScene({ ...LOC, fetchFromDb }))
        .rejects.toThrow('Overpass 429');
    } finally {
      warn.mockRestore();
    }
  });
});
