/**
 * Dva pravila koja drže fazu E na okupu.
 *
 * 1. KOMPONENTE NIŠTA NE DOHVAĆAJU.
 *    Čim komponenta sama nešto dohvati, `/report/:id` i `/analiza` prestaju
 *    biti usporedivi, a brava na sekcijama može se zaobići iz komponente —
 *    kupčeva bi stranica kroz nju dosegla ono što joj je operater ugasio.
 *    Pravilo u komentaru ne drži ništa; ovaj test drži.
 *
 * 2. PREPISANI CSS SE NIJE RAZIŠAO.
 *    `report.css` nosi kopiju `sr-*` pravila iz `SharedReportView.css` (zašto:
 *    vidi zaglavlje `report.css`). Kopija koja se tiho razidje znači da ista
 *    tablica na dvije stranice izgleda različito, a nitko ne zna zašto. Test
 *    uspoređuje pravila po selektoru i pada s imenom onoga koje se razlikuje.
 */

const fs = require('fs');
const path = require('path');

const REPORT_DIR = __dirname;
const SHARED_CSS = path.resolve(__dirname, '../SharedReportView.css');
const REPORT_CSS = path.join(REPORT_DIR, 'report.css');

/**
 * Kod bez komentara.
 *
 * Prva verzija je skenirala i komentare, uz obrazloženje da je „ovdje bi se
 * moglo dohvatiti…" početak istog puta. Prijavila je `index.js` — čiji doc
 * blok NABRAJA zabranjene pojmove upravo zato da pravilo bude zapisano. Lažna
 * uzbuna nad vlastitom dokumentacijom je najbrži način da ljudi nauče
 * preskakati provjeru, pa se komentari sada odbacuju. Pravilo se drži nad
 * kodom, gdje i vrijedi.
 */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Sve .js datoteke u mapi, bez testova. */
function sourceFiles() {
  return fs
    .readdirSync(REPORT_DIR)
    .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
    .map((f) => ({
      file: f,
      src: stripComments(fs.readFileSync(path.join(REPORT_DIR, f), 'utf8')),
    }));
}

describe('zajedničke komponente ništa ne dohvaćaju', () => {
  const files = sourceFiles();

  it('mapa ima komponente (test ne smije proći jer je prazna)', () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it.each([
    ['fetch(', /\bfetch\s*\(/],
    ['API_BASE_URL', /API_BASE_URL/],
    ['axios', /\baxios\b/],
    ['XMLHttpRequest', /\bXMLHttpRequest\b/],
    ['import iz config/api', /from\s+['"].*config\/api['"]/],
  ])('nigdje se ne pojavljuje %s', (_label, pattern) => {
    const offenders = files.filter(({ src }) => pattern.test(src)).map(({ file }) => file);
    expect(offenders).toEqual([]);
  });
});

/** „sel { body }" na prvoj razini → mapa selektor → normalizirano tijelo. */
function topLevelRules(css) {
  const out = new Map();
  const re = /(?:^|\})\s*([^{}@/][^{}]*?)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    // Selektor može nositi komentar ispred sebe — uzmi samo zadnji redak.
    const sel = m[1].split('*/').pop().trim().replace(/\s+/g, ' ');
    const body = m[2].replace(/\s+/g, ' ').trim().replace(/;$/, '');
    if (sel) out.set(sel, body);
  }
  return out;
}

describe('prepisani sr-* CSS nije se razišao', () => {
  const shared = topLevelRules(fs.readFileSync(SHARED_CSS, 'utf8'));
  const mine = topLevelRules(fs.readFileSync(REPORT_CSS, 'utf8'));

  it('report.css ima pravila (test ne smije proći jer je prazan)', () => {
    expect(mine.size).toBeGreaterThan(10);
  });

  it('svako pravilo iz report.css glasi isto kao u SharedReportView.css', () => {
    const drifted = [];
    for (const [sel, body] of mine) {
      // Selektor kojeg u izvorniku (više) nema nije razilaženje nego čišćenje —
      // dokle god ga ondje nema, dvije verzije ne postoje.
      if (!shared.has(sel)) continue;
      if (shared.get(sel) !== body) drifted.push(sel);
    }
    // Ako ovo padne: uskladi OBA mjesta, ili dovrši ekstrakciju (izbaci blok iz
    // SharedReportView.css i uvezi ga `@import`-om iz report.css).
    expect(drifted).toEqual([]);
  });
});

/**
 * 3. SEKCIJA KOJU CRTA SAMO JEDAN EKRAN.
 *
 * Ovo je greška zbog koje cijeli PLAN-analiza postoji: netko doda sekciju u
 * `SharedReportView`, kupčeva je stranica nikad ne dobije, i mjesecima nitko
 * ne primijeti jer oba ekrana izgledaju uredno — svaki za sebe.
 *
 * Test provjerava da SVAKU zajedničku komponentu uvozi i jedan i drugi
 * renderer. To ne dokazuje da je nacrtana (uvjet u renderu je stvar brave po
 * sekciji, što čuva `CustomerResultScreen.test.js`), ali dokazuje da nije
 * ZABORAVLJENA — a zaborav je ono što se stvarno događa.
 *
 * IZUZECI SU IMENOVANI, ne izvedeni iz uzorka. Komponenta koja legitimno
 * pripada samo jednom ekranu mora se ovdje upisati RUČNO, uz razlog. Bez toga
 * bi „pravilo" bilo pravilo dok nekome ne zasmeta.
 *
 * Provjereno da pada: makni `TransitStops` iz uvoza u `CustomerResultScreen.js`
 * i test ga prijavi.
 */
const CUSTOMER_SCREEN = path.resolve(__dirname, '../CustomerResultScreen.js');
const SHARED_VIEW = path.resolve(__dirname, '../SharedReportView.js');

/** Komponente koje NAMJERNO crta samo jedan ekran. */
const SINGLE_SCREEN_BY_DESIGN = {
  // Karta i osunčanost postoje samo na kupčevoj stranici: `/report/:id` je
  // ZAMRZNUTA snimka, a ove dvije rade nad živim podacima (Overpass, izokrone).
  'ReadOnlyMap.js': 'samo /analiza — živa karta, snimka je nema',
  'SunExposurePanel.js': 'samo /analiza — računa nad živom scenom',
  // Web izvještaj crta mjesečne stupce kroz vlastiti raspored naslovnice.
  'SolarMonthlyBars.js': 'samo /report/:id — dio zamrznute snimke osunčanosti',
  // Smjerovi grada × doba dana idu kroz INTERNE rute (Keycloak) — kupčev token
  // bi dobio 401, a TomTom se plaća po pozivu. Kupac ima vlastiti put do posla
  // preko `CustomerCommuteController` (ograničen brojem odredišta). Na
  // `/analiza` bi tražilo novi kupčev endpoint s ograničenim troškom.
  'CityConnections.js': 'samo /report/:id — interni dohvat ruta, kupac ima put do posla',
  // Pomoćne datoteke, ne sekcije.
  'index.js': 'barrel',
  'scoreScale.js': 'pomoćne funkcije, ne komponenta',
  'SubSection.js': 'omotač naslova, koristi ga samo web izvještaj',
};

describe('nijedna sekcija ne postoji samo na jednom ekranu', () => {
  const customerSrc = stripComments(fs.readFileSync(CUSTOMER_SCREEN, 'utf8'));
  const sharedSrc = stripComments(fs.readFileSync(SHARED_VIEW, 'utf8'));

  const components = sourceFiles()
    .map(({ file }) => file)
    .filter((f) => !SINGLE_SCREEN_BY_DESIGN[f]);

  it('ima što provjeravati (test ne smije proći nad praznim popisom)', () => {
    expect(components.length).toBeGreaterThan(5);
  });

  it.each(components)('%s uvoze OBA renderera', (file) => {
    const name = file.replace(/\.js$/, '');
    // Uvoz je imenovan kroz `./report` barrel na oba mjesta.
    const used = (src) => new RegExp(`\\b${name}\\b`).test(src);
    expect({ file, uCustomer: used(customerSrc), uShared: used(sharedSrc) })
      .toEqual({ file, uCustomer: true, uShared: true });
  });
});

/**
 * 4. POLJA MODELA KOJA MORAJU VIDJETI SVA ČETIRI RENDERERA.
 *
 * Zašto postoji: čuvar iz odjeljka 3 gleda samo dva React ekrana. DOCX i PDF
 * mu nisu pod nadzorom, pa se upravo ondje uvukla rupa iz PLAN-analiza-v5 Z1 —
 * model je računao `multiZoneSummary`, oba ekrana su ga crtala, a oba
 * dokumenta su ga tiho bacala. Kupac je plaćao za rečenicu koju je vidio na
 * ekranu, a u dokumentu je nije bilo.
 *
 * Test je namjerno NISKI prag: provjerava da renderer SPAJAJE na polje, ne da
 * ga iscrtava na pravom mjestu. Mjesto crtanja ne može se vidjeti iz izvora;
 * ovo je najviše što se može vidjeti, i pokrilo bi upravo onu grešku koja se
 * dogodila (polje spomenuto nula puta).
 *
 * Provjereno da pada: obriši `multiZoneSummary` iz uvjeta u
 * `detailsPdfGenerator.js` (ostavi samo `modelLayer`) i test prijavi PDF.
 */
describe('polja modela koje rendereri moraju spajati', () => {
  const RENDERERS = [
    ['InfoLayers.js (oba React ekrana)', path.join(REPORT_DIR, 'InfoLayers.js')],
    ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')],
    ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')],
  ];

  const MODEL = path.resolve(REPORT_DIR, '../../utils/buildShareReportSnapshot.js');

  it.each([
    ['multiZoneSummary', /multiZoneSummary/],
  ])('%s — model proizvodi, svi rendereri spajaju', (field, pattern) => {
    // Model stvarno proizvodi polje — inače bi test prolazio i nad uklonjenim
    // poljem (zelen test s rupom).
    const modelSrc = stripComments(fs.readFileSync(MODEL, 'utf8'));
    expect(modelSrc).toMatch(pattern);

    const missing = RENDERERS
      .filter(([, p]) => !pattern.test(stripComments(fs.readFileSync(p, 'utf8'))))
      .map(([label]) => label);
    expect(missing).toEqual([]);
  });
});

/**
 * 5. POPIS PREDNOSTI IMA JEDNOG VLASNIKA (PLAN-narativ-ocjene).
 *
 * Tri kopije filtra prednosti (snimka, PDF, DOCX) su se razišle — nijedna nije
 * provjeravala includeInTotals, a poredak je ovisio o redu redaka u odgovoru.
 * Zajednički `selectPros` sada zovu sva tri; ovaj test drži da se kopija ne
 * vrati (povratak kopije je upravo ono što se desi "brzim popravkom" u jednom
 * generatoru).
 *
 * Provjereno da pada: zamijeni `selectPros(scores, categoryMetaById)` u
 * detailsPdfGenerator.js inline filtrom (`scores.filter((s) => (s.score ?? 0)
 * >= 7 && …)`) i test prijavi PDF.
 */
describe('prednosti — sva tri renderera zovu zajednički selectPros', () => {
  const CALLERS = [
    ['buildShareReportSnapshot.js (snimka + /analiza)', path.resolve(REPORT_DIR, '../../utils/buildShareReportSnapshot.js')],
    ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')],
    ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')],
  ];

  it.each(CALLERS)('%s ga zove', (label, p) => {
    const src = stripComments(fs.readFileSync(p, 'utf8'));
    // Zajednički izvor istine mora postojati — inače bi test prolazio i kad
    // bi svi pozivatelji zvali funkciju koja više ne postoji.
    const shared = stripComments(fs.readFileSync(path.resolve(REPORT_DIR, '../../utils/reportConclusion.js'), 'utf8'));
    expect(shared).toMatch(/export function selectPros/);
    expect({ label, zove: /selectPros\(/.test(src) }).toEqual({ label, zove: true });
  });
});

/**
 * 6. INFORMATIVNI SLOJEVI — GENERATORI IH ČITAJU IZ MODELA (PLAN-narativ-ocjene,
 * spajanje izvoda).
 *
 * Prije spajanja su DOCX i PDF si sami iznova sažimali poligone vlastitom
 * kopijom logike: drukčije sažimanje od modela značilo je drugačiji popis u
 * dokumentu nego na ekranu, a potres je završio DVAPUT u istom dokumentu (u 1.5
 * iz modela i u 1.7 iz kopije). Sada svi rendereri čitaju
 * `reportModel.informationLayers` (oblik koji gradi `buildInformationLayers` —
 * već sažet i formatiran).
 *
 * Provjereno da pada: preimenuj `modelInfoLayers` u detailsPdfGenerator.js
 * (sva tri pojavljivanja) i test prijavi PDF.
 */
describe('informativni slojevi — generatori čitaju model, ne vlastiti izvod', () => {
  const MODEL = path.resolve(REPORT_DIR, '../../utils/buildShareReportSnapshot.js');

  it.each([
    ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')],
    ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')],
  ])('%s vode granu preko modela', (label, p) => {
    const modelSrc = stripComments(fs.readFileSync(MODEL, 'utf8'));
    // Model stvarno gradi informationLayers — inače test prolazi uz prazno polje.
    expect(modelSrc).toMatch(/informationLayers/);
    const src = stripComments(fs.readFileSync(p, 'utf8'));
    expect({ label, izModela: /modelInfoLayers/.test(src) })
      .toEqual({ label, izModela: true });
  });
});

/**
 * 7. BUKA — JEDAN ZAPIS, JEDAN POPIS RAZREDA (zadaća „ponavljanje podataka",
 * A7.2/A7.3).
 *
 * Isti broj je stajao na četiri načina: `formatSkbDbCell` („75 dB") u internom
 * alatu i podijeljenom izvještaju, `toFixed(1)` („75.0 dB", engleska točka,
 * prisilna decimala) na kupčevom ekranu, u DOCX-u i u PDF-u — a PDF je praznu
 * ćeliju crtao običnim minusom dok su ostali koristili em-crticu. Uz to je
 * popis razreda dana (`Lday…`) živio u ČETIRI kopije; nova klasa u MapConstants
 * bi stigla svugdje osim na kupčev ekran.
 *
 * Provjereno da pada: vrati `Number(v).toFixed(1)` u bilo koji od četiri
 * renderera → formatSkbDbCell-guard prijavi taj fajl; vrati literalni niz
 * razreda → literal-guard prijavi.
 */
describe('buka — jedan zapis i jedan popis razreda', () => {
  const NOISE_RENDERERS = [
    ['CustomerResultScreen.js (kupac)', path.resolve(REPORT_DIR, '../CustomerResultScreen.js')],
    ['SharedReportView.js (dijeljeni)', path.resolve(REPORT_DIR, '../SharedReportView.js')],
    ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')],
    ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')],
  ];
  const FORMAT = path.resolve(REPORT_DIR, '../../utils/wmsSkbFormat.js');

  it.each(NOISE_RENDERERS)('%s piše buku zajedničkim formatom', (label, p) => {
    // Zajednički format mora postojati — inače bi test prolazio i nad
    // izbrisanom funkcijom (svi prestanu zvati, nitko ne padne).
    const fmtSrc = stripComments(fs.readFileSync(FORMAT, 'utf8'));
    expect(fmtSrc).toMatch(/export function formatSkbDbCell/);

    const src = stripComments(fs.readFileSync(p, 'utf8'));
    expect({ label, format: /formatSkbDbCell\(/.test(src) })
      .toEqual({ label, format: true });
    // Nema dijela buke gdje se razredi dana još pišu rukom.
    expect({ label, literalSlots: /\[\s*'Lday'\s*,\s*'Lden'/.test(src) })
      .toEqual({ label, literalSlots: false });
  });
});

/**
 * 8. PITCH VERZIJA IZ KUTIJE — nova polja modela spajaju SVI rendereri.
 *
 * Ključni nalazi (naslovnica), nedostaci s dokazom i popis skrivenih
 * kategorija (`Categories.ShowInReport`) računa model. Renderer koji polje ne
 * spoji tiho vraća ručni posao koji je vlasnik radio u Wordu — upravo ono što
 * se s `multiZoneSummary` već dogodilo (odjeljak 4).
 *
 * Provjereno da pada: preimenuj `practiceCons` u detailsPdfGenerator.js i test
 * prijavi PDF; makni `hiddenCategoryIds` iz `CustomerResultScreen.js` i test
 * prijavi kupčev ekran.
 */
describe('pitch polja modela — model proizvodi, rendereri spajaju', () => {
  const MODEL = path.resolve(REPORT_DIR, '../../utils/buildShareReportSnapshot.js');
  const DOCX = ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')];
  const PDF = ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')];
  const WEB = ['SharedReportView.js (dijeljeni)', SHARED_VIEW];
  const CUSTOMER = ['CustomerResultScreen.js (kupac)', CUSTOMER_SCREEN];

  it.each([
    ['keyFindings', /keyFindings/, [DOCX, PDF, WEB, CUSTOMER]],
    ['practiceCons', /practiceCons/, [DOCX, PDF, WEB]],
    ['hiddenCategoryIds', /hiddenCategoryIds/, [DOCX, PDF, WEB, CUSTOMER]],
    ['widerContext', /widerContext/, [DOCX, PDF, WEB, CUSTOMER]],
  ])('%s', (field, pattern, renderers) => {
    expect(stripComments(fs.readFileSync(MODEL, 'utf8'))).toMatch(pattern);
    const missing = renderers
      .filter(([, p]) => !pattern.test(stripComments(fs.readFileSync(p, 'utf8'))))
      .map(([label]) => label);
    expect({ field, missing }).toEqual({ field, missing: [] });
  });

  /* Faza D (planirani zahvati): web crta kroz zajedničku komponentu, pa se
     spajanje za OBA React ekrana gleda u `PlannedProjects.js` (a da ga oba
     ekrana uvoze, drži odjeljak 3). Provjereno da pada: preimenuj
     `plannedProjects` u detailsPdfGenerator.js u `plannedItems` i test
     prijavi PDF (uzorak nije omeđen riječju — `plannedProjectsX` bi prošao). */
  it.each([
    ['plannedProjects', /plannedProjects/, [DOCX, PDF, WEB, CUSTOMER]],
  ])('%s (faza D)', (field, pattern, renderers) => {
    expect(stripComments(fs.readFileSync(MODEL, 'utf8'))).toMatch(pattern);
    const missing = renderers
      .filter(([, p]) => !pattern.test(stripComments(fs.readFileSync(p, 'utf8'))))
      .map(([label]) => label);
    expect({ field, missing }).toEqual({ field, missing: [] });
  });

  it('podnožje Worda i PDF-a više ne ispisuje „H3 … · ver. …"', () => {
    // Podrijetlo ocjene ostaje u snimci (`scoreCalc`), ne na svakoj stranici.
    [DOCX, PDF].forEach(([label, p]) => {
      const src = stripComments(fs.readFileSync(p, 'utf8'));
      expect({ label, h3Footer: /`H3 \$\{/.test(src) }).toEqual({ label, h3Footer: false });
    });
  });
});

/**
 * 9. PLANIRANI ZAHVATI — REČENICU SLAŽE SAMO MODEL (faza D).
 *
 * „Oko 920 m istočno: … (Kapitalna ulaganja Grada Zagreba 2024.)" ima pet
 * dijelova (udaljenost, smjer, naziv, faza, izvor s godinom) i svaki se može
 * napisati malo drukčije. Renderer koji ga slaže sam — ili sam pretvara kut u
 * „istočno" — prvom izmjenom formulacije razilazi Word i web, i to upravo u
 * dijelu koji mora biti oprezan („planirano", nikad „bit će").
 *
 * Svi rendereri i svi React ekrani zato ispisuju `plannedProjects[].text`;
 * `buildPlannedProjects` zove samo snimka, a dohvat (`fetchPlannedProjectsNear`)
 * samo `reportModel.js`.
 *
 * Provjereno da pada: dodaj poziv `bearingToDirectionHr(1)` u
 * detailsDocxGenerator.js i test prijavi DOCX.
 */
describe('planirani zahvati — rečenicu slaže samo model', () => {
  const MODEL = path.resolve(REPORT_DIR, '../../utils/buildShareReportSnapshot.js');
  const REPORT_MODEL = path.resolve(REPORT_DIR, '../../utils/reportModel.js');
  const PLANNED = path.resolve(REPORT_DIR, '../../utils/plannedProjects.js');
  const RENDERERS = [
    ['detailsDocxGenerator.js (DOCX)', path.resolve(REPORT_DIR, '../../utils/detailsDocxGenerator.js')],
    ['detailsPdfGenerator.js (PDF)', path.resolve(REPORT_DIR, '../../utils/detailsPdfGenerator.js')],
    ['SharedReportView.js (dijeljeni)', SHARED_VIEW],
    ['CustomerResultScreen.js (kupac)', CUSTOMER_SCREEN],
    ['PlannedProjects.js (oba ekrana)', path.join(REPORT_DIR, 'PlannedProjects.js')],
  ];
  const read = (p) => stripComments(fs.readFileSync(p, 'utf8'));

  it('model gradi stavke, a dohvat je samo u reportModel.js', () => {
    expect(read(PLANNED)).toMatch(/export function buildPlannedProjects/);
    expect(read(MODEL)).toMatch(/buildPlannedProjects\(/);
    expect(read(REPORT_MODEL)).toMatch(/fetchPlannedProjectsNear\(/);
    // Modul koji uvoze rendereri ne smije ni posredno na mrežu.
    expect(read(PLANNED)).not.toMatch(/\bfetch\s*\(|API_BASE_URL|config\/api/);
  });

  // Ekrani rečenicu ne crtaju sami nego kroz `PlannedProjects` (odjeljci 3 i 8),
  // pa se `.text` traži samo ondje gdje se stvarno ispisuje.
  it.each(RENDERERS.filter(([label]) => !/dijeljeni|kupac/.test(label)))('%s ispisuje `.text` iz modela', (label, p) => {
    expect({ label, text: /\.text\b/.test(read(p)) }).toEqual({ label, text: true });
  });

  it.each(RENDERERS)('%s ne slaže rečenicu i ne dohvaća sam', (label, p) => {
    const src = read(p);
    expect({
      label,
      slazeSam: /buildPlannedProjects\(|bearingToDirectionHr\(|formatPlannedDistance\(|plannedProjectCitation\(/.test(src),
    }).toEqual({ label, slazeSam: false });
    expect({ label, dohvaca: /fetchPlannedProjectsNear|plannedProjectsFetch/.test(src) })
      .toEqual({ label, dohvaca: false });
  });
});
