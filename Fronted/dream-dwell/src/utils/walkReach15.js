/**
 * Sadržaji u krugu od 15 minuta hoda — po kategoriji OCJENE.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Sekcija 4 („Zaključak") ispisivala je uz svaku ocjenu broj sadržaja iz
 * izračuna ocjene: hex ocjena broji POI-e u krugu od ~2,5 km (≈ 30 min hoda).
 * Za kupca je to napuhano — „639 dućana" ili „137 stajališta" nitko ne obilazi,
 * a ista adresa u tablici 1.x ima 149 dućana u 15 minuta hoda. Dvije brojke za
 * isti pojam u istom dokumentu čitaju se kao greška.
 *
 * Ocjena kategorije OSTAJE kakva jest (ona je izlaz algoritma i nosi ukupnu
 * „Dostupnost sadržaja"). Mijenja se samo DOKAZ uz nju: broj i najbliži
 * sadržaj unutar pješačke izokrone od 15 minuta.
 *
 * KAKO SE BROJI
 * ─────────────
 * NE BROJI SE OVDJE. Broj i najbliži sadržaj čitaju se iz retka iste
 * kategorije u `walkReachTable` — tablici koju ispisuje i 1.4. Ovdje je
 * stajao vlastiti brojač, pa je 4.1 za Vilima Korajca 37 pisala „Vrtići 7"
 * dok je 1.5 pisala 4: dva brojača, dva ulaza, dvije brojke. Redak se traži po
 * `categoryId` — stavke s karte nose isti ID kao redak ocjene.
 *
 * KAD SE NE ZNA, NE TVRDI SE
 * ──────────────────────────
 * Kategorija ocjene za koju karta nema nijednu stavku (sloj nije učitan ili se
 * ne prikazuje) nije „0 u 15 min" — to bi bila izmišljena nula. Jedina iznimka
 * je kad je i NAJBLIŽI sadržaj iz ocjene dalje od najdalje točke izokrone:
 * tada je nula dokazana geometrijom, ne pretpostavljena.
 */

import * as turf from '@turf/turf';
import { buildWalkReachTable, walkReachRowForCategory } from './walkReachTable';

export const WALK_REACH_MINUTES = 15;

/** Tekst ispod ocjena po kategorijama — isti u sva tri formata. */
export const SCORE_REACH_NOTE =
  'Broj sadržaja i najbliži sadržaj odnose se na krug od 15 minuta hoda (pješačka izokrona). ' +
  'Ocjena kategorije izračunata je nad širim područjem, pa uzima u obzir i sadržaje izvan tog kruga.';

const REACH_KEY = `min${WALK_REACH_MINUTES}`;

/** Najveća zračna udaljenost (km) od lokacije do vrha poligona izokrone. */
function maxReachKm(poly, location) {
  if (!poly || !location || location.lat == null || location.lon == null) return null;
  const origin = turf.point([Number(location.lon), Number(location.lat)]);
  let max = null;
  for (const ring of poly.geometry?.coordinates || []) {
    for (const c of ring || []) {
      if (!Array.isArray(c) || c.length < 2) continue;
      const d = turf.distance(origin, turf.point([c[0], c[1]]), { units: 'kilometers' });
      if (max == null || d > max) max = d;
    }
  }
  return max;
}

function categoryIdOf(x) {
  const raw = x?.categoryId ?? x?.CategoryId;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {object} p
 * @param {Array} p.scores retci ocjene (`categoryId`, `nearestDistanceKm`)
 * @param {Array} p.categoryEntries kante kategorija (`{category, items}`), stavke s `reprojectedX/Y` i `distance` (km)
 * @param {object|null} p.pedestrian15 turf poligon izokrone od 15 min, ili null
 * @param {{lat:number, lon:number}|null} p.location analizirana lokacija
 * @param {object|null} [p.reachTable] `walkReachTable` iz modela. Model ga
 *        UVIJEK predaje; bez njega se gradi iz istih ulaza istom funkcijom
 *        (samostalni pozivi, testovi) — nikad drugim brojačem.
 * @param {object|Map|null} [p.categoryMetaById]
 * @returns {null | {minutes:number, note:string, byCategoryId: Object<string,
 *   {measured:boolean, count:number|null, nearestKm:number|null}>}}
 *   null kad izokrone nema — rendereri tada ostaju na starom prikazu.
 */
export function buildScoreReach15({
  scores = [],
  categoryEntries = [],
  pedestrian15 = null,
  location = null,
  reachTable = null,
  categoryMetaById = null,
} = {}) {
  if (!pedestrian15) return null;

  const table = reachTable?.columns?.some((c) => c.key === REACH_KEY)
    ? reachTable
    : buildWalkReachTable({
        categoryEntries,
        categoryMetaById,
        isochroneMap: { [`pedestrian-${WALK_REACH_MINUTES}`]: pedestrian15 },
      });

  const reachKm = maxReachKm(pedestrian15, location);
  const byCategoryId = {};

  for (const s of scores || []) {
    const cid = categoryIdOf(s);
    if (cid == null) continue;
    const row = walkReachRowForCategory(table, cid);

    if (row) {
      const count = row.counts?.[REACH_KEY] ?? 0;
      byCategoryId[String(cid)] = {
        measured: true,
        count,
        nearestKm: count > 0 && row.nearestInReachM != null ? row.nearestInReachM / 1000 : null,
      };
      continue;
    }

    // Nijedna stavka na karti: nula smije samo kad ju dokazuje geometrija.
    const nkRaw = s?.nearestDistanceKm ?? s?.NearestDistanceKm;
    const nk = nkRaw === null || nkRaw === undefined || nkRaw === '' ? null : Number(nkRaw);
    if (reachKm != null && nk != null && Number.isFinite(nk) && nk > reachKm) {
      byCategoryId[String(cid)] = { measured: true, count: 0, nearestKm: null };
    } else {
      byCategoryId[String(cid)] = { measured: false, count: null, nearestKm: null };
    }
  }

  return { minutes: WALK_REACH_MINUTES, note: SCORE_REACH_NOTE, byCategoryId };
}

/** Zapis za jednu kategoriju ocjene, ili undefined. */
export function reachForScore(scoreReach, s) {
  const cid = categoryIdOf(s);
  if (!scoreReach || cid == null) return undefined;
  return scoreReach.byCategoryId?.[String(cid)];
}

/**
 * Je li točka unutar izokrone — za brojače koji nisu po kategoriji ocjene
 * (stajališta, trgovine u stručnom komentaru).
 */
export function makeInsideReach(pedestrian15) {
  if (!pedestrian15) return null;
  return (lon, lat) => {
    if (!Number.isFinite(Number(lon)) || !Number.isFinite(Number(lat))) return false;
    try {
      return turf.booleanPointInPolygon(turf.point([Number(lon), Number(lat)]), pedestrian15);
    } catch {
      return false;
    }
  };
}
