/**
 * Grafikoni izvještaja — opis koji crtaju Word, PDF i web.
 *
 * Što se čuva:
 * 1. GRAFIKON NE IZMIŠLJA BROJKU. Tekst uz traku je isti zapis kao ćelija
 *    tablice ispod (isti brojač, isti formatter) — inače bi grafikon i tablica
 *    na istoj stranici rekli dvije stvari.
 * 2. BRAVE SEKCIJA VRIJEDE I ZA GRAFIKON. Javni prijevoz ugašen u Manageru ne
 *    smije se vratiti kroz legendu grafikona.
 * 3. BEZ PODATAKA NEMA GRAFIKONA (`null`), a ne prazan okvir s naslovom.
 */

import {
  walkReachChart,
  cityConnectionsChart,
  marketRangeChart,
  solarMonthlyChart,
  WALK_CHART_MAX_ROWS,
  CONNECTION_CHART_SAMPLE,
} from './reportCharts';
import { formatTravelMinutes } from './cityConnections';
import { solarMonthlyRows } from './solarReport';
import { CHART } from './reportTheme';

const isoTable = (rows) => ({
  basis: 'isochrone',
  reachKey: 'min15',
  columns: [
    { key: 'min15', label: '15 min' },
    { key: 'min10', label: '10 min' },
    { key: 'min5', label: '5 min' },
  ],
  rows,
  note: 'n',
});

const row = (category, c15, c10, c5) => ({
  category,
  counts: { min15: c15, min10: c10, min5: c5 },
  inReach: c15,
});

describe('walkReachChart', () => {
  it('bez tablice ili bez ičega u dosegu nema grafikona', () => {
    expect(walkReachChart(null)).toBeNull();
    expect(walkReachChart(isoTable([]))).toBeNull();
    expect(walkReachChart(isoTable([row('Dućani', 0, 0, 0)]))).toBeNull();
  });

  it('ispisuje iste brojeve kao tablica, bez redaka s nulom u dosegu', () => {
    const chart = walkReachChart(isoTable([row('Dućani', 12, 7, 2), row('Parkovi', 0, 0, 0), row('Ljekarne', 3, 1, 0)]));
    expect(chart.layout).toBe('nested');
    expect(chart.rows.map((r) => r.label)).toEqual(['Dućani', 'Ljekarne']);
    expect(chart.rows[0].texts).toEqual({ min15: '12', min10: '7', min5: '2' });
    expect(chart.max).toBe(12);
  });

  it('uži doseg je tamniji; legenda se čita od užeg prema širem', () => {
    const chart = walkReachChart(isoTable([row('Dućani', 5, 3, 1)]));
    expect(chart.series.map((s) => s.color)).toEqual(CHART.walkReach);
    expect(chart.legend.map((s) => s.key)).toEqual(['min5', 'min10', 'min15']);

    // Procjena po udaljenosti ima dva stupca — najuži i dalje dobiva najtamniju.
    const dist = walkReachChart({
      basis: 'distance',
      columns: [{ key: 'm850', label: '~10 min' }, { key: 'm400', label: '~5 min' }],
      rows: [{ category: 'Dućani', counts: { m850: 4, m400: 1 } }],
    });
    expect(dist.series.map((s) => s.color)).toEqual(CHART.walkReach.slice(1));
    expect(dist.caption).toMatch(/zračnoj udaljenosti/);
  });

  it('dugi popis skraćuje i to kaže', () => {
    const rows = Array.from({ length: 14 }, (_, i) => row(`K${i}`, 20 - i, 1, 0));
    const chart = walkReachChart(isoTable(rows));
    expect(chart.rows).toHaveLength(WALK_CHART_MAX_ROWS);
    expect(chart.caption).toMatch(/10 od 14 kategorija/);
  });
});

const connections = (destinations) => ({
  samples: [
    { key: 'weekday-08', label: 'Radni dan · 08:00 (jutarnja gužva)' },
    { key: 'weekday-12', label: 'Radni dan · 12:00 (podne)' },
  ],
  destinations,
});

const dest = (key, label, car08, tr08) => ({
  key,
  label,
  car: { km: 5, minutes: 15 },
  walk: { km: 5, minutes: 70 },
  carByTime: [{ key: 'weekday-08', minutes: car08 }, { key: 'weekday-12', minutes: 15 }],
  transitByTime: [{ key: 'weekday-08', minutes: tr08, modes: 'Tramvaj' }, { key: 'weekday-12', minutes: 40 }],
});

describe('cityConnectionsChart', () => {
  it('uspoređuje auto i javni prijevoz u ISTOM terminu', () => {
    const chart = cityConnectionsChart(connections([dest('centar', 'Centar', 22, 98)]));
    expect(CONNECTION_CHART_SAMPLE).toBe('weekday-08');
    expect(chart.rows[0].values).toEqual({ car: 22, transit: 98 });
    // Isti zapis kao tablica („1 h 38 min"), ne vlastiti.
    expect(chart.rows[0].texts.transit).toBe(formatTravelMinutes(98));
    expect(chart.caption).toMatch(/08:00/);
    expect(chart.max).toBe(98);
  });

  it('ugašen javni prijevoz ne ulazi ni u grafikon', () => {
    const chart = cityConnectionsChart(connections([dest('centar', 'Centar', 22, 30)]), { includeTransit: false });
    expect(chart.series.map((s) => s.key)).toEqual(['car']);
    expect(chart.legend.map((s) => s.key)).toEqual(['car']);
  });

  it('serija bez ijedne vrijednosti nema mjesta u legendi; smjer bez ičega ispada', () => {
    const chart = cityConnectionsChart(connections([
      dest('centar', 'Centar', 22, null),
      dest('buzin', 'Buzin', null, null),
    ]));
    expect(chart.series.map((s) => s.key)).toEqual(['car']);
    expect(chart.rows.map((r) => r.label)).toEqual(['Centar']);
  });

  it('bez ijednog podatka u terminu nema grafikona', () => {
    expect(cityConnectionsChart(null)).toBeNull();
    expect(cityConnectionsChart(connections([dest('centar', 'Centar', null, null)]))).toBeNull();
    expect(cityConnectionsChart(connections([dest('centar', 'Centar', 22, 30)]), { includeCar: false, includeTransit: false })).toBeNull();
  });
});

const market = (over = {}) => ({
  hasMedian: true,
  statLabel: 'medijan',
  medianPricePerM2: 3300,
  rangePricePerM2: { p25: 2900, p75: 3800 },
  listingCount: 42,
  ...over,
});

describe('marketRangeChart', () => {
  it('sredina i oba kvartila, os s rezervom s obje strane', () => {
    const chart = marketRangeChart(market());
    expect(chart.kind).toBe('range');
    expect(chart.low.value).toBe(2900);
    expect(chart.high.value).toBe(3800);
    expect(chart.mid.label).toBe('Medijan');
    expect(chart.axisMin).toBeLessThan(2900);
    expect(chart.axisMax).toBeGreaterThan(3800);
    expect(chart.caption).toMatch(/42 oglasa/);
  });

  it('prosjek izvan raspona proširi os umjesto da ga odreže', () => {
    const chart = marketRangeChart(market({ statLabel: 'prosjek', medianPricePerM2: 4200 }));
    expect(chart.mid.label).toBe('Prosjek');
    expect(chart.axisMax).toBeGreaterThan(4200);
  });

  it('bez raspona ili bez sredine nema grafikona', () => {
    expect(marketRangeChart(null)).toBeNull();
    expect(marketRangeChart(market({ hasMedian: false }))).toBeNull();
    expect(marketRangeChart(market({ rangePricePerM2: null }))).toBeNull();
    expect(marketRangeChart(market({ rangePricePerM2: { p25: 3000, p75: 3000 } }))).toBeNull();
    // `Number(null) === 0` je već jednom prošao kao cijena — ovdje ne smije.
    expect(marketRangeChart(market({ medianPricePerM2: null }))).toBeNull();
  });
});

describe('solarMonthlyChart', () => {
  const solar = {
    monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, sunnyHours: i === 5 ? 9.25 : 2 })),
  };

  it('isti zapis kao tablica koju zamjenjuje', () => {
    const chart = solarMonthlyChart(solar);
    const table = solarMonthlyRows(solar);
    expect(chart.rows.map((r) => r.label)).toEqual(table.map((r) => r[0]));
    expect(chart.rows.map((r) => r.texts.sun)).toEqual(table.map((r) => `${r[1]} h`));
    expect(chart.max).toBe(9.25);
  });

  it('sve nule ne dijele nulom; bez mjeseci nema grafikona', () => {
    const dark = { monthly: solar.monthly.map((m) => ({ ...m, sunnyHours: 0 })) };
    expect(solarMonthlyChart(dark).max).toBe(1);
    expect(solarMonthlyChart(null)).toBeNull();
    expect(solarMonthlyChart({ monthly: [] })).toBeNull();
  });
});
