/**
 * Fasade zgrade — izvedene iz tlocrta, s vanjskom normalom i stranom svijeta.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Osunčanost se dosad računala za JEDNU točku zgrade, uz `excludeId` koji je
 * vlastitu zgradu izbacivao iz sjenčanja. Za krov je to točno. Za stan nije:
 * stan okrenut na sjever cijelo jutro i poslijepodne zasjenjuje **vlastita
 * zgrada**, a ne susjedi.
 *
 * Posljedica je bila da svi stanovi u istoj zgradi dobiju identičnu izloženost —
 * onu najbolju moguću. Kupcu je upravo strana ono što ga zanima.
 *
 * Dvije stvari koje ovaj modul omogućuje:
 *   1. korisnik bira fasadu (J, JZ, Z…) umjesto da dobije prosjek zgrade;
 *   2. Sunce iza fasade se broji kao sjena — geometrijski, ne procjenom.
 */

const RAD = Math.PI / 180;

/**
 * Strane svijeta — OSAM smjerova. Prag je 360/8 = 45°.
 *
 * ZAŠTO NE ŠESNAEST
 * ─────────────────
 * Prva verzija je imala 16 smjerova, pa je stan dobivao natpis „JJZ" ili
 * „ZSZ". To je točnije nego što itko treba i čita se kao tehnički ispis, a ne
 * kao odgovor na pitanje „na koju stranu gleda moj stan". Nitko ne kupuje stan
 * „na zapad-sjeverozapad".
 *
 * ŠTO SE OVIME NE GUBI
 * ────────────────────
 * Ništa u izračunu. `azimuth` ostaje točan na desetinku stupnja i JEDINI on
 * ulazi u `facadeSeesSun` i u sjene. Ovdje se mijenja samo NATPIS — grubljom
 * podjelom ne postaje ništa netočno, samo čitljivije.
 */
const COMPASS = [
  { key: 'S', label: 'Sjever', short: 'S' },
  { key: 'SI', label: 'Sjeveroistok', short: 'SI' },
  { key: 'I', label: 'Istok', short: 'I' },
  { key: 'JI', label: 'Jugoistok', short: 'JI' },
  { key: 'J', label: 'Jug', short: 'J' },
  { key: 'JZ', label: 'Jugozapad', short: 'JZ' },
  { key: 'Z', label: 'Zapad', short: 'Z' },
  { key: 'SZ', label: 'Sjeverozapad', short: 'SZ' },
];

/**
 * Strana kao pridjev uz „strana" („Južna strana 9,7 h …"). Osam smjerova je
 * zatvoren popis, pa ovdje sklanjanje ne traži tablicu za svaki jezik kao
 * šesnaest smjerova (v. napomenu u `solarReport.js`). Ključ je `compassKey`
 * iz snimke — natpis zna nositi i azimut („Jug (183°)").
 */
const SIDE_ADJECTIVE_HR = {
  S: 'sjeverna', SI: 'sjeveroistočna', I: 'istočna', JI: 'jugoistočna',
  J: 'južna', JZ: 'jugozapadna', Z: 'zapadna', SZ: 'sjeverozapadna',
};

/** `null` za nepoznat ključ — tada pozivatelj ne smije izmisliti stranu. */
export function compassSideAdjective(key) {
  return SIDE_ADJECTIVE_HR[String(key || '').toUpperCase()] ?? null;
}

export function compassFromAzimuth(azDeg) {
  const a = ((azDeg % 360) + 360) % 360;
  return COMPASS[Math.round(a / 45) % 8];
}

/** Razlika dvaju azimuta, uvijek u [0, 180]. */
export function azimuthDelta(a, b) {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Vidi li fasada Sunce.
 *
 * Sunce mora biti ISPRED ravnine fasade — kut između azimuta Sunca i vanjske
 * normale manji od 90°. Iznad toga zgrada zaklanja samu sebe.
 *
 * `graceDeg` malo ublažava rub: pod ~90° zraka pada gotovo paralelno s
 * pročeljem i praktički ne osvjetljava prostoriju, pa je stroga granica ovdje
 * poštenija od velikodušne.
 */
export function facadeSeesSun(sunAzimuthDeg, facadeAzimuthDeg, graceDeg = 0) {
  return azimuthDelta(sunAzimuthDeg, facadeAzimuthDeg) < 90 - graceDeg;
}

function metersPerDegLon(latDeg) {
  return 111132 * Math.cos(latDeg * RAD);
}

/**
 * Je li prsten zapisan u smjeru kazaljke na satu (u ravnini lon/lat).
 * Potrebno da bismo znali koja je strana brida VANJSKA.
 */
function isClockwise(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum > 0;
}

/**
 * Fasade zgrade iz tlocrtnog prstena.
 *
 * @param {Array<[lon,lat]>} ring   zatvoreni prsten iz OSM-a
 * @param {number} latDeg           geografska širina (za pretvorbu u metre)
 * @param {object} [opts]
 * @param {number} [opts.mergeToleranceDeg=12]  bridovi unutar ovoliko stupnjeva se spajaju
 * @param {number} [opts.minLengthM=3]          kraće od ovoga nije fasada nego zaobljenje
 * @param {number} [opts.max=8]                 koliko ih najviše vratiti
 * @returns {Array<{azimuth,compass,lengthM,share,mid:{lat,lon},sample:{lat,lon}}>}
 */
export function buildingFacades(ring, latDeg, opts = {}) {
  const { mergeToleranceDeg = 12, minLengthM = 3, max = 8 } = opts;
  if (!Array.isArray(ring) || ring.length < 4) return [];

  const mPerLon = metersPerDegLon(latDeg);
  const cw = isClockwise(ring);

  // 1. Svaki brid → azimut vanjske normale + duljina.
  const edges = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    const dxM = (x2 - x1) * mPerLon;
    const dyM = (y2 - y1) * 111132;
    const lengthM = Math.hypot(dxM, dyM);
    if (lengthM < 0.5) continue;

    // Normala je okomita na brid; koja je od dvije VANJSKA ovisi o namotaju.
    //
    // Za CCW prsten vanjska je (dy, -dx), za CW obrnuto. Prvi pokušaj je imao
    // grane zamijenjene, pa je južnom bridu pripisivao sjevernu normalu —
    // svaka bi fasada nosila suprotnu stranu svijeta, a stan okrenut na jug
    // bio bi prijavljen kao sjeverni. Uhvaćeno tako što uzorkovna točka nije
    // pala ispred pročelja nego iza njega.
    const nx = cw ? -dyM : dyM;
    const ny = cw ? dxM : -dxM;
    let azimuth = (Math.atan2(nx, ny) / RAD + 360) % 360;

    edges.push({
      azimuth,
      lengthM,
      mid: { lon: (x1 + x2) / 2, lat: (y1 + y2) / 2 },
      /* Stvarna crta zida, ne samo sredina. Treba 3D prikazu da može ISTAKNUTI
         odabranu stranu na zgradi; ravna spojnica od početka do kraja spojenog
         niza rezala bi ugao kod razlomljenih pročelja. */
      points: [[x1, y1], [x2, y2]],
      nx: nx / lengthM,
      ny: ny / lengthM,
    });
  }
  if (edges.length === 0) return [];

  // 2. Spoji susjedne bridove sličnog smjera — zgrada s pet segmenata na
  //    južnoj strani ima JEDNU južnu fasadu, ne pet.
  const merged = [];
  for (const e of edges) {
    const last = merged[merged.length - 1];
    if (last && azimuthDelta(last.azimuth, e.azimuth) <= mergeToleranceDeg) {
      const total = last.lengthM + e.lengthM;
      // Težinski prosjek azimuta preko vektora, da se izbjegne skok oko 0/360.
      const sx = Math.sin(last.azimuth * RAD) * last.lengthM + Math.sin(e.azimuth * RAD) * e.lengthM;
      const sy = Math.cos(last.azimuth * RAD) * last.lengthM + Math.cos(e.azimuth * RAD) * e.lengthM;
      last.azimuth = (Math.atan2(sx, sy) / RAD + 360) % 360;
      last.mid = {
        lon: (last.mid.lon * last.lengthM + e.mid.lon * e.lengthM) / total,
        lat: (last.mid.lat * last.lengthM + e.mid.lat * e.lengthM) / total,
      };
      last.nx = (last.nx * last.lengthM + e.nx * e.lengthM) / total;
      last.ny = (last.ny * last.lengthM + e.ny * e.lengthM) / total;
      // Prva točka novog brida je zadnja točka prethodnog — ne ponavlja se.
      last.points = last.points.concat(e.points.slice(1));
      last.lengthM = total;
    } else {
      merged.push({ ...e, points: [...e.points] });
    }
  }
  // Prsten je zatvoren: zadnji i prvi mogu biti ista fasada.
  if (merged.length > 1) {
    const first = merged[0];
    const last = merged[merged.length - 1];
    if (azimuthDelta(first.azimuth, last.azimuth) <= mergeToleranceDeg) {
      const total = first.lengthM + last.lengthM;
      const sx = Math.sin(first.azimuth * RAD) * first.lengthM + Math.sin(last.azimuth * RAD) * last.lengthM;
      const sy = Math.cos(first.azimuth * RAD) * first.lengthM + Math.cos(last.azimuth * RAD) * last.lengthM;
      first.azimuth = (Math.atan2(sx, sy) / RAD + 360) % 360;
      first.mid = {
        lon: (first.mid.lon * first.lengthM + last.mid.lon * last.lengthM) / total,
        lat: (first.mid.lat * first.lengthM + last.mid.lat * last.lengthM) / total,
      };
      first.nx = (first.nx * first.lengthM + last.nx * last.lengthM) / total;
      first.ny = (first.ny * first.lengthM + last.ny * last.lengthM) / total;
      /* Zadnji niz u prstenu PRETHODI prvome, pa crta ide `last` → `first`.
         Obrnut redoslijed dao bi crtu koja preskače cijelu zgradu. */
      first.points = last.points.concat(first.points.slice(1));
      first.lengthM = total;
      merged.pop();
    }
  }

  const perimeter = merged.reduce((s, e) => s + e.lengthM, 0) || 1;

  /* DRUGI PROLAZ: spoji plohe ISTE ORIJENTACIJE i kad nisu susjedne.
     Prvi prolaz spaja samo susjedne bridove, pa zgrada s dvorištem znade imati
     dva sjeverna zida razdvojena ostatkom prstena. Za SUNCE su to jedna te ista
     stvar — `computeMonthlyExposure` prima kut, pa dvije plohe s azimutom 5,6°
     i 6,4° daju doslovno isti broj sati.

     Nađeno na produkciji: kupac je dobio osam pločica, a dvije su pisale „S 6°"
     jedna do druge. Nisu bile greška u natpisu nego dvije ponude istog izbora. */
  const byOrientation = [];
  for (const e of merged.filter((x) => x.lengthM >= minLengthM)) {
    const same = byOrientation.find((o) => azimuthDelta(o.azimuth, e.azimuth) <= mergeToleranceDeg);
    if (!same) {
      byOrientation.push({ ...e, segments: [e.points] });
      continue;
    }
    const total = same.lengthM + e.lengthM;
    const sx = Math.sin(same.azimuth * RAD) * same.lengthM + Math.sin(e.azimuth * RAD) * e.lengthM;
    const sy = Math.cos(same.azimuth * RAD) * same.lengthM + Math.cos(e.azimuth * RAD) * e.lengthM;
    same.azimuth = (Math.atan2(sx, sy) / RAD + 360) % 360;
    same.mid = {
      lon: (same.mid.lon * same.lengthM + e.mid.lon * e.lengthM) / total,
      lat: (same.mid.lat * same.lengthM + e.mid.lat * e.lengthM) / total,
    };
    same.nx = (same.nx * same.lengthM + e.nx * e.lengthM) / total;
    same.ny = (same.ny * same.lengthM + e.ny * e.lengthM) / total;
    same.lengthM = total;
    // Zidovi ostaju ODVOJENI kao crte — spojena je orijentacija, ne geometrija.
    same.segments.push(e.points);
  }

  const kept = byOrientation
    .sort((a, b) => b.lengthM - a.lengthM)
    .slice(0, max);

  /* SUDAR NATPISA — posljedica prelaska na osam smjerova.
     Sektor je širok 45°, a susjedni se bridovi spajaju tek na 12°, pa dvije
     ODVOJENE fasade (npr. 185° i 205°) legitimno padnu u isti sektor i obje bi
     se zvale „J". Dvije jednake pločice jedna do druge kupac čita kao kvar
     prikaza, a ne kao dvije strane zgrade.

     Ne spajaju se: to su stvarno različite plohe s različitim osunčanjem, i
     spajanje bi promijenilo IZRAČUN zbog natpisa. Umjesto toga se natpis
     dopunjuje azimutom — grublja podjela ostaje, a razlika ostaje vidljiva. */
  const seen = new Map();
  kept.forEach((e) => {
    const key = compassFromAzimuth(e.azimuth).key;
    seen.set(key, (seen.get(key) || 0) + 1);
  });

  return kept
    .map((e) => {
      // Uzorkovna točka je 1 m ISPRED pročelja. Točno na plohi bi je test
      // „je li točka u sjeni" mogao svrstati unutar vlastitog tlocrta.
      const len = Math.hypot(e.nx, e.ny) || 1;
      const offLon = (e.nx / len) / mPerLon;
      const offLat = (e.ny / len) / 111132;
      const compass = compassFromAzimuth(e.azimuth);
      const az = Math.round(e.azimuth);
      const ambiguous = (seen.get(compass.key) || 0) > 1;
      return {
        azimuth: Math.round(e.azimuth * 10) / 10,
        compass,
        /* Natpisi koje rendereri ISPISUJU. `compass` ostaje čisti sektor (po
           njemu se grupira i uspoređuje), a ovo je ono što vidi čovjek.

           Nakon spajanja po orijentaciji dvije plohe u istom sektoru razlikuju
           se za najmanje `mergeToleranceDeg` (12°), pa zaokruženi azimut više ne
           može ispasti isti — što se prije događalo („S 6°" dvaput). */
        short: ambiguous ? `${compass.short} ${az}°` : compass.short,
        label: ambiguous ? `${compass.label} (${az}°)` : compass.label,
        lengthM: Math.round(e.lengthM * 10) / 10,
        share: Math.round((e.lengthM / perimeter) * 100),
        mid: e.mid,
        /** Crte zidova u WGS84 — 3D prikaz po njima ističe odabranu stranu.
         *  Više njih kad je ista orijentacija razdvojena po tlocrtu. */
        segments: e.segments,
        /** Prva crta — zadržano zbog pozivatelja koji očekuju jedan niz. */
        points: e.segments[0],
        sample: { lon: e.mid.lon + offLon, lat: e.mid.lat + offLat },
      };
    });
}
