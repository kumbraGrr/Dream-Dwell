/**
 * Dohvat planiranih zahvata u blizini za MODEL izvještaja (`reportModel.js`).
 *
 * Odvojeno od `plannedProjects.js` namjerno: onaj modul uvoze rendereri i
 * zajedničke komponente, a oni ne smiju ni posredno vući kod koji ide na mrežu
 * (`report.purity.test.js`).
 *
 * Isti endpoint služi internom alatu (Keycloak) i kupčevoj `/analiza`
 * (kupčeva zaglavlja + propusnica). Kupcu bez plaćene sekcije backend vrati
 * 403 `section_disabled` — ovdje je to `null`, isto kao kvar: blok izostaje,
 * bez poruke koja bi kupcu rekla što postoji, a on nema.
 */

import API_BASE_URL from '../config/api';
import { apiAuthHeaders } from './apiAuth';

/**
 * @returns {Promise<Array|null>} sirovi redci (`PlannedProjectNearbyDto`) ili
 *   `null` kad dohvat nije uspio / nije dopušten.
 */
export async function fetchPlannedProjectsNear({ location, headers = null, signal } = {}) {
  const lat = Number(location?.lat);
  const lon = Number(location?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  try {
    const qs = new URLSearchParams({ latitude: String(lat), longitude: String(lon) });
    const res = await fetch(`${API_BASE_URL}/PlannedProject/near?${qs.toString()}`, {
      headers: { ...(headers ?? apiAuthHeaders()) },
      signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch (err) {
    console.warn('Planirani zahvati: dohvat nije uspio; blok izostaje', err);
    return null;
  }
}
