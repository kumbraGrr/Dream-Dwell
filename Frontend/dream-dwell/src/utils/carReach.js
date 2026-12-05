/**
 * „Dostupnost automobilom (širi kontekst)" — brojke s backenda.
 *
 * ZAŠTO NE IZ TOČAKA NA KARTI
 * ───────────────────────────
 * Karta (`get-points`) dohvaća sadržaje samo unutar 15 minuta HODA. Tablica je
 * brojala te točke unutar izokrona auta, pa su stupci 10 i 15 min uvijek bili
 * jednaki pješačkom stupcu od 15 min (Korajca 37: „Dućani 140 · 140 · 111").
 * Pravi broj zna samo server, koji broji nad izokronom auta
 * (`POST /api/Config/car-reach-counts`) i vraća samo brojeve.
 *
 * Dohvat je u MODELU (`reportModel.js`); rendereri samo prikazuju. Kad dohvat
 * padne, vrijednost je `null` i tablica izostaje — radije ništa nego stari,
 * uvjerljivo krivi brojevi.
 */

import API_BASE_URL from '../config/api';
import { apiAuthHeaders } from './apiAuth';
import { getCategoryDisplayName } from './categoryLabel';
import { categoryMetaFor } from './categoryBuckets';
import { getSemanticTagsForCategoryId } from './categorySemantics';

/** @returns {Promise<Array<{categoryId:number, min5:number|null, min10:number|null, min15:number|null}>|null>} */
export async function fetchCarReachCounts({ location, buildingGeometry = null, headers = null, signal } = {}) {
  const lat = Number(location?.lat);
  const lon = Number(location?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  try {
    const res = await fetch(`${API_BASE_URL}/Config/car-reach-counts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(headers ?? apiAuthHeaders()) },
      body: JSON.stringify({
        lat,
        lon,
        ...(buildingGeometry ? { buildingGeometry: typeof buildingGeometry === 'string' ? buildingGeometry : JSON.stringify(buildingGeometry) } : {}),
      }),
      signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;
    const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    return data
      .map((r) => ({
        categoryId: num(r?.categoryId ?? r?.CategoryId),
        min5: num(r?.min5 ?? r?.Min5),
        min10: num(r?.min10 ?? r?.Min10),
        min15: num(r?.min15 ?? r?.Min15),
      }))
      .filter((r) => r.categoryId != null);
  } catch {
    return null;
  }
}

/* Zelenilo izlazi iz tablice za auto („koliko parkova dosegnem autom" nije
   pitanje koje itko postavlja), a parkiranje u njoj ostaje. Isto pravilo koje
   je DOCX imao lokalno — sada na jednom mjestu. */
const fold = (v) => String(v || '')
  .toLocaleLowerCase('hr-HR')
  .replace(/[čć]/g, 'c').replace(/đ/g, 'd').replace(/š/g, 's').replace(/ž/g, 'z');
const GREEN_NAME = /(zelenil|travnat|trava|park|suma|sume|sumsk|green|grass|lawn)/;
const PARKING_NAME = /(parking|parkiral|garaz)/;

function isGreenCategory(categoryId, label, categoryMetaById) {
  const f = fold(label);
  if (PARKING_NAME.test(f)) return false;
  const tags = getSemanticTagsForCategoryId(categoryId, categoryMetaById);
  if (tags.includes('green') || tags.includes('walkability-parks')) return true;
  return GREEN_NAME.test(f);
}

/**
 * Retci tablice: natpis kategorije, bez zelenila, poredano po 15 min silazno.
 * @returns {Array<{categoryId:number, label:string, min5:number|null, min10:number|null, min15:number|null}>|null}
 */
export function buildCarReachRows(counts, categoryMetaById = null) {
  if (!Array.isArray(counts)) return null;
  return counts
    .map((r) => {
      const meta = categoryMetaFor(categoryMetaById, r.categoryId);
      const label = meta ? getCategoryDisplayName(meta) : null;
      return { ...r, label: label && label !== '—' ? label : null };
    })
    // Bez natpisa redak bi glasio „kategorija 12" — to ne pomaže čitatelju.
    .filter((r) => r.label && !isGreenCategory(r.categoryId, r.label, categoryMetaById))
    .filter((r) => (r.min15 ?? 0) > 0 || (r.min10 ?? 0) > 0 || (r.min5 ?? 0) > 0)
    .sort((a, b) => (b.min15 ?? 0) - (a.min15 ?? 0) || a.label.localeCompare(b.label, 'hr'));
}
