/**
 * Conclusion blocks shared by DOCX, PDF and the web report.
 *
 * WHY THIS MODULE EXISTS
 * ──────────────────────
 * Section 4 ("Zaključak") had drifted badly: DOCX rendered ten blocks, the web
 * report three, the PDF two — and the PDF was the only one that turned the
 * score into a plain-language verdict. Each generator computed its own version
 * of the same ideas, so the same location could read differently in three
 * documents handed to the same client.
 *
 * Everything here is a PURE function over data the report model already holds.
 * No fetching, no rendering, no formatting decisions beyond the sentences
 * themselves. Renderers decide how a table or a heading looks; they must not
 * decide what it says.
 *
 * Inverted-scale warning: risk categories score 10 when the hazard is FAR. Use
 * `negativeCategoryIsAConcern` — never an inline `score >= N`. That mistake has
 * been made four separate times in this codebase.
 */

import {
  categoryShowsNegativeImpact,
  negativeCategoryIsAConcern,
  hiddenInReport,
} from './scoreCategoryFlags';
import { getScoreCategoryDisplayName } from './categoryLabel';
import { getSemanticTagsForCategoryId } from './categorySemantics';
import { reachForScore } from './walkReach15';
import { topPercentFromPercentile } from './locationExpertComment';
import { decHr, distanceHr } from './hrFormat';
import { essentialMatchesEntry } from './walkability';
import { EDU_SUBTYPE_FORMS_HR } from './educationBuckets';
import { ZAGREB_SKB_NOISE_ADJ_HR } from '../components/map/MapConstants';
import { formatSkbDbCell } from './wmsSkbFormat';
import {
  centerConnection,
  formatTravelMinutes,
  CONNECTION_SAMPLES,
  CENTER_TRANSIT_SAMPLE,
  TYPICAL_CAR_LABEL,
} from './cityConnections';
import { compassSideAdjective } from './facades';

// ─────────────────────────────────────────────────────────────────────────────
// Prednosti i naslovna kategorija — jedan izbor, tri renderera
// (PLAN-narativ-ocjene; Z0 u PLAN-analiza-v5)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Oznake kojima kategorija smije postati NASLOVNA rečenica verdikta
 * („Najizrazitija strana je …").
 *
 * ZAŠTO UOPĆE POSTOJI: rečenica „Najizrazitija strana je koncertna dvorana
 * (10.0/10)" je točna brojka i neozbiljan zaključak. Ocjena 10.0 znači samo
 * „kategorija je zasićena" — za nišnu kategoriju operater s razlogom postavi
 * TopNPois = 1 i JEDNA dvorana daje 10.0. To što je kategorija pokrivena ne
 * znači da je kriterij za kupnju stana, a „važno za kupnju stana" je proizvodna
 * odluka koja se za sada vodi kroz oznake koje konfiguracija već nosi.
 *
 * VOKABULAR (backend/Commands/add-category-semantic-tags.sql): nasljedne
 * obitelji su `walkability-*` (shops/food/transit/edu/health/parks), plus
 * `transport`, `education` i `green`. Podudara se i na prefiks, dakle
 * `education-primary` je obrazovanje, a `risk-noise` NIJE ništa od toga.
 *
 * ZAMKA, NAMJERNO: kategorija BEZ oznaka nikad ne može biti naslov. To je tih
 * gubitak za stare konfiguracije kojima operater još nije dodijelio oznake —
 * prihvaćen jer je „nijedna rečenica" bolje od „neozbiljna rečenica". Kada
 * bude vremena, pravo mjesto za ovu odluku je operaterska zastavica na
 * Configuration (opcija (c) u PLAN-narativ-ocjene), ne proširivanje ovog popisa.
 */
export const HEADLINE_SEMANTIC_TAGS = ['walkability', 'transport', 'education', 'green'];

function categoryIdOf(s) {
  return s?.categoryId ?? s?.CategoryId ?? null;
}

/**
 * Kategorija koju je operater isključio iz ukupne ocjene ne smije je ni
 * objašnjavati. Ranije je takva kategorija mogla biti proglašena „najizrazitijom
 * stranom lokacije" — ista kategorija istovremeno ne utječe na ocjenu i
 * objašnjava ju. To nije prosudba nego proturječje.
 */
function countsTowardTotal(s) {
  return s?.includeInTotals !== false && s?.IncludeInTotals !== false;
}

function hasHeadlineTag(s, categoryMetaById) {
  const tags = getSemanticTagsForCategoryId(categoryIdOf(s), categoryMetaById);
  return HEADLINE_SEMANTIC_TAGS.some((wanted) =>
    tags.some((t) => t === wanted || t.startsWith(`${wanted}-`)));
}

/**
 * Zajednički poredak pozitivnih kategorija: ocjena ↓, broj sadržaja ↓, naziv ↑.
 *
 * Poredak je DETERMINISTIČKI namjerno: više kategorija često ima točno 10.0, a
 * `sort` bezdrugog ključa zadržava redoslijed iz odgovora — pa pobjednika bira
 * poredak redaka u bazi i dvije gotovo iste adrese dobiju različitu naslovnu
 * rečenicu bez ijedne stvarne razlike. Cilj nije „bolji" poredak nego ISTI
 * poredak za isti ulaz.
 */
export function rankPositiveScores(scores, categoryMetaById = null) {
  return [...(scores || [])]
    .filter((s) =>
      !categoryShowsNegativeImpact(s)
      && Number.isFinite(Number(s?.score))
      && countsTowardTotal(s))
    .sort((a, b) => {
      const byScore = Number(b.score ?? 0) - Number(a.score ?? 0);
      if (byScore !== 0) return byScore;
      const byCount = Number(b.count ?? b.Count ?? 0) - Number(a.count ?? a.Count ?? 0);
      if (byCount !== 0) return byCount;
      return String(getScoreCategoryDisplayName(a, categoryMetaById))
        .localeCompare(String(getScoreCategoryDisplayName(b, categoryMetaById)), 'hr');
    });
}

/**
 * Popis prednosti — ISTI na sva tri mjesta (snimka, PDF, DOCX).
 *
 * Prije su tri kopije istog filtra živjele u tri datoteke i razišle se: nijedna
 * nije provjeravala `includeInTotals`, a poredak je ovisio o redu redaka.
 * Namjerno BEZ popisa oznaka — naslovna rečenica ima svoja pravila, a popis
 * prednosti samo ređe ono što je ocijenjeno.
 */
export function selectPros(scores, categoryMetaById = null, minScore = 7) {
  return rankPositiveScores(scores, categoryMetaById)
    .filter((s) => Number(s.score ?? 0) >= minScore);
}

/**
 * Najviša kategorija koja smije nositi naslovnu rečenicu, ili null.
 * null znači: nema rečenice — nikad „najviša bilo koja" kao rezerva, jer je
 * pad natrag na rezervu upravo ono što bi vratilo koncertnu dvoranu.
 */
export function pickHeadlineScore(scores, categoryMetaById = null) {
  return rankPositiveScores(scores, categoryMetaById)
    .find((s) => hasHeadlineTag(s, categoryMetaById)) ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Lifestyle profiles
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Demand profiles matched against category scores, so the reader learns WHO a
 * location suits rather than only that it is "good".
 *
 * Weights sum to 100 per profile and are deliberately blunt — this is a
 * readable heuristic, not a model. A profile only reports a score when at least
 * two of its groups matched, otherwise one stray category could carry it.
 */
export const LIFESTYLE_PROFILES = [
  {
    key: 'family',
    label: 'Obitelj s djecom',
    description: 'Blizina vrtića / škola, zdravstva, parkova i trgovina.',
    groups: [
      { weight: 30, keywords: ['obrazov', 'skol', 'school', 'vrtic', 'kindergart'] },
      { weight: 25, keywords: ['zdravs', 'health', 'medical', 'ljekar', 'pharma'] },
      { weight: 25, keywords: ['park', 'zelen', 'recreat', 'rekrea', 'green'] },
      { weight: 20, keywords: ['shop', 'commercial', 'ducan', 'trgovin'] },
    ],
  },
  {
    key: 'professional',
    label: 'Mladi profesionalci',
    description: 'Brza povezanost s gradom, kafići, restorani i kultura.',
    groups: [
      { weight: 30, keywords: ['prijevoz', 'transport', 'bus', 'tram', 'zet'] },
      { weight: 25, keywords: ['restoran', 'cafe', 'kafić', 'food'] },
      { weight: 25, keywords: ['nocni', 'nightlif', 'zabav', 'bar', 'entertain'] },
      { weight: 20, keywords: ['kultur', 'umjetn', 'culture', 'art', 'museum'] },
    ],
  },
  {
    key: 'senior',
    label: 'Stariji / umirovljenici',
    // Bez „mirno okruženje”: ocjena ne mjeri buku, a izvještaj je za istu
    // adresu mogao javiti 65 dB. Opisuje se samo ono što profil gleda.
    description: 'Pješački pristup zdravstvu, ljekarnama i osnovnim dnevnim sadržajima.',
    groups: [
      { weight: 35, keywords: ['zdravs', 'health', 'medical', 'ljekar', 'pharma', 'klinik'] },
      { weight: 25, keywords: ['park', 'zelen', 'recreat', 'green'] },
      { weight: 25, keywords: ['shop', 'commercial', 'trgovin', 'ducan'] },
      { weight: 15, keywords: ['prijevoz', 'transport', 'bus', 'tram'] },
    ],
  },
];

const scoreName = (s, categoryMetaById) => {
  const own = String(
    s?.userFriendlyName ?? s?.UserFriendlyName ?? s?.displayName ??
    s?.DisplayName ?? s?.categoryName ?? s?.CategoryName ?? s?.Name ?? ''
  ).toLowerCase();
  const meta = categoryMetaById?.get?.(s?.categoryId ?? s?.CategoryId);
  const metaName = String(
    meta?.userFriendlyName ?? meta?.displayName ?? meta?.name ?? ''
  ).toLowerCase();
  return `${own} ${metaName}`;
};

/** Mean score across categories whose name matches any keyword, or null. */
export function avgScoreByKeywords(scores, keywords, categoryMetaById = null) {
  const lc = keywords.map((k) => k.toLowerCase());
  const hits = (scores || []).filter((s) =>
    lc.some((k) => scoreName(s, categoryMetaById).includes(k))
  );
  if (hits.length === 0) return null;
  return hits.reduce((acc, s) => acc + Number(s.score ?? 0), 0) / hits.length;
}

export function computeLifestyleProfiles(scores, categoryMetaById) {
  if (!Array.isArray(scores) || scores.length === 0) return [];
  return LIFESTYLE_PROFILES.map((profile) => {
    let totalWeight = 0;
    let weightedSum = 0;
    let groupsHit = 0;
    profile.groups.forEach((g) => {
      const avg = avgScoreByKeywords(scores, g.keywords, categoryMetaById);
      if (avg == null) return;
      weightedSum += avg * g.weight;
      totalWeight += g.weight;
      groupsHit += 1;
    });
    const score = totalWeight > 0 ? weightedSum / totalWeight : null;
    const verdict =
      score == null ? null
      : score >= 9 ? 'Izvrsno'
      : score >= 7.5 ? 'Vrlo dobro'
      : score >= 6 ? 'Dobro'
      : score >= 4.5 ? 'Prosječno'
      : 'Slabo';
    return { ...profile, score, verdict, groupsHit, groupsTotal: profile.groups.length };
  })
    .filter((p) => p.score != null && p.groupsHit >= 2)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

// ─────────────────────────────────────────────────────────────────────────────
// Score verdict — previously PDF-only (scoreInterpretationPdf)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One specific thing the verdict can point at, so two locations in the same band
 * don't read identically. Picks the strongest positive category, or — when
 * nothing clearly dominates — pairs the weakest with the strongest.
 *
 * Risk categories are excluded on purpose: their scale is inverted (10 = hazard
 * far away), so naming a high-scoring "Klizišta" as a strength would say the
 * opposite of what it means.
 *
 * Imenovana kategorija mora imati oznaku iz HEADLINE_SEMANTIC_TAGS (v. iznad —
 * PLAN-narativ-ocjene). Rečenica „Najizrazitija strana je koncertna dvorana"
 * bila je točna brojka i neozbiljan zaključak: zasićena nišna kategorija nije
 * kriterij za kupnju stana. Kad nijedna kategorija ne prolazi, highlight je
 * null — nikad pad natrag na „najvišu bilo koju".
 */
function buildVerdictHighlight(scores, categoryMetaById) {
  const ranked = rankPositiveScores(scores, categoryMetaById);
  if (ranked.length === 0) return null;
  const top = ranked.find((s) => hasHeadlineTag(s, categoryMetaById));
  if (!top) return null;
  const weak = ranked[ranked.length - 1];
  const topScore = Number(top.score ?? 0);
  const weakScore = Number(weak.score ?? 0);
  const topName = getScoreCategoryDisplayName(top, categoryMetaById).toLowerCase();
  if (topScore >= 8.5) {
    return `Najizrazitija strana je ${topName} (${decHr(topScore)}/10).`;
  }
  if (weakScore < 4.5) {
    const weakName = getScoreCategoryDisplayName(weak, categoryMetaById).toLowerCase();
    return `Najjača je ${topName} (${decHr(topScore)}/10), a slabija dimenzija ${weakName} (${decHr(weakScore)}/10).`;
  }
  return `Najjača kategorija je ${topName} (${decHr(topScore)}/10).`;
}

/**
 * Turn score + percentile into a sentence.
 *
 * Thresholds mirror ScoreResults on screen so the shared link, the Word file
 * and the app never disagree about whether a location is "very good".
 *
 * Was implemented only for the PDF, which meant the two documents the client
 * actually receives stated a number without ever interpreting it. The optional
 * `scores` add a tailored highlight clause: without it (hex path, tests) the
 * verdict keeps its original, band-only form.
 */
export function buildScoreVerdict({
  totalScore,
  percentileRank,
  zonePercentiles,
  primaryZoneKey = null,
  /* Za rečenicu o usporedbi: naziv zone i broj mrežnih točaka nad kojima je
     percentil izračunat. Bez njih „92 %" nije provjerljivo iz dokumenta. */
  zoneLabel = null,
  benchmarkCount = null,
  scores = [],
  categoryMetaById = null,
} = {}) {
  // Guard null/'' explicitly: Number(null) is 0, which IS finite, so a missing
  // score would otherwise be graded "ispodprosječna" — inventing a verdict for
  // a location we know nothing about. Same trap as numField in marketPrices.
  if (totalScore === null || totalScore === undefined || totalScore === '') return null;
  const score = Number(totalScore);
  if (!Number.isFinite(score)) return null;

  /* IZOSTANAK PERCENTILA NIJE PERCENTIL 0.
     `Number(null)` je 0, a `Number.isFinite(0)` je true — pa je prazan podatak
     ulazio kao izmjerena nula. Kupčev put percentile UOPĆE ne šalje
     (`CustomerResultScreen` gradi `scoresData` bez njih; percentili postoje
     samo u hex/hybrid načinu), pa je svaka kupčeva analiza dobivala rečenicu
     „Bolja je od 0 % usporedivih lokacija" — uz ocjenu 8,8/10.

     Nula se NE odbacuje: lokacija koja je doista lošija od svih legitimno ima
     percentil 0 i to se mora smjeti reći. Odbacuje se samo NEPOSTOJANJE. */
  const finiteOrNull = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const zoneBest = zonePercentiles && typeof zonePercentiles === 'object'
    ? Object.values(zonePercentiles).map(finiteOrNull).filter((n) => n != null).sort((a, b) => b - a)[0] ?? null
    : null;
  const pcts = [percentileRank, zoneBest].map(finiteOrNull).filter((n) => n != null);
  /* Zona adrese je mjerodavna (v. `preferredPercentile`). Maksimum preko svih
     skupova dao je „bolja od 99 %" odmah ispod „top 7 % (Grad Zagreb)" — dvije
     brojke iz dva skupa u istom odlomku. Maksimum ostaje samo kad zona nije
     poznata. */
  const primaryPct = primaryZoneKey != null && zonePercentiles
    ? finiteOrNull(zonePercentiles[primaryZoneKey])
    : null;
  const bestPct = primaryPct != null ? primaryPct : (pcts.length > 0 ? Math.max(...pcts) : null);

  /* DVIJE LJESTVICE, JER SE MJERI DVIJE RAZLIČITE STVARI.
     „Izvrsna" i „vrlo dobra" tvrde POLOŽAJ MEĐU LOKACIJAMA, pa ih se bez
     percentila ne smije izreći — to bi bila usporedba koju nitko nije napravio.

     Ali ni pad na „dobra" nije pošten: bez ljestvice za slučaj bez percentila
     lokacija s 8,8/10 završi u istom razredu kao ona sa 6,0. Zato zasebna
     ljestvica, namjerno JEDAN STUPANJ konzervativnija — govori o dostupnosti
     sadržaja, ne o rangu. */
  let key, label;
  if (bestPct != null) {
    if (score >= 8.5 && bestPct >= 90) {
      key = 'excellent'; label = 'izvrsna';
    } else if (score >= 7.0 && bestPct >= 70) {
      key = 'veryGood'; label = 'vrlo dobra';
    } else if (score >= 6.0) {
      key = 'good'; label = 'dobra';
    } else if (score >= 4.0) {
      key = 'average'; label = 'prosječna';
    } else {
      key = 'below'; label = 'ispodprosječna';
    }
  } else if (score >= 8.5) {
    key = 'veryGood'; label = 'vrlo dobra';
  } else if (score >= 7.0) {
    key = 'good'; label = 'dobra';
  } else if (score >= 5.0) {
    key = 'average'; label = 'prosječna';
  } else {
    key = 'below'; label = 'ispodprosječna';
  }

  // Tailored highlight — what actually makes THIS location its band, so two
  // addresses with the same score no longer share one generic sentence.
  const highlight = buildVerdictHighlight(scores, categoryMetaById);

  /* ANALITIČKI, NE PRODAJNO. „Bolja je od 92 % usporedivih lokacija" tvrdi
     više nego što je izmjereno: uspoređuje se OCJENA s ocjenama mrežnih
     točaka istim algoritmom, ne lokacija s lokacijama. */
  const usedZone = primaryPct != null && zoneLabel;
  const countTxt = Number.isFinite(Number(benchmarkCount)) && Number(benchmarkCount) > 0
    ? ` (${Number(benchmarkCount).toLocaleString('hr-HR')} točaka, isti algoritam i verzija ocjenjivanja)`
    : '';
  const pctPart = bestPct != null
    ? ` Ocjena je viša od ocjene ${Math.round(bestPct)} % analiziranih mrežnih točaka${usedZone ? ` u području „${zoneLabel}”` : ''}${countTxt}.`
    : '';

  return {
    key,
    label,
    percentile: bestPct != null ? Math.round(bestPct) : null,
    highlight,
    // `label` ostaje u objektu (razred za usporedbe), ali ga tekst ne izgovara.
    text: `Ocjena dostupnosti sadržaja: ${score.toFixed(1).replace('.', ',')}/10.${highlight ? ` ${highlight}` : ''}${pctPart}`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 15-minute neighbourhood verdict
// ─────────────────────────────────────────────────────────────────────────────

/** Sentence summarising how many walkability essentials are reachable in 15 min. */
export function buildWalkabilityVerdict(walk) {
  if (!walk || !walk.total) return null;
  const { satisfiedAt15: n, total } = walk;
  if (n === total) {
    return `Lokacija ispunjava svih ${total}/${total} kriterija 15-minutne četvrti — sve dnevne potrebe su u dohvatu pješice.`;
  }
  if (n >= total - 1) {
    return `Lokacija ispunjava ${n}/${total} kriterija 15-minutne četvrti — gotovo sve dnevne potrebe dohvatne su pješice.`;
  }
  if (n >= total / 2) {
    return `Lokacija ispunjava ${n}/${total} kriterija 15-minutne četvrti — dio dnevnih potreba zahtijeva automobil ili javni prijevoz.`;
  }
  return `Lokacija ispunjava samo ${n}/${total} kriterija 15-minutne četvrti — za većinu dnevnih potreba potreban je prijevoz.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// SWOT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Four quadrants derived from signals already present elsewhere in the report,
 * so the reader does not have to assemble the verdict from prose.
 *
 * Threats use `negativeCategoryIsAConcern`. The original inline
 * `score >= 5` filter listed the SAFEST categories as threats, because on a
 * risk category a high score means the hazard is far away.
 *
 * Snage i Slabosti NISU goli popis naziva (A1, zadaća „ponavljanje podataka"):
 * kada bi bile, prepisivale bi doslovno isti niz koji pet redaka niže crtaju
 * Prednosti/Nedostaci — kupac bi čitao „nemaju što reći, pa ponavljaju". Svaka
 * je sad rečenica s DOKAZOM: broj sadržaja, najbliži i ocjena. Zato ovdje
 * dolazi `amenitiesByCategory` — brojač je `summarizePointGroups`
 * (deduplicirane točke), jedini brojač sadržaja u izvještaju (A6).
 */
export function buildSwot({
  pros = [],
  cons = [],
  scores = [],
  categoryMetaById = null,
  walkability = null,
  market = null,
  zonePercentiles = null,
  greenCoveragePercent = null,
  extraThreats = [],
  amenitiesByCategory = [],
  visibleSections = null,
  scoreReach = null,
}) {
  const name = (s) => getScoreCategoryDisplayName(s, categoryMetaById);

  /* A5/A4 (zadaća „ponavljanje podataka"): prilika koja samo PREPRIČAVA
     sekciju koju čitatelj već vidi nije prilika. `visibleSections` je popis
     ključeva sekcija koje OVAJ renderer prikazuje (kupčev `enabledSections`);
     `null` znači „renderer nije deklarirao" — tada prilike ostaju, ponašanje
     je kao prije. Ključevi su iz kataloga `config/reportSections.js`.

     PAZI NA SMJER — ovdje je prva verzija bila obrnuta (`visible(key)` je
     puštao priliku upravo kad je sekcija vidljiva, dakle točno u slučaju koji
     je trebalo spriječiti; testovi su to i uhvatili). Uvjet je: prilika ulazi
     kad sekcija NIJE na ekranu. Sekcija koja jest na ekranu već je izgovorila
     svoj podatak, i to s brojkom — prilika bi bila isto, samo bez brojke. */
  const sectionHidden = (key) => !visibleSections || !visibleSections.includes(key);

  /* Dokaz za jednu kategoriju: broj sadržaja + najbliži + ocjena.
     Bez statistike sloja pada na broj iz ocjene; bez oboje ostaje samo ocjena —
     graciozno, ali uvijek VIŠE od golog naziva. */
  const fmtM = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

  /* S dosegom od 15 min (walkReach15) dokaz je SAMO iz izokrone. Broj iz
     ocjene (krug ~2,5 km) i broj po nazivu sloja se tada ne koriste — upravo
     su oni dali „Dućani — 639 sadržaja" uz 149 dućana u tablici 1.x. Za
     kategoriju koju karta ne pokriva dokaz izostaje: ocjena ostaje, broj ne. */
  const withReachEvidence = (s) => {
    const label = name(s);
    const score = Number(s?.score ?? 0).toFixed(1).replace('.', ',');
    const reach = reachForScore(scoreReach, s);
    let evidence = '';
    if (reach?.measured) {
      if (reach.count > 0) {
        const noun = reach.count === 1 ? 'sadržaj' : 'sadržaja';
        const near = reach.nearestKm != null && reach.nearestKm > 0 ? `, najbliži ${fmtM(reach.nearestKm * 1000)}` : '';
        evidence = ` — ${reach.count} ${noun} u 15 min hoda${near}`;
      } else {
        evidence = ' — nema u 15 min hoda';
      }
    }
    return `${label}${evidence} (${score}/10)`;
  };

  const withEvidence = (s) => {
    if (scoreReach) return withReachEvidence(s);
    const label = name(s);
    const stat = (amenitiesByCategory || []).find(
      (a) => String(a?.category || '').trim().toLowerCase()
        === String(label).trim().toLowerCase()
    );
    const count = stat?.count ?? s?.count ?? s?.Count ?? null;
    const minM = stat?.minDistanceM ?? null;
    const score = Number(s?.score ?? 0).toFixed(1).replace('.', ',');

    let evidence;
    if (count == null) evidence = '';
    else if (count === 0) evidence = ' — bez sadržaja u dometu';
    else {
      const noun = count === 1 ? 'sadržaj' : 'sadržaja';
      const near = minM != null
        ? `, najbliži ${minM < 1000 ? `${Math.round(minM)} m` : `${(minM / 1000).toFixed(1).replace('.', ',')} km`}`
        : '';
      evidence = ` — ${count} ${noun}${near}`;
    }
    return `${label}${evidence} (${score}/10)`;
  };

  const strengths = pros.slice(0, 4).map(withEvidence);
  const weaknesses = cons.slice(0, 4).map(withEvidence);
  const opportunities = [];
  const threats = [];

  // A4/A5: svaka prilika ispod ima `sectionHidden(...)` čuvara — prilika koja samo
  // ponavlja ono što čitatelj vidi u vidljivoj sekciji NE ulazi. Prilika ima
  // smisao samo kao ono što se nigdje drugdje ne vidi.
  if (
    sectionHidden('walkability_15min')
    && walkability && walkability.total && walkability.satisfiedAt15 === walkability.total
  ) {
    opportunities.push('Sve dnevne potrebe pješice (15 min) — pogodno za iznajmljivanje bez automobila.');
  }

  // Result-derived opportunities — concrete strengths the score already
  // measured, so the SWOT says something specific instead of only restating the
  // pros list. Each is guarded so a thin dataset cannot overclaim. Risk
  // categories are skipped via categoryShowsNegativeImpact inside
  // avgScoreByKeywords' name match (they never carry these keywords anyway).
  const kw = (keys) => avgScoreByKeywords(scores, keys, categoryMetaById);
  const transportScore = kw(['prijevoz', 'transport', 'bus', 'tram', 'zet', 'stanica']);
  const educationScore = kw(['obraz', 'škol', 'skol', 'vrtic', 'kindergart', 'edukac']);
  const parkScore = kw(['park', 'zelen', 'rekreac', 'recreat', 'green']);

  if (sectionHidden('public_transport') && transportScore != null && transportScore >= 8) {
    opportunities.push('Vrhunska pokrivenost javnim prijevozom — više neovisnih načina dolaska u grad.');
  }
  const greenStrong = (greenCoveragePercent != null && Number(greenCoveragePercent) >= 15)
    || (parkScore != null && parkScore >= 8);
  if (sectionHidden('parks_greenery') && greenStrong) {
    opportunities.push('Iznadprosječan udio zelenila i rekreativnih površina u neposrednoj blizini.');
  }
  /* Obrazovanje je bilo jedino bez čuvara — previd, ne odluka: sekcija
     `education` crta vlastite razrede s brojevima, pa ista tvrdnja bez brojke
     tri kartice dalje je isto ponavljanje kao i ostale četiri. */
  if (sectionHidden('education') && educationScore != null && educationScore >= 8) {
    opportunities.push('Gusta mreža obrazovnih ustanova — vrtići i škole uglavnom u pješačkom dometu.');
  }

  if (zonePercentiles && typeof zonePercentiles === 'object') {
    const best = Object.values(zonePercentiles)
      .map(Number).filter(Number.isFinite).sort((a, b) => b - a)[0];
    /* DVA IZVODA ISTOG POSTOTKA SU SE RAZLIKOVALA ZA JEDAN.
       Ovdje je stajalo `100 - Math.round(best)`, a stručni komentar računa
       `Math.ceil(100 - best)` (`topPercentFromPercentile`). Za svaki percentil
       s decimalnim dijelom većim od 0,5 daju različit broj: 92,7 → „top 7 %"
       ovdje, „top 8 %" ondje, u istom dokumentu, o istoj lokaciji.
       Mjerodavan je `ceil`: percentil 92,7 znači „bolja od 92,7 %", dakle u
       gornjih 7,3 % — zaokruživanje naniže bi tvrdilo više nego što je
       izmjereno. Jedan izvod, u `locationExpertComment`. */
    const topPercent = topPercentFromPercentile(best);
    if (best != null && best >= 90 && topPercent != null) {
      /* „— visoka likvidnost" je maknuto. Lokacijska ocjena mjeri DOSTUPNOST
         SADRŽAJA; likvidnost je tržišno svojstvo i izvodi se iz broja
         transakcija, vremena na tržištu i odnosa tražene i ostvarene cijene —
         ničega od toga izvještaj nema. Tvrdnja je bila zaključak o tržištu
         izveden iz podatka koji o tržištu ne govori. */
      opportunities.push(`Ocjena dostupnosti sadržaja je u gornjih ${topPercent} % analiziranih mrežnih točaka svoje zone.`);
    }
  }

  // Market context. Only stated when the figure describes a narrow enough area
  // to say anything about THIS location — a city-wide median cannot.
  if (
    sectionHidden('market_prices')
    && market?.hasMedian && market.scope !== 'overall' && market.listingCount != null
  ) {
    opportunities.push(
      `Tržišni uzorak za ${market.areaLabel}: ${market.listingCount} oglasa, ${market.medianPricePerM2Formatted}.`
    );
  }

  const elevated = (scores || [])
    .filter((s) => negativeCategoryIsAConcern(s))
    .map(name)
    .slice(0, 3);
  elevated.forEach((r) => threats.push(`Povišen rizik: ${r}`));

  // Non-score environmental signals the report surfaces but the score never
  // captures (noise, seismic intensity). Without these SWOT would claim "no
  // risks" for a location the same document flags as noisy or seismically
  // exposed — the contradiction a client sees when "Prijetnje: nema rizika"
  // sits next to a "povišena buka" note.
  (extraThreats || []).forEach((t) => threats.push(t));

  if (threats.length === 0) threats.push('Nisu detektirani znatni okolišni rizici.');
  if (opportunities.length === 0) opportunities.push('Tržišni i razvojni signali u prosjeku zone.');
  if (weaknesses.length === 0) weaknesses.push('Nema izrazitih slabosti.');

  return { strengths, weaknesses, opportunities, threats };
}

// ─────────────────────────────────────────────────────────────────────────────
// Audience fit
// ─────────────────────────────────────────────────────────────────────────────

/**
 * "Ideal for / not ideal for" — rule-based, from domain score averages.
 *
 * Deliberately says nothing when the evidence is thin: an empty list is more
 * honest than a generic sentence that would fit any address.
 *
 * A2 (zadaća „ponavljanje podataka"): ovo i `computeLifestyleProfiles` odgovaraju
 * na ISTO pitanje — „kome ova lokacija odgovara" — iz istog `scores`, istom
 * tehnikom (prosjek po ključnim riječima). Na živoj stranici su stajali dvadeset
 * redaka jedan od drugoga i nabrajali ista tri profila:
 *
 *   „Obitelji s djecom / Mlade profesionalce / Starije osobe"
 *   pa odmah ispod: „Mladi profesionalci 10,0 · Obitelj s djecom 9,9 · …"
 *
 * Zato svaka stavka sada nosi `key` profila kojem pripada. `mergeAudienceIntoProfiles`
 * niže spaja RAZLOG u redak tablice (koja jedina ima brojku), a u `idealFor`
 * ostaje samo ono što nema svoj redak — npr. „noćni život", koji nije profil.
 * Ništa se ne gubi: publika bez tablice i dalje ima svoju rečenicu.
 */
export function buildAudienceFit({ scores = [], greenCoveragePercent = null, categoryMetaById = null }) {
  const avg = (kw) => avgScoreByKeywords(scores, kw, categoryMetaById);
  const eduScore = avg(['škol', 'skol', 'obraz', 'vrtic', 'edukac']);
  const transScore = avg(['transport', 'prijevoz', 'bus', 'tram', 'stanica']);
  const healthScore = avg(['zdrav', 'medic', 'ljekarn', 'health']);
  const shopScore = avg(['trgov', 'duć', 'duc', 'shop', 'commercial']);
  const restScore = avg(['restoran', 'kafic', 'kafić', 'cafe', 'restaurant', 'ugostit']);
  const nightScore = avg(['nightlife', 'noćn', 'nocn', 'zabav', 'klub']);
  const parkScore = avg(['park', 'rekreac', 'outdoor', 'green']);

  const ge = (v, t) => v != null && v >= t;
  const lt = (v, t) => v != null && v < t;

  /* `key` je ključ profila iz LIFESTYLE_PROFILES kad ga publika ima; `null`
     znači „ova publika nema svoj redak u tablici" i tada rečenica ostaje gdje
     je i bila. Razlog je odvojen od naziva jer u tablici naziv već stoji u
     prvom stupcu — ponavljati ga u stupcu „Zašto ovdje" bilo bi novo malo
     ponavljanje umjesto ukinutog velikog. */
  const audienceEntries = [];
  if (ge(eduScore, 7) && ge(parkScore, 6)) {
    audienceEntries.push({
      key: 'family',
      label: 'Obitelji s djecom',
      reason: 'dobra pokrivenost obrazovnim ustanovama i zelenim površinama',
    });
  }
  if (ge(transScore, 7) && ge(restScore, 7)) {
    audienceEntries.push({
      key: 'professional',
      label: 'Mlade profesionalce',
      reason: 'jak javni prijevoz uz razvijenu ugostiteljsku ponudu',
    });
  }
  if (ge(healthScore, 7) && ge(shopScore, 6)) {
    audienceEntries.push({
      key: 'senior',
      label: 'Starije osobe',
      reason: 'zdravstvo i svakodnevna opskrba u blizini',
    });
  }
  if (ge(nightScore, 7) && ge(restScore, 7)) {
    /* „…i noćni život" je tvrdnja iz ocjene u krugu ~2,5 km; u 15 minuta hoda
       često je jedan lokal. Rečenica govori o gradskom načinu života, što
       ocjena ugostiteljstva i noćnog života zajedno doista podupire. */
    audienceEntries.push({
      key: null,
      label: 'One koji cijene živu gradsku ponudu i gradski način života',
      reason: null,
    });
  }

  /* Rečenice ostaju TOČNO onakve kakve su bile, znak po znak — `idealFor` čitaju
     četiri renderera (DOCX, PDF, oba ekrana) i nijedan ne smije morati znati za
     ovu promjenu. Spajanje u tablicu radi `mergeAudienceIntoProfiles`. */
  const sentenceFor = (e) => (e.reason ? `${e.label} — ${e.reason}.` : `${e.label}.`);
  const idealFor = audienceEntries.map(sentenceFor);

  const notIdealFor = [];
  if (lt(parkScore, 4.5) && (greenCoveragePercent == null || greenCoveragePercent < 8)) {
    notIdealFor.push('Osobe koje traže mir, prirodu i veliku količinu zelenih površina.');
  }
  if (lt(transScore, 4.5)) {
    notIdealFor.push('Korisnike koji se primarno oslanjaju na javni prijevoz (slabija pokrivenost stajalištima).');
  }
  if (lt(shopScore, 4.5) && lt(restScore, 4.5)) {
    notIdealFor.push('One koji žele bogatu i raznoliku ponudu sadržaja u neposrednoj pješačkoj blizini.');
  }

  return { idealFor, notIdealFor, entries: audienceEntries };
}

/**
 * Razlog iz „Za koga je ova lokacija" seli u redak tablice profila (A2).
 *
 * Vraća NOVE objekte — `profiles` s dodanim `whyHere`, i `audience` iz kojeg su
 * izbačene stavke koje je preuzela tablica.
 *
 * DVA PRAVILA, OBA VAŽNA:
 *
 *  1. Seli se SAMO ono što tablica doista prikazuje. `computeLifestyleProfiles`
 *     odbacuje profil s manje od dva pogođena područja, a `buildConclusion` reže
 *     na tri — publika čiji profil nije prošao mora zadržati svoju rečenicu u
 *     `idealFor`, inače bi tvrdnja tiho nestala. To je razlika između uklanjanja
 *     ponavljanja i uklanjanja podatka.
 *  2. Publika bez profila (noćni život) ostaje u `idealFor` uvijek — nema redak
 *     u koji bi se preselila.
 *
 * `notIdealFor` se ne dira: to je jedina negativna tvrdnja u cijeloj sekciji i
 * jedino što je razlikuje od reklame. Nema svoj stupac i ne dobiva ga.
 */
export function mergeAudienceIntoProfiles(profiles = [], audience = null) {
  const entries = audience?.entries || [];
  if (entries.length === 0) {
    return { profiles: profiles || [], audience: audience || { idealFor: [], notIdealFor: [] } };
  }

  const shown = new Set((profiles || []).map((p) => p.key).filter(Boolean));
  const movedKeys = new Set();

  const nextProfiles = (profiles || []).map((p) => {
    const hit = entries.find((e) => e.key && e.key === p.key && e.reason);
    if (!hit) return p;
    movedKeys.add(hit.key);
    return { ...p, whyHere: hit.reason };
  });

  const sentenceFor = (e) => (e.reason ? `${e.label} — ${e.reason}.` : `${e.label}.`);
  const idealFor = entries
    .filter((e) => !(e.key && movedKeys.has(e.key) && shown.has(e.key)))
    .map(sentenceFor);

  return {
    profiles: nextProfiles,
    audience: { ...(audience || {}), idealFor, notIdealFor: audience?.notIdealFor || [] },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Najjače / slabije kategorije (4.1) — jedan izbor, tri renderera
// ─────────────────────────────────────────────────────────────────────────────

/**
 * „Najjače kategorije: …" i „Slabije kategorije: …" ispod traka u 4.1.
 *
 * Rendereri su ovo slagali sami (`sort` po ocjeni pa `slice(0, 2)`), bez
 * drugog ključa: od deset kategorija s 10,0 pobjednika je birao redoslijed
 * redaka u odgovoru, pa je Korajca 37 dobila „Bankomati i banke 10,0" kao
 * drugu najjaču stranu lokacije — vlasnik je to ručno mijenjao u „Restorani i
 * kafići". Sada vrijedi poredak prednosti (`rankPositiveScores`: ocjena,
 * broj sadržaja, naziv), dakle isti koji bira i „Prednosti".
 *
 * Ulaz su kategorije koje se PRIKAZUJU (bez `ShowInReport = false`) — skrivena
 * kategorija ne smije biti „najslabija" ni „najjača" strana. Rizici su
 * isključeni (obrnuta skala).
 */
export function selectStrongestWeakest(scores, categoryMetaById = null, n = 2) {
  const ranked = rankPositiveScores(scores, categoryMetaById);
  const row = (s) => ({
    categoryId: categoryIdOf(s),
    name: getScoreCategoryDisplayName(s, categoryMetaById),
    score: Number(s.score),
  });
  /* Popisi se ne preklapaju: s tri prikazane kategorije „najjače" su dvije,
     „slabija" jedna — inače bi ista kategorija stajala u oba retka, a slaba
     bila proglašena najjačom samo zato što je drugih malo. */
  const k = Math.min(n, Math.ceil(ranked.length / 2));
  const strongest = ranked.slice(0, k);
  const weakest = [...ranked]
    .sort((a, b) => Number(a.score) - Number(b.score))
    .filter((s) => !strongest.includes(s))
    .slice(0, n);
  return {
    strongest: strongest.map(row),
    weakest: weakest.map(row),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Nedostaci kao NALAZI S DOKAZOM (4.2 „Što to znači u praksi")
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Zračna udaljenost iznad koje odsutnost sadržaja u 15 min hoda jest nalaz.
 *
 * ZAŠTO PRAG: kategorija bez ijednog sadržaja u izokroni ali s najbližim na
 * 900 m je na rubu hoda, ne nedostatak lokacije — vlasnik je u ručno sređenom
 * izvještaju (Korajca 37) „Hitne službe, najbliže 908 m" izostavio, a
 * „Tržnica, najbliža na 1,13 km" naveo. 15 minuta hoda je ~1,2 km puta, a
 * zračni kilometar je redovito duži od toga po ulicama.
 */
export const FAR_FOR_WALK_KM = 1.0;

const capFirst = (s) => (s ? s.charAt(0).toLocaleUpperCase('hr-HR') + s.slice(1) : s);

/**
 * „Nedostaci" — rečenice s DOKAZOM, ne nazivi kategorija.
 *
 * Prije je ovdje stajao popis naziva („Noćni život i zabava, Tržnice…,
 * Praonice rublja"): ništa nije govorilo ZAŠTO je to nedostatak ni koliko je
 * daleko. Vlasnik je svaki put pisao rečenice ručno:
 *
 *   • Tržnica nije u pješačkom dosegu — najbliža je na 1,13 km.
 *   • Povišena cestovna buka — strategijska karta buke: Lday 65 dB, Lnight 55 dB.
 *   • Javni prijevoz nije u 5 minuta hoda — najbliže stajalište je na 471 m.
 *   • Srednja škola je na rubu dosega (1,02 km), a fakulteta u pješačkom dosegu nema.
 *
 * Svaka obitelj nalaza ulazi SAMO kad podatak postoji — drugi grad bez karte
 * buke ili bez izokrona jednostavno dobije kraći popis.
 *
 * SWOT „Slabosti" (`buildSwot`) ostaju svoj format („naziv — dokaz (ocjena)"):
 * ondje je ocjena dio tvrdnje. Brojke za dokaz čitaju se iz istih izvora
 * (`scoreReach`, `walkReachTable`), ne iz kopije.
 *
 * Obrnuta skala rizika: rizik ulazi samo preko `negativeCategoryIsAConcern`.
 *
 * @returns {string[]} najviše `max` rečenica; prazno kad nema nalaza
 */
export function buildPracticeCons({
  scores = [],
  categoryMetaById = null,
  scoreReach = null,
  walkReachTable = null,
  walkability = null,
  nearestEssentials = null,
  noiseFinding = null,
  education = null,
  essentials = [],
  max = 4,
} = {}) {
  const name = (s) => getScoreCategoryDisplayName(s, categoryMetaById);
  const rowFor = (cid) => (walkReachTable?.rows || []).find((r) => r.categoryId != null && Number(r.categoryId) === Number(cid));
  const nearestOutsideM = (s) => {
    const row = rowFor(categoryIdOf(s));
    if (row?.minDistanceM != null) return Number(row.minDistanceM);
    const nk = s?.nearestDistanceKm ?? s?.NearestDistanceKm;
    return nk === null || nk === undefined || nk === '' || !Number.isFinite(Number(nk)) ? null : Number(nk) * 1000;
  };

  /* Esencijali koji nisu u očekivanom vremenu hoda — „Javni prijevoz nije u 5
     minuta hoda". Računaju se PRVI, jer kategorija koju esencijal već pokriva
     ne smije isti nedostatak reći drugi put svojim imenom. */
  const essentialFindings = [];
  const coveredEssentials = [];
  (walkability?.rows || []).forEach((row) => {
    const def = (essentials || []).find((e) => e.key === row.key);
    if (!def?.finding) return;
    const minutes = def.finding.expectedMinutes || 15;
    const reached = minutes <= 5 ? row.t5 : minutes <= 10 ? row.t10 : row.t15;
    if (reached) return;
    const km = (nearestEssentials || []).find((e) => e.key === row.key)?.km;
    const dist = km != null ? distanceHr(km * 1000) : '';
    essentialFindings.push(
      `${def.finding.noun} nije u ${minutes} minuta hoda${dist ? ` — ${def.finding.nearest} na ${dist}` : ''}.`
    );
    if (!row.t15) coveredEssentials.push(def);
  });

  /* Kategorije s niskom ocjenom kojih NEMA u 15 min hoda, a najbliža je dalje
     od praga. Ocjena je ovdje samo filtar (< 5); tvrdnja je udaljenost. */
  const distanceFindings = [];
  const thinFindings = [];
  [...(scores || [])]
    .filter((s) =>
      !categoryShowsNegativeImpact(s)
      && countsTowardTotal(s)
      && Number.isFinite(Number(s?.score))
      && Number(s.score) < 5)
    .sort((a, b) => Number(a.score) - Number(b.score))
    .forEach((s) => {
      const label = name(s);
      const covered = coveredEssentials.some((def) =>
        essentialMatchesEntry({ categoryId: categoryIdOf(s), category: label, items: [] }, def, categoryMetaById));
      if (covered) return;
      const reach = reachForScore(scoreReach, s);
      const outsideM = nearestOutsideM(s);
      const inReach = reach?.measured ? reach.count : null;
      if (inReach === 0 || (inReach == null && outsideM != null)) {
        if (outsideM == null || outsideM < FAR_FOR_WALK_KM * 1000) return;
        distanceFindings.push(`${label}: izvan pješačkog dosega — najbliže je na ${distanceHr(outsideM)}.`);
      } else if (inReach > 0) {
        const near = reach.nearestKm != null ? `, najbliže na ${distanceHr(reach.nearestKm * 1000)}` : '';
        thinFindings.push(`${label}: slabija ponuda — ${inReach} u 15 minuta hoda${near}.`);
      }
    });

  /* Buka: izvor i pokazatelji iz nalaza o buci (A7.6) — razina se piše kao u
     tablici 1.x („65 dB"), ne izvodi iznova. */
  const noiseFindings = [];
  if (noiseFinding?.level === 'elevated') {
    const skb = noiseFinding.skb;
    if (skb?.overLimit?.length) {
      const adj = ZAGREB_SKB_NOISE_ADJ_HR[skb.transport];
      const levels = skb.overLimit.map((o) => `${o.slot} ${formatSkbDbCell(o.value, 'hr-HR')}`).join(', ');
      noiseFindings.push(`Povišena ${adj ? `${adj} ` : ''}buka — strategijska karta buke: ${levels}.`);
    } else if (noiseFinding.headline) {
      noiseFindings.push(noiseFinding.headline);
    }
  }

  const riskFindings = (scores || [])
    .filter((s) => negativeCategoryIsAConcern(s))
    .map((s) => {
      const nk = s?.nearestDistanceKm ?? s?.NearestDistanceKm;
      const near = nk != null && Number.isFinite(Number(nk)) ? ` — najbliže na ${distanceHr(Number(nk) * 1000)}` : '';
      return `Povišen rizik: ${name(s)}${near}.`;
    });

  /* Obrazovanje po razinama (1.5): razina dostupna tek na rubu dosega i
     razina koje u dosegu nema. Samo kad 1.5 broji po izokroni. */
  const educationFindings = [];
  if (education?.usingReach && Array.isArray(education.summary)) {
    const forms = (r) => EDU_SUBTYPE_FORMS_HR[r?.key];
    const edge = education.summary.filter((r) =>
      forms(r) && (r.count ?? 0) > 0 && r.nearestM != null && r.nearestM >= FAR_FOR_WALK_KM * 1000);
    const missing = education.summary.filter((r) => forms(r) && (r.count ?? 0) === 0);
    const edgeTxt = edge.map((r) => `${forms(r).singular.toLocaleLowerCase('hr-HR')} je na rubu dosega (${distanceHr(r.nearestM)})`);
    const missingTxt = missing.length > 0
      ? `${missing.map((r) => forms(r).genitive).join(' ni ')} u pješačkom dosegu nema`
      : '';
    const parts = [edgeTxt.join(', '), missingTxt].filter(Boolean);
    if (parts.length > 0) educationFindings.push(`${capFirst(parts.join(', a '))}.`);
  }

  /* Redoslijed kao u ručno sređenom izvještaju: najprije sadržaj koji fali,
     pa okoliš, pa dostupnost pješice i obrazovanje. Dvije udaljenosti najviše
     prije ostalog, da četiri tržnice ne istisnu buku. */
  return [
    ...distanceFindings.slice(0, 2),
    ...noiseFindings,
    ...riskFindings,
    ...essentialFindings,
    ...educationFindings,
    ...distanceFindings.slice(2),
    ...thinFindings,
  ].slice(0, max);
}

// ─────────────────────────────────────────────────────────────────────────────
// Ključni nalazi — naslovnica (Word, PDF) i „Sažetak analize" (web)
// ─────────────────────────────────────────────────────────────────────────────

const floorText = (floor) => (floor == null ? '' : floor === 0 ? 'prizemlje' : `${floor}. kat`);

/**
 * Šest redaka sažetka na naslovnici — ono što je vlasnik u pitch verziji
 * slagao ručno: Pješice, Osunčanost, Promet, Tržište, Na što pripaziti
 * („Rang" je maknut s naslovnice 27. 10. 2026. — v. niže).
 *
 * SVAKA STAVKA SAMO KAD PODATAK POSTOJI. Drugi grad bez karte buke, bez
 * hex-mreže ili bez ruta dobije kraću tablicu, ne „—" ni „nema podataka" na
 * mjestu gdje stavka nije ni trebala biti (skill config-over-code).
 *
 * Rečenice se slažu OVDJE — rendereri ih samo ispisuju. Zone i područja idu u
 * zagradu, ne u padež (v. `formatTopPercentile`): nazivi dolaze iz
 * konfiguracije u nominativu.
 *
 * BRAVA PO SEKCIJI: stavka sažima sekciju izvještaja i smije se pojaviti samo
 * kad je ta sekcija vidljiva (`sectionVisible` — Manager za Word/PDF, plaćene
 * sekcije za `/analiza`). Inače bi naslovnica izgovorila cijenu koju je
 * operater ugasio, ili kupcu pokazala ono što nije platio. `sections` na
 * stavci nosi ključeve iz `config/reportSections.js`.
 *
 * @returns {Array<{key: string, label: string, text: string, sections: string[]}>}
 */
export function buildKeyFindings({
  headlinePercentile = null,
  scoreBenchmark = null,
  walkability = null,
  walkReachTable = null,
  hiddenCategoryIds = [],
  solar = null,
  cityConnections = null,
  market = null,
  noiseFinding = null,
  earthquakeThreat = null,
  earthquake = null,
  scores = [],
  categoryMetaById = null,
  sectionVisible = () => true,
} = {}) {
  const out = [];
  const anyVisible = (keys) => keys.some((k) => sectionVisible(k));
  const push = (item) => { if (anyVisible(item.sections)) out.push(item); };

  /* „Rang" (Gornjih N % analiziranih mrežnih točaka …) više NIJE na
     naslovnici — odluka vlasnika 27. 10. 2026.: kupcu „mrežne točke" ne znače
     ništa, a rečenica je stajala odmah ispod ocjene kao da je objašnjava. Rang
     ostaje u 4.1/4.2 (`widerContext`), gdje ima kontekst. */

  // ── Pješice ─────────────────────────────────────────────────────────────
  if (walkability?.total) {
    const n = walkability.satisfiedAt15;
    const head = n === walkability.total
      ? `Svih ${n}/${walkability.total} osnovnih dnevnih sadržaja u 15 minuta hoda`
      : `${n}/${walkability.total} osnovnih dnevnih sadržaja u 15 minuta hoda`;
    const rows = walkReachTable?.basis === 'isochrone'
      ? [...(walkReachTable.rows || [])]
        .filter((r) => (r.inReach ?? 0) > 0 && !hiddenInReport(r, hiddenCategoryIds))
        .sort((a, b) => (b.inReach ?? 0) - (a.inReach ?? 0))
        .slice(0, 2)
      : [];
    const most = rows.length > 0
      ? `; u dosegu: ${rows.map((r) => `${String(r.category).toLocaleLowerCase('hr-HR')} (${r.inReach})`).join(', ')}`
      : '';
    push({ key: 'walk', label: 'Pješice', text: `${head}${most}.`, sections: ['walkability_15min', 'objects_in_reach'] });
  }

  // ── Osunčanost ──────────────────────────────────────────────────────────
  if (solar) {
    const facades = Array.isArray(solar.byFacade) ? solar.byFacade : [];
    const floor = floorText(solar.floor);
    if (facades.length >= 2) {
      const best = facades[0];
      const worst = facades[facades.length - 1];
      const side = (f) => compassSideAdjective(f.compassKey);
      const diff = Math.round((best.avgSunnyHours - worst.avgSunnyHours) * 10) / 10;
      if (side(best) && side(worst) && diff > 0) {
        push({
          key: 'solar',
          label: 'Osunčanost',
          sections: ['solar'],
          text: `${capFirst(side(best))} strana ${decHr(best.avgSunnyHours)} h izravnog sunca dnevno, `
            + `${side(worst)} ${decHr(worst.avgSunnyHours)} h${floor ? ` (${floor})` : ''}`
            + ` — razlika od ${decHr(diff)} h ovisno o strani zgrade.`,
        });
      }
    } else if (solar.scope === 'facade' && solar.facade?.compassLabel && Number.isFinite(Number(solar.avgMonthlySunnyHours))) {
      push({
        key: 'solar',
        label: 'Osunčanost',
        sections: ['solar'],
        text: `Pročelje ${solar.facade.compassLabel}: ${decHr(solar.avgMonthlySunnyHours)} h izravnog sunca dnevno${floor ? ` (${floor})` : ''}.`,
      });
    }
    /* Krov bez tlocrta zgrade se namjerno ne sažima: izmjerena je točka, ne
       stan — na naslovnici bez napomene to bi se pročitalo kao stan. */
  }

  // ── Promet ──────────────────────────────────────────────────────────────
  const centre = centerConnection(cityConnections);
  if (centre && (centre.car?.minutes != null || centre.transit?.minutes != null)) {
    const where = String(centre.label || '').split(' — ')[0].trim() || 'Centar grada';
    const sample = CONNECTION_SAMPLES.find((s) => s.key === CENTER_TRANSIT_SAMPLE);
    const parts = [];
    if (centre.car?.minutes != null) {
      parts.push(`${formatTravelMinutes(centre.car.minutes)} automobilom (${cityConnections.typicalCarLabel || TYPICAL_CAR_LABEL})`);
    }
    if (centre.transit?.minutes != null) {
      parts.push(`${formatTravelMinutes(centre.transit.minutes)} javnim prijevozom${sample?.phrase ? ` ${sample.phrase}` : ''}`);
    }
    push({ key: 'transport', label: 'Promet', text: `${where} ${parts.join(', ')}.`, sections: ['center_distance', 'public_transport', 'traffic_forecasts'] });
  }

  // ── Tržište ─────────────────────────────────────────────────────────────
  if (market?.hasMedian && market.medianPricePerM2Formatted) {
    const stat = capFirst(market.statLabel || 'medijan');
    const area = market.areaLabel && market.areaLabel !== '—' ? ` (${market.areaLabel})` : '';
    const range = market.rangePricePerM2;
    const count = Number(market.listingCount) || 0;
    const tail = range
      ? `; polovica od ${count} oglasa između ${Number(range.p25).toLocaleString('hr-HR')} i ${Number(range.p75).toLocaleString('hr-HR')} €/m²`
      : count > 0 ? `; uzorak ${count} oglasa` : '';
    push({
      key: 'market',
      label: 'Tržište',
      sections: ['market_prices'],
      text: `${stat} traženih cijena ${market.medianPricePerM2Formatted}${area}${tail}.`,
    });
  }

  // ── Na što pripaziti ────────────────────────────────────────────────────
  const watch = [];
  if (noiseFinding?.level === 'elevated' && sectionVisible('noise')) {
    const skb = noiseFinding.skb;
    if (skb?.overLimit?.length) {
      const adj = ZAGREB_SKB_NOISE_ADJ_HR[skb.transport];
      const first = skb.overLimit[0];
      watch.push(`${capFirst(adj ? `${adj} buka` : 'buka')} ${first.slot} ${formatSkbDbCell(first.value, 'hr-HR')}`);
    } else {
      watch.push('povišena buka (v. nalaz o buci)');
    }
  }
  if (earthquakeThreat && earthquake?.intenzitet && sectionVisible('earthquake')) {
    const roman = String(earthquake.intenzitet).match(/\b([IVX]{1,5})\b/)?.[1];
    const scale = String(earthquake.intenzitet).match(/(MCS|MSK|EMS)/)?.[1];
    watch.push(roman
      ? `seizmička zona ${roman}${/viš/i.test(earthquake.intenzitet) ? '+' : ''}${scale ? ` ${scale}` : ''}`
      : `seizmička ugroženost (${earthquake.intenzitet})`);
  }
  if (sectionVisible('env_risks')) {
    (scores || [])
      .filter((s) => negativeCategoryIsAConcern(s))
      .forEach((s) => watch.push(`povišen rizik: ${getScoreCategoryDisplayName(s, categoryMetaById)}`));
  }
  if (watch.length > 0) {
    out.push({ key: 'watch', label: 'Na što pripaziti', text: `${capFirst(watch.join('; '))}.`, sections: ['noise', 'earthquake', 'env_risks'] });
  }

  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// One entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything section 4 needs, in one object. Renderers pick what they show;
 * none of them recompute.
 */
export function buildConclusion({
  totalScore = null,
  percentileRank = null,
  zonePercentiles = null,
  primaryZoneKey = null,
  zoneLabel = null,
  benchmarkCount = null,
  scores = [],
  /* Kategorije koje izvještaj PRIKAZUJE (bez `ShowInReport = false`). Profili
     i usporedbe računaju se nad svim ocjenama — skrivanje ne mijenja brojke —
     ali naslovna rečenica verdikta smije imenovati samo prikazanu kategoriju. */
  displayScores = null,
  pros = [],
  cons = [],
  categoryMetaById = null,
  walkability = null,
  market = null,
  greenCoveragePercent = null,
  extraThreats = [],
  amenitiesByCategory = [],
  visibleSections = null,
  scoreReach = null,
} = {}) {
  /* A2: tablica profila i „Za koga je ova lokacija" odgovarale su na isto
     pitanje jedna ispod druge. Spajanje je ODLUKA MODELA, ne renderera — inače
     bi svaki od četiri renderera morao sam odlučiti što izostaviti, a to je
     točno kako je nastalo sve ovo ponavljanje. */
  const merged = mergeAudienceIntoProfiles(
    computeLifestyleProfiles(scores, categoryMetaById).slice(0, 3),
    buildAudienceFit({ scores, greenCoveragePercent, categoryMetaById })
  );

  return {
    verdict: buildScoreVerdict({ totalScore, percentileRank, zonePercentiles, primaryZoneKey, zoneLabel, benchmarkCount, scores: displayScores ?? scores, categoryMetaById }),
    walkability: walkability
      ? { ...walkability, verdict: buildWalkabilityVerdict(walkability) }
      : null,
    profiles: merged.profiles,
    swot: buildSwot({ pros, cons, scores, categoryMetaById, walkability, market, zonePercentiles, greenCoveragePercent, extraThreats, amenitiesByCategory, visibleSections, scoreReach }),
    audience: merged.audience,
    riskCategories: (scores || []).filter((s) => categoryShowsNegativeImpact(s)).length,
  };
}
