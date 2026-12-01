/**
 * Najbliža stajališta — brojka koju kupac provjeri nogama.
 *
 * Ako se ovdje pogriješi, greška je tiha na najgori način: tablica izgleda
 * uredno, imena su hrvatska, minute su razumne — a stajalište je 900 m dalje
 * nego što piše, ili nedostaje jer se kategorija zove drukčije nego što je
 * netko pretpostavio. Zato se ovdje ne provjerava izgled nego IZBOR, MJERA i
 * PONAŠANJE KAD PODATAK NIJE IDEALAN.
 *
 * PROVJERENO DA PADAJU (pravilo 5): test „bez semantičkih oznaka pada na naziv
 * kategorije" pao je na prvom pokretanju i otkrio pravu grešku — `get-points`
 * grupa nema oblik `{ category, items }` koji `categoryEntryLooksTransport`
 * očekuje, pa rezervni put nikad nije nalazio ime. Popravak je
 * `groupAsCategoryEntry`.
 */

import {
  selectTransitStops,
  selectTransitStopsFromEntries,
  stopNameFrom,
  transitCategoryIdSet,
} from './transitStops';

/* Lokacija u WGS84 i ista točka u HTRS96 (EPSG:3765) — backend šalje metre.
   Fixture s WGS84 brojevima bi `pointGeometryToWgs84` reprojicirao KAO METRE i
   stajališta bi pala kod ekvatora; udaljenosti bi ispale u tisućama kilometara,
   a poredak bi i dalje bio „ispravan". */
const LOCATION = { lat: 45.81, lon: 15.97 };
const E0 = 458808;
const N0 = 5074597;

const stop = (dE, dN, values) => ({
  geometry: { type: 'Point', coordinates: [E0 + dE, N0 + dN] },
  columnValues: values,
});

/** Kategorija prijevoza prepoznata po SEMANTIČKOJ OZNACI. */
const TRAM = {
  categoryId: 1,
  categoryName: 'Kategorija 1',
  userFriendlyName: 'Tramvajska stajališta',
  columnNames: ['Šifra', 'Naziv stajališta'],
  pointGenericModel: [
    stop(0, 240, ['1042', 'Trg bana Jelačića']),   // ~240 m → 3 min
    stop(0, 800, ['1077', 'Draškovićeva']),        // ~800 m → 10 min
  ],
};

/** Kategorija koja NIJE prijevoz — mora ispasti iako ima točke bliže. */
const SHOPS = {
  categoryId: 2,
  categoryName: 'Trgovine',
  columnNames: ['Naziv'],
  pointGenericModel: [stop(0, 40, ['Konzum'])],
};

const META = {
  1: { id: 1, semanticTags: ['transport'] },
  2: { id: 2, semanticTags: ['shops'] },
};

describe('izbor kategorija', () => {
  it('uzima samo kategorije označene kao prijevoz', () => {
    const rows = selectTransitStops([TRAM, SHOPS], META, LOCATION);
    expect(rows.map((r) => r.name)).toEqual(['Trg bana Jelačića', 'Draškovićeva']);
    // Konzum je 40 m daleko — da izbor ide po udaljenosti umjesto po značenju,
    // bio bi prvi redak „javnog prijevoza".
    expect(rows.some((r) => r.name === 'Konzum')).toBe(false);
  });

  it('preimenovanje kategorije ne gasi prijevoz kad oznaka postoji', () => {
    // Isti podaci, ime kategorije bez ijedne riječi o prijevozu.
    const renamed = { ...TRAM, userFriendlyName: 'Plavi krugovi' };
    expect(selectTransitStops([renamed], META, LOCATION)).toHaveLength(2);
  });

  it('bez semantičkih oznaka pada na naziv kategorije', () => {
    // Stare konfiguracije nemaju oznake. Bez ovog puta bi im prijevoz nestao.
    const rows = selectTransitStops([TRAM, SHOPS], null, LOCATION);
    expect(rows.map((r) => r.name)).toEqual(['Trg bana Jelačića', 'Draškovićeva']);
  });

  it('skup kategorija prijevoza je isti onaj po kojem se boja karta', () => {
    expect([...transitCategoryIdSet([TRAM, SHOPS], META)]).toEqual([1]);
  });
});

describe('mjera', () => {
  it('poredak je po udaljenosti, ne po redoslijedu u odgovoru', () => {
    const shuffled = {
      ...TRAM,
      pointGenericModel: [...TRAM.pointGenericModel].reverse(),
    };
    const rows = selectTransitStops([shuffled], META, LOCATION);
    expect(rows[0].name).toBe('Trg bana Jelačića');
  });

  it('udaljenost je stvarna, a ne broj iz koordinata', () => {
    const [near] = selectTransitStops([TRAM], META, LOCATION);
    // 240 m sjeverno; dopušteno odstupanje pokriva aproksimaciju projekcije.
    expect(near.distanceMeters).toBeGreaterThan(200);
    expect(near.distanceMeters).toBeLessThan(280);
  });

  it('minute hoda su 80 m/min — ista pretpostavka kao u prodanom izvještaju', () => {
    const rows = selectTransitStops([TRAM], META, LOCATION);
    rows.forEach((r) => {
      expect(r.walkingMinutes).toBe(Math.round(r.distanceMeters / 80));
    });
    // 800 m → 10 min. Da netko ubaci faktor obilaska samo ovdje, ista adresa
    // bi u izvještaju i na /analiza imala različit broj minuta do istog
    // stajališta.
    expect(rows[1].walkingMinutes).toBe(10);
  });
});

describe('ime stajališta', () => {
  it('bira stupac s nazivom, ne prvu vrijednost', () => {
    expect(stopNameFrom(TRAM, TRAM.pointGenericModel[0])).toBe('Trg bana Jelačića');
  });

  it('šifra retka nije ime', () => {
    const g = { columnNames: ['Oznaka', 'Opis'] };
    // Bez odbacivanja čistih brojeva bi kupcu u tablici pisalo „1042".
    expect(stopNameFrom(g, { columnValues: ['1042', 'Smjer istok'] })).toBe('Smjer istok');
  });

  it('bez upotrebljivih stupaca ime izostane umjesto da se izmisli', () => {
    const g = { columnNames: ['Oznaka'] };
    expect(stopNameFrom(g, { columnValues: ['77'] })).toBeNull();
  });

  /* ── `strict` (zadatak 3, 5. 9. 2026.) ──────────────────────────────────
     Rezervni put („prva upotrebljiva vrijednost bilo kojeg stupca") pisan je
     za stajališta, gdje je prvi stupac gotovo uvijek ime. Kupčeva karta ga
     zove i za OBIČNE POI slojeve, gdje prva vrijednost zna biti vrsta
     objekta, oznaka ili „da" — a oblačić to ispisuje kao PODEBLJANI NASLOV.
     Zastavica isključuje rezervu ondje gdje je opasna, umjesto da se napiše
     drugi birač imena (pravilo 6). */

  it('strict ISKLJUČUJE rezervni put — vrsta objekta nije ime', () => {
    /* DOKAZ DA PADA: makni `if (strict) return null;` iz `stopNameFrom` —
       rezerva vrati „javna zelena površina" i test padne. */
    const g = { columnNames: ['Vrsta', 'Status'] };
    const p = { columnValues: ['javna zelena površina', 'da'] };
    expect(stopNameFrom(g, p, { strict: true })).toBeNull();
  });

  it('strict NE dira imenski stupac — ime se i dalje nađe', () => {
    /* Zastavica smije samo ukloniti rezervu. Da gasi i glavni put, kupčeva
       karta bi ostala bez SVIH imena, i to bez ijednog crvenog testa.
       DOKAZ DA PADA: neka `stopNameFrom` u strict načinu odmah vrati `null`. */
    expect(stopNameFrom(TRAM, TRAM.pointGenericModel[0], { strict: true }))
      .toBe('Trg bana Jelačića');
  });

  it('zadano je NEstriktno — postojeći pozivatelji se ne mijenjaju u tišini', () => {
    /* `selectTransitStops` i snimka izvještaja zovu bez zastavice. Da je zadano
       striktno, imena bi nestala iz tablice i iz prodanog dokumenta a da nitko
       nije ništa promijenio.
       DOKAZ DA PADA: postavi `{ strict = true }` kao zadano u potpisu. */
    const g = { columnNames: ['Vrsta', 'Status'] };
    const p = { columnValues: ['javna zelena površina', 'da'] };
    expect(stopNameFrom(g, p)).toBe('javna zelena površina');
  });
});

describe('podaci koji nisu idealni', () => {
  it('isto stajalište u dva smjera je jedan redak', () => {
    const twoWay = {
      ...TRAM,
      pointGenericModel: [
        stop(0, 240, ['1042', 'Trg bana Jelačića']),
        stop(6, 246, ['1043', 'Trg bana Jelačića']),
      ],
    };
    const rows = selectTransitStops([twoWay], META, LOCATION);
    // Dva retka s istim imenom i razlikom od 8 m kupac čita kao grešku.
    expect(rows).toHaveLength(1);
  });

  it('stajalište bez geometrije se preskače, ostala ostaju', () => {
    const broken = {
      ...TRAM,
      pointGenericModel: [{ columnValues: ['1', 'Bez koordinate'] }, ...TRAM.pointGenericModel],
    };
    expect(selectTransitStops([broken], META, LOCATION)).toHaveLength(2);
  });

  it('stajalište bez imena i dalje ulazi u tablicu, s vrstom umjesto imena', () => {
    const noName = { ...TRAM, pointGenericModel: [stop(0, 240, [])] };
    const rows = selectTransitStops([noName], META, LOCATION);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBeNull();
    // Vrsta nosi redak: prazan prvi stupac izgleda kao kvar prikaza.
    expect(rows[0].kind).toBe('Tramvajska stajališta');
  });

  it('bez lokacije nema udaljenosti, pa nema ni tablice', () => {
    expect(selectTransitStops([TRAM], META, null)).toEqual([]);
  });

  it('ograničenje reže najdalja, ne najbliža', () => {
    const rows = selectTransitStops([TRAM], META, LOCATION, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Trg bana Jelačića');
  });
});

describe('drugi ulaz: kante kategorija (put kojim ide snimka izvještaja)', () => {
  /* Ovdje su koordinate VEĆ WGS84 (`reprojectedX/Y`) — kante kategorija su
     poravnate prije nego dođu do modela. Ponovna reprojekcija je upravo greška
     koja je jednom poslala točke na ekvator. */
  const entry = (over = {}) => ({
    category: 'Tramvajska stajališta',
    items: [{
      categoryId: 1,
      /* `categoryName`/`userFriendlyName` NOSI SAMA STAVKA — tako ih slažu i
         `SearchBox` (interni put) i `groupItemsFromPoints` (kupčev). Prva
         verzija fixture-a ih je izostavila i test je pao na „Stajalište"
         umjesto imena kategorije; funkcija je bila ispravna, fixture nije. */
      categoryName: 'Tramvajska stajališta',
      userFriendlyName: 'Tramvajska stajališta',
      reprojectedX: 15.97,
      reprojectedY: 45.8122,   // ~240 m sjeverno
      columnNames: ['Šifra', 'Naziv stajališta'],
      columnValues: ['1042', 'Trg bana Jelačića'],
    }],
    ...over,
  });

  it('daje iste retke kao kupčev put', () => {
    const rows = selectTransitStopsFromEntries([entry()], META, LOCATION);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Trg bana Jelačića');
    expect(rows[0].kind).toBe('Tramvajska stajališta');
    // Ista pretpostavka o hodu na oba puta — 80 m/min.
    expect(rows[0].walkingMinutes).toBe(Math.round(rows[0].distanceMeters / 80));
  });

  it('mjeri stvarnu udaljenost, bez ponovne reprojekcije', () => {
    const [r] = selectTransitStopsFromEntries([entry()], META, LOCATION);
    // Da se koordinate reprojiciraju kao HTRS96 metri, ispale bi tisuće km.
    expect(r.distanceMeters).toBeGreaterThan(180);
    expect(r.distanceMeters).toBeLessThan(300);
  });

  it('kategorija koja nije prijevoz ispada', () => {
    const shops = {
      category: 'Trgovine',
      items: [{ categoryId: 2, categoryName: 'Trgovine', reprojectedX: 15.97, reprojectedY: 45.8101 }],
    };
    expect(selectTransitStopsFromEntries([shops], META, LOCATION)).toEqual([]);
  });

  it('stavka bez koordinata se preskače', () => {
    const broken = entry({ items: [{ categoryId: 1 }, ...entry().items] });
    expect(selectTransitStopsFromEntries([broken], META, LOCATION)).toHaveLength(1);
  });

  it('oba puta sažimaju smjerove po istom pravilu', () => {
    const twoWay = entry({
      items: [
        { ...entry().items[0] },
        { ...entry().items[0], reprojectedX: 15.97008, columnValues: ['1043', 'Trg bana Jelačića'] },
      ],
    });
    // Dva retka s istim imenom i razlikom od nekoliko metara kupac čita kao
    // grešku — jezgra je zajednička, pa se pravilo ne može raziću.
    expect(selectTransitStopsFromEntries([twoWay], META, LOCATION)).toHaveLength(1);
  });
});

/* ── Peroni istog stajališta ──────────────────────────────────────────────── */

/**
 * NAĐENO NA PRODUKCIJI (Ilica 100): tablica „Javni prijevoz u blizini" imala je
 * osam redaka, od kojih šest „Britanski trg" — jug, sjever, i četiri ulaza/
 * izlaza po linijama. Sažimanje je uspoređivalo CIJELO ime, pa nijedan par nije
 * bio jednak i nije uhvatilo ništa.
 *
 * PROVJERENO DA PADAJU: vraćanjem usporedbe na `fold(r.name)` pada prvi test;
 * uklanjanjem `platformCount` pada treći.
 */
describe('peroni se sažimaju u jedno stajalište', () => {
  const peron = (dN, naziv) => stop(0, dN, ['x', naziv]);

  const ZET = {
    ...TRAM,
    pointGenericModel: [
      peron(240, 'Britanski trg - jug'),
      peron(250, 'Britanski trg - sjever'),
      peron(260, 'Britanski trg - ulaz linija 101 i 138'),
      peron(270, 'Britanski trg - izlaz za linije 101,102,103,105 i 138'),
      peron(280, 'Britanski trg - ulaz linija 102 i 105'),
      peron(290, 'Britanski trg - ulaz linija 103'),
      peron(800, 'Frankopanska - sjever'),
    ],
  };

  it('šest perona daje JEDAN redak', () => {
    const rows = selectTransitStops([ZET], META, LOCATION);
    expect(rows).toHaveLength(2);
    expect(rows[0].name).toBe('Britanski trg');
    expect(rows[1].name).toBe('Frankopanska');
  });

  it('ostaje NAJBLIŽI peron, ne prvi u odgovoru', () => {
    // Udaljenost je ono što kupac provjeri nogama; sažimanje je ne smije
    // pogoršati uzimanjem dalje točke.
    const rows = selectTransitStops([ZET], META, LOCATION);
    expect(rows[0].distanceMeters).toBeLessThan(rows[1].distanceMeters);
    expect(rows[0].walkingMinutes).toBe(Math.round(rows[0].distanceMeters / 80));
  });

  it('broj perona se pamti — ne nestaje tiho', () => {
    /* Pet redaka koji ispare bez traga značilo bi da tablica tvrdi manje nego
       što na terenu postoji. */
    const rows = selectTransitStops([ZET], META, LOCATION);
    expect(rows[0].platformCount).toBe(6);
    expect(rows[1].platformCount).toBeUndefined();
  });

  it('puno ime ostaje dostupno', () => {
    const rows = selectTransitStops([ZET], META, LOCATION);
    expect(rows[0].fullName).toMatch(/Britanski trg - /);
  });

  it('crtica bez razmaka NIJE razdjelnik perona', () => {
    // „Črnomerec-Ilica" je ime stajališta, ne stajalište + peron.
    const spojeno = {
      ...TRAM,
      pointGenericModel: [peron(240, 'Črnomerec-Ilica'), peron(300, 'Črnomerec-Selska')],
    };
    const rows = selectTransitStops([spojeno], META, LOCATION);
    expect(rows).toHaveLength(2);
    expect(rows[0].name).toBe('Črnomerec-Ilica');
  });

  it('različita stajališta se NE spajaju', () => {
    const razna = {
      ...TRAM,
      pointGenericModel: [peron(240, 'Britanski trg - jug'), peron(300, 'Trg bana Jelačića - jug')],
    };
    expect(selectTransitStops([razna], META, LOCATION)).toHaveLength(2);
  });
});
