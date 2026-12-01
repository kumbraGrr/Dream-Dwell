import API_BASE_URL from '../config/api';

/**
 * Najbliža hitna / medicinska / sigurnosna služba po konfiguriranoj tablici.
 *
 * JEDAN DOHVAT ZA OBA PUTA
 * ────────────────────────
 * Endpoint (`POST /api/Config/closest-services`) je i internom alatu i kupcu
 * već otvoren; razlikuju se samo zaglavlja — Keycloak bearer naspram kupčeve
 * propusnice. Zato ova funkcija prima ZAGLAVLJA, a ne samo token: druga
 * funkcija za kupca značila bi dva dohvata iste liste, a dvije liste najbližih
 * bolnica za istu adresu su greška koja se primijeti tek kad netko usporedi
 * dva ekrana.
 *
 * Server računa i udaljenost (PostGIS, HTRS96) i minute hoda (`distM / 80`).
 * Ne preračunavaj ih u pregledniku — ista pretpostavka o brzini hoda već stoji
 * na tri mjesta i sva tri je čitaju odavde.
 *
 * @param {object} params
 * @param {number} params.latitude
 * @param {number} params.longitude
 * @param {number} [params.radiusMeters=5000]
 * @param {string} [params.token] Keycloak token — prečac za interni put.
 * @param {object} [params.headers] Gotova zaglavlja (kupčev put:
 *        `customerHeaders(token, analysisId)`). Ima prednost pred `token`.
 * @returns {Promise<Array|null>}
 */
export async function fetchClosestServices({
  latitude,
  longitude,
  radiusMeters = 5000,
  token = '',
  headers = null,
}) {
  /* `Number(null)` i `Number('')` su 0, a nula je konačan broj — pa je stara
     provjera propuštala poziv s koordinatom (0, 0), dakle točkom u Gvinejskom
     zaljevu. Kupcu bi ga `RequiresAnalysis` odbio kao neslaganje lokacije, a
     interno bi vratio prazno; u oba slučaja sekcija izostane bez objašnjenja.
     Ovo se stvarno događa dok geokodiranje još nije razriješilo adresu. */
  const isUsable = (v) => v != null && v !== '' && Number.isFinite(Number(v));
  if (!isUsable(latitude) || !isUsable(longitude)) {
    return null;
  }

  /* `headers` pobjeđuje nad `token` namjerno, i ne spajaju se: kupčev put NE
     SMIJE poslati Keycloak zaglavlje ni slučajno. Da se spajaju, propusnica i
     bearer išli bi zajedno i backend bi birao shemu — a onda bi kupčev ekran
     radio samo dok je netko usput prijavljen u internom alatu, što je kvar koji
     se u razvoju nikad ne vidi. */
  const requestHeaders = headers ?? {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetch(`${API_BASE_URL}/Config/closest-services`, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify({
      latitude: Number(latitude),
      longitude: Number(longitude),
      radiusMeters,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch closest services (${response.status})`);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : null;
}
