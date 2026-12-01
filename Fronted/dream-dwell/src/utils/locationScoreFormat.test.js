/**
 * Redak ispod kartice ocjene — „N sadržaja · najbliže X".
 *
 * Povod (B3, zadaća „ponavljanje podataka"): na živoj stranici je stajalo
 * „Hitne službe · 1 sadržaj · najbliže 0 m · 5,5/10". Nula metara znači da bi
 * vatrogasni dom bio u istoj točki kao stan — vrijednost dolazi iz izostanka
 * podatka, ne iz mjerenja.
 *
 * Svaki test ovdje je dokazano padajući; način je zapisan uz test.
 */

import {
  formatNearestDistanceKm,
  formatSadrzajCountHr,
  formatCategoryCountAndNearestHr,
  hasUsableNearestDistance,
} from './locationScoreFormat';

describe('nula metara nije mjerenje', () => {
  it('„najbliže 0 m" se NE ispisuje', () => {
    /* Dokaz da pada: vrati `return `${cnt} · najbliže ${dist}`` bezuvjetno u
       `formatCategoryCountAndNearestHr` — vrati se „1 sadržaj · najbliže 0 m",
       točno onako kako je stajalo na Ilici. */
    expect(formatCategoryCountAndNearestHr(1, 0)).toBe('1 sadržaj');
    expect(formatCategoryCountAndNearestHr(1, 0)).not.toMatch(/0 m/);
  });

  it('udaljenost koja se zaokruži na 0 m je isto neupotrebljiva', () => {
    // 0,0004 km je 0 m nakon zaokruživanja — jednako besmisleno za prikaz.
    expect(hasUsableNearestDistance(0.0004)).toBe(false);
    expect(formatCategoryCountAndNearestHr(3, 0.0004)).toBe('3 sadržaja');
  });

  it('izostanak podatka ne dobiva ni crticu', () => {
    /* „1 sadržaj · najbliže —" je pitanje bez odgovora na mjestu gdje čitatelj
       očekuje brojku. Izostanak klauzule čita se kao izostanak podatka. */
    expect(formatCategoryCountAndNearestHr(1, null)).toBe('1 sadržaj');
    expect(formatCategoryCountAndNearestHr(1, undefined)).toBe('1 sadržaj');
    expect(formatCategoryCountAndNearestHr(1, 'x')).toBe('1 sadržaj');
  });

  it('kategorija bez sadržaja ne dobiva klauzulu o najbližem', () => {
    // „0 sadržaja · najbliže —" dodaje samo šum.
    expect(formatCategoryCountAndNearestHr(0, null)).toBe('0 sadržaja');
    expect(formatCategoryCountAndNearestHr(0, 0.5)).toBe('0 sadržaja');
  });

  it('STVARNA udaljenost i dalje prolazi', () => {
    // Popravak koji bi jednostavno ugasio klauzulu sakrio bi pravi podatak.
    expect(formatCategoryCountAndNearestHr(1, 0.09)).toBe('1 sadržaj · najbliže 90 m');
    expect(formatCategoryCountAndNearestHr(12, 2.5)).toBe('12 sadržaja · najbliže 2,50 km');
    expect(hasUsableNearestDistance(0.001)).toBe(true);
  });
});

describe('formatiranje ostaje kakvo je bilo', () => {
  it('metri ispod kilometra, kilometri iznad', () => {
    expect(formatNearestDistanceKm(0.09)).toBe('90 m');
    expect(formatNearestDistanceKm(1.234)).toBe('1,23 km');
    expect(formatNearestDistanceKm(12.34)).toBe('12,3 km');
    expect(formatNearestDistanceKm(null)).toBe('—');
  });

  it('hrvatska množina', () => {
    expect(formatSadrzajCountHr(1)).toBe('1 sadržaj');
    expect(formatSadrzajCountHr(2)).toBe('2 sadržaja');
    expect(formatSadrzajCountHr(11)).toBe('11 sadržaja');
    expect(formatSadrzajCountHr(-3)).toBe('0 sadržaja');
  });
});
