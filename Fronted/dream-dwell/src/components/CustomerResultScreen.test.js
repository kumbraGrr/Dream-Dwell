/**
 * Kupčev ekran — sekcija koja nije plaćena ne smije se prikazati.
 *
 * ZAŠTO OVAJ TEST POSTOJI
 * ───────────────────────
 * Sekcije s vlastitim endpointom (buka, cijene, izokrone, 3D, put do posla)
 * zaključava backend: `RequiresSection` vrati `section_disabled` i podatak
 * nikad ne krene. Ove ovdje NEMAJU svoj endpoint — ocjene, zaključak, SWOT,
 * profili, 15-minutna četvrt i stručni komentar računaju se u pregledniku iz
 * `buildReportModel`, nad podacima koje kupac ionako smije dohvatiti.
 *
 * Backend ih zato ne može zaustaviti i jedina im je brava uvjet u renderu.
 * Takva brava se gubi tiho: netko doda sekciju, zaboravi uvjet, sve radi i
 * izgleda točno — samo kupac vidi ono što nije platio. Test zato ide preko
 * onoga što je NA EKRANU, ne preko zastavica u kodu.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';

jest.mock('../utils/customerSession', () => ({
  fetchCustomerPoints: jest.fn(),
  fetchCustomerNoise: jest.fn(),
  fetchCustomerScores: jest.fn(),
  fetchCustomerContours: jest.fn(),
  fetchCustomerCommute: jest.fn(),
  fetchCustomerTripPlan: jest.fn(),
  fetchCustomerClosestServices: jest.fn(),
  /* Bez ovoga je lanac izvora 3D scene tiho padao na rezervu: predani
     `fetchFromDb` JEST funkcija (strelica), ali unutra zove `undefined`, što
     baca — a `fetchBuildingsForScene` to hvata i prelazi na OSM. Suite je bio
     zelen, a put do baze nije bio ni dotaknut. */
  fetchCustomerBuildingHeights: jest.fn(),
  categoryMetaFromGroups: jest.fn(() => ({})),
  groupItemsFromPoints: jest.fn(() => ({})),
  customerHeaders: jest.fn(() => ({})),
}));

jest.mock('../utils/reportModel', () => ({ buildReportModel: jest.fn() }));
/* Vozni red se ovdje ne računa — njegov izračun ima vlastiti test
   (`utils/otpSchedules.test.js`). Ovdje je pitanje samo POKREĆE LI SE, jer to
   je brava: šesnaest upita OTP-u za sekciju koju kupac nije platio. */
jest.mock('../utils/otpSchedules', () => ({ buildOtpSchedules: jest.fn() }));
/* Samo `buildSceneSnapshot` je lažan — ostatak modula ostaje pravi.
   Prva verzija je zamijenila CIJELI modul i time uzela `sceneToBuildings`, koji
   treba `SunExposurePanel`; test sa scenom je pao na
   „sceneToBuildings is not a function", što s 3D kartom nema veze. */
jest.mock('../utils/reportScene', () => ({
  ...jest.requireActual('../utils/reportScene'),
  buildSceneSnapshot: jest.fn(() => null),
}));
jest.mock('../utils/osmBuildings', () => ({
  fetchOsmBuildings: jest.fn(() => Promise.resolve([])),
  findBuildingAtPoint: jest.fn(() => null),
}));
// 3D karta traži WebGL; ovdje se ispituje što je vidljivo, ne crtanje.
jest.mock('./Report3DMap', () => ({
  __esModule: true,
  default: () => <div data-testid="report-3d" />,
}));
/* Karta za čitanje traži maplibre (WebGL). Njezin vlastiti ugovor — da nema
   nijedne kontrole koja mijenja podatke — čuva `report/ReadOnlyMap.test.js`;
   ovdje je zanima samo pojavljuje li se kad je sekcija plaćena. */
jest.mock('./report/ReadOnlyMap', () => ({
  __esModule: true,
  default: () => <div data-testid="read-only-map" />,
}));

// eslint-disable-next-line import/first
import CustomerResultScreen from './CustomerResultScreen';
// eslint-disable-next-line import/first
import {
  fetchCustomerPoints,
  fetchCustomerNoise,
  fetchCustomerScores,
  fetchCustomerContours,
  fetchCustomerCommute,
  fetchCustomerClosestServices,
} from '../utils/customerSession';
// eslint-disable-next-line import/first
import { buildReportModel } from '../utils/reportModel';
// eslint-disable-next-line import/first
import { buildOtpSchedules } from '../utils/otpSchedules';
/* 3D scena: oba ulaza su lažna, pa se ishodi („izvor zauzet" / „nema tlocrta")
   biraju u testu umjesto da ovise o Overpassu. */
// eslint-disable-next-line import/first
import { fetchOsmBuildings } from '../utils/osmBuildings';
// eslint-disable-next-line import/first
import { fetchCustomerBuildingHeights } from '../utils/customerSession';
// eslint-disable-next-line import/first
import { buildSceneSnapshot } from '../utils/reportScene';

/* Dvije kategorije — dovoljno da lanac dohvata dođe do kraja, i da jedna od
   njih bude javni prijevoz (sekcija „Javni prijevoz u blizini" se namjerno ne
   prikazuje ako takve kategorije uopće nema u odgovoru).

   Koordinate su u HTRS96, kao i sve što stiže s backenda; WGS84 brojevi bi se
   reprojicirali KAO METRE i stajalište bi ispalo tisućama kilometara daleko. */
const POINTS = [
  {
    categoryId: 1,
    categoryName: 'Škole',
    semanticTags: ['education'],
    pointGenericModel: [{ geometry: { type: 'Point', coordinates: [458808, 5074597] } }],
  },
  {
    categoryId: 3,
    categoryName: 'Tramvajska stajališta',
    semanticTags: ['transport'],
    columnNames: ['Naziv'],
    pointGenericModel: [
      { geometry: { type: 'Point', coordinates: [458808, 5074837] }, columnValues: ['Trg bana Jelačića'] },
    ],
  },
];

const SCORES = {
  totalScore: 7.4,
  categories: [{ categoryId: 1, categoryName: 'Škole', score: 8.2, count: 3 }],
};

/** Model s POPUNJENOM svakom spornom sekcijom — da se prazno ne zamijeni s bravom. */
const MODEL = {
  conclusion: {
    verdict: { text: 'Nadprosječna lokacija.' },
    swot: {
      strengths: ['Blizina škola'],
      weaknesses: ['Buka'],
      opportunities: [],
      threats: [],
    },
    profiles: [{ label: 'Obitelj s djecom', score: 8.1 }],
  },
  closingSummary: 'Sve u svemu, dobra lokacija.',
  walkability: {
    rows: [{ key: 'shop', label: 'Trgovina', t5: true, t10: true, t15: true }],
    verdictText: 'Esencijali su pješice.',
  },
  expertComment: 'Komentar stručnjaka o lokaciji.',
  market: { hasMedian: false },
  pros: [{ categoryName: 'Blizina parkova' }],
  cons: [{ categoryName: 'Gust promet' }],
  disclaimers: { plan: 'Napomena o planovima.', legal: 'Napomena o obvezatnosti.' },
  // Teritorijalna pripadnost (BLOK C2) — dolazi iz poligona koje karta ionako
  // dohvaća, pa mora biti u fixture-u da se razlikuje „nije plaćeno" od
  // „nema podataka".
  zoneChecks: [{ label: 'Zona sanitarne zaštite', status: 'Unutar zone', distanceM: 0 }],
  environmentalRisks: [],
  locationNotes: [],
  plannedZones: [],
  // Planirani gradski zahvati (faza D) — gotove rečenice iz modela.
  plannedProjects: [{
    id: 25,
    text: 'Oko 920 m istočno: Dom zdravlja Zagreb – Zapad – ambulanta Špansko — građenje (Kapitalna ulaganja Grada Zagreba 2024.)',
  }],
  // Pokrivenost (BLOK C3) — izvedena iz istih poligona kao pripadnost.
  greenCoverage: [{ displayName: 'Šume i park-šume', radiusM: 1000, percent: 23 }],
  // Informativni slojevi (BLOK C5) — dolaze iz poligona u kantama kategorija.
  informationLayers: [{
    category: 'Namjena prostora',
    rawCategory: 'namjena',
    itemCount: 1,
    items: [{ title: 'Zona M1', isPolygon: true, containsSearchedLocation: true, columns: [], locationNote: null, distanceM: null }],
  }],
};

MODEL.conclusion.audience = {
  idealFor: ['Obitelji s malom djecom'],
  notIdealFor: ['One koji traže potpuni mir'],
};

const analysisWith = (enabledSections) => ({
  analysisId: 'a1',
  lat: 45.81,
  lon: 15.97,
  resolvedAddress: 'Ilica 100, Zagreb',
  enabledSections,
});

/* CRA postavlja `resetMocks: true` — implementacije se brišu prije svakog
   testa, pa se postavljaju ovdje, ne pri stvaranju mocka. */
beforeEach(() => {
  fetchCustomerPoints.mockResolvedValue({ data: POINTS });
  fetchCustomerScores.mockResolvedValue({ data: SCORES });
  fetchCustomerContours.mockResolvedValue({ data: [] });
  fetchCustomerNoise.mockResolvedValue({ failed: true });
  fetchCustomerClosestServices.mockResolvedValue({ data: [] });
  buildReportModel.mockResolvedValue(MODEL);
  /* `resetMocks: true` briše i implementacije iz tvornice mocka, pa bi
     `fetchOsmBuildings()` inače vratio `undefined` i lanac 3D scene bi pukao
     na nečemu što s testom nema veze. */
  fetchOsmBuildings.mockResolvedValue([]);
  // Zadano: baza nema pokrivenost za tu adresu → ide se na OSM.
  fetchCustomerBuildingHeights.mockResolvedValue([]);
  buildSceneSnapshot.mockReturnValue(null);
});

/**
 * Ključ sekcije → tekst po kojem se prepoznaje da je sekcija na ekranu.
 *
 * Zadnji član govori dolazi li sekcija IZ MODELA. Razlika nije kozmetička:
 * ocjene stižu vlastitim pozivom (`/customer/score`) i više ne čekaju POI-je,
 * pa se njihova kartica pojavi PRIJE nego `buildReportModel` završi. Sve
 * ostalo dolazi iz modela i pojavljuje se odjednom.
 *
 * Zato sidro čekanja NIKAD ne smije biti tablica ocjena — čekanje bi završilo
 * dok model još nije nacrtan, a sljedeća sinkrona provjera pala bi na sekciji
 * koja samo kasni. Upravo se to i događalo: u izdvojenom pokretanju je
 * prolazilo, a u punom suiteu palo pet testova.
 */
const SECTION_MARKER = [
  ['category_scores', /Ocjena lokacije/i, false],
  ['impression', /Nadprosječna lokacija/i, true],
  ['swot', /Snage/i, true],
  ['lifestyle_profile', /Kome ova lokacija najviše odgovara/i, true],
  ['walkability_15min', /15-minutna četvrt/i, true],
  ['expert_comment', /Stručni komentar/i, true],
  /* `practice_meaning` (plaćena sekcija) više nema vlastiti popis (A1): njegov
     sadržaj nose SWOT „Snage/Slabosti" kao rečenice s dokazom, pa marker
     „Što to znači u praksi" ne postoji ni uz puna prava. */
  ['who_is_it_for', /Za koga je ova lokacija/i, true],
  // `sources` ne ovisi o modelu — tekst je statičan i pojavi se čim je sekcija
  // plaćena. Zato `false`: kao sidro čekanja bi pustio provjeru prerano.
  ['sources', /Izvori podataka/i, false],
  // Prijevoz dolazi iz POI grupa, ne iz modela — kao i ocjene, stigne ranije.
  ['public_transport', /Javni prijevoz u blizini/i, false],
  ['zones_membership', /Teritorijalna pripadnost i rizici/i, true],
  ['parks_greenery', /Pokrivenost parkovima i zelenilom/i, true],
  ['info_layers', /Informativni slojevi/i, true],
  // Faza D: kartica postoji samo uz plaćenu sekciju (i backend zaključava
  // `/PlannedProject/near`, ali model se gradi u pregledniku).
  ['planned_projects', /Planirani gradski zahvati u blizini/i, true],
];

const ALL_KEYS = SECTION_MARKER.map(([key]) => key);

describe('sekcije bez vlastitog endpointa poštuju enabledSections', () => {
  it('s punim pravima su sve na ekranu', async () => {
    render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );

    /* Čeka se sekcija IZ MODELA, ne tablica ocjena.
       Ocjene više ne čekaju POI-je (ulaz gradi backend, `/customer/score`), pa
       se njihova kartica pojavi PRIJE nego `buildReportModel` završi. Sidro
       mora biti nešto što postoji tek kad je model gotov; ostalo se onda
       provjerava sinkrono, da test padne na sekciji koja fali, a ne na
       isteklom čekanju. */
    expect(await screen.findByText(/Stručni komentar/i)).toBeInTheDocument();
    for (const [, marker] of SECTION_MARKER) {
      expect(screen.getByText(marker)).toBeInTheDocument();
    }
  });

  it.each(SECTION_MARKER)('bez prava na „%s" te sekcije nema', async (key, marker) => {
    const granted = ALL_KEYS.filter((k) => k !== key);
    render(
      <CustomerResultScreen analysis={analysisWith(granted)} token="tok" onClose={() => {}} />
    );

    /* Odsutnost nešto znači tek kad je ekran STVARNO složen. Zato se prvo čeka
       neka od preostalih sekcija IZ MODELA — njezina pojava dokazuje da je
       model stigao, pa prazno mjesto nije samo „još nije nacrtano". Bez toga bi
       test prolazio i da brave uopće nema.

       `fromModel` filtar je nužan: tablica ocjena stiže ranije i kao sidro bi
       pustila provjeru prerano. */
    const [, presentMarker] = SECTION_MARKER.find(([k, , fromModel]) => fromModel && k !== key);
    expect(await screen.findByText(presentMarker)).toBeInTheDocument();

    expect(screen.queryByText(marker)).not.toBeInTheDocument();

    // Ostale sekcije moraju preživjeti: brava koja gasi susjeda je jednako
    // pokvarena kao brava koje nema.
    for (const [otherKey, otherMarker] of SECTION_MARKER) {
      if (otherKey === key) continue;
      expect(screen.getByText(otherMarker)).toBeInTheDocument();
    }
  });

  /* Neplaćeni planirani zahvati ne smiju ni krenuti na mrežu: model dobije
     `null` (kao tržišna cijena) i ne dohvaća. Plaćeni → `undefined`, model
     dohvaća s kupčevim zaglavljima, a backend i sam provjerava sekciju. */
  it.each([
    [true, undefined],
    [false, null],
  ])('planirani zahvati plaćeni=%s → model dobije plannedProjects=%s', async (granted, expected) => {
    const keys = granted ? ALL_KEYS : ALL_KEYS.filter((k) => k !== 'planned_projects');
    render(<CustomerResultScreen analysis={analysisWith(keys)} token="tok" onClose={() => {}} />);
    await waitFor(() => expect(buildReportModel).toHaveBeenCalled());
    const arg = buildReportModel.mock.calls[0][0];
    expect('plannedProjects' in arg).toBe(true);
    expect(arg.plannedProjects).toBe(expected);
  });

  it('karta se pojavljuje samo kad je pregled lokacije plaćen', async () => {
    render(
      <CustomerResultScreen
        analysis={analysisWith([...ALL_KEYS, 'map_overview'])}
        token="tok"
        onClose={() => {}}
      />
    );
    expect(await screen.findByTestId('read-only-map')).toBeInTheDocument();
  });

  it('bez prava na pregled lokacije karte nema', async () => {
    render(<CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />);

    // Sidro: sekcija iz modela dokazuje da je ekran složen do kraja.
    await screen.findByText(/Stručni komentar/i);
    expect(screen.queryByTestId('read-only-map')).not.toBeInTheDocument();
  });

  it('bez ijedne od tih sekcija ne ostaje nijedna prazna kartica', async () => {
    render(<CustomerResultScreen analysis={analysisWith([])} token="tok" onClose={() => {}} />);

    // „Sadržaji u okolici" ne ovise o ovim ključevima (backend filtrira retke),
    // pa služe kao sidro: kad su tu, dohvat je gotov i model je izračunat.
    expect(await screen.findByRole('heading', { name: /Sadržaji u okolici/i })).toBeInTheDocument();
    await waitFor(() => expect(buildReportModel).toHaveBeenCalled());

    for (const [, marker] of SECTION_MARKER) {
      expect(screen.queryByText(marker)).not.toBeInTheDocument();
    }
    // Naslov „Zaključak" bez ijednog svog dijela bio bi prazna kartica — kupcu
    // poruka da nešto nedostaje, a to je upravo ono što se izbjegava.
    expect(screen.queryByText(/^Zaključak$/)).not.toBeInTheDocument();
  });
});

/* Vozni red javnog prijevoza uz odredište (BLOK D2).

   Ovdje je brava skupa: jedno odredište pokreće ŠESNAEST upita OTP-u
   (2 tipa dana × 4 termina × 2 smjera). Kad `public_transport` nije plaćen,
   nijedan od njih ne smije krenuti — a to se ne vidi na ekranu, pa test gleda
   poziv, ne prikaz. */
describe('vozni red se traži samo kad je javni prijevoz plaćen', () => {
  const submitDestination = async () => {
    /* Obrazac postoji tek kad ekran otkrije rezultat — do tada stoji vrtuljak.
       `findBy*` je zato dio ugovora, ne udobnost: sinkroni `getBy*` je ovdje
       padao s „nema takvog polja" i to je bio ISPRAVAN nalaz. */
    fireEvent.change(await screen.findByLabelText(/Kamo svakodnevno putujete/i), {
      target: { value: 'Radnička cesta 50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Izračunaj/i }));
  };

  beforeEach(() => {
    fetchCustomerCommute.mockResolvedValue({
      data: {
        label: 'Radnička cesta 50',
        lat: 45.80,
        lon: 16.02,
        car: { distanceKm: 5.2, timeMin: 14 },
        walk: { distanceKm: 5.0, timeMin: 62 },
        remainingDestinations: 2,
        carSchedules: null,
      },
    });
    buildOtpSchedules.mockResolvedValue([]);
  });

  it('s plaćenim prijevozom se traži', async () => {
    render(
      <CustomerResultScreen
        analysis={analysisWith(['commute_jobs', 'public_transport'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await submitDestination();
    await waitFor(() => expect(buildOtpSchedules).toHaveBeenCalled());

    // Ishodište je analizirana lokacija, ne nešto iz unosa — propusnica veže
    // polazište, a i tablica bi inače mjerila put s krivog mjesta.
    const args = buildOtpSchedules.mock.calls[0][0];
    expect(args.home).toEqual({ lat: 45.81, lon: 15.97 });
    expect(args.work).toEqual({ lat: 45.80, lon: 16.02 });
  });

  it('bez plaćenog prijevoza se NE traži, a put do posla i dalje radi', async () => {
    render(
      <CustomerResultScreen
        analysis={analysisWith(['commute_jobs'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await submitDestination();

    // Auto i pješke su plaćeni i moraju se pojaviti — dokaz da je odredište
    // stvarno obrađeno, pa odsutnost poziva OTP-u nešto znači.
    expect(await screen.findByText('Radnička cesta 50')).toBeInTheDocument();
    expect(buildOtpSchedules).not.toHaveBeenCalled();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Sadržaj analize (zadatak 5, 5. 9. 2026.)

   Ekran je dvadesetak kartica u jednom stupcu bez ijednog puta do njih. Traka
   sadržaja je taj put — ali samo ako NIKAD ne nudi sekciju koje na ekranu
   nema. Zato se popis izvodi iz RENDERIRANOG DOM-a, a ne iz kataloga sekcija
   ni iz `can.*`: prepisani uvjeti bi se razišli sa stvarnim prikazom, i
   sadržaj bi nudio sekciju koju kupac nije platio.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('sadržaj analize vodi samo na ono što je na ekranu', () => {
  it('traka nudi sekcije koje postoje', async () => {
    render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );
    /* Popis se puni u `useEffect` nakon commita — u pregledniku isti okvir, u
       testu jedan prolaz iza naslova. Zato se čeka TRAKA, ne naslov. */
    const toc = await screen.findByRole('navigation', { name: /Sadržaj analize/i });
    expect(within(toc).getByRole('button', { name: /Ocjena lokacije/i })).toBeInTheDocument();
    expect(within(toc).getByRole('button', { name: /Stručni komentar/i })).toBeInTheDocument();
  });

  it('NE nudi sekciju koju kupac nije platio', async () => {
    /* Ovo je jedini test koji ovdje čuva novac, a ne udobnost: stavka koja
       vodi na neplaćenu sekciju je obećanje koje puca na klik.
       DOKAZ DA PADA: sagradi `toc` iz kataloga (`SECTION_MARKER`/`can`)
       umjesto iz DOM-a — „Stručni komentar" se pojavi u traci iako sekcije
       na ekranu nema. */
    const granted = ALL_KEYS.filter((k) => k !== 'expert_comment');
    render(
      <CustomerResultScreen analysis={analysisWith(granted)} token="tok" onClose={() => {}} />
    );
    const toc = await screen.findByRole('navigation', { name: /Sadržaj analize/i });
    expect(within(toc).queryByRole('button', { name: /Stručni komentar/i })).toBeNull();
    // Kontrola druge strane: traka nije prazna, pa odsutnost gore nešto znači.
    expect(within(toc).getByRole('button', { name: /Ocjena lokacije/i })).toBeInTheDocument();
  });

  it('svaka stavka ima svoju sekciju u dokumentu', async () => {
    /* Sidro koje ne vodi nikamo izgleda isto kao ono koje vodi — dok se ne
       klikne.
       DOKAZ DA PADA: neka `toc` nosi stavku bez odgovarajuće sekcije (v.
       mutacija u testu „NE nudi sekciju koju kupac nije platio"). */
    const { container } = render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );
    const toc = await screen.findByRole('navigation', { name: /Sadržaj analize/i });
    const labels = within(toc).getAllByRole('button').map((b) => b.textContent.trim());
    expect(labels.length).toBeGreaterThan(1);

    // eslint-disable-next-line testing-library/no-node-access
    const sections = [...container.querySelectorAll('section[id^="crs-sec-"]')];
    const headings = sections
      .map((el) => el.querySelector('h2')?.textContent?.trim())
      .filter(Boolean);
    labels.forEach((l) => expect(headings).toContain(l));
  });

  it('ID sekcije je KLJUČ iz kataloga, ne tekst naslova', async () => {
    /* Ovo je test koji je nedostajao: prethodni je uspoređivao natpise s
       naslovima, pa je preživio mutaciju koja je `id` posve promijenila.

       `id` mora biti izveden iz stabilnog ključa (`config/reportSections.js`),
       a ne iz naslova: naslovi su tekst koji se mijenja („Tržišna cijena" →
       „Cijene u kvartu"), a sidro izvedeno iz teksta pukne pri prvoj takvoj
       izmjeni — i to tiho, jer poveznica ostane, samo više ne vodi nikamo.

       DOKAZ DA PADA: promijeni `secDomId` (npr. skrati ključ ili ga izvedi iz
       naslova) — ovi `id`-evi nestanu. */
    const { container } = render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );
    await screen.findByRole('navigation', { name: /Sadržaj analize/i });

    // Ključevi su iz kataloga i moraju stajati doslovno, znak po znak.
    ['category_scores', 'expert_comment', 'walkability_15min', 'public_transport']
      .forEach((key) => {
        // eslint-disable-next-line testing-library/no-node-access
        expect(container.querySelector(`section#crs-sec-${key}`)).not.toBeNull();
      });

    // I traka doista pokazuje na te iste `id`-eve, a ne na neke svoje.
    const toc = screen.getByRole('navigation', { name: /Sadržaj analize/i });
    const ocjena = within(toc).getByRole('button', { name: /Ocjena lokacije/i });
    // eslint-disable-next-line testing-library/no-node-access
    expect(container.querySelector('section#crs-sec-category_scores')?.querySelector('h2')?.textContent)
      .toContain(ocjena.textContent.trim());
  });

  it('traka se ne prikazuje dok se rezultat učitava', async () => {
    /* Do `revealed` je u tijelu samo učitavatelj; sadržaj iznad njega bi
       nabrajao sekcije kojih još nema.

       ⚠ To NE čuva nikakva provjera u kodu nego sam izvod: sekcije žive unutar
       `{revealed && …}`, pa ih upit prije otkrivanja ne nađe i popis ostane
       prazan. Ovdje je stajala provjera `if (!revealed) return;` — mutacija ju
       je razotkrila kao mrtav kod i maknuta je.

       DOKAZ DA PADA: neka se traka crta i pri `toc.length === 0` (makni uvjet
       `toc.length > 1`) — pojavi se prazna traka prije rezultata. */
    render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );
    expect(screen.queryByRole('navigation', { name: /Sadržaj analize/i })).toBeNull();

    expect(await screen.findByRole('navigation', { name: /Sadržaj analize/i })).toBeInTheDocument();
  });
});

/* Najbliže javne usluge (BLOK C1).

   Endpoint je kupcu otvoren i brava mu je na RETKU (`objects_in_reach`), pa bi
   poziv bez prava vratio prazno i sekcija bi svejedno izostala — ali bi se
   svejedno dogodio. Poziv koji nitko neće vidjeti je potrošeno čitanje i
   sekunda čekanja, pa se ne šalje. To se ne vidi na ekranu; test gleda poziv. */
describe('najbliže javne usluge se traže samo uz „objects_in_reach"', () => {
  it('s plaćenim sadržajima se traže, s koordinatama analize', async () => {
    render(
      <CustomerResultScreen
        analysis={analysisWith(['objects_in_reach'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await waitFor(() => expect(fetchCustomerClosestServices).toHaveBeenCalled());
    // Lokacija dolazi iz analize, ne iz unosa — propusnica je veže uz nju.
    expect(fetchCustomerClosestServices).toHaveBeenCalledWith('tok', 'a1', 45.81, 15.97);
  });

  it('bez tog prava se ne traže', async () => {
    render(
      <CustomerResultScreen
        analysis={analysisWith(['category_scores'])}
        token="tok"
        onClose={() => {}}
      />
    );
    // Sidro: ekran je stvarno složen, pa odsutnost poziva nešto znači.
    expect(await screen.findByRole('heading', { name: /Ocjena lokacije/i })).toBeInTheDocument();
    expect(fetchCustomerClosestServices).not.toHaveBeenCalled();
  });

  it('kad usluge stignu, tablica je na ekranu', async () => {
    buildReportModel.mockResolvedValue({
      ...MODEL,
      closestServices: [
        { serviceType: 'pharmacies', label: '💊 Ljekarna', name: 'Ljekarna Ilica', distanceMeters: 240, walkingMinutes: 3 },
      ],
    });
    render(
      <CustomerResultScreen
        analysis={analysisWith(['objects_in_reach'])}
        token="tok"
        onClose={() => {}}
      />
    );
    expect(await screen.findByText('Ljekarna Ilica')).toBeInTheDocument();
  });
});

/* Prometne prognoze za automobil (`traffic_forecasts`).

   Za razliku od voznog reda, ovo NE računa preglednik — TomTom se plaća po
   pozivu pa ih backend vraća uz odredište. Test zato ne gleda poziv nego
   prikaz, i to da se brava poštuje. */
describe('prometne prognoze', () => {
  const withSchedules = () => {
    fetchCustomerCommute.mockResolvedValue({
      data: {
        label: 'Radnička cesta 50',
        lat: 45.80,
        lon: 16.02,
        car: { distanceKm: 5.2, timeMin: 14 },
        walk: null,
        remainingDestinations: 2,
        carSchedules: [
          { dayType: 'weekday', time: '08:00', toDurationMin: 27, fromDurationMin: 31 },
        ],
      },
    });
    buildReportModel.mockResolvedValue({
      ...MODEL,
      commute: [{
        label: 'Radnička cesta 50',
        carSchedules: [{ dayType: 'Radni dan', time: '08:00', toDuration: '27 min', fromDuration: '31 min' }],
      }],
    });
  };

  const submit = async () => {
    // Vidi `submitDestination` — obrazac dolazi tek s otkrivanjem rezultata.
    fireEvent.change(await screen.findByLabelText(/Kamo svakodnevno putujete/i), {
      target: { value: 'Radnička cesta 50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Izračunaj/i }));
  };

  it('s plaćenom sekcijom tablica je na ekranu', async () => {
    withSchedules();
    render(
      <CustomerResultScreen
        analysis={analysisWith(['commute_jobs', 'traffic_forecasts'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await submit();
    expect(await screen.findByText(/Prometne prognoze za automobil/i)).toBeInTheDocument();
    expect(screen.getByText('27 min')).toBeInTheDocument();
  });

  it('bez te sekcije tablice nema, a put do posla ostaje', async () => {
    withSchedules();
    /* `expert_comment` je ovdje NAMJERNO uključen iako s prognozama nema veze:
       služi kao sidro. Dolazi IZ MODELA, pa njegova pojava dokazuje da je model
       nacrtan — a tek tada odsutnost tablice prognoza nešto znači.

       Bez sidra je test bio prazan hod: `can.traffic` sam privremeno postavio
       na `true` i test je i dalje prolazio, jer je provjeravao ekran prije nego
       je model uopće stigao. Ni broj poziva `buildReportModel` nije pomogao —
       poziv se dogodi prije nego se model iscrta. */
    render(
      <CustomerResultScreen
        analysis={analysisWith(['commute_jobs', 'expert_comment'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await submit();
    expect(await screen.findByText('Radnička cesta 50')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /Stručni komentar/i })).toBeInTheDocument();

    expect(screen.queryByText(/Prometne prognoze za automobil/i)).not.toBeInTheDocument();
  });

  it('kupcu piše koliko odredišta još smije dodati', async () => {
    withSchedules();
    render(
      <CustomerResultScreen analysis={analysisWith(['commute_jobs'])} token="tok" onClose={() => {}} />
    );
    await submit();
    // Forma koja bez najave nestane nakon trećeg unosa izgleda kao kvar.
    expect(await screen.findByText(/još 2 odredišta/i)).toBeInTheDocument();
  });
});


/* ── Čekanje na sve, pa prikaz odjednom ───────────────────────────────────── */

/**
 * Prije je svaka sekcija ulazila na ekran čim njezin dohvat stigne. To izgleda
 * brzo, a čita se kao kvar: ocjena se mijenja dok je kupac gleda, naslov
 * „Javni prijevoz u blizini" stoji nad praznim prostorom sekundu prije nego
 * stajališta stignu — a prazan naslov je TVRDNJA da stajališta nema.
 *
 * Zato se čeka da se svi dohvati sleg­nu. Opasnost takvog pravila je tiha:
 * jedan dohvat koji nikad ne javi da je gotov zaključa plaćenu analizu pod
 * vrtuljkom. Zato uz njega ide i tvrda granica čekanja — i ona se ovdje
 * provjerava, jer inače ne bi bila obrana nego komentar.
 *
 * PROVJERENO DA PADAJU: bez `revealed` u renderu prolazi samo prvi test; bez
 * `REVEAL_TIMEOUT_MS` pada onaj o dohvatu koji zapne.
 */
describe('rezultat se prikazuje tek kad je sve spremno', () => {
  it('dok dohvati traju, na ekranu je vrtuljak i nijedan naslov sekcije', () => {
    // Točke ne stižu nikad — ostali dohvati su gotovi u istom trenutku.
    fetchCustomerPoints.mockReturnValue(new Promise(() => {}));
    render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );

    expect(screen.getByRole('status')).toBeInTheDocument();
    // Naslov bez sadržaja je gore od vrtuljka: čita se kao nalaz.
    expect(screen.queryByText(/Ocjena lokacije/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Koordinate/i)).not.toBeInTheDocument();
  });

  it('kad sve stigne, vrtuljka nema i rezultat je tu', async () => {
    render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );

    expect(await screen.findByText(/Stručni komentar/i)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('dohvat koji zapne ne drži ekran zauvijek', async () => {
    jest.useFakeTimers();
    try {
      fetchCustomerPoints.mockReturnValue(new Promise(() => {}));
      render(
        <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
      );
      expect(screen.getByRole('status')).toBeInTheDocument();

      // Granica čekanja. Bez nje bi plaćena analiza ostala pod vrtuljkom.
      await act(async () => { jest.advanceTimersByTime(20000); });

      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      // Ono što JEST stiglo se prikazuje; sekcije koje kasne dopune se same.
      expect(screen.getByText(/Koordinate/i)).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('vrtuljak se NE vraća kad se model kasnije pregradi', async () => {
    /* `public_transport` je u ALL_KEYS, pa odredište povlači i vozni red.
       Bez ovoga `buildOtpSchedules()` vrati `undefined`, `.then` pukne — i
       greška ispliva tek u SLJEDEĆEM testu, gdje nema nikakve veze s njim. */
    buildOtpSchedules.mockResolvedValue([]);
    fetchCustomerCommute.mockResolvedValue({
      data: {
        label: 'Radnička cesta 50',
        lat: 45.80,
        lon: 16.02,
        car: { distanceKm: 5.2, timeMin: 14 },
        walk: null,
        remainingDestinations: 2,
      },
    });
    render(
      <CustomerResultScreen
        analysis={analysisWith([...ALL_KEYS, 'commute_jobs'])}
        token="tok"
        onClose={() => {}}
      />
    );
    await screen.findByText(/Stručni komentar/i);

    // Novo odredište pregrađuje model. Vrtuljak preko već pročitanog teksta
    // izgleda kao da se analiza ponavlja — otkriveno ostaje otkriveno.
    fireEvent.change(screen.getByLabelText(/Kamo svakodnevno putujete/i), {
      target: { value: 'Radnička cesta 50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Izračunaj/i }));

    await waitFor(() => expect(fetchCustomerCommute).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Stručni komentar/i })).toBeInTheDocument();
  });
});

/* ── 3D okolina ───────────────────────────────────────────────────────────── */

/**
 * Zašto ovo ima vlastiti test: kad je Overpass odbio zahtjev, kod je hvatao
 * grešku praznim `catch {}` i ekran je pisao „nisu dostupni ZA OVU LOKACIJU".
 * To je bilo netočno — podaci postoje, izvor je bio zauzet — pa je kupac
 * dobivao krivu pouku, a mi nijedan trag u konzoli.
 */
describe('3D okolina javlja ŠTO je pošlo po zlu', () => {
  it('pad dohvata se ne prikazuje kao „ova lokacija nema podataka"', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      fetchOsmBuildings.mockRejectedValue(new Error('HTTP 429'));
      render(
        <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
      );

      expect(await screen.findByText(/izvor je zauzet/i)).toBeInTheDocument();
      expect(screen.queryByText(/nema upisanih tlocrta/i)).not.toBeInTheDocument();
      // Trag u konzoli je jedini način da se sazna ZAŠTO, kad se dogodi kupcu.
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('lokacija bez tlocrta dobiva svoju, drukčiju rečenicu', async () => {
    // `buildSceneSnapshot` vraća null kad nema nijedne zgrade.
    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );

    expect(await screen.findByText(/nema upisanih tlocrta/i)).toBeInTheDocument();
    expect(screen.queryByText(/izvor je zauzet/i)).not.toBeInTheDocument();
  });

  it('sa scenom se crta karta, a ne poruka', async () => {
    buildSceneSnapshot.mockReturnValue({
      v: 1,
      anchor: { lat: 45.81, lon: 15.97 },
      radiusM: 250,
      subjectId: 1,
      timeZone: 'Europe/Zagreb',
      // Pravi prsten, ne prazan niz: `sceneToBuildings` iz njega računa težište
      // i polumjer, a prazan prsten daje NaN — što bi test pretvorilo u zagonetku.
      buildings: [{
        i: 1,
        h: 12,
        s: 1,
        r: [[15.9700, 45.8100], [15.9702, 45.8100], [15.9702, 45.8102], [15.9700, 45.8102], [15.9700, 45.8100]],
      }],
    });
    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );

    expect(await screen.findByTestId('report-3d')).toBeInTheDocument();
    expect(screen.queryByText(/nema upisanih tlocrta/i)).not.toBeInTheDocument();
  });
});

/* ── Lanac izvora na kupčevu ekranu ───────────────────────────────────────── */

/**
 * Ovdje se provjerava UVEZIVANJE, ne sam lanac (njegov je test u
 * `utils/buildingSources.test.js`): zove li kupčev ekran bazu s propusnicom,
 * poštuje li redoslijed, i završava li izvor u snimci.
 *
 * PROVJERENO DA PADAJU — i to na način koji vrijedi zapisati: prva verzija
 * OVIH testova prošla je s pokvarenim mockom. `fetchCustomerBuildingHeights`
 * nije bio u tvornici mocka, pa je predani `fetchFromDb` bacao `undefined is
 * not a function`, lanac je to uredno uhvatio i pao na OSM — a suite je bio
 * zelen. Četvrti put da zeleni test s rupom otkrije samo namjerno lomljenje.
 */
describe('3D scena ide prvo u našu bazu', () => {
  const RING = [
    [15.9700, 45.8100], [15.9702, 45.8100],
    [15.9702, 45.8102], [15.9700, 45.8102], [15.9700, 45.8100],
  ];
  const dbRow = {
    id: 42, ring: RING, height: 18.4, baseElevationM: 116.5,
    areaM2: 1249.8, cLat: 45.8101, cLon: 15.9701, distM: 12.3,
    heightIsEstimated: false,
  };

  it('baza se zove s propusnicom i koordinatama analize', async () => {
    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );
    await waitFor(() => expect(fetchCustomerBuildingHeights).toHaveBeenCalled());

    // Propusnica i analiza, a ne samo token: endpoint nosi `RequiresAnalysis`.
    expect(fetchCustomerBuildingHeights).toHaveBeenCalledWith(
      'tok', 'a1', { lat: 45.81, lon: 15.97, radiusM: 250 }
    );
  });

  it('kad baza ima zgrade, Overpass se NE zove', async () => {
    fetchCustomerBuildingHeights.mockResolvedValue([dbRow]);
    buildSceneSnapshot.mockReturnValue({
      v: 1, anchor: { lat: 45.81, lon: 15.97 }, radiusM: 250,
      source: 'dgu', buildings: [{ i: 1, h: 18.4, r: RING }],
    });

    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );
    expect(await screen.findByTestId('report-3d')).toBeInTheDocument();
    // Vanjski servis se ne dira kad imamo vlastite podatke.
    expect(fetchOsmBuildings).not.toHaveBeenCalled();
  });

  it('izvor iz lanca završi u snimci — napomena o porijeklu ovisi o njemu', async () => {
    fetchCustomerBuildingHeights.mockResolvedValue([dbRow]);
    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );
    await waitFor(() => expect(buildSceneSnapshot).toHaveBeenCalled());

    const arg = buildSceneSnapshot.mock.calls[0][0];
    expect(arg.source).toBe('dgu');
  });

  it('bez pokrivenosti u bazi pada na Overpass i to zapisuje kao izvor', async () => {
    fetchCustomerBuildingHeights.mockResolvedValue([]);
    render(
      <CustomerResultScreen analysis={analysisWith(['map_3d'])} token="tok" onClose={() => {}} />
    );
    await waitFor(() => expect(fetchOsmBuildings).toHaveBeenCalled());

    expect(buildSceneSnapshot.mock.calls[0][0].source).toBe('osm');
  });

  it('bez plaćene sekcije se ne zove nijedan izvor', async () => {
    render(
      <CustomerResultScreen analysis={analysisWith([])} token="tok" onClose={() => {}} />
    );
    await screen.findByText(/Koordinate/i);

    // Sekcija koja se ne prikazuje ne smije trošiti ni naš upit ni tuđu kvotu.
    expect(fetchCustomerBuildingHeights).not.toHaveBeenCalled();
    expect(fetchOsmBuildings).not.toHaveBeenCalled();
  });
});

describe('odredište upisano prije pokretanja analize („gdje gravitirate")', () => {
  /* Polje na pokretanju analize stiže ovamo kao `initialDestination` i mora
     proći ISTIM putem kao ručni unos — jedan poziv, jedna kvota. Brava:
     kad `commute_jobs` nije plaćen, ništa se ne šalje i bez poruke (polje je
     neobavezno; greška bi otkrivala sekciju koju kupac nema pravo vidjeti).

     PROVJERENO DA PADAJU: makneš li efekt s `initialCommuteSentRef`om, prvi
     test ostane bez poziva; makneš li provjeru `canSeeCommute` u efektu, drugi
     test vidi poziv koji nije smio poći. */

  const withDestination = () => {
    fetchCustomerCommute.mockResolvedValue({
      data: {
        label: 'Radnička cesta 50', lat: 45.80, lon: 16.02,
        car: { distanceKm: 5.2, timeMin: 14 },
        walk: { distanceKm: 5.0, timeMin: 62 },
        remainingDestinations: 2,
      },
    });
    /* `public_transport` je u ALL_KEYS, pa odredište povlači i vozni red.
       Bez ovoga lažni `buildOtpSchedules()` vrati `undefined`, `.then` pukne i
       greška ispliva u sljedećem testu — v. upozorenje u bloku o vožnji gore. */
    buildOtpSchedules.mockResolvedValue([]);
  };

  it('šalje se JEDNOM, kroz isti put kao ručni unos', async () => {
    withDestination();
    render(
      <CustomerResultScreen
        analysis={analysisWith([...ALL_KEYS, 'commute_jobs'])}
        token="tok"
        initialDestination="Radnička cesta 50"
        onClose={() => {}}
      />
    );

    // Sidro: ekran je složen — upravo tada je i efekt morao odrađiti.
    await screen.findByText(/Stručni komentar/i);
    await waitFor(() => expect(fetchCustomerCommute).toHaveBeenCalledTimes(1));
    // Četvrti argument je label — isti tekst, da opis retka ne ovisi o
    // geokoderu da ga pogodi.
    expect(fetchCustomerCommute)
      .toHaveBeenCalledWith('tok', 'a1', 'Radnička cesta 50', 'Radnička cesta 50');
  });

  it('bez plaćenog `commute_jobs` se ne šalje — i bez poruke', async () => {
    withDestination();
    render(
      <CustomerResultScreen
        analysis={analysisWith(ALL_KEYS)}
        token="tok"
        initialDestination="Radnička cesta 50"
        onClose={() => {}}
      />
    );

    await screen.findByText(/Stručni komentar/i);
    await waitFor(() => expect(buildReportModel).toHaveBeenCalled());
    expect(fetchCustomerCommute).not.toHaveBeenCalled();
  });
});

describe('obavijest „beta verzija"', () => {
  it('stoji i na ekranu rezultata — ulazna stranica je ispod njega', async () => {
    const { container } = render(
      <CustomerResultScreen
        analysis={analysisWith(ALL_KEYS)}
        token="tok"
        onClose={() => {}}
        betaNotice="Ovo je beta verzija."
      />
    );
    // Sidro: ekran je složen do kraja.
    await screen.findByText(/Stručni komentar/i);

    /* DOKAZ: makni blok `{betaNotice && …}` iz CustomerResultScreen — traka
       nestane i tvrdnja padne. */
    const strip = container.querySelector('.crs-beta');
    expect(strip).not.toBeNull();
    expect(strip).toHaveTextContent('Ovo je beta verzija.');
  });

  it('bez teksta nema trake', async () => {
    const { container } = render(
      <CustomerResultScreen analysis={analysisWith(ALL_KEYS)} token="tok" onClose={() => {}} />
    );
    await screen.findByText(/Stručni komentar/i);
    expect(container.querySelector('.crs-beta')).toBeNull();
  });
});

describe('odabrani prijedlog odredišta nosi koordinatu', () => {
  const DEST_LABEL = 'Radnička cesta 50, Trnje, Zagreb';

  it('šalje je uz tekst, da se ispis prijedloga ne pretražuje ponovno', async () => {
    fetchCustomerCommute.mockResolvedValue({
      data: {
        label: DEST_LABEL, lat: 45.8, lon: 16.02,
        car: { distanceKm: 5.2, timeMin: 14 },
        walk: { distanceKm: 5.0, timeMin: 62 },
        remainingDestinations: 2,
      },
    });
    buildOtpSchedules.mockResolvedValue([]);

    render(
      <CustomerResultScreen
        analysis={analysisWith([...ALL_KEYS, 'commute_jobs'])}
        token="tok"
        initialDestination={DEST_LABEL}
        initialDestinationPoint={{ lat: 45.8, lon: 16.02 }}
        onClose={() => {}}
      />
    );
    await screen.findByText(/Stručni komentar/i);

    /* DOKAZ: makni treći argument iz `addDestination(undefined, dest,
       initialDestinationPoint)` — poziv ode bez koordinate. */
    await waitFor(() => expect(fetchCustomerCommute).toHaveBeenCalledWith(
      'tok', 'a1', DEST_LABEL, DEST_LABEL, { lat: 45.8, lon: 16.02 },
    ));
  });

  it('odredište izvan područja dobiva svoju poruku', async () => {
    fetchCustomerCommute.mockResolvedValue({ outsideArea: true, area: 'Grad Zagreb i Zagrebačka županija' });

    render(
      <CustomerResultScreen
        analysis={analysisWith([...ALL_KEYS, 'commute_jobs'])}
        token="tok"
        initialDestination="Karlovac"
        onClose={() => {}}
      />
    );
    await screen.findByText(/Stručni komentar/i);

    expect(await screen.findByText(
      /Odredište je izvan područja koje zasad pokrivamo \(Grad Zagreb i Zagrebačka županija\)/,
    )).toBeInTheDocument();
  });
});
