/**
 * Buka — JEDAN nalaz iz četiri neovisna izvora.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Buka se na kupčevoj stranici izgovarala na šest mjesta, iz četiri različita
 * skupa podataka, na četiri različite skale, i nitko ih nije usklađivao:
 *
 *   1. tablica dB              — strategijska karta buke (WMS SKB), kontinuirano
 *   2. SWOT „Prijetnje"        — rečenica izvedena iz iste karte i/ili napomene
 *   3. stručni komentar        — gledao je SAMO bodovane kategorije
 *   4. zona „Područje ugroženo bukom" — poligon iz PLANA GRADA, binarno
 *   5. napomena „Registriran povišen nivo buke" — slobodan tekst
 *   6. legenda ocjena          — obećava buku kao bodovanu kategoriju
 *
 * Posljedica je bila proturječje u prodanom dokumentu: SWOT javlja 75 dB, a
 * stručni komentar dva odlomka niže tvrdi „Analiza nije izdvojila povećane
 * okolišne rizike".
 *
 * PRAVILO: KAD SE IZVORI NE SLAŽU, TO SE PIŠE — NE BIRA
 * ────────────────────────────────────────────────────
 * Strategijska karta i planski poligon mjere različite stvari (izmjerena razina
 * naspram namjenske zone) i smiju se razilaziti. „Strateška karta: ≥ 75 dB ·
 * Planski sloj: izvan područja ugroženog bukom" je pošten nalaz. Tiho odabrati
 * jedan izvor je isti previd zbog kojeg je komentar tvrdio da rizika nema.
 *
 * Ovo je ČISTA funkcija nad podacima koje model već ima. Renderer je ispisuje,
 * ne izvodi — inače bi peti prikaz buke bio i peti izvor.
 */

import { ZAGREB_SKB_TRANSPORT_LABELS_HR } from '../components/map/MapConstants';
import { negativeCategoryIsAConcern, categoryShowsNegativeImpact } from './scoreCategoryFlags';
import { getScoreCategoryDisplayName } from './categoryLabel';

/**
 * Granične vrijednosti po pokazatelju, u dB.
 *
 * PRAG JE PO POKAZATELJU, NE JEDAN ZA SVE. Noćna granica je bitno niža od
 * dnevne: s jedinstvenim pragom od 65 lokacija s `Lnight` 60 dB — noću glasna —
 * ne bi pokrenula upozorenje, dok bi je `Lden` 65 pokrenuo.
 */
export const NOISE_LIMITS_DB = { Lday: 65, Lden: 65, Leve: 65, Lnight: 50 };

/** Naziv zone iz `ZONE_PATTERNS` koja se odnosi na buku. */
const NOISE_ZONE_LABEL = 'Područje ugroženo bukom';

const NOISE_RE = /buk|noise/i;

/**
 * Najglasniji pokazatelj koji prelazi svoj prag, ili `null`.
 *
 * Vraća se NAJVEĆI prekoračitelj, ne prvi — inače bi nalaz ovisio o redoslijedu
 * ključeva u odgovoru.
 */
function worstOverLimit(noiseRazinaDb) {
  if (!noiseRazinaDb || typeof noiseRazinaDb !== 'object') return null;
  let worst = null;
  for (const [transport, slots] of Object.entries(noiseRazinaDb)) {
    if (!slots || typeof slots !== 'object') continue;
    for (const [slot, raw] of Object.entries(slots)) {
      if (!isMeasured(raw)) continue;
      const value = Number(raw);
      const limit = NOISE_LIMITS_DB[slot];
      if (limit == null || value < limit) continue;
      if (!worst || value > worst.value) worst = { transport, slot, value };
    }
  }
  return worst;
}

/**
 * Ima li vrijednost, ili je samo `Number(null)`.
 *
 * `Number(null)` je 0, a `Number.isFinite(0)` je `true` — pa prazan sloj prođe
 * kao izmjerena tišina. Ista zamka je u ovom kodu popravljena već četiri puta
 * (`buildScoreVerdict`, `marketPrices`, `locationExpertComment`,
 * `formatCategoryCountAndNearestHr`), a ovdje sam je uspio napisati iznova i
 * uhvatio ju je vlastiti test. Zato joj sada pripada imenovana funkcija.
 */
function isMeasured(v) {
  if (v === null || v === undefined || v === '') return false;
  return Number.isFinite(Number(v));
}

/** Je li karta uopće odgovorila (ima ijednu izmjerenu brojku). */
function skbAnswered(noiseRazinaDb) {
  if (!noiseRazinaDb || typeof noiseRazinaDb !== 'object') return false;
  return Object.values(noiseRazinaDb).some(
    (slots) => slots && typeof slots === 'object'
      && Object.values(slots).some(isMeasured)
  );
}

/**
 * Razina buke kao RAZRED, ne kao decimala.
 *
 * SKB objavljuje klasificirane poligone (…, 65–69, 70–74, ≥ 75), a iz odgovora
 * se čita donja granica razreda. Ispisati „75,0 dB" znači tvrditi mjerenje na
 * desetinku koje izvor nema — zato „≥ 75 dB".
 */
export function formatNoiseClass(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return `≥ ${Math.round(n)} dB`;
}

/**
 * Jedan nalaz o buci.
 *
 * @returns {{
 *   level: 'elevated'|'normal'|'unknown',
 *   headline: string|null,
 *   sources: Array<{key:string,label:string,says:string,elevated:boolean|null}>,
 *   disagreement: boolean,
 * }}
 *  `headline` je `null` kad nijedan izvor ne prijavljuje povišenu buku — tada
 *  se ne izgovara ništa, jer „buka je normalna" nije nalaz koji ovi podaci
 *  podupiru (karta ne mjeri tišinu, nego razrede iznad praga).
 */
export function buildNoiseFinding({
  noiseSkb = null,
  locationNotes = [],
  zoneChecks = [],
  scores = [],
  categoryMetaById = null,
} = {}) {
  const sources = [];

  // ── 1. Strategijska karta buke (izmjereni razred) ──────────────────────────
  const worst = worstOverLimit(noiseSkb?.noiseRazinaDb);
  if (worst) {
    const transport = ZAGREB_SKB_TRANSPORT_LABELS_HR[worst.transport] || worst.transport;
    sources.push({
      key: 'skb',
      label: 'Strategijska karta buke',
      says: `${transport}, ${worst.slot} ${formatNoiseClass(worst.value)}`,
      elevated: true,
    });
  } else if (skbAnswered(noiseSkb?.noiseRazinaDb)) {
    sources.push({
      key: 'skb',
      label: 'Strategijska karta buke',
      says: 'nijedan pokazatelj ne prelazi granicu',
      elevated: false,
    });
  }

  // ── 2. Planski poligon „Područje ugroženo bukom" ───────────────────────────
  const zone = (zoneChecks || []).find((z) => z && z.label === NOISE_ZONE_LABEL);
  if (zone && zone.status && zone.status !== 'Nema podataka') {
    const inside = zone.status === 'Unutar zone';
    sources.push({
      key: 'zone',
      label: 'Planski sloj',
      says: inside ? 'unutar područja ugroženog bukom' : zone.status.toLowerCase(),
      elevated: inside,
    });
  }

  // ── 3. Prostorna napomena ──────────────────────────────────────────────────
  const note = (locationNotes || []).find(
    (n) => NOISE_RE.test(String(n?.displayName ?? '')) || NOISE_RE.test(String(n?.note ?? ''))
  );
  if (note) {
    sources.push({
      key: 'note',
      label: 'Prostorna napomena',
      says: String(note.note || note.displayName || '').trim() || 'upozorava na povišenu buku',
      elevated: true,
    });
  }

  // ── 4. Bodovana kategorija rizika ──────────────────────────────────────────
  /* Legenda ispod tablice ocjena kupcu obećava buku kao bodovanu kategoriju s
     obrnutom skalom. Ako takva kategorija postoji, mora i ući u nalaz — inače
     legenda opisuje nešto što se nigdje ne pojavljuje. */
  const scored = (scores || []).find(
    (s) => categoryShowsNegativeImpact(s)
      && NOISE_RE.test(String(getScoreCategoryDisplayName(s, categoryMetaById)))
  );
  if (scored) {
    const concern = negativeCategoryIsAConcern(scored);
    sources.push({
      key: 'score',
      label: getScoreCategoryDisplayName(scored, categoryMetaById),
      says: concern ? 'ocijenjeno kao povišen rizik' : 'ocjena ne pokazuje povišen rizik',
      elevated: concern,
    });
  }

  if (sources.length === 0) {
    return { level: 'unknown', headline: null, sources: [], disagreement: false };
  }

  const elevated = sources.filter((s) => s.elevated === true);
  const calm = sources.filter((s) => s.elevated === false);
  const disagreement = elevated.length > 0 && calm.length > 0;

  if (elevated.length === 0) {
    /* Svi izvori šute o povišenoj buci. To NIJE tvrdnja da je tiho — karta ne
       mjeri tišinu nego razrede iznad praga — pa nema ni rečenice. */
    return { level: 'normal', headline: null, sources, disagreement: false };
  }

  /* Rečenica nosi POKAZATELJ I VRIJEDNOST. Prije je stajalo „Povišena buka na
     lokaciji (vidi stratešku kartu buke i napomene)" — upozorenje bez podatka,
     tri retka iznad tablice punih brojki.

     Unutar rečenice natpisi idu MALIM početnim slovom („— strategijska karta
     buke: cestovni promet, …"). Velika slova su vlasniku bila ručna ispravka u
     svakom izvještaju; `sources` za tablice zadržava natpise kakvi jesu. */
  const part = (s) => `${lowerFirst(s.label)}: ${lowerFirst(s.says)}`;
  const head = elevated.map(part).join(' · ');
  const tail = disagreement
    ? ` Izvori se razilaze — ${calm.map(part).join(' · ')}.`
    : '';

  return {
    level: 'elevated',
    headline: `Povišena buka — ${head}.${tail}`,
    sources,
    disagreement,
    skb: skbOverLimit(noiseSkb?.noiseRazinaDb, worst),
  };
}

/**
 * Malo početno slovo — osim kad je riječ kratica („SKB", „GUP"): drugo slovo
 * veliko znači da to nije obična riječ na početku rečenice.
 */
function lowerFirst(text) {
  const s = String(text ?? '');
  if (s.length < 2) return s.toLocaleLowerCase('hr-HR');
  const second = s[1];
  const secondIsUpper = second !== second.toLocaleLowerCase('hr-HR');
  return secondIsUpper ? s : s[0].toLocaleLowerCase('hr-HR') + s.slice(1);
}

/** Pokazatelji dana i noći prije zbirnih — „Lday 65 dB, Lnight 55 dB" čita svatko. */
const SLOT_PRIORITY = ['Lday', 'Lnight', 'Lden', 'Leve'];

/**
 * Za nalaz s dokazom („Povišena cestovna buka — strategijska karta buke:
 * Lday 65 dB, Lnight 55 dB"): izvor s najglasnijim prekoračenjem i SVI njegovi
 * pokazatelji iznad praga. Dan i noć imaju prednost; zbirni (`Lden`, `Leve`)
 * ulaze samo kad ni dan ni noć nisu iznad praga — inače bi rečenica nabrajala
 * četiri broja za jednu tvrdnju.
 *
 * @returns {null | {transport: string, overLimit: Array<{slot: string, value: number}>}}
 */
function skbOverLimit(noiseRazinaDb, worst) {
  if (!worst) return null;
  const slots = noiseRazinaDb?.[worst.transport] || {};
  const over = SLOT_PRIORITY
    .filter((slot) => isMeasured(slots[slot]) && NOISE_LIMITS_DB[slot] != null && Number(slots[slot]) >= NOISE_LIMITS_DB[slot])
    .map((slot) => ({ slot, value: Number(slots[slot]) }));
  const dayNight = over.filter((o) => o.slot === 'Lday' || o.slot === 'Lnight');
  return { transport: worst.transport, overLimit: dayNight.length > 0 ? dayNight : over };
}
