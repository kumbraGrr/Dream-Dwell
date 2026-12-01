/**
 * Točke i poligoni se dohvaćaju NEOVISNO.
 *
 * Gospodska 32 (27. 10. 2026.): `get-polygons` je istekao nakon 72 s, a
 * `SearchBox` je i točke tražio kroz poziv koji je slao OBA zahtjeva — pa je
 * greška poligona pobrisala sadržaje koji su stigli s 200. Word je izašao s
 * „0/6 u 15 min hoda", bez škola i parkova.
 */
import { fetchLocationPois } from './fetchLocationPois';

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });

let calls;
beforeEach(() => {
  calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('get-polygons')) return { ok: false, status: 504, json: async () => ({}) };
    return okJson([{ categoryId: 1, pointGenericModel: [{ geometry: { coordinates: [458808, 5074597] } }] }]);
  };
});

it('samo točke: ne šalje get-polygons i ne pada kad bi poligoni pali', async () => {
  const { pointGroups, polygonGroups } = await fetchLocationPois(45.8, 15.9, { polygons: false });
  expect(calls.some((u) => u.includes('get-polygons'))).toBe(false);
  expect(pointGroups).toHaveLength(1);
  expect(pointGroups[0].pointGenericModel[0].reprojectedX).toBeGreaterThan(15);
  expect(polygonGroups).toEqual([]);
});

it('samo poligoni: ne šalje get-points, a greška poligona se javlja', async () => {
  await expect(fetchLocationPois(45.8, 15.9, { points: false })).rejects.toThrow(/get-polygons failed: HTTP 504/);
  expect(calls.some((u) => u.includes('get-points'))).toBe(false);
});
