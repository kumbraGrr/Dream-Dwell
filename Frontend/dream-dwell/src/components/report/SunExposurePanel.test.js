/**
 * Osunčanost po katu i strani — brojka koja se ne da provjeriti pogledom.
 *
 * Zato se ovdje ne testira izgled nego DA LI SE RAČUN MIJENJA kad se mijenja
 * ulaz. Panel koji ignorira odabir strane izgledao bi savršeno ispravno, a
 * kupcu bi za sjevernu sobu pokazivao brojku južne — i nitko to ne bi primijetio
 * dok netko ne izađe s luksmetrom.
 *
 * Račun je namjerno PRAVI (`solarMath`), ne mockan: mock bi provjeravao da smo
 * pozvali funkciju, a pitanje je daje li različite odgovore na različita
 * pitanja.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SunExposurePanel from './SunExposurePanel';

/** Kvadratna zgrada 20×20 m u Zagrebu, visoka 12 m (4 kata). */
function makeScene() {
  const lat = 45.81;
  const lon = 15.97;
  const d = 0.0001; // ~11 m
  const ring = [
    [lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d],
  ];
  return {
    anchor: { lat, lon },
    radiusM: 250,
    subjectId: 1,
    timeZone: 'Europe/Zagreb',
    buildings: [{ i: 1, r: ring, h: 12, s: 1 }],
  };
}

const hoursFromHeadline = () => {
  const el = screen.getByText(/h sunca dnevno u prosjeku/i);
  // Panel piše hrvatski decimalni zarez („8,4 h"), Number() treba točku.
  return Number(el.textContent.match(/([\d,]+)\s*h/)[1].replace(',', '.'));
};

describe('odabir strane mijenja brojku', () => {
  it('sjever i jug ne daju istu osunčanost', () => {
    render(<SunExposurePanel scene={makeScene()} />);

    const chips = screen.getAllByRole('button');
    const south = chips.find((b) => b.textContent === 'J');
    const north = chips.find((b) => b.textContent === 'S');
    expect(south).toBeTruthy();
    expect(north).toBeTruthy();

    fireEvent.click(south);
    const southHours = hoursFromHeadline();

    fireEvent.click(north);
    const northHours = hoursFromHeadline();

    // Na sjevernoj hemisferi južno pročelje mora dobiti VIŠE sunca. Da panel
    // ignorira odabir, ova bi dva broja bila jednaka.
    expect(southHours).toBeGreaterThan(northHours);
  });

  it('„cijela zgrada" daje najviše — to je krov, ne stan', () => {
    render(<SunExposurePanel scene={makeScene()} />);
    const whole = hoursFromHeadline();

    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === 'S'));
    expect(hoursFromHeadline()).toBeLessThan(whole);
  });

  it('bez odabrane strane stoji upozorenje da je to cijela zgrada', () => {
    render(<SunExposurePanel scene={makeScene()} />);
    // Bez toga bi kupac najbolju moguću brojku pročitao kao brojku svog stana.
    // Traži se u REČENICI s brojkom, ne bilo gdje — isti tekst nosi i gumb,
    // pa bi `getByText` našao dva elementa i pao iz krivog razloga.
    expect(screen.getByText(/h sunca dnevno u prosjeku/i).textContent)
      .toMatch(/cijela zgrada/i);
  });
});

describe('kat', () => {
  it('nudi onoliko katova koliko zgrada ima', () => {
    render(<SunExposurePanel scene={makeScene()} />);
    // 12 m / 3 m = 4 etaže → prizemlje + 3 kata.
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });
});

describe('kad se ne može računati, ne crta se ništa', () => {
  it('scena bez subjekta ne daje panel', () => {
    const scene = makeScene();
    scene.subjectId = 999;
    const { container } = render(<SunExposurePanel scene={scene} />);
    // Prazan okvir s klizačima, a bez brojke, bio bi obećanje koje ne radi.
    expect(container).toBeEmptyDOMElement();
  });

  it('prazna scena ne ruši ekran', () => {
    const { container } = render(<SunExposurePanel scene={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('prizemlje se ne prikazuje kao odgovor o stanu (B2)', () => {
  /** Ista zgrada, ali s blokom preko puta koji zimi zakloni prizemlje. */
  function makeDenseScene() {
    const lat = 45.81;
    const lon = 15.97;
    const dLat = (m) => m / 111320;
    const dLon = (m) => m / (111320 * Math.cos((lat * Math.PI) / 180));
    const block = (offN, offE, w, h, height, i) => {
      const cLat = lat + dLat(offN);
      const cLon = lon + dLon(offE);
      return {
        i,
        h: height,
        s: i === 1 ? 1 : 0,
        r: [
          [cLon - dLon(w / 2), cLat - dLat(h / 2)],
          [cLon + dLon(w / 2), cLat - dLat(h / 2)],
          [cLon + dLon(w / 2), cLat + dLat(h / 2)],
          [cLon - dLon(w / 2), cLat + dLat(h / 2)],
          [cLon - dLon(w / 2), cLat - dLat(h / 2)],
        ],
      };
    };
    return {
      anchor: { lat, lon },
      radiusM: 250,
      subjectId: 1,
      timeZone: 'Europe/Zagreb',
      buildings: [
        block(0, 0, 20, 12, 21, 1),
        block(-25, 0, 60, 12, 21, 2),   // blok južno, preko puta
        block(0, 30, 30, 30, 21, 3),
        block(0, -30, 30, 30, 21, 4),
      ],
    };
  }

  it('uz prizemlje stoji usporedba s najvišim katom', () => {
    /* Zimska nula NIJE kvar — provjereno računom: u gustoj ulici sunce u
       Zagrebu zimi doista ne dođe do prizemlja. Ali ploča se otvara upravo na
       prizemlju, pa kupac najgori slučaj čita kao odgovor o svom stanu.

       Dokaz da pada: makni `showFloorHint` blok iz komponente — rečenica o
       najvišem katu nestane i ostane samo stupac nula. */
    render(<SunExposurePanel scene={makeDenseScene()} />);
    expect(screen.getByText(/najnepovoljniji kat/i)).toBeInTheDocument();
    expect(screen.getByText(/Odaberite kat svog stana/i)).toBeInTheDocument();
  });

  it('usporedba nestaje čim se odabere viši kat', () => {
    // Rečenica je pomoć pri čitanju prizemlja, ne stalna napomena.
    render(<SunExposurePanel scene={makeDenseScene()} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '5' } });
    expect(screen.queryByText(/najnepovoljniji kat/i)).not.toBeInTheDocument();
  });

  it('bez stvarne razlike među katovima nema ni rečenice', () => {
    /* Usamljena zgrada: prizemlje i krov dobivaju gotovo isto, pa usporedba ne
       bi rekla ništa. Rečenica bez sadržaja je isti šum kao tablica crtica. */
    render(<SunExposurePanel scene={makeScene()} />);
    expect(screen.queryByText(/najnepovoljniji kat/i)).not.toBeInTheDocument();
  });
});

/* ── Zadatak B: nula uz fasadu mora reći ZAŠTO je nula ─────────────────────
   Vlasnik za Gospodsku 32: „nema na sjeveru uopće osunčanosti dok u stvari
   ima". Sjeverno pročelje u Zagrebu dobiva sunce SAMO pri elevaciji 2–6°, a
   takva zraka u gradu gotovo uvijek negdje zapne — nula je MJERENJE, ali se
   bez objašnjenja čita kao „nikad sunca" ili kao kvar.

   DOKAZI DA PADAJU: makni blok `facadeAz != null && darkMonths > 0` iz
   komponente — rečenica o niskom kutu (i broju niskih sati) nestane i oba
   testa padnu. */
describe('nula uz odabranu fasadu dolazi s objašnjenjem (zadatak B)', () => {
  /** Gusta scena: blokovi s dvije strane — sjeverno pročelje zimi i proljeće
   *  ima nule ili blizu nule. */
  function makeNorthScene() {
    const lat = 45.81;
    const lon = 15.97;
    const dLat = (m) => m / 111320;
    const dLon = (m) => m / (111320 * Math.cos((lat * Math.PI) / 180));
    const block = (offN, offE, w, depth, height, i) => {
      const cLat = lat + dLat(offN);
      const cLon = lon + dLon(offE);
      return {
        i,
        h: height,
        s: i === 1 ? 1 : 0,
        r: [
          [cLon - dLon(w / 2), cLat - dLat(depth / 2)],
          [cLon + dLon(w / 2), cLat - dLat(depth / 2)],
          [cLon + dLon(w / 2), cLat + dLat(depth / 2)],
          [cLon - dLon(w / 2), cLat + dLat(depth / 2)],
          [cLon - dLon(w / 2), cLat - dLat(depth / 2)],
        ],
      };
    };
    return {
      anchor: { lat, lon },
      radiusM: 250,
      subjectId: 1,
      timeZone: 'Europe/Zagreb',
      buildings: [
        block(0, 0, 20, 12, 21, 1),
        block(18, 0, 60, 12, 21, 2),   // blok SJEVERNO — zaklanja nisko jutarnje/navečernje sunce
        block(0, 30, 30, 30, 21, 3),
        block(0, -30, 30, 30, 21, 4),
      ],
    };
  }

  const selectNorthChip = () => {
    const chips = screen.getAllByRole('button');
    const north = chips.find((b) => b.textContent === 'S');
    expect(north).toBeTruthy();
    fireEvent.click(north);
  };

  it('uz nule na sjevernoj strani stoji rečenica o niskom kutu', () => {
    render(<SunExposurePanel scene={makeNorthScene()} />);
    selectNorthChip();

    // Provjera da IMAMO nule — inače test prolazi ni zbog čega.
    expect(screen.getAllByText('0,0').length).toBeGreaterThan(0);
    expect(screen.getByText(/dopire samo pri vrlo niskom kutu/i)).toBeInTheDocument();
    expect(screen.getByText(/ispod 6°/i)).toBeInTheDocument();
  });

  it('niski sati se spominju ODVOJENO — nula ne znači „sunca uopće nema"', () => {
    // DOKAZ DA PADA: makni `lowSunHours` iz `computeMonthlyExposure` —
    // rečenica o niskim satima nestaje (ostaje samo objašnjenje kuta).
    render(<SunExposurePanel scene={makeScene()} />);
    selectNorthChip();
    expect(screen.getByText(/niskom suncu \(ispod 6°\)/i)).toBeInTheDocument();
    expect(screen.getByText(/brojano odvojeno/i)).toBeInTheDocument();
  });
});

/* ── Mjesec odabran na 3D karti ─────────────────────────────────────────────
   Gumbi Ljeto/Jesen/Zima/Proljeće iznad ploče mijenjali su samo sjene; ploča je
   za svako doba pokazivala isti godišnji prosjek i to se čitalo kao kvar. */
describe('odabrani mjesec s 3D karte', () => {
  const monthLine = () => screen.getByText(/Odabrani mjesec/i);

  it('bez odabira nema retka — ploča izgleda kao prije', () => {
    render(<SunExposurePanel scene={makeScene()} />);
    expect(screen.queryByText(/Odabrani mjesec/i)).not.toBeInTheDocument();
  });

  it('ljeto i zima ne daju istu brojku, a godišnji prosjek ostaje isti', () => {
    const scene = makeScene();
    const { rerender } = render(<SunExposurePanel scene={scene} selectedMonth={6} />);
    const avg = hoursFromHeadline();
    const june = monthLine().textContent;

    rerender(<SunExposurePanel scene={scene} selectedMonth={12} />);
    expect(monthLine().textContent).toMatch(/\(XII\)/);
    expect(monthLine().textContent).not.toBe(june);
    expect(hoursFromHeadline()).toBe(avg);
  });

  it('istaknut je stupac istog mjeseca, i samo on', () => {
    const { container } = render(<SunExposurePanel scene={makeScene()} selectedMonth={12} />);
    const on = container.querySelectorAll('.ro-sun-col-on');
    expect(on).toHaveLength(1);
    expect(on[0].textContent).toMatch(/XII/);
  });
});
