/**
 * Buka — jedan nalaz iz četiri izvora (A7.6).
 *
 * Povod: na prodanoj stranici je SWOT javljao 75 dB, a stručni komentar dva
 * odlomka niže tvrdio „Analiza nije izdvojila povećane okolišne rizike". Nisu
 * lagali — gledali su različite izvore i nitko ih nije usklađivao.
 *
 * Svaki test je dokazano padajući; način je zapisan uz test.
 */

import { buildNoiseFinding, formatNoiseClass, NOISE_LIMITS_DB } from './noiseFinding';

const skb = (db) => ({ noiseRazinaDb: db });
const LOUD_ROAD = skb({ cesta: { Lday: 75, Lden: 75, Leve: 75, Lnight: 68 } });
const QUIET = skb({ cesta: { Lday: 52, Lden: 55, Leve: 50, Lnight: 45 } });

describe('izvori se zbrajaju u jedan nalaz', () => {
  it('karta iznad praga daje nalaz s pokazateljem i vrijednošću', () => {
    /* Dokaz da pada: vrati staru rečenicu „Povišena buka na lokaciji (vidi
       stratešku kartu buke i napomene)" — nestanu i pokazatelj i brojka, a
       upozorenje ostaje tri retka iznad tablice punih brojki. */
    const f = buildNoiseFinding({ noiseSkb: LOUD_ROAD });
    expect(f.level).toBe('elevated');
    expect(f.headline).toMatch(/strategijska karta buke: cestovni promet/);
    expect(f.headline).toMatch(/≥ 75 dB/);
  });

  it('razina se piše kao RAZRED, ne kao decimala', () => {
    /* SKB objavljuje klasificirane poligone (…, 70–74, ≥ 75) i iz odgovora se
       čita donja granica. „75,0 dB" tvrdi mjerenje na desetinku koje izvor
       nema. */
    expect(formatNoiseClass(75)).toBe('≥ 75 dB');
    expect(buildNoiseFinding({ noiseSkb: LOUD_ROAD }).headline).not.toMatch(/75[.,]0/);
  });

  it('prag je PO POKAZATELJU — noćni je niži', () => {
    /* Dokaz da pada: postavi sve pragove na 65 — Lnight 60 prestane biti nalaz,
       iako je lokacija noću glasna. */
    expect(NOISE_LIMITS_DB.Lnight).toBeLessThan(NOISE_LIMITS_DB.Lden);
    const nightOnly = skb({ cesta: { Lday: 60, Lden: 62, Leve: 58, Lnight: 60 } });
    const f = buildNoiseFinding({ noiseSkb: nightOnly });
    expect(f.level).toBe('elevated');
    expect(f.headline).toMatch(/Lnight/);
  });

  it('uzima NAJGLASNIJI prekoračitelj, ne prvi', () => {
    // Inače bi nalaz ovisio o redoslijedu ključeva u odgovoru servera.
    const mixed = skb({
      cesta: { Lden: 68 },
      tramvaj: { Lden: 79 },
    });
    expect(buildNoiseFinding({ noiseSkb: mixed }).headline).toMatch(/79 dB/);
  });
});

describe('kad se izvori ne slažu, to se PIŠE — ne bira', () => {
  it('karta šuti, napomena upozorava — navode se oba', () => {
    /* Ovo je pravilo zbog kojeg cijeli modul postoji. Tiho odabrati jedan izvor
       je isti previd zbog kojeg je komentar tvrdio da rizika nema.

       Dokaz da pada: vrati `if (worst) … else if (fromNote) …` — grana `else`
       je birala jedan izvor i drugi se više nije spominjao. */
    const f = buildNoiseFinding({
      noiseSkb: QUIET,
      locationNotes: [{ displayName: 'Buka', note: 'Registriran povišen nivo buke' }],
    });
    expect(f.disagreement).toBe(true);
    expect(f.headline).toMatch(/registriran povišen nivo buke/);
    expect(f.headline).toMatch(/Izvori se razilaze/);
    expect(f.headline).toMatch(/ne prelazi granicu/);
  });

  it('karta viče, planski sloj kaže da smo izvan zone — navode se oba', () => {
    const f = buildNoiseFinding({
      noiseSkb: LOUD_ROAD,
      zoneChecks: [{ label: 'Područje ugroženo bukom', status: 'Nije u blizini' }],
    });
    expect(f.disagreement).toBe(true);
    expect(f.headline).toMatch(/≥ 75 dB/);
    expect(f.headline).toMatch(/planski sloj/);
  });

  it('kad se svi slažu, nema rečenice o neslaganju', () => {
    const f = buildNoiseFinding({
      noiseSkb: LOUD_ROAD,
      zoneChecks: [{ label: 'Područje ugroženo bukom', status: 'Unutar zone' }],
    });
    expect(f.disagreement).toBe(false);
    expect(f.headline).not.toMatch(/razilaze/);
  });

  it('svi izvori se navode, i oni koji buku NE prijavljuju', () => {
    // Neslaganje je nalaz, ne šum koji treba sakriti.
    const f = buildNoiseFinding({
      noiseSkb: QUIET,
      zoneChecks: [{ label: 'Područje ugroženo bukom', status: 'Unutar zone' }],
    });
    expect(f.sources.map((s) => s.key).sort()).toEqual(['skb', 'zone']);
  });
});

describe('bodovana kategorija buke ulazi u nalaz', () => {
  /* Legenda ispod tablice ocjena kupcu obećava buku kao bodovanu kategoriju s
     obrnutom skalom. Ako takva kategorija postoji, mora se i pojaviti — inače
     legenda opisuje nešto čega u izvještaju nema. */
  const noiseCat = (score) => ({
    categoryId: 40, categoryName: 'Buka prometa', score, isNegative: true, negativeImpactApplies: true,
  });

  it('kategorija s niskom ocjenom je povišen rizik (obrnuta skala)', () => {
    /* Kod rizika visoka ocjena znači da je izvor DALEKO. Test bi prošao i s
       obrnutim uvjetom da nema drugog slučaja ispod. */
    const f = buildNoiseFinding({ scores: [noiseCat(3)] });
    expect(f.level).toBe('elevated');
    expect(f.sources[0].says).toMatch(/povišen rizik/);
  });

  it('ista kategorija s visokom ocjenom NIJE rizik', () => {
    const f = buildNoiseFinding({ scores: [noiseCat(9.5)] });
    expect(f.level).toBe('normal');
    expect(f.headline).toBeNull();
  });
});

describe('prazno ≠ tiho', () => {
  it('bez ijednog izvora nalaz je „nepoznato", bez rečenice', () => {
    const f = buildNoiseFinding({});
    expect(f.level).toBe('unknown');
    expect(f.headline).toBeNull();
    expect(f.sources).toEqual([]);
  });

  it('karta ispod praga ne tvrdi da je tiho', () => {
    /* Karta ne mjeri tišinu nego razrede iznad praga. „Buka je normalna" nije
       tvrdnja koju ovi podaci podupiru, pa nema rečenice — ali izvor se i dalje
       navodi, jer je odgovorio. */
    const f = buildNoiseFinding({ noiseSkb: QUIET });
    expect(f.level).toBe('normal');
    expect(f.headline).toBeNull();
    expect(f.sources).toHaveLength(1);
  });

  it('sloj bez podataka se ne broji kao izvor', () => {
    const f = buildNoiseFinding({
      noiseSkb: skb({ cesta: { Lday: null, Lden: null } }),
      zoneChecks: [{ label: 'Područje ugroženo bukom', status: 'Nema podataka' }],
    });
    expect(f.sources).toEqual([]);
    expect(f.level).toBe('unknown');
  });
});

describe('rečenica kakvu je vlasnik ručno ispravljao (pitch Korajca 37)', () => {
  const KORAJCA = skb({ cesta: { Lday: 65, Lden: 65, Leve: 60, Lnight: 55 } });

  it('natpisi unutar rečenice idu malim slovom, tablični izvori ostaju kakvi jesu', () => {
    /* Dokaz da pada: vrati `${s.label}: ${s.says}` u `headline` — vrati se
       „Strategijska karta buke: Cestovni promet", koje je vlasnik u svakom
       izvještaju ispravljao ručno. */
    const f = buildNoiseFinding({ noiseSkb: KORAJCA });
    expect(f.headline).toBe('Povišena buka — strategijska karta buke: cestovni promet, Lday ≥ 65 dB.');
    expect(f.sources[0].label).toBe('Strategijska karta buke');
  });

  it('za nalaz s dokazom nosi izvor i pokazatelje dana i noći iznad praga', () => {
    /* Lden 65 je također na pragu, ali rečenica „Lday 65 dB, Lnight 55 dB"
       čita se bez objašnjenja kratica — zbirni pokazatelji ulaze tek kad ni
       dan ni noć nisu iznad praga. */
    expect(buildNoiseFinding({ noiseSkb: KORAJCA }).skb).toEqual({
      transport: 'cesta',
      overLimit: [{ slot: 'Lday', value: 65 }, { slot: 'Lnight', value: 55 }],
    });
    const eveningOnly = skb({ cesta: { Lday: 60, Lden: 66, Leve: 64, Lnight: 45 } });
    expect(buildNoiseFinding({ noiseSkb: eveningOnly }).skb.overLimit).toEqual([{ slot: 'Lden', value: 66 }]);
  });

  it('bez karte nema ni strukturiranog izvora', () => {
    const f = buildNoiseFinding({ locationNotes: [{ displayName: 'Buka', note: 'Povišena buka' }] });
    expect(f.level).toBe('elevated');
    expect(f.skb).toBeNull();
  });
});
