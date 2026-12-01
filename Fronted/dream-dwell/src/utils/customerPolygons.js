/**
 * Grupe iz `get-polygons` → ravan popis kakav očekuje model izvještaja.
 *
 * ZAŠTO OVO UOPĆE TREBA
 * ─────────────────────
 * `buildShareReportSnapshot` iz `configPolygons` gradi TRI stvari odjednom:
 * teritorijalnu pripadnost (`zoneChecks`), seizmički intenzitet
 * (`extractEarthquakeIntensity`) i planirane zone (`selectPlanZonesUnique`).
 * Kupčeva stranica mu je do sada slala prazan niz — pa su sve tri sekcije bile
 * prazne, iako je ista stranica te iste poligone već dohvatila i već ih crtala
 * na karti. Podatak je bio na ekranu; tekstu se nije prosljeđivao.
 *
 * Model očekuje RAVAN popis (jedan zapis po poligonu, s poljima grupe
 * prepisanim na svaki), a `get-polygons` vraća GRUPE. Prijevod je ovdje.
 *
 * OBLIK JE PREPISAN IZ `SearchBox.js`, NE IZMIŠLJEN
 * ────────────────────────────────────────────────
 * Interni alat radi isti prijevod (`SearchBox.fetchPolygons`) i iz njega nastaje
 * `configPolygons` koji vidi prodani izvještaj. Da su ovdje imena polja i
 * zadane vrijednosti makar malo drukčiji, ista adresa bi u dokumentu i na
 * `/analiza` pripadala različitim zonama — a to je greška koju nitko ne primijeti
 * dok ne usporedi dva ekrana.
 *
 * Namjerno se NE prenosi geometrija. Model iz ovih zapisa čita samo pripadnost
 * i nazive; karta poligone dobiva svojim putem (`relevantPolygons`), pa bi
 * kopija prstenova bila samo trošak memorije na mobitelu.
 */

import { locationNoteLabel } from './categoryLabel';
import { polygonGeometryToWgs84 } from './htrs96';
import { haversineKm } from './geoDistance';

/**
 * @param {Array} groups odgovor `get-polygons` (grupe po konfiguraciji)
 * @returns {Array} ravan popis zapisa s poljima grupe prepisanim na svaki poligon
 */
export function flattenPolygonGroups(groups) {
  const out = [];

  for (const g of groups || []) {
    const base = {
      tableName: g?.tableName,
      columnNames: g?.columnNames,
      columnDisplayNames: g?.columnDisplayNames ?? g?.columnNames,
      categoryId: g?.categoryId,
      categoryName: g?.categoryName,
      userFriendlyName: g?.userFriendlyName ?? g?.UserFriendlyName,
      color: g?.color,
      coveragePercent: g?.coveragePercent,
      analysisRadiusMeters: g?.analysisRadiusMeters,
      onlyCountWhenContainsLocation: g?.onlyCountWhenContainsLocation === true,
      includeInTotals: g?.includeInTotals !== false,
      isInformationOnly: g?.isInformationOnly === true,
      containsSearchedLocation: g?.containsSearchedLocation === true,
      // Zašto ovo polje uopće postoji: zgrada koja stvarno leži preko dvije
      // namjenske zone mora zadržati obje. Bez njega ih `collapsePolygonInfoLayer`
      // sažme u jednu i izvještaj tvrdi pripadnost koja nije potpuna.
      allowMultipleContaining: g?.allowMultipleContaining === true,
      locationNote: g?.locationNote || null,
      showToClient: g?.showToClient !== false,
    };

    const polygons = Array.isArray(g?.polygonGenericModel) ? g.polygonGenericModel : [];

    /* Grupa bez ijednog poligona nije nužno prazna vijest: ako nosi napomenu
       („lokacija NIJE u zoni poplave"), ta napomena je nalaz. Isto radi i
       `SearchBox` — zapis se zadrži, samo bez geometrije. */
    if (polygons.length === 0) {
      if (base.locationNote) out.push({ ...base, polygonId: null, columnValues: [], noteOnly: true });
      continue;
    }

    for (const p of polygons) {
      out.push({
        ...base,
        polygonId: p?.id ?? null,
        type: p?.type || 'polygon',
        columnValues: p?.columnValues ?? [],
        overlapRatio: p?.overlapRatio ?? null,
      });
    }
  }

  return out;
}

/**
 * Napomene po sloju → oblik koji model očekuje pod `locationNotesByEntity`.
 *
 * Napomene su tekst koji je operater RUČNO napisao za slučaj „lokacija je
 * unutar ove zone" (`NoteWhenContainsLocation` u konfiguraciji). To je jedini
 * dio izvještaja koji nije izračunat nego napisan, i do sada se na kupčevoj
 * stranici bacao.
 *
 * OBLIK I PRAVILA SU PREPISANI IZ `Details.js` (`locationNotesByEntity`),
 * uključujući i `key`. `key` NIJE ukras: `SharedReportView` po njemu izbacuje
 * napomene sloja naselja (`settlements-…`), koje su za čitatelja šum. Da ga
 * ovdje nema ili da je drukčije složen, kupcu bi u izvještaju osvanuo redak
 * „Lokacija pripada naselju …" kojeg u prodanom dokumentu nema.
 *
 * Ulaz su i točke i poligoni: `get-points` i `get-polygons` oba vraćaju
 * `locationNote` po grupi, a model ih ne razlikuje.
 *
 * @param {object|null} categoryMetaById meta iz `categoryMetaFromGroups`
 * @param {...Array} groupLists grupe iz `get-points` i/ili `get-polygons`
 */
export function locationNotesFromGroups(categoryMetaById, ...groupLists) {
  const out = [];
  const seen = new Set();

  for (const groups of groupLists) {
    for (const g of groups || []) {
      // Isto pravilo kao interni put: sloj izvan zbroja se preskače, osim ako
      // je izričito informativan — informativni sloj i postoji zbog napomene.
      const infoOnly = g?.isInformationOnly === true || g?.IsInformationOnly === true;
      if (g?.includeInTotals === false && !infoOnly) continue;
      if (!g?.locationNote) continue;

      const tableName = g.tableName || 'Nepoznato';
      const categoryName = g.categoryName || 'Ostalo';
      const key = `${tableName}-${categoryName}-${g.locationNote}`;
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        key,
        displayName: locationNoteLabel(g, categoryMetaById),
        note: g.locationNote,
      });
    }
  }

  return out;
}

/**
 * Poligoni kao stavke kategorija — ulaz u „Informativni slojevi" (1.7).
 *
 * ZAŠTO OVO NE IDE KROZ `flattenPolygonGroups`
 * ───────────────────────────────────────────
 * `flattenPolygonGroups` namjerno baca geometriju: modelu za pripadnost i
 * pokrivenost prstenovi ne trebaju. Informativni slojevi su drugi posao —
 * `buildInformationLayers` sortira stavke po udaljenosti, a udaljenost bez
 * geometrije ne postoji. Zato zaseban prolaz koji prsten koristi i odmah ga
 * odbaci: u stavci ostane samo težište i udaljenost, ne stotine vrhova.
 *
 * UDALJENOST JE OD TEŽIŠTA, KAO I NA INTERNOM PUTU
 * ───────────────────────────────────────────────
 * `Details.groupItemsByCategory` računa je od prosjeka vrhova prstena, ne od
 * ruba. To NIJE isto što radi `polygonDistanceKm` (udaljenost do ruba, 0 unutar)
 * koji rabi karta — i namjerno se ne miješa: karta odgovara na „je li ovo blizu
 * mene", a ovaj poredak na „koji fragment sloja je najreprezentativniji".
 * Preslikano je ono što radi interni put, jer isti sloj mora imati isti
 * redoslijed na oba ekrana.
 *
 * @param {Array} groups grupe iz `get-polygons`
 * @param {{lat:number, lon:number}|null} location analizirana lokacija
 * @returns {Record<string, Array>} kategorija → stavke, spremno za spajanje s
 *          `groupItemsFromPoints`
 */
export function polygonCategoryItems(groups, location) {
  const byCategory = {};

  for (const g of groups || []) {
    // Bez imena kategorije stavka nema kamo — isto pravilo kao kod točaka.
    const category = g?.categoryName || g?.tableName;
    if (!category) continue;

    const base = {
      tableName: g.tableName,
      categoryId: g.categoryId,
      categoryName: g.categoryName,
      userFriendlyName: g.userFriendlyName,
      columnNames: g.columnNames,
      columnDisplayNames: g.columnDisplayNames ?? g.columnNames,
      isInformationOnly: g.isInformationOnly === true,
      includeInTotals: g.includeInTotals !== false,
      containsSearchedLocation: g.containsSearchedLocation === true,
      locationNote: g.locationNote || null,
      allowMultipleContaining: g.allowMultipleContaining === true,
    };

    for (const p of g.polygonGenericModel || []) {
      const ring = polygonGeometryToWgs84(p?.geometry);
      // Poligon bez upotrebljivog prstena preskačemo: ne zna se ni gdje je ni
      // koliko je daleko, a redak „—" u informativnom sloju ne govori ništa.
      if (!ring || ring.length < 3) continue;

      let sumLon = 0;
      let sumLat = 0;
      for (const [lon, lat] of ring) {
        sumLon += lon;
        sumLat += lat;
      }
      const centerLon = sumLon / ring.length;
      const centerLat = sumLat / ring.length;

      const distance = location && location.lat != null && location.lon != null
        ? haversineKm(location.lat, location.lon, centerLat, centerLon)
        : 0;

      (byCategory[category] = byCategory[category] || []).push({
        ...base,
        type: 'polygon',
        polygonId: p?.id ?? null,
        columnValues: p?.columnValues ?? [],
        overlapRatio: p?.overlapRatio ?? null,
        distance,
        reprojectedX: centerLon,
        reprojectedY: centerLat,
      });
    }
  }

  /* Poredak unutar kategorije je po udaljenosti — isto kao interni put, koji
     na kraju označi najbližu stavku. Bez toga bi isti sloj na dva ekrana
     nabrajao fragmente drukčijim redom. */
  for (const items of Object.values(byCategory)) {
    items.sort((a, b) => a.distance - b.distance);
    items.forEach((item, i) => { item.isClosest = i === 0; });
  }

  return byCategory;
}
