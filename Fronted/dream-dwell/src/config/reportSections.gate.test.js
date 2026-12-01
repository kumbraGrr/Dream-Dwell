/**
 * Ključevi u backendovoj bravi moraju postojati u katalogu sekcija.
 *
 * ZAŠTO OVAJ TEST POSTOJI, I ZAŠTO JE U JS-u
 * ──────────────────────────────────────────
 * Brava (`ICustomerSectionGate`) primjenjuje isto pravilo kao generatori
 * izvještaja: **ključ kojeg nema u tablici je UKLJUČEN**. To je ispravno za
 * nove sekcije, ali znači da tipfeler u atributu tiho popušta:
 *
 *     [RequiresSection("market_price")]   // fali "s"
 *
 * Takav endpoint nikad nije zaključan, nigdje ne piše greška, a cijene odlaze
 * kupcu koji ih nije platio. Fail-open po tipfeleru je najgora vrsta rupe jer
 * izgleda kao da sve radi.
 *
 * Katalog ključeva živi u frontendu (`reportSections.js`) i to je namjerno —
 * jedan popis, bez duplikata u C#-u. Posljedica je da provjera mora ići odavde:
 * test čita C# izvor i uspoređuje ga s katalogom. Ružno, ali hvata stvarnu
 * grešku koju nijedan prevodilac ne može uhvatiti.
 */

const fs = require('fs');
const path = require('path');

const { REPORT_SECTION_GROUPS } = require('./reportSections');

/** Korijen backenda relativno na ovaj test. */
const CONTROLLERS_DIR = path.resolve(
  __dirname,
  '../../../../backend/WebApplication1/Controllers'
);

/** Sadržaj svih C# kontrolera → [{file, src}], ili null ako backenda nema. */
function readControllers() {
  if (!fs.existsSync(CONTROLLERS_DIR)) return null;
  return fs
    .readdirSync(CONTROLLERS_DIR)
    .filter((f) => f.endsWith('.cs'))
    .map((file) => ({ file, src: fs.readFileSync(path.join(CONTROLLERS_DIR, file), 'utf8') }));
}

/** Svi `[RequiresSection("a", "b")]` iz C# kontrolera → [{file, keys}]. */
function collectGateUsages(controllers) {
  if (controllers === null) return null;

  const usages = [];
  for (const { file, src } of controllers) {
    for (const m of src.matchAll(/\[RequiresSection\(([^)]*)\)\]/g)) {
      const keys = [...m[1].matchAll(/"([^"]+)"/g)].map((k) => k[1]);
      usages.push({ file, keys });
    }
  }
  return usages;
}

const catalogKeys = new Set(
  REPORT_SECTION_GROUPS.flatMap((g) => g.sections.map((s) => s.key))
);

const controllers = readControllers();
const usages = collectGateUsages(controllers);

// Backend nije uvijek uz frontend (npr. odvojen CI job). Bolje preskočiti nego
// lažno pasti — ali kad je tu, provjera je obavezna.
const maybe = usages === null ? describe.skip : describe;

maybe('brava na backendu koristi samo postojeće ključeve sekcija', () => {
  it('backend je pronađen i ima barem jedan gate', () => {
    expect(usages.length).toBeGreaterThan(0);
  });

  it('svaki ključ u [RequiresSection] postoji u katalogu', () => {
    const unknown = [];
    for (const u of usages) {
      for (const key of u.keys) {
        if (!catalogKeys.has(key)) unknown.push(`${u.file}: "${key}"`);
      }
    }
    // Nepoznat ključ = endpoint koji se nikad ne zaključa.
    expect(unknown).toEqual([]);
  });

  it('nijedan atribut nije prazan', () => {
    // `[RequiresSection()]` bi propustio sve, a izgledao bi kao zaštita.
    const empty = usages.filter((u) => u.keys.length === 0).map((u) => u.file);
    expect(empty).toEqual([]);
  });

  it('sekcije koje nose osjetljive podatke stvarno imaju bravu', () => {
    const gatedKeys = new Set(usages.flatMap((u) => u.keys));
    // Cijene i AI tumačenje su ono što se naplaćuje; ako ovdje nešto ispadne,
    // netko je maknuo atribut.
    for (const key of ['market_prices', 'ai_insight', 'noise', 'map_3d']) {
      expect(gatedKeys.has(key)).toBe(true);
    }
  });
});

/**
 * Kupčeva shema ne smije stajati na endpointu čije ishodište brava ne vidi.
 *
 * `RequiresAnalysis` pribija zahtjev uz plaćenu lokaciju tako što iz tijela
 * izvuče `lat`/`lon`. Skalarna svojstva prve razine vidi; **koordinate u LISTI
 * ne vidi** (dokazano u `CustomerAnalysisGuardTests.KoordinateUListi_BravaIhNeVidi`).
 * Endpoint koji prima `List<CoordinateModel>` zato prolazi bez provjere
 * udaljenosti — propusnica za jedan stan vrijedi za rutu preko pola zemlje, a
 * TomTom se plaća po pozivu.
 *
 * Ovo se ne može uhvatiti prevodiocem ni pregledom: atribut IZGLEDA kao zaštita.
 * Zato pravilo stoji ovdje, kao izvršni tekst.
 *
 * VAŽNA RAZLIKA: gleda se samo **svojstvo koje se veže iz tijela zahtjeva**
 * (`public List<CoordinateModel> ... { get; set; }`), ne svaka pojava tog tipa.
 * Lista sastavljena u kodu je bezopasna — `CustomerCommuteController` upravo
 * tako radi: ishodište uzme iz evidencije, odredište iz geokodiranja, i tek onda
 * složi listu. Prva verzija ovog testa nije razlikovala to dvoje i prijavila je
 * baš taj kontroler, dakle jedini ispravan način da se ovo napravi.
 */
const BOUND_COORDINATE_LIST = /public\s+List<\s*CoordinateModel\s*>\??\s+\w+\s*\{\s*get;/;

maybe('endpoint s koordinatama u listi ne otvara se kupcu', () => {
  it('nijedan kontroler ne kombinira vezanu listu koordinata i kupčevu shemu', () => {
    const offenders = controllers
      .filter(({ src }) => BOUND_COORDINATE_LIST.test(src))
      .filter(({ src }) => /CustomerAuth\.Scheme/.test(src))
      .map(({ file }) => file);

    // Kupčev put do posla ide kroz `CustomerCommuteController`, koji ishodište
    // čita iz evidencije analize i uopće ga ne prima iz zahtjeva.
    expect(offenders).toEqual([]);
  });

  it('kupčev kontroler za put do posla postoji i ima obje brave', () => {
    // Bez ovoga bi gornji test prošao i tako da netko obriše značajku.
    const commute = controllers.find((c) => c.file === 'CustomerCommuteController.cs');
    expect(commute).toBeDefined();
    expect(commute.src).toMatch(/\[RequiresSection\("commute_jobs"\)\]/);
    expect(commute.src).toMatch(/\[RequiresAnalysis\]/);
  });
});

/**
 * Isto pravilo, drugi ulaz: kupac ne smije birati ŠTO se ocjenjuje.
 *
 * `ScoreCalculationFromDataRequest` nosi vezane liste `PointPois`/`PolygonPois`.
 * Za internog analitičara je to smisao endpointa — ocjenjuje se ono što je na
 * karti. Za kupca je rupa: pošalje vlastiti popis POI-ja i dobije ocjenu nad
 * skupom koji sam bira. Upravo zato postoji `POST /api/customer/score`, koji
 * ulaz uzima iz baze i prazan je u tijelu.
 *
 * Filtriranje redaka po sekcijama ovdje NE pomaže — ono čisti izlaz, a problem
 * je ulaz. Ista greška i isti popravak kao kod koordinata u listi iznad; ovo je
 * drugi tip iste vrste, pa mu treba i drugo pravilo.
 *
 * Provjereno da pada: vrati `CustomerAuth.Scheme` u `[Authorize]` na
 * `ScoreController` i ovaj test ga prijavi.
 */
const BOUND_POI_LIST = /public\s+List<\s*(?:Point|Polygon)PoiGroup\s*>\??\s+\w+\s*\{\s*get;/;

maybe('kupac ne bira ulaz u ocjenjivanje', () => {
  it('nijedan kontroler ne kombinira vezanu listu POI-ja i kupčevu shemu', () => {
    const offenders = controllers
      .filter(({ src }) => BOUND_POI_LIST.test(src))
      .filter(({ src }) => /CustomerAuth\.Scheme/.test(src))
      .map(({ file }) => file);

    expect(offenders).toEqual([]);
  });

  it('kupčev put do ocjene postoji i ne prima ulaz iz tijela', () => {
    // Bez ovoga bi gornji test prošao i tako da netko obriše kupčevu ocjenu.
    const score = controllers.find((c) => c.file === 'CustomerScoreController.cs');
    expect(score).toBeDefined();
    expect(score.src).toMatch(/\[RequiresAnalysis\]/);
    // Prazno tijelo: akcija ne smije imati [FromBody] parametar.
    expect(score.src).not.toMatch(/\[FromBody\]/);
  });
});

/**
 * Kupčev endpoint bez ograničenja obujma.
 *
 * ZAŠTO POPIS, A NE TVRDNJA „SVI MORAJU IMATI"
 * ───────────────────────────────────────────
 * Pet kontrolera koje kupac doseže danas NEMA `[EnableRateLimiting]`. Tvrdnja
 * „svi moraju imati" bila bi crveni test od prve minute, a crveni test koji
 * nitko ne popravlja prestaje se čitati. Zato test drži POPIS poznatih rupa:
 * postojeće stanje prolazi, ali svaki NOVI kontroler dostupan kupcu bez
 * ograničenja pada — i tko ga doda mora ili staviti politiku ili svjesno upisati
 * ime ovdje.
 *
 * Popis nije odobrenje. Za svaki od njih vrijedi ista računica koja je
 * `trip-plan` odvela u zasebnu politiku: koliko poziva izazove jedna kupčeva
 * radnja, i što se troši (tuđi račun ili naš procesor). Zapisano u
 * PLAN-analiza-v4.
 *
 * Provjereno da pada: makni `[EnableRateLimiting]` s `OpenTripPlannerController`
 * i test ga prijavi kao novu rupu.
 */
const RATE_LIMIT_GAPS_KNOWN = [
  // BuildingsController — ODLUKA za heights-near (PLAN-analiza-v5, Z2), ne
  // propust: upit je indeksiran i jeftin, a DataReads particija za interne
  // korisnike pada na IP — iza uredskog NAT-a bi cijeli tim analitičara dijelio
  // jedan brojač dok paniraju kartu (SolarLayer ponovno dohvaća na svaki
  // moveend > 120 m). Ograničenje koje guši namjensko korištenje gore je od
  // neomeđenog jeftinog upita; kad se jednom pojavi plaćeni obrazac koji taj
  // endpoint optereti, odluka se REVIDIRA (zasebna politika po uzoru na
  // TripPlan), ne briše.
  'BuildingsController.cs',
  // Čitaju konfigurirane slojeve; ishodište im je pribijeno uz plaćenu adresu
  // (`RequiresAnalysis`), pa je izloženost obujam, ne opseg.
  'CenterProximityConfigController.cs',
  'ConfigController.cs',
  'ContoursController.cs',
  'WmsZagrebController.cs',
  // `CustomerSessionController` je ulaz u sesiju; njegovu kvotu drži sam token
  // (ukupan broj analiza), ne rate limiter.
  'CustomerSessionController.cs',
];

maybe('kupčevi endpointi imaju ograničenje obujma', () => {
  it('nema NOVE rupe izvan poznatog popisa', () => {
    const gaps = controllers
      .filter(({ src }) => /CustomerAuth\.Scheme/.test(src))
      .filter(({ src }) => !/\[EnableRateLimiting/.test(src))
      .map(({ file }) => file)
      .sort();

    expect(gaps).toEqual([...RATE_LIMIT_GAPS_KNOWN].sort());
  });

  it('vozni redovi imaju VLASTITU politiku, ne onu za odredišta', () => {
    const otp = controllers.find((c) => c.file === 'OpenTripPlannerController.cs');
    expect(otp).toBeDefined();
    // Jedno odredište je 16 upita OTP-u. Da dijeli brojač s odredištima (60/h),
    // jedna analiza s tri odredišta pojela bi 51 mjesto i sljedeća bi kupcu
    // vratila „previše zahtjeva" usred posla koji je platio.
    expect(otp.src).toMatch(/\[EnableRateLimiting\(CustomerRateLimit\.TripPlanPolicyName\)\]/);
    expect(otp.src).not.toMatch(/CommutePolicyName/);
  });
});

/**
 * Termini prognoze moraju biti isti na obje strane granice jezika.
 *
 * Vozni red javnog prijevoza računa preglednik (`OTP_TIME_SLOTS`), a prometnu
 * prognozu za automobil server (`CustomerAnalysisOptions.TrafficForecastSlots`)
 * — jer se TomTom plaća po pozivu. Dvije tablice stoje jedna ispod druge u
 * istoj sekciji.
 *
 * Ako se popisi raziđu, kupac uspoređuje „8:00 tramvajem" s „9:00 autom" i ne
 * vidi zašto se ne poklapaju. Nijedan prevodilac to ne hvata jer su popisi u
 * dva jezika; hvata ovaj test.
 *
 * Provjereno da pada: promijeni jedan sat u `otpSchedules.js`.
 */
const OPTIONS_CS = path.resolve(
  __dirname,
  '../../../../backend/WebApplication1/Services/Customer/CustomerAnalysisOptions.cs'
);

maybe('termini prognoze su isti u pregledniku i na serveru', () => {
  it('`TrafficForecastSlots` glasi isto kao `OTP_TIME_SLOTS`', () => {
    // eslint-disable-next-line global-require
    const { OTP_TIME_SLOTS } = require('../utils/otpSchedules');

    const src = fs.readFileSync(OPTIONS_CS, 'utf8');
    const m = src.match(/TrafficForecastSlots[^=]*=\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    const backendSlots = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);

    expect(backendSlots).toEqual(OTP_TIME_SLOTS);
  });
});
