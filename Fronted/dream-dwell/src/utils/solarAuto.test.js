/**
 * Osunčanost bez karte.
 *
 * Sekcija je dosad dolazila isključivo iz `SolarLayer`, kroz lanac od pet
 * karika; dovoljno je bilo da jedna nedostaje pa tiho izostane, i upravo se to
 * dogodilo. Ovdje se čuva ono što je onda nedostajalo: da izračun ne ovisi ni o
 * čemu osim o koordinatama, i da prazan rezultat bude `null`, a ne polovična
 * tablica.
 */

import { buildSolarForReport } from './solarAuto';
import { solarSectionTitle, solarHeadline, solarNotes } from './solarReport';
import { fetchBuildingsForScene } from './buildingSources';

jest.mock('./buildingSources', () => ({
  fetchBuildingsForScene: jest.fn(),
  fetchInternalBuildingHeights: jest.fn(),
}));

const LAT = 45.8038;
const LON = 15.8832;

/** Kvadratni tlocrt oko točke — ~20 m stranice, četiri jasna pročelja. */
const square = (lat, lon, d = 0.0001) => [
  [lon - d, lat - d],
  [lon + d, lat - d],
  [lon + d, lat + d],
  [lon - d, lat + d],
  [lon - d, lat - d],
];

const building = (id, lat, lon, height = 18) => ({
  id,
  ring: square(lat, lon),
  height,
  levels: 6,
  cLat: lat,
  cLon: lon,
  heightIsEstimated: false,
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('buildSolarForReport', () => {
  test('računa snimku za zgradu koja sadrži adresu', async () => {
    fetchBuildingsForScene.mockResolvedValue({
      buildings: [building('way/1', LAT, LON), building('way/2', LAT + 0.0006, LON, 24)],
    });

    const solar = await buildSolarForReport({ location: { lat: LAT, lon: LON } });

    expect(solar).not.toBeNull();
    expect(solar.building.osmId).toBe('way/1');
    expect(solar.monthly).toHaveLength(12);
    expect(Number.isFinite(solar.avgMonthlySunnyHours)).toBe(true);
    // Bez odabrane strane brojke vrijede za zgradu u cjelini.
    expect(solar.scope).toBe('roof');
    // Ali usporedba svih strana MORA biti tu — zbog nje sekcija i postoji.
    expect(solar.byFacade.length).toBeGreaterThanOrEqual(3);
    expect(solar.byFacade[0].avgSunnyHours)
      .toBeGreaterThanOrEqual(solar.byFacade[solar.byFacade.length - 1].avgSunnyHours);
  });

  test('susjedna zgrada ulazi u sjenčanje, vlastita ne', async () => {
    fetchBuildingsForScene.mockResolvedValue({
      buildings: [building('way/1', LAT, LON)],
    });
    const solar = await buildSolarForReport({ location: { lat: LAT, lon: LON } });
    expect(solar.neighbourCount).toBe(0);
  });

  /* Podaci o zgradama imaju rupe — male i novije zgrade znaju nedostajati.
     Prije se tada vraćalo `null` i cijela sekcija bi nestala. Sada se mjeri
     sama točka adrese, zasjenjena susjedima: manje od pune analize, ali
     mjereno. */
  describe('kad tlocrta nema', () => {
    const bezTlocrta = () => {
      fetchBuildingsForScene.mockResolvedValue({
        buildings: [building('way/9', LAT + 0.0006, LON, 24)],
      });
      return buildSolarForReport({ location: { lat: LAT, lon: LON } });
    };

    test('vraća snimku za točku, ne null', async () => {
      const solar = await bezTlocrta();
      expect(solar).not.toBeNull();
      expect(solar.monthly).toHaveLength(12);
    });

    test('ne pripisuje osunčanost susjednoj zgradi', async () => {
      const solar = await bezTlocrta();
      expect(solar.building).toBeNull();
    });

    test('ne tvrdi kat ni pročelja', async () => {
      const solar = await bezTlocrta();
      expect(solar.floor).toBeNull();
      expect(solar.facade).toBeNull();
      expect(solar.byFacade).toBeNull();
    });

    test('susjedi i dalje bacaju sjenu — svi ulaze u račun', async () => {
      const solar = await bezTlocrta();
      // Nema vlastite zgrade koja bi se izuzela, pa su svi susjedi u računu.
      expect(solar.neighbourCount).toBe(1);
    });

    test('naslov i napomena kažu da je mjerena TOČKA', async () => {
      const solar = await bezTlocrta();
      expect(solarSectionTitle(solar)).toContain('točke na adresi');
      expect(solarHeadline(solar)).toContain('Točka na adresi');
      expect(solarNotes(solar).join(' ')).toContain('Tlocrt zgrade na ovoj adresi nije pronađen');
    });
  });

  test.each([
    ['bez zgrada', { buildings: [] }],
    ['bez polja', {}],
  ])('%s → null', async (_l, response) => {
    fetchBuildingsForScene.mockResolvedValue(response);
    expect(await buildSolarForReport({ location: { lat: LAT, lon: LON } })).toBeNull();
  });

  test.each([
    ['null', null],
    ['bez koordinata', {}],
    ['NaN', { lat: Number.NaN, lon: LON }],
  ])('neupotrebljiva lokacija (%s) → null, bez dohvata', async (_l, location) => {
    expect(await buildSolarForReport({ location })).toBeNull();
    expect(fetchBuildingsForScene).not.toHaveBeenCalled();
  });

  /* Izvještaj se mora izgraditi i kad dohvat padne. Sekcija izostaje, ostatak
     dokumenta ne. */
  test('pad dohvata ne ruši izvještaj', async () => {
    fetchBuildingsForScene.mockRejectedValue(new Error('mreža'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await buildSolarForReport({ location: { lat: LAT, lon: LON } })).toBeNull();
    // Ne smije proći nezabilježeno — tiha sekcija je kvar koji je ovo i uzrokovao.
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('referentni dan je stalan, ne „danas"', async () => {
    fetchBuildingsForScene.mockResolvedValue({ buildings: [building('way/1', LAT, LON)] });
    const solar = await buildSolarForReport({ location: { lat: LAT, lon: LON }, year: 2026 });
    // Ravnodnevnica: isti izvještaj u prosincu i u lipnju daje iste brojke.
    expect(solar.date).toEqual({ year: 2026, month: 3, day: 21 });
  });
});
