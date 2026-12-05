/**
 * Kupčeva sesija: čitanje tokena iz linka i tumačenje odgovora.
 *
 * Dvije stvari koje ovi testovi čuvaju:
 *
 * 1. TOKEN SE ČITA IZ FRAGMENTA. Ako netko „popravi" ovo na query parametar,
 *    token počne završavati u access logovima i u `Referer` zaglavlju — tiho,
 *    bez ijedne greške, i tek se u reviziji logova otkrije da su vjerodajnice
 *    zapisane u čistom tekstu.
 *
 * 2. NEPOSTOJEĆI, POVUČEN I ISTEKAO IZGLEDAJU ISTO. Razlika bi onome tko pogađa
 *    tokene rekla je li pogodio postojeći. Zato 401, 403 i 404 daju isti
 *    `invalid`, a mrežni kvar NE smije upasti u istu kantu — kupcu treba
 *    „pokušaj ponovno", ne „link nije važeći".
 */

import {
  readTokenFromHash,
  allSectionKeys,
  fetchCustomerSession,
  customerHeaders,
  fetchCustomerCommute,
  startCustomerAnalysis,
  fetchCustomerScores,
  fetchCustomerPolygons,
  fetchCustomerContours,
} from './customerSession';

describe('token iz linka', () => {
  it('čita `#t=...`', () => {
    expect(readTokenFromHash('#t=abc123')).toBe('abc123');
  });

  it('podnosi i druge parametre u fragmentu', () => {
    expect(readTokenFromHash('#foo=1&t=abc123&bar=2')).toBe('abc123');
  });

  it('bez fragmenta ili bez `t` vraća null', () => {
    expect(readTokenFromHash('')).toBeNull();
    expect(readTokenFromHash('#')).toBeNull();
    expect(readTokenFromHash('#x=1')).toBeNull();
    expect(readTokenFromHash('#t=')).toBeNull();
    expect(readTokenFromHash('#t=%20%20')).toBeNull();
  });

  it('podnosi base64url znakove koje token stvarno sadrži', () => {
    // Generirani tokeni imaju '-' i '_'; da se negdje radi URL-dekodiranje
    // krivo, upravo bi ti znakovi pukli.
    const real = 'fdSoThH_NaP1o-aezhuHvh0ldKnKcEAEvvUmIzTv2Eo';
    expect(readTokenFromHash(`#t=${real}`)).toBe(real);
  });
});

describe('katalog sekcija koji se šalje backendu', () => {
  it('nije prazan i sadrži osjetljive ključeve', () => {
    const keys = allSectionKeys();
    expect(keys.length).toBeGreaterThan(20);
    expect(keys).toContain('market_prices');
    expect(keys).toContain('map_3d');
  });
});

describe('provjera linka', () => {
  const okBody = { label: 'Agencija X', allowPdfExport: false, enabledSections: [] };

  afterEach(() => {
    delete global.fetch;
  });

  it('bez tokena ne zove ni mrežu', async () => {
    global.fetch = jest.fn();
    expect(await fetchCustomerSession(null)).toEqual({ ok: false, reason: 'missing' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('šalje token u zaglavlju, nikad u URL-u', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    });

    await fetchCustomerSession('tajna');

    const [url, options] = global.fetch.mock.calls[0];
    expect(options.headers['X-Customer-Token']).toBe('tajna');
    // Token u URL-u završi u logovima poslužitelja.
    expect(url).not.toContain('tajna');
  });

  it.each([401, 403, 404])('%i znači „link nije važeći"', async (status) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status });
    expect(await fetchCustomerSession('x')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('kvar mreže NIJE isto što i nevažeći link', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchCustomerSession('x')).toEqual({ ok: false, reason: 'network' });
  });

  it('500 je kvar poslužitelja, ne tokena', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 });
    expect(await fetchCustomerSession('x')).toEqual({ ok: false, reason: 'server' });
  });

  it('neispravan JSON ne ruši stranicu', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => { throw new Error('bad json'); },
    });
    expect(await fetchCustomerSession('x')).toEqual({ ok: false, reason: 'server' });
  });

  it('uspjeh vraća sesiju', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    });
    expect(await fetchCustomerSession('x')).toEqual({ ok: true, session: okBody });
  });
});

describe('zaglavlja za kasnije pozive', () => {
  it('propusnica se dodaje samo kad postoji', () => {
    expect(customerHeaders('t')['X-Analysis-Id']).toBeUndefined();
    expect(customerHeaders('t', 'a1')['X-Analysis-Id']).toBe('a1');
  });
});

describe('put do posla', () => {
  afterEach(() => {
    delete global.fetch;
  });

  /**
   * NAJVAŽNIJI TEST U OVOJ DATOTECI.
   *
   * Ishodište rute smije doći SAMO iz evidencije analize na backendu. Čim ga
   * frontend počne slati, propusnica za jedan stan vrijedi za rutu bilo gdje u
   * zemlji — a TomTom se plaća po pozivu. Ništa ne pukne, račun samo naraste.
   *
   * Zato test ne provjerava „šalje li ispravno ishodište" nego da ga NE ŠALJE
   * uopće. Broji ključeve, jer bi provjera pojedinih imena propustila `origin`,
   * `from`, `homeLat` i slično.
   */
  it('ne šalje ishodište — backend ga uzima iz evidencije', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({ label: 'Posao' }),
    });

    await fetchCustomerCommute('tok', 'a1', 'Radnička 50');

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(Object.keys(body).sort()).toEqual(['destination', 'label']);
    expect(JSON.stringify(body)).not.toMatch(/lat|lon|origin|from|home/i);
  });

  it('nosi token i propusnicu', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({}),
    });

    await fetchCustomerCommute('tok', 'a1', 'Radnička 50');

    const { headers } = global.fetch.mock.calls[0][1];
    expect(headers['X-Customer-Token']).toBe('tok');
    expect(headers['X-Analysis-Id']).toBe('a1');
  });

  // Tri ishoda traže tri različite reakcije kupca: kupnju nove analize,
  // preformuliranje adrese i čekanje. Jedna poruka bi ih spojila u „ne radi".
  it.each([
    [{ error: 'commute_limit', max: 3 }, 'limit'],
    [{ error: 'destination_not_found' }, 'notFound'],
    [{ error: 'analysis_expired' }, 'expired'],
    [{ error: 'section_disabled' }, 'omitted'],
  ])('%o daje svoj ishod', async (body, expected) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false, status: 403, json: async () => body,
    });
    const res = await fetchCustomerCommute('tok', 'a1', 'X');
    expect(res[expected]).toBe(true);
  });

  it('kvar mreže ne ruši ekran', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchCustomerCommute('tok', 'a1', 'X')).toEqual({ failed: true });
  });
});

describe('ocjene', () => {
  afterEach(() => {
    delete global.fetch;
  });

  /**
   * ISTO NAČELO KAO ZA ISHODIŠTE PUTA DO POSLA, samo oštrije: ulaz u
   * ocjenjivanje NE SMIJE ići iz preglednika. Prije ga je frontend slao —
   * POI-ji iz `get-points` odgovora, a on je već filtriran po plaćenim
   * sekcijama, pa je ista adresa dobivala drugu ocjenu ovisno o paketu.
   * Backend sada dohvaća ulaz sam, pa tijelo poziva ne smije nositi NIŠTA —
   * ni POI-je, ni koordinate, ni postavke. Broji se sve: ključevi i bilo
   * kakav trag lat/lon/poi u tekstu tijela.
   */
  it('tijelo ne nosi nijedan ključ — ni POI-je ni koordinate', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({ totalScore: 7.2, categories: [] }),
    });

    await fetchCustomerScores('tok', 'a1');

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain('/customer/score');
    expect(options.method).toBe('POST');

    const body = JSON.parse(options.body);
    expect(Object.keys(body)).toEqual([]);
    expect(options.body).not.toMatch(/lat|lon|poi|origin|from|home/i);
  });

  it('nosi token i propusnicu', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({}),
    });

    await fetchCustomerScores('tok', 'a1');

    const { headers } = global.fetch.mock.calls[0][1];
    expect(headers['X-Customer-Token']).toBe('tok');
    expect(headers['X-Analysis-Id']).toBe('a1');
  });
});

describe('poligoni pokrivenosti', () => {
  it('idu na get-polygons i nose samo koordinate lokacije', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ([]),
    });

    await fetchCustomerPolygons('tok', 'a1', 45.81, 15.97);

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain('/Config/get-polygons');
    // Isti oblik tijela kao kod točaka. Poligoni su SAMO prikaz — ako se ikad
    // pojavi polje koje bi išlo u izračun, to je put koji je kupcu već jednom
    // dao drugu ocjenu ovisno o paketu.
    expect(Object.keys(JSON.parse(options.body)).sort()).toEqual(['Lat', 'Lon']);
  });

  it('nosi token i propusnicu', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ([]),
    });

    await fetchCustomerPolygons('tok', 'a1', 45.81, 15.97);

    const { headers } = global.fetch.mock.calls[0][1];
    expect(headers['X-Customer-Token']).toBe('tok');
    expect(headers['X-Analysis-Id']).toBe('a1');
  });
});

describe('izokrone', () => {
  afterEach(() => {
    delete global.fetch;
    jest.restoreAllMocks();
  });

  const contourFeature = (minutes) => ({
    type: 'Feature',
    properties: { minutes },
    geometry: { type: 'Polygon', coordinates: [[[15.97, 45.81], [15.98, 45.81], [15.98, 45.82], [15.97, 45.81]]] },
  });

  /**
   * BLOK A (PLAN-analiza-v3): značajke koje ne prežive pretvorbu prije su
   * ispadale BEZ TRAGA — `fetchCustomerContours` bi vratio prazan uspjeh, a
   * prazna lista je tvrdnja „nema dosega", dok je ovo kvar. Provjereno da test
   * pada na starom kodu (koji je vraćao `{ data: [] }`): `res.failed` bio bi
   * `undefined`.
   */
  it('sve odbačene značajke znače kvar, ne prazan uspjeh', async () => {
    // Odgovor je „uspješan", ali nijedna značajka nema upotrebljivu geometriju
    // — točno ona tiha smrt u kojoj 200 postaje prazan ekran.
    const noGeometry = [0, 1].map(() => ({ type: 'Feature', properties: { minutes: 5 } }));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => noGeometry,
    });

    const res = await fetchCustomerContours('tok', 'a1', 45.81, 15.97);

    expect(res.failed).toBe(true);
    // Odbacivanje se mora čuti, ne samo vidjeti po praznom ekranu.
    expect(warnSpy).toHaveBeenCalled();
  });

  it('više značajki nego fallback stavaka odbacuje višak, ne tiho', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let call = 0;
    global.fetch = jest.fn().mockImplementation(async () => {
      call += 1;
      // Pješice: 5 značajki bez `minutes`, a fallback niz ima 4 elementa —
      // prve četiri dobiju 5/10/15/30 po redu, peta nema odakle i ispadne.
      // To je točno slučaj iz BLOKA A: stari kod ju je progutao bez traga.
      const features = call === 1
        ? [0, 1, 2, 3, 4].map(() => contourFeature(undefined))
        : [contourFeature(5), contourFeature(10), contourFeature(15)];
      return { ok: true, status: 200, json: async () => features };
    });

    const res = await fetchCustomerContours('tok', 'a1', 45.81, 15.97);

    expect(res.data.map((c) => `${c.type}:${c.timeMinutes}`)).toEqual([
      'pedestrian:5', 'pedestrian:10', 'pedestrian:15', 'pedestrian:30',
      'car:5', 'car:10', 'car:15',
    ]);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('prazan odgovor Valhalle ostaje legitimno prazan (nije kvar frontenda)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => [],
    });

    const res = await fetchCustomerContours('tok', 'a1', 45.81, 15.97);

    expect(res).toEqual({ data: [] });
  });
});

describe('područje koje pokrivamo', () => {
  afterEach(() => {
    delete global.fetch;
  });

  it('adresa izvan područja je vlastiti razlog, s nazivom područja', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ error: 'outside_service_area', area: 'Grad Zagreb i Zagrebačka županija' }),
    });

    const res = await startCustomerAnalysis('tok', { address: 'Krapina' });

    /* DOKAZ: makni mapiranje `outside_service_area` — pada na „server" i kupac
       čita „pokušajte ponovno" za adresu koju nikad nećemo analizirati. */
    expect(res).toEqual({ ok: false, reason: 'outside_area', area: 'Grad Zagreb i Zagrebačka županija' });
  });

  it('odabrano odredište nosi SVOJU koordinatu — i nikad ishodište', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });

    await fetchCustomerCommute(
      'tok', 'a1', 'Radnička cesta 50, Zagreb', 'Radnička cesta 50, Zagreb', { lat: 45.8, lon: 16.02 },
    );

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(Object.keys(body).sort()).toEqual(['destination', 'destinationLat', 'destinationLon', 'label']);
    expect(body.destinationLat).toBe(45.8);
    expect(body.destinationLon).toBe(16.02);
    expect(JSON.stringify(body)).not.toMatch(/origin|from|home/i);
  });

  it('odredište izvan područja je vlastiti ishod', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ error: 'destination_outside_service_area', area: 'Grad Zagreb' }),
    });

    expect(await fetchCustomerCommute('tok', 'a1', 'Karlovac')).toEqual({ outsideArea: true, area: 'Grad Zagreb' });
  });
});
