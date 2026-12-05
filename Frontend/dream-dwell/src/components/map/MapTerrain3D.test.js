/**
 * 3D teren se postavlja SAMO kad se stanje mijenja.
 *
 * Zašto ovo vrijedi testa: `react-map-gl` 7.1 bi s `terrain` propom zvao
 * `setTerrain` na svaki `sourcedata` događaj, a maplibre 4.7 pri svakom pozivu
 * gradi novi teren i render-teksturu — dakle za svaku učitanu pločicu. Na
 * karti to izgleda kao treperenje i spora karta, ne kao greška.
 */
import { applyTerrain, terrainBoundToStaleSource } from './MapTerrain3D';
import { TERRAIN_3D_SOURCE_ID, TERRAIN_EXAGGERATION } from '../../config/terrainConfig';

jest.mock('react-map-gl/maplibre', () => ({ Source: () => null, useMap: () => ({ current: null }) }));

function fakeMap({ hasSource = true } = {}) {
  let terrain = null;
  const sources = new Set(hasSource ? [TERRAIN_3D_SOURCE_ID] : []);
  return {
    setTerrain: jest.fn((t) => { terrain = t; }),
    getTerrain: () => terrain,
    getSource: (id) => (sources.has(id) ? {} : undefined),
    removeSource: (id) => sources.delete(id),
    addSource: (id) => sources.add(id),
  };
}

describe('applyTerrain', () => {
  it('uključi jednom, pa ne dira dok se ništa ne promijeni', () => {
    const map = fakeMap();
    for (let i = 0; i < 50; i += 1) applyTerrain(map, { enabled: true }); // 50 × „sourcedata"
    expect(map.setTerrain).toHaveBeenCalledTimes(1);
    expect(map.getTerrain()).toEqual({ source: TERRAIN_3D_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION });
  });

  it('bez izvora ne postavlja teren (maplibre bi bacio grešku)', () => {
    const map = fakeMap({ hasSource: false });
    expect(applyTerrain(map, { enabled: true })).toBe(false);
    expect(map.setTerrain).not.toHaveBeenCalled();
  });

  it('gašenje skida teren, ponovno gašenje ne zove ništa', () => {
    const map = fakeMap();
    applyTerrain(map, { enabled: true });
    applyTerrain(map, { enabled: false });
    applyTerrain(map, { enabled: false });
    expect(map.setTerrain).toHaveBeenCalledTimes(2);
    expect(map.getTerrain()).toBeNull();
  });

  it('nestane li izvor (zamjena podloge), teren se skida i vraća s izvorom', () => {
    const map = fakeMap();
    applyTerrain(map, { enabled: true });
    map.removeSource(TERRAIN_3D_SOURCE_ID);
    applyTerrain(map, { enabled: true });
    expect(map.getTerrain()).toBeNull();
    map.addSource(TERRAIN_3D_SOURCE_ID);
    applyTerrain(map, { enabled: true });
    expect(map.getTerrain()?.source).toBe(TERRAIN_3D_SOURCE_ID);
  });

  it('promjena pretjerivanja se primijeni', () => {
    const map = fakeMap();
    applyTerrain(map, { enabled: true, exaggeration: 1 });
    applyTerrain(map, { enabled: true, exaggeration: 1.5 });
    expect(map.getTerrain().exaggeration).toBe(1.5);
  });

  it('karta bez podrške za teren — tiho ništa', () => {
    expect(applyTerrain({}, { enabled: true })).toBe(false);
    expect(applyTerrain(null, { enabled: true })).toBe(false);
  });

  it('teren vezan za predmemoriju STAROG stila veže se nanovo', () => {
    const map = fakeMap();
    map.style = { sourceCaches: { [TERRAIN_3D_SOURCE_ID]: {} } };
    map.setTerrain.mockImplementation(function (t) {
      map.terrain = t ? { sourceCache: { sourceCache: map.style.sourceCaches[t.source] } } : null;
      map.__t = t;
    });
    map.getTerrain = () => map.__t ?? null;
    applyTerrain(map, { enabled: true });
    // Zamjena stila: isti naziv izvora, nova instanca predmemorije.
    map.style.sourceCaches[TERRAIN_3D_SOURCE_ID] = {};
    expect(terrainBoundToStaleSource(map, TERRAIN_3D_SOURCE_ID)).toBe(true);
    applyTerrain(map, { enabled: true });
    expect(map.setTerrain).toHaveBeenCalledTimes(2);
    expect(terrainBoundToStaleSource(map, TERRAIN_3D_SOURCE_ID)).toBe(false);
  });

  it('nepoznata unutrašnjost maplibrea — nije „zastarjelo"', () => {
    expect(terrainBoundToStaleSource({}, TERRAIN_3D_SOURCE_ID)).toBe(false);
    expect(terrainBoundToStaleSource(null, TERRAIN_3D_SOURCE_ID)).toBe(false);
  });
});
