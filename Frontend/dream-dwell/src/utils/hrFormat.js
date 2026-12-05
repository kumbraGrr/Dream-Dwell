/**
 * Hrvatski zapis brojeva u izvještaju — JEDAN izvod za Word, PDF i web.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Vlasnik je svaki generirani izvještaj ručno prepravljao u Wordu, a najveći
 * dio tih ispravaka bio je isti: „8.2 / 10" → „8,2 / 10", „21.4%" → „21,4 %",
 * „9.6 km" → „9,6 km". Generator je pisao `toFixed(1)` na tridesetak mjesta,
 * pa je dio brojki imao zarez (one koje je netko već popravio), a dio točku —
 * u istom dokumentu, ponekad u istom retku.
 *
 * Hrvatski pravopis: decimalni ZAREZ, razmak prije „%".
 */

/** Konačan broj ili null — `Number(null)` je 0 i ne smije proći kao izmjereno. */
function finite(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 8.24 → „8,2"; null → ''. */
export function decHr(value, digits = 1) {
  const n = finite(value);
  if (n == null) return '';
  return n.toFixed(digits).replace('.', ',');
}

/** 21.43 → „21,4 %". */
export function pctHr(value, digits = 1) {
  const s = decHr(value, digits);
  return s ? `${s} %` : '';
}

/** Ocjena 0–10: cijeli broj bez decimale („9"), inače jedna („8,2"). */
export function scoreHr(value) {
  const n = finite(value);
  if (n == null) return '';
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : decHr(r, 1);
}

/** Udaljenost u metrima: < 1 km u metrima („471 m"), inače km s dvije decimale („1,13 km"). */
export function distanceHr(meters) {
  const m = finite(meters);
  if (m == null) return '';
  const r = Math.round(m);
  return r < 1000 ? `${r} m` : `${decHr(r / 1000, 2)} km`;
}

/**
 * Hrvatski navodnici u nazivima iz podataka: „Bonar" umjesto "Bonar".
 *
 * OSM i gradske tablice pišu ravne ASCII navodnike. Zamjenjuju se SAMO u
 * paru — jedan zalutali znak ostaje kakav jest, jer bez para nije jasno je li
 * otvarajući ili zatvarajući.
 */
export function hrQuotes(text) {
  const s = String(text ?? '');
  if (!s.includes('"')) return s;
  return s.replace(/"([^"]+)"/g, '„$1”');
}
