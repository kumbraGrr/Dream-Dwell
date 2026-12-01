/**
 * Tablica sadržaja — nađeno na produkciji (Ilica 100).
 *
 * Sedam redaka „Kulturna i povijesna mjesta — 81" jedan ispod drugoga, plus
 * „Javni prijevoz" tri puta i „Obrazovne ustanove" tri puta. Više zapisa u
 * konfiguraciji dijeli isto prikazno ime.
 *
 * Dvije stvari koje se ovdje mogu pokvariti, obje uvjerljivo:
 *   • zbrajanje umjesto brojanja različitih točaka — 7 × 81 = 567 kulturnih
 *     sadržaja u krugu od par stotina metara. Broj izgleda ozbiljno, a laž je.
 *   • gubitak točaka bez geometrije pri sažimanju.
 *
 * PROVJERENO DA PADAJU: zamjenom `keys.size` sa zbrojem duljina pada prvi test;
 * grupiranjem po `categoryId` umjesto po nazivu pada drugi.
 */

import { summarizePointGroups } from './pointGroupSummary';

const pt = (x, y) => ({ geometry: { type: 'Point', coordinates: [x, y] } });

/** Tri konfiguracije, isto prikazno ime, ISTE točke — kao na produkciji. */
const ISTE_TOCKE = [pt(458800, 5074600), pt(458810, 5074610), pt(458820, 5074620)];
/* Oblik je PREPISAN S PRODUKCIJE (`get-points`, Ilica 100): sve tri dijele
   `categoryName` i `categoryId`, a razlikuju se po `userFriendlyName`. Prva
   verzija fixturea imala je to obrnuto i time potvrđivala krivo grupiranje. */
const KULTURA = ['Koncertna dvorana', 'Muzeji i zbirke', 'Kazališta'].map((ufn) => ({
  categoryId: 1,
  categoryName: 'Kulturna i povijesna mjesta',
  userFriendlyName: ufn,
  tableName: 'Culture',
  pointGenericModel: ISTE_TOCKE,
}));

describe('isto ime, više konfiguracija', () => {
  it('daje JEDAN redak, s brojem različitih točaka', () => {
    const rows = summarizePointGroups(KULTURA);
    expect(rows).toHaveLength(1);
    // NE 9. Tri konfiguracije vraćaju iste tri točke.
    expect(rows[0]).toMatchObject({ name: 'Kulturna i povijesna mjesta', count: 3, groupCount: 3 });
  });

  it('grupira se po KATEGORIJI, ne po konfiguraciji', () => {
    /* `userFriendlyName` je ime konfiguracije („Koncertna dvorana"),
       `categoryName` ime kategorije. Grupiranje po konfiguraciji dalo bi sedam
       redaka s istih 81 sadržaja — gore nego sedam istih imena. */
    const rows = summarizePointGroups(KULTURA);
    expect(rows[0].name).toBe('Kulturna i povijesna mjesta');
    expect(rows[0].name).not.toBe('Koncertna dvorana');
  });

  it('različite točke pod istim imenom se ZBRAJAJU', () => {
    const groups = [
      { categoryName: 'Javni prijevoz', userFriendlyName: 'Stanice tramvaja', pointGenericModel: [pt(1, 1), pt(2, 2)] },
      { categoryName: 'Javni prijevoz', userFriendlyName: 'Bus stanice', pointGenericModel: [pt(3, 3)] },
    ];
    // Sažimanje ne smije sakriti stvarno različite sadržaje.
    expect(summarizePointGroups(groups)[0].count).toBe(3);
  });

  it('djelomično preklapanje broji uniju', () => {
    const groups = [
      { categoryName: 'Škole', pointGenericModel: [pt(1, 1), pt(2, 2)] },
      { categoryName: 'Škole', pointGenericModel: [pt(2, 2), pt(3, 3)] },
    ];
    expect(summarizePointGroups(groups)[0].count).toBe(3);
  });

  it('različita imena ostaju odvojena', () => {
    const rows = summarizePointGroups([
      ...KULTURA,
      { categoryName: 'Restorani i kafići', pointGenericModel: [pt(9, 9)] },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['Kulturna i povijesna mjesta', 'Restorani i kafići']);
  });
});

describe('rubovi', () => {
  it('točka bez geometrije se NE gubi', () => {
    // Radije dvaput brojana točka bez koordinata nego tiho izgubljena.
    const groups = [{ categoryName: 'X', pointGenericModel: [{}, {}, pt(1, 1)] }];
    expect(summarizePointGroups(groups)[0].count).toBe(3);
  });

  it('prazna grupa ne daje redak', () => {
    expect(summarizePointGroups([{ categoryName: 'X', pointGenericModel: [] }])).toEqual([]);
  });

  it('pada na userFriendlyName kad kategorija nema ime', () => {
    const rows = summarizePointGroups([{ userFriendlyName: 'Stare konfiguracije', pointGenericModel: [pt(1, 1)] }]);
    expect(rows[0].name).toBe('Stare konfiguracije');
  });

  it('poredak je po broju, pa po nazivu — isti ulaz daje isti ispis', () => {
    const rows = summarizePointGroups([
      { categoryName: 'B', pointGenericModel: [pt(1, 1)] },
      { categoryName: 'A', pointGenericModel: [pt(2, 2)] },
      { categoryName: 'C', pointGenericModel: [pt(3, 3), pt(4, 4)] },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['C', 'A', 'B']);
  });

  it('bez grupa ne ruši ništa', () => {
    expect(summarizePointGroups(null)).toEqual([]);
  });
});
