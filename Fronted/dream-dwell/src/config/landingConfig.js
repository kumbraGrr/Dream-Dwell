/**
 * Konfiguracija naslovnice.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Naslovnica je imala „Jordanovac, Maksimir", „Trešnjevka-sjever" i popis
 * izvora „ZET · HŽPP · Grad Zagreb" upisane ravno u JSX. Za Zagreb to izgleda
 * savršeno; za bilo koji drugi grad naslovnica laže — nudi četvrti kojih nema i
 * hvali se prijevoznicima koji ondje ne voze. Ista je zamka i s brojkama u
 * traci („50+ kategorija"), koje ovise o tome što je u konfiguraciji.
 *
 * Sve je zato ovdje, i sve se može pregaziti build-time varijablom bez diranja
 * koda. Zadane vrijednosti ostaju zagrebačke jer je to trenutno jedini
 * pokriveni grad — ali su zadane, ne ugrađene.
 *
 *   REACT_APP_LANDING_SAMPLES  JSON: [{"name","district","score","tone"}]
 *   REACT_APP_LANDING_SOURCES  popis odvojen zarezom
 *   REACT_APP_LANDING_AREA     naziv područja u traci statistika
 *
 * Ocjene u primjerima su ilustracija, ne mjerenje — pravu brojku daje tek
 * analiza. Zato `sampleHint` vodi u kartu umjesto da tvrdi rezultat.
 */

/** Sigurno čitanje JSON-a iz env varijable — loš JSON ne smije srušiti stranicu. */
function parseJsonEnv(raw, fallback, label) {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : fallback;
  } catch (err) {
    // Naslovnica je prvo što posjetitelj vidi; tipfeler u .env ne smije je srušiti.
    console.warn(`[landingConfig] ${label} nije valjan JSON, koristim zadane vrijednosti.`, err);
    return fallback;
  }
}

const DEFAULT_SAMPLES = [
  { name: 'Jordanovac', district: 'Maksimir', score: 9.4, tone: 'good' },
  { name: 'Trešnjevka', district: 'Trešnjevka-sjever', score: 8.1, tone: 'good' },
  { name: 'Sesvete', district: 'Sesvete', score: 6.7, tone: 'warn' },
  { name: 'Botinec', district: 'Novi Zagreb-zapad', score: 7.3, tone: 'warn' },
];

const DEFAULT_SOURCES = ['OpenStreetMap', 'ZET', 'HŽPP', 'Grad Zagreb'];

export const LANDING_SAMPLE_LOCATIONS = parseJsonEnv(
  process.env.REACT_APP_LANDING_SAMPLES,
  DEFAULT_SAMPLES,
  'REACT_APP_LANDING_SAMPLES'
);

const sourcesFromEnv = (process.env.REACT_APP_LANDING_SOURCES || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const LANDING_DATA_SOURCES = sourcesFromEnv.length ? sourcesFromEnv : DEFAULT_SOURCES;

/** Naziv pokrivenog područja u traci statistika. */
export const LANDING_AREA_NAME = process.env.REACT_APP_LANDING_AREA || 'Zagreb';

/** Naselje u maketi tržišne cijene — ilustracija, ali mora zvučati mjesno. */
export const LANDING_DEMO_SETTLEMENT =
  process.env.REACT_APP_LANDING_DEMO_SETTLEMENT || 'Petrova';

/** Demo lokacija u hero kartici — mora postojati u pokrivenom području. */
export const LANDING_DEMO_LOCATION =
  process.env.REACT_APP_LANDING_DEMO || 'Jordanovac, Maksimir';
