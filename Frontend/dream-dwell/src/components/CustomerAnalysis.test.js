/**
 * Kupčeva stranica — stanja i pravilo „bez uređivanja".
 *
 * Dvije stvari koje se ovdje čuvaju:
 *
 * 1. NIJEDNA KONTROLA KOJA MIJENJA PODATKE. `/analiza` je javna stranica za
 *    kupca; kontrola koja bi ondje mijenjala konfiguraciju bila bi rupa, a lako
 *    se ušulja kad se komponente dijele s internim alatom. Test broji što je na
 *    ekranu, ne vjeruje pravilu u komentaru.
 *
 * 2. RAZLOZI NEUSPJEHA SE NE MIJEŠAJU. Potrošena kvota, nenađena adresa i
 *    prečesto traženje traže tri različite reakcije kupca. Jedna generička
 *    poruka pretvorila bi ih u „nešto ne radi", nakon čega kupac zove nas.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

jest.mock('../utils/customerSession', () => ({
  readTokenFromHash: jest.fn(),
  fetchCustomerSession: jest.fn(),
  startCustomerAnalysis: jest.fn(),
  allSectionKeys: jest.fn(() => ['map_3d']),
  customerHeaders: jest.fn(() => ({})),
}));

// 3D karta traži WebGL; ovdje nas zanima stranica, ne crtanje.
// Lažni ekran nudi i gumb koji javlja snimku, jer se usporedba hrani upravo
// tim pozivom — bez njega se ponašanje roditelja ne može ispitati.
jest.mock('./CustomerResultScreen', () => ({
  __esModule: true,
  default: ({ analysis, onClose, onSnapshot, initialDestination, initialDestinationPoint, betaNotice }) => (
    <div data-testid="result">
      <span>{analysis.resolvedAddress}</span>
      {/* Ekran rezultata je preko cijelog prozora; beta ograda mu se mora PREDATI. */}
      <span data-testid="result-beta">{betaNotice || ''}</span>
      <span data-testid="initial-destination-point">
        {initialDestinationPoint ? `${initialDestinationPoint.lat},${initialDestinationPoint.lon}` : ''}
      </span>
      {/* Ispisuje se da se može provjeriti STIŽE LI odredište s pokretanja.
          Sama komponenta ga šalje kroz `addDestination`; to čuva
          `CustomerResultScreen.test.js`. Ovdje je pitanje samo predaje. */}
      <span data-testid="initial-destination">{initialDestination}</span>
      <button onClick={onClose}>zatvori</button>
      <button
        onClick={() => onSnapshot({
          analysisId: analysis.analysisId,
          address: analysis.resolvedAddress,
          totalItems: 10,
          topCategories: [],
          commuteJobs: [],
        })}
      >
        javi snimku
      </button>
    </div>
  ),
}));

// eslint-disable-next-line import/first
import CustomerAnalysis from './CustomerAnalysis';
// eslint-disable-next-line import/first
import {
  readTokenFromHash,
  fetchCustomerSession,
  startCustomerAnalysis,
} from '../utils/customerSession';

const session = {
  label: 'Agencija X',
  allowPdfExport: false,
  remainingAnalyses: 3,
  // `location_comparison` stoji ovdje jer je usporedba PLAĆENA stavka kataloga.
  // Testovi usporedbe niže polaze od kupca koji ju je kupio; zadnji test u tom
  // bloku dokazuje što se dogodi kad nije.
  enabledSections: ['map_3d', 'location_comparison'],
};

/* CRA postavlja `resetMocks: true`, pa se implementacije zadane u `jest.fn(impl)`
   brišu prije SVAKOG testa. Zato se postavljaju ovdje, ne pri stvaranju mocka —
   inače `readTokenFromHash` vraća undefined i svaki test završi na „link nije
   važeći", što izgleda kao kvar komponente, a nije. */
beforeEach(() => {
  readTokenFromHash.mockReturnValue('tok');
  fetchCustomerSession.mockResolvedValue({ ok: true, session });
});

describe('stanja linka', () => {
  it('nevažeći link ne nudi pretragu', async () => {
    fetchCustomerSession.mockResolvedValue({ ok: false, reason: 'invalid' });
    render(<CustomerAnalysis />);
    expect(await screen.findByText(/Link nije važeći/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Adresa za analizu/i)).not.toBeInTheDocument();
  });

  it('kvar mreže nudi ponovni pokušaj, ne poruku o nevažećem linku', async () => {
    fetchCustomerSession.mockResolvedValue({ ok: false, reason: 'network' });
    render(<CustomerAnalysis />);
    expect(await screen.findByText(/Trenutno nedostupno/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pokušaj ponovno/i })).toBeInTheDocument();
  });

  it('aktivan link pokazuje kvotu i tražilicu', async () => {
    render(<CustomerAnalysis />);
    expect(await screen.findByText(/Link je aktivan/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Adresa za analizu/i)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });
});

describe('pokretanje analize', () => {
  const type = (value) =>
    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value } });

  it('otvara rezultat i umanjuje preostalu kvotu', async () => {
    startCustomerAnalysis.mockResolvedValue({
      ok: true,
      analysis: { lat: 45.81, lon: 15.97, resolvedAddress: 'Ilica 100', enabledSections: [], remainingAnalyses: 2 },
    });

    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    type('Ilica 100');
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    expect(await screen.findByTestId('result')).toBeInTheDocument();
    // Kupac mora odmah vidjeti točan preostatak, bez osvježavanja stranice.
    expect(await screen.findByText('2')).toBeInTheDocument();
  });

  it.each([
    ['quota', /sve analize/i],
    ['not_found', /nismo pronašli/i],
    ['too_many', /Previše pretraga/i],
  ])('razlog „%s" dobiva svoju poruku', async (reason, expected) => {
    startCustomerAnalysis.mockResolvedValue({ ok: false, reason });

    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    type('Ilica 100');
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.queryByTestId('result')).not.toBeInTheDocument();
  });

  it('prazan unos ne troši analizu', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    // Gumb je onemogućen dok nema teksta — klik ne smije ništa pokrenuti.
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));
    expect(startCustomerAnalysis).not.toHaveBeenCalled();
  });

  it('potrošena kvota onemogućuje pretragu', async () => {
    fetchCustomerSession.mockResolvedValue({
      ok: true, session: { ...session, remainingAnalyses: 0 },
    });
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    expect(screen.getByLabelText(/Adresa za analizu/i)).toBeDisabled();
    expect(screen.getByText(/Paket je iskorišten/i)).toBeInTheDocument();
  });
});

describe('usporedba dviju lokacija', () => {
  /** Odradi jednu analizu do kraja i javi njezinu snimku roditelju. */
  const analyze = async (address, analysisId) => {
    startCustomerAnalysis.mockResolvedValue({
      ok: true,
      analysis: {
        analysisId, lat: 45.81, lon: 15.97,
        resolvedAddress: address, enabledSections: [], remainingAnalyses: 5,
      },
    });

    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: address } });
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    await screen.findByTestId('result');
    fireEvent.click(screen.getByRole('button', { name: /javi snimku/i }));
    fireEvent.click(screen.getByRole('button', { name: /zatvori/i }));
  };

  it('jedna lokacija ne nudi usporedbu', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    await analyze('Ilica 100', 'a1');

    // Jedna lokacija NIJE usporedba. Gumb koji se pojavi prerano puca na klik.
    expect(screen.queryByRole('button', { name: /Usporedi/i })).not.toBeInTheDocument();
  });

  it('dvije lokacije otvaraju tablicu s obje adrese', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    await analyze('Ilica 100', 'a1');
    await analyze('Vukovarska 5', 'a2');

    fireEvent.click(await screen.findByRole('button', { name: /Usporedi/i }));

    const dialog = await screen.findByRole('dialog', { name: /Usporedba/i });
    expect(dialog).toHaveTextContent('Ilica 100');
    expect(dialog).toHaveTextContent('Vukovarska 5');
  });

  /**
   * Snimka iste analize stiže VIŠE PUTA (kad stignu ocjene, pa kad kupac doda
   * odredište). Ako bi se svaki put dodavala, kupac bi nakon dvije lokacije
   * imao četiri stupca — dva zastarjela — i ne bi znao koji je koji.
   */
  it('ponovljena snimka iste analize se zamjenjuje, ne dodaje', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    await analyze('Ilica 100', 'a1');

    // Ista analiza javlja se drugi put.
    await analyze('Ilica 100', 'a1');

    expect(screen.queryByRole('button', { name: /Usporedi/i })).not.toBeInTheDocument();
  });

  /**
   * Usporedba se računa u pregledniku iz gotovih snimaka i ništa ne dohvaća, pa
   * je backend ne može zaključati — jedina brava je ova. Bez nje ju je dobivao
   * svaki kupac s dvije analize, bez obzira što je platio.
   */
  it('kupac bez prava na usporedbu ju ne dobiva ni s dvije lokacije', async () => {
    fetchCustomerSession.mockResolvedValue({
      ok: true,
      session: { ...session, enabledSections: ['map_3d'] },
    });

    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    await analyze('Ilica 100', 'a1');
    await analyze('Vukovarska 5', 'a2');

    expect(screen.queryByRole('button', { name: /Usporedi/i })).not.toBeInTheDocument();
    // Ni najava „spremne su dvije lokacije" ne smije ostati: ona bi rekla kupcu
    // da nešto postoji, a ne bi mu dala ništa.
    expect(screen.queryByText(/Spremne su dvije lokacije/i)).not.toBeInTheDocument();
  });
});

/* Izravni pristup DOM-u je ovdje NAMJERAN i pravilo `no-node-access` se gasi
   svjesno. Testing Library traži da se pita „vidi li korisnik X"; ovi testovi
   pitaju obrnuto — „POSTOJI li išta osim X" — a to se ne može izraziti upitima
   koji nalaze samo ono što traže. Popis gumba i `href`-ova mora biti iscrpan,
   inače brava nad uređivanjem propušta prvu kontrolu koju netko doda. */
/* eslint-disable testing-library/no-node-access */
describe('bez ijedne kontrole za uređivanje', () => {
  it('nema poveznica na interni alat ni na Manager', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    expect(screen.queryByText(/manager/i)).not.toBeInTheDocument();
    expect(document.querySelectorAll('a[href*="/manager"]')).toHaveLength(0);
    expect(document.querySelectorAll('a[href*="/map"]')).toHaveLength(0);
  });

  it('jedini gumb je pokretanje analize', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    const labels = Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim());
    // Usporedba se ovdje NE nudi jer nema dvije snimke — kad ih bude, popis
    // raste za „Usporedi lokacije" i to je dokazano u bloku o usporedbi.
    expect(labels).toEqual(['Analiziraj']);
  });

  it('token se nikad ne ispisuje na ekran', async () => {
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    expect(document.body.textContent).not.toContain('tok');
  });
});


/* ── Odredište „gdje gravitirate" ─────────────────────────────────────────── */

/**
 * Polje koje kupac ispuni PRIJE pokretanja analize.
 *
 * PROVJERENO DA PADA: prije popravka je `CustomerAnalysis` držao `gravitate` u
 * stanju, ispisivao polje — i nikad ga nikome nije predao. Značajka je
 * postojala na ekranu i nije radila ništa, što je gore nego da je nema: kupac
 * upiše adresu, pokrene analizu i zaključi da je proizvod ignorira.
 * Test bez `initialDestination` u lažnom ekranu ne bi to uhvatio, pa ga lažni
 * ekran izričito ispisuje.
 */
describe('odredište upisano prije analize', () => {
  const startOk = () => startCustomerAnalysis.mockResolvedValue({
    ok: true,
    analysis: { lat: 45.81, lon: 15.97, resolvedAddress: 'Ilica 100', enabledSections: [], remainingAnalyses: 2 },
  });

  const run = async (dest) => {
    startOk();
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: 'Ilica 100' } });
    if (dest != null) {
      fireEvent.change(screen.getByLabelText(/Kamo svakodnevno putujete/i), { target: { value: dest } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));
    return screen.findByTestId('result');
  };

  it('stiže do ekrana rezultata', async () => {
    await run('Radnička cesta 50');
    expect(screen.getByTestId('initial-destination')).toHaveTextContent('Radnička cesta 50');
  });

  it('prazno polje ne šalje ništa', async () => {
    await run(null);
    expect(screen.getByTestId('initial-destination')).toBeEmptyDOMElement();
  });

  it('polje ne pokreće analizu samo po sebi', async () => {
    startOk();
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    // Bez adrese iznad nema što analizirati; odredište je dodatak, ne okidač.
    fireEvent.change(screen.getByLabelText(/Kamo svakodnevno putujete/i), {
      target: { value: 'Radnička cesta 50' },
    });
    expect(startCustomerAnalysis).not.toHaveBeenCalled();
  });
});

describe('obavijest „beta verzija"', () => {
  const BETA = 'Ovo je beta verzija — testni tekst.';

  it('stoji iznad panela kad je sesija nosi', async () => {
    fetchCustomerSession.mockResolvedValue({ ok: true, session: { ...session, betaNotice: BETA } });
    render(<CustomerAnalysis />);

    const text = await screen.findByText(BETA);
    // Baš u traci, ne negdje usput u tekstu stranice.
    expect(text.closest('.ca-beta')).not.toBeNull();
  });

  it('bez nje nema ni trake', async () => {
    const { container } = render(<CustomerAnalysis />);
    await screen.findByText(/Link je aktivan/i);

    /* DOKAZ: zamijeni `session?.betaNotice &&` s `true &&` — traka se pojavi
       prazna i tvrdnja padne. */
    expect(container.querySelector('.ca-beta')).toBeNull();
  });

  it('predaje se i ekranu rezultata, jer je on preko cijelog prozora', async () => {
    fetchCustomerSession.mockResolvedValue({ ok: true, session: { ...session, betaNotice: BETA } });
    startCustomerAnalysis.mockResolvedValue({
      ok: true,
      analysis: { lat: 45.81, lon: 15.97, resolvedAddress: 'Ilica 100', enabledSections: [], remainingAnalyses: 2 },
    });

    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);
    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: 'Ilica 100' } });
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    /* DOKAZ: makni `betaNotice={…}` s <CustomerResultScreen> — kupac bi
       rezultate čitao bez ograde, a ovaj span ostane prazan. */
    expect(await screen.findByTestId('result-beta')).toHaveTextContent(BETA);
  });
});

/* Prijedlozi adresa su ovdje LAŽNI, ali komponenta tražilice je prava — baš se
   njezin odabir ispituje. `jest.mock` se diže na vrh datoteke. */
jest.mock('../utils/addressSuggestions', () => ({
  ...jest.requireActual('../utils/addressSuggestions'),
  fetchAddressSuggestions: jest.fn(),
}));

// eslint-disable-next-line global-require
const { fetchAddressSuggestions } = require('../utils/addressSuggestions');

/* Zadano bez prijedloga, za SVE testove u datoteci: CRA `resetMocks` vraća
   undefined, a popis prijedloga s tim ne zna raditi. */
beforeEach(() => {
  fetchAddressSuggestions.mockResolvedValue([]);
});

/* Prijedlozi koji stignu NAKON pokretanja analize.
   Nađeno na ekranu: kupac upiše adresu i odmah pokrene analizu, a zakašnjeli
   odgovor otvori popis preko ekrana s učitavanjem (popis je po z-indexu iznad
   karte, pa i iznad rezultata). Dva puta do toga, dva testa: fokus ode s polja
   (miš na gumb, Tab pa razmak), i Enter u polju koje fokus zadrži. */
describe('zakašnjeli prijedlozi ne otvaraju popis preko rezultata', () => {
  const LATE = [{ label: 'Ilica 100, Donji grad, Zagreb', lat: 45.8131, lon: 15.9665 }];
  const OK = {
    ok: true,
    analysis: { lat: 45.8131, lon: 15.9665, resolvedAddress: 'Ilica 100', enabledSections: [], remainingAnalyses: 2 },
  };

  /** Prijedlozi čekaju dok ih test ne pusti — svi odjednom. */
  const holdSuggestions = () => {
    const pending = [];
    fetchAddressSuggestions.mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
    return () => pending.forEach((resolve) => resolve(LATE));
  };

  it('fokus je otišao s polja — odgovor se ne prikazuje', async () => {
    const release = holdSuggestions();
    startCustomerAnalysis.mockResolvedValue(OK);
    render(<CustomerAnalysis />);
    const input = await screen.findByLabelText(/Adresa za analizu/i);

    input.focus();
    fireEvent.change(input, { target: { value: 'Ilica 100' } });
    await waitFor(() => expect(fetchAddressSuggestions).toHaveBeenCalled());

    const button = screen.getByRole('button', { name: /Analiziraj/i });
    button.focus();
    fireEvent.click(button);
    await screen.findByTestId('result');

    await act(async () => { release(); });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('Enter u polju koje zadrži fokus prekida dohvat', async () => {
    const release = holdSuggestions();
    startCustomerAnalysis.mockResolvedValue(OK);
    render(<CustomerAnalysis />);
    fireEvent.change(await screen.findByLabelText(/Adresa za analizu/i), { target: { value: 'Ilica 100' } });

    const destination = screen.getByLabelText(/Kamo svakodnevno putujete/i);
    destination.focus();
    fireEvent.change(destination, { target: { value: 'Radnička cesta 50' } });
    await waitFor(() => expect(fetchAddressSuggestions).toHaveBeenCalledTimes(2));

    fireEvent.keyDown(destination, { key: 'Enter' });
    await screen.findByTestId('result');

    await act(async () => { release(); });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });
});

describe('odabrani prijedlog se analizira po svojoj koordinati', () => {
  const PICK = {
    label: '10, Ilica, Donji grad, Zagreb, Grad Zagreb, 10000, Hrvatska',
    lat: 45.81313,
    lon: 15.97188,
  };
  const OK = {
    ok: true,
    analysis: { lat: PICK.lat, lon: PICK.lon, resolvedAddress: PICK.label, enabledSections: [], remainingAnalyses: 2 },
  };

  // Polje dobiva fokus prije tipkanja, kao kod kupca: popis se otvara samo
  // polju u kojem se tipka.
  const pickFrom = async (fieldLabel, typed) => {
    const field = screen.getByLabelText(fieldLabel);
    field.focus();
    fireEvent.change(field, { target: { value: typed } });
    fireEvent.mouseDown(await screen.findByRole('option'));
  };

  it('šalje koordinatu prijedloga, ne njegov ispis na ponovnu pretragu', async () => {
    fetchAddressSuggestions.mockResolvedValue([PICK]);
    startCustomerAnalysis.mockResolvedValue(OK);
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);

    await pickFrom(/Adresa za analizu/i, 'ilica 10');
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    /* DOKAZ: makni `onSelect={setPicked}` — ode samo ispis i backend ga ponovno
       pretražuje; upravo to je kupcu davalo „Adresu nismo pronašli". */
    await waitFor(() => expect(startCustomerAnalysis).toHaveBeenCalledWith(
      'tok', { address: PICK.label, lat: PICK.lat, lon: PICK.lon },
    ));
  });

  it('tekst promijenjen nakon odabira ide običnom pretragom', async () => {
    fetchAddressSuggestions.mockResolvedValue([PICK]);
    startCustomerAnalysis.mockResolvedValue(OK);
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);

    await pickFrom(/Adresa za analizu/i, 'ilica 10');
    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: 'Ilica 12, Zagreb' } });
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    /* DOKAZ: makni usporedbu `picked.label === address` — koordinata Ilice 10
       ode uz tekst „Ilica 12" i analizira se kriva zgrada. */
    await waitFor(() => expect(startCustomerAnalysis).toHaveBeenCalledWith('tok', { address: 'Ilica 12, Zagreb' }));
  });

  it('adresa izvan područja dobiva svoju poruku, s nazivom područja', async () => {
    startCustomerAnalysis.mockResolvedValue({
      ok: false, reason: 'outside_area', area: 'Grad Zagreb i Zagrebačka županija',
    });
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Adresa za analizu/i);

    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: 'Krapina' } });
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    expect(await screen.findByText(
      /izvan područja koje zasad pokrivamo \(Grad Zagreb i Zagrebačka županija\)/,
    )).toBeInTheDocument();
  });

  it('odabrano odredište predaje koordinatu ekranu rezultata', async () => {
    const DEST = { label: 'Radnička cesta 50, Trnje, Zagreb', lat: 45.8, lon: 16.02 };
    fetchAddressSuggestions.mockResolvedValue([DEST]);
    startCustomerAnalysis.mockResolvedValue(OK);
    render(<CustomerAnalysis />);
    await screen.findByLabelText(/Kamo svakodnevno putujete/i);

    await pickFrom(/Kamo svakodnevno putujete/i, 'radnička 50');
    fireEvent.change(screen.getByLabelText(/Adresa za analizu/i), { target: { value: 'Ilica 100' } });
    fireEvent.click(screen.getByRole('button', { name: /Analiziraj/i }));

    expect(await screen.findByTestId('initial-destination-point')).toHaveTextContent('45.8,16.02');
  });
});

describe('područje koje pokrivamo', () => {
  it('kupcu se kaže PRIJE pretrage', async () => {
    fetchCustomerSession.mockResolvedValue({
      ok: true, session: { ...session, serviceArea: 'Grad Zagreb i Zagrebačka županija' },
    });
    render(<CustomerAnalysis />);

    expect(await screen.findByText('Pokrivamo: Grad Zagreb i Zagrebačka županija.')).toBeInTheDocument();
  });
});
