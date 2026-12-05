/**
 * Regresija: 77 restorana koje je izvještaj tvrdio da ne postoje.
 *
 * Oblik podataka je prepisan s produkcije (Ulica Vilima Korajca 37, izvještaj
 * od 22. 9. 2026.): jedan sloj „Dućani i komercijalni sadržaji" s 268 točaka,
 * a u njemu devet kategorija. Tablica 1.4 je imala TOČNO 14 redaka, dok je
 * 4.1 nabrajala 25 kategorija — jer 1.4 grupira po sloju, a 4.1 po kategoriji.
 */

import {
  bucketEntriesByCategory,
  categoryIdOfItem,
  categoryMetaFor,
} from './categoryBuckets';
import {
  computeNearestEssentials,
  computeWalkability,
  essentialMatchesEntry,
  WALKABILITY_ESSENTIALS,
} from './walkability';

const SHOPS = 2;
const FOOD = 5;
const PARKING = 9;

const meta = {
  [SHOPS]: { id: SHOPS, userFriendlyName: 'Dućani i komercijalne građevine', semanticTags: ['walkability-shops'] },
  [FOOD]: { id: FOOD, userFriendlyName: 'Restorani i kafići', semanticTags: ['amenity-food'] },
  [PARKING]: { id: PARKING, userFriendlyName: 'Parking, benzinske postaje i EV punionice', semanticTags: [] },
};

const poi = (categoryId, distanceKm, i = 0) => ({
  categoryId,
  distance: distanceKm,
  reprojectedX: 15.88 + i * 1e-4,
  reprojectedY: 45.8 + i * 1e-4,
});

/* Jedna grupa, ime po najbližoj stavci (trgovina na 9 m) — točno kako je
   `Details.getItemCategory` slaže i kako je izašlo u tablici 1.4. */
const mixedGroup = {
  category: 'Dućani i komercijalni sadržaji',
  items: [
    poi(SHOPS, 0.009, 1),
    ...Array.from({ length: 76 }, (_, i) => poi(FOOD, 0.3 + i * 0.001, i + 2)),
    poi(FOOD, 0.024, 200), // najbliži restoran — 24 m, kao u 4.1
    ...Array.from({ length: 139 }, (_, i) => poi(SHOPS, 0.05 + i * 0.001, i + 300)),
  ],
};

describe('bucketEntriesByCategory', () => {
  it('razdvaja kategorije koje dijele jedan sloj', () => {
    const buckets = bucketEntriesByCategory([mixedGroup], meta);
    const byName = Object.fromEntries(buckets.map((b) => [b.category, b]));

    expect(byName['Dućani i komercijalne građevine'].items).toHaveLength(140);
    expect(byName['Restorani i kafići'].items).toHaveLength(77);
    expect(byName['Restorani i kafići'].categoryId).toBe(FOOD);
  });

  it('stavka bez categoryId ostaje u svojoj grupi umjesto da nestane', () => {
    const buckets = bucketEntriesByCategory(
      [{ category: 'Nepoznati sloj', items: [{ distance: 0.1 }] }],
      meta
    );
    expect(buckets).toHaveLength(1);
    expect(buckets[0].categoryId).toBeNull();
    expect(buckets[0].category).toBe('Nepoznati sloj');
  });

  it('poligoni nisu sadržaji do kojih se hoda', () => {
    const buckets = bucketEntriesByCategory(
      [{ category: 'Zone', items: [{ categoryId: SHOPS, distance: 0.1, type: 'polygon' }] }],
      meta
    );
    expect(buckets).toHaveLength(0);
  });

  it('meta radi i kao Map i kao obični objekt', () => {
    const asMap = new Map(Object.entries(meta).map(([k, v]) => [Number(k), v]));
    expect(categoryMetaFor(asMap, FOOD)).toBe(meta[FOOD]);
    expect(categoryMetaFor(meta, FOOD)).toBe(meta[FOOD]);
    expect(categoryMetaFor(null, FOOD)).toBeNull();
    expect(categoryIdOfItem({ CategoryId: '5' })).toBe(5);
    expect(categoryIdOfItem({ categoryId: '' })).toBeNull();
  });
});

describe('esencijali — kvar s Korajca 37', () => {
  it('nalazi najbliži restoran iako je sloj imenovan po trgovini', () => {
    const rows = computeNearestEssentials([mixedGroup], meta);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));

    expect(byKey.food.km).toBeCloseTo(0.024, 5);
    expect(byKey.shops.km).toBeCloseTo(0.009, 5);
  });

  it('15-minutna četvrt broji restorane u istom sloju', () => {
    const res = computeWalkability([mixedGroup], {}, null, meta);
    const byKey = Object.fromEntries(res.rows.map((r) => [r.key, r]));

    expect(byKey.food.t5).toBe(true);
    expect(byKey.shops.t5).toBe(true);
  });

  it('1.3 i 4.4 ne mogu dati različit odgovor jer dijele isto podudaranje', () => {
    const nearest = computeNearestEssentials([mixedGroup], meta);
    const walk = computeWalkability([mixedGroup], {}, null, meta);

    for (const row of nearest) {
      const w = walk.rows.find((r) => r.key === row.key);
      /* Sadržaj bliži od 400 m mora biti i u 5-minutnom pragu. Obrnuto ne
         vrijedi (izokrona seže dalje od 400 m), pa se provjerava samo ovaj
         smjer — dovoljan da uhvati razilaženje kakvo je bilo u dokumentu. */
      if (row.km != null && row.km <= 0.4) expect(w.t5).toBe(true);
      if (row.km == null) expect(w.t15).toBe(false);
    }
  });
});

describe('semantičke oznake su pojačanje, ne zamjena za naziv', () => {
  it('kategorija s POGREŠNOM oznakom i dalje se prepoznaje po nazivu', () => {
    /* „Restorani i kafići" nosi `amenity-food`, ne `walkability-food`. Prije
       je uvjet `if (semTags.length > 0) return entryHasAnySemanticTag(…)`
       takvu kategoriju proglašavao dokazano-ne-hranom. */
    const food = WALKABILITY_ESSENTIALS.find((e) => e.key === 'food');
    const entry = { categoryId: FOOD, category: 'Restorani i kafići', items: [] };
    expect(essentialMatchesEntry(entry, food, meta)).toBe(true);
  });

  it('kategorija s TOČNOM oznakom se prepoznaje i bez ključne riječi u nazivu', () => {
    const shops = WALKABILITY_ESSENTIALS.find((e) => e.key === 'shops');
    const entry = { categoryId: SHOPS, category: 'Nešto sasvim deseto', items: [] };
    expect(essentialMatchesEntry(entry, shops, meta)).toBe(true);
  });

  it('parkiralište NIJE park', () => {
    /* `park` je podniz od `parking`. Bez iznimke bi javna garaža zadovoljila
       esencijal „Parkovi i zelenilo" — isti kvar koji je jednom već ubacio
       parkirališta u zelenilo tablice dostupnosti automobilom. */
    const parks = WALKABILITY_ESSENTIALS.find((e) => e.key === 'parks');
    const entry = { categoryId: PARKING, category: 'Parking, benzinske postaje i EV punionice', items: [] };
    expect(essentialMatchesEntry(entry, parks, meta)).toBe(false);

    const res = computeWalkability(
      [{ category: 'Javna garaža', items: [poi(PARKING, 0.05, 1)] }],
      {},
      null,
      meta
    );
    expect(res.rows.find((r) => r.key === 'parks').t15).toBe(false);
  });

  it('pravi park se i dalje prepoznaje', () => {
    const parks = WALKABILITY_ESSENTIALS.find((e) => e.key === 'parks');
    expect(essentialMatchesEntry({ category: 'Parkovi', items: [] }, parks, null)).toBe(true);
    expect(essentialMatchesEntry({ category: 'Šumske površine', items: [] }, parks, null)).toBe(true);
  });
});

describe('natpisi', () => {
  // eslint-disable-next-line global-require
  const { bucketLabel } = require('./categoryBuckets');
  // eslint-disable-next-line global-require
  const { locationNoteLabel, humanizeTechnicalName } = require('./categoryLabel');

  it('kanta restorana nosi ime kategorije, ne sloja', () => {
    const b = bucketEntriesByCategory([mixedGroup], meta).find((x) => x.categoryId === FOOD);
    expect(bucketLabel(b)).toBe('Restorani i kafići');
  });

  it('napomena: naziv konfiguracije sloja ima prednost pred sirovim imenom', () => {
    expect(locationNoteLabel({ userFriendlyName: 'Nestabilna područja', categoryName: 'nestabilna_podrucja_poligoni' }, null))
      .toBe('Nestabilna područja');
  });

  it('napomena: tehnički naziv se barem učini čitljivim', () => {
    expect(locationNoteLabel({ categoryName: 'kliziste_ili_odron_poligoni' }, null)).toBe('Kliziste ili odron');
    expect(humanizeTechnicalName('Administrativne jedinice')).toBe('Administrativne jedinice');
  });
});

describe('bez mete kategorija (backend nije učitao Categories)', () => {
  it('redak ne glasi po nazivu tablice i kante se ne stapaju', () => {
    const mk = (cid, layer, n) => Array.from({ length: n }, (_, i) => ({
      categoryId: cid, tableName: 'POI_fresh', categoryName: 'POI_fresh', userFriendlyName: layer, distance: 0.1 + i / 1000,
      reprojectedX: 15.88 + cid * 0.01 + i * 1e-4, reprojectedY: 45.8,
    }));
    const buckets = bucketEntriesByCategory(
      [{ category: 'POI_fresh', items: [...mk(2, 'Dućani', 5), ...mk(5, 'Restorani', 3)] }],
      {}
    );
    expect(buckets.map((b) => [b.category, b.items.length])).toEqual([['Dućani', 5], ['Restorani', 3]]);
  });
});
