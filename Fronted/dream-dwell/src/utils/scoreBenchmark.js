/**
 * Prosjek grada uz percentil — ono što „top 4 %" čini provjerljivim.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Izvještaj je tvrdio „lokacija je u top 4 % lokacija" i „bolja od 96 %
 * usporedivih lokacija", a čitatelj iz dokumenta nije mogao doznati ni koliko
 * je lokacija uspoređeno, ni koliko iznosi prosjek, ni u kojoj zoni. Brojka
 * koja zvuči impresivno, a ne da se provjeriti, u plaćenom izvještaju je
 * slabost, ne prednost.
 *
 * Podatak je već postojao: `GET /api/hexscore/stats` vraća broj heksagona,
 * prosjek, minimum i maksimum nad istom `hex_scores` mrežom iz koje dolazi i
 * sam percentil. Dakle isti izvor, ista verzija ocjenjivanja — usporedba je
 * poštena po konstrukciji.
 *
 * NE RAČUNA SE U PREGLEDNIKU. Rendereri ne smiju na mrežu; ovo zove
 * `reportModel`, jedina asinkrona ulazna točka, i rezultat putuje kroz model
 * kao i tržišni kontekst.
 *
 * KAD PODATKA NEMA, SEKCIJA IZOSTAJE. Nepoznat prosjek nije prosjek 0 —
 * vraća se `null` i rendereri tada ne pišu ništa (isto pravilo kao
 * `buildScoreVerdict` i percentili).
 */

import API_BASE_URL from '../config/api';

/**
 * @param {object} p
 * @param {object} [p.headers] gotova zaglavlja (kupčev put) ili Keycloak bearer
 * @param {number} [p.resolution] H3 rezolucija; bez nje odlučuje server
 * @param {string} [p.version] verzija ocjenjivanja; bez nje odlučuje server
 * @param {string} [p.zone] ključ zone (`city_zagreb`, `county_zagrebacka_wo_city`).
 *        BEZ NJEGA statistika ide nad cijelom mrežom, a ona pokriva županiju —
 *        većinom polja i šume bez sadržaja, prosjek 2,9/10. Uz gradsku adresu
 *        to daje „top 1 %", usporedbu s pola milijuna praznih ćelija. Zonski
 *        percentil i zonski prosjek MORAJU doći iz istog skupa.
 * @param {AbortSignal} [p.signal]
 * @returns {Promise<null | {
 *   locationCount: number, avgScore: number, minScore: number,
 *   maxScore: number, version: string, computedAt: string|null
 * }>}
 */
export async function fetchScoreBenchmark({
  headers = null,
  resolution = null,
  version = null,
  zone = null,
  signal,
} = {}) {
  try {
    const qs = new URLSearchParams();
    if (resolution != null) qs.set('resolution', String(resolution));
    if (version) qs.set('version', version);
    if (zone) qs.set('zone', zone);
    const q = qs.toString();

    const res = await fetch(`${API_BASE_URL}/hexscore/stats${q ? `?${q}` : ''}`, {
      method: 'GET',
      headers: headers ?? { 'Content-Type': 'application/json' },
      signal,
    });
    if (!res.ok) return null;

    const d = await res.json();

    /* `Number(null)` je 0, a nula je konačan broj — ista zamka koja je jednom
       propustila „0 €/m²" kao medijan i „top 100 % lokacija" kao percentil.
       Prosjek 0 nad praznom mrežom nije prosjek nego izostanak podatka. */
    const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))
      ? null
      : Number(v));

    const locationCount = num(d?.hexCount ?? d?.HexCount);
    const avgScore = num(d?.avgScore ?? d?.AvgScore);
    if (!locationCount || locationCount <= 0 || avgScore == null) return null;

    return {
      zone: zone || null,
      locationCount,
      avgScore,
      minScore: num(d?.minScore ?? d?.MinScore),
      maxScore: num(d?.maxScore ?? d?.MaxScore),
      version: String(d?.latestVersion ?? d?.LatestVersion ?? ''),
      computedAt: d?.lastComputed ?? d?.LastComputed ?? null,
    };
  } catch {
    // Izvještaj se mora izgraditi i bez ovoga — usporedni podatak je dodatak.
    return null;
  }
}

/**
 * Rečenica koja percentil čini provjerljivim. Sastavlja je MODEL, ne renderer:
 * ista formulacija u Wordu, PDF-u i na webu.
 *
 * „Ocjena 8,7 uspoređena je s 41.impossible…" — ne. Brojke idu hrvatskim
 * formatom, bez izmišljanja konteksta kojeg nema: zona se navodi samo kad je
 * poznata.
 *
 * @returns {string} '' kad nema što reći.
 */
export function formatScoreBenchmarkNote(benchmark, { zoneLabel = null } = {}) {
  if (!benchmark || benchmark.avgScore == null || !benchmark.locationCount) return '';

  const hr = (n, dp = 1) => Number(n).toFixed(dp).replace('.', ',');
  const count = new Intl.NumberFormat('hr-HR').format(benchmark.locationCount);
  /* Bez imenovane zone rečenica ne smije zvučati kao da je usporedba
     napravljena nad „usporedivim lokacijama": mjerena je nad cijelom mrežom,
     koja uključuje i prazna polja. Kad je zona poznata, imenuje se. */
  const where = zoneLabel
    ? ` unutar područja „${zoneLabel}”`
    : ' (cijela mreža, uključujući neizgrađena područja)';

  const range =
    benchmark.minScore != null && benchmark.maxScore != null
      ? ` Raspon izmjerenih ocjena: ${hr(benchmark.minScore)}–${hr(benchmark.maxScore)}.`
      : '';

  return (
    `Usporedba je napravljena nad ${count} točaka mreže${where}, ocijenjenih istim ` +
    `algoritmom i istom verzijom ocjenjivanja. Prosječna ocjena te mreže je ` +
    `${hr(benchmark.avgScore)}/10.${range}`
  );
}
