/**
 * Izvještaj „iz kutije" kao ručno sređena pitch verzija (Korajca 37, 20. 10. 2026.).
 *
 * Vlasnik je svaki generirani izvještaj dorađivao u Wordu: sažetak na
 * naslovnici, bez sporednih kategorija, nedostaci s dokazom, čisto podnožje,
 * hrvatski decimalni zarez. Ovi testovi drže da to radi MODEL — rendereri
 * samo ispisuju — i da stavka izostaje kad podatka nema (drugi grad).
 *
 * Uz svaki test je zapisano kako pada.
 */
import * as turf from '@turf/turf';
import {
  buildKeyFindings,
  buildPracticeCons,
  selectStrongestWeakest,
  FAR_FOR_WALK_KM,
} from './reportConclusion';
import { categoryShownInReport, hiddenInReport } from './scoreCategoryFlags';
import { WALKABILITY_ESSENTIALS } from './walkability';
import { buildShareReportSnapshot } from './buildShareReportSnapshot';
import { decHr, pctHr, scoreHr, distanceHr, hrQuotes } from './hrFormat';
import { formatNearestDistanceKm } from './locationScoreFormat';

// ── Ulazi kakve model već ima ───────────────────────────────────────────────

const NOISE = {
  level: 'elevated',
  headline: 'Povišena buka — strategijska karta buke: cestovni promet, Lday ≥ 65 dB.',
  skb: { transport: 'cesta', overLimit: [{ slot: 'Lday', value: 65 }, { slot: 'Lnight', value: 55 }] },
};

const WALK = {
  total: 6,
  satisfiedAt15: 6,
  rows: [
    { key: 'shops', t5: true, t10: true, t15: true },
    { key: 'food', t5: true, t10: true, t15: true },
    { key: 'transit', t5: false, t10: true, t15: true },
    { key: 'edu', t5: false, t10: true, t15: true },
    { key: 'health', t5: true, t10: true, t15: true },
    { key: 'parks', t5: false, t10: true, t15: true },
  ],
};
const NEAREST = [{ key: 'transit', km: 0.471 }];

const EDUCATION = {
  usingReach: true,
  summary: [
    { key: 'kindergarten', count: 4, nearestM: 564 },
    { key: 'primary', count: 2, nearestM: 771 },
    { key: 'secondary', count: 1, nearestM: 1019 },
    { key: 'tertiary', count: 0, nearestM: null },
  ],
};

const MARKET = {
  hasMedian: true,
  statLabel: 'medijan',
  medianPricePerM2Formatted: '4.123 €/m²',
  areaLabel: 'Stenjevec',
  listingCount: 146,
  rangePricePerM2: { p25: 3692, p75: 4642 },
};

const CONNECTIONS = {
  typicalCarLabel: 'radni dan, 12:00',
  destinations: [{
    key: 'centar',
    label: 'Centar grada — Trg bana Jelačića',
    car: { km: 9.6, minutes: 25 },
    transitByTime: [{ key: 'weekday-08', minutes: 47 }],
  }],
};

const SOLAR = {
  floor: 1,
  byFacade: [
    { compassKey: 'J', compassLabel: 'Jug', avgSunnyHours: 9.7 },
    { compassKey: 'Z', compassLabel: 'Zapad', avgSunnyHours: 6.0 },
    { compassKey: 'S', compassLabel: 'Sjever', avgSunnyHours: 1.9 },
  ],
};

const score = (categoryId, categoryName, s, extra = {}) => ({ categoryId, categoryName, score: s, ...extra });

describe('ključni nalazi na naslovnici (buildKeyFindings)', () => {
  const full = () => buildKeyFindings({
    headlinePercentile: { percentile: 91.4, zoneKey: 'city_zagreb', zoneLabel: 'Grad Zagreb' },
    scoreBenchmark: { avgScore: 4.2, locationCount: 41322 },
    walkability: WALK,
    walkReachTable: {
      basis: 'isochrone',
      rows: [
        { categoryId: 1, category: 'Dućani i komercijalne građevine', inReach: 140 },
        { categoryId: 11, category: 'Smještajne jedinice', inReach: 900 },
        { categoryId: 2, category: 'Restorani i kafići', inReach: 77 },
      ],
    },
    hiddenCategoryIds: [11],
    solar: SOLAR,
    cityConnections: CONNECTIONS,
    market: MARKET,
    noiseFinding: NOISE,
    earthquakeThreat: 'Seizmička ugroženost — očekivani intenzitet VII i viši stupanj MCS ljestvice.',
    earthquake: { intenzitet: 'VII i viši stupanj MCS ljestvice' },
  });

  it('pet redaka iz uzora, rečenice sastavljene u modelu', () => {
    /* Dokaz da pada: vrati `shortSummary` kao jedini sažetak naslovnice — polje
       nestane i Word/PDF/web padaju na rečenicu bez dokaza. */
    const byKey = Object.fromEntries(full().map((f) => [f.key, f]));
    // „Rang" nije na naslovnici (odluka vlasnika, 27. 10. 2026.) — ni s percentilom u ulazu.
    expect(full().map((f) => f.label)).toEqual(['Pješice', 'Osunčanost', 'Promet', 'Tržište', 'Na što pripaziti']);
    expect(byKey.rank).toBeUndefined();
    expect(byKey.walk.text).toBe('Svih 6/6 osnovnih dnevnih sadržaja u 15 minuta hoda; u dosegu: dućani i komercijalne građevine (140), restorani i kafići (77).');
    expect(byKey.solar.text).toBe('Južna strana 9,7 h izravnog sunca dnevno, sjeverna 1,9 h (1. kat) — razlika od 7,8 h ovisno o strani zgrade.');
    expect(byKey.transport.text).toBe('Centar grada 25 min automobilom (radni dan, 12:00), 47 min javnim prijevozom u jutarnjoj gužvi.');
    expect(byKey.market.text).toBe('Medijan traženih cijena 4.123 €/m² (Stenjevec); polovica od 146 oglasa između 3.692 i 4.642 €/m².');
    expect(byKey.watch.text).toBe('Cestovna buka Lday 65 dB; seizmička zona VII+ MCS.');
  });

  it('skrivena kategorija ne ulazi u „Pješice" ni kad ima najviše sadržaja', () => {
    // Dokaz da pada: makni `!hiddenInReport(...)` — „smještajne jedinice (900)" postaje prvi.
    expect(full().find((f) => f.key === 'walk').text).not.toMatch(/smještajne/);
  });

  it('stavka bez podatka IZOSTAJE — drugi grad bez karte buke, rute ili hex-mreže', () => {
    /* Dokaz da pada: zamijeni uvjet stavke s „uvijek" — dobije se „Tržište"
       s „undefined". */
    expect(buildKeyFindings({})).toEqual([]);
    const onlyMarket = buildKeyFindings({ market: MARKET });
    expect(onlyMarket.map((f) => f.key)).toEqual(['market']);
    // Sam percentil ne daje stavku — „Rang" nije na naslovnici.
    expect(buildKeyFindings({ headlinePercentile: { percentile: 91.4, zoneLabel: null } })).toEqual([]);
    // Mirna lokacija: nema „Na što pripaziti" (ne izmišlja se „nema rizika").
    expect(buildKeyFindings({ noiseFinding: { level: 'normal', headline: null } })).toEqual([]);
  });

  it('krov bez tlocrta se NE sažima kao stan', () => {
    expect(buildKeyFindings({ solar: { scope: 'roof', building: null, avgMonthlySunnyHours: 9 } })).toEqual([]);
  });

  it('stavka ugašene / neplaćene sekcije ne ide na naslovnicu', () => {
    /* Dokaz da pada: makni `anyVisible(item.sections)` iz `push` — kupac bez
       plaćenih cijena vidi medijan na naslovnici. */
    const visible = new Set(['category_scores', 'walkability_15min', 'noise']);
    const keys = buildKeyFindings({
      headlinePercentile: { percentile: 91.4, zoneLabel: 'Grad Zagreb' },
      walkability: WALK,
      market: MARKET,
      noiseFinding: NOISE,
      earthquakeThreat: 'x',
      earthquake: { intenzitet: 'VII' },
      sectionVisible: (k) => visible.has(k),
    });
    expect(keys.map((f) => f.key)).toEqual(['walk', 'watch']);
    expect(keys.find((f) => f.key === 'watch').text).toBe('Cestovna buka Lday 65 dB.');
  });
});

describe('nedostaci kao nalazi s dokazom (buildPracticeCons)', () => {
  const korajca = () => buildPracticeCons({
    scores: [
      score(22, 'Tržnice i komercijalna mjesta', 2.6, { nearestDistanceKm: 1.13 }),
      score(20, 'Hitne službe', 3.3, { nearestDistanceKm: 0.908 }),
      score(1, 'Dućani i komercijalne građevine', 10),
    ],
    scoreReach: {
      byCategoryId: {
        22: { measured: true, count: 0, nearestKm: null },
        20: { measured: true, count: 0, nearestKm: null },
      },
    },
    walkability: WALK,
    nearestEssentials: NEAREST,
    noiseFinding: NOISE,
    education: EDUCATION,
    essentials: WALKABILITY_ESSENTIALS,
  });

  it('četiri rečenice iz uzora, ne nazivi kategorija', () => {
    /* Dokaz da pada: vrati `allCons.map(name)` u 4.2 — Nedostaci opet glase
       „Noćni život i zabava, Tržnice…, Hitne službe, Praonice rublja". */
    expect(korajca()).toEqual([
      'Tržnice i komercijalna mjesta: izvan pješačkog dosega — najbliže je na 1,13 km.',
      'Povišena cestovna buka — strategijska karta buke: Lday 65 dB, Lnight 55 dB.',
      'Javni prijevoz nije u 5 minuta hoda — najbliže stajalište je na 471 m.',
      'Srednja škola je na rubu dosega (1,02 km), a fakulteta u pješačkom dosegu nema.',
    ]);
  });

  it('odsutnost na manje od praga nije nedostatak (Hitne službe, 908 m)', () => {
    // Dokaz da pada: postavi FAR_FOR_WALK_KM na 0 — „Hitne službe" uđe u popis.
    expect(FAR_FOR_WALK_KM).toBe(1);
    expect(korajca().join(' ')).not.toMatch(/Hitne/);
  });

  it('obrnuta skala rizika: visoka ocjena rizika NIJE nedostatak, niska jest', () => {
    /* Šesti put ista greška u ovom kodu: `score >= 5` na rizičnoj kategoriji
       nabraja NAJSIGURNIJE. Ovdje rizik ulazi samo kroz
       `negativeCategoryIsAConcern`. */
    const safe = score(30, 'Klizišta', 10, { isNegative: true, negativeImpactApplies: false, nearestDistanceKm: 2.03 });
    const near = score(31, 'Poplave', 2, { isNegative: true, negativeImpactApplies: true, nearestDistanceKm: 0.2 });
    const out = buildPracticeCons({ scores: [safe, near] });
    expect(out).toEqual(['Povišen rizik: Poplave — najbliže na 200 m.']);
  });

  it('esencijal koji fali u 15 min pokriva i kategoriju istog sadržaja — bez dvostruke rečenice', () => {
    const walk = {
      ...WALK,
      rows: WALK.rows.map((r) => (r.key === 'shops' ? { ...r, t5: false, t10: false, t15: false } : { ...r, t5: true })),
    };
    const out = buildPracticeCons({
      scores: [score(1, 'Dućani i komercijalne građevine', 1.5, { nearestDistanceKm: 2.4 })],
      scoreReach: { byCategoryId: { 1: { measured: true, count: 0, nearestKm: null } } },
      walkability: walk,
      nearestEssentials: [{ key: 'shops', km: 2.4 }],
      essentials: WALKABILITY_ESSENTIALS,
    });
    expect(out).toEqual(['Trgovina nije u 15 minuta hoda — najbliža je na 2,40 km.']);
  });

  it('bez izokrone nema nalaza o obrazovanju (1.5 tada broji krug, ne doseg)', () => {
    expect(buildPracticeCons({ education: { ...EDUCATION, usingReach: false } })).toEqual([]);
  });

  it('najviše četiri, buka nije istisnuta ni uz mnogo udaljenih kategorija', () => {
    const far = [1, 2, 3, 4].map((i) => score(100 + i, `Kategorija ${i}`, 1.2, { nearestDistanceKm: 2 + i }));
    const out = buildPracticeCons({ scores: far, noiseFinding: NOISE });
    expect(out).toHaveLength(4);
    expect(out[2]).toMatch(/^Povišena cestovna buka/);
  });
});

describe('najjače / slabije kategorije (selectStrongestWeakest)', () => {
  it('izjednačene ocjene ne bira redoslijed redaka nego broj sadržaja', () => {
    /* Korajca 37: deset kategorija s 10,0, a druga „najjača" bila je
       „Bankomati i banke" samo jer je stajala ranije u odgovoru. Dokaz da
       pada: vrati `sort` po ocjeni bez drugog ključa. */
    const out = selectStrongestWeakest([
      score(1, 'Dućani', 10, { count: 639 }),
      score(15, 'Bankomati i banke', 10, { count: 6 }),
      score(2, 'Restorani i kafići', 10, { count: 233 }),
      score(22, 'Tržnice', 2.6),
      score(20, 'Hitne službe', 3.3),
      score(30, 'Klizišta', 1, { isNegative: true }),
    ]);
    expect(out.strongest.map((c) => c.name)).toEqual(['Dućani', 'Restorani i kafići']);
    expect(out.weakest.map((c) => c.name)).toEqual(['Tržnice', 'Hitne službe']);
  });

  it('s malo kategorija ista kategorija ne stoji u oba popisa', () => {
    const out = selectStrongestWeakest([score(1, 'Dućani', 10), score(22, 'Tržnice', 2.6)]);
    expect(out.strongest.map((c) => c.name)).toEqual(['Dućani']);
    expect(out.weakest.map((c) => c.name)).toEqual(['Tržnice']);
  });
});

describe('Categories.ShowInReport — prikaz, ne izračun', () => {
  it('zastavica s retka ocjene ili iz mete; bez podatka se prikazuje', () => {
    expect(categoryShownInReport({ categoryId: 11, showInReport: false })).toBe(false);
    expect(categoryShownInReport({ categoryId: 11 }, { 11: { showInReport: false } })).toBe(false);
    expect(categoryShownInReport({ categoryId: 11 }, new Map([[11, { ShowInReport: false }]]))).toBe(false);
    expect(categoryShownInReport({ categoryId: 11 })).toBe(true);
    expect(hiddenInReport({ categoryId: 11 }, [11])).toBe(true);
    expect(hiddenInReport({ categoryId: 11 }, null)).toBe(false);
  });

  /* Mali model kroz pravi `buildShareReportSnapshot`. */
  const HERE = { lat: 45.8037, lon: 15.8832 };
  const circle = (km) => turf.circle([HERE.lon, HERE.lat], km, { units: 'kilometers', steps: 32 }).geometry.coordinates[0];
  const at = (km) => ({ reprojectedX: HERE.lon + km / 77.6, reprojectedY: HERE.lat, distance: km, type: 'point' });
  const items = (cid, name, kms) => kms.map((km, i) => ({ ...at(km), categoryId: cid, name: `${name} ${i}`, includeInTotals: true }));
  const SCORES = [
    score(1, 'Dućani i komercijalne građevine', 10, { count: 300, includeInTotals: true }),
    score(11, 'Smještajne jedinice', 10, { count: 900, includeInTotals: true }),
    score(22, 'Tržnice i komercijalna mjesta', 2.6, { nearestDistanceKm: 1.13, includeInTotals: true }),
    score(7, 'Noćni život i zabava', 2.2, { includeInTotals: true }),
  ];
  const model = (zonePercentiles = { city_zagreb: 91.4 }) => buildShareReportSnapshot({
    selectedLocation: HERE,
    selectedAddress: 'Ulica Vilima Korajca 37, Zagreb',
    selectedAddressDetails: { road: 'Ulica Vilima Korajca', house_number: '37', city: 'Zagreb' },
    configPolygons: [],
    scoresData: { totalLocationScore: 8.2, percentileRank: 99, primaryZoneKey: 'city_zagreb', zonePercentiles, scores: SCORES },
    coverageByConfiguration: [],
    locationNotesByEntity: [],
    commuteJobs: [],
    groupItemsByCategory: () => ({
      'Dućani i komercijalne građevine': items(1, 'Dućan', [0.05, 0.3, 0.6]),
      'Smještajne jedinice': items(11, 'Hostel', [0.2]),
      'Tržnice i komercijalna mjesta': items(22, 'Tržnica', [1.13]),
    }),
    contours: [5, 10, 15].map((m) => ({ type: 'pedestrian', timeMinutes: m, coordinates: circle(m === 5 ? 0.4 : m === 10 ? 0.85 : 1.0) })),
    categoryMetaById: { 11: { id: 11, showInReport: false }, 7: { id: 7, ShowInReport: false } },
    scoreBenchmark: { avgScore: 4.2, locationCount: 41322 },
    zoneRanking: { zoneLabels: { city_zagreb: 'Grad Zagreb' } },
  });

  it('skrivene kategorije izlaze iz prednosti, nedostataka i najjačih — ukupna ocjena ostaje', () => {
    /* Dokaz da pada: vrati `selectPros(scores, …)` u modelu — „Smještajne
       jedinice" (10,0, 900 sadržaja) postaju prva prednost lokacije. */
    const m = model();
    expect(m.categoryDisplay.hiddenCategoryIds.sort()).toEqual([11, 7].sort());
    expect(m.pros.map((p) => p.categoryName)).not.toContain('Smještajne jedinice');
    expect(m.cons.map((p) => p.categoryName)).not.toContain('Noćni život i zabava');
    expect(m.categoryDisplay.strongest.map((c) => c.categoryId)).toEqual([1]);
    expect(m.categoryDisplay.weakest.map((c) => c.categoryId)).toEqual([22]);
    expect(m.practiceCons[0]).toBe('Tržnice i komercijalna mjesta: izvan pješačkog dosega — najbliže je na 1,13 km.');
    expect(m.urbanScore100).toBe(82);
  });

  it('naslovnica dobiva ključne nalaze iz istog modela', () => {
    const m = model();
    expect(m.keyFindings.find((f) => f.key === 'rank')).toBeUndefined();
    expect(m.keyFindings.find((f) => f.key === 'walk').text).not.toMatch(/smještajne/i);
  });

  it('„Pozicija u širem kontekstu" ne ponavlja zonu koju već izgovara 4.1', () => {
    /* Ručno sređena verzija je ovu sekciju brisala: jedini redak bio je
       doslovna kopija „Lokacija se nalazi unutar gornjih 9 %…" iz 4.1. */
    expect(model().widerContext).toBeNull();
    const two = model({ city_zagreb: 91.4, county_zagrebacka: 97.2 }).widerContext;
    expect(Object.keys(two.zonePercentiles)).toEqual(['county_zagrebacka']);
    expect(two.lines).toEqual(['Lokacija se nalazi unutar gornjih 3 % analiziranih mrežnih točaka (Zagrebačka županija).']);
  });
});

describe('hrvatski zapis brojeva (ručna ispravka iz svakog izvještaja)', () => {
  it('decimalni zarez, razmak prije %, kilometri s dvije decimale', () => {
    expect(decHr(8.24)).toBe('8,2');
    expect(decHr(null)).toBe('');
    expect(pctHr(21.43)).toBe('21,4 %');
    expect(scoreHr(9)).toBe('9');
    expect(scoreHr(8.2)).toBe('8,2');
    expect(distanceHr(471)).toBe('471 m');
    expect(distanceHr(1130)).toBe('1,13 km');
    expect(formatNearestDistanceKm(2.03)).toBe('2,03 km');
  });

  it('ravni navodnici iz izvora postaju hrvatski, samo u paru', () => {
    expect(hrQuotes('Glazbena škola "Bonar"')).toBe('Glazbena škola „Bonar”');
    expect(hrQuotes('Bar "X')).toBe('Bar "X');
  });
});
