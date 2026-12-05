/**
 * Planirani gradski zahvati — model (faza D, PLAN-planned-projects.md §8).
 *
 * Rečenicu koju čitatelj vidi slaže SAMO model; Word, PDF i web je ispisuju.
 * Ovi testovi drže njezin oblik (udaljenost, smjer, faza, izvor s godinom) i
 * dvije granice koje bi tiho lagale: tvrdnja bez izvora ne ide van, a blok
 * NE mijenja ocjenu.
 *
 * Retci su oblikovani po stvarnom odgovoru za Ulicu Vilima Korajca 37
 * (KapitalnaUlaganja2024_novo, provjereno 20.–21. 10. 2026.) — upravo ono što
 * je vlasnik ručno dopisivao u pitch izvještaj.
 */

import {
  buildPlannedProjects,
  bearingToDirectionHr,
  formatPlannedDistance,
  plannedProjectCitation,
  PLANNED_PROJECTS_NOTE,
} from './plannedProjects';
import { buildShareReportSnapshot } from './buildShareReportSnapshot';

const KU2024 = 'Kapitalna ulaganja Grada Zagreba 2024.';

const row = (over) => ({
  id: 1,
  title: 'Zahvat',
  description: null,
  categoryKey: 'planned-other',
  status: 'unknown',
  plannedYear: null,
  distanceM: 500,
  bearingDeg: 90,
  sourceId: 1,
  sourceName: 'Kapitalna ulaganja 2024.',
  sourceCitation: KU2024,
  lastSeenAt: '2026-10-20T08:00:00Z',
  ...over,
});

const KORAJCA_ROWS = [
  row({
    id: 25,
    title: 'Dom zdravlja Zagreb - Zapad - ambulanta Špansko',
    description: 'izrada projektne dokumentacije, rješavanje imovinsko-pravnih poslova, građenje',
    categoryKey: 'planned-health',
    distanceM: 923.4,
    bearingDeg: 95.4,
  }),
  row({
    id: 5,
    title: 'DV "Malešnica" - PO Stenjevec',
    description: 'izrada projektne dokumentacije i rješavanje imovinsko-pravnih odnosa, građenje i opremanje',
    categoryKey: 'planned-education',
    distanceM: 470.2,
    bearingDeg: 121.4,
  }),
  row({
    id: 78,
    title: 'OŠ i DV Jankomir - Malešnica',
    description: 'izrada projektne dokumentacije i rješavanje imovinsko-pravnih odnosa',
    categoryKey: 'planned-education',
    distanceM: 266.4,
    bearingDeg: 16.4,
  }),
];

describe('rečenica — udaljenost, smjer, faza, izvor s godinom', () => {
  it('Korajca 37: tri zahvata koje je vlasnik pisao ručno, poredana po udaljenosti', () => {
    const items = buildPlannedProjects(KORAJCA_ROWS);

    expect(items.map((p) => p.text)).toEqual([
      'Oko 270 m sjeverno: OŠ i DV Jankomir – Malešnica — izrada projektne dokumentacije i rješavanje imovinsko-pravnih odnosa (Kapitalna ulaganja Grada Zagreba 2024.)',
      'Oko 470 m jugoistočno: DV „Malešnica” – PO Stenjevec — izrada projektne dokumentacije i rješavanje imovinsko-pravnih odnosa, građenje i opremanje (Kapitalna ulaganja Grada Zagreba 2024.)',
      'Oko 920 m istočno: Dom zdravlja Zagreb – Zapad – ambulanta Špansko — izrada projektne dokumentacije, rješavanje imovinsko-pravnih poslova, građenje (Kapitalna ulaganja Grada Zagreba 2024.)',
    ]);
    // Polja koja renderer smije koristiti za vlastiti raspored, bez računanja.
    expect(items[2]).toMatchObject({
      id: 25,
      distanceM: 923,
      direction: 'istočno',
      source: KU2024,
      status: 'unknown',
      categoryKey: 'planned-health',
    });
  });

  it('poredak ne ovisi o redu u odgovoru (snimka je reproducibilna)', () => {
    const a = buildPlannedProjects(KORAJCA_ROWS);
    const b = buildPlannedProjects([...KORAJCA_ROWS].reverse());
    expect(b).toEqual(a);
  });

  it.each([
    [0, 'sjeverno'], [22.4, 'sjeverno'], [22.6, 'sjeveroistočno'], [90, 'istočno'],
    [135, 'jugoistočno'], [180, 'južno'], [225, 'jugozapadno'], [270, 'zapadno'],
    [315, 'sjeverozapadno'], [350, 'sjeverno'], [360, 'sjeverno'],
  ])('smjer %s° → %s', (deg, word) => {
    expect(bearingToDirectionHr(deg)).toBe(word);
  });

  it('smjer bez kuta je null, ne „sjeverno" (Number(null) je 0)', () => {
    expect(bearingToDirectionHr(null)).toBeNull();
    expect(bearingToDirectionHr(undefined)).toBeNull();
  });

  it.each([
    [923.4, '920 m'], [470.2, '470 m'], [3, '10 m'], [995, '1,0 km'], [1234, '1,2 km'],
  ])('udaljenost %s m → „oko %s"', (m, out) => {
    expect(formatPlannedDistance(m)).toBe(out);
  });

  it('zahvat na samoj lokaciji (unutar poligona) nema smjer', () => {
    const [p] = buildPlannedProjects([row({ title: 'Zona preobrazbe', distanceM: 0, bearingDeg: null })]);
    expect(p.text).toBe('Na samoj lokaciji: Zona preobrazbe (Kapitalna ulaganja Grada Zagreba 2024.)');
    expect(p.direction).toBeNull();
  });

  it('faza iz statusa kad izvor nema opis; „unknown" se ne ispisuje', () => {
    const [withStatus, withoutPhase] = buildPlannedProjects([
      row({ id: 1, title: 'Natječaj A', status: 'u planu', distanceM: 300 }),
      row({ id: 2, title: 'Natječaj B', status: 'unknown', distanceM: 400 }),
    ]);
    expect(withStatus.text).toContain('Natječaj A — u planu (');
    expect(withoutPhase.text).toBe('Oko 400 m istočno: Natječaj B (Kapitalna ulaganja Grada Zagreba 2024.)');
  });
});

describe('izvor i godina uvijek uz stavku', () => {
  it('navod koji nosi godinu ostaje kakav jest', () => {
    expect(plannedProjectCitation(row({}))).toBe(KU2024);
  });

  it('navod bez godine dobije planiranu godinu zahvata', () => {
    expect(plannedProjectCitation(row({ sourceCitation: 'Javni natječaji Grada Zagreba', plannedYear: 2019 })))
      .toBe('Javni natječaji Grada Zagreba, 2019.');
  });

  it('bez ikakve godine — godina preuzimanja iz izvora', () => {
    expect(plannedProjectCitation(row({ sourceCitation: 'Javni natječaji Grada Zagreba.', plannedYear: null })))
      .toBe('Javni natječaji Grada Zagreba, preuzeto 2026.');
  });

  it('bez navoda vrijedi naziv izvora', () => {
    expect(plannedProjectCitation(row({ sourceCitation: null, sourceName: 'Kapitalna ulaganja 2023.' })))
      .toBe('Kapitalna ulaganja 2023.');
  });

  it('stavka bez izvora, bez udaljenosti ili bez naziva ne ide van', () => {
    const items = buildPlannedProjects([
      row({ id: 1, sourceCitation: '', sourceName: '' }),
      row({ id: 2, distanceM: null }),
      row({ id: 3, title: '  ' }),
      row({ id: 4, title: 'Ostaje' }),
    ]);
    expect(items.map((p) => p.id)).toEqual([4]);
  });

  it('PascalCase odgovor (drugi serializer) daje isti tekst', () => {
    const pascal = Object.fromEntries(
      Object.entries(KORAJCA_ROWS[0]).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v])
    );
    expect(buildPlannedProjects([pascal])[0].text).toBe(buildPlannedProjects([KORAJCA_ROWS[0]])[0].text);
  });
});

describe('isti zahvat u dva izvora', () => {
  it('ostaje jednom, iz novijeg proračuna (aktualna faza)', () => {
    const items = buildPlannedProjects([
      row({ id: 10, title: 'Dom zdravlja - ambulanta Špansko', description: 'izrada projektne dokumentacije',
        sourceCitation: 'Kapitalna ulaganja Grada Zagreba 2023.', distanceM: 925 }),
      row({ id: 25, title: 'Dom zdravlja – ambulanta  Špansko', description: 'građenje',
        sourceCitation: KU2024, distanceM: 923 }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe(25);
    expect(items[0].text).toContain('— građenje (Kapitalna ulaganja Grada Zagreba 2024.)');
  });

  it('isti naziv na drugom mjestu NIJE isti zahvat', () => {
    const items = buildPlannedProjects([
      row({ id: 1, title: 'Dječji vrtić', distanceM: 200 }),
      row({ id: 2, title: 'Dječji vrtić', distanceM: 800 }),
    ]);
    expect(items).toHaveLength(2);
  });
});

describe('prazno i nepoznato', () => {
  it('nije dohvaćeno → null; dohvaćeno bez zahvata → []', () => {
    expect(buildPlannedProjects(null)).toBeNull();
    expect(buildPlannedProjects(undefined)).toBeNull();
    expect(buildPlannedProjects([])).toEqual([]);
  });

  it('napomena kaže da je blok informativan i bez ocjene', () => {
    expect(PLANNED_PROJECTS_NOTE).toMatch(/ne ulazi u ocjenu/);
    // Oprezna formulacija (§8): nikad „bit će".
    expect(PLANNED_PROJECTS_NOTE).not.toMatch(/bit će/i);
  });
});

describe('snimka izvještaja', () => {
  const base = {
    selectedLocation: { lat: 45.803692, lon: 15.883242 },
    selectedAddress: 'Ulica Vilima Korajca 37, Zagreb',
    selectedAddressDetails: {},
    configPolygons: [],
    scoresData: {
      scores: [
        { categoryId: 1, categoryName: 'Dućani', score: 8.4, includeInTotals: true },
        { categoryId: 2, categoryName: 'Zdravstvo', score: 6.1, includeInTotals: true },
        { categoryId: 3, categoryName: 'Buka', score: 9.0, isNegative: true, includeInTotals: true },
      ],
      totalLocationScore: 7.6,
    },
    coverageByConfiguration: [],
    locationNotesByEntity: [],
    commuteJobs: [],
    groupItemsByCategory: () => ({}),
    totalItems: 0,
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-21T10:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('nosi gotove rečenice u `plannedProjects`', () => {
    const snap = buildShareReportSnapshot({ ...base, plannedProjects: KORAJCA_ROWS });
    expect(snap.plannedProjects).toHaveLength(3);
    expect(snap.plannedProjects[0].text).toMatch(/^Oko 270 m sjeverno: OŠ i DV Jankomir/);
  });

  it('bez dohvata polje je null (stari pozivatelji, kupac bez sekcije)', () => {
    expect(buildShareReportSnapshot(base).plannedProjects).toBeNull();
  });

  it('OCJENA SE NE MIJENJA — snimka je ista u svemu osim bloka zahvata', () => {
    const without = buildShareReportSnapshot(base);
    const withProjects = buildShareReportSnapshot({ ...base, plannedProjects: KORAJCA_ROWS });

    const strip = ({ plannedProjects, ...rest }) => rest;
    expect(JSON.parse(JSON.stringify(strip(withProjects))))
      .toEqual(JSON.parse(JSON.stringify(strip(without))));
  });

  it('`mapOverlays` ostaje zadnji ključ (golema geometrija, skill report-change)', () => {
    const keys = Object.keys(buildShareReportSnapshot({ ...base, plannedProjects: KORAJCA_ROWS }));
    expect(keys[keys.length - 1]).toBe('mapOverlays');
  });
});
