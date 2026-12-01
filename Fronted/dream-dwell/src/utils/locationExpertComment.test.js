/**
 * Stručni komentar — što smije izgovoriti, a što je već rečeno (A3, B1).
 *
 * Svaki test ovdje je dokazano padajući; način je zapisan uz test.
 */

import {
  buildLocationExpertComment,
  topPercentFromPercentile,
  formatTopPercentile,
} from './locationExpertComment';

const base = { totalScore: 8.8, percentileRank: null };

describe('ukupnu ocjenu izgovara jedno mjesto (A3)', () => {
  it('kad verdikt već stoji na stranici, komentar NE ponavlja brojku', () => {
    /* Dokaz da pada: vrati `templates = variants.withScore` bezuvjetno u
       `buildLocationExpertComment` — „8.8/10" se vrati u komentar. */
    const c = buildLocationExpertComment({ ...base, scoreAlreadyStated: true });
    expect(c).not.toMatch(/8[.,]8/);
    expect(c).not.toMatch(/\/10/);
    // Rečenica i dalje mora nešto TVRDITI, ne samo izostaviti brojku.
    expect(c.length).toBeGreaterThan(30);
  });

  it('bez verdikta komentar ostaje jedini nositelj ocjene i izgovara je', () => {
    // `impression` je zasebna plaćena sekcija. Kupcu koji je nije uzeo
    // izostavljanje brojke ne bi uklonilo ponavljanje nego podatak.
    const c = buildLocationExpertComment({ ...base, scoreAlreadyStated: false });
    expect(c).toMatch(/8,8\/10/);
  });

  it('ista adresa daje istu rečenicu u obje verzije (bez lutrije)', () => {
    /* Sjeme se ne smije razlikovati između verzija: ista lokacija u DOCX-u i na
       ekranu mora dati ISTU tvrdnju, inače razlika izgleda kao nalaz. */
    const withS = buildLocationExpertComment({ totalScore: 7.4, percentileRank: 80 });
    const without = buildLocationExpertComment({ totalScore: 7.4, percentileRank: 80, scoreAlreadyStated: true });
    expect(withS).toMatch(/gornjih 20 %/);
    expect(without).toMatch(/gornjih 20 %/);
  });

  it('bez ocjene zastavica ništa ne mijenja', () => {
    const a = buildLocationExpertComment({ totalScore: null, percentileRank: null });
    const b = buildLocationExpertComment({ totalScore: null, percentileRank: null, scoreAlreadyStated: true });
    expect(a).toBe(b);
  });
});

describe('izostanak podatka nije izmjerena nula', () => {
  /* Ovo je našao test iznad, ne pregled koda: `Number(null)` je 0 i
     `Number.isFinite(0)` je true, pa je prazan podatak prolazio kao mjerenje.
     Isti previd je već bio popravljen u `buildScoreVerdict` i `marketPrices`;
     ovdje je preživio jer modul do sada nije imao testove. */

  it('lokacija bez ocjene NE dobiva „Ocjena 0.0/10"', () => {
    /* Dokaz da pada: vrati `const hasScore = Number.isFinite(Number(totalScore))`
       — komentar se vrati na „Ocjena 0.0/10 ukazuje na lokaciju s izraženijim
       ograničenjima" za lokaciju o kojoj ne znamo ništa. */
    const c = buildLocationExpertComment({ totalScore: null, percentileRank: null });
    expect(c).not.toMatch(/0[.,]0\/10/);
    expect(c).toMatch(/djelomičnu procjenu/);
  });

  it('lokacija bez percentila NE dobiva „top 100%"', () => {
    /* Dokaz da pada: makni provjeru na null u `topPercentFromPercentile` —
       vrati se „top 100 % lokacija (Zagreb i okolica)", što ne znači ništa. */
    expect(topPercentFromPercentile(null)).toBeNull();
    expect(topPercentFromPercentile(undefined)).toBeNull();
    expect(topPercentFromPercentile('')).toBeNull();
    expect(formatTopPercentile(null)).toBeNull();
    const c = buildLocationExpertComment({ totalScore: 8.8, percentileRank: null });
    expect(c).not.toMatch(/top 100 ?%/);
  });

  it('STVARNA nula i dalje prolazi — to je mjerenje, ne izostanak', () => {
    // Lokacija lošija od svih legitimno ima percentil 0, i to se mora smjeti reći.
    expect(topPercentFromPercentile(0)).toBe(100);
    const c = buildLocationExpertComment({ totalScore: 0, percentileRank: 0 });
    expect(c).toMatch(/0,0\/10/);
  });
});

describe('rizici: komentar ne proturječi SWOT-u (B1)', () => {
  it('buka iz druge tablice ulazi u komentar', () => {
    /* Dokaz da pada: makni granu `extraThreats` — komentar se vrati na
       „Analiza nije izdvojila povećane okolišne rizike" dok SWOT javlja buku. */
    const c = buildLocationExpertComment({
      ...base,
      extraThreats: ['Cestovni promet, Lden ≥ 75 dB (strategijska karta buke).'],
    });
    expect(c).toMatch(/75 dB/);
    expect(c).not.toMatch(/nije izdvojila/);
  });

  it('bodovani rizik i okolišna prijetnja stoje JEDNO UZ DRUGO', () => {
    // Različite vrste nalaza — ocijenjena kategorija i tvrdnja iz druge
    // tablice. Jedno ne smije zamijeniti drugo.
    const c = buildLocationExpertComment({
      ...base,
      riskNames: ['Klizišta'],
      extraThreats: ['Cestovni promet, Lden ≥ 75 dB (strategijska karta buke).'],
    });
    expect(c).toMatch(/Klizišta/);
    expect(c).toMatch(/75 dB/);
  });

  it('kad su OBA izvora prazna, rečenica o nepostojanju rizika se smije izreći', () => {
    const c = buildLocationExpertComment({ ...base, riskNames: [], extraThreats: [] });
    expect(c).toMatch(/nije izdvojila/);
  });

  it('bodovani rizik bez okolišnih prijetnji NE tvrdi da rizika nema', () => {
    const c = buildLocationExpertComment({ ...base, riskNames: ['Klizišta'], extraThreats: [] });
    expect(c).toMatch(/Klizišta/);
    expect(c).not.toMatch(/nije izdvojila/);
  });
});
