/**
 * Prometna povezanost s ključnim točkama grada (sekcija 2) — JEDAN dohvat, u
 * modelu izvještaja.
 *
 * ŠTO JE BILO KRIVO (Vilima Korajca 37, izdanje 25)
 * ─────────────────────────────────────────────────
 *   Centar  08:00 „jutarnja gužva" 24 min · 12:00 24 min · 17:00 22 min
 *   Jankomir 4 min u svako doba
 *
 * 1. POMAK OD DVA SATA. Word je slao „08:00" bez zone, a backend ga je
 *    pretvarao u UTC po zoni servera (UTC kontejner) → TomTom je računao 10:00,
 *    14:00, 19:00. Popravljeno na backendu (`DepartureTime`): zidni sat ide
 *    TomTomu netaknut i on ga tumači u zoni ishodišta. Ovaj modul zato šalje
 *    ZIDNI SAT, bez zone — i to je ugovor.
 * 2. „AUTOMOBIL 19 MIN" BEZ TERMINA. Glavna brojka (i ona u stručnom komentaru)
 *    tražila se bez `departAt`, dakle s prometom u trenutku kad je netko
 *    kliknuo „Generiraj". Navečer prazne ceste, ujutro gužva — isti stan, dvije
 *    brojke. Sada je to prognoza za TIPIČAN termin (radni dan, podne), i to
 *    piše uz nju.
 * 3. „RADNI DAN" JE BIO DANAS, i kad je 08:00 već prošlo. Sada je to prvi
 *    radni dan u kojem NIJEDAN radni termin još nije prošao.
 * 4. PET IZVORA. Word je zvao TomTom sam (20 poziva po izvozu), PDF je imao
 *    svoj poziv i svoju kopiju koordinata centra, `reportContent` mrtvu treću
 *    kopiju, a web sekciju uopće nije imao. Rendereri ne smiju na mrežu — ovo
 *    se dohvaća jednom, u `buildReportModel`, i svi čitaju isto.
 */

import { ZAGREB_DESTINATIONS } from './reportContent';
import { getBestOtpItinerary, getOtpModeSummary } from './otpItineraries';
import { enqueueTomTom } from './tomTomRateLimit';

/** Termini — isti za javni prijevoz i auto, da se retci mogu usporediti. */
export const CONNECTION_SAMPLES = [
  // `phrase` je isti termin unutar rečenice („47 min javnim prijevozom u
  // jutarnjoj gužvi") — za ključne nalaze na naslovnici.
  { key: 'weekday-08', label: 'Radni dan · 08:00 (jutarnja gužva)', phrase: 'u jutarnjoj gužvi', day: 'weekday', hh: 8 },
  { key: 'weekday-12', label: 'Radni dan · 12:00 (podne)', phrase: 'radnim danom u podne', day: 'weekday', hh: 12 },
  { key: 'weekday-17', label: 'Radni dan · 17:00 (popodnevna gužva)', phrase: 'u popodnevnoj gužvi', day: 'weekday', hh: 17 },
  { key: 'saturday-11', label: 'Subota · 11:00', phrase: 'subotom u 11:00', day: 'saturday', hh: 11 },
];

/** Termin čija vožnja stoji u retku „Automobil" i u stručnom komentaru. */
export const TYPICAL_CAR_SAMPLE = 'weekday-12';

/** Termin javnog prijevoza za „Udaljenost do centra" (sekcija 3). */
export const CENTER_TRANSIT_SAMPLE = 'weekday-08';

/** Natpis uz glavnu brojku — čitatelj mora znati KOJI promet gleda. */
export const TYPICAL_CAR_LABEL = 'radni dan, 12:00';

export const CITY_CONNECTIONS_NOTE =
  'Vrijeme vožnje je TomTom prognoza za navedeni termin (uobičajeni promet za taj dan i sat), ' +
  'a ne promet u trenutku izrade izvještaja. Javni prijevoz prema voznom redu za isti termin.';

/** 19 → „19 min", 98 → „1 h 38 min", 120 → „2 h". Jedan oblik za sve formate. */
export function formatTravelMinutes(minutes) {
  if (typeof minutes !== 'number' || Number.isNaN(minutes)) return '';
  const total = Math.round(minutes);
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (mins === 0) return `${hours} h`;
  return `${hours} h ${mins} min`;
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (d, hh) => {
  const x = new Date(d.getTime());
  x.setHours(hh, 0, 0, 0);
  return x;
};

/**
 * Datumi termina: prvi radni dan u kojem NAJRANIJI radni termin još nije
 * prošao (svi radni termini su tada isti dan, pa ih se smije uspoređivati) i
 * prva subota čiji termin još nije prošao.
 *
 * @param {Date} now
 * @returns {{weekday: Date, saturday: Date}}
 */
export function connectionSampleDates(now = new Date()) {
  const firstWeekdayHour = Math.min(
    ...CONNECTION_SAMPLES.filter((s) => s.day === 'weekday').map((s) => s.hh)
  );
  const saturdayHour = CONNECTION_SAMPLES.find((s) => s.day === 'saturday')?.hh ?? 11;

  const weekday = new Date(now.getTime());
  while (
    weekday.getDay() === 0 ||
    weekday.getDay() === 6 ||
    at(weekday, firstWeekdayHour) <= now
  ) {
    weekday.setDate(weekday.getDate() + 1);
  }
  const saturday = new Date(now.getTime());
  while (saturday.getDay() !== 6 || at(saturday, saturdayHour) <= now) {
    saturday.setDate(saturday.getDate() + 1);
  }
  return { weekday: at(weekday, 0), saturday: at(saturday, 0) };
}

/**
 * „2026-09-29T08:00:00" — ZIDNI SAT, bez zone. TomTom ga tumači u zoni
 * ishodišta; backend ga više ne pretvara (v. `DepartureTime`). Ne zamjenjuj
 * s `toISOString()`: to bi bio trenutak u zoni PREGLEDNIKA.
 */
export function wallClock(date, hh) {
  return `${ymd(date)}T${pad(hh)}:00:00`;
}

/* Isti izvoz PDF-a pa Worda ne smije platiti TomTom dvaput. Ključ uključuje
   datume termina, pa sutrašnji izvoz ne dobije jučerašnju prognozu. */
const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map();

/** Za testove. */
export function clearCityConnectionsCache() {
  cache.clear();
}

/**
 * Dohvat svih smjerova × termina. Jedini poziv ruta za izvještaj.
 *
 * @param {object} p
 * @param {object} p.service `ConfigurationManagerService` (interni, Keycloak)
 * @param {{lat:number, lon:number}} p.home
 * @param {Array} [p.destinations]
 * @param {Date} [p.now]
 * @returns {Promise<object|null>} sirovi rezultat za `normalizeCityConnections`
 */
export async function fetchCityConnections({
  service,
  home,
  destinations = ZAGREB_DESTINATIONS,
  now = new Date(),
} = {}) {
  const lat = Number(home?.lat);
  const lon = Number(home?.lon);
  if (!service || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const dates = connectionSampleDates(now);
  const dateFor = (s) => (s.day === 'saturday' ? dates.saturday : dates.weekday);
  const key = [
    lat.toFixed(5), lon.toFixed(5), ymd(dates.weekday), ymd(dates.saturday),
    destinations.map((d) => d.key).join(','),
  ].join('|');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;

  const origin = { lat, lon };
  const promise = (async () => {
    const rows = await Promise.all(
      destinations.map(async (dest) => {
        const to = { lat: dest.lat, lon: dest.lon };
        const [walk, transitByTime, carByTime] = await Promise.all([
          service.getPedestrianRoute([origin, to]).catch(() => null),
          Promise.all(
            CONNECTION_SAMPLES.map(async (s) => {
              try {
                const otp = await service.getOtpTripPlan({
                  fromLat: origin.lat,
                  fromLon: origin.lon,
                  toLat: to.lat,
                  toLon: to.lon,
                  date: ymd(dateFor(s)),
                  time: `${pad(s.hh)}:00`,
                });
                const best = otp ? getBestOtpItinerary(otp) : null;
                return best
                  ? { key: s.key, minutes: best.duration / 60, modes: getOtpModeSummary(best) || null }
                  : { key: s.key, minutes: null, modes: null };
              } catch {
                return { key: s.key, minutes: null, modes: null };
              }
            })
          ),
          Promise.all(
            CONNECTION_SAMPLES.map(async (s) => {
              try {
                // Kroz red: 16 poziva odjednom TomTom zna odbiti (429),
                // a odbijen poziv bi u tablici izgledao kao „nema podataka".
                const car = await enqueueTomTom(() =>
                  service.getTomTomCarRoute([origin, to], wallClock(dateFor(s), s.hh))
                );
                return {
                  key: s.key,
                  minutes: typeof car?.travelTimeMin === 'number' ? car.travelTimeMin : null,
                  km: typeof car?.distanceKm === 'number' ? car.distanceKm : null,
                };
              } catch {
                return { key: s.key, minutes: null, km: null };
              }
            })
          ),
        ]);
        return {
          key: dest.key,
          label: dest.label,
          walkKm: typeof walk?.trip?.summary?.length === 'number' ? walk.trip.summary.length : null,
          walkMin: typeof walk?.trip?.summary?.time === 'number' ? walk.trip.summary.time / 60 : null,
          transitByTime,
          carByTime,
        };
      })
    );
    return {
      samples: CONNECTION_SAMPLES.map((s) => ({ key: s.key, label: s.label, date: ymd(dateFor(s)) })),
      destinations: rows,
    };
  })();

  cache.set(key, { at: Date.now(), promise });
  // Neuspjeh se ne pamti — sljedeći izvoz smije pokušati ponovno.
  promise.then((r) => { if (!normalizeCityConnections(r)) cache.delete(key); }, () => cache.delete(key));
  return promise;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Oblik u snimci. Nepoznato ostaje `null` (render piše „—"), a kad NIJEDAN
 * smjer nema ništa, cijelo polje je `null` — tablica puna crtica izgleda kao
 * tvrdnja o prometu, a znači da usluga nije odgovorila.
 *
 * @returns {null | {
 *   samples: Array<{key, label, date}>, typicalCarSample: string,
 *   typicalCarLabel: string, note: string,
 *   destinations: Array<{key, label,
 *     car: {km, minutes}|null, walk: {km, minutes}|null,
 *     transitByTime: Array<{key, minutes, modes}>, carByTime: Array<{key, minutes}>}>
 * }}
 */
export function normalizeCityConnections(raw) {
  if (!raw || !Array.isArray(raw.destinations)) return null;
  const samples = Array.isArray(raw.samples) && raw.samples.length > 0
    ? raw.samples
    : CONNECTION_SAMPLES.map((s) => ({ key: s.key, label: s.label, date: null }));

  const destinations = raw.destinations.map((d) => {
    const bySample = (list, pick) =>
      samples.map((s) => {
        const hit = (list || []).find((x) => x?.key === s.key) || {};
        return { key: s.key, ...pick(hit) };
      });
    const carByTime = bySample(d.carByTime, (x) => ({ minutes: num(x.minutes), km: num(x.km) }));
    const transitByTime = bySample(d.transitByTime, (x) => ({
      minutes: num(x.minutes),
      modes: x.modes ? String(x.modes) : null,
    }));
    const typical = carByTime.find((c) => c.key === TYPICAL_CAR_SAMPLE);
    const walkMin = num(d.walkMin);
    return {
      key: String(d.key),
      label: String(d.label),
      car: typical && typical.minutes != null ? { km: typical.km, minutes: typical.minutes } : null,
      walk: walkMin != null ? { km: num(d.walkKm), minutes: walkMin } : null,
      transitByTime,
      carByTime: carByTime.map(({ key, minutes }) => ({ key, minutes })),
    };
  });

  const anyData = destinations.some(
    (d) => d.car || d.walk
      || d.transitByTime.some((t) => t.minutes != null)
      || d.carByTime.some((t) => t.minutes != null)
  );
  if (!anyData) return null;

  return {
    samples,
    typicalCarSample: TYPICAL_CAR_SAMPLE,
    typicalCarLabel: TYPICAL_CAR_LABEL,
    note: CITY_CONNECTIONS_NOTE,
    destinations,
  };
}

/**
 * Redak „Udaljenost do centra" (sekcija 3) i vožnja za stručni komentar —
 * iz ISTIH podataka kao 2.1, ne iz zasebnog poziva.
 *
 * @returns {null | {label, car, walk, transit: {minutes, modes}|null, carText: string|null}}
 */
export function centerConnection(connections) {
  const c = connections?.destinations?.find((d) => d.key === 'centar');
  if (!c) return null;
  const t = c.transitByTime?.find((x) => x.key === CENTER_TRANSIT_SAMPLE);
  return {
    label: c.label,
    car: c.car,
    walk: c.walk,
    transit: t && t.minutes != null ? t : null,
    carText: c.car?.minutes != null ? formatTravelMinutes(c.car.minutes) : null,
  };
}
