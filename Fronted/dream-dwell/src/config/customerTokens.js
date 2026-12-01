import API_BASE_URL from './api';

/**
 * Pristupni tokeni za kupčevu stranicu (`/analiza`) — API sloj.
 *
 * Sve ide iza internog Keycloak JWT-a. Kupčeva shema ovim endpointima nikad ne
 * smije prići: token koji može izdati token može sam sebi podići prava.
 *
 * Plaintext token vraća se iz `createCustomerToken`; kasnije ponovno čitanje
 * ide preko `fetchCustomerTokenLink` i radi samo za linkove kojima je spremljen
 * šifrat (ključ konfiguriran na backendu). Za sve ostale — 404
 * `link_unavailable`.
 */

function authHeaders() {
  const token = window.keycloak?.token || '';
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE_URL}/customer-tokens${path}`, {
    headers: authHeaders(),
    ...options,
  });
  if (!res.ok) {
    // Poruka s backenda je na hrvatskom i korisnija od statusa; status ostaje
    // kao rezerva jer neki odgovori (403 iz proxyja) nemaju tijelo.
    let message = `Greška ${res.status}`;
    let detail = null;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
      // Backend uz šifru vraća i RAZLOG (koja varijabla fali). Bez njega bi
      // sučelje opet moralo pogađati što nije u redu.
      detail = body?.reason ?? body?.storedKeyId ?? null;
    } catch {
      /* odgovor bez JSON tijela */
    }
    const err = new Error(message);
    err.detail = detail;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

export const listCustomerTokens = () => request('');

export const fetchTokenDefaults = () => request('/defaults');

/**
 * @returns {Promise<{token: object, plainToken: string, url: string}>}
 *          `plainToken` i `url` postoje samo u ovom odgovoru.
 */
export const createCustomerToken = (payload) =>
  request('', {
    method: 'POST',
    // Origin se šalje da backend složi cijeli link; ovisiti o `Host` zaglavlju
    // iza dva nginxa je nepouzdano.
    body: JSON.stringify({ ...payload, baseUrl: window.location.origin }),
  });

export const updateCustomerToken = (id, payload) =>
  request(`/${id}`, { method: 'PUT', body: JSON.stringify(payload) });

export const revokeCustomerToken = (id) =>
  request(`/${id}/revoke`, { method: 'POST' });

export const resetCustomerTokenUsage = (id) =>
  request(`/${id}/reset-usage`, { method: 'POST' });

export const fetchCustomerTokenUsage = (id) => request(`/${id}/usage`);

/**
 * Ponovno prikaži link. Vraća `{ url }`, ili baca s jednim od TRI koda:
 *
 * • `cipher_not_configured` — server nema ključ. NIJEDAN link neće raditi, ni
 *   novi ni stari; rješava administrator, ne izdavanje novog tokena.
 * • `link_unavailable` — ključ postoji, ali ovaj token je izdan prije njega.
 *   Tek ovdje „izdaj novi link" ima smisla.
 * • `key_rotated` — šifrat postoji, ali ga trenutni ključ ne otključava.
 *
 * Ranije su sva tri bila jedan kôd, a poruka je tvrdila četvrti uzrok. Za
 * novoizdani link ta je poruka bila neistinita i slala čovjeka da izdaje nove
 * linkove koji opet ne rade.
 */
export const fetchCustomerTokenLink = (id) =>
  request(`/${id}/link?baseUrl=${encodeURIComponent(window.location.origin)}`);

/** Trajno briše link i (CASCADE) svu evidenciju njegovih analiza. */
export const deleteCustomerToken = (id) => request(`/${id}`, { method: 'DELETE' });

/** Ljudski opis stanja tokena; boje su u CSS-u po istom ključu. */
export const TOKEN_STATUS_LABEL = {
  active: 'Aktivan',
  revoked: 'Povučen',
  expired: 'Istekao',
  exhausted: 'Kvota potrošena',
};
