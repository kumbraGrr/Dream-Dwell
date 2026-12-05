/**
 * Kante po KATEGORIJI — jedno razvrstavanje sadržaja za cijeli izvještaj.
 *
 * ŠTO JE BILO KRIVO (produkcija, Vilima Korajca 37)
 * ─────────────────────────────────────────────────
 * Isti dokument je tvrdio oboje:
 *
 *   4.1  Restorani i kafići — 77 sadržaja u 15 min hoda · najbliže 24 m · 10,0
 *   1.3  Najbliži restoran / kafić — —
 *   4.4  Restorani i kafići — — / — / —
 *
 * Podaci su bili tu cijelo vrijeme. Brojka „77" dolazi iz `walkReach15`, a ona
 * razvrstava TOČKE po `categoryId` SA SAME STAVKE:
 *
 *     const cid = categoryIdOf(item);
 *     pointsByCategory.get(cid) …
 *
 * Sekcije 1.3 i 4.4 radile su suprotno: uzimale su kategoriju CIJELE GRUPE pa
 * filtrirale njezine stavke. A grupe ne nastaju po kategoriji nego po nazivu
 * sloja (`Details.getItemCategory`), pa jedna grupa nosi više kategorija.
 *
 * Na toj adresi tablica 1.4 (koja nema ograničenje broja redaka) imala je
 * TOČNO 14 redaka, dok 4.1 nabraja 25 kategorija. Najveća grupa,
 * „Dućani i komercijalni sadržaji — 268", zbroj je devet kategorija:
 *
 *     Dućani 140 + Restorani 77 + Osobne usluge 22 + Rekreacija 20
 *     + Bankomati 2 + Javne usluge 2 + Smještaj 1 + Turizam 1 + Noćni život 1
 *     = 266  (od 268)
 *
 * Naziv grupe preuzima najbliža stavka — trgovina na 9 m — pa je za esencijale
 * cijela grupa bila „trgovine", a svih 77 restorana nevidljivo.
 *
 * PRAVILO SADA
 * ────────────
 * Kategorija se čita SA STAVKE, ne iz naziva grupe. Isti postupak kojim 4.1
 * već dobiva točan rezultat, pa 1.3, 4.4 i 4.1 čitaju isti izvor i ne mogu
 * dati tri odgovora na isto pitanje.
 *
 * Stavka bez upotrebljivog `categoryId` OSTAJE u svojoj izvornoj grupi — radije
 * sadržaj razvrstan po sloju nego tiho izgubljen.
 */

import { getCategoryDisplayName } from './categoryLabel';

/** Meta kategorije iz Mape ILI običnog objekta (oba oblika kolaju kodom). */
export function categoryMetaFor(categoryMetaById, cid) {
  if (categoryMetaById == null || cid == null) return null;
  const key = Number(cid);
  if (!Number.isFinite(key)) return null;
  if (categoryMetaById instanceof Map) return categoryMetaById.get(key) ?? null;
  return categoryMetaById[key] ?? null;
}

/** `categoryId` sa stavke ili retka ocjene, kao broj — inače null. */
export function categoryIdOfItem(x) {
  const raw = x?.categoryId ?? x?.CategoryId;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Natpis retka za kantu. NE `getCategoryEntryDisplayLabel(kanta)`: taj čita
 * natpis PRVE STAVKE, a stavka nosi naziv svog sloja — pa bi kanta restorana
 * iz sloja „Dućani i komercijalni sadržaji" opet dobila ime po dućanima.
 */
export function bucketLabel(bucket) {
  return bucket?.userFriendlyName || bucket?.category || '—';
}

/**
 * Grupe po sloju → kante po kategoriji.
 *
 * @param {Array} categoryEntries grupe `{category, items}` iz izvještajnog modela
 * @param {object|Map|null} categoryMetaById meta kategorija po `Id`
 * @returns {Array<{categoryId: number|null, category: string,
 *                  userFriendlyName: string|null, items: Array}>}
 *          poredano silazno po broju stavki, kao i ulazne grupe
 */
export function bucketEntriesByCategory(categoryEntries, categoryMetaById = null) {
  const byCategory = new Map();

  const push = (key, seed, item) => {
    if (!byCategory.has(key)) byCategory.set(key, { ...seed, items: [] });
    byCategory.get(key).items.push(item);
  };

  for (const entry of categoryEntries || []) {
    const groupLabel = entry?.category ?? '—';
    for (const item of entry?.items || []) {
      /* Poligoni nisu sadržaji do kojih se hoda (planske zone, travnjaci).
         Model ih je već izbacio; ovdje stoji da modul vrijedi i sam za sebe. */
      if (item?.type === 'polygon') continue;

      const cid = categoryIdOfItem(item);
      const meta = categoryMetaFor(categoryMetaById, cid);
      if (cid == null) {
        push(`group:${groupLabel}`, { categoryId: null, category: groupLabel, userFriendlyName: null }, item);
        continue;
      }
      /* Bez mete se ime kategorije ne zna, ali ID se zna — i to je ono po čemu
         se razvrstava. Naziv tada ostaje naziv grupe, pa redak i dalje ima
         čitljiv natpis. */
      const label = meta ? getCategoryDisplayName(meta) : null;
      /* Bez mete (npr. backend nije mogao učitati kategorije pa šalje naziv
         TABLICE kao categoryName) redak ne smije glasiti „POI_fresh": prvo
         naziv kategorije sa stavke ako nije samo naziv tablice, pa naziv
         sloja iz konfiguracije, pa tek onda grupa. */
      const table = String(item?.tableName ?? '').trim();
      const itemCat = String(item?.categoryName ?? '').trim();
      const itemLayer = String(item?.userFriendlyName ?? item?.UserFriendlyName ?? '').trim();
      const fallback =
        (itemCat && itemCat !== table ? itemCat : '') || itemLayer || groupLabel;
      push(
        `cat:${cid}`,
        {
          categoryId: cid,
          category: label && label !== '—' ? label : fallback,
          userFriendlyName: label && label !== '—' ? label : null,
        },
        item
      );
    }
  }

  return [...byCategory.values()].sort((a, b) => b.items.length - a.items.length);
}
