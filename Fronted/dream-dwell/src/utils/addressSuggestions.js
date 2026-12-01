/**
 * Prijedlozi adresa za kupčeve tražilice (`/analiza`).
 *
 * ZAŠTO ZASEBNA DATOTEKA, A NE UNUTAR KOMPONENTE
 * ─────────────────────────────────────────────
 * Dohvat i prigušenje testiraju se bez DOM-a i bez lažnog sata u React
 * stablu; komponenta onda drži samo ono što se tiče tipkovnice i prikaza.
 *
 * ⚠ PRIJEDLOG NE TROŠI PLAĆENU ANALIZU. Endpoint `/customer/suggest` nema
 * `RequiresAnalysis` i ne dira kvotu — naplata je i dalje isključivo u
 * `startCustomerAnalysis`. Ako ovo ikad počne trošiti analize, kupac plaća
 * tipkanje.
 */

import API_BASE_URL from '../config/api';
import { customerHeaders } from './customerSession';

/** Ispod ovoga se ne pita poslužitelj — mora se slagati s backendom. */
export const MIN_QUERY_LENGTH = 3;

/**
 * Prigušenje tipkanja. 300 ms je otprilike razmak između znakova kod prosječnog
 * tipkanja: kraće šalje upit na svako slovo, duže se osjeti kao zastoj.
 */
export const DEBOUNCE_MS = 300;

/**
 * Normalizacija ulaza u ključ.
 *
 * Mala slova i sažeti razmaci znače da „Ilica  5" i „ilica 5" dijele i keš i
 * odgovor. Isto radi backend, pa se dva keša slažu.
 */
export function suggestionCacheKey(query) {
  return String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

/**
 * Ima li smisla uopće pitati.
 *
 * Namjerno gleda duljinu PO NORMALIZACIJI: tri razmaka nisu tri znaka.
 */
export function shouldQuery(query) {
  return suggestionCacheKey(query).length >= MIN_QUERY_LENGTH;
}

/**
 * Dohvat prijedloga. Vraća `[]` za sve što nije uspjeh — tražilica bez
 * prijedloga i dalje radi (kupac upiše adresu rukom), pa kvar vanjskog
 * geokodera ne smije izgledati kao greška stranice.
 *
 * @param {string} token kupčev token iz linka
 * @param {string} query upisani tekst
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<Array<{ label: string, lat: number, lon: number }>>}
 */
export async function fetchAddressSuggestions(token, query, opts = {}) {
  if (!token || !shouldQuery(query)) return [];

  try {
    const res = await fetch(
      `${API_BASE_URL}/customer/suggest?q=${encodeURIComponent(query.trim())}`,
      { headers: customerHeaders(token), signal: opts.signal },
    );
    if (!res.ok) return [];

    const data = await res.json();
    if (!Array.isArray(data)) return [];

    return data
      .map((d) => ({
        label: d?.label ?? d?.Label ?? '',
        lat: Number(d?.lat ?? d?.Lat),
        lon: Number(d?.lon ?? d?.Lon),
      }))
      // `Number(null)` je 0, a 0,0 je stvarna koordinata u Gvinejskom zaljevu —
      // ista zamka koju smo u ovom projektu već platili pet puta. Zato se
      // provjerava konačnost, ne istinitost.
      .filter((d) => d.label && Number.isFinite(d.lat) && Number.isFinite(d.lon));
  } catch (err) {
    // AbortError je uredan ishod: korisnik je nastavio tipkati.
    if (err?.name !== 'AbortError') {
      // eslint-disable-next-line no-console
      console.warn('Prijedlozi adresa nisu dostupni:', err?.message || err);
    }
    return [];
  }
}

/**
 * Kratica koju popis prikazuje.
 *
 * Nominatim vraća pun niz („Ilica 5, Donji grad, Zagreb, Grad Zagreb, 10000,
 * Hrvatska"). Cijeli se ne da pročitati u padajućem popisu, a rep je uvijek
 * isti — država i poštanski broj ne razlikuju dva prijedloga. Zadržavaju se
 * prva tri dijela: ulica, četvrt, grad.
 *
 * Puni niz ostaje u `title` atributu, jer je ponekad jedino po čemu se dva
 * prijedloga razlikuju.
 */
export function shortLabel(label, maxParts = 3) {
  const parts = String(label || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= maxParts) return parts.join(', ');
  return parts.slice(0, maxParts).join(', ');
}
