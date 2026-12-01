/**
 * Grafikoni izvještaja — JEDAN opis grafikona, tri crtača (DOCX, PDF, web).
 *
 * ZAŠTO OPIS, A NE CRTANJE
 * ────────────────────────
 * Isto pravilo kao `solarReport.js`: renderi ne biraju retke, ne zaokružuju i
 * ne sastavljaju natpise sami. Ovdje se iz polja modela složi opis grafikona —
 * retci, serije, tekst uz traku, gornja granica ljestvice — a svaki format ga
 * nacrta svojim sredstvima (Word tablicom s obojenim ćelijama, PDF vektorima,
 * web CSS-om). Da svaki renderer sam bira „prvih 10 kategorija" ili termin
 * polaska, tri bi dokumenta o istoj adresi pokazala tri različita grafikona.
 *
 * NIJEDNA BROJKA NIJE NOVA
 * ────────────────────────
 * Sve vrijednosti već stoje u tablicama izvještaja; grafikon ih samo pokazuje.
 * Zato tablice ostaju ispod grafikona — tablica je ono što se citira, grafikon
 * je pregled. Iznimka je osunčanost u Wordu i PDF-u, gdje grafikon s ispisanim
 * satima po mjesecu zamjenjuje tablicu od dva stupca (isti podatak, isti zapis).
 *
 * `null` znači „nema što crtati" — renderi tada ne crtaju ni naslov.
 *
 * Oblici
 * ──────
 *   kind 'bars'  — vodoravne trake.
 *     layout 'nested'  serije su UGNIJEŽĐENE (5 ⊂ 10 ⊂ 15 min): crtaju se jedna
 *                      preko druge, najšira prva. Tekst uz traku je najšira.
 *     layout 'grouped' jedna traka po seriji u svakom retku, svaka s tekstom.
 *     `series` je redoslijed CRTANJA, `legend` redoslijed čitanja.
 *   kind 'range' — raspon (P25–P75) s oznakom sredine na zajedničkoj osi.
 */

import { formatTravelMinutes } from './cityConnections';
import { solarMonthlyRows } from './solarReport';
import { CHART } from './reportTheme';

/** Koliko kategorija stane u grafikon prije nego postane zid traka. */
export const WALK_CHART_MAX_ROWS = 10;

/**
 * Termin polaska za grafikon povezanosti. Jutarnja gužva, jer je to pitanje
 * koje kupac postavlja („koliko mi treba ujutro"), a ostali termini su u
 * tablici ispod. Isti termin za auto i javni prijevoz — inače bi se uspoređivale
 * dvije različite situacije.
 */
export const CONNECTION_CHART_SAMPLE = 'weekday-08';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * 1.2 — sadržaji u pješačkom dosegu po kategoriji, 5/10/15 min ugniježđeno.
 *
 * Čita `walkReachTable` iz modela (jedini brojač, v. `walkReachTable.js`).
 * Retci bez ijednog sadržaja u dosegu ne ulaze: traka duljine nula nije
 * podatak, a tablica ispod ih ionako navodi s najbližom udaljenošću.
 *
 * @param {object|null} table `reportModel.walkReachTable`
 * @param {{maxRows?: number}} [opts]
 */
export function walkReachChart(table, { maxRows = WALK_CHART_MAX_ROWS } = {}) {
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  if (columns.length === 0 || !Array.isArray(table?.rows)) return null;
  const outerKey = columns[0].key;
  const inReach = table.rows.filter((r) => (r?.counts?.[outerKey] ?? 0) > 0);
  if (inReach.length === 0) return null;

  const shown = inReach.slice(0, maxRows);
  // Najuži stupac je najtamniji, bez obzira na to koliko stupaca ima (izokrone
  // daju tri, procjena po udaljenosti dva).
  const ramp = CHART.walkReach.slice(CHART.walkReach.length - columns.length);
  const series = columns.map((c, i) => ({ key: c.key, label: c.label, color: ramp[i] }));

  const rows = shown.map((r) => {
    const values = {};
    const texts = {};
    columns.forEach((c) => {
      const n = r.counts?.[c.key] ?? 0;
      values[c.key] = n;
      texts[c.key] = String(n);
    });
    return { label: r.category, values, texts };
  });

  const total = inReach.length;
  const isIso = table.basis === 'isochrone';
  const captionParts = [
    isIso
      ? 'Tamniji dio trake je ono što je bliže: broj sadržaja do kojih se stiže za 5, 10 i 15 minuta hoda.'
      : 'Procjena po zračnoj udaljenosti — izokrone pješačenja nisu bile dostupne.',
  ];
  if (total > shown.length) {
    captionParts.push(
      `Prikazano je ${shown.length} od ${total} kategorija s najviše sadržaja; sve su u tablici.`
    );
  }

  return {
    kind: 'bars',
    layout: 'nested',
    title: isIso
      ? 'Sadržaji u pješačkom dosegu po kategorijama'
      : 'Sadržaji u blizini po kategorijama',
    series,
    // Čita se od tamnog prema svijetlom, kao traka slijeva nadesno.
    legend: [...series].reverse(),
    rows,
    max: Math.max(...rows.map((r) => r.values[outerKey]), 1),
    caption: captionParts.join(' '),
  };
}

/**
 * Sekcija 2 — vrijeme putovanja do ključnih točaka grada, auto vs. javni
 * prijevoz u istom terminu (`CONNECTION_CHART_SAMPLE`).
 *
 * `includeCar` / `includeTransit` postoje zbog konfiguracije sekcija: auto u
 * terminu dolazi iz prometnih prognoza (`traffic_forecasts`), javni prijevoz iz
 * `public_transport`. Grafikon ne smije pokazati ono što je operater ugasio.
 *
 * @param {object|null} connections `reportModel.cityConnections`
 * @param {{includeCar?: boolean, includeTransit?: boolean, sampleKey?: string}} [opts]
 */
export function cityConnectionsChart(
  connections,
  { includeCar = true, includeTransit = true, sampleKey = CONNECTION_CHART_SAMPLE } = {}
) {
  const destinations = connections?.destinations;
  if (!Array.isArray(destinations) || destinations.length === 0) return null;

  const pick = (list) => (list || []).find((t) => t?.key === sampleKey)?.minutes;
  const candidates = [
    includeCar && { key: 'car', label: 'Automobil', color: CHART.car, of: (d) => pick(d.carByTime) },
    includeTransit && { key: 'transit', label: 'Javni prijevoz', color: CHART.transit, of: (d) => pick(d.transitByTime) },
  ].filter(Boolean);
  // Serija bez ijedne vrijednosti nema mjesta u legendi.
  const live = candidates.filter((s) => destinations.some((d) => isNum(s.of(d))));
  if (live.length === 0) return null;

  const rows = destinations
    .map((d) => {
      const values = {};
      const texts = {};
      live.forEach((s) => {
        const v = s.of(d);
        values[s.key] = isNum(v) ? v : null;
        texts[s.key] = isNum(v) ? formatTravelMinutes(v) : 'nema podatka';
      });
      return { label: d.label, values, texts };
    })
    .filter((r) => live.some((s) => r.values[s.key] != null));
  if (rows.length === 0) return null;

  const sampleLabel =
    (connections.samples || []).find((s) => s.key === sampleKey)?.label || sampleKey;
  const series = live.map(({ key, label, color }) => ({ key, label, color }));

  return {
    kind: 'bars',
    layout: 'grouped',
    title: 'Vrijeme putovanja do ključnih točaka grada',
    series,
    legend: series,
    rows,
    max: Math.max(...rows.flatMap((r) => live.map((s) => r.values[s.key] ?? 0)), 1),
    caption: `Polazak: ${sampleLabel}. Ostali termini i pješačka vremena su u tablicama.`,
  };
}

const eur = (v) => `${Math.round(v).toLocaleString('hr-HR')} €/m²`;

/**
 * Sekcija 3 — gdje je središnja cijena unutar uobičajenog raspona P25–P75.
 *
 * Samo kad model nosi i sredinu i oba kvartila; bez raspona traka bi bila
 * jedna točka i rekla bi manje od broja koji već stoji u tablici.
 *
 * @param {object|null} market `reportModel.market`
 */
export function marketRangeChart(market) {
  if (!market?.hasMedian) return null;
  const mid = market.medianPricePerM2;
  const p25 = market.rangePricePerM2?.p25;
  const p75 = market.rangePricePerM2?.p75;
  if (!isNum(mid) || !isNum(p25) || !isNum(p75) || !(p75 > p25)) return null;

  // Sredina je redovito unutar raspona; prosjek (kad medijana nema) ne mora
  // biti — os se tada proširi da ga obuhvati, umjesto da ga odreže.
  const lo = Math.min(p25, mid);
  const hi = Math.max(p75, mid);
  const pad = (hi - lo) * 0.25;
  const statLabel = market.statLabel || 'medijan';
  const n = Number(market.listingCount) || 0;

  return {
    kind: 'range',
    title: 'Raspon traženih cijena (€/m²)',
    axisMin: Math.max(0, lo - pad),
    axisMax: hi + pad,
    low: { label: 'P25', value: p25, text: eur(p25) },
    mid: { label: statLabel.charAt(0).toUpperCase() + statLabel.slice(1), value: mid, text: eur(mid) },
    high: { label: 'P75', value: p75, text: eur(p75) },
    colors: { band: CHART.priceBand, mid: CHART.priceMid, track: CHART.track },
    caption:
      // „od N oglasa" — genitiv je isti za jedninu i množinu.
      `Polovica od ${n} oglasa u uzorku traži između ` +
      `${eur(p25)} i ${eur(p75)}; četvrtina traži manje, četvrtina više.`,
  };
}

/**
 * Osunčanost — sati sunca po mjesecima, za Word i PDF. Web crta isto polje
 * svojim stupcima (`components/report/SolarMonthlyBars`).
 *
 * Tekst uz traku je ISTI zapis kao u tablici koju zamjenjuje
 * (`solarMonthlyRows`), da se brojka ne razlikuje ni u decimali.
 *
 * @param {object|null} solar `reportModel.solar`
 * @param {{short?: boolean}} [opts] kratki nazivi mjeseci (I…XII)
 */
export function solarMonthlyChart(solar, { short = false } = {}) {
  const monthly = solar?.monthly;
  if (!Array.isArray(monthly) || monthly.length === 0) return null;
  const labels = solarMonthlyRows(solar, { short });
  const rows = monthly.map((m, i) => ({
    label: labels[i][0],
    values: { sun: m.sunnyHours },
    texts: { sun: `${labels[i][1]} h` },
  }));
  const series = [{ key: 'sun', label: 'Sati sunca dnevno', color: CHART.sun }];
  return {
    kind: 'bars',
    layout: 'grouped',
    title: 'Sati sunca dnevno po mjesecima',
    series,
    legend: series,
    rows,
    // `1` kao donja granica: sjeverna soba u dubokoj sjeni ima sve nule.
    max: Math.max(...monthly.map((m) => m.sunnyHours), 1),
    caption: null,
  };
}
