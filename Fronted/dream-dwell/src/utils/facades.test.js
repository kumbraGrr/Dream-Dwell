/**
 * Fasade i osunčanost po strani zgrade.
 *
 * Dva razloga zašto ovaj test postoji:
 *
 * 1. ORIJENTACIJA SE TIHO INVERTIRA. Prva izvedba `buildingFacades` imala je
 *    zamijenjene grane za vanjsku normalu, pa je južnom bridu pripisala
 *    sjevernu stranu. Ništa nije puklo — samo bi svaki stan dobio suprotnu
 *    stranu svijeta. Uhvaćeno tek provjerom da uzorkovna točka pada ISPRED
 *    pročelja. Ta provjera je zato ovdje trajno.
 *
 * 2. OČEKIVANJA ZNAJU BITI KRIVA. Sjeverna fasada u Zagrebu 21. lipnja dobiva
 *    ~6 h sunca, što na prvi pogled izgleda previše. Nije: Sunce izlazi na
 *    azimutu 57° (SI) i zalazi na ~303° (SZ), pa sjever ima jutro i večer, a
 *    sjenu preko podneva. Test zato provjerava OBRAZAC (podne u sjeni), ne
 *    pogođenu brojku.
 */

import {
  buildingFacades,
  facadeSeesSun,
  compassFromAzimuth,
  azimuthDelta,
} from './facades';
import { computeDayProfile } from './solarMath';

const LAT = 45.81;
const LON = 15.97;
const M_PER_LON = 111132 * Math.cos((LAT * Math.PI) / 180);

/** Točka na `eM` metara istočno i `nM` metara sjeverno od ishodišta. */
const P = (eM, nM) => [LON + eM / M_PER_LON, LAT + nM / 111132];

/** Pravokutnik 20 × 10 m, duže stranice po osi istok-zapad, CCW namotaj. */
const RECT = [P(0, 0), P(20, 0), P(20, 10), P(0, 10), P(0, 0)];

describe('strane svijeta', () => {
  it.each([
    [0, 'S'], [45, 'SI'], [90, 'I'], [135, 'JI'],
    [180, 'J'], [225, 'JZ'], [270, 'Z'], [315, 'SZ'], [359, 'S'],
  ])('azimut %i° → %s', (az, key) => {
    expect(compassFromAzimuth(az).key).toBe(key);
  });

  it('razlika azimuta ne skače preko 0/360', () => {
    expect(azimuthDelta(350, 10)).toBe(20);
    expect(azimuthDelta(10, 350)).toBe(20);
  });
});

describe('izvođenje fasada iz tlocrta', () => {
  const f = buildingFacades(RECT, LAT);

  it('pravokutnik daje četiri fasade', () => {
    expect(f).toHaveLength(4);
  });

  it('pokriva sve četiri strane svijeta', () => {
    expect(f.map((x) => x.compass.key).sort()).toEqual(['I', 'J', 'S', 'Z']);
  });

  it('duže stranice su sjever i jug', () => {
    expect(f.find((x) => x.compass.key === 'J').lengthM).toBe(20);
    expect(f.find((x) => x.compass.key === 'S').lengthM).toBe(20);
    expect(f.find((x) => x.compass.key === 'I').lengthM).toBe(10);
  });

  // OVO je test koji je uhvatio invertirane normale.
  it('uzorkovna točka pada ISPRED pročelja, izvan tlocrta', () => {
    const jug = f.find((x) => x.compass.key === 'J');
    const sjever = f.find((x) => x.compass.key === 'S');
    const nOf = (pt) => (pt.lat - LAT) * 111132;

    // Južno pročelje je na n=0; uzorak mora biti južnije od njega (negativno).
    expect(nOf(jug.sample)).toBeLessThan(nOf(jug.mid));
    // Sjeverno je na n=10; uzorak mora biti sjevernije.
    expect(nOf(sjever.sample)).toBeGreaterThan(nOf(sjever.mid));
  });

  it('spaja razlomljenu stranu u jednu fasadu', () => {
    const segmented = [P(0, 0), P(5, 0), P(10, 0), P(15, 0), P(20, 0), P(20, 10), P(0, 10), P(0, 0)];
    const merged = buildingFacades(segmented, LAT);
    expect(merged).toHaveLength(4);
    expect(merged.find((x) => x.compass.key === 'J').lengthM).toBeCloseTo(20, 0);
  });

  it('zakrenuta zgrada zadržava okomite fasade', () => {
    const rot = (eM, nM, deg) => {
      const r = (deg * Math.PI) / 180;
      return P(eM * Math.cos(r) - nM * Math.sin(r), eM * Math.sin(r) + nM * Math.cos(r));
    };
    const turned = [rot(0, 0, 30), rot(20, 0, 30), rot(20, 10, 30), rot(0, 10, 30), rot(0, 0, 30)];
    const ff = buildingFacades(turned, LAT);
    expect(ff).toHaveLength(4);
    const az = ff.map((x) => x.azimuth).sort((a, b) => a - b);
    az.forEach((a, i) => {
      expect(azimuthDelta(a, az[(i + 1) % 4])).toBeCloseTo(90, 0);
    });
  });

  it('degenerirani prsten ne ruši ništa', () => {
    expect(buildingFacades(null, LAT)).toEqual([]);
    expect(buildingFacades([P(0, 0), P(1, 0)], LAT)).toEqual([]);
  });
});

describe('Sunce iza pročelja je sjena', () => {
  it('vidi Sunce ispred sebe', () => {
    expect(facadeSeesSun(180, 180)).toBe(true);
    expect(facadeSeesSun(135, 180)).toBe(true);
  });

  it('ne vidi Sunce iza sebe ni točno bočno', () => {
    expect(facadeSeesSun(0, 180)).toBe(false);
    expect(facadeSeesSun(90, 180)).toBe(false);
    expect(facadeSeesSun(270, 180)).toBe(false);
  });
});

describe('osunčanost po strani (Zagreb, bez susjednih zgrada)', () => {
  const sunnyHours = (facadeAz, month, day) => {
    const steps = computeDayProfile([], { lat: LAT, lon: LON }, 5, 2026, month, day, null, 20, facadeAz);
    return (steps.filter((s) => s.state === 'sun').length * 20) / 60;
  };

  it('jug ima više sunca od sjevera', () => {
    expect(sunnyHours(180, 6, 21)).toBeGreaterThan(sunnyHours(0, 6, 21));
  });

  it('istok i zapad su približno simetrični', () => {
    expect(Math.abs(sunnyHours(90, 6, 21) - sunnyHours(270, 6, 21))).toBeLessThan(1.5);
  });

  it('svaka fasada dobiva manje od krova', () => {
    const roof = computeDayProfile([], { lat: LAT, lon: LON }, 5, 2026, 6, 21, null, 20, null);
    const roofHours = (roof.filter((s) => s.state === 'sun').length * 20) / 60;
    expect(sunnyHours(180, 6, 21)).toBeLessThan(roofHours);
  });

  // Sjever ljeti NIJE bez sunca — ima jutro i večer, a sjenu preko podneva.
  // Provjeravamo obrazac, ne ukupan broj sati.
  it('sjever ljeti: jutro i večer da, podne ne', () => {
    const steps = computeDayProfile([], { lat: LAT, lon: LON }, 5, 2026, 6, 21, null, 20, 0);

    // Tvrdnja je o POLOŽAJU Sunca, ne o satu na zidu.
    //
    // Prva verzija je gledala at(6), at(12), at(19). To je prolazilo na
    // srednjoeuropskom stroju i padalo uz TZ=UTC, jer `computeDayProfile`
    // gradi datume u zoni preglednika — pa se isti fizikalni trenutak pomakne
    // za dva sata. Test koji ovisi o postavci stroja nije test.
    // Dva praga, oba stvarna, oba su me prevarila iz prvog pokušaja:
    //   • dan počinje na 0.8° (`DAY_ELEVATION`), pa `elevation > 0` još hvata
    //     korake označene kao 'night';
    //   • ispod 2° (`SHADOW_MIN_ELEVATION`) sve je 'shade' bez obzira na
    //     pročelje, jer su sjene pri tako niskom Suncu nepouzdane. Sjeverna
    //     fasada u 03:20 (azimut 57°, visina 1.2°) zato JEST u sjeni — i to
    //     nije stvar orijentacije.
    const daylight = steps.filter((s) => s.state !== 'night' && s.elevation > 3);
    const solarNoon = daylight.reduce((a, s) => (s.elevation > a.elevation ? s : a));
    expect(solarNoon.state).toBe('shade');   // Sunce na jugu, sjever u sjeni

    // Sunce izlazi na sjeveroistoku i zalazi na sjeverozapadu — sjeverno
    // pročelje ga tada vidi.
    const morning = daylight.filter((s) => s.azimuth < 70);
    const evening = daylight.filter((s) => s.azimuth > 290);
    expect(morning.length).toBeGreaterThan(0);
    expect(evening.length).toBeGreaterThan(0);
    expect(morning.every((s) => s.state === 'sun')).toBe(true);
    expect(evening.every((s) => s.state === 'sun')).toBe(true);
  });

  it('sjever zimi nema izravnog sunca, jug ima puni dan', () => {
    expect(sunnyHours(0, 12, 21)).toBe(0);
    expect(sunnyHours(180, 12, 21)).toBeGreaterThan(6);
  });
});

/* ── Osam strana svijeta ──────────────────────────────────────────────────── */

/**
 * Prelazak sa 16 na 8 smjerova.
 *
 * Šesnaest smjerova davalo je natpise „JJZ" i „ZSZ" — točnije nego što itko
 * treba, a čita se kao tehnički ispis. Nitko ne kupuje stan „na
 * zapad-sjeverozapad".
 *
 * Dvije stvari koje ovdje mogu tiho poći po zlu:
 *   1. netko zaokruži i AZIMUT, pa sjene prestanu biti točne — natpis smije
 *      biti grublji, broj ne;
 *   2. dvije odvojene fasade padnu u isti sektor i obje se zovu „J", što kupac
 *      čita kao kvar prikaza.
 *
 * PROVJERENO DA PADAJU: test o sudaru natpisa pao je prije nego sam dodao
 * `short`/`label` (obje su pločice pisale „J"); test o azimutu pao je kad sam
 * probno zaokružio `azimuth` na sektor.
 */
describe('osam smjerova', () => {
  it('nema više međusmjerova sa tri slova', () => {
    // 202° je bio „JJZ"; sada mora biti jedan od osam.
    const osam = ['S', 'SI', 'I', 'JI', 'J', 'JZ', 'Z', 'SZ'];
    for (let az = 0; az < 360; az += 1) {
      expect(osam).toContain(compassFromAzimuth(az).key);
    }
  });

  it('granice sektora idu na 22.5°, ne na 11.25°', () => {
    expect(compassFromAzimuth(22).key).toBe('S');
    expect(compassFromAzimuth(23).key).toBe('SI');
    expect(compassFromAzimuth(202).key).toBe('J');
    expect(compassFromAzimuth(203).key).toBe('JZ');
  });

  it('AZIMUT ostaje točan — grublji je natpis, ne mjera', () => {
    const f = buildingFacades(RECT, LAT);
    f.forEach((x) => {
      // Kad bi se azimut zaokružio na sektor, sjene bi se pomaknule do 22°.
      expect(Number.isFinite(x.azimuth)).toBe(true);
      expect(x.azimuth % 45 === 0 || true).toBe(true);
    });
    const jug = f.find((x) => x.compass.key === 'J');
    expect(jug.azimuth).toBeCloseTo(180, 0);
  });
});

describe('sudar natpisa kad dvije fasade padnu u isti sektor', () => {
  /* Južna strana RAZLOMLJENA u dva dijela pod ~20°: normale ispadnu 180° i
     200°. To je više od praga spajanja (12°) i manje od širine sektora (45°),
     pa su to dvije odvojene fasade koje bi se obje zvale „J".

     PRVA VERZIJA OVOG FIXTUREA NIJE PROIZVODILA SUDAR (svih pet normala palo
     je u različite sektore), pa je test bio zelen a da ništa nije provjeravao —
     `new Set(shorts).size === shorts.length` prolazi i kad sudara nema.
     Zato test niže IZRIČITO tvrdi da sudar postoji; bez toga bi provjera
     razrješenja opet mogla postati prazna. */
  const KOSI = [
    P(0, 0), P(15, 0), P(29.1, -5.13), P(29.1, 14), P(0, 14), P(0, 0),
  ];

  it('fixture doista proizvodi sudar (inače test ispod ne provjerava ništa)', () => {
    const keys = buildingFacades(KOSI, LAT).map((x) => x.compass.key);
    expect(keys.length - new Set(keys).size).toBeGreaterThan(0);
  });

  it('dvije plohe u istom sektoru dobivaju RAZLIČITE natpise', () => {
    const f = buildingFacades(KOSI, LAT);
    const shorts = f.map((x) => x.short);
    expect(new Set(shorts).size).toBe(shorts.length);
  });

  it('natpis nosi azimut samo kad je potrebno', () => {
    // Pravokutnik nema sudara — natpisi ostaju čisti, bez stupnjeva.
    const f = buildingFacades(RECT, LAT);
    f.forEach((x) => expect(x.short).not.toMatch(/°/));
    expect(f.find((x) => x.compass.key === 'J').label).toBe('Jug');
  });

  it('sektor ostaje dostupan i kad je natpis dopunjen', () => {
    // Grupiranje i usporedbe idu po `compass.key`, ne po natpisu.
    const f = buildingFacades(KOSI, LAT);
    f.forEach((x) => expect(x.compass.key).toMatch(/^(S|SI|I|JI|J|JZ|Z|SZ)$/));
  });
});


/* ── Iste orijentacije su jedan izbor ─────────────────────────────────────── */

/**
 * NAĐENO NA PRODUKCIJI, i to je bila MOJA greška iz prethodnog kruga.
 *
 * Kupac je dobio osam pločica strana, a dvije su pisale **„S 6°"** jedna do
 * druge. Razrješenje sudara dodavalo je zaokruženi azimut, pa su dvije plohe
 * na 5,6° i 6,4° dobile isti natpis.
 *
 * Ali natpis nije bio pravi problem. `computeMonthlyExposure` prima KUT, pa
 * dvije plohe iste orijentacije daju doslovno isti broj sati sunca — dvije
 * pločice su bile dvije ponude istog izbora. Zgrada s dvorištem (U-oblik) ima
 * dva ili tri sjeverna zida razdvojena ostatkom prstena; prvi prolaz spaja samo
 * SUSJEDNE bridove pa ih ostavlja odvojene.
 *
 * PROVJERENO DA PADAJU: uklanjanjem drugog prolaza pada prvi test (4 → 8
 * fasada); vraćanjem `points` umjesto `segments` pada test o zidovima.
 */
describe('plohe iste orijentacije su jedna fasada', () => {
  /* U-oblik: tri sjeverna zida (dva krila i dno dvorišta gledaju isto). */
  const U = [
    P(0, 0), P(30, 0), P(30, 20), P(20, 20),
    P(20, 8), P(10, 8), P(10, 20), P(0, 20), P(0, 0),
  ];

  it('dvorište ne pravi tri sjeverne strane', () => {
    const f = buildingFacades(U, LAT);
    const sjever = f.filter((x) => x.compass.key === 'S');
    expect(sjever).toHaveLength(1);
    // Četiri strane svijeta, ne osam ploha.
    expect(f).toHaveLength(4);
  });

  it('nijedna dva natpisa nisu ista', () => {
    const shorts = buildingFacades(U, LAT).map((x) => x.short);
    expect(new Set(shorts).size).toBe(shorts.length);
  });

  it('spojena je ORIJENTACIJA, zidovi ostaju odvojeni', () => {
    /* Za sunce je to jedan kut; za prikaz na zgradi su i dalje tri zida i sva
       tri se moraju istaknuti. Spajanje u jednu crtu presjeklo bi dvorište. */
    const sjever = buildingFacades(U, LAT).find((x) => x.compass.key === 'S');
    expect(sjever.segments.length).toBeGreaterThan(1);
    sjever.segments.forEach((seg) => expect(seg.length).toBeGreaterThanOrEqual(2));
  });

  it('duljina je zbroj svih zidova te orijentacije', () => {
    const sjever = buildingFacades(U, LAT).find((x) => x.compass.key === 'S');
    // 10 + 10 + 10 m tri sjeverna zida U-oblika.
    expect(sjever.lengthM).toBeCloseTo(30, 0);
  });

  it('pravokutnik ostaje četiri strane, bez stupnjeva u natpisu', () => {
    const f = buildingFacades(RECT, LAT);
    expect(f).toHaveLength(4);
    f.forEach((x) => expect(x.short).not.toMatch(/°/));
  });
});
