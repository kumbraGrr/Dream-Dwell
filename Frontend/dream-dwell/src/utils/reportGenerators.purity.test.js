/**
 * DOCX i PDF ne smiju SAMI izvoditi ono što model već nosi (B4 / Z1).
 *
 * ŠTO SE OVDJE ČUVA
 * ─────────────────
 * Informativni slojevi imaju jedan izvod — `buildInformationLayers` u
 * `buildShareReportSnapshot`, koji sažima poligone i izostavlja slojeve već
 * prikazane u 1.5. Oba generatora imaju i VLASTITU, stariju kopiju tog izvoda
 * (`infoOnlyByCategory`) koja je nekad drukčije sažimala poligone i ponovno
 * ispisivala potres što ga je model već premjestio u 1.5 — dva popisa u istom
 * prodanom dokumentu.
 *
 * Kopija je zadržana namjerno, kao rezerva za pozive BEZ modela (ad-hoc izvoz,
 * stariji testovi). Ali rezerva koja se može tiho pretvoriti u glavni put je
 * upravo kako je razilaženje i nastalo. Ovaj test drži da model ima prednost.
 *
 * ZAŠTO NAD IZVOROM, A NE NAD IZLAZOM
 * ───────────────────────────────────
 * Pokrenuti oba generatora znači jsPDF i docx u jsdomu za tvrdnju o GRANANJU,
 * a ne o sadržaju. Isti kompromis već stoji u `report.purity.test.js` i ondje
 * je opravdan istim razlogom: pravilo u komentaru ne drži ništa, a ovakav test
 * drži ono što se doista može pokvariti — da netko ukloni `else` i pusti obje
 * grane da pišu.
 */

const fs = require('fs');
const path = require('path');

const GENERATORS = [
  ['detailsDocxGenerator.js', path.resolve(__dirname, 'detailsDocxGenerator.js')],
  ['detailsPdfGenerator.js', path.resolve(__dirname, 'detailsPdfGenerator.js')],
];

describe('informativni slojevi: model ima prednost pred vlastitim izvodom', () => {
  it.each(GENERATORS)('%s čita `reportModel.informationLayers`', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/reportModel\?\.informationLayers/);
  });

  it.each(GENERATORS)('%s drži vlastiti izvod u `else` grani', (_name, file) => {
    /* Dokaz da pada: zamijeni `} else {` iznad `infoOnlyByCategory.forEach`
       običnim zatvaranjem bloka — obje grane tada pišu i dokument dobiva dva
       popisa informativnih slojeva, kao prije spajanja. */
    const src = fs.readFileSync(file, 'utf8');
    const at = src.indexOf('infoOnlyByCategory.forEach');
    expect(at).toBeGreaterThan(0);

    // Grana mora biti otvorena PRIJE rezervnog izvoda i poslije čitanja modela.
    const modelAt = src.indexOf('reportModel?.informationLayers');
    expect(modelAt).toBeGreaterThan(0);
    expect(modelAt).toBeLessThan(at);

    const between = src.slice(modelAt, at);
    expect(between).toMatch(/if\s*\(\s*modelInfoLayers\?\.length\s*>\s*0\s*\)/);
    expect(between).toMatch(/\}\s*else\s*\{/);
  });

  it.each(GENERATORS)('%s ne broji sadržaje mimo `summarizeCategoryEntries` (A6)', (_name, file) => {
    /* Isti obrazac, druga brojka: broj sadržaja u tekstu mora doći iz jednog
       dedupliciranog brojača. Generator koji negdje uzme `entry.count` vraća
       nas na „obrazovanje 42 / 33 / 37" — tri brojke za istu stvar u tri
       dijela istog izvještaja.

       Traži se doslovno `.count` nad `categoryEntries` stavkom; `amenitiesByCategory`
       iz modela je dopušten jer JEST taj brojač. */
    const src = fs.readFileSync(file, 'utf8');
    const offenders = src
      .split('\n')
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => /\bentry\.count\b|\bcat\.count\b/.test(line));
    expect(offenders).toEqual([]);
  });

  /* Zadatak A (A4): rečenica „provjereno, nema" dolazi GOTOVA iz modela
     (`checkedEmptyNote` — formulacija i skraćivanje su u A6 helperu). Dokaz da
     pada: obriši `reportModel?.checkedEmptyNote` iz bilo kojeg od dva
     generatora — test prijavi taj fajl. */
  it.each(GENERATORS)('%s ispisuje gotovu `checkedEmptyNote` iz modela', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/reportModel\?\.checkedEmptyNote/);
  });
});

/**
 * Sekcija 1.3 je već jednom pukla na tri strane: PDF je crtao sirove
 * kategorije iz baze (bez razina, bez reza na radijus, bez stupca „Najbliža"),
 * dok su DOCX i web dijelili `buildEducationBuckets`. Zato se ovdje čuva i
 * TREĆI renderer — web — a ne samo dva generatora.
 */
const EDU_RENDERERS = [
  ['detailsDocxGenerator.js', path.resolve(__dirname, 'detailsDocxGenerator.js')],
  ['detailsPdfGenerator.js', path.resolve(__dirname, 'detailsPdfGenerator.js')],
  [
    'SharedReportView.js',
    path.resolve(__dirname, '..', 'components', 'SharedReportView.js'),
  ],
];

describe('obrazovanje 1.3: sva tri formata dijele kante i formatiranje', () => {
  it.each(EDU_RENDERERS)('%s ispisuje ćeliju kroz `formatEducationNearest`', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/formatEducationNearest/);
  });

  it.each(EDU_RENDERERS)('%s sastavlja rečenicu o razinama kroz model', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/formatEducationMissingNote/);
  });

  it.each(EDU_RENDERERS)('%s nema vlastitu ternarnu ćeliju „najbliža"', (_name, file) => {
    /* Dokaz da pada: vrati `e.nearestM != null ? `${e.nearestM} m` : '—'` u
       bilo koji od tri renderera — taj format tada opet pokazuje crticu ondje
       gdje druga dva pišu najbližu ustanovu izvan zone. */
    const src = fs.readFileSync(file, 'utf8');
    const offenders = src
      .split('\n')
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => /nearestM\s*!=\s*null\s*\?/.test(line));
    expect(offenders).toEqual([]);
  });

  it.each(EDU_RENDERERS.slice(0, 2))('%s ne svrstava obrazovanje sam (%s)', (_name, file) => {
    /* PDF je ovdje bio izuzetak: `eduCategories.map(...)` izravno u tablicu.
       Kante moraju doći iz zajedničkog modula. */
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/buildEducationBuckets\(/);
  });
});

/**
 * Sekcija 1.4 mora brojati RAZLIČITE TOČKE, ne retke.
 *
 * Nađeno u izdanom izvještaju: 1.4 je pisala „Dućani i komercijalni sadržaji —
 * 149", a SWOT za istu adresu „140 sadržaja u 15 min hoda". Devet razlike su
 * bili duplikati: istu trgovinu vraćaju dvije konfiguracije, a 1.4 je brojala
 * `items.length`. Jedini brojač koji broji različite točke je
 * `summarizeCategoryEntries`.
 */
describe('sekcija 1.4: jedan brojač sadržaja', () => {
  const docx = () => fs.readFileSync(path.resolve(__dirname, 'detailsDocxGenerator.js'), 'utf8');

  /* Ni ISPRAVNA kopija brojača nije dovoljna: Vilima Korajca 37, izdanje 25 —
     1.4 „Vrtići 7", 1.5 „Vrtići 4". Generator je brojao različite točke kroz
     `summarizeCategoryEntries` (dakle „ispravno"), ali nad ulazom na kojem
     pravilo „ista ustanova" nije bilo primijenjeno. Brojke dolaze iz modela
     (`walkReachTable`), a generator ih samo ispisuje.

     Dokaz da pada: vrati `summarizeCategoryEntries(` u bilo koji generator. */
  it.each(EDU_RENDERERS)('%s ispisuje tablicu dosega iz modela', (_name, file) => {
    expect(fs.readFileSync(file, 'utf8')).toMatch(/walkReachTable/);
  });

  it.each(GENERATORS)('%s ne broji sadržaje sam (`summarizeCategoryEntries`)', (_name, file) => {
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/summarizeCategoryEntries\(/);
  });

  it.each(GENERATORS)('%s ne razvrstava sadržaje u kante sam', (_name, file) => {
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/bucketEntriesByCategory\(/);
  });

  it.each(GENERATORS)('%s ne broji `items.length` unutar izokrone', (_name, file) => {
    /* Dokaz da pada: vrati `items.filter(... isPointInIsochrone ...).length` —
       ista trgovina iz dvije konfiguracije opet se broji dvaput. */
    const offenders = fs.readFileSync(file, 'utf8')
      .split('\n')
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => /isPointInIsochrone\(/.test(line) && /\.length/.test(line));
    expect(offenders).toEqual([]);
  });

  it('DOCX nema privatnu kopiju medijana 5 najbližih', () => {
    /* Dokaz da pada: vrati `distanceStatsFor` u generator — modul već računa
       istu brojku (`avgDistanceM`), pa bi dvije kopije opet mogle odlutati. */
    expect(docx()).not.toMatch(/distanceStatsFor/);
  });

  /* `const` je vezan uz blok. Kad je `inIsochrone` stajao unutar pješačkog
     bloka, tablica „Dostupnost automobilom" ga je zvala izvana i rušila cijeli
     izvoz Worda ReferenceErrorom — isti kvar koji je jednom već ubio DOCX
     izvoz (`categoryEntryMatchesKeywords`). Deklaracija mora prethoditi PRVOM
     izrazu izokronske grane. */
  it('tablica za auto čita brojke iz modela, ne broji točke s karte', () => {
    /* Točke na karti sežu samo do 15 min HODA — brojanje njih unutar
       izokrona auta dalo je stupce 10 i 15 min jednake pješačkom stupcu
       (Korajca 37, izvještaj 23). Broji server; v. carReach.js. */
    const pdf = () => fs.readFileSync(path.resolve(__dirname, 'detailsPdfGenerator.js'), 'utf8');
    for (const src of [docx(), pdf()]) {
      expect(src).toContain('reportModel?.carReach');
      expect(src).not.toMatch(/Isochrone\('car'/);
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════
   Jedan brojač esencijala i jedan skup obrazovnih ustanova
   ═══════════════════════════════════════════════════════════════════════
   Oboje je nađeno u izdanom izvještaju (Vilima Korajca 37):

     1.3  „Najbliži restoran / kafić — —"   4.1  „Restorani i kafići — 77, 24 m"
     1.3  „5/6 osnovnih sadržaja"           4.4  „4/6 kriterija"
     1.4  Osnovne 2 + Srednje 2             1.5  Osnovne 2 + Srednje 1

   U svim trima slučajevima uzrok je bila DRUGA KOPIJA istog pravila. */
describe('esencijali: jedan izračun za 1.3 i 4.4', () => {
  const docx = () => fs.readFileSync(path.resolve(__dirname, 'detailsDocxGenerator.js'), 'utf8');

  it('DOCX ne računa `computeWalkability` dvaput', () => {
    /* Dokaz da pada: vrati drugi poziv u blok 4.4 — i „5/6" iz 1.3 opet može
       odlutati od „4/6" iz 4.4 u istom dokumentu. */
    const calls = docx().match(/computeWalkability\(/g) || [];
    expect(calls).toHaveLength(1);
  });

  it('DOCX ne drži privatnu kopiju podudaranja kategorija', () => {
    /* Traži se POZIV ili DEKLARACIJA, ne spomen imena: povijesna napomena u
       komentaru („isti kvar koji je jednom već ubio DOCX izvoz") mora smjeti
       ostati — ona je jedini zapis zašto `inIsochrone` stoji gdje stoji. */
    const src = docx();
    expect(src).not.toMatch(/(function\s+|=\s*)categoryEntryMatchesKeywords\b/);
    expect(src).not.toMatch(/\bcategoryEntryMatchesKeywords\(/);
    expect(src).not.toMatch(/\bnearestDistanceFor(Essential|Keywords)\b/);
  });

  it('popis semantičkih oznaka esencijala postoji samo u `walkability.js`', () => {
    const src = fs.readFileSync(path.resolve(__dirname, 'walkability.js'), 'utf8');
    expect(src).toMatch(/ESSENTIAL_SEMANTIC_TAGS/);
    for (const [, file] of GENERATORS) {
      expect(fs.readFileSync(file, 'utf8')).not.toMatch(/'walkability-food'/);
    }
  });

  it('oznake su POJAČANJE, ne isključiva vrata', () => {
    /* Uvjet `if (semTags.length > 0) return entryHasAnySemanticTag(…)` je
       kategoriju s pogrešnom oznakom proglašavao dokazano-nečim-drugim, pa je
       konfiguracija mogla tiho ukloniti esencijal iz izvještaja. */
    const src = fs.readFileSync(path.resolve(__dirname, 'walkability.js'), 'utf8');
    expect(src).not.toMatch(/if \(semTags\.length > 0\) \{\s*return entryHasAnySemanticTag/);
  });
});

describe('obrazovanje: jedan skup ustanova za 1.4, 1.5 i 4.1', () => {
  it('model izbacuje ponovljene obrazovne zapise PRIJE nego što izvede kante', () => {
    const src = fs.readFileSync(path.resolve(__dirname, 'buildShareReportSnapshot.js'), 'utf8');
    const prune = src.indexOf('dropDuplicateEducationItems(');
    const entries = src.indexOf('const categoryEntries = enrichCategoryEntriesWithHexCounts');
    expect(prune).toBeGreaterThan(0);
    expect(entries).toBeGreaterThan(0);
    expect(prune).toBeLessThan(entries);
  });

  it('pravilo različitih ustanova postoji samo u `educationBuckets.js`', () => {
    const src = fs.readFileSync(path.resolve(__dirname, 'educationBuckets.js'), 'utf8');
    expect(src).toMatch(/export function distinctEducationCandidates/);
    // Nijedan generator ne smije imati vlastiti dedup po koordinatama.
    for (const [, file] of GENERATORS) {
      expect(fs.readFileSync(file, 'utf8')).not.toMatch(/seenCoords/);
    }
  });
});

/* Sekcija 2 (smjerovi grada × doba dana) i „Udaljenost do centra".
   Word je rute zvao SAM pri svakom izvozu (20 TomTom poziva), PDF svoj dio
   zasebno, s vlastitom kopijom koordinata centra — a glavna brojka je bila
   promet u trenutku izrade. Dohvat je sada JEDAN, u `buildReportModel`
   (`cityConnections.js`), i rendereri ga samo ispisuju.

   Dokaz da pada: vrati `svc.getTomTomCarRoute(` u bilo koji generator. */
describe('prometna povezanost: rendereri ne zovu rute', () => {
  it.each(GENERATORS)('%s ne zove TomTom, OTP ni Valhallu', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).not.toMatch(/\.getTomTomCarRoute\(/);
    expect(src).not.toMatch(/\.getOtpTripPlan\(/);
    expect(src).not.toMatch(/\.getPedestrianRoute\(/);
    expect(src).not.toMatch(/ConfigurationManagerService/);
  });

  it.each(EDU_RENDERERS)('%s čita `cityConnections` iz modela', (_name, file) => {
    expect(fs.readFileSync(file, 'utf8')).toMatch(/cityConnections/);
  });

  it('popis odredišta postoji samo jednom', () => {
    for (const [, file] of GENERATORS) {
      expect(fs.readFileSync(file, 'utf8')).not.toMatch(/const ZAGREB_DESTINATIONS\s*=/);
    }
  });
});
