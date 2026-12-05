/**
 * Shared education bucketing for every report generator (DOCX, PDF, web
 * snapshot).
 *
 * Why this module exists
 * ----------------------
 * The web report used to emit a single bucket taken straight from the DB
 * category name:
 *
 *     education.summary = [{ category: "Osnovna škola", count: 48 }]
 *
 * and that one bucket contained "KUĆICA" and two "VRAPČE" entries — kindergartens
 * filed as primary schools — while secondary schools had no bucket at all
 * because none existed in the category mapping. Meanwhile DOCX had already
 * solved this with `classifyEduItem`. Having the logic in one place is what
 * stops the three generators from drifting apart again.
 *
 * Classification precedence (see educationClassifier.js for the full spec):
 *   1. DB table name — authoritative. `Kindergarden` → kindergarten, always.
 *   2. Category semantic tags (education-kindergarten, education-primary, …).
 *   3. Keyword match over the name/column blob.
 *   4. Otherwise: "Ostale obrazovne ustanove" — never silently dropped, and
 *      never guessed into one of the four real levels.
 */

import { EDUCATION_SUBTYPES } from './categoryKeywordMatch';
import { hrQuotes } from './hrFormat';
import { entryHasAnySemanticTag } from './categorySemantics';
import { classifyEduItem } from './educationClassifier';
import { getConfigurableColumnPairs } from './configurableColumns';

/**
 * Fallback reporting radius — used ONLY when the 15-minute pedestrian
 * isochrone is unavailable.
 *
 * The section used to cut at 500 m while every other part of the report worked
 * with the 15-minute walk (`NEARBY_RADIUS_KM`, `walkReach15`). One document
 * then said "0 kindergartens" and, three pages later, "kindergartens and
 * schools mostly within walking distance" — both true of their own radius, and
 * together nonsense. Reach now comes from the same isochrone as everything
 * else; this constant only survives for the case where the map never produced
 * one, and the heading then says "u krugu od 500 m" so the reader knows which
 * measure produced the number.
 */
export const EDU_RADIUS_KM = 0.5;

/** Pedestrian reach used for the section, in minutes. Matches `walkReach15`. */
export const EDU_REACH_MINUTES = 15;

/** Croatian display labels per subtype key. */
export const EDU_SUBTYPE_LABEL_HR = {
  kindergarten: 'Vrtići',
  primary: 'Osnovne škole',
  secondary: 'Srednje škole',
  tertiary: 'Fakulteti i visoka učilišta',
};

export const EDU_UNCLASSIFIED_LABEL_HR = 'Ostale obrazovne ustanove';

/**
 * Jednina i genitiv razine — za rečenicu nalaza („Srednja škola je na rubu
 * dosega …, a fakulteta u pješačkom dosegu nema"). Razine su zatvoren popis
 * (`EDUCATION_SUBTYPES`), pa i njihovi oblici žive ovdje, uz natpise.
 */
export const EDU_SUBTYPE_FORMS_HR = {
  kindergarten: { singular: 'Vrtić', genitive: 'vrtića' },
  primary: { singular: 'Osnovna škola', genitive: 'osnovne škole' },
  secondary: { singular: 'Srednja škola', genitive: 'srednje škole' },
  tertiary: { singular: 'Fakultet', genitive: 'fakulteta' },
};

/**
 * Institution names arrive from the DB in CAPS ("OSNOVNA ŠKOLA STENJEVEC"),
 * which reads like a database dump in a document handed to a buyer. Lowercase
 * the shouting but leave mixed-case names and short acronyms alone.
 */
export function toTitleCaseHr(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const letters = s.replace(/[^A-Za-zČĆĐŠŽčćđšž]/g, '');
  if (!letters) return s;
  const isAllCaps = letters === letters.toUpperCase();
  if (!isAllCaps || letters.length <= 3) return s;

  // Words that stay lowercase inside a name (but not as the first word).
  // Croatian orthography capitalises only the first word of an institution
  // name, so "OSNOVNA ŠKOLA STENJEVEC" is "Osnovna škola Stenjevec" — not
  // "Osnovna Škola Stenjevec". Conjunctions and the institution-type nouns
  // both belong here.
  const MINOR = new Set([
    'i', 'u', 'na', 'za', 'od', 'do', 'te', 'ili', 'a',
    'škola', 'škole', 'školu',
    'vrtić', 'vrtića', 'vrtiću',
    'gimnazija', 'gimnazije',
    'fakultet', 'fakulteta',
    'učilište', 'učilišta',
    'centar', 'centra',
    'dom', 'doma',
  ]);
  return s
    .toLocaleLowerCase('hr-HR')
    .split(/(\s+|-)/)
    .map((token, idx) => {
      if (/^\s+$/.test(token) || token === '-') return token;
      if (idx > 0 && MINOR.has(token)) return token;
      return token.charAt(0).toLocaleUpperCase('hr-HR') + token.slice(1);
    })
    .join('');
}

/** Best human-readable label for one education POI. */
export function educationItemLabel(item, fallback = '') {
  const pairs = getConfigurableColumnPairs(item);
  const raw =
    (pairs.length > 0 && pairs[0].value != null && String(pairs[0].value)) ||
    (item?.columnValues?.length > 0 && String(item.columnValues[0])) ||
    item?.name ||
    fallback;
  /* Ravni navodnici iz izvora (Glazbena škola "Bonar") — vlasnik ih je u
     svakom izvještaju ručno pretvarao u hrvatske. */
  return hrQuotes(toTitleCaseHr(raw)) || fallback;
}

/**
 * Ista ustanova na više adresa nije više ustanova.
 *
 * NALAZ IZ IZDANOG IZVJEŠTAJA
 * ───────────────────────────
 * Tablica „Vrtići — najbliže" imala je tri retka:
 *
 *     Sunčana   947 m
 *     Sunčana   947 m
 *     Sunčana   949 m
 *
 * To su tri ZGRADE jednog vrtića — u OSM-u „Dječji vrtić Sunčana (objekt
 * Sunčana zraka / kućica / priča)". Deduplikacija po koordinatama ih ne hvata
 * jer su im koordinate doista različite, pa su ulazile i u popis i u broj:
 * „Vrtići: 7" umjesto pet ustanova.
 *
 * PRAVILO: isti naziv + blizu jedno drugoga = jedna ustanova, više objekata.
 * Različit naziv, ili isti naziv daleko jedan od drugoga (dva „Bambi" u dva
 * kraja grada), ostaju odvojeni. Zato se gleda UDALJENOST MEĐU TOČKAMA, a ne
 * samo ime.
 */
const SAME_INSTITUTION_M = 300;

/**
 * Ispod ove udaljenosti NAZIV VIŠE NE ODLUČUJE — dvije točke toliko blizu su
 * isti objekt, ma kako se zvale.
 *
 * Provjereno na terenu: tri „Sunčane" u izvještaju razmaknute su oko dva metra.
 * To je jedna zgrada zapisana više puta, a ne tri objekta. Vrtić, škola ili
 * fakultet zauzimaju parcelu; dvije RAZLIČITE takve ustanove pedeset metara
 * jedna od druge praktički ne postoje, dok isti objekt zapisan iz dva izvora
 * ili s dva ulaza postoji stalno.
 *
 * Za trgovine ili kafiće ovo pravilo NE bi vrijedilo — dva različita dućana na
 * trideset metara su svakodnevica. Zato prag živi ovdje, u obrazovnom modulu, a
 * ne u općem brojaču sadržaja.
 */
const SAME_OBJECT_M = 50;

/** Naziv sveden na usporedivi oblik: bez dijakritike, vrste ustanove i viška. */
function institutionKey(name) {
  return String(name ?? '')
    .toLocaleLowerCase('hr-HR')
    .replace(/[čć]/g, 'c').replace(/đ/g, 'd').replace(/š/g, 's').replace(/ž/g, 'z')
    /* Vrsta ustanove nije ime: „Dječji vrtić Sunčana" i „Sunčana" su isto.
       Bez ovoga bi ista ustanova iz dva izvora ostala dva retka. */
    .replace(/\b(djecji\s+)?vrtic\b/g, ' ')
    .replace(/\bosnovna\s+skola\b/g, ' ')
    .replace(/\bobjekt\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Grubi metri između dvije točke (WGS84) — dovoljno za prag od 300 m. */
function metersBetween(a, b) {
  const lat1 = Number(a?.reprojectedY);
  const lon1 = Number(a?.reprojectedX);
  const lat2 = Number(b?.reprojectedY);
  const lon2 = Number(b?.reprojectedX);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return Infinity;
  const mLat = (lat1 - lat2) * 111320;
  const mLon = (lon1 - lon2) * 111320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(mLat, mLon);
}

/**
 * Sažmi objekte iste ustanove u jedan zapis.
 *
 * Ulaz mora biti poredan po udaljenosti — zadržava se NAJBLIŽI objekt, jer je
 * on ono što kupca zanima („koliko mi je do vrtića"), a ostali se samo broje.
 *
 * IDEMPOTENTNO: stavka koja je već sažeta nosi `__objectCount`, i on se
 * pribraja umjesto jedinice. Ulaz izvještaja je već prošao kroz
 * {@link dropDuplicateEducationItems}, pa ovaj drugi prolaz u
 * `buildEducationBuckets` ne smije ni promijeniti broj ustanova ni izgubiti
 * „(4 objekta)".
 *
 * @returns {Array<{item: object, objectCount: number}>} izvorne stavke (ista
 *          referenca) uz broj objekata koje predstavljaju
 */
function collapseRecords(items) {
  const kept = [];
  for (const item of items) {
    const key = institutionKey(educationItemLabel(item, ''));
    const weight = item?.__objectCount > 1 ? item.__objectCount : 1;
    /* DVIJE RAZINE:
       1. ispod `SAME_OBJECT_M` — isti objekt bez obzira na naziv. Hvata i
          slučaj kad isti vrtić iz dva izvora nosi malo različito ime
          („Sunčana" i „Sunčana zraka"), i slučaj bez imena.
       2. do `SAME_INSTITUTION_M` — samo uz isti naziv. Dvije ustanove istog
          imena u dva kraja grada ostaju dvije. */
    const twin =
      kept.find((k) => metersBetween(k.item, item) <= SAME_OBJECT_M)
      ?? (key
        ? kept.find((k) => k.key === key && metersBetween(k.item, item) <= SAME_INSTITUTION_M)
        : null);
    if (twin) {
      twin.objectCount += weight;
      continue;
    }
    kept.push({ key, item, objectCount: weight });
  }
  return kept.map(({ item, objectCount }) => ({ item, objectCount }));
}

/** {@link collapseRecords} u obliku stavki: sažeta nosi `__objectCount`. */
function collapseSameInstitution(items) {
  return collapseRecords(items).map(({ item, objectCount }) =>
    (objectCount > 1 && item.__objectCount !== objectCount
      ? { ...item, __objectCount: objectCount }
      : item));
}

/**
 * Identitet obrazovne točke — zaokružene koordinate (~1 m).
 *
 * Točka bez upotrebljive geometrije dobiva ključ `0.00000,0.00000`, koji se
 * NIKAD ne smatra ponavljanjem: radije dvaput brojana ustanova bez koordinata
 * nego tiho izgubljena.
 */
export function educationCoordKey(item) {
  const lat = Number(item?.reprojectedY ?? item?.latitude ?? item?.Latitude ?? 0).toFixed(5);
  const lon = Number(item?.reprojectedX ?? item?.longitude ?? item?.Longitude ?? 0).toFixed(5);
  return `${lat},${lon}`;
}

/**
 * RAZLIČITE obrazovne ustanove među obrazovnim kategorijama — jedno pravilo.
 *
 * ZAŠTO JE IZVEZENO
 * ─────────────────
 * Nađeno u izdanom izvještaju (Vilima Korajca 37):
 *
 *   1.4  Osnovna škola  2  · najbliži 771 m · medijan 5 najbližih 820 m
 *   1.4  Srednja škola  2  · najbliži 869 m · medijan 5 najbližih 944 m
 *   1.5  Osnovne škole  2  (Ante Kovačića 771, Glazbena škola 869)
 *   1.5  Srednje škole  1  (Gimnazija Lucijana Vranjanina 1019)
 *
 * Medijani odaju sastav: osnovne su {771, 869}, srednje {869, 1019}. Ista
 * glazbena škola na 869 m stoji u OBJE tablice, jer postoji i u
 * `ElementarySchool` i u `High_school`. Sekcija 1.5 ju je brojala jednom (ovdje
 * je dedup i dosad bio), a 1.4 i 4.1 dvaput — pa je izvještaj tvrdio četiri
 * ustanove ondje gdje ih je troje.
 *
 * Nije naivno „ista koordinata = isti sadržaj, briši": to bi spojilo ljekarnu i
 * trgovinu u istoj zgradi, koje su različiti sadržaji. Pravilo vrijedi samo
 * UNUTAR obrazovanja, gdje jedna ustanova ne može biti dvije ustanove.
 *
 * Poredak je isti kao i dosad — po udaljenosti uzlazno, PRIJE dedupa, pa
 * pobjeđuje najbliži zapis iste ustanove.
 *
 * @param {Array} eduCategories kante kategorija koje izgledaju obrazovno
 * @returns {Array<{item: object, parentCategory: string, entry: object}>}
 *          poredano po udaljenosti, bez ponavljanja
 */
export function distinctEducationCandidates(eduCategories) {
  const candidates = [];
  for (const entry of eduCategories || []) {
    for (const item of entry?.items || []) {
      if (item?.type === 'polygon') continue;
      if (typeof item?.distance !== 'number') continue;
      candidates.push({ item, parentCategory: entry.category, entry });
    }
  }

  // Sorted BEFORE de-duplication so the nearest copy wins. The same school
  // arrives from a dedicated table and from a generic OSM table with slightly
  // different coordinates; keeping whichever happened to be iterated first
  // reported the worse distance for no reason. The sort also means every
  // bucket downstream stays in ascending order, so "nearest" is just `[0]`.
  candidates.sort((a, b) => (a.item.distance ?? Infinity) - (b.item.distance ?? Infinity));

  const seen = new Set();
  const kept = [];
  for (const cand of candidates) {
    const key = educationCoordKey(cand.item);
    if (key !== '0.00000,0.00000' && seen.has(key)) continue;
    seen.add(key);
    kept.push(cand);
  }
  return kept;
}

/**
 * Razina obrazovne ustanove (`kindergarten` / `primary` / …) ili null.
 *
 * Jedan klasifikator za sve: i ulazni filtar izvještaja
 * ({@link dropDuplicateEducationItems}) i sekcija 1.5 moraju istu stavku
 * svrstati u istu razinu, inače bi sažimanje „iste ustanove" na ulazu i u 1.5
 * opet moglo dati dva različita broja.
 *
 * @param {{item: object, parentCategory: string, entry: object}} cand
 * @param {object|Map|null} categoryMetaById
 */
function classifyEducationCandidate({ item, parentCategory, entry }, categoryMetaById = null) {
  // 1) Structured signals win: "Kindergarden" stays a kindergarten even when
  //    the institution is called "BUKOVAC" with no education keyword in it.
  const structured = classifyEduItem(item);
  if (structured) return structured;

  // 2) Category semantic tags configured in the Manager.
  //
  // NOTE: the DOCX generator called a `categoryEntryMatchesKeywords` helper
  // here that categoryKeywordMatch.js never exported and detailsDocxGenerator
  // never imported — so any education POI without a recognised table name
  // threw a ReferenceError and killed the whole DOCX export. The real helper
  // is entryHasAnySemanticTag.
  const bySemantic = [
    { key: 'kindergarten', tags: ['education-kindergarten'] },
    { key: 'primary', tags: ['education-primary'] },
    { key: 'secondary', tags: ['education-secondary'] },
    { key: 'tertiary', tags: ['education-tertiary'] },
  ];
  for (const st of bySemantic) {
    if (entryHasAnySemanticTag(entry, categoryMetaById, st.tags)) return st.key;
  }

  // 3) Keyword fallback over the whole name/column blob.
  const pairs = getConfigurableColumnPairs(item);
  const blob = [
    item.userFriendlyName,
    item.UserFriendlyName,
    item.name,
    item.tableName,
    parentCategory,
    ...pairs.map((p) => `${p.name} ${p.value}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  for (const st of EDUCATION_SUBTYPES) {
    if (st.keywords.some((k) => blob.includes(k))) return st.key;
  }
  return null;
}

/**
 * Izbacuje ponovljene obrazovne zapise iz kanti kategorija — JEDINO mjesto
 * na kojem se odlučuje što je jedna obrazovna ustanova.
 *
 * NALAZ IZ IZDANOG IZVJEŠTAJA (Vilima Korajca 37, izdanje 25)
 * ──────────────────────────────────────────────────────────
 *     1.4  Vrtići  7 · medijan 5 najbližih 947 m
 *     4.1  Vrtići  7 sadržaja u 15 min hoda
 *     1.5  Vrtići  4 (Kockica, Špansko, Sunčana (4 objekta), Čarobni Dvorac)
 *
 * „Sunčana" su četiri zapisa iste zgrade. Pravilo „ista ustanova = jedan
 * zapis" (`collapseSameInstitution`) stajalo je SAMO u `buildEducationBuckets`,
 * dakle samo u 1.5 — dok su 1.4, 4.1 i stručni komentar brojali ulaz na koji
 * je primijenjeno samo pola pravila (iste koordinate). Isti obrazac kao
 * glazbena škola prije: pravilo na jednom mjestu, brojači na pet.
 *
 * Sada se ovdje primjenjuju OBA pravila — iste koordinate i ista ustanova
 * (unutar razine, istim klasifikatorom kao 1.5) — a ovo se zove na ulazu
 * modela, prije bilo kojeg brojača. Zadržana stavka nosi `__objectCount`, pa
 * 1.5 i dalje može napisati „Sunčana (4 objekta)".
 *
 * Kategorije koje nisu obrazovne prolaze nedirnute.
 *
 * @param {Array} categoryEntries sve kante `{category, items}`
 * @param {(entry: object) => boolean} isEducational hoće li se kanta smatrati obrazovnom
 * @param {object|Map|null} [categoryMetaById] za semantičke oznake razina
 * @returns {Array} nove kante; obrazovne bez ponovljenih zapisa
 */
export function dropDuplicateEducationItems(categoryEntries, isEducational, categoryMetaById = null) {
  const entries = categoryEntries || [];
  const eduEntries = entries.filter((e) => isEducational(e));
  /* I JEDNA obrazovna kanta treba prolaz: četiri „Sunčane" stoje u istoj
     kanti, pa uvjet „barem dvije kante" (koji je vrijedio dok se gledalo
     samo preklapanje MEĐU tablicama) ovdje ne smije postojati. */
  if (eduEntries.length === 0) return entries;

  // Isti redoslijed kao u 1.5: različite koordinate → razina → ista ustanova.
  const byLevel = new Map();
  for (const cand of distinctEducationCandidates(eduEntries)) {
    const level = classifyEducationCandidate(cand, categoryMetaById) ?? 'other';
    if (!byLevel.has(level)) byLevel.set(level, []);
    byLevel.get(level).push(cand.item);
  }
  const objectCountOf = new Map();
  for (const items of byLevel.values()) {
    for (const { item, objectCount } of collapseRecords(items)) objectCountOf.set(item, objectCount);
  }

  return entries.map((entry) => {
    if (!eduEntries.includes(entry)) return entry;
    let changed = false;
    const items = [];
    for (const item of entry.items || []) {
      /* Zapis bez udaljenosti nikad nije ušao u kandidate, pa ga se ne smije
         izbaciti kao „ponovljen" — on nije ni uspoređen. */
      if (typeof item?.distance !== 'number' || item?.type === 'polygon') {
        items.push(item);
        continue;
      }
      if (!objectCountOf.has(item)) {
        changed = true;
        continue;
      }
      const n = objectCountOf.get(item);
      if (n > 1 && item.__objectCount !== n) {
        items.push({ ...item, __objectCount: n });
        changed = true;
      } else {
        items.push(item);
      }
    }
    if (!changed) return entry;
    return { ...entry, items, count: items.length };
  });
}

/**
 * Bucket education POIs by level.
 *
 * @param {object} opts
 * @param {Array}  opts.eduCategories    Category entries ({category, items}) that look educational.
 * @param {object} [opts.categoryMetaById]
 * @param {number} [opts.radiusKm]       Reporting radius in km.
 * @param {number} [opts.topN]           How many nearest items to keep per bucket.
 * @returns {{summary: Array, topByCategory: Array, missingLevels: Array}}
 *   `summary`      — one row per level (including empty ones, so "no secondary
 *                    school nearby" is stated rather than implied by absence).
 *                    Each row also carries `nearestOutside` — the nearest
 *                    institution of that level BEYOND the radius, or null —
 *                    so an empty level can name what is next instead of
 *                    printing a dash.
 *   `topByCategory`— nearest N per non-empty level
 *   `missingLevels`— labels of levels with zero institutions in radius
 */
export function buildEducationBuckets({
  eduCategories = [],
  categoryMetaById = null,
  radiusKm = EDU_RADIUS_KM,
  topN = 5,
  insideReach = null,
} = {}) {
  const candidates = distinctEducationCandidates(eduCategories);

  /* „Unutar dosega" je PITANJE ZA GEOMETRIJU, ne za krug.
     Kad postoji izokrona od 15 minuta, odlučuje ona — kao i u `walkReach15`.
     Izokrona uz prometnicu seže dalje nego preko bloka bez prolaza, pa krug
     istog polumjera jednu školu izmisli, a drugu izgubi. Bez izokrone se pada
     na krug i to se KAŽE u naslovu sekcije. */
  const usingReach = typeof insideReach === 'function';
  const isInside = (item) => {
    if (usingReach) {
      const lon = Number(item.reprojectedX);
      const lat = Number(item.reprojectedY);
      // Bez upotrebljivih koordinata izokrona ne može odlučiti; tada krug.
      if (Number.isFinite(lon) && Number.isFinite(lat)) return insideReach(lon, lat);
    }
    return typeof item.distance === 'number' && item.distance <= radiusKm;
  };

  // Items OUTSIDE the reach are KEPT, in a second list, instead of being
  // dropped. Without them a level with nothing nearby could only print "—",
  // while the nearest institution of that level was sitting in memory the
  // whole time. The extent of the data is the bound — deliberately no second
  // radius constant to keep in sync with the generators.
  const flat = [];
  const beyond = [];
  for (const cand of candidates) {
    (isInside(cand.item) ? flat : beyond).push(cand);
  }

  const classify = (cand) => classifyEducationCandidate(cand, categoryMetaById);

  const buckets = new Map(EDUCATION_SUBTYPES.map((st) => [st.key, []]));
  const unclassified = [];
  for (const f of flat) {
    const key = classify(f);
    if (key && buckets.has(key)) buckets.get(key).push(f.item);
    else unclassified.push(f.item);
  }

  /* Objekti iste ustanove sažimaju se unutar razine — ne prije razvrstavanja.
     Sažimanje prije razvrstavanja spojilo bi „Osnovnu školu Ivana Gundulića" i
     istoimeni vrtić da se slučajno zovu jednako i stoje blizu. Unutar jedne
     razine ta zamka ne postoji.

     U izvještaju je ulaz već sažet istim pravilom (`dropDuplicateEducationItems`
     na ulazu modela), pa ovaj prolaz tada ništa ne mijenja — ostaje za pozive
     koji kante grade iz sirovih podataka. Sažimanje je idempotentno.

     Ulaz je poredan po udaljenosti (v. sort gore), pa se zadržava NAJBLIŽI
     objekt — to je ono što kupca zanima — a ostali se samo prebroje. */
  for (const st of EDUCATION_SUBTYPES) {
    buckets.set(st.key, collapseSameInstitution(buckets.get(st.key)));
  }
  const unclassifiedCollapsed = collapseSameInstitution(unclassified);
  unclassified.length = 0;
  unclassified.push(...unclassifiedCollapsed);

  // Everything beyond the radius goes through the SAME classifier, so "the
  // nearest one outside" is reported at its own level instead of being lumped
  // into one anonymous number.
  const outsideBuckets = new Map(EDUCATION_SUBTYPES.map((st) => [st.key, []]));
  const outsideUnclassified = [];
  for (const f of beyond) {
    const key = classify(f);
    if (key && outsideBuckets.has(key)) outsideBuckets.get(key).push(f.item);
    else outsideUnclassified.push(f.item);
  }
  // Isto pravilo izvan dosega: „najbliža izvan dometa" ne smije biti drugi
  // objekt ustanove koja je već navedena.
  for (const st of EDUCATION_SUBTYPES) {
    outsideBuckets.set(st.key, collapseSameInstitution(outsideBuckets.get(st.key)));
  }

  const nearestM = (items) =>
    items.length > 0
      ? Math.round(Math.min(...items.map((i) => i.distance ?? Infinity)) * 1000)
      : null;

  /** Nearest institution of this level that lies OUTSIDE the radius, or null. */
  const nearestOutsideOf = (items) => {
    const item = items?.[0]; // ascending by distance — see the sort above
    if (!item || typeof item.distance !== 'number') return null;
    return {
      name: educationItemLabel(item, ''),
      distanceM: Math.round(item.distance * 1000),
    };
  };

  const summary = EDUCATION_SUBTYPES.map((st) => {
    const items = buckets.get(st.key);
    return {
      key: st.key,
      category: EDU_SUBTYPE_LABEL_HR[st.key] || st.label,
      count: items.length,
      nearestM: nearestM(items),
      nearestOutside: nearestOutsideOf(outsideBuckets.get(st.key)),
    };
  });
  if (unclassified.length > 0) {
    summary.push({
      key: 'other',
      category: EDU_UNCLASSIFIED_LABEL_HR,
      count: unclassified.length,
      nearestM: nearestM(unclassified),
      nearestOutside: nearestOutsideOf(outsideUnclassified),
    });
  }

  const toRows = (items) =>
    [...items]
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
      .slice(0, topN)
      .map((item, idx) => {
        const base = educationItemLabel(item, `#${idx + 1}`);
        /* „Sunčana (3 objekta)" umjesto tri retka „Sunčana". Broj se navodi
           jer nije svejedno je li vrtić jedan objekt ili ih ima tri — ali
           ustanova ostaje jedna. */
        const n = item.__objectCount;
        return {
          name: n > 1 ? `${base} (${n} objekta)` : base,
          objectCount: n > 1 ? n : 1,
          distanceM: typeof item.distance === 'number' ? Math.round(item.distance * 1000) : null,
        };
      });

  const topByCategory = [];
  EDUCATION_SUBTYPES.forEach((st) => {
    const items = buckets.get(st.key);
    if (items.length === 0) return;
    topByCategory.push({
      key: st.key,
      category: EDU_SUBTYPE_LABEL_HR[st.key] || st.label,
      rows: toRows(items),
    });
  });
  if (unclassified.length > 0) {
    topByCategory.push({
      key: 'other',
      category: EDU_UNCLASSIFIED_LABEL_HR,
      rows: toRows(unclassified),
    });
  }

  const missingLevels = EDUCATION_SUBTYPES.filter((st) => buckets.get(st.key).length === 0).map(
    (st) => EDU_SUBTYPE_LABEL_HR[st.key] || st.label
  );

  return {
    summary,
    topByCategory,
    missingLevels,
    radiusKm,
    usingReach,
    /* Jedan natpis, dvije uporabe: naslov sekcije („Obrazovne institucije u
       dometu od 15 minuta hoda") i prva riječ rečenice ispod tablice. Zato
       malim slovom i bez točke — rendereri ga ne sastavljaju sami. */
    reachLabel: usingReach
      ? `u dometu od ${EDU_REACH_MINUTES} minuta hoda`
      : `u krugu od ${Math.round(radiusKm * 1000)} m`,
    /** Kratki oblik za zaglavlje stupca („Broj unutar …"). */
    reachShort: usingReach ? `${EDU_REACH_MINUTES} min hoda` : `${radiusHr(radiusKm)} km`,
  };
}

/** 0.5 → "0,5". Croatian decimal separator, one place, three renderers. */
function radiusHr(radiusKm) {
  return String(radiusKm).replace('.', ',');
}

/** "u dometu od 15 minuta hoda" → "U dometu od 15 minuta hoda". */
function sentenceCase(s) {
  const t = String(s || '');
  return t ? t.charAt(0).toLocaleUpperCase('hr-HR') + t.slice(1) : t;
}

/**
 * Text of the „Najbliža" cell for one summary row.
 *
 * Lives here, not in the generators: DOCX, PDF and the web view all print this
 * cell, and this section has already drifted between them once. A private copy
 * in a generator is how the three formats start disagreeing again.
 *
 * Older shared snapshots were frozen before `nearestOutside` existed — for
 * them the function falls back to the dash, exactly as before.
 */
export function formatEducationNearest(row) {
  if (row?.nearestM != null) return `${row.nearestM} m`;
  if (row?.nearestOutside?.distanceM != null) {
    // „izvan dometa", ne „izvan zone": doseg je izokrona od 15 minuta, a ne
    // krug — zona bi čitatelja vratila na polumjer kojeg više nema.
    return `${row.nearestOutside.distanceM} m (izvan dometa)`;
  }
  return '—';
}

/**
 * The sentence under the table, for levels with nothing inside the radius.
 *
 * Names the nearest institution when we know it. The previous wording —
 * „najbliže institucije ovog tipa nalaze se izvan analizirane zone" — stated
 * that the data existed and then withheld it, which is the exact question this
 * section kept provoking.
 *
 * @returns {string} '' when every level is covered (render nothing at all).
 */
export function formatEducationMissingNote(summary = [], reach = EDU_RADIUS_KM) {
  const missing = (summary || []).filter((r) => (r?.count ?? 0) === 0);
  if (missing.length === 0) return '';

  /* `reach` je natpis dosega (`buckets.reachLabel`). Broj se i dalje prima —
     stariji pozivi i zamrznute snimke šalju polumjer u kilometrima. */
  const where =
    typeof reach === 'number' ? `u radijusu od ${radiusHr(reach)} km` : String(reach || '');

  const label = (r) => String(r.category || '').toLocaleLowerCase('hr-HR');
  const known = missing.filter((r) => r?.nearestOutside?.distanceM != null);
  const unknown = missing.filter((r) => r?.nearestOutside?.distanceM == null);

  const parts = [
    `${sentenceCase(where)} nije prepoznato: ${missing.map(label).join(', ')}.`,
  ];

  if (known.length > 0) {
    parts.push(
      `Najbliže izvan dosega: ${known
        .map((r) => {
          const name = r.nearestOutside.name ? `${r.nearestOutside.name}, ` : '';
          return `${label(r)} — ${name}${r.nearestOutside.distanceM} m`;
        })
        .join('; ')}.`
    );
  }

  // Said plainly, because empty is not the same as unknown: beyond the
  // pedestrian isochrone we simply have not looked.
  // Natpis ostaje u nominativu („Fakulteti …: nema podataka") — „Za fakulteti"
  // je bio padež koji ne postoji.
  if (unknown.length > 0) {
    parts.push(
      `${sentenceCase(unknown.map(label).join(', '))}: nema podataka ni u širem pješačkom dometu.`
    );
  }

  return parts.join(' ');
}
