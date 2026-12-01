/**
 * Narativ nad ocjenama (PLAN-narativ-ocjene / Z0 u PLAN-analiza-v5).
 *
 * Povod je vlasnikova prijava: „Najizrazitija strana je koncertna dvorana
 * (10.0/10)". Brojka je točna — ocjena 10.0 znači samo da je kategorija
 * zasićena, a za nišnu kategoriju operater s razlogom postavi TopNPois = 1 —
 * neozbiljan je zaključak koji se iz nje izvukao. Zato se popravak radi u
 * narativu: naslovna rečenica smije imenovati samo kategoriju s oznakom iz
 * `HEADLINE_SEMANTIC_TAGS`, popis prednosti je jedan za sva tri renderera i
 * deterministički je poredan.
 *
 * Svaki test ovdje je dokazano padanje kad se popravak makne — načini su
 * zapisani uz pojedini test.
 */

import {
  buildScoreVerdict,
  selectPros,
  pickHeadlineScore,
  rankPositiveScores,
  buildSwot,
  buildAudienceFit,
  mergeAudienceIntoProfiles,
  HEADLINE_SEMANTIC_TAGS,
} from './reportConclusion';
/* Oblik meta je onakav kakav ga `categoryMetaFromGroups` gradi iz odgovora
   `get-points` (i kakav `getAllConfigurations` daje internom alatu). Oznake su
   prave vrijednosti iz add-category-semantic-tags.sql — ne izmišljeni ključevi,
   jer upravo vokabular odlučuje tko smije biti naslov. */
const META = {
  10: { id: 10, userFriendlyName: 'Koncertne dvorane', semanticTags: [] },
  2: { id: 2, userFriendlyName: 'Trgovine', semanticTags: ['walkability-shops'] },
  19: { id: 19, userFriendlyName: 'Javni prijevoz', semanticTags: ['transport', 'walkability-transit'] },
  15: { id: 15, userFriendlyName: 'Parkovi', semanticTags: ['green', 'walkability-parks'] },
  13: { id: 13, userFriendlyName: 'Zdravstvo', semanticTags: ['walkability-health'] },
  34: { id: 34, userFriendlyName: 'Klizišta', semanticTags: ['risk-natural-hazards'] },
};

const row = (categoryId, categoryName, score, extra = {}) => ({
  categoryId, categoryName, score, count: extra.count ?? 3, ...extra,
});

describe('naslovna rečenica birа oznaku, ne samo najvišu ocjenu', () => {
  it('niša s 10.0 bez oznake ne postaje naslov; naslov uzima označena kategorija', () => {
    /* Dokaz da pada: vrati stari `buildVerdictHighlight` (izbor po najvišoj
       ocjeni bez oznaka) — rečenica bi ponovno nosila koncertnu dvoranu. */
    const verdict = buildScoreVerdict({
      totalScore: 9.2,
      scores: [
        row(10, 'Koncertne dvorane', 10.0, { count: 1 }),
        row(2, 'Trgovine', 8.6, { count: 24 }),
      ],
      categoryMetaById: META,
    });
    expect(verdict.highlight).toMatch(/Najizrazitija strana je trgovine \(8,6\/10\)/);
    expect(verdict.highlight).not.toMatch(/koncertn/i);
    expect(verdict.text).toContain(verdict.highlight);
  });

  it('kategorija isključena iz ukupne ocjene ne objašnjava ocjenu', () => {
    /* Dokaz da pada: makni `countsTowardTotal` iz `rankPositiveScores` —
       trgovine bi se vratile u naslov i u popis prednosti. */
    const scores = [
      row(2, 'Trgovine', 10.0, { includeInTotals: false }),
      row(15, 'Parkovi', 7.5),
    ];
    const verdict = buildScoreVerdict({
      totalScore: 8.1, scores, categoryMetaById: META,
    });
    expect(verdict.highlight).not.toMatch(/trgovin/i);
    expect(verdict.highlight).toMatch(/parkov/i);

    const pros = selectPros(scores, META);
    expect(pros.map((s) => s.categoryName)).toEqual(['Parkovi']);

    // I SWOT „Snage" (koje jedu pros) moraju poštivati isti filtar.
    const swot = buildSwot({ pros, cons: [], scores });
    expect(swot.strengths.join(' ')).not.toMatch(/trgovin/i);
  });
});

describe('deterministički poredak — isti ulaz, isti pobjednik', () => {
  const a = row(2, 'Trgovine', 10.0, { count: 24 });
  const b = row(19, 'Javni prijevoz', 10.0, { count: 18 });

  it('dvije kategorije s identičnom ocjenom imaju uvijek istog pobjednika', () => {
    /* Dokaz da pada: vrati poredak samo po ocjeni (stari `.sort`) — tada
       pobjednika bira redoslijed ulaznog polja i `reverse()` mijenja naslov. */
    const forward = pickHeadlineScore([a, b], META);
    const backward = pickHeadlineScore([b, a], META);
    expect(forward.categoryId).toBe(backward.categoryId);
    expect(forward.categoryId).toBe(2); // više sadržaja pobjeđuje, ne redak u nizu

    expect(selectPros([a, b], META).map((s) => s.categoryId))
      .toEqual(selectPros([b, a], META).map((s) => s.categoryId));
  });

  it('bez broja sadržaja razrješuje naziv, opet uvijek isti', () => {
    const x = row(2, 'Trgovine', 9.0);
    const y = row(15, 'Parkovi', 9.0);
    const fwd = rankPositiveScores([x, y], META).map((s) => s.categoryId);
    const bwd = rankPositiveScores([y, x], META).map((s) => s.categoryId);
    expect(fwd).toEqual(bwd);
    expect(fwd).toEqual([...fwd].sort((p, q) => META[p].userFriendlyName.localeCompare(META[q].userFriendlyName, 'hr')));
  });
});

describe('kad ništa ne zaslužuje naslov — nema ni rečenice', () => {
  it('samo neoznačene kategorije: highlight je null, ništa se ne vraća kao rezerva', () => {
    /* Dokaz da pada: vrati staru logiku (najviša bilo koja) — highlight bi
       bio „Najizrazitija strana je koncertne dvorane", upravo prijava. */
    const verdict = buildScoreVerdict({
      totalScore: 8.8,
      scores: [row(10, 'Koncertne dvorane', 10.0, { count: 1 })],
      categoryMetaById: META,
    });
    expect(verdict.highlight).toBeNull();
    expect(verdict.text).not.toMatch(/koncertn/i);
    expect(verdict.text).not.toMatch(/Najizrazitija|Najjača/);
  });
});

describe('rizične kategorije ostaju isključene (obrnuta skala)', () => {
  it('klizišta s 10.0 nisu ni prednost ni naslov', () => {
    /* Dokaz da pada: makni `categoryShowsNegativeImpact` iz
       `rankPositiveScores` — klizišta bi se vratila u popis prednosti. */
    const scores = [
      row(34, 'Klizišta', 10.0, { isNegative: true, negativeImpactApplies: false }),
      row(2, 'Trgovine', 8.0),
    ];
    const pros = selectPros(scores, META);
    expect(pros.map((s) => s.categoryName)).toEqual(['Trgovine']);
    expect(pickHeadlineScore(scores, META).categoryId).toBe(2);

    const verdict = buildScoreVerdict({ totalScore: 8.0, scores, categoryMetaById: META });
    expect(verdict.highlight).not.toMatch(/klizišt/i);
  });
});

describe('popis oznaka za naslov', () => {
  it('pokriva obitelji iz stvarne konfiguracije, ne risk-*', () => {
    /* Vokabular je iz add-category-semantic-tags.sql. Dokaz da pada: izbaci
       bilo koju obitelj s popisa — kategorija s njom izgubi pravo na naslov. */
    expect(HEADLINE_SEMANTIC_TAGS).toEqual(
      expect.arrayContaining(['walkability', 'transport', 'education', 'green'])
    );
    expect(HEADLINE_SEMANTIC_TAGS).not.toContain('risk');
  });

  it('podudara se i na prefiks obitelji (education-primary je obrazovanje)', () => {
    const meta = { 24: { id: 24, userFriendlyName: 'OŠ', semanticTags: ['education-primary'] } };
    expect(pickHeadlineScore([row(24, 'OŠ', 9)], meta).categoryId).toBe(24);
  });
});

/* ── Percentil koji ne postoji ────────────────────────────────────────────── */

/**
 * Nađeno na PRODUKCIJI, na živoj analizi Ilice 100:
 *
 *   „Prema dostupnosti sadržaja ovo je dobra lokacija (8.8/10).
 *    Bolja je od 0 % usporedivih lokacija."
 *
 * Kupčev put percentile uopće ne šalje — `CustomerResultScreen` gradi
 * `scoresData` samo od ocjena i ukupne ocjene, a percentili postoje jedino u
 * hex/hybrid načinu. `Number(null)` je 0, `Number.isFinite(0)` je true, pa je
 * prazan podatak ulazio kao izmjerena nula i lagao dvaput: rečenicom, i time
 * što je razred srozao s „vrlo dobra" na „dobra".
 *
 * PROVJERENO DA PADAJU: vraćanjem `.map(Number).filter(Number.isFinite)` pada
 * prvi i treći test; brisanjem ljestvice bez percentila pada drugi.
 */
describe('percentil koji nije izmjeren', () => {
  const verdict = (over = {}) => buildScoreVerdict({
    totalScore: 8.8, percentileRank: null, zonePercentiles: null, ...over,
  });

  it('bez percentila NEMA rečenice o usporedbi', () => {
    const v = verdict();
    expect(v.percentile).toBeNull();
    expect(v.text ?? '').not.toMatch(/0 %/);
    expect(v.text ?? '').not.toMatch(/usporedivih lokacija/);
  });

  it('bez percentila 8,8 ne pada u isti razred kao 6,0', () => {
    // Ljestvica bez percentila je jedan stupanj konzervativnija, ali ne smije
    // izjednačiti lokaciju s 8,8 i onu sa 6,0.
    expect(verdict().label).toBe('vrlo dobra');
    expect(verdict({ totalScore: 6.0 }).label).not.toBe('vrlo dobra');
  });

  it('NIKAD ne tvrdi „izvrsna" bez usporedbe', () => {
    // Najviši razred tvrdi POLOŽAJ MEĐU LOKACIJAMA — bez percentila to nitko
    // nije izmjerio.
    expect(verdict({ totalScore: 10 }).key).not.toBe('excellent');
  });

  it('STVARNA nula i dalje prolazi — to je mjerenje, ne izostanak', () => {
    /* Lokacija koja je doista lošija od svih legitimno ima percentil 0 i to se
       mora smjeti reći. Popravak koji bi jednostavno odbacio nulu sakrio bi
       najgori mogući nalaz. */
    const v = verdict({ totalScore: 4.2, percentileRank: 0 });
    expect(v.percentile).toBe(0);
    expect(v.text).toMatch(/0 %/);
  });

  it('percentil iz zona se poštuje kao i izravni', () => {
    const v = verdict({ zonePercentiles: { grad: 92 } });
    expect(v.percentile).toBe(92);
    expect(v.key).toBe('excellent');
  });

  it('zona s praznim vrijednostima ne postaje nula', () => {
    expect(verdict({ zonePercentiles: { grad: null, cetvrt: undefined } }).percentile).toBeNull();
  });
});

describe('prilike koje prepričavaju vidljivu sekciju ne ulaze u SWOT (A5/A4)', () => {
  const WALK = { total: 6, satisfiedAt15: 6, rows: [] };
  const scores = [
    row(19, 'Javni prijevoz', 10.0, { count: 18 }),
    row(15, 'Parkovi', 9.0, { count: 12 }),
  ];

  it('s deklariranim sekcijama prilike o prijevozu i zelenilu izostaju', () => {
    /* Dokaz da pada: makni `visible(...)` čuvare u `buildSwot` — prilike se
       vrate i test prijavi oba pokazatelja. */
    const swot = buildSwot({
      scores,
      categoryMetaById: META,
      visibleSections: ['walkability_15min', 'public_transport', 'parks_greenery', 'market_prices'],
    });
    const joined = swot.opportunities.join(' ');
    expect(joined).not.toMatch(/javnim prijevozom/i);
    expect(joined).not.toMatch(/zelenila/i);
  });

  it('bez deklaracije (interni put) prilike ostaju — ponašanje kakvo je bilo', () => {
    const swot = buildSwot({ scores, categoryMetaById: META });
    const joined = swot.opportunities.join(' ');
    expect(joined).toMatch(/javnim prijevozom/i);
    expect(joined).toMatch(/zelenila/i);
  });

  it('walkability prilika izlazi kad je 15-minutna sekcija vidljiva (A4)', () => {
    const swot = buildSwot({
      scores: [],
      walkability: WALK,
      visibleSections: ['walkability_15min'],
    });
    expect(swot.opportunities.join(' ')).not.toMatch(/pješice \(15 min\)/);

    // Isti podatak, sekcija NIJE vidljiva (npr. DOCX bez tablice) — prilika
    // tada ima smisla i ostaje.
    const swotElsewhere = buildSwot({ scores: [], walkability: WALK });
    expect(swotElsewhere.opportunities.join(' ')).toMatch(/pješice \(15 min\)/);
  });
});

describe('razlog za publiku seli u tablicu profila (A2)', () => {
  /* Ista tri profila stajala su dvaput na istoj stranici, dvadeset redaka
     jedan od drugoga — jednom kao rečenice („Za koga je ova lokacija"), jednom
     kao tablica s ocjenom („Kome najviše odgovara"). Oba su izvedena iz istog
     `scores`, istom tehnikom. */
  const audience = {
    idealFor: [
      'Obitelji s djecom — dobra pokrivenost obrazovnim ustanovama i zelenim površinama.',
      'One koji cijene živu gradsku ponudu i noćni život.',
    ],
    notIdealFor: ['Osobe koje traže mir.'],
    entries: [
      { key: 'family', label: 'Obitelji s djecom', reason: 'dobra pokrivenost obrazovnim ustanovama i zelenim površinama' },
      { key: null, label: 'One koji cijene živu gradsku ponudu i noćni život', reason: null },
    ],
  };

  it('razlog ulazi u redak profila i izlazi iz popisa', () => {
    /* Dokaz da pada: vrati `profiles: computeLifestyleProfiles(...)` i
       `audience: buildAudienceFit(...)` u `buildConclusion` bez spajanja —
       `whyHere` nestane, a rečenica se vrati u `idealFor`. */
    const { profiles, audience: out } = mergeAudienceIntoProfiles(
      [{ key: 'family', label: 'Obitelj s djecom', score: 9.9 }],
      audience
    );
    expect(profiles[0].whyHere).toBe('dobra pokrivenost obrazovnim ustanovama i zelenim površinama');
    expect(out.idealFor.join(' ')).not.toMatch(/Obitelji s djecom/);
  });

  it('publika bez svojeg retka OSTAJE u popisu', () => {
    // „Noćni život" nije profil — nema redak u koji bi se preselio, pa mora
    // ostati rečenica. Inače bi se tvrdnja tiho izgubila.
    const { audience: out } = mergeAudienceIntoProfiles(
      [{ key: 'family', label: 'Obitelj s djecom', score: 9.9 }],
      audience
    );
    expect(out.idealFor.join(' ')).toMatch(/noćni život/);
  });

  it('publika čiji profil NIJE u tablici zadržava rečenicu', () => {
    /* `computeLifestyleProfiles` odbacuje profil s manje od dva pogođena
       područja, a `buildConclusion` reže na tri. Publika koja tako ispadne
       mora zadržati svoju rečenicu — inače uklanjanje ponavljanja postaje
       uklanjanje podatka. */
    const { profiles, audience: out } = mergeAudienceIntoProfiles(
      [{ key: 'senior', label: 'Stariji', score: 7.1 }],
      audience
    );
    expect(profiles[0].whyHere).toBeUndefined();
    expect(out.idealFor.join(' ')).toMatch(/Obitelji s djecom/);
  });

  it('notIdealFor se ne dira', () => {
    const { audience: out } = mergeAudienceIntoProfiles([], audience);
    expect(out.notIdealFor).toEqual(['Osobe koje traže mir.']);
  });

  it('buildAudienceFit i dalje daje ISTE rečenice kao prije spajanja', () => {
    /* Četiri renderera čitaju `idealFor` kao popis nizova. Promjena u obliku
       smjela se dogoditi samo unutar modula — tekst mora ostati znak po znak. */
    const scores = [
      row(19, 'Javni prijevoz', 9.0),
      row(2, 'Trgovine', 8.0),
      row(13, 'Zdravstvo', 8.0),
    ];
    const fit = buildAudienceFit({ scores, categoryMetaById: META });
    expect(fit.idealFor).toContain('Starije osobe — zdravstvo i svakodnevna opskrba u blizini.');
  });
});
