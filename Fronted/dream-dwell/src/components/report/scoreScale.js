import { decHr } from '../../utils/hrFormat';

/**
 * Ljestvica ocjene → boja i riječ.
 *
 * Prepisano doslovno iz `SharedReportView.js` (`getScoreColor`, `getScoreGrade`).
 * Pragovi su proizvod, ne stil: „7" je granica na kojoj izvještaj kaže „dobro",
 * i ista mora vrijediti na `/report/:id`, na `/analiza` i svugdje gdje se
 * ocjena boja. Dvije kopije ovih brojeva značile bi da isti stan na dva ekrana
 * dobije drugu boju — a boja je ono što čitatelj zapamti.
 *
 * Čiste funkcije, bez Reacta: koriste ih i komponente i buduće generatore.
 */

/** Boja trake/broja za ocjenu 0–10. */
export const getScoreColor = (score) => {
  if (score >= 7) return '#22c55e';
  if (score >= 4) return '#eab308';
  if (score > 1) return '#f97316';
  return '#6b7280';
};

/** Riječ uz ocjenu („Izvrsno", „Dobro"…). */
export const getScoreGrade = (score) => {
  if (score >= 8.5) return 'Izvrsno';
  if (score >= 7) return 'Vrlo dobro';
  if (score >= 5) return 'Dobro';
  if (score >= 3) return 'Prosječno';
  return 'Slabo';
};

/**
 * Ocjena kao tekst — JEDINI formatter broja ocjene na web površinama.
 *
 * Postoji jer su tri ekrana istu brojku pisala različito: karta `toFixed(1)`,
 * kupčev ekran inline `toFixed(1)`, ekran za ugađanje `toFixed(2)` — pa je ista
 * lokacija čitala „5.8" i „5.80" ovisno o tome gdje se gleda.
 *
 * `digits` postoji za ugađanje: ondje se čitaju RAZLIKE između dvije ocjene, a
 * one na jednoj decimali nestanu. To je jedini razlog za odstupanje.
 *
 * Decimalni ZAREZ („8,2"), kao Word i PDF — kroz isti `decHr` (AI_CONTEXT
 * §2.10). Web je jedini pisao točku, pa je isti stan na linku čitao „8.2", a u
 * dokumentu „8,2".
 *
 * Ne-broj vraća crticu, NIKAD „0,0". Stara verzija je vraćala nulu, pa se
 * izostanak podatka čitao kao izmjerena najgora ocjena — isti oblik greške kao
 * `Number(null) === 0` kod cijena (AI_CONTEXT §2.8). Zato ni `null` ni `''`
 * ne prolaze kao 0 (`decHr` ih odbaci).
 */
export const formatScore = (value, digits = 1) => decHr(value, digits) || '—';
