/**
 * Parsiranje HTML liste rezultata GoHome (www.gohome.hr) — ista namjena kao njuskaloHtmlListParser.
 * Struktura: div.JQResult.item[itemscope=RealEstateListing], a.JQEstateUrl, meta itemprop price, span[itemprop=name].
 */

import { parsePriceEur, extractAreaM2FromBlob } from './njuskaloHtmlListParser';

const BASE = 'https://www.gohome.hr';

function textContent(el) {
  if (!el) return '';
  return el.textContent.replace(/\s+/g, ' ').trim();
}

function absUrl(href) {
  if (!href) return null;
  const h = href.trim();
  if (h.startsWith('http')) return h;
  try {
    return new URL(h.startsWith('/') ? h : `/${h}`, BASE).href;
  } catch {
    return null;
  }
}

/** Dekodira RedirectTo.aspx?data=base64 → izvorni URL portala (Izvor). */
export function decodeGohomeRedirectToPortalUrl(href) {
  if (!href) return null;
  const m = href.match(/RedirectTo(?:Real)?\.aspx\?data=([A-Za-z0-9+/=_-]+)/i);
  if (!m) return null;
  let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (b64.length % 4)) % 4;
  b64 += '='.repeat(pad);
  try {
    const raw = atob(b64);
    const data = JSON.parse(raw);
    return data.Izvor || data.izvor || null;
  } catch {
    return null;
  }
}

/** Meta content: "449500", "173762,1" (hr decimal) */
function parseMetaPriceContent(content) {
  if (content == null || String(content).trim() === '') return null;
  let t = String(content).trim().replace(/\s/g, '');
  if (/,/.test(t) && !/\.\d{3}/.test(t)) {
    t = t.replace(',', '.');
  } else {
    t = t.replace(/\./g, '').replace(',', '.');
  }
  const n = parseFloat(t);
  if (Number.isNaN(n) || n < 100) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Naslov tipa: "Stan, ZAGREB, …" ili "Kuća, ZAGREB, …" (isti format cijena + m²).
 * Izvlači i `title_property_hint`: stan | kuca | … za UI.
 */
const GOHOME_TITLE_PREFIX =
  '(Stan|Ku[cć]a|Kuca|Zemlji[šs]te|Poslovni\\s+prostor|Poslovna\\s+zgrada)';

function parseTitlePriceArea(title) {
  if (!title) {
    return { priceEur: null, areaM2: null, district: null, title_property_hint: null };
  }

  const hintFromMatch = (m0) => {
    if (!m0) return null;
    const raw = m0.replace(/\s+/g, ' ').trim();
    const n = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (n.startsWith('stan')) return 'stan';
    if (n.startsWith('kuc')) return 'kuca';
    if (n.startsWith('zemlj')) return 'zemljiste';
    if (n.startsWith('poslov')) return 'poslovni_prostor';
    return null;
  };

  const noDistrict = title.match(
    new RegExp(
      `^${GOHOME_TITLE_PREFIX}\\s*,\\s*ZAGREB\\s*,\\s*([\\d.]+(?:,\\d+)?)\\s*€\\s*,\\s*([\\d.,]+)\\s*m2`,
      'i'
    )
  );
  if (noDistrict) {
    const priceRaw = noDistrict[2].replace(/\./g, '').replace(',', '.');
    const areaRaw = noDistrict[3].replace(/\./g, '').replace(',', '.');
    const priceEur = parseFloat(priceRaw);
    const areaM2 = parseFloat(areaRaw);
    return {
      priceEur: Number.isNaN(priceEur) ? null : Math.round(priceEur * 100) / 100,
      areaM2:
        Number.isNaN(areaM2) || areaM2 < 5 || areaM2 > 8000
          ? null
          : Math.round(areaM2 * 100) / 100,
      district: null,
      title_property_hint: hintFromMatch(noDistrict[1]),
    };
  }

  const withDistrict = title.match(
    new RegExp(
      `^${GOHOME_TITLE_PREFIX}\\s*,\\s*ZAGREB\\s*,\\s*([^,]+)\\s*,\\s*([\\d.]+(?:,\\d+)?)\\s*€\\s*,\\s*([\\d.,]+)\\s*m2`,
      'i'
    )
  );
  if (withDistrict) {
    const priceRaw = withDistrict[3].replace(/\./g, '').replace(',', '.');
    const areaRaw = withDistrict[4].replace(/\./g, '').replace(',', '.');
    const priceEur = parseFloat(priceRaw);
    const areaM2 = parseFloat(areaRaw);
    return {
      priceEur: Number.isNaN(priceEur) ? null : Math.round(priceEur * 100) / 100,
      areaM2:
        Number.isNaN(areaM2) || areaM2 < 5 || areaM2 > 8000
          ? null
          : Math.round(areaM2 * 100) / 100,
      district: withDistrict[2].trim(),
      title_property_hint: hintFromMatch(withDistrict[1]),
    };
  }

  return { priceEur: null, areaM2: null, district: null, title_property_hint: null };
}

function extractAdIdFromDataAttr(itemEl) {
  const raw = itemEl.getAttribute('data') || '';
  const m = raw.match(/id\s*:\s*['"]?([^'"},\s]+)/);
  return m ? m[1].trim() : null;
}

function parseHrDateToIso(dotted) {
  if (!dotted) return null;
  const m = dotted.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (!m) return null;
  const d = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10) - 1;
  const y = parseInt(m[3], 10);
  const dt = new Date(y, mo, d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().substring(0, 10);
}

function parseOneItem(item) {
  const linkEl =
    item.querySelector('a.JQEstateUrl.main_link[itemprop="url"]') ||
    item.querySelector('a.JQEstateUrl.main_link') ||
    item.querySelector('a.main_link[itemprop="url"]');
  if (!linkEl) return null;

  const href = linkEl.getAttribute('href') || '';
  const url = absUrl(href);
  if (!url) return null;

  const titleSpan = item.querySelector('span[itemprop="name"]');
  const title = titleSpan ? textContent(titleSpan) : textContent(linkEl);

  const metaPriceEl = item.querySelector(
    'span[itemprop="offers"] meta[itemprop="price"][content]'
  );
  let priceEur = metaPriceEl
    ? parseMetaPriceContent(metaPriceEl.getAttribute('content'))
    : null;
  let priceDisplay = null;
  if (metaPriceEl) {
    priceDisplay = metaPriceEl.getAttribute('content') || null;
  }

  const fromTitle = parseTitlePriceArea(title);
  if (priceEur == null && fromTitle.priceEur != null) priceEur = fromTitle.priceEur;
  if (priceEur != null && !priceDisplay) {
    priceDisplay = `${priceEur.toLocaleString('hr-HR')} €`;
  }

  let areaM2 = fromTitle.areaM2;
  if (areaM2 == null) {
    const blob = [title, textContent(item.querySelector('p.describe'))].filter(Boolean).join('\n');
    areaM2 = extractAreaM2FromBlob(blob);
  }

  let location = null;
  if (fromTitle.district) {
    location = `${fromTitle.district}, Zagreb`;
  }

  const descEl = item.querySelector('p.describe[itemprop="description"], p.describe');
  const descriptionText = descEl ? textContent(descEl) : null;

  const dateEl = item.querySelector('p.indexed[itemprop="datePosted"], p.indexed');
  const publishedDisplay = dateEl ? textContent(dateEl) : null;
  const publishedIso = publishedDisplay ? parseHrDateToIso(publishedDisplay) : null;

  const portalUrl = decodeGohomeRedirectToPortalUrl(href);

  const adId = extractAdIdFromDataAttr(item);

  const squareEl = item.querySelector('.average_price .square-price');
  const squareText = squareEl ? textContent(squareEl) : null;
  if (squareText) {
    const p = parsePriceEur(squareText);
    if (p.priceEur != null && priceDisplay == null) priceDisplay = squareText;
  }

  return {
    ad_id: adId,
    title,
    url,
    portal_url: portalUrl,
    price_display: priceDisplay,
    price_eur: priceEur,
    area_m2: areaM2,
    /** GoHome eksplicitni tip iz naslova (Stan/Kuća/…) kada regex matcha */
    title_property_hint: fromTitle.title_property_hint || null,
    location,
    description_text: descriptionText,
    published_iso: publishedIso,
    published_display: publishedDisplay,
    image_url: null,
    list_row_kind: null,
    group_title: null,
    flags: [],
    features: {},
    source_site: 'gohome',
  };
}

/**
 * @param {string} html
 * @returns {{
 *   page_title: string|null,
 *   total_ad_count: number|null,
 *   query_q: string|null,
 *   form_action: null,
 *   listings_count: number,
 *   listings: object[],
 * }}
 */
export function parseGohomeListingHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const h1 = doc.querySelector('.side_link h1, h1');
  const pageTitle = h1 ? textContent(h1) : doc.querySelector('title')?.textContent?.trim() || null;

  let totalAdCount = null;
  const paging = doc.querySelector('#paging p.all_number');
  if (paging) {
    const om = textContent(paging).match(/od ukupno\s+([\d\s]+)\b/i);
    if (om) {
      totalAdCount = parseInt(om[1].replace(/\s/g, ''), 10);
    }
  }
  if (totalAdCount == null) {
    const found = doc.querySelector('p.found');
    if (found) {
      const bm = textContent(found).match(/(\d[\d\s]*)\s*nekretnina/i);
      if (bm) totalAdCount = parseInt(bm[1].replace(/\s/g, ''), 10);
    }
  }

  let queryQ = null;
  const scripts = doc.querySelectorAll('script');
  for (const s of scripts) {
    const t = s.textContent || '';
    const qm = t.match(/var\s+QueryQ\s*=\s*['"]([^'"]*)['"]/);
    if (qm) {
      queryQ = qm[1];
      break;
    }
  }

  const listings = [];
  const seenUrls = new Set();

  doc.querySelectorAll('div.JQResult.item[itemscope][itemtype*="RealEstateListing"]').forEach((item) => {
    if (item.closest('.JQResult.photo_items')) return;
    const row = parseOneItem(item);
    if (!row || !row.url) return;
    if (seenUrls.has(row.url)) return;
    seenUrls.add(row.url);
    listings.push(row);
  });

  return {
    page_title: pageTitle,
    total_ad_count: totalAdCount,
    query_q: queryQ,
    form_action: null,
    listings_count: listings.length,
    listings,
  };
}
