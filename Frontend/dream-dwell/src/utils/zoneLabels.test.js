/**
 * Postotak i prosjek moraju doći iz ISTOG skupa.
 *
 * Izvještaj je pisao „top 1 % lokacija (Zagreb i okolica)", a odmah ispod
 * „usporedba nad 41.322 točaka unutar područja Grad Zagreb, prosjek 4,1/10".
 * Dvije brojke, dva različita skupa, jedna pokraj druge.
 */

import { zoneLabelFor, preferredPercentile } from './zoneLabels';

const SCORES = {
  percentileRank: 99,
  primaryZoneKey: 'city_zagreb',
  zonePercentiles: { city_zagreb: 93, county_zagrebacka: 99 },
};

describe('preferredPercentile', () => {
  test('zonski percentil ima prednost pred ukupnim', () => {
    const r = preferredPercentile(SCORES);
    expect(r.percentile).toBe(93);
    expect(r.zoneKey).toBe('city_zagreb');
    expect(r.zoneLabel).toBe('Grad Zagreb');
  });

  test('natpis zone dolazi iz konfiguracije kad je ima', () => {
    const r = preferredPercentile(SCORES, { zoneLabels: { city_zagreb: 'Zagreb (grad)' } });
    expect(r.zoneLabel).toBe('Zagreb (grad)');
  });

  /* Bez zone se vraća ukupni — ali se zona NE izmišlja, pa renderer zna da
     natpis ne smije spominjati područje. */
  test('bez zonskog percentila vrijedi ukupni, bez imena zone', () => {
    const r = preferredPercentile({ percentileRank: 99, primaryZoneKey: null });
    expect(r.percentile).toBe(99);
    expect(r.zoneKey).toBeNull();
    expect(r.zoneLabel).toBeNull();
  });

  test('zona poznata ali bez percentila → pada na ukupni', () => {
    const r = preferredPercentile({ percentileRank: 88, primaryZoneKey: 'city_zagreb', zonePercentiles: {} });
    expect(r.percentile).toBe(88);
    expect(r.zoneLabel).toBeNull();
  });

  /* Izostanak percentila nije percentil 0 — sekcija tada izostaje. */
  test('bez ijednog percentila → null', () => {
    expect(preferredPercentile({})).toBeNull();
    expect(preferredPercentile(null)).toBeNull();
  });

  /* Backend sada vraća `percentileRank: null` umjesto izmišljenih 50 %.
     `Number(null)` je 0 — bez izričite provjere to bi postalo „bolja od 0 %". */
  test('percentil null (backend bez ranga) nije 0', () => {
    expect(preferredPercentile({ percentileRank: null })).toBeNull();
    expect(
      preferredPercentile({ percentileRank: null, primaryZoneKey: 'city_zagreb', zonePercentiles: { city_zagreb: null } })
    ).toBeNull();
  });

  test('izmjerena nula ostaje nula', () => {
    expect(preferredPercentile({ percentileRank: 0 }).percentile).toBe(0);
  });
});

describe('zoneLabelFor', () => {
  test('ugrađena rezerva pokriva zagrebačke ključeve', () => {
    expect(zoneLabelFor('county_zagrebacka')).toBe('Zagrebačka županija');
  });
});
