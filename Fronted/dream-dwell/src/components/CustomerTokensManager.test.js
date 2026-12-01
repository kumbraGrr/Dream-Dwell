/**
 * Manager → „Pristupni linkovi": kvačica „beta verzija" i povijest pretraga.
 *
 * Čuva se ugovor, ne izgled:
 *  • kvačica pri izdavanju stvarno ode u zahtjev (bez toga je to ukras);
 *  • gumb u retku mijenja SAMO obavijest, ništa drugo na linku;
 *  • „Povijest" pokazuje što je kupac UPISAO i je li adresa NAĐENA — za beta
 *    testera to su najvrjedniji podaci;
 *  • dva neuspjela pokušaja zaredom su dva retka. Neuspjesi dijele
 *    analysisId = prazni GUID, pa je tablica ključana po njemu crtala krivo.
 *
 * PROVIDER: API sloj (`config/customerTokens`) je mockan; komponenta je prava.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

jest.mock('../config/customerTokens', () => ({
  listCustomerTokens: jest.fn(),
  fetchTokenDefaults: jest.fn(),
  createCustomerToken: jest.fn(),
  updateCustomerToken: jest.fn(),
  revokeCustomerToken: jest.fn(),
  resetCustomerTokenUsage: jest.fn(),
  fetchCustomerTokenUsage: jest.fn(),
  fetchCustomerTokenLink: jest.fn(),
  deleteCustomerToken: jest.fn(),
  TOKEN_STATUS_LABEL: { active: 'aktivan', revoked: 'povučen', expired: 'istekao', exhausted: 'iskorišten' },
}));

// eslint-disable-next-line import/first
import CustomerTokensManager from './CustomerTokensManager';
// eslint-disable-next-line import/first
import {
  listCustomerTokens,
  fetchTokenDefaults,
  createCustomerToken,
  updateCustomerToken,
  fetchCustomerTokenUsage,
} from '../config/customerTokens';

const TOKEN = {
  id: 't1',
  label: 'Direktor agencije — beta',
  status: 'active',
  usedAnalyses: 1,
  maxAnalyses: 10,
  expiresAt: null,
  allowPdfExport: false,
  showBetaNotice: false,
  sectionOverride: null,
  lastUsedAt: null,
  notes: null,
  isRevoked: false,
};

const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

/* CRA postavlja `resetMocks: true` — implementacije se zadaju prije SVAKOG
   testa, inače svaki mock vrati undefined i komponenta padne na učitavanju. */
beforeEach(() => {
  listCustomerTokens.mockResolvedValue([TOKEN]);
  fetchTokenDefaults.mockResolvedValue({ defaultMaxAnalyses: 25, linkDisplayEnabled: true });
  createCustomerToken.mockResolvedValue({ token: TOKEN, plainToken: 'x', url: 'https://app.example/analiza#t=x' });
  updateCustomerToken.mockResolvedValue({ ...TOKEN, showBetaNotice: true });
});

describe('kvačica „beta verzija"', () => {
  it('pri izdavanju linka ide u zahtjev', async () => {
    render(<CustomerTokensManager />);
    await screen.findByText(TOKEN.label);

    fireEvent.click(screen.getByRole('button', { name: /Izdaj link/i }));
    fireEvent.click(screen.getByLabelText(/beta verzija/i));
    fireEvent.submit(screen.getByRole('button', { name: /^Izdaj$/ }).closest('form'));

    await waitFor(() => expect(createCustomerToken).toHaveBeenCalled());
    /* DOKAZ: makni `showBetaNotice: form.showBetaNotice` iz payloada — kvačica
       postane ukras i tvrdnja padne. */
    expect(createCustomerToken.mock.calls[0][0]).toEqual(
      expect.objectContaining({ showBetaNotice: true })
    );
  });

  it('gumb u retku mijenja samo obavijest', async () => {
    render(<CustomerTokensManager />);
    await screen.findByText(TOKEN.label);

    fireEvent.click(screen.getByRole('button', { name: /Uključi beta obavijest/i }));

    // Točno jedno polje: izmjena koja nosi i druga polja mogla bi tiho
    // prebrisati kvotu ili ograničenja sekcija.
    await waitFor(() =>
      expect(updateCustomerToken).toHaveBeenCalledWith('t1', { showBetaNotice: true })
    );
  });
});

describe('povijest pretraga', () => {
  it('pokazuje upisano i ishod — i za dva neuspjeha zaredom', async () => {
    fetchCustomerTokenUsage.mockResolvedValue({
      rows: [
        { id: 3, analysisId: 'a1', rawQuery: 'ilica 5 zg', address: 'Ilica 5, 10000 Zagreb',
          outcome: 'ok', requestedAt: '2026-09-10T10:00:00Z', clientIp: '203.0.113.7' },
        { id: 2, analysisId: EMPTY_GUID, rawQuery: 'kozari bok 14', address: null,
          outcome: 'not_found', requestedAt: '2026-09-10T09:59:00Z', clientIp: '203.0.113.7' },
        { id: 1, analysisId: EMPTY_GUID, rawQuery: 'kozari bok 12', address: null,
          outcome: 'not_found', requestedAt: '2026-09-10T09:58:00Z', clientIp: '203.0.113.7' },
      ],
      total: 3,
    });
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      render(<CustomerTokensManager />);
      await screen.findByText(TOKEN.label);
      fireEvent.click(screen.getByRole('button', { name: /Povijest/i }));

      const dialog = await screen.findByRole('dialog');
      /* DOKAZ: vrati stupce „Kada | Adresa | IP" — upisanog teksta nema i
         `findByText` istekne. */
      expect(await within(dialog).findByText('kozari bok 12')).toBeInTheDocument();
      expect(within(dialog).getByText('kozari bok 14')).toBeInTheDocument();
      expect(within(dialog).getByText('ilica 5 zg')).toBeInTheDocument();
      expect(within(dialog).getByText('pronađeno')).toBeInTheDocument();
      expect(within(dialog).getAllByText('nije pronađeno')).toHaveLength(2);

      /* DOKAZ: vrati `key={r.analysisId}` — oba neuspjeha nose prazni GUID i
         React javi dva djeteta s istim ključem. */
      const keyWarnings = consoleError.mock.calls.filter((c) => String(c[0]).includes('same key'));
      expect(keyWarnings).toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });
});
