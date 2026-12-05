import { decHr } from './hrFormat';

/**
 * Snimka osunčanosti za izvještaj.
 *
 * PRAVILO KOJE OVDJE VRIJEDI
 * ──────────────────────────
 * Renderer ne računa. Sve tri izlazne forme (web, DOCX, PDF) čitaju gotove
 * brojke iz modela; ovdje se te brojke izvode točno jednom, iz istog profila
 * koji korisnik gleda na karti. Ako bi PDF sam prebrojavao korake profila, prvi
 * refactor `computeDayProfile` razišao bi ekran i dokument, a nitko to ne bi
 * primijetio dok kupac ne usporedi dva broja.
 *
 * PORTABILNOST
 * ────────────
 * Ništa ovdje nije vezano uz Zagreb ni uz Hrvatsku: ulaz su koordinate, tlocrt
 * i profil. Pragovi ocjene su u `SOLAR_VERDICT_THRESHOLDS` — drugi grad ili
 * drugo podneblje mijenja tablicu, ne kod. Za obrnutu hemisferu vrijedi ista
 * geometrija; „jug je najbolji" nije zapisano nigdje u kodu, nego ispada iz
 * računa.
 */

/**
 * Granice razreda u prosječnim satima izravnog sunca po danu.
 *
 * Natpisi opisuju IZLOŽENOST modelirane točke, ne kvalitetu stana:
 * „odlično osunčano" je bila tvrdnja o stanu koji uopće nije mjeren (bez
 * tlocrta se računa točka na tlu, bez reljefa i vegetacije).
 */
export const SOLAR_VERDICT_THRESHOLDS = [
  { max: 2, key: 'veryPoor', label: 'vrlo niska izloženost suncu', tone: 'bad' },
  { max: 4, key: 'poor', label: 'niska izloženost suncu', tone: 'bad' },
  { max: 6, key: 'fair', label: 'umjerena izloženost suncu', tone: 'mid' },
  { max: 8, key: 'good', label: 'visoka izloženost suncu', tone: 'good' },
  { max: Infinity, key: 'excellent', label: 'vrlo visoka izloženost suncu', tone: 'good' },
];

export function solarVerdict(avgHours) {
  if (avgHours == null || !Number.isFinite(Number(avgHours))) return null;
  const v = Number(avgHours);
  return SOLAR_VERDICT_THRESHOLDS.find((r) => v < r.max) ?? SOLAR_VERDICT_THRESHOLDS[SOLAR_VERDICT_THRESHOLDS.length - 1];
}

function clock(minutes) {
  if (minutes == null) return null;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Neprekinuti intervali sunca iz dnevnog profila.
 *
 * Izvještaj ne može nacrtati traku od 58 kvadratića, a rečenica „sunce 09:20–
 * 12:40 i 14:00–17:20" nosi istu informaciju. Zadnji korak dobiva `stepMin`
 * dodano na kraj jer korak POKRIVA interval, ne označava trenutak.
 */
export function sunWindows(dayProfile, stepMin = 20) {
  if (!Array.isArray(dayProfile)) return [];
  const out = [];
  let start = null;
  let prev = null;
  for (const s of dayProfile) {
    if (s.state === 'sun') {
      if (start === null) start = s.minutes;
      prev = s.minutes;
    } else if (start !== null) {
      out.push({ fromMinutes: start, toMinutes: prev + stepMin, from: clock(start), to: clock(prev + stepMin) });
      start = null;
    }
  }
  if (start !== null) {
    out.push({ fromMinutes: start, toMinutes: prev + stepMin, from: clock(start), to: clock(prev + stepMin) });
  }
  return out;
}

/**
 * Snimka koju karta predaje izvještaju.
 *
 * @returns {object|null} null ako nema što prikazati — nikad polovična snimka.
 *          Bolje da sekcija izostane nego da tvrdi krovne brojke za stan.
 */
/**
 * Usporedba SVIH pročelja zgrade.
 *
 * ZAŠTO
 * ─────
 * Fasade se ionako izvode iz tlocrta (`utils/facades.buildingFacades`) —
 * azimut, strana svijeta i duljina svake od njih poznati su čim je zgrada
 * odabrana. Izvještaj je dosad nosio samo ONU koju je korisnik kliknuo, pa je
 * kupac dobivao „pročelje jug: 5,8 h" bez ičega s čime bi to usporedio.
 * A upravo je usporedba ono što odlučuje o kupnji stana: sjeverna strana iste
 * zgrade zna imati trećinu sunca južne.
 *
 * Poredano od najboljeg prema najlošijem — čitatelj traži „koja je strana
 * najbolja", ne popis po azimutu.
 *
 * @param {Array<{facade: object, monthly: Array}>|null} facadeExposures
 */
function buildFacadeComparison(facadeExposures) {
  if (!Array.isArray(facadeExposures) || facadeExposures.length === 0) return null;

  const rows = facadeExposures
    .map(({ facade, monthly }) => {
      const months = Array.isArray(monthly) ? monthly : [];
      if (!facade || months.length === 0) return null;
      const avg = months.reduce((a, m) => a + m.sunnyHours, 0) / months.length;
      const best = months.reduce((a, m) => (m.sunnyHours > a.sunnyHours ? m : a));
      const worst = months.reduce((a, m) => (m.sunnyHours < a.sunnyHours ? m : a));
      return {
        azimuth: Math.round(facade.azimuth),
        compassKey: facade.compass?.key ?? null,
        compassLabel: facade.compass?.label ?? null,
        compassShort: facade.compass?.short ?? null,
        lengthM: facade.lengthM == null ? null : Math.round(facade.lengthM),
        avgSunnyHours: Math.round(avg * 10) / 10,
        bestMonth: { month: best.month, sunnyHours: Math.round(best.sunnyHours * 10) / 10 },
        worstMonth: { month: worst.month, sunnyHours: Math.round(worst.sunnyHours * 10) / 10 },
        verdict: solarVerdict(avg),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.avgSunnyHours - a.avgSunnyHours);

  return rows.length > 0 ? rows : null;
}

export function buildSolarReportSnapshot({
  building,
  point,
  floor,
  facade,
  exposure,
  /**
   * Izloženost SVIH pročelja zgrade — `[{ facade, monthly }]`. Računa je karta
   * (`SolarLayer`) i to samo kad je sekcija uključena u izvještaj, pa redovna
   * uporaba karte ne plaća osam mjesečnih izračuna. `null` = nije mjereno, i
   * tada tablica usporedbe izostaje umjesto da se izmisli.
   */
  facadeExposures = null,
  /**
   * Slike sjena (`utils/solarShadowImage`) — `[{label, dataUrl, …}]` ili null.
   * Crtaju se iz geometrije, ne hvataju s karte, pa ne ovise o tome je li
   * sloj otvoren. `null` = nisu nacrtane; sekcija tada ide bez njih, jer
   * tablica o crtanju ne ovisi.
   */
  shadowPanels = null,
  year,
  month,
  day,
  stepMin = 20,
  neighbourCount = 0,
}) {
  if (!exposure || !Array.isArray(exposure.dayProfile) || exposure.dayProfile.length === 0) return null;
  if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lon))) return null;

  const { dayProfile, monthly } = exposure;
  const sunnySteps = dayProfile.filter((s) => s.state === 'sun').length;
  const daylightSteps = dayProfile.filter((s) => s.state !== 'night').length;
  const sunnyHoursOnDate = (sunnySteps * stepMin) / 60;
  const daylightHoursOnDate = (daylightSteps * stepMin) / 60;

  const months = Array.isArray(monthly) ? monthly : [];
  const avgMonthly = months.length
    ? months.reduce((a, m) => a + m.sunnyHours, 0) / months.length
    : null;

  const best = months.length ? months.reduce((a, m) => (m.sunnyHours > a.sunnyHours ? m : a)) : null;
  const worst = months.length ? months.reduce((a, m) => (m.sunnyHours < a.sunnyHours ? m : a)) : null;

  return {
    generatedAt: new Date().toISOString(),
    point: { lat: Number(point.lat), lon: Number(point.lon) },
    building: building
      ? {
          osmId: building.id ?? null,
          heightM: Number.isFinite(building.height) ? Math.round(building.height) : null,
          levels: building.levels ?? null,
          heightIsEstimated: Boolean(building.heightIsEstimated),
        }
      : null,
    /* `Number(null)` je 0, a `Number.isFinite(0)` je `true` — pa je nepoznat
       kat prolazio kao PRIZEMLJE. Renderer bi onda uz brojke napisao
       „, prizemlje" za adresu kojoj tlocrt zgrade uopće nije pronađen, dakle
       tvrdio kat na zgradi koje u podacima nema. Ista zamka je već jednom dala
       „0 €/m²" kao medijan i „top 100 % lokacija" kao percentil; zato
       eksplicitna provjera na izostanak prije `Number()`. */
    floor: floor === null || floor === undefined || floor === ''
      ? null
      : (Number.isFinite(Number(floor)) ? Number(floor) : null),
    // Bez fasade brojke vrijede za krov, ne za stan — renderer to mora moći reći.
    facade: facade
      ? {
          azimuth: facade.azimuth,
          compassKey: facade.compass?.key ?? null,
          compassLabel: facade.compass?.label ?? null,
          compassShort: facade.compass?.short ?? null,
          lengthM: facade.lengthM ?? null,
          sharePercent: facade.share ?? null,
        }
      : null,
    scope: facade ? 'facade' : 'roof',
    date: { year, month, day },
    stepMin,
    sunnyHoursOnDate: Math.round(sunnyHoursOnDate * 10) / 10,
    daylightHoursOnDate: Math.round(daylightHoursOnDate * 10) / 10,
    sunWindows: sunWindows(dayProfile, stepMin),
    monthly: months.map((m) => ({
      month: m.month,
      sunnyHours: Math.round(m.sunnyHours * 10) / 10,
      daylightHours: Math.round(m.daylightHours * 10) / 10,
    })),
    avgMonthlySunnyHours: avgMonthly == null ? null : Math.round(avgMonthly * 10) / 10,
    bestMonth: best ? { month: best.month, sunnyHours: Math.round(best.sunnyHours * 10) / 10 } : null,
    worstMonth: worst ? { month: worst.month, sunnyHours: Math.round(worst.sunnyHours * 10) / 10 } : null,
    verdict: solarVerdict(avgMonthly),
    /** Sve strane zgrade, od najosunčanije prema najmanje. `null` = nemjereno. */
    byFacade: buildFacadeComparison(facadeExposures),
    /** Slike sjena po satima referentnog dana, ili null. */
    shadowPanels: Array.isArray(shadowPanels) && shadowPanels.length > 0 ? shadowPanels : null,
    neighbourCount,
    method: 'OSM visine okolnih zgrada, NOAA položaj Sunca; bez reljefa i vegetacije.',
  };
}

/* ───────────────────────── Tekst za izlazne formate ─────────────────────────
 *
 * Sva tri renderera (web, DOCX, PDF) zovu ove tri funkcije. Da svaki gradi
 * svoju rečenicu, prva izmjena praga razišla bi dokumente — a to je već jednom
 * bila cijena šest različitih mjesta koja su računala istu stvar.
 * ────────────────────────────────────────────────────────────────────────── */

const MONTHS_SHORT = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const MONTHS_FULL = [
  'siječanj', 'veljača', 'ožujak', 'travanj', 'svibanj', 'lipanj',
  'srpanj', 'kolovoz', 'rujan', 'listopad', 'studeni', 'prosinac',
];

/*
 * Napomena o jeziku: nazivi strana se NE sklanjaju.
 *
 * Prva verzija je slagala rečenice tipa „jug strana" i „iza jug pročelja".
 * Padež bi tražio tablicu oblika za svih 16 smjerova („jug-jugozapad" →
 * „jug-jugozapadnog"), i to za svaki jezik u koji bi izvještaj išao. Dvotočka
 * rješava isto bez ijedne iznimke i ostaje ispravna pri prijevodu.
 */
/** Azimut kao u izvoru, ali s hrvatskim zarezom („265,5°", „175°"). */
const az = (v) => (Number.isInteger(Number(v)) ? String(v) : decHr(v, 1));

export function solarSectionTitle(solar) {
  if (!solar) return null;
  if (solar.scope === 'facade') {
    return `Modelirana osunčanost — pročelje: ${solar.facade.compassLabel} (${az(solar.facade.azimuth)}°)`;
  }
  /* Bez tlocrta se NE smije pisati „krov / cijela zgrada": zgrade u podacima
     nema, pa se mjeri sama točka na adresi, zasjenjena susjedima. Naslov to
     mora reći, inače čitatelj brojke pripiše zgradi koja nije ni gledana. */
  return solar.building
    ? 'Modelirana osunčanost — krov / cijela zgrada'
    : 'Modelirana osunčanost točke na adresi (ne konkretnog stana; tlocrt zgrade nije u podacima)';
}

/** Jedna rečenica koja nosi cijeli nalaz. */
export function solarHeadline(solar) {
  if (!solar) return null;
  const avg = solar.avgMonthlySunnyHours;
  const v = solar.verdict?.label ?? '';
  /* Isti razlog kao u `solarSectionTitle`: bez tlocrta nije mjeren ni krov ni
     zgrada nego sama točka adrese. Rečenica koja kaže „krov / cijela zgrada"
     tvrdila bi da je gledana zgrada koja u podacima ne postoji. */
  const where =
    solar.scope === 'facade'
      ? `Pročelje ${solar.facade.compassShort} — ${solar.facade.compassLabel}, azimut ${az(solar.facade.azimuth)}°`
      : solar.building
        ? 'Krov / cijela zgrada'
        : 'Točka na adresi (bez tlocrta zgrade)';
  const floorTxt =
    solar.floor == null ? '' : solar.floor === 0 ? ', prizemlje' : `, ${solar.floor}. kat`;
  return `${where}${floorTxt}: modelirano prosječno ${decHr(avg)} h izravnog sunca dnevno${v ? ` (${v})` : ''}.`;
}

/**
 * Redci usporedbe pročelja: [strana, prosjek h/dan, najbolji mjesec,
 * najlošiji mjesec, ocjena]. Prazan niz kad usporedba nije mjerena.
 */
export function solarFacadeRows(solar, { short = false } = {}) {
  if (!solar?.byFacade?.length) return [];
  const names = short ? MONTHS_SHORT : MONTHS_FULL;
  const m = (x) => `${names[x.month - 1]} · ${decHr(x.sunnyHours)} h`;
  return solar.byFacade.map((f) => [
    `${f.compassLabel} (${az(f.azimuth)}°)`,
    decHr(f.avgSunnyHours),
    m(f.bestMonth),
    m(f.worstMonth),
    f.verdict?.label ?? '',
  ]);
}

/** Zaglavlje te tablice — jedno, za sva tri formata. */
export const SOLAR_FACADE_COLUMNS = [
  'Strana',
  'Prosjek h/dan',
  'Najbolji mjesec',
  'Najlošiji mjesec',
  'Ocjena',
];

/**
 * Rečenica koja usporedbi daje smisao: raspon između najbolje i najlošije
 * strane iste zgrade. To je brojka zbog koje tablica uopće stoji u dokumentu.
 *
 * @returns {string} '' kad usporedbe nema ili ima samo jedno pročelje.
 */
export function solarFacadeSpreadNote(solar) {
  const rows = solar?.byFacade;
  if (!Array.isArray(rows) || rows.length < 2) return '';
  const best = rows[0];
  const worst = rows[rows.length - 1];
  const diff = Math.round((best.avgSunnyHours - worst.avgSunnyHours) * 10) / 10;
  if (!(diff > 0)) return '';
  return (
    `Razlika između najosunčanije i najmanje osunčane strane iste zgrade je ` +
    `${decHr(diff)} h dnevno u prosjeku: ${best.compassLabel} ` +
    `${decHr(best.avgSunnyHours)} h naspram ${worst.compassLabel} ` +
    `${decHr(worst.avgSunnyHours)} h. Brojke vrijede za ` +
    `${solar.floor == null ? 'odabranu visinu' : solar.floor === 0 ? 'prizemlje' : `${solar.floor}. kat`}; ` +
    `niži katovi dobivaju manje jer ih susjedne zgrade zasjenjuju dulje.`
  );
}

/** Redci mjesečne tablice: [mjesec, sati]. */
export function solarMonthlyRows(solar, { short = false } = {}) {
  if (!solar) return [];
  const names = short ? MONTHS_SHORT : MONTHS_FULL;
  return solar.monthly.map((m) => [names[m.month - 1], decHr(m.sunnyHours)]);
}

/**
 * Napomene koje moraju ići uz brojku.
 *
 * Prva je najvažnija: kad je odabran krov, brojke NISU za stan. Bez te
 * rečenice čitatelj bi 15 ljetnih sati pripisao sobi.
 */
export function solarNotes(solar) {
  if (!solar) return [];
  const notes = [];
  if (solar.scope === 'roof' && !solar.building) {
    /* Najvažnija napomena u ovom slučaju: mjerena je TOČKA, ne zgrada. Bez nje
       bi čitatelj brojke pripisao stanu, a nijedno pročelje nije ni gledano. */
    notes.push(
      'Tlocrt zgrade na ovoj adresi nije pronađen u podacima o građevinama, pa je mjerena sama točka '
      + 'adrese — koliko sunca do nje dopire uz sjene okolnih zgrada. Vlastita zgrada u računu ne '
      + 'postoji, pa stvarni stan dobiva manje, ovisno o katu i strani na koju gleda. Usporedba '
      + 'strana zgrade iz istog razloga izostaje.'
    );
  } else if (solar.scope === 'roof') {
    notes.push(
      'Vrijedi za krov odnosno neometanu točku — pojedini stan dobiva manje, ovisno o strani na koju gleda.'
    );
  } else {
    notes.push(
      `Prozori gledaju prema ${az(solar.facade.azimuth)}° (0° = sjever, 90° = istok, 180° = jug). Sunce iza tog pročelja ne ulazi u prostor, pa se broji kao sjena. Pročelje je dugo ${az(solar.facade.lengthM)} m.`
    );
  }
  if (solar.bestMonth && solar.worstMonth) {
    notes.push(
      `Najbolji mjesec: ${MONTHS_FULL[solar.bestMonth.month - 1]} (${decHr(solar.bestMonth.sunnyHours)} h/dan). Najslabiji: ${MONTHS_FULL[solar.worstMonth.month - 1]} (${decHr(solar.worstMonth.sunnyHours)} h/dan).`
    );
  }
  if (solar.sunWindows.length) {
    const w = solar.sunWindows.map((x) => `${x.from}–${x.to}`).join(', ');
    notes.push(`Na dan ${solar.date.day}.${solar.date.month}.: sunce ${w} (ukupno ${decHr(solar.sunnyHoursOnDate)} h).`);
  }
  notes.push(
    `Metoda: ${solar.method} U račun je ušlo ${solar.neighbourCount} okolnih zgrada.`
  );
  return notes;
}
