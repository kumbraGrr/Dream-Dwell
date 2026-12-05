/**
 * Font za PDF izvještaj (Noto Sans → hrvatski dijakritici).
 *
 * Kvar koji ovo čuva: font se vukao s pinanog jsDelivr URL-a koji je vraćao 404,
 * `attachCroatianFontsToJsPDF` je tiho vraćao Helveticu, a `san()` u
 * `detailsPdfGenerator.js` rezao č→c, đ→dj u cijelom PDF-u. Nitko to nije vidio
 * dok vlasnik nije ručno ispravljao svaki dokument.
 *
 * Modul pamti učitane fontove u modulskoj varijabli, pa ga svaki test učitava
 * iznova (`jest.isolateModules`) — inače bi drugi test dobio font iz prvoga i
 * nikad ne bi pozvao `fetch`.
 */
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

function loadModule() {
  let mod;
  jest.isolateModules(() => {
    // eslint-disable-next-line global-require
    mod = require('./pdfUnicodeFont');
  });
  return mod;
}

function publicFileFor(url) {
  return path.join(PUBLIC_DIR, ...url.split('/').filter(Boolean));
}

function toArrayBuffer(nodeBuf) {
  return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
}

function fakeDoc() {
  return { addFileToVFS: jest.fn(), addFont: jest.fn(), setFont: jest.fn() };
}

/** fetch koji poslužuje `public/` kao što bi to radio nginx/dev server. */
function servePublic(url) {
  const file = publicFileFor(url);
  if (!fs.existsSync(file)) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  const buf = toArrayBuffer(fs.readFileSync(file));
  return { ok: true, status: 200, arrayBuffer: async () => buf };
}

let warnSpy;
const originalFetch = global.fetch;
const originalPublicUrl = process.env.PUBLIC_URL;

beforeEach(() => {
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  delete process.env.PUBLIC_URL;
});

afterEach(() => {
  warnSpy.mockRestore();
  global.fetch = originalFetch;
  if (originalPublicUrl === undefined) delete process.env.PUBLIC_URL;
  else process.env.PUBLIC_URL = originalPublicUrl;
});

describe('putanje fonta su konzistentne s datotekama u public/', () => {
  it('svaka putanja je lokalna i pokazuje na pravi TrueType font', () => {
    /* DOKAZ DA PADA: vrati CDN URL u `notoSansUrl`, preimenuj datoteku u
       `public/fonts/noto-sans/` ili promijeni `NOTO_SANS_FILES`. */
    const { NOTO_SANS_FILES, notoSansUrl } = loadModule();
    const files = Object.values(NOTO_SANS_FILES);
    expect(files).toHaveLength(2);
    files.forEach((name) => {
      const url = notoSansUrl(name);
      expect(url).toBe(`/fonts/noto-sans/${name}`);
      const file = publicFileFor(url);
      expect(fs.existsSync(file)).toBe(true);
      const bytes = fs.readFileSync(file);
      expect(bytes.length).toBeGreaterThan(100 * 1024);
      expect(bytes.readUInt32BE(0)).toBe(0x00010000);
    });
  });

  it('licenca (OFL) putuje uz fontove', () => {
    /* OFL dopušta ugradnju i redistribuciju samo uz tekst licence. */
    const ofl = fs.readFileSync(path.join(PUBLIC_DIR, 'fonts', 'noto-sans', 'OFL.txt'), 'utf8');
    expect(ofl).toContain('SIL Open Font License');
  });

  it('PUBLIC_URL se poštuje (aplikacija pod podputanjom)', () => {
    const { notoSansUrl, NOTO_SANS_FILES } = loadModule();
    process.env.PUBLIC_URL = '/app/';
    expect(notoSansUrl(NOTO_SANS_FILES.bold)).toBe('/app/fonts/noto-sans/NotoSans-Bold.ttf');
  });
});

describe('attachCroatianFontsToJsPDF', () => {
  it('s fontovima iz public/ ugradi Noto Sans (regular + bold) i ne upozorava', async () => {
    global.fetch = jest.fn(async (url) => servePublic(url));
    const { attachCroatianFontsToJsPDF, NOTO_SANS_FILES, notoSansUrl } = loadModule();
    const doc = fakeDoc();

    await expect(attachCroatianFontsToJsPDF(doc)).resolves.toEqual({ ok: true, family: 'NotoSans' });

    expect(global.fetch.mock.calls.map((c) => c[0])).toEqual([
      notoSansUrl(NOTO_SANS_FILES.regular),
      notoSansUrl(NOTO_SANS_FILES.bold),
    ]);
    expect(doc.addFont).toHaveBeenCalledWith(NOTO_SANS_FILES.regular, 'NotoSans', 'normal');
    expect(doc.addFont).toHaveBeenCalledWith(NOTO_SANS_FILES.bold, 'NotoSans', 'bold');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('404 vrati Helveticu i GLASNO upozori (ne tihi pad)', async () => {
    /* DOKAZ DA PADA: vrati prazan `catch {}` u attachCroatianFontsToJsPDF. */
    global.fetch = jest.fn(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }));
    const { attachCroatianFontsToJsPDF, NOTO_SANS_FILES } = loadModule();
    const doc = fakeDoc();

    await expect(attachCroatianFontsToJsPDF(doc)).resolves.toEqual({ ok: false, family: 'helvetica' });

    expect(doc.addFont).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg, err] = warnSpy.mock.calls[0];
    expect(msg).toMatch(/Noto Sans/);
    expect(String(err)).toContain('404');
    expect(String(err)).toContain(NOTO_SANS_FILES.regular);
  });

  it('index.html umjesto fonta (SPA fallback sa statusom 200) se prepozna kao neuspjeh', async () => {
    /* nginx `try_files $uri /index.html` na nepostojeću datoteku vrati HTML s 200;
       bez provjere bi jsPDF dobio HTML kao font. */
    const html = toArrayBuffer(Buffer.from('<!doctype html><html></html>'));
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => html }));
    const { attachCroatianFontsToJsPDF } = loadModule();
    const doc = fakeDoc();

    await expect(attachCroatianFontsToJsPDF(doc)).resolves.toEqual({ ok: false, family: 'helvetica' });

    expect(doc.addFileToVFS).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][1])).toContain('nije TrueType');
  });

  it('mrežna greška (fetch baci) također upozori', async () => {
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); });
    const { attachCroatianFontsToJsPDF } = loadModule();

    await expect(attachCroatianFontsToJsPDF(fakeDoc())).resolves.toEqual({ ok: false, family: 'helvetica' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
