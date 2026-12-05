/**
 * Vozni redovi javnog prijevoza po dobu dana — JEDAN izračun za sve ekrane.
 *
 * ODAKLE JE OVO DOŠLO
 * ───────────────────
 * Cijela logika je do sada živjela unutar `Details.js`, kao lokalne funkcije
 * komponente od nekoliko tisuća redaka: koji su termini, kako se iz termina
 * dobije stvarni datum, i kako se iz OTP odgovora izvuče trajanje i popis
 * linija. Kupčeva stranica isto to nije mogla pozvati, pa bi joj alternativa
 * bila druga kopija — a druga kopija znači da isti stan u prodanom izvještaju i
 * na `/analiza` ima različit vozni red. Zato je izvučeno ovamo, doslovno, i
 * `Details.js` sada zove ovo.
 *
 * NIŠTA NE DOHVAĆA SAM
 * ────────────────────
 * Mrežni poziv se PREDAJE (`planTrip`). Interni alat predaje svoj servis s
 * Keycloak zaglavljima, kupčeva stranica svoj s propusnicom — a izračun je isti
 * i ostaje provjerljiv bez ijednog mocka mreže.
 */

import {
  getOtpPreferredAndRailOption,
  getOtpModeSummary,
  itineraryUsesRail,
} from './otpItineraries';

/** Termini za koje se pita vozni red. Isti su u izvještaju i na `/analiza`. */
export const OTP_TIME_SLOTS = ['08:00', '16:00', '20:00', '00:00'];

/** Radni dan i vikend — vozni red ZET-a se među njima bitno razlikuje. */
export const OTP_DAY_TYPES = [
  { key: 'weekday', label: 'Radni dan' },
  { key: 'weekend', label: 'Vikend' },
];

/** `YYYY-MM-DD` u LOKALNOJ zoni. `toISOString()` bi ovdje bio greška: navečer
 *  vrati sutrašnji datum u UTC-u, pa bi se tražio vozni red za krivi dan. */
export function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Prvi BUDUĆI datum koji pada na traženu vrstu dana u traženi sat.
 *
 * Traži se budući termin, a ne današnji, jer OTP za prošlo vrijeme zna vratiti
 * prazno — a prazan odgovor bi se pročitao kao „nema veze", što je tvrdnja o
 * gradu umjesto o satu.
 *
 * @param {string} timeString `HH:MM`
 * @param {'weekday'|'weekend'} dayType
 * @param {Date} [now] ubrizgava se u testu; u pogonu je sadašnji trenutak
 */
export function dateForSlot(timeString, dayType, now = new Date()) {
  const [hours, minutes] = timeString.split(':').map(Number);
  const date = new Date(now.getTime());
  date.setHours(hours, minutes, 0, 0);

  const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;
  const wantsWeekend = dayType === 'weekend';

  while (date < now || isWeekend(date) !== wantsWeekend) {
    date.setDate(date.getDate() + 1);
    date.setHours(hours, minutes, 0, 0);
  }

  return date;
}

/**
 * Jedan smjer, jedan termin → trajanje i linije, ili `null`.
 *
 * `null` znači „nije se dalo izračunati" i razlikuje se od nule; pozivatelj ga
 * prikazuje kao „—", ne kao „0 min".
 */
export async function planOneDirection(planTrip, from, to, date, time) {
  try {
    const response = await planTrip({
      fromLat: from.lat,
      fromLon: from.lon,
      toLat: to.lat,
      toLon: to.lon,
      date,
      time,
    });
    if (!response || response?.errors?.length) return null;

    const { display, railOption, alternatives } = getOtpPreferredAndRailOption(response, 2);
    if (!display) return null;

    const mapAlt = (it) => ({
      durationSec: it.duration,
      modes: getOtpModeSummary(it),
      usesRail: itineraryUsesRail(it),
    });

    return {
      durationSec: display.duration,
      modes: getOtpModeSummary(display),
      usesRail: itineraryUsesRail(display),
      railDurationSec: railOption?.duration ?? null,
      railModes: railOption ? getOtpModeSummary(railOption) : null,
      alternatives: (alternatives || []).map(mapAlt),
    };
  } catch {
    // Jedan termin koji padne ne smije srušiti cijelu tablicu — ostali termini
    // su i dalje točan podatak.
    return null;
  }
}

/**
 * Cijela tablica: oba smjera × oba tipa dana × svi termini.
 *
 * Oblik retka je isti onaj koji `buildShareReportSnapshot` očekuje pod
 * `otpSchedules` — namjerno, jer je to jedini oblik koji već znaju čitati i
 * PDF i DOCX i web izvještaj.
 *
 * @param {object} params
 * @param {{lat:number, lon:number}} params.home ishodište (analizirana lokacija)
 * @param {{lat:number, lon:number}} params.work odredište
 * @param {(vars:object)=>Promise<object>} params.planTrip mrežni poziv, ubrizgan
 * @param {Date} [params.now] ubrizgava se u testu
 */
export async function buildOtpSchedules({
  home,
  work,
  planTrip,
  timeSlots = OTP_TIME_SLOTS,
  dayTypes = OTP_DAY_TYPES,
  now,
}) {
  if (!home || !work || typeof planTrip !== 'function') return [];

  const grouped = await Promise.all(
    dayTypes.map(async (dayType) => Promise.all(
      timeSlots.map(async (time) => {
        const date = dateForSlot(time, dayType.key, now ?? new Date());
        const dateString = formatLocalDate(date);
        const [toPlan, fromPlan] = await Promise.all([
          planOneDirection(planTrip, home, work, dateString, time),
          planOneDirection(planTrip, work, home, dateString, time),
        ]);

        return {
          dayType: dayType.key,
          time,
          date: dateString,
          toDurationSec: toPlan?.durationSec ?? null,
          fromDurationSec: fromPlan?.durationSec ?? null,
          toModes: toPlan?.modes ?? null,
          fromModes: fromPlan?.modes ?? null,
          toUsesRail: toPlan?.usesRail ?? false,
          fromUsesRail: fromPlan?.usesRail ?? false,
          toRailDurationSec: toPlan?.railDurationSec ?? null,
          toRailModes: toPlan?.railModes ?? null,
          fromRailDurationSec: fromPlan?.railDurationSec ?? null,
          fromRailModes: fromPlan?.railModes ?? null,
          toAlternatives: toPlan?.alternatives ?? [],
          fromAlternatives: fromPlan?.alternatives ?? [],
        };
      })
    ))
  );

  const flat = grouped.flat();

  /* Ako NIJEDAN termin nije dao rezultat, vraća se prazno umjesto osam redaka
     punih „—". Tablica sama od crtica izgleda kao da javnog prijevoza nema, a
     zapravo znači da OTP nije odgovorio — a to su dvije posve različite
     vijesti za nekoga tko bira gdje će živjeti. */
  const anyResult = flat.some((s) => s.toDurationSec != null || s.fromDurationSec != null);
  return anyResult ? flat : [];
}
