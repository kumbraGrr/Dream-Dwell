/**
 * Prijedlozi adresa — dohvat, prigušenje i normalizacija.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Tražilica je ulaz u plaćeni proizvod. Tri stvari je mogu tiho pokvariti, i
 * nijedna se ne vidi na ekranu dok se ne dogodi kupcu:
 *
 * 1. Prag duljine mjeren na SIROVOM tekstu — tri razmaka bi prošla kao tri
 *    znaka i slala upit na svaki pritisak tipke.
 * 2. `Number(null) === 0`, a 0,0 je stvarna koordinata (Gvinejski zaljev).
 *    Ista zamka je u ovom projektu već pet puta pojela nalaz; filtar zato mora
 *    gledati `Number.isFinite`, a ne istinitost.
 * 3. Kvar vanjskog geokodera koji izbije kao greška stranice. Prijedlozi su
 *    POMOĆ — bez njih se adresa i dalje upisuje rukom.
 */

import {
  MIN_QUERY_LENGTH,
  fetchAddressSuggestions,
  shortLabel,
  shouldQuery,
  suggestionCacheKey,
} from './addressSuggestions';

const TOKEN = 'test-token';

const okResponse = (payload) => ({
  ok: true,
  json: () => Promise.resolve(payload),
});

afterEach(() => {
  jest.restoreAllMocks();
  delete global.fetch;
});

describe('prag i normalizacija', () => {
  it('sažima razmake i mala slova u isti ključ', () => {
    // Bez ovoga „Ilica  5" i „ilica 5" idu dvaput na poslužitelj, a keš ne
    // hvata povratak brisanjem znaka.
    expect(suggestionCacheKey('  Ilica   5 ')).toBe('ilica 5');
    expect(suggestionCacheKey('ILICA 5')).toBe(suggestionCacheKey('ilica 5'));
  });

  it('prag mjeri PO normalizaciji, ne na sirovom tekstu', () => {
    // DOKAZ DA PADA: zamijeni tijelo `shouldQuery` s
    // `String(query||'').length >= MIN_QUERY_LENGTH` — tri razmaka prođu.
    expect(shouldQuery('   ')).toBe(false);
    expect(shouldQuery(' a ')).toBe(false);
    expect(shouldQuery('ili')).toBe(true);
    expect(MIN_QUERY_LENGTH).toBe(3);
  });

  it('ne pita poslužitelj ispod praga', async () => {
    global.fetch = jest.fn();
    expect(await fetchAddressSuggestions(TOKEN, 'il')).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('ne pita poslužitelj bez tokena', async () => {
    global.fetch = jest.fn();
    expect(await fetchAddressSuggestions(null, 'ilica')).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('dohvat', () => {
  it('mapira odgovor i podnosi oba oblika naziva polja', async () => {
    global.fetch = jest.fn(() => Promise.resolve(okResponse([
      { label: 'Ilica 5, Zagreb', lat: 45.81, lon: 15.97 },
      { Label: 'Ilica 50, Zagreb', Lat: 45.812, Lon: 15.96 },
    ])));

    const out = await fetchAddressSuggestions(TOKEN, 'ilica');

    expect(out).toEqual([
      { label: 'Ilica 5, Zagreb', lat: 45.81, lon: 15.97 },
      { label: 'Ilica 50, Zagreb', lat: 45.812, lon: 15.96 },
    ]);
  });

  it('zadržava koordinatu 0,0 — to je mjesto, ne prazna vrijednost', async () => {
    /* DOKAZ DA PADA: zamijeni filtar u `fetchAddressSuggestions` s
       `.filter((d) => d.label && d.lat && d.lon)` — redak s 0,0 nestane, jer
       je 0 lažna vrijednost. Točka na 0,0 je u Gvinejskom zaljevu i legitimna
       je koordinata; „prazno" se prepoznaje po `Number.isFinite`, ne po
       istinitosti. */
    global.fetch = jest.fn(() => Promise.resolve(okResponse([
      { label: 'Null Island', lat: 0, lon: 0 },
    ])));

    const out = await fetchAddressSuggestions(TOKEN, 'null island');

    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ label: 'Null Island', lat: 0, lon: 0 });
  });

  it('izbacuje retke bez upotrebljive koordinate ili imena', async () => {
    global.fetch = jest.fn(() => Promise.resolve(okResponse([
      { label: 'Bez koordinate', lat: null, lon: null },
      { label: '', lat: 45.8, lon: 15.9 },
      { label: 'Nije broj', lat: 'abc', lon: 'def' },
      { label: 'Dobar', lat: 45.8, lon: 15.9 },
    ])));

    const out = await fetchAddressSuggestions(TOKEN, 'nesto');

    expect(out.map((d) => d.label)).toEqual(['Dobar']);
  });

  it('kvar poslužitelja daje prazan popis, ne iznimku', async () => {
    // Tražilica bez prijedloga i dalje radi; pad geokodera ne smije izgledati
    // kao greška stranice.
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 500 }));
    expect(await fetchAddressSuggestions(TOKEN, 'ilica')).toEqual([]);
  });

  it('odgovor koji nije polje ne ruši ništa', async () => {
    global.fetch = jest.fn(() => Promise.resolve(okResponse({ error: 'nope' })));
    expect(await fetchAddressSuggestions(TOKEN, 'ilica')).toEqual([]);
  });

  it('prekinuti zahtjev je uredan ishod, bez buke u konzoli', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    global.fetch = jest.fn(() => Promise.reject(abortErr));

    expect(await fetchAddressSuggestions(TOKEN, 'ilica')).toEqual([]);
    // DOKAZ DA PADA: makni `if (err?.name !== 'AbortError')` — svako tipkanje
    // ispiše upozorenje, jer se prethodni zahtjev uvijek prekida.
    expect(warn).not.toHaveBeenCalled();
  });

  it('nosi kupčev token i upit u zahtjevu', async () => {
    global.fetch = jest.fn(() => Promise.resolve(okResponse([])));
    await fetchAddressSuggestions(TOKEN, 'Ilica 5');

    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toContain('/customer/suggest?q=Ilica%205');
    expect(JSON.stringify(opts.headers)).toContain(TOKEN);
  });
});

describe('kratica za prikaz', () => {
  it('zadržava prva tri dijela adrese', () => {
    // Rep („10000, Hrvatska") je isti za sve prijedloge i ne razlikuje ih, a
    // pun niz razvuče padajući popis.
    expect(shortLabel('Ilica 5, Donji grad, Zagreb, Grad Zagreb, 10000, Hrvatska'))
      .toBe('Ilica 5, Donji grad, Zagreb');
  });

  it('kraću adresu ostavlja cijelu', () => {
    expect(shortLabel('Zagreb, Hrvatska')).toBe('Zagreb, Hrvatska');
  });

  it('podnosi prazno', () => {
    expect(shortLabel(null)).toBe('');
  });
});
