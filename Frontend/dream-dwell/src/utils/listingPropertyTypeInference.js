/**
 * Heuristika za tip nekretnine (stan / kuća / …) iz naslova, opisa, grupe i URL-a.
 * Vraća postotak pouzdanosti (0–100) — ručno provjerite ako je nisko.
 */

const TYPES = ['stan', 'kuca', 'zemljiste', 'poslovni_prostor'];

/** @param {string} blob */
function norm(blob) {
  return (blob || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * @param {{
 *   title?: string|null,
 *   description_text?: string|null,
 *   group_title?: string|null,
 *   url?: string|null,
 *   source_site?: string|null,
 * }} listing
 */
export function inferPropertyTypeFromListing(listing) {
  const title = listing?.title || '';
  const desc = listing?.description_text || '';
  const group = listing?.group_title || '';
  const url = listing?.url || '';
  const blob = [title, desc, group, url].filter(Boolean).join('\n');
  const n = norm(blob);
  const urlN = norm(url);

  const scores = { stan: 0, kuca: 0, zemljiste: 0, poslovni_prostor: 0 };
  const reasons = [];

  const add = (type, pts, reason) => {
    scores[type] += pts;
    if (reason && !reasons.includes(reason)) reasons.push(reason);
  };

  const hint = listing?.title_property_hint;
  if (hint && TYPES.includes(hint)) {
    add(hint, 48, 'eksplicitan tip u naslovu (npr. GoHome)');
  }

  // --- Zemljište / poslovni (rijetko miješaju se sa stan/kuća) ---
  if (/\b(zemljiste|zemljis|parcela|plac|gradjevinsk|građevinsk|ornica|njiva|vinograd)\b/.test(n)) {
    add('zemljiste', 55, 'ključne riječi: zemljište/parcela/…');
  }
  if (/\b(poslovn|ured|lokal\s|trgovin|skladis|skladiš|kancelarij|office\s)/.test(n)) {
    add('poslovni_prostor', 45, 'poslovni / ured / lokal');
  }

  // --- URL (Njuškalo često ima /stanovi/ ili /kuce/) ---
  if (/\/stanovi|stanovi-oglasi|\/prodaja-stanova/i.test(urlN)) {
    add('stan', 38, 'URL: stanovi');
  }
  if (/\/kuce|kuce-oglasi|\/prodaja-kuca|\/kuca/i.test(urlN)) {
    add('kuca', 38, 'URL: kuće');
  }

  // --- Grupa liste (npr. "Stanovi · Zagreb") ---
  const gtrim = (group || '').trim();
  if (/^stanovi\b|stan\s*·|\bstanovi\s*,/i.test(gtrim)) {
    add('stan', 28, 'grupa: stanovi');
  }
  if (/^kuce\b|^kuće\b|kuc\w*\s*·/i.test(gtrim)) {
    add('kuca', 28, 'grupa: kuće');
  }

  // --- GoHome naslov često počinje s "Stan, ZAGREB" ili "Kuća, …" ---
  if (/^\s*stan\s*,/i.test(title)) add('stan', 42, 'naslov počinje sa Stan,');
  if (/^\s*kuc(a|e)\s*,/i.test(title)) add('kuca', 42, 'naslov počinje sa Kuća,');
  if (/^\s*zemljis/i.test(title)) add('zemljiste', 40, 'naslov: zemljište');

  // --- Stan ---
  if (/\bgarsonjera|garsonijera|jednosoban|jednosobni|dvosoban|dvosobni|trosoban|cetverosoban|četverosoban|petosoban\b/.test(n)) {
    add('stan', 22, 'broj soba (stan)');
  }
  if (/\b(stan|stanu|stanom|apartman|apartment)\b/.test(n)) add('stan', 18, 'riječ „stan”');
  if (/\b(novogradnja|lamela|lift|nagibni\s*lift)\b/.test(n) && !/\bku[cć]a\b/.test(n)) {
    add('stan', 12, 'novogradnja/lift (bez kuća)');
  }
  if (/\b(kat\.?\s*\d|nadstres|mansard)\b/.test(n)) add('stan', 10, 'kat / etaža');
  if (/\bpovršina\s*stana\b/i.test(blob)) add('stan', 16, 'površina stana');

  // --- Kuća ---
  if (/\bku[cć]a\b|\bkuc\w*\s+(s\s+)?dvoristem|obiteljsk\w*\s+ku[cć]|\bsamostoje[cć]\w*\b/.test(n)) {
    add('kuca', 26, 'riječ „kuća” / obiteljska');
  }
  if (/\b(dvori[sš]te|okucnic|rohbau|prefabric|prefab)\b/.test(n)) add('kuca', 14, 'dvorište / okućnica');
  if (/\b(duplex|dvojna\s+ku[cć]|polukuc|polu-kuc|vila\b|bungalov)\b/.test(n)) add('kuca', 18, 'vila/duplex/…');
  if (/\b(nkp|prizemn|katnica|etaz)\b/.test(n) && /\bku[cć]|kuc\w|obitelj/i.test(blob)) {
    add('kuca', 10, 'NKP / katnica (uz kontekst kuće)');
  }

  // Ako je eksplicitno "kuća" u naslovu ali skor stan još uvijek visok zbog "soba", pojačaj kuću
  if (/\bku[cć]a\b/i.test(title) && scores.kuca < scores.stan) {
    add('kuca', 25, 'naslov sadrži „kuća”');
  }
  if (/\bstan\b/i.test(title) && scores.stan < scores.kuca) {
    add('stan', 25, 'naslov sadrži „stan”');
  }

  const sorted = TYPES.map((t) => ({ t, s: scores[t] })).sort((a, b) => b.s - a.s);
  const winner = sorted[0];
  const runner = sorted[1];

  let type = winner.t;
  let confidence;

  if (winner.s <= 0 && runner.s <= 0) {
    type = 'stan';
    confidence = 22;
    reasons.length = 0;
    reasons.push('nema jakih signala — pretpostavljen stan');
  } else {
    const gap = winner.s - runner.s;
    confidence = Math.round(
      Math.min(96, Math.max(32, 38 + gap * 0.65 + Math.min(22, winner.s * 0.25)))
    );
  }

  return {
    propertyType: type,
    confidence,
    scores,
    reasons: reasons.slice(0, 6),
  };
}

/**
 * Nominatim: gruba pouzdanost rezultata (0–100) za prikaz korisniku.
 * @param {object} r
 */
export function nominatimMatchConfidence(r) {
  if (!r || typeof r !== 'object') return 0;
  const imp = typeof r.importance === 'number' ? r.importance : 0.22;
  let c = 18 + imp * 78;
  const typ = (r.type || '').toLowerCase();
  const cls = (r.class || '').toLowerCase();
  if (typ === 'house' || typ === 'building') c += 6;
  if (cls === 'place' && typ === 'suburb') c += 4;
  if (typ === 'administrative') c -= 4;
  if (r.addresstype === 'building' || r.addresstype === 'road') c += 5;
  return Math.max(8, Math.min(100, Math.round(c)));
}

const NOMINATIM_USER_AGENT =
  'DreamDwell/1.0 (https://github.com/dreamdwell; market price import)';

/**
 * Ukupna pouzdanost „čitanja” oglasa (cijena, m², lokacija, opis, tip, URL).
 * @param {*} listing
 * @param {{ confidence: number }} inferred iz inferPropertyTypeFromListing
 */
export function computeListingReadConfidence(listing, inferred) {
  let pts = 0;
  if (listing?.price_eur != null) pts += 24;
  else if (listing?.price_display && String(listing.price_display).trim().length > 2) pts += 18;
  if (listing?.area_m2 != null) pts += 22;
  const loc = (listing?.location || '').trim();
  if (loc.length >= 8) pts += 18;
  else if (loc.length >= 3) pts += 8;
  const desc = (listing?.description_text || '').length;
  if (desc >= 120) pts += 10;
  else if (desc >= 40) pts += 6;
  else if (desc >= 12) pts += 3;
  if (listing?.url) pts += 8;
  pts += Math.round((inferred?.confidence ?? 0) * 0.2);
  return Math.min(100, Math.round(pts));
}

/**
 * Upit za Nominatim — samo tekst iz oglasa (bez dodavanja grada na kraju).
 * @returns {string|null} null ako nema dovoljno za pretragu
 */
export function buildGeocodeQueryForListing(listing) {
  const loc = (listing?.location || '').trim();
  if (loc.length >= 4) return loc;

  const title = (listing?.title || '').trim();
  if (!title) return null;

  let t = title.replace(/\s*,\s*[\d.]+(?:\s*,\s*[\d.,]+)?\s*€.*$/i, '').trim();
  t = t.replace(/\s*,\s*[\d.,]+\s*m2\s*$/i, '').trim();
  t = t.replace(/^(Stan|Ku[ćc]a|Kuca|Zemlji[šs]te)\s*,\s*/i, '');
  t = t.replace(/\bZAGREB\b/gi, 'Zagreb');

  const parts = t
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const q = parts.join(', ');
    if (q.length >= 8) return q;
  }
  if (t.length >= 10) return t;
  if (t.length >= 4) return t;
  return null;
}

function normAddr(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Može li se ovaj Nominatim rezultat automatski prihvatiti (Grad Zagreb ili Zagrebačka županija)?
 * @param {object} result element iz /search
 * @returns {{ apply: boolean, reason: string }}
 */
export function nominatimResultInZagrebArea(result) {
  if (!result || typeof result !== 'object') {
    return { apply: false, reason: 'nema rezultata' };
  }

  const a = result.address || {};
  const cc = (a.country_code || '').toLowerCase().trim();
  if (cc && cc !== 'hr') {
    return { apply: false, reason: `država: ${cc}` };
  }

  const country = normAddr(a.country);
  if (country && !/(hrvatska|croatia)/.test(country)) {
    return { apply: false, reason: 'nije Hrvatska' };
  }

  const countyRaw = a.county || '';
  const county = normAddr(countyRaw);
  const city = normAddr(a.city || '');
  const town = normAddr(a.town || '');
  const village = normAddr(a.village || '');
  const municipality = normAddr(a.municipality || '');
  const stateDistrict = normAddr(a.state_district || '');

  const settlement = city || town || village;

  if (settlement === 'zagreb' || municipality === 'zagreb') {
    return { apply: true, reason: 'Grad Zagreb (Nominatim: naselje / općina)' };
  }

  if (
    /grad\s+zagreb|city\s+of\s+zagreb/i.test(countyRaw) ||
    /^zagreb$/i.test(countyRaw.trim())
  ) {
    return { apply: true, reason: 'Grad Zagreb (Nominatim: županija)' };
  }

  if (/zagreba(čka|cka)\s+županija/i.test(countyRaw) || /zagrebačka/i.test(countyRaw)) {
    return { apply: true, reason: 'Zagrebačka županija' };
  }
  if (/zagrebacka/.test(county) && /zupanija/.test(county)) {
    return { apply: true, reason: 'Zagrebačka županija (normalizirano)' };
  }

  if (/(^|\s)zagreb(\s|,|$)/.test(stateDistrict) && /zagreb/i.test(result.display_name || '')) {
    return { apply: true, reason: 'Zagreb (administrativna jedinica)' };
  }

  const imp = typeof result.importance === 'number' ? result.importance : 0;
  const display = normAddr(result.display_name || '');
  if (cc === 'hr' && imp >= 0.32) {
    if (/\bzagreb\b/.test(display) && !/zagreba(c|č)ka zupanija/.test(display)) {
      return { apply: true, reason: 'Zagreb (tekst rezultata, HR)' };
    }
    if (/zagreba(c|č)ka zupanija/.test(display)) {
      return { apply: true, reason: 'Zagrebačka županija (tekst rezultata)' };
    }
  }

  return { apply: false, reason: 'nije Grad Zagreb ni ZG županija u Nominatim adresi' };
}

/**
 * Prvi rezultat koji smije automatski — inače null (korisnik bira).
 * @param {object[]} results
 * @returns {{ result: object, reason: string } | null}
 */
export function pickFirstAutoApplyNominatimResult(results) {
  if (!Array.isArray(results)) return null;
  for (const r of results) {
    const { apply, reason } = nominatimResultInZagrebArea(r);
    if (apply) return { result: r, reason };
  }
  return null;
}

/**
 * @param {string} query
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<object[]>}
 */
export async function nominatimSearch(query, opts = {}) {
  const limit = opts.limit ?? 5;
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=${limit}&addressdetails=1`,
    {
      headers: {
        'Accept-Language': 'hr',
        'User-Agent': NOMINATIM_USER_AGENT,
      },
    }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}
