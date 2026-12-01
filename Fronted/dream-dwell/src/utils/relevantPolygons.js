// Namespace import, ne default — `import turf from` na CJS paketu kroz jest
// interop ostavi `turf.point` undefined, a pomoću try/catch u udaljenosti se
// to vidjelo samo kao null („ne znam udaljenost"), ne kao greška.
import * as turf from '@turf/turf';
import { collapsePolygonInfoLayer } from './infoLayerCollapse';
import { polygonGeometryToWgs84 } from './htrs96';

/**
 * RELEVANTNOST PODLOGA — jedna definicija za kartu i izvještaj
 * ───────────────────────────────────────────────────────────
 * PLAN-analiza-v3, BLOK B: karta na `/analiza` ne smije crtati svaki poligon
 * koji `get-polygons` vrati. Referentni izvještaj jednom je stavio jednu zgradu
 * u 7 naselja i dugačak popis planskih zona — prostorno nemoguće — i time uništio
 * povjerenje u cijeli dokument. Pravila su već postojala u
 * `buildShareReportSnapshot.js`; ovdje su izvučena da ih karta i izvještaj
 * dijele, jer dvije definicije „relevantno" znače da karta i tekst govore
 * različito o istoj adresi.
 *
 * Pravila (ne izmišljaju se ovdje — prepisana su iz izvještaja):
 *  • poligon koji SADRŽI lokaciju — uvijek relevantan, sažet po vrsti sloja
 *    (naselje: točno jedno; namjena: više samo uz AllowMultipleContaining);
 *  • poligon koji je BLIŽI od `ZONE_NEARBY_MAX_KM` — kontekst (jedan najbliži
 *    po sloju, kad nijedan ne sadrži lokaciju);
 *  • sve dalje — NIJE relevantan.
 *
 * Modul je čist: bez Reacta, bez dohvata, bez stanja.
 */

/**
 * Podloga je „u blizini" samo unutar ove udaljenosti (km). Iza nje je poligon
 * negdje u području pretrage, ali bez veze s adresom.
 */
export const ZONE_NEARBY_MAX_KM = 0.5;

/**
 * Koje pravilo sažimanja vrijedi za jedan sloj poligona.
 *
 * Točka sjedi u točno JEDNOM naselju i JEDNOJ zoni po razini plana, ali tlocrt
 * zgrade smije stajati na dvije namjene površine. `AllowMultipleContaining`
 * konfiguracija je autoritativna kad je postavljena; heuristika po imenu
 * tablice samo zatvara rupu za slojeve kojima operater još nije postavio
 * zastavicu (legacy fallback — vidi AI_CONTEXT §2.1).
 */
export function resolveLayerKind(items) {
  const first = items?.[0] || {};
  const table = String(first.tableName || '').toLowerCase();

  if (/settlement|naselj|admin/.test(table)) return 'settlements';
  if (first.allowMultipleContaining === true) return 'landuse';
  if (/koristenje_povrsina|namjena|landuse|land_use/.test(table)) return 'landuse';
  return 'other';
}

/**
 * Udaljenost u km od točke do RUBA poligona (0 kad je točka unutra).
 *
 * Namjerno NE centroid: zonski su poligoni veliki i nepravilni, pa centroid
 * može biti kilometrima daleko dok rub ide uz samu česticu. Vraća null kad
 * prsten nije upotrebljiv.
 *
 * Prihvaća i goli prsten (`[[lon, lat], …]`) i objekt s `.coordinates` — prvi
 * oblik dolazi s karte, drugi iz izvještaja, a ovo mora biti jedan izračun.
 */
export function polygonDistanceKm(ringOrPolygon, lon, lat) {
  const ring = Array.isArray(ringOrPolygon) ? ringOrPolygon : ringOrPolygon?.coordinates;
  if (!Array.isArray(ring) || ring.length < 3) return null;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  try {
    const coords = ring
      .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map((c) => [c[0], c[1]]);
    if (coords.length < 3) return null;
    if (coords[0][0] !== coords[coords.length - 1][0] || coords[0][1] !== coords[coords.length - 1][1]) {
      coords.push([...coords[0]]);
    }
    const pt = turf.point([lon, lat]);
    const poly = turf.polygon([coords]);
    if (turf.booleanPointInPolygon(pt, poly)) return 0;
    return turf.pointToLineDistance(pt, turf.lineString(coords), { units: 'kilometers' });
  } catch {
    return null;
  }
}

/**
 * Planske zone koje vrijede za lokaciju — samo one koji je sadrže, sažete PO
 * TABLICI (po razini plana), jer točka sjedi u točno jednoj zoni iste razine
 * plana osim kad tlocrt stvarno premošćuje dvije (AllowMultipleContaining).
 *
 * Premješeno doslovno iz `buildShareReportSnapshot.js` da izvještaj i karta
 * sažimaju planove istim kodom.
 *
 * @param {Array} configPolygons ravniji popis poligona (oblik iz
 *        `groupItemsByCategory`) — predfiltriran ili ne; funkcija sama zadržava
 *        samo sadržavajuće.
 * @returns {Array<{name, status, tableName, overlapPercent}>}
 */
export function selectPlanZonesUnique(configPolygons) {
  const planPolygons = (configPolygons || []).filter(
    (p) =>
      p.includeInTotals !== false &&
      p.tableName &&
      (p.tableName.toLowerCase().includes('_plan') || p.tableName.toLowerCase().includes('namjena')) &&
      p.containsSearchedLocation === true &&
      p.columnValues &&
      p.columnValues.length > 0
  );

  const planByTable = planPolygons.reduce((acc, p) => {
    (acc[p.tableName] = acc[p.tableName] || []).push(p);
    return acc;
  }, {});

  const plannedZonesUnique = [];
  const seenPlan = new Set();
  Object.values(planByTable).forEach((group) => {
    const layerKind = group[0]?.allowMultipleContaining === true ? 'landuse' : 'other';
    collapsePolygonInfoLayer({ items: group, layerKind }).forEach((p) => {
      const name = p.columnValues?.[0] || p.tableName;
      const key = `${p.tableName}-${name}`;
      if (seenPlan.has(key)) return;
      seenPlan.add(key);
      plannedZonesUnique.push({
        name,
        status: 'Unutar zone',
        tableName: p.tableName,
        overlapPercent: p.overlapRatio != null ? Math.round(p.overlapRatio * 100) : null,
      });
    });
  });
  return plannedZonesUnique;
}

/** Naziv podloge koji kupac čita: vrijednost iz sloja → prijateljsko ime →
 *  kategorija → tablica. `tableName` je zadnja linija obrane, nikad prvi izbor. */
function polygonDisplayName(polygon, group) {
  const fromColumn = (polygon?.columnValues || []).find(
    (v) => v != null && String(v).trim().length > 0
  );
  if (fromColumn != null) return String(fromColumn).trim();
  return (
    group?.userFriendlyName || group?.categoryName || group?.tableName || 'Podloga'
  );
}

/**
 * IME SLOJA (npr. „Gradske četvrti"), odvojeno od imena pojedinog poligona.
 *
 * Zašto oboje: `polygonDisplayName` vraća „Črnomerec" — ime KONKRETNE zone.
 * Kupcu koji klikne na nju to ne kaže ČEGA je to zona; „Črnomerec" bez
 * „Gradske četvrti" je pola odgovora, i to je isto ono „ne znam koja je koja"
 * zbog kojeg su podloge dobile imena u legendi.
 *
 * ⚠ Kad poligon nema vlastito ime, `polygonDisplayName` PADA na isto ovo ime
 * sloja — tada su dvije vrijednosti jednake i prikaz mora izostaviti jednu,
 * inače oblačić dvaput napiše istu riječ (ista zamka koju POI-ji imaju s
 * `name || category`).
 */
function polygonLayerLabel(group) {
  return group?.userFriendlyName || group?.categoryName || group?.tableName || null;
}

/** Je li točka unutar prstena — bez turf objekata, dovoljno brzo za predfilter.
 *  Izvezeno jer ga dijeli `configPolygonsFromGroups` (po-poligonska zastavica
 *  „sadrži lokaciju" na spljoštenom putu). */
export function pointInRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    // Zagrade su obavezne, ne stilske: `a > b !== c > d` bez njih ovisi o
    // prednosti operatora, a eslint (`no-mixed-operators`) to s pravom prijavljuje.
    const intersects = ((yi > lat) !== (yj > lat))
      && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Ograničujući okvir prstena u WGS84 ili null. */
function ringBbox(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** Je li cijeli prsten sigurno dalje od `maxKm` od točke (jeftina provjera)? */
function bboxCertainlyFartherThan(bbox, lon, lat, maxKm) {
  if (!bbox) return false;
  // ~0.045° u zoni širine pokriva 0.5 km poobjema osima; grubo ali sigurno
  // (kosinus na 45.8° ≈ 0.698): dužina stupca ~78.6 km/°, dužina reda ~111 km/°.
  const dLon = (maxKm / 78.0) * 1.05;
  const dLat = (maxKm / 111.0) * 1.05;
  return (
    bbox.maxX < lon - dLon || bbox.minX > lon + dLon ||
    bbox.maxY < lat - dLat || bbox.minY > lat + dLat
  );
}

/**
 * Izbor podloga za KUPČEVU KARTU iz sirovog odgovora `get-polygons`.
 *
 * Ulaz su grupe kakve stižu s backenda (HTRS96 geometrija po poligonu); izlaz
 * su dvije razine prikaza:
 *
 *  • `containing` — poligoni koji sadrže lokaciju, sažeti po pravilima iz
 *    izvještaja (naselje jedno, namjene uz AllowMultipleContaining, planovi po
 *    tablici). To su ČINJENICE o adresi i crta se se punom težinom.
 *  • `nearby` — po najviše JEDAN najbliži poligon po sloju kad nijedan u sloju
 *    ne sadrži lokaciju, samo unutar `ZONE_NEARBY_MAX_KM`. To je KONTEKST i
 *    prikaz ga razlikuje tanjom linijom i slabijom ispunom.
 *
 * Sve ostalo (poligoni u području pretrage, a bez odnosa prema adresi) se ne
 * vraća — karta ih ne smije ni vidjeti, jer je kupac već jednom na referentnom
 * izvještaju vidio zgradu u sedam naselja.
 *
 * `includeInTotals === false` NE izbacuje sloj: to je postavka zbrajanja za
 * ocjenu, ne vidljivost na karti (isto kao informativni slojevi u izvještaju).
 *
 * @returns {{containing: Array, nearby: Array}} svaki element nosi
 *   `{ ring, name, distanceKm, color, tableName, layerKind, layerLabel }`.
 */
export function selectRelevantPolygonGroups({ polygonGroups, location, addressSettlement = null }) {
  const out = { containing: [], nearby: [] };
  if (!location || !Number.isFinite(location.lon) || !Number.isFinite(location.lat)) return out;

  const lon = Number(location.lon);
  const lat = Number(location.lat);

  const planItems = []; // sadržavajući poligoni planskih tablica — sažimaju se PO TABLICI
  const planGroupMeta = [];

  let dropped = 0;

  (polygonGroups || []).forEach((group, gi) => {
    const polygons = group?.polygonGenericModel || [];
    if (polygons.length === 0) return;

    // Kad je `onlyCountWhenContainsLocation` postavljeno, backend je već
    // zadržao samo poligone koji sadrže lokaciju — provjera po točki bi na
    // tlocrtu uz rub zgrade lažno izbacila poligon koji stvarno prekriva.
    const preFilteredToContaining = group?.onlyCountWhenContainsLocation === true;

    const records = [];
    polygons.forEach((poly) => {
      const ring = polygonGeometryToWgs84(poly?.geometry ?? poly?.Geometry);
      if (!ring) {
        dropped += 1;
        return;
      }
      const bbox = ringBbox(ring);
      // Jeftini izostanak: cijeli prsten izvan ~0.5 km okoline — ni „unutar"
      // ni „u blizini" nije moguće, a turf račun na stotinjak zona nije besplatan.
      if (bboxCertainlyFartherThan(bbox, lon, lat, ZONE_NEARBY_MAX_KM)) return;

      const contains = preFilteredToContaining || pointInRing(ring, lon, lat);
      const distanceKm = contains ? 0 : polygonDistanceKm(ring, lon, lat);
      // `containsSearchedLocation`, `distance` i `userFriendlyName` su imena
      // koja čita `collapsePolygonInfoLayer` — ista koja nosi izvještaj. Bez
      // njih bi sažimanje tiho radilo nad krivim zastavicama i vratilo sve.
      // `userFriendlyName` je IME POLIGONA (npr. „Črnomerec"), ne ime sloja:
      // po njemu se naselje sparuje s naseljem iz adrese.
      const name = polygonDisplayName(poly, group);
      records.push({
        ring,
        // Ime sloja putuje uz zapis: sažimanje bira KOJI poligon preživi, a
        // pobjednik mora znati iz kojeg je sloja došao.
        layerLabel: polygonLayerLabel(group),
        contains,
        containsSearchedLocation: contains,
        distance: distanceKm,
        distanceKm,
        name,
        userFriendlyName: name,
        columnValues: poly?.columnValues || [],
        color: typeof group?.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(group.color)
          ? group.color
          : null,
        tableName: group?.tableName || '',
        allowMultipleContaining: group?.allowMultipleContaining === true,
        categoryName: group?.categoryName || null,
        _gi: gi,
      });
    });

    if (records.length === 0) return;

    // Planske tablice ne sažimaju se po konfiguraciji nego po TABLICI (razini
    // plana) — isto pravilo kao u izvještaju. Prenese se u drugi prolaz.
    const table = String(group?.tableName || '').toLowerCase();
    if (records.some((r) => r.contains) && (table.includes('_plan') || table.includes('namjena'))) {
      records.filter((r) => r.contains).forEach((r) => planItems.push(r));
      planGroupMeta.push(group);
      return;
    }

    const layerKind = resolveLayerKind(records);
    const collapsed = collapsePolygonInfoLayer({ items: records, layerKind, addressSettlement });

    const inside = collapsed.filter((r) => r.contains);
    if (inside.length > 0) {
      inside.forEach((r) => out.containing.push({
        ring: r.ring, name: r.name, distanceKm: 0, color: r.color,
        tableName: r.tableName, layerKind, layerLabel: r.layerLabel,
      }));
      return;
    }

    // Nijedan ne sadrži — samo NAJBLIŽI unutar 0.5 km, kao kontekst.
    const nearest = collapsed[0];
    if (nearest && nearest.distanceKm != null && nearest.distanceKm <= ZONE_NEARBY_MAX_KM) {
      out.nearby.push({
        ring: nearest.ring, name: nearest.name, distanceKm: nearest.distanceKm,
        color: nearest.color, tableName: nearest.tableName, layerKind,
        layerLabel: nearest.layerLabel,
      });
    }
  });

  if (planItems.length > 0) {
    // Po tablici: ista razina plana daje jednu zonu (ili više uz preklapanje).
    const byTable = planItems.reduce((acc, r) => {
      (acc[r.tableName] = acc[r.tableName] || []).push(r);
      return acc;
    }, {});
    Object.values(byTable).forEach((tableRecords) => {
      const layerKind = tableRecords[0].allowMultipleContaining ? 'landuse' : 'other';
      collapsePolygonInfoLayer({ items: tableRecords, layerKind }).forEach((r) => {
        out.containing.push({
          ring: r.ring, name: r.name, distanceKm: 0, color: r.color,
          tableName: r.tableName, layerKind: 'plan', layerLabel: r.layerLabel,
        });
      });
    });
  }

  if (dropped > 0) {
    console.warn(`[podloge] preskočeno ${dropped} poligona bez upotrebljive geometrije`);
  }
  return out;
}

/**
 * Odnos podloge prema lokaciji, riječima — za legendu i popup.
 * „lokacija je unutar" / „120 m" (zaokruženo na 10 m).
 */
export function polygonRelationLabel(entry) {
  if (entry?.contains || entry?.distanceKm === 0) return 'lokacija je unutar';
  if (entry?.distanceKm == null) return '';
  return `${Math.max(10, Math.round((entry.distanceKm * 1000) / 10) * 10)} m`;
}
