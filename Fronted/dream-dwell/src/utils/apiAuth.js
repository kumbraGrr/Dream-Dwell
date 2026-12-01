/**
 * Single source for API auth headers.
 *
 * The Keycloak instance is put on `window` during bootstrap, so callers do not
 * have to thread the token through props. Several modules used to define their
 * own private copy of this (SearchBox, detailsDocxGenerator, marketPrices) and
 * one — wmsSkbFetch — sent no headers at all, which was harmless only for as
 * long as the backend had no fallback authorization policy.
 *
 * Every request to our own API should go out with these headers.
 */
export function apiAuthHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  const token = k?.token;
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}
