/**
 * Keš konfiguracije sekcija — što se dogodi nakon spremanja.
 *
 * ZAŠTO OVAJ TEST POSTOJI
 * ───────────────────────
 * Generatori (`reportContext.js`) čitaju konfiguraciju kroz `_cache`, koji
 * postoji jer generiranje jednog izvještaja ne smije udarati bazu deset puta.
 * Posljedica je da spremanje MORA taj keš ispravno osvježiti — inače operater
 * ugasi sekciju, vidi „Konfiguracija spremljena", a svaki DOCX/PDF do odjave
 * i dalje sadrži ono što je upravo ugasio.
 *
 * Točno se to i događalo: backend je vraćao omotani `ActionResult` umjesto
 * polja, a ovdje je neispravan oblik značio „zadrži staro". Greška je bila
 * tiha na oba kraja — zato test provjerava BAŠ neispravan oblik, ne samo
 * sretan slučaj.
 */

import {
  fetchReportSectionOverrides,
  saveReportSectionOverrides,
  getDisabledReportSectionKeys,
  invalidateReportSectionsCache,
} from './reportSections';

const jsonResponse = (body) => ({ ok: true, json: () => Promise.resolve(body) });

beforeEach(() => {
  // Modul drži keš u varijablama modula; bez ovoga bi testovi curili jedan u drugi.
  invalidateReportSectionsCache();
  global.fetch = jest.fn();
});

afterEach(() => {
  delete global.fetch;
});

describe('keš nakon spremanja', () => {
  it('odgovor s poljem postaje novi keš, bez dodatnog dohvata', async () => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse([{ sectionKey: 'swot', isEnabled: false }])
    );

    expect(await saveReportSectionOverrides({ swot: false })).toBe(true);
    expect(await getDisabledReportSectionKeys()).toEqual(new Set(['swot']));
    // Jedan poziv = PUT. Da je bio potreban i GET, keš ne bi bio postavljen.
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('odgovor koji nije polje briše keš umjesto da zadrži stari', async () => {
    // Stanje prije spremanja: `swot` ugašen.
    global.fetch.mockResolvedValueOnce(
      jsonResponse([{ sectionKey: 'swot', isEnabled: false }])
    );
    await fetchReportSectionOverrides();

    // Spremanje ga pali, ali backend odgovori omotanim oblikom (stara greška).
    global.fetch.mockResolvedValueOnce(
      jsonResponse({ result: { value: [] }, value: null })
    );
    expect(await saveReportSectionOverrides({ swot: true })).toBe(true);

    // Sljedeći čitatelj MORA pitati bazu, ne dobiti stanje od prije spremanja.
    global.fetch.mockResolvedValueOnce(jsonResponse([]));
    expect(await getDisabledReportSectionKeys()).toEqual(new Set());
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('neuspjelo spremanje ne dira keš', async () => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse([{ sectionKey: 'swot', isEnabled: false }])
    );
    await fetchReportSectionOverrides();

    global.fetch.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve(null) });
    expect(await saveReportSectionOverrides({ swot: true })).toBe(false);

    // Spremanje nije prošlo, pa vrijedi ono što je u bazi — i to bez novog GET-a.
    expect(await getDisabledReportSectionKeys()).toEqual(new Set(['swot']));
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
