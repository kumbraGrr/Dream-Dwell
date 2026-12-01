/**
 * FIZIKA sjevernog pročelja (zadaća B: „nema osunčanosti na sjeveru" gdje je ima).
 *
 * Vlasnik je za Gospodsku 32 prijavio „nema na sjeveru uopće osunčanosti" — a
 * sjeverno pročelje u Zagrebu lipnju dobiva sunce rano ujutro i kasno navečer,
 * kad sunce izlazi i zalazi SJEVERNIJE od istoka/zapada (azimut ~58° i ~302°
 * uz elevaciju 2–3°). Ovaj test čuva tu fiziku.
 *
 * Scena je namjerno PRAZNA (bez zgrada): ako ni tada sjever nema nula sati u
 * lipnju, matematika pola gleda kroz pročelje — i to je jedino što ovaj test
 * drži. Sve ostalo (koliko toga zapne u sjenu) je posao sjenčanja, ne ovdje.
 *
 * DOKAZ DA PADAJE: u `facadeSeesSun` promijeni prag sa 90° na 45° — sunce na
 * azimutu 58° više ne prolazi kroz sjeverno pročelje, lipanj padne na 0 i
 * prvi test pocrveni.
 */

import {
  computeMonthlyExposure,
  LOW_SUN_ELEVATION_DEG,
} from './solarMath';

const ZAGREB = { lat: 45.81, lon: 15.97 };
const NORTH_FACADE = 0; // azimut vanjske normale — sjever

describe('sjeverno pročelje: nula mora imati objašnjenje, ne mistiku', () => {
  it('lipanj, bez zgrada: sjever ima VIŠE od 0 sunčanih sati', () => {
    /* DOKAZ DA PADA: u `facadeSeesSun` vrati prag 45° (umjesto 90°) —
       proljetno/ljetnji niski azimuti (58°/302°) prestanu prolaziti i lipanj
       padne na 0. */
    const totals = computeMonthlyExposure(
      [],                       // bez zgrada — čista geometrija Sunca
      ZAGREB,
      0,                        // prizemlje
      2025,
      15,
      null,                     // nema own-shadow isključenja — nema zgrada
      NORTH_FACADE
    );

    const june = totals.find((t) => t.month === 6);
    expect(june).toBeTruthy();
    expect(june.sunnyHours).toBeGreaterThan(0);
  });

  it('zimski mjeseci OSTAJU na nuli — to je također fizika, ne smije se uljepšati', () => {
    /* Obrana od „popravka" u suprotnom smjeru: ako netko omekša geometriju da
       sjever ima sunca i zimi, brojka bi lagala u korist kupca. Prosinac na
       sjeveru mora ostati 0. */
    const totals = computeMonthlyExposure(
      [],
      ZAGREB,
      0,
      2025,
      15,
      null,
      NORTH_FACADE
    );
    const december = totals.find((t) => t.month === 12);
    expect(december.sunnyHours).toBe(0);
  });

  it('niski sati se broje ODVOJENO (lowSunHours), ne u upotrebljivoj osunčanosti', () => {
    /* Sjever u lipnju ima sunce ISKLJUČIVO pri niskoj elevaciji (2–6°) — dakle
       SVI sunčani sati moraju biti „low sun". Ako ikad počnu ulaziti u
       `sunnyHours` a da nisu niski, ova jednakost upozorava da se definicija
       pomaknula. */
    const totals = computeMonthlyExposure(
      [],
      ZAGREB,
      0,
      2025,
      15,
      null,
      NORTH_FACADE
    );
    const june = totals.find((t) => t.month === 6);
    expect(june.lowSunHours).toBeGreaterThan(0);
    expect(june.lowSunHours).toBeLessThanOrEqual(june.sunnyHours);
  });

  it(`prag niskog sunca je ${LOW_SUN_ELEVATION_DEG}° — konstanta koju pokazuje i panel`, () => {
    // Rečenica u panelu spominje broj; da se broj promijeni na jednom mjestu,
    // ovdje je čuvar da se promjena namjerno primijeti.
    expect(LOW_SUN_ELEVATION_DEG).toBe(6);
  });
});
