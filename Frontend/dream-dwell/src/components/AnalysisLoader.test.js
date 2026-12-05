/**
 * Učitavatelj analize — jedina stvar koju kupac gleda dok čeka.
 *
 * ZAŠTO IMA TEST
 * ──────────────
 * Napravljen je da zamijeni nijemi kružić, dakle njegova JEDINA svrha je
 * pokazati da proces napreduje. Ako postotak zapne na 0 %, ili se koraci ne
 * zaokružuju, komponenta i dalje izgleda uredno — vrti se, lijepa je, i laže o
 * tome da se nešto događa. To se okom ne razlikuje od ispravnog rada, pa se
 * mora provjeriti brojkom.
 *
 * Druga tiha greška: netko doda novi dohvat u `REQUIRED_FEEDS`, a zaboravi
 * natpis u `FEED_LABELS`. Korak tada NE SMIJE nestati s popisa — inače kupac
 * čeka nešto što mu se ne prikazuje, a mi ne vidimo koji korak stoji.
 *
 * PROVJERENO DA PADAJU: postotak → `percent` fiksiran na 0; zaokruživanje →
 * `done` fiksiran na `false`; rezervni natpis → `FEED_LABELS[key] || key`
 * skraćen na `FEED_LABELS[key]`.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import AnalysisLoader from './AnalysisLoader';

const REQUIRED = ['points', 'scores', 'contours', 'model'];

describe('napredak prati stvarne dohvate', () => {
  it('bez ijednog gotovog dohvata stoji 0 %', () => {
    render(<AnalysisLoader feeds={{}} required={REQUIRED} />);
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('postotak raste kako dohvati stižu', () => {
    const { rerender } = render(
      <AnalysisLoader feeds={{ points: 'done' }} required={REQUIRED} />
    );
    expect(screen.getByText('25')).toBeInTheDocument();

    rerender(
      <AnalysisLoader feeds={{ points: 'done', scores: 'done' }} required={REQUIRED} />
    );
    expect(screen.getByText('50')).toBeInTheDocument();
  });

  it('dohvat u tijeku se NE broji kao gotov', () => {
    // `loading` je stanje, ne rezultat. Da se broji, traka bi skočila na 100 %
    // čim svi pozivi krenu — dakle odmah, i time prestala značiti išta.
    render(
      <AnalysisLoader
        feeds={{ points: 'loading', scores: 'loading', contours: 'loading', model: 'loading' }}
        required={REQUIRED}
      />
    );
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('kad je sve gotovo, stoji 100 % i završna poruka', () => {
    render(
      <AnalysisLoader
        feeds={{ points: 'done', scores: 'done', contours: 'done', model: 'done' }}
        required={REQUIRED}
      />
    );
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText(/Završavam prikaz/i)).toBeInTheDocument();
  });

  it('prazan popis koraka ne dijeli s nulom', () => {
    render(<AnalysisLoader feeds={{}} required={[]} />);
    expect(screen.getByText('100')).toBeInTheDocument();
  });
});

describe('koraci', () => {
  /* Natpis koraka stoji na DVA mjesta — u popisu i u statusnoj liniji — pa se
     mora tražiti unutar popisa, inače `getByText` nađe dva čvora i padne na
     nečemu što s ponašanjem nema veze. */
  const stepsList = () => screen.getByRole('list');

  it('gotov korak nosi kvačicu, sljedeći je označen kao trenutni', () => {
    render(<AnalysisLoader feeds={{ points: 'done' }} required={REQUIRED} />);

    const done = within(stepsList()).getByText('Sadržaji u okolici').closest('li');
    expect(done).toHaveClass('al-step-done');
    expect(within(done).getByText('✓')).toBeInTheDocument();

    // Prvi nezavršeni je onaj koji se upravo dohvaća — po njemu kupac vidi
    // GDJE proces stoji ako stane.
    const current = within(stepsList()).getByText('Ocjene lokacije').closest('li');
    expect(current).toHaveClass('al-step-current');
  });

  it('statusna linija imenuje prvi nezavršeni korak', () => {
    const { container } = render(
      <AnalysisLoader feeds={{ points: 'done', scores: 'done' }} required={REQUIRED} />
    );
    // eslint-disable-next-line testing-library/no-node-access
    const status = container.querySelector('.al-status');
    expect(status).toHaveTextContent(/Doseg pješice i autom/);
  });

  it('dohvat bez upisanog natpisa se NE gubi s popisa', () => {
    /* Netko doda ključ u REQUIRED_FEEDS i zaboravi ga u FEED_LABELS. Ružan
       redak s tehničkim imenom je prihvatljiv; korak koji tiho nestane nije —
       kupac bi čekao nešto što nigdje ne piše. */
    render(<AnalysisLoader feeds={{}} required={['points', 'nesto_novo']} />);
    expect(screen.getByText('nesto_novo')).toBeInTheDocument();
  });

  it('prikazuje točno one korake koji su traženi, ni jedan više', () => {
    // Sekcija koju kupac nije platio se ne dohvaća, pa se ne smije ni čekati —
    // niti stajati na popisu kao nešto što se nikad neće zaokružiti.
    render(<AnalysisLoader feeds={{}} required={['points', 'scores']} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('3D okolina i sjene')).not.toBeInTheDocument();
  });
});
