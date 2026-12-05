/**
 * „Kažnjavaj odsutnost" — kontrola mora POSTOJATI, UČITATI SE i OTIĆI NA SERVER.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Zastavica `PenalizeAbsence` prošla je cijelu implementaciju bodovanja —
 * model, filtar u `ScienceScoreCalculator`, migraciju, pet backend testova — i
 * ostala nedostupna: `ApplyCategoryUpdate` je nije prepisivao, a Manager nije
 * imao nijednu kontrolu za nju. Rezultat je bila mrtva mogućnost: kod koji radi
 * ispravno, a nitko ga ne može uključiti.
 *
 * Isti oblik kvara već postoji u ovom sustavu s `NoPresentWeight` — polje koje
 * se uredno sprema i prikazuje, a bodovatelj ga nikad ne dosegne. Zato se ovdje
 * ne provjerava „ima li checkbox", nego cijeli put: prikaz → učitavanje
 * postojeće vrijednosti → tijelo PUT zahtjeva.
 *
 * KAKO JE DOKAZANO DA TESTOVI PADAJU
 * ──────────────────────────────────
 *  • uklanjanjem `penalizeAbsence: formData.penalizeAbsence || false` iz oba
 *    ogranka payloada → pada „šalje uključenu zastavicu u PUT"
 *    (`Expected: true, Received: undefined`);
 *  • uklanjanjem retka `penalizeAbsence: category.penalizeAbsence ?? …` iz
 *    `handleEdit` → pada „učita postojeću vrijednost" (checkbox ostane prazan);
 *  • uklanjanjem cijelog `<div className="form-group">` s kontrolom → padaju
 *    sva tri, jer nema elementa;
 *  • vraćanjem `formData.isNegative ? parseOpt(…) : null` i
 *    `disabled={!formData.isNegative}` na prag udaljenosti → padaju „polje
 *    ostaje omogućeno" i „vrijednost ide u PUT umjesto null";
 *  • vraćanjem grane koja pri isključivanju „Is Negative" prazni
 *    `negativeImpactMaxDistanceKm` → pada „isključivanje ne briše upisani prag";
 *  • uklanjanjem `userFriendlyName` iz oba ogranka payloada → pada „naziv za
 *    kupca preživi spremanje" (`Expected: 'Tržnice', Received: undefined`).
 *
 * Svaki test ovdje ima mutaciju koja ga obara; nijedan nije zelen sam po sebi.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, fallback) => fallback ?? key }),
}));

// eslint-disable-next-line import/first
import CategoryManager from './CategoryManager';

const KATEGORIJA = {
  id: 22,
  name: 'Marketplaces',
  userFriendlyName: 'Tržnice',
  section: 'Opskrba',
  defaultWeight: 3,
  countWeight: 0,
  distanceWeight: 0,
  noPresentWeight: 0,
  penalizeAbsence: true,
  isNegative: false,
  onlyCountWhenContainsLocation: false,
  distanceDecayFactorKm: 0.8,
  totalScoreWeight: 3,
  negativeImpactMaxDistanceKm: null,
  topNPois: 1,
  useAreaScoring: false,
};

/** Zadnje tijelo poslano na PUT/POST, raspakirano. */
let poslano = null;

beforeEach(() => {
  poslano = null;
  global.fetch = jest.fn((url, opts = {}) => {
    if ((opts.method || 'GET') === 'GET') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve([KATEGORIJA]) });
    }
    poslano = JSON.parse(opts.body);
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ...KATEGORIJA, ...poslano }) });
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  delete global.fetch;
});

/** Otvori obrazac za uređivanje prve kategorije u tablici. */
async function otvoriUredivanje() {
  // `act` jer se popis dohvaća u `useEffect`; bez njega React upozorava na
  // ažuriranje stanja izvan act().
  await act(async () => {
    render(<CategoryManager />);
  });
  // Tablica Managera namjerno ispisuje tehnički naziv, ne `userFriendlyName`.
  await waitFor(() => expect(screen.getByText('Marketplaces')).toBeInTheDocument());
  fireEvent.click(screen.getAllByTitle(/edit/i)[0]);
  return screen.getByLabelText(/Kažnjavaj odsutnost/i);
}

describe('Manager: kažnjavanje odsutnosti', () => {
  it('kontrola postoji u obrascu', async () => {
    const checkbox = await otvoriUredivanje();
    expect(checkbox).toBeInTheDocument();
    expect(checkbox.type).toBe('checkbox');
  });

  it('učita postojeću vrijednost s poslužitelja', async () => {
    const checkbox = await otvoriUredivanje();
    // KATEGORIJA.penalizeAbsence === true; prazan checkbox znači da handleEdit
    // ne čita polje i operater bi ga nesvjesno isključio prvim spremanjem.
    expect(checkbox.checked).toBe(true);
  });

  it('šalje isključenu zastavicu u PUT kad je operater makne', async () => {
    const checkbox = await otvoriUredivanje();
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    fireEvent.submit(checkbox.closest('form'));

    await waitFor(() => expect(poslano).not.toBeNull());
    expect(poslano.penalizeAbsence).toBe(false);
  });

  it('šalje uključenu zastavicu u PUT', async () => {
    const checkbox = await otvoriUredivanje();
    fireEvent.click(checkbox);          // true → false
    fireEvent.click(checkbox);          // false → true
    expect(checkbox.checked).toBe(true);

    fireEvent.submit(checkbox.closest('form'));

    await waitFor(() => expect(poslano).not.toBeNull());
    expect(poslano.penalizeAbsence).toBe(true);
  });

  it('za negativne kategorije je onemogućena', async () => {
    // Nema opasnosti = dobro; kazna za odsutnost ondje nema značenje.
    const checkbox = await otvoriUredivanje();
    const isNegative = screen.getByLabelText(/Is Negative/i);
    fireEvent.click(isNegative);
    expect(checkbox.disabled).toBe(true);
  });
});

describe('Manager: tvrdi prag udaljenosti nije više samo za hazard', () => {
  it('polje ostaje omogućeno na pozitivnoj kategoriji', async () => {
    await otvoriUredivanje();
    const prag = screen.getByLabelText(/Max udaljenost/i);
    // Prije: `disabled={!formData.isNegative}` — pozitivnoj kategoriji se domet
    // nije dao upisati, iako ga `ResolveParams` čita za sve kategorije.
    expect(prag.disabled).toBe(false);
  });

  it('vrijednost pozitivne kategorije ide u PUT umjesto null', async () => {
    await otvoriUredivanje();
    const prag = screen.getByLabelText(/Max udaljenost/i);
    fireEvent.change(prag, { target: { value: '1.2' } });

    fireEvent.submit(prag.closest('form'));

    await waitFor(() => expect(poslano).not.toBeNull());
    // Prije: `formData.isNegative ? parseOpt(...) : null` → uvijek null.
    expect(poslano.negativeImpactMaxDistanceKm).toBe(1.2);
  });

  it('isključivanje „Is Negative" ne briše upisani prag', async () => {
    await otvoriUredivanje();
    const prag = screen.getByLabelText(/Max udaljenost/i);
    fireEvent.change(prag, { target: { value: '0.4' } });

    const isNegative = screen.getByLabelText(/Is Negative/i);
    fireEvent.click(isNegative);   // uključi
    fireEvent.click(isNegative);   // isključi — prije je ovo praznilo polje

    expect(prag.value).toBe('0.4');
  });
});


describe('naziv za kupca se ne briše spremanjem', () => {
  /* TREĆI SLUČAJ ISTOG KVARA U OVOJ DATOTECI.
     `ConfigurationRepository.ApplyCategoryUpdate` preslikava polje po polje:

         existing.UserFriendlyName = category.UserFriendlyName;

     Dok `userFriendlyName` nije bio u payloadu, deserijalizacija ga je davala
     kao `null` i svako spremanje kategorije brisalo je kupcu vidljiv hrvatski
     naziv. Nije bilo ni kontrole u obrascu, pa se ni nije vidjelo da postoji.

     Isti obrazac kao `PenalizeAbsence` (bio samo-za-čitanje) i
     `NegativeImpactMaxDistanceKm` (brisao se pozitivnim kategorijama). Pravilo:
     ako repozitorij polje PREPISUJE, obrazac ga mora SLATI — inače je spremanje
     brisanje. */

  it('učita postojeći naziv u obrazac', async () => {
    await otvoriUredivanje();
    expect(screen.getByLabelText(/Naziv za kupca/i).value).toBe('Tržnice');
  });

  it('naziv za kupca preživi spremanje', async () => {
    const polje = (await otvoriUredivanje(), screen.getByLabelText(/Naziv za kupca/i));

    fireEvent.submit(polje.closest('form'));

    await waitFor(() => expect(poslano).not.toBeNull());
    // Prije: polja nema u payloadu → backend prepiše postojeći naziv s null.
    expect(poslano.userFriendlyName).toBe('Tržnice');
  });

  it('prazan naziv ide kao null, ne kao prazan niz', async () => {
    /* `CategoryDisplay.GetDisplayName` pada na `Name` tek kad je vrijednost
       null ili prazna — pa su '' i null istoznačni. Šalje se null jer je to
       ono što baza već ima za nepostavljene, a razlika '' vs null bi u
       usporedbama izgledala kao promjena koje nema. */
    await otvoriUredivanje();
    const polje = screen.getByLabelText(/Naziv za kupca/i);
    fireEvent.change(polje, { target: { value: '   ' } });

    fireEvent.submit(polje.closest('form'));

    await waitFor(() => expect(poslano).not.toBeNull());
    expect(poslano.userFriendlyName).toBeNull();
  });
});


describe('Manager: „Prikaži u izvještaju" (Categories.ShowInReport)', () => {
  /* Isti obrazac kao tri slučaja iznad: repozitorij polje PREPISUJE, pa ga
     obrazac mora i UČITATI i POSLATI. Dokaz da pada: makni
     `showInReport: formData.showInReport !== false` iz payloada → PUT nosi
     undefined, a C# inicijalizator ga vraća na TRUE (kvačica tiho ne radi). */
  it('zadano je uključeno i šalje se u PUT', async () => {
    await otvoriUredivanje();
    const box = screen.getByLabelText(/Prikaži u izvještaju/i);
    expect(box.checked).toBe(true);
    fireEvent.submit(box.closest('form'));
    await waitFor(() => expect(poslano).not.toBeNull());
    expect(poslano.showInReport).toBe(true);
  });

  it('isključena zastavica ide u PUT kao false', async () => {
    await otvoriUredivanje();
    const box = screen.getByLabelText(/Prikaži u izvještaju/i);
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    fireEvent.submit(box.closest('form'));
    await waitFor(() => expect(poslano).not.toBeNull());
    expect(poslano.showInReport).toBe(false);
  });

  it('učita skrivenu kategoriju kao isključenu', async () => {
    KATEGORIJA.showInReport = false;
    try {
      await otvoriUredivanje();
      expect(screen.getByLabelText(/Prikaži u izvještaju/i).checked).toBe(false);
    } finally {
      delete KATEGORIJA.showInReport;
    }
  });
});
