/**
 * „U 15 minuta hoda" — jedna brojka za istu stvar, na svakom mjestu izvještaja.
 *
 * Reprodukcija izdanog izvještaja (Vilima Korajca 37, izdanje 25):
 *
 *   1.4  Vrtići  7 · medijan 5 najbližih 947 m
 *   4.1  Vrtići  7 sadržaja u 15 min hoda
 *   1.5  Vrtići  4 (Kockica, Špansko, Sunčana (4 objekta), Čarobni Dvorac)
 *   4.3  „obrazovne ustanove (7)" — a to je bio broj VRTIĆA, ne obrazovanja
 *
 * Testovi provlače JEDAN model i provjeravaju da svako mjesto koje govori o
 * dosegu kaže isto.
 */

import { buildShareReportSnapshot } from './buildShareReportSnapshot';
import { buildWalkReachTable } from './walkReachTable';

const ring = [
  [15.85, 45.8], [15.95, 45.8], [15.95, 45.86], [15.85, 45.86], [15.85, 45.8],
];
const contours = [5, 10, 15].map((m) => ({
  type: 'pedestrian', timeMinutes: m, coordinates: ring,
}));

let seq = 0;
const at = (categoryId, categoryName, tableName, name, distanceKm, lat, lon, extra = {}) => ({
  id: `p${(seq += 1)}`,
  categoryId,
  categoryName,
  tableName,
  name,
  columnValues: [name],
  distance: distanceKm,
  reprojectedY: lat,
  reprojectedX: lon,
  type: 'point',
  ...extra,
});

const VRTICI = 24;
const OSNOVNE = 25;
const SREDNJE = 26;
const DUCANI = 2;

/* Četiri zapisa iste zgrade, ~1–2 m razmaka — kao u OSM-u. */
const suncana = [0, 1, 2, 3].map((i) =>
  at(VRTICI, 'Vrtići', 'Kindergarden', 'Sunčana', 0.947 + i * 0.001, 45.8385 + i * 0.00001, 15.9)
);

const glazbena = (cid, cat, table) =>
  at(cid, cat, table, 'Glazbena škola "bonar"', 0.869, 45.8378, 15.905);

const groups = () => ({
  Vrtići: [
    at(VRTICI, 'Vrtići', 'Kindergarden', 'Kockica', 0.564, 45.835, 15.9),
    at(VRTICI, 'Vrtići', 'Kindergarden', 'Špansko', 0.86, 45.8377, 15.9),
    ...suncana,
    at(VRTICI, 'Vrtići', 'Kindergarden', 'Čarobni Dvorac', 0.954, 45.8386, 15.91),
  ],
  'Osnovne škole': [
    at(OSNOVNE, 'Osnovne škole', 'ElementarySchool', 'Osnovna škola Ante Kovačića', 0.771, 45.837, 15.9),
    glazbena(OSNOVNE, 'Osnovne škole', 'ElementarySchool'),
  ],
  'Srednje škole': [
    glazbena(SREDNJE, 'Srednje škole', 'High_school'),
    at(SREDNJE, 'Srednje škole', 'High_school', 'Gimnazija Lucijana Vranjanina', 1.019, 45.8392, 15.9),
  ],
  Dućani: [
    at(DUCANI, 'Dućani', 'POI_fresh', 'Konzum', 0.009, 45.8301, 15.9),
    at(DUCANI, 'Dućani', 'POI_fresh', 'Konzum', 0.009, 45.8301, 15.9), // druga konfiguracija, ista točka
    at(DUCANI, 'Dućani', 'POI_fresh', 'Lidl', 0.3, 45.8327, 15.9),
  ],
});

const SCORES = [
  { categoryId: VRTICI, categoryName: 'Vrtići', score: 10 },
  { categoryId: OSNOVNE, categoryName: 'Osnovne škole', score: 10 },
  { categoryId: SREDNJE, categoryName: 'Srednje škole', score: 8 },
  { categoryId: DUCANI, categoryName: 'Dućani', score: 10 },
];

function buildModel() {
  return buildShareReportSnapshot({
    selectedLocation: { lat: 45.83, lon: 15.9 },
    selectedAddress: 'Ulica Vilima Korajca 37, Zagreb',
    selectedAddressDetails: { road: 'Ulica Vilima Korajca', house_number: '37', city: 'Zagreb' },
    configPolygons: [],
    scoresData: { totalLocationScore: 8.7, percentileRank: 91, scores: SCORES },
    coverageByConfiguration: [],
    locationNotesByEntity: [],
    commuteJobs: [],
    groupItemsByCategory: groups,
    totalItems: 0,
    contours,
  });
}

describe('pješački doseg: jedna brojka na svakom mjestu', () => {
  const model = buildModel();
  const row = (cid) => model.walkReachTable.rows.find((r) => r.categoryId === cid);
  const edu = (key) => model.education.summary.find((r) => r.key === key);

  it('1.4 broji USTANOVE: četiri zapisa „Sunčane" su jedan vrtić', () => {
    expect(row(VRTICI).counts.min15).toBe(4);
  });

  it('1.4 i 1.5 kažu isto za svaku razinu', () => {
    expect(row(VRTICI).counts.min15).toBe(edu('kindergarten').count);
    expect(row(OSNOVNE).counts.min15).toBe(edu('primary').count);
    expect(row(SREDNJE).counts.min15).toBe(edu('secondary').count);
  });

  it('4.1 (linija uz ocjenu) čita isti redak', () => {
    for (const cid of [VRTICI, OSNOVNE, SREDNJE, DUCANI]) {
      expect(model.scoreReach.byCategoryId[String(cid)].count).toBe(row(cid).counts.min15);
    }
  });

  it('web sažetak čita isti redak', () => {
    const web = (label) => model.pedestrianReach15Min.byCategory.find((r) => r.category === label);
    expect(web(row(VRTICI).category).count).toBe(4);
    expect(model.pedestrianReach15Min.totalCount).toBe(model.walkReachTable.totalInReach);
  });

  it('1.5 i dalje zna da „Sunčana" ima četiri objekta', () => {
    const block = model.education.topByCategory.find((b) => b.key === 'kindergarten');
    const s = block.rows.find((r) => /Sunčana/.test(r.name));
    expect(s.objectCount).toBe(4);
    expect(s.name).toContain('(4 objekta)');
  });

  it('medijan 5 najbližih računa se nad ustanovama, ne nad duplikatima', () => {
    // 564, 860, 947, 954 → medijan parnog broja = (860 + 947) / 2
    expect(row(VRTICI).avgDistanceM).toBe(904);
  });

  it('stručni komentar: „obrazovne ustanove" = sve obrazovanje iz 1.5, ne samo vrtići', () => {
    const total = model.education.summary.reduce((s, r) => s + r.count, 0);
    expect(model.expertCommentInput.concreteParts).toContain(`obrazovne ustanove (${total})`);
  });

  it('dućan iz dvije konfiguracije je jedan dućan', () => {
    expect(row(DUCANI).counts.min15).toBe(2);
  });
});

describe('buildWalkReachTable', () => {
  it('bez izokrona pada na zračnu udaljenost i to kaže', () => {
    const t = buildWalkReachTable({
      categoryEntries: [{ category: 'Dućani', items: groups().Dućani }],
      isochroneMap: {},
    });
    expect(t.basis).toBe('distance');
    expect(t.columns.map((c) => c.key)).toEqual(['m850', 'm400']);
    expect(t.note).toBeNull();
    expect(t.rows[0].counts).toEqual({ m850: 2, m400: 2 });
  });

  it('stavke izvan zbroja (`includeInTotals: false`) i poligoni nisu sadržaji', () => {
    const t = buildWalkReachTable({
      categoryEntries: [{
        category: 'Dućani',
        items: [
          at(DUCANI, 'Dućani', 'POI_fresh', 'A', 0.1, 45.831, 15.9),
          at(DUCANI, 'Dućani', 'POI_fresh', 'B', 0.2, 45.832, 15.9, { includeInTotals: false }),
          at(DUCANI, 'Dućani', 'POI_fresh', 'C', 0.2, 45.833, 15.9, { type: 'polygon' }),
        ],
      }],
    });
    expect(t.rows[0].counts.m850).toBe(1);
  });
});
