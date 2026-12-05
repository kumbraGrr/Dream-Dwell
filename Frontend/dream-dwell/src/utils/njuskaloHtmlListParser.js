/**
 * Parsiranje HTML liste oglasa Njuškalo (ista logika kao backend/Scripts/njuskalo/njuskalo_list_parser.py).
 * Koristi DOMParser (bez BeautifulSoupa).
 */

const BASE = 'https://www.njuskalo.hr';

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

export function parsePriceEur(raw) {
  if (!raw) return { priceEur: null, priceDisplay: null };
  const display = raw.replace(/\u00a0/g, ' ').trim();
  let t = display.replace(/\s/g, '');
  t = t.replace(/[€EUReur]/g, '');
  t = t.replace(/\./g, '').replace(',', '.');
  const m = t.match(/[\d]+(?:\.[\d]+)?/);
  if (!m) return { priceEur: null, priceDisplay: display };
  const val = parseFloat(m[0]);
  if (Number.isNaN(val) || val < 50) return { priceEur: null, priceDisplay: display };
  return { priceEur: Math.round(val * 100) / 100, priceDisplay: display };
}

const PRICE_SELECTORS = [
  '.entity-prices strong.price',
  '.entity-prices .price-item strong',
  '.entity-prices li.price-item .price',
  '.entity-prices li.price-item strong',
  '.entity-prices .price-item .price',
  '.entity-prices .price',
  '.entity-prices strong',
  '.price-items .price',
  '.price-items strong.price',
  '.entity-price strong',
  '.entity-price .price',
];

/**
 * Cijena na listi: .entity-prices, ponekad samo u tekstu bloka (regex s €).
 * @param {Element|null} root
 */
export function extractPriceFromRoot(root) {
  if (!root) return { priceEur: null, priceDisplay: null };

  for (const sel of PRICE_SELECTORS) {
    try {
      const el = root.querySelector(sel);
      if (!el) continue;
      const raw = textContent(el);
      const p = parsePriceEur(raw);
      if (p.priceEur != null) return p;
    } catch {
      /* ignore */
    }
  }

  const pricesOnly = root.querySelector('.entity-prices');
  const blob = textContent(pricesOnly || root);
  const re = /(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*€/g;
  let m;
  let fallback = { priceEur: null, priceDisplay: null };
  while ((m = re.exec(blob)) !== null) {
    const p = parsePriceEur(m[0]);
    if (p.priceEur == null) continue;
    if (p.priceEur >= 500) return p;
    if (fallback.priceEur == null) fallback = p;
  }
  return fallback.priceEur != null ? fallback : { priceEur: null, priceDisplay: null };
}

function extractAdId(url, nameAttr) {
  if (nameAttr && /^\d+$/.test(nameAttr)) return nameAttr;
  if (url) {
    const m = url.match(/-oglas-(\d+)/);
    if (m) return m[1];
  }
  return null;
}

/** HR broj za m²: 80.28, 78,91, 184 (cijeli), 124.89 */
function normalizeHrM2(token) {
  if (!token) return null;
  const t = String(token).trim().replace(/\s/g, '');
  if (!t) return null;

  if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    return parseFloat(t.replace(/\./g, ''));
  }
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t)) {
    return parseFloat(t.replace(/\./g, '').replace(',', '.'));
  }
  if (/^\d+,\d{1,2}$/.test(t)) {
    return parseFloat(t.replace(',', '.'), 10);
  }
  if (/^\d+\.\d{1,2}$/.test(t) && !/^\d{1,3}\.\d{3}\.\d{3}/.test(t)) {
    return parseFloat(t, 10);
  }
  if (/^\d+$/.test(t)) {
    const n = parseInt(t, 10);
    return Number.isNaN(n) ? null : n;
  }
  const loose = t.match(/(\d+(?:[.,]\d+)?)/);
  if (!loose || loose[1] === t) return null;
  return normalizeHrM2(loose[1]);
}

const AREA_LABEL_RE = [
  /Stambena\s+površina:\s*([\d.,]+)\s*m/i,
  /Korisna\s+površina:\s*([\d.,]+)\s*m/i,
  /Korisna\s+površina\s+([\d.,]+)\s*m/i,
  /\bNKP\s*([\d.,]+)\s*m/i,
  /\bNKP\s+([\d.,]+)(?=\s|,|m|\)|\*|$)/i,
  /Površina:\s*([\d.,]+)\s*m/i,
  /Ukupna\s+površina:\s*([\d.,]+)\s*m/i,
  /površina\s+stana:\s*([\d.,]+)\s*m/i,
  /površina\s+ku[cć]e:\s*([\d.,]+)\s*m/i,
  /Stambena\s+površina\s+([\d.,]+)\s*m/i,
];

/**
 * Površina u m² iz opisa i/ili naslova (lista + naslov oglasa).
 * @param {string} blob
 * @returns {number|null}
 */
export function extractAreaM2FromBlob(blob) {
  if (!blob || !blob.trim()) return null;

  for (const re of AREA_LABEL_RE) {
    const m = blob.match(re);
    if (m) {
      const v = normalizeHrM2(m[1]);
      if (v != null && v >= 8 && v <= 8000) return Math.round(v * 100) / 100;
    }
  }

  const legacy = blob.match(/Stambena\s+površina:\s*([\d]+[,.]?\d*)\s*m/i);
  if (legacy) {
    const v = normalizeHrM2(legacy[1]);
    if (v != null && v >= 8 && v <= 8000) return Math.round(v * 100) / 100;
  }

  const reM2 = /([\d]{1,3}(?:[.,]\d{1,3})?)\s*m[²2]\b/gi;
  let best = null;
  let mm;
  while ((mm = reM2.exec(blob)) !== null) {
    const v = normalizeHrM2(mm[1]);
    if (v == null || v < 8 || v > 8000) continue;
    if (v >= 1900 && v <= 2100 && Number.isInteger(v)) continue;
    if (best == null) best = v;
  }
  return best != null ? Math.round(best * 100) / 100 : null;
}

function extractLocation(descText) {
  if (!descText) return null;
  const lm = descText.match(/Lokacija:\s*([^\n]+)/i);
  if (!lm) return null;
  return lm[1].trim().replace(/,$/, '').trim();
}

function areaAndLocation(descText, titleText = '') {
  const blob = [descText, titleText].filter(Boolean).join('\n');
  let areaM2 = extractAreaM2FromBlob(blob);
  const location = extractLocation(descText || '');
  return { areaM2, location };
}

function parseArticleBlock(root, priceFallbackRoot = null) {
  const titleA = root.querySelector('h3.entity-title a, h3.entity-subitem-title a');
  if (!titleA) return null;

  const title = textContent(titleA);
  const href = titleA.getAttribute('href') || titleA.getAttribute('data-href');
  const url = absUrl(href);
  const adId = extractAdId(url, titleA.getAttribute('name'));

  let { priceEur, priceDisplay } = extractPriceFromRoot(root);
  if (priceEur == null && priceFallbackRoot) {
    const fb = extractPriceFromRoot(priceFallbackRoot);
    priceEur = fb.priceEur;
    priceDisplay = fb.priceDisplay;
  }

  const desc = root.querySelector('.entity-description');
  const descText = desc ? textContent(desc) : null;
  const { areaM2, location } = areaAndLocation(descText || '', title);

  const timeEl = root.querySelector('time.date[datetime], time[datetime]');
  const publishedIso = timeEl?.getAttribute('datetime') || null;
  const publishedDisplay = timeEl ? textContent(timeEl) : null;

  const img = root.querySelector('img.entity-thumbnail-img, img.img.entity-thumbnail-img');
  let imageUrl = null;
  if (img?.getAttribute('src')) imageUrl = absUrl(img.getAttribute('src'));

  const flags = [];
  root.querySelectorAll('.entity-flag-list .entity-flag .flag').forEach((el) => {
    flags.push(textContent(el));
  });

  const features = {
    map: !!root.querySelector('.feature--Map'),
    ground_plan: !!root.querySelector('.feature--GroundPlan'),
    video: !!root.querySelector('.feature--Video'),
    private_seller: !!root.querySelector('.feature--User[title*="nije trgovac"]'),
  };

  return {
    ad_id: adId,
    title,
    url,
    price_display: priceDisplay,
    price_eur: priceEur,
    area_m2: areaM2,
    location,
    description_text: descText,
    published_iso: publishedIso,
    published_display: publishedDisplay,
    image_url: imageUrl,
    list_row_kind: null,
    group_title: null,
    flags,
    features,
  };
}

function liRowKind(classList) {
  const arr = [...classList];
  const priority = ['Regular', 'VauVau', 'FeaturedStore', 'SuperVau', 'Latest', 'Highlighted'];
  for (const p of priority) {
    if (arr.includes(`EntityList-item--${p}`)) return p;
  }
  for (const c of arr) {
    if (c.startsWith('EntityList-item--') && c !== 'EntityList-item--banner') {
      const k = c.replace('EntityList-item--', '');
      if (!/^n\d+$/.test(k)) return k;
    }
  }
  return null;
}

/**
 * @param {string} html
 * @returns {{
 *   page_title: string|null,
 *   total_ad_count: number|null,
 *   form_action: string|null,
 *   listings_count: number,
 *   listings: object[],
 * }}
 */
export function parseNjuskaloListingHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const h1 = doc.querySelector('h1.ContentHeader-title, h1');
  const pageTitle = h1 ? textContent(h1) : null;

  let totalAdCount = null;
  const countEl = doc.querySelector('strong.entities-count');
  if (countEl) {
    const m = textContent(countEl).match(/\d+/);
    if (m) totalAdCount = parseInt(m[0], 10);
  }

  const form = doc.querySelector('form#detailedSearch');
  const formAction = form?.getAttribute('action') || null;

  const listings = [];
  const seenUrls = new Set();

  doc.querySelectorAll('section.EntityList').forEach((section) => {
    const gt = section.querySelector('h2.EntityList-groupTitle');
    const groupTitle = gt ? textContent(gt) : null;

    section.querySelectorAll(':scope > ul.EntityList-items > li.EntityList-item').forEach((li) => {
      if (li.classList.contains('EntityList-item--banner')) return;

      const rowKind = liRowKind(li.classList);

      const subitems = li.querySelectorAll('li.entity-subitem');
      if (subitems.length > 0) {
        const articleParent = li.querySelector('article.entity-body');
        const priceFallback = subitems.length === 1 ? articleParent : null;
        subitems.forEach((sub) => {
          const item = parseArticleBlock(sub, priceFallback);
          if (!item || !item.url || seenUrls.has(item.url)) return;
          seenUrls.add(item.url);
          item.list_row_kind = rowKind;
          item.group_title = groupTitle;
          listings.push(item);
        });
        return;
      }

      const article = li.querySelector('article.entity-body');
      if (!article) return;
      const item = parseArticleBlock(article);
      if (!item) return;
      if (item.url && seenUrls.has(item.url)) return;
      if (item.url) seenUrls.add(item.url);
      item.list_row_kind = rowKind;
      item.group_title = groupTitle;
      listings.push(item);
    });
  });

  return {
    page_title: pageTitle,
    total_ad_count: totalAdCount,
    form_action: formAction,
    listings_count: listings.length,
    listings,
  };
}
