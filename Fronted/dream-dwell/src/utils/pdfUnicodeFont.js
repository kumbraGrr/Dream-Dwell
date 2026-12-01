/**
 * Učitava Noto Sans (Regular + Bold) u jsPDF radi ispravnih hrvatskih dijakritika.
 * Ako dohvat ne uspije, vraća { ok: false } i pozivatelj koristi Helvetica + ASCII
 * pojednostavljenje (č→c, đ→dj) u CIJELOM PDF-u — zato se neuspjeh uvijek logira.
 *
 * Fontovi su statične datoteke u `public/fonts/noto-sans/` (OFL 1.1, licenca je
 * `OFL.txt` uz njih), ne CDN: pinani jsDelivr URL (`noto-fonts@bf2725d`) pokazivao
 * je na commit koji ne postoji pa je vraćao 404, a `@main` bez pina može se
 * promijeniti pod nogama. Vlastita datoteka ne ovisi ni o čijoj dostupnosti.
 * Izvor: notofonts/noto-fonts @ ffebf8c1ee449e544955a7e813c54f9b73848eac
 * (arhivirani repo), `hinted/ttf/NotoSans/`. SHA-256:
 *   Regular b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5
 *   Bold    c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a
 */
export const NOTO_SANS_DIR = '/fonts/noto-sans/';
export const NOTO_SANS_FILES = {
  regular: 'NotoSans-Regular.ttf',
  bold: 'NotoSans-Bold.ttf',
};

const CACHE = { regular: null, bold: null };

export function notoSansUrl(file) {
  const base = ((typeof process !== 'undefined' && process.env && process.env.PUBLIC_URL) || '').replace(/\/$/, '');
  return `${base}${NOTO_SANS_DIR}${file}`;
}

function arrayBufferToBinaryString(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return binary;
}

// nginx (`try_files $uri /index.html`) i CRA dev server na nepostojeću datoteku
// vraćaju index.html sa statusom 200 — bez ove provjere jsPDF bi dobio HTML kao
// font i pao tek usred crtanja, daleko od pravog uzroka.
function isTrueType(buf) {
  if (!buf || buf.byteLength < 4) return false;
  const tag = new DataView(buf).getUint32(0);
  return tag === 0x00010000 || tag === 0x74727565; // 'true' (Apple TrueType)
}

async function fetchFontBinary(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Font ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  if (!isTrueType(buf)) throw new Error(`Font ${url}: odgovor nije TrueType datoteka`);
  return arrayBufferToBinaryString(buf);
}

/**
 * @param {import('jspdf').jsPDF} doc
 * @returns {Promise<{ ok: boolean, family: string }>}
 */
export async function attachCroatianFontsToJsPDF(doc) {
  try {
    if (!CACHE.regular) CACHE.regular = await fetchFontBinary(notoSansUrl(NOTO_SANS_FILES.regular));
    if (!CACHE.bold) CACHE.bold = await fetchFontBinary(notoSansUrl(NOTO_SANS_FILES.bold));
    doc.addFileToVFS(NOTO_SANS_FILES.regular, CACHE.regular);
    doc.addFont(NOTO_SANS_FILES.regular, 'NotoSans', 'normal');
    doc.addFileToVFS(NOTO_SANS_FILES.bold, CACHE.bold);
    doc.addFont(NOTO_SANS_FILES.bold, 'NotoSans', 'bold');
    doc.setFont('NotoSans', 'normal');
    return { ok: true, family: 'NotoSans' };
  } catch (err) {
    console.warn('Noto Sans nije učitan; PDF ide u Helvetici bez dijakritika (č→c, đ→dj)', err);
    return { ok: false, family: 'helvetica' };
  }
}
