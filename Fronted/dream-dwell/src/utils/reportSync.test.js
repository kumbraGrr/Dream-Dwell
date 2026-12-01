/**
 * Guards the contract that DOCX, PDF and the web report render the SAME data.
 *
 * These three documents drifted for months because nothing compared them. The
 * inverted risk scale alone was fixed six separate times — snapshot, DOCX risk
 * levels, DOCX cons, DOCX SWOT, PDF cons, PDF verdict — because each generator
 * re-derived "is this category a problem?" inline instead of asking the shared
 * helper. Every fix held locally and the bug reappeared somewhere else.
 *
 * So these tests assert two things:
 *   1. the model answers every question a renderer might ask, and
 *   2. risk semantics come out right on the exact shape that kept breaking.
 *
 * A renderer that computes its own answer will not be caught here — it will be
 * caught by review, because the rule is now explicit: renderers read the model.
 */

import { buildShareReportSnapshot } from './buildShareReportSnapshot';
import { buildScoreVerdict, buildSwot, buildConclusion, selectPros } from './reportConclusion';
import { buildContextCompare, buildLocationCompare, compareVerdict } from './reportCompare';
import { getScoreCategoryDisplayName } from './categoryLabel';

const ring = [
  [15.85, 45.8], [15.95, 45.8], [15.95, 45.86], [15.85, 45.86], [15.85, 45.8],
];
const contours = [5, 10, 15].map((m) => ({
  type: 'pedestrian', timeMinutes: m, coordinates: ring,
}));

const poi = (n, cat) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${cat}-${i}`, name: `${cat} ${i}`, categoryName: cat,
    distance: 100 + i * 40, reprojectedX: 15.9, reprojectedY: 45.83, type: 'point',
  }));

/**
 * Deliberately includes a landslide category scoring 10 — hazard FAR away, i.e.
 * the safest possible reading. Every regression listed above rendered this as a
 * drawback or a threat.
 */
const SCORES = [
  { categoryId: 2, categoryName: 'Dućani i komercijalne građevine', score: 10 },
  { categoryId: 5, categoryName: 'Restorani i kafići', score: 10 },
  { categoryId: 19, categoryName: 'Javni prijevoz', score: 10 },
  { categoryId: 24, categoryName: 'Obrazovne ustanove', score: 10 },
  { categoryId: 13, categoryName: 'Zdravstvo', score: 10 },
  { categoryId: 15, categoryName: 'Parkovi', score: 2.8 },
  { categoryId: 34, categoryName: 'Klizišta', isNegative: true, negativeImpactApplies: false, score: 10 },
  { categoryId: 35, categoryName: 'Poplave', isNegative: true, negativeImpactApplies: true, score: 3.1 },
];

function buildModel(overrides = {}) {
  return buildShareReportSnapshot({
    selectedLocation: { lat: 45.83, lon: 15.9 },
    selectedAddress: 'Gospodska ulica 32, Zagreb',
    selectedAddressDetails: {
      road: 'Gospodska ulica', house_number: '32', city: 'Zagreb', postcode: '10090',
      suburb: 'Stenjevec', city_district: 'Podsused - Vrapče',
      display_name: 'Gospodska ulica 32, Podsused - Vrapče, Zagreb',
    },
    configPolygons: [],
    scoresData: {
      totalLocationScore: 8.74, percentileRank: 93.2,
      zonePercentiles: { city_zagreb: 87.2 }, scores: SCORES,
    },
    coverageByConfiguration: [
      { categoryId: 15, categoryName: 'Parkovi', coveragePercent: 14.6 },
    ],
    locationNotesByEntity: [],
    commuteJobs: [],
    groupItemsByCategory: () => ({
      'Dućani i komercijalne građevine': poi(24, 'Dućani i komercijalne građevine'),
      'Restorani i kafići': poi(31, 'Restorani i kafići'),
      'Javni prijevoz': poi(18, 'Javni prijevoz'),
      'Obrazovne ustanove': poi(9, 'Obrazovne ustanove'),
      Zdravstvo: poi(12, 'Zdravstvo'),
      Parkovi: poi(2, 'Parkovi'),
    }),
    totalItems: 96,
    contours,
    propertyType: 'stan',
    marketContext: {
      scope: 'district', scopeLabel: 'gradska četvrt', areaLabel: 'Podsused - Vrapče',
      row: {
        MedianPricePerM2: 3635, AvgPricePerM2: 3712, ListingCount: 59,
        P25PricePerM2: 3100, P75PricePerM2: 4150,
        FirstListingDate: '2024-01-05T00:00:00', LastListingDate: '2025-11-20T00:00:00',
      },
    },
    ...overrides,
  });
}

describe('naslovni postotak — isti u svim formatima', () => {
  /* Web je pokazivao `percentileRank` (cijela mreža, većinom polja), a Word i
     PDF zonu adrese. Model sada nosi JEDAN izbor koji svi ispisuju. */
  it('zona adrese ima prednost pred ukupnim postotkom', () => {
    const model = buildModel({
      scoresData: {
        totalLocationScore: 6.0, percentileRank: 95.2, primaryZoneKey: 'city_zagreb',
        zonePercentiles: { city_zagreb: 73.8, county_zagrebacka: 96.1 }, scores: SCORES,
      },
    });
    expect(model.headlinePercentile).toEqual({ percentile: 73.8, zoneKey: 'city_zagreb', zoneLabel: 'Grad Zagreb' });
  });

  it('bez ikakvog postotka nema ni naslovnog — ne izmišlja se', () => {
    const model = buildModel({
      scoresData: { totalLocationScore: 6.0, percentileRank: null, scores: SCORES },
    });
    expect(model.headlinePercentile).toBeNull();
  });
});

describe('report model — completeness', () => {
  const model = buildModel();

  // If any of these is missing, a renderer has to invent it, and that is how
  // the formats diverged in the first place.
  it.each([
    'market', 'conclusion', 'walkability', 'contextCompare', 'closingSummary', 'education',
  ])('exposes %s so no renderer has to compute it', (key) => {
    expect(model[key]).toBeDefined();
  });

  it('quotes a median with its sample size and the level it came from', () => {
    expect(model.market.medianPricePerM2Formatted).toBe('3.635 €/m²');
    expect(model.market.listingCount).toBe(59);
    expect(model.market.areaLabel).toBe('Podsused - Vrapče');
    expect(model.market.scopeLabel).toBe('gradska četvrt');
    // An unqualified figure reads as if it described the street.
    expect(model.market.note).toContain('Podsused - Vrapče');
  });

  it('never calls a mean a median', () => {
    const meanOnly = buildModel({
      marketContext: {
        scope: 'overall', areaLabel: 'Grad Zagreb',
        row: { AvgPricePerM2: 4000, ListingCount: 900 },
      },
    });
    expect(meanOnly.market.statLabel).toBe('prosjek');
    expect(meanOnly.market.isMedian).toBe(false);
  });

  it('keeps mapOverlays last — bulky geometry truncates everything after it', () => {
    expect(Object.keys(model).pop()).toBe('mapOverlays');
  });
});

describe('inverted risk scale — the bug that came back six times', () => {
  const model = buildModel();

  it('does not list a far-away hazard as a threat', () => {
    expect(model.conclusion.swot.threats.join(' ')).not.toMatch(/Klizišta/);
  });

  it('does list a genuinely near hazard as a threat', () => {
    expect(model.conclusion.swot.threats.join(' ')).toMatch(/Poplave/);
  });

  it('does not list a far-away hazard as a drawback', () => {
    expect(model.cons.map((c) => c.categoryName).join(' ')).not.toMatch(/Klizišta/);
  });

  it('reports a far-away hazard as LOW risk, not high', () => {
    const landslide = model.environmentalRisks.find((r) => /Klizišta/.test(r.categoryName));
    expect(landslide.level).toBe('Nema utjecaja');
  });

  it('says so plainly when nothing is at risk', () => {
    const safe = buildSwot({
      pros: [], cons: [],
      scores: [{ categoryName: 'Klizišta', isNegative: true, negativeImpactApplies: false, score: 10 }],
    });
    expect(safe.threats).toEqual(['Nisu detektirani znatni okolišni rizici.']);
  });
});

describe('environmental threats the score never captures (noise, seismic)', () => {
  // Noise and earthquake intensity are not score categories, so SWOT only
  // learns about them through `extraThreats` from the snapshot. Without that
  // plumbing, "Prijetnje: nema rizika" sat next to a "povišena buka" note for
  // the same address — the same kind of self-contradiction the inverted-scale
  // block above exists to prevent.

  it('surfaces a non-score threat (e.g. noise) instead of claiming "no risks"', () => {
    const noise = 'Povišena buka na lokaciji (vidi stratešku kartu buke i napomene).';
    const swot = buildSwot({ pros: [], cons: [], scores: [], extraThreats: [noise] });
    expect(swot.threats).toContain(noise);
    expect(swot.threats.join(' ')).not.toMatch(/Nisu detektirani znatni okolišni rizici/);
  });

  it('keeps score-based risks and non-score threats together', () => {
    const swot = buildSwot({
      pros: [], cons: [],
      scores: [{ categoryName: 'Poplave', isNegative: true, negativeImpactApplies: true, score: 3.1 }],
      extraThreats: ['Povišena buka na lokaciji (vidi stratešku kartu buke i napomene).'],
    });
    expect(swot.threats.some((t) => /Poplave/.test(t))).toBe(true);
    expect(swot.threats.some((t) => /buka/i.test(t))).toBe(true);
  });
});

describe('verdicts and comparisons refuse to overclaim', () => {
  it('invents no verdict without a score (Number(null) is 0, which is finite)', () => {
    expect(buildScoreVerdict({ totalScore: null })).toBeNull();
    expect(buildScoreVerdict({ totalScore: undefined })).toBeNull();
    expect(buildScoreVerdict({ totalScore: '' })).toBeNull();
  });

  it('grades a real low score honestly', () => {
    expect(buildScoreVerdict({ totalScore: 3 }).key).toBe('below');
  });

  it('does not quote a city-wide median as a local opportunity', () => {
    const swot = buildSwot({
      pros: [], cons: [], scores: [],
      market: {
        hasMedian: true, scope: 'overall', areaLabel: 'Grad Zagreb',
        listingCount: 4621, medianPricePerM2Formatted: '4.000 €/m²',
      },
    });
    expect(swot.opportunities.join(' ')).not.toMatch(/Grad Zagreb/);
  });

  it('says "nedostaje podataka" rather than guessing a dimension', () => {
    expect(compareVerdict(null).key).toBe('missing');
    expect(buildContextCompare({}).hasAnyData).toBe(false);
  });

  it('treats one location as no comparison at all', () => {
    expect(buildLocationCompare({ compareA: { address: 'A' } })).toBeNull();
    const two = buildLocationCompare({
      compareA: { address: 'A', totalItems: 10, topCategories: [{ category: 'x', count: 2 }] },
      compareB: { address: 'B', totalItems: 20, topCategories: [{ category: 'y', count: 3 }] },
    });
    // Union of categories: a category only B has must still get a row.
    expect(two.indicatorRows.length).toBe(4);
  });

  it('reports a profile only when at least two of its groups matched', () => {
    const thin = buildConclusion({
      totalScore: 7, scores: [{ categoryName: 'Javni prijevoz', score: 10 }],
    });
    thin.profiles.forEach((p) => expect(p.groupsHit).toBeGreaterThanOrEqual(2));
  });
});

/* PLAN-narativ-ocjene, test 6: ista adresa mora dati ISTI popis prednosti u
   snimci, PDF-u i DOCX-u. Tri kopije filtra su se razišle (nijedna nije
   provjeravala includeInTotals); sada sva tri renderera zovu isti selectPros.
   Da generatori zaista zovu zajedničku funkciju — a ne svoju ponovno iskopiranu
   verziju — čuva izvorni sken u report.purity.test.js, jer puno pokretanje
   jsPDF/docx generatora ovdje ne ide. */
/* A1 (zadaća „provjereno, nema"): popis kategorija koje su provjerene i nisu
   vratile sadržaj dolazi iz backenda (/customer/score → CheckedEmpty) i
   prolazi kroz A5 filtar — kategorija čija sekcija već ima vlastitu rečenicu
   „nema" na ekranu NE ide u sažetak. DOKAZ DA PADAJU: makni
   ABSENCE_ALREADY_SPOKEN filtar iz buildShareReportSnapshot — 'Javni prijevoz'
   se vrati uz vidljivu sekciju (prvi test), a note ga spomene (drugi). */
describe('zadatak A — „provjereno, nema": nalaz, bez ponavljanja', () => {
  const absence = [
    { categoryId: 19, name: 'Javni prijevoz', section: 'public_transport' },
    { categoryId: 99, name: 'Tržnice', section: 'objects_in_reach' },
  ];

  it('sekcija vidljiva → kategorija NE ide u sažetak (već ima vlastitu „nema" rečenicu)', () => {
    const model = buildModel({
      visibleSections: ['public_transport', 'objects_in_reach'],
      scoresData: {
        totalLocationScore: 8.74,
        scores: SCORES,
        checkedEmpty: absence,
      },
    });
    const names = (model.checkedEmptyCategories || []).map((a) => a.name);
    expect(names).not.toContain('Javni prijevoz');
    expect(names).toContain('Tržnice');
    // Rečenica je sastavljena u modelu (A6): mjeri, ne optužuje.
    expect(model.checkedEmptyNote).toContain('provjereni su i nisu pronađeni');
    expect(model.checkedEmptyNote).toContain('Tržnice');
    expect(model.checkedEmptyNote).not.toContain('Javni prijevoz');
  });

  /* Čuvar se veže na `categoryId`, ne na ime — ime je operaterska postavka
     koja se mijenja iz Managera (`UserFriendlyName`). Da je vezan na ime,
     preimenovanje bi TIHO vratilo ponavljanje: kupac bi istu činjenicu čitao
     dvaput, a nijedan test to ne bi uhvatio jer testovi koriste fiksna imena.

     DOKAZ DA PADA: makni `categoryIds` uvjet iz `ABSENCE_ALREADY_SPOKEN`
     (ostavi samo `p.re.test(...)`) — 'Mobilnost' se probije u sažetak i
     `not.toContain` padne. */
  it('preimenovana kategorija se i dalje prepoznaje (veže se na Id, ne na ime)', () => {
    const model = buildModel({
      visibleSections: ['public_transport', 'objects_in_reach'],
      scoresData: {
        totalLocationScore: 8.74,
        scores: SCORES,
        checkedEmpty: [
          // Isti Id 19, ime promijenjeno u Manageru — više ne sadrži
          // „prijevoz", „autobus" ni bilo koju riječ iz pomoćnog uzorka.
          { categoryId: 19, name: 'Mobilnost', section: 'public_transport' },
          { categoryId: 99, name: 'Tržnice', section: 'objects_in_reach' },
        ],
      },
    });
    const names = (model.checkedEmptyCategories || []).map((a) => a.name);
    expect(names).not.toContain('Mobilnost');
    expect(names).toContain('Tržnice');
  });

  it('sekcija SKRIVENA → kategorija ostaje u sažetku (jedino mjesto gdje se čuje)', () => {
    const model = buildModel({
      visibleSections: ['objects_in_reach'],
      scoresData: {
        totalLocationScore: 8.74,
        scores: SCORES,
        checkedEmpty: absence,
      },
    });
    const names = (model.checkedEmptyCategories || []).map((a) => a.name);
    expect(names).toContain('Javni prijevoz');
    expect(model.checkedEmptyNote).toContain('Javni prijevoz');
  });

  it('interni put (bez checkedEmpty) → ne tvrdi ništa: prazno ≠ nepoznato', () => {
    const model = buildModel();
    expect(model.checkedEmptyCategories).toEqual([]);
    expect(model.checkedEmptyNote).toBeNull();
  });

  it('A6: dulji popis se skraćuje uz broj', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      categoryId: 100 + i, name: `Kategorija ${i}`, section: 'objects_in_reach',
    }));
    const model = buildModel({
      visibleSections: ['objects_in_reach'],
      scoresData: { totalLocationScore: 8.7, scores: SCORES, checkedEmpty: many },
    });
    expect(model.checkedEmptyNote).toContain('i još 3');
    expect(model.checkedEmptyNote).not.toContain('Kategorija 6');
  });
});

describe('prednosti — jedan izbor za snimku, PDF i DOCX', () => {
  it('model.pros je točno ono što vraća zajednički izbor', () => {
    const model = buildModel();
    expect(model.pros.map((p) => p.categoryName))
      .toEqual(selectPros(SCORES).map((s) => getScoreCategoryDisplayName(s)));
  });

  it('kategorija isključena iz ukupne ocjene ne ulazi u prednosti ni ovdje', () => {
    /* Dokaz da pada: makni countsTowardTotal iz rankPositiveScores (isti dokaz
       kao u reportConclusion.test.js, ali kroz CIJELI model) — „Slučajne
       zgode" s 10.0 bi se vratila u popis prednosti. */
    const model = buildModel({
      scoresData: {
        totalLocationScore: 8.74, percentileRank: 93.2,
        zonePercentiles: { city_zagreb: 87.2 },
        scores: [
          ...SCORES,
          { categoryId: 99, categoryName: 'Slučajne zgode', score: 10, includeInTotals: false },
        ],
      },
    });
    expect(model.pros.map((p) => p.categoryName)).not.toContain('Slučajne zgode');
    // A redovite prednosti ostaju — filter nije oborio cijeli popis.
    expect(model.pros.length).toBeGreaterThan(0);
  });
});

/* A1 (zadaća „ponavljanje podataka"): SWOT „Snage/Slabosti" ne smiju biti goli
   nazivi kategorija — to je bio DOSLOVNO isti niz koji „Prednosti/Nedostaci"
   nose, pa je kupac čitao isti sadržaj dvaput na istoj stranici. Sada su
   rečenice s dokazom, pa presjek s nazivima mora biti prazan.

   PROVJERENO DA PADAJU: vrati u buildSwot
   `const strengths = pros.slice(0, 4).map(name);` (i isto za weaknesses) —
   presjek se napuni i test pocrveni. */
describe('SWOT ne prepisuje Prednosti/Nedostatke', () => {
  it('presjek snaga i prvih prednosti je PRAZAN', () => {
    const model = buildModel();
    const prosNames = model.pros.slice(0, 4).map((p) => p.categoryName);
    const strengths = model.conclusion.swot.strengths;
    expect(strengths.length).toBeGreaterThan(0);
    expect(strengths.filter((s) => prosNames.includes(s))).toEqual([]);
    // Svaka snaga nosi DOKAZ — ocjenu uz ime, jer je to razlika od pukog
    // ponavljanja popisa.
    strengths.forEach((s) => expect(s).toMatch(/\/10\)/));
  });

  it('presjek slabosti i prvih nedostataka je PRAZAN', () => {
    const model = buildModel();
    const consNames = model.cons.slice(0, 4).map((c) => c.categoryName);
    const weaknesses = model.conclusion.swot.weaknesses;
    expect(weaknesses.filter((w) => consNames.includes(w))).toEqual([]);
  });
});

/* A6 + B1 + A7.5 (zadaća „ponavljanje podataka"): tekst čita IZVOR koji je
   već brojao drugačije. Fixture je zato namjerno nezgodan: jedna obrazovna
   kategorija nosi 5 stavki od kojih su 3 RAZLIČITE točke (A i B se ponavljaju
   — ista točka iz dvije konfiguracije), a prijevoz ima 6 redaka od kojih su 3
   različita stajališta (peroni/smjerovi istog stajališta). */
describe('brojke, rizici i buka u tekstu dolaze iz istog izvora', () => {
  const dupPoints = (names) => names.map((nm, i) => ({
    id: `edu-${i}`, name: nm, categoryName: 'Obrazovne ustanove',
    distance: 100 + i * 40,
    // A i B se ponavljaju: ista točka iz „dvije konfiguracije".
    reprojectedX: 15.9 + [0.001, 0.002, 0.003, 0.001, 0.002][i],
    reprojectedY: 45.83,
    type: 'point',
  }));

  const buildModelWithText = (overrides = {}) => {
    const model = buildModel({
      groupItemsByCategory: () => ({
        'Obrazovne ustanove': dupPoints(['Škola A', 'Škola B', 'Škola C', 'Škola A', 'Škola B']),
        'Javni prijevoz': [
          ['Trg A - jug', 'Trg A - sjever', 'Trg A - peron 3', 'Trg B', 'Trg C - 1', 'Trg C - 2'].map((nm, i) => ({
            id: `stop-${i}`, name: nm, categoryName: 'Javni prijevoz',
            columnNames: ['Naziv'], columnValues: [nm],
            distance: 100 + i * 30,
            reprojectedX: 15.9 + i * 0.0015, reprojectedY: 45.832,
            type: 'point',
          })),
        ][0],
      }),
      ...overrides,
    });
    return model;
  };

  it('stručni komentar citira DEDUPLICIRANI broj, ne sirovi redak', () => {
    /* Dokaz da pada: vrati `entry.count` u concreteParts (stari izvor) —
       komentar bi citirao 5 obrazovnih (duplikati brojani) i 6 stajališta
       (peroni brojani kao stajališta). */
    const model = buildModelWithText();
    expect(model.expertComment).toContain('obrazovne ustanove (3)');
    expect(model.expertComment).toContain('stajališta javnog prijevoza (3)');
    expect(model.expertComment).not.toContain('obrazovne ustanove (5)');
    expect(model.expertComment).not.toContain('stajališta javnog prijevoza (6)');
  });

  it('buka iz karte ide u komentar — „nije izdvojila rizike" samo kad su OBA izvora prazna', () => {
    /* Dokaz da pada: makni `extraThreats` iz `buildExpertComment` poziva —
       komentar bi uz 75 dB buke u SWOT-u i dalje tvrdio da rizika nema. */
    const model = buildModelWithText({
      zagrebSkbWmsInfo: {
        noiseRazinaDb: { cesta: { Lday: 60, Lden: 75, Lnight: 58 } },
      },
    });
    expect(model.conclusion.swot.threats.join(' ')).toMatch(/cestovni promet, Lden ≥ 75 dB/);
    // Malim slovom unutar rečenice — vlasnikova ručna ispravka (pitch Korajca 37).
    expect(model.expertComment).toContain('strategijska karta buke: cestovni promet, Lden ≥ 75 dB');
    expect(model.expertComment).not.toContain('nije izdvojila');
  });

  it('noć ima NIŽI prag — Lnight 58 dB je nalaz, iako je ispod dnevnih 65', () => {
    /* Dokaz da pada: vrati jedan prag HIGH_DB = 65 na sve pokazatelje —
       Lnight 58 ne pokrene upozorenje i komentar se vrati na „nije izdvojila". */
    const model = buildModelWithText({
      zagrebSkbWmsInfo: {
        noiseRazinaDb: { cesta: { Lnight: 58 } },
      },
    });
    expect(model.conclusion.swot.threats.join(' ')).toMatch(/Lnight ≥ 58 dB/);
    expect(model.expertComment).toContain('Lnight ≥ 58 dB');
  });
});
