import * as turf from '@turf/turf';
import { buildScoreReach15, reachForScore } from './walkReach15';
import { formatReach15LineHr, formatScoreCategoryMetaHr } from './locationScoreFormat';
import { buildSwot } from './reportConclusion';

/* Kvadrat ~1,1 km × 1,1 km oko lokacije (0,01° ≈ 1,1 km zemljopisne širine). */
const HOME = { lat: 45.8, lon: 15.9 };
const POLY = turf.polygon([[
  [15.895, 45.795], [15.905, 45.795], [15.905, 45.805], [15.895, 45.805], [15.895, 45.795],
]]);

const pt = (categoryId, lon, lat, distanceKm, extra = {}) => ({
  categoryId, reprojectedX: lon, reprojectedY: lat, distance: distanceKm, type: 'point', ...extra,
});

describe('buildScoreReach15 — sadržaji u 15 min hoda po kategoriji ocjene', () => {
  const scores = [
    { categoryId: 1, score: 10, count: 639, nearestDistanceKm: 0.18 },   // dućani
    { categoryId: 2, score: 8, count: 13, nearestDistanceKm: 0.4 },      // karta ih nema, najbliži unutar dosega
    { categoryId: 3, score: 1.9, count: 1, nearestDistanceKm: 5.0 },     // daleko izvan izokrone
    { categoryId: 4, score: 6, count: 5, nearestDistanceKm: 0.4 },       // na karti, ali izvan
  ];
  const categoryEntries = [
    {
      category: 'Dućani',
      items: [
        pt(1, 15.9001, 45.8001, 0.012),
        pt(1, 15.9001, 45.8001, 0.012),              // ista točka iz druge konfiguracije
        pt(1, 15.902, 45.801, 0.2),
        pt(1, 15.95, 45.85, 6.0),                    // izvan izokrone
        { ...pt(1, 15.9005, 45.8005, 0.05), type: 'polygon' }, // poligon nije sadržaj
      ],
    },
    { category: 'Parkovi', items: [pt(4, 15.95, 45.85, 6.0)] },
  ];

  const reach = buildScoreReach15({ scores, categoryEntries, pedestrian15: POLY, location: HOME });

  it('broji različite točke unutar izokrone, bez poligona', () => {
    expect(reach.byCategoryId['1']).toEqual({ measured: true, count: 2, nearestKm: 0.012 });
  });

  it('kategorija bez stavki na karti NIJE nula — ne zna se', () => {
    expect(reach.byCategoryId['2']).toEqual({ measured: false, count: null, nearestKm: null });
  });

  it('nula je dokazana kad je najbliži dalje od najdalje točke izokrone', () => {
    expect(reach.byCategoryId['3']).toEqual({ measured: true, count: 0, nearestKm: null });
  });

  it('stavke na karti, ali sve izvan izokrone → izmjerena nula', () => {
    expect(reach.byCategoryId['4']).toEqual({ measured: true, count: 0, nearestKm: null });
  });

  it('bez izokrone nema dosega (stari prikaz)', () => {
    expect(buildScoreReach15({ scores, categoryEntries, pedestrian15: null, location: HOME })).toBeNull();
  });

  it('linija ispod ocjene govori o 15 min, ne o broju iz ocjene', () => {
    expect(formatScoreCategoryMetaHr(scores[0], reach)).toBe('2 sadržaja u 15 min hoda · najbliže 12 m');
    expect(formatScoreCategoryMetaHr(scores[1], reach)).toBe('najbliže 400 m');
    expect(formatScoreCategoryMetaHr(scores[2], reach)).toBe('nema u 15 min hoda · najbliže 5,00 km');
    // Bez dosega (stara snimka) ostaje stari zapis iz ocjene.
    expect(formatScoreCategoryMetaHr(scores[0], null)).toBe('639 sadržaja · najbliže 180 m');
  });

  it('formatReach15LineHr ne izmišlja „najbliže 0 m"', () => {
    expect(formatReach15LineHr({ measured: true, count: 3, nearestKm: null }, 0)).toBe('3 sadržaja u 15 min hoda');
    expect(formatReach15LineHr(undefined, null)).toBe('');
  });

  it('SWOT dokaz je iz kruga od 15 min, ne 639 iz ocjene', () => {
    const swot = buildSwot({
      pros: [{ categoryId: 1, categoryName: 'Dućani', score: 10 }],
      cons: [{ categoryId: 3, categoryName: 'Recikliranje', score: 1.9 }, { categoryId: 2, categoryName: 'Noćni život', score: 4 }],
      scoreReach: reach,
    });
    expect(swot.strengths[0]).toBe('Dućani — 2 sadržaja u 15 min hoda, najbliži 12 m (10,0/10)');
    expect(swot.strengths[0]).not.toMatch(/639/);
    expect(swot.weaknesses[0]).toBe('Recikliranje — nema u 15 min hoda (1,9/10)');
    // Nepoznato: samo ocjena, bez izmišljene brojke.
    expect(swot.weaknesses[1]).toBe('Noćni život (4,0/10)');
  });

  it('reachForScore čita po categoryId', () => {
    expect(reachForScore(reach, { CategoryId: 1 }).count).toBe(2);
    expect(reachForScore(null, { categoryId: 1 })).toBeUndefined();
  });
});
