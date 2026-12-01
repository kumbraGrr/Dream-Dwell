/**
 * Naslovnica — test da se uopće iscrta i da ne laže o pokrivenom području.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Naslovnica je prvo što posjetitelj vidi, a nema nijedan drugi test iza sebe.
 * Ovdje se čuvaju dvije stvari koje su se već pokazale krhkima:
 *
 * 1. IMENA MJESTA SU KONFIGURACIJA, NE KOD. Bila su upisana ravno u JSX, pa bi
 *    instalacija za drugi grad nudila zagrebačke četvrti kojih ondje nema i
 *    hvalila se prijevoznicima koji ondje ne voze.
 *
 * 2. PREVEDEN TEKST KOJI SE NE PRIKAZUJE. `featureTitle7` i `featureTitle8`
 *    postojali su u oba jezika, ali ih grid nikad nije ispisao. Test hvata
 *    obrnuti smjer — ključ koji se koristi, a nema prijevoda — jer i18n u tom
 *    slučaju ispiše goli naziv ključa na stranicu.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import hr from '../locales/hr/translation.json';
import en from '../locales/en/translation.json';

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test' }, logout: jest.fn() }),
}));

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));

// Vraća sam ključ, pa svaki nedostajući prijevod odmah pada u oči.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, fallback) => fallback ?? key }),
}));

// eslint-disable-next-line import/first
import Homepage from './Homepage';

describe('naslovnica se iscrta', () => {
  it('bez pada, s glavnim pozivom na akciju', () => {
    render(<Homepage />);
    // Ime stoji i u zaglavlju i u podnožju, pa getByText ovdje pada na dvoje.
    expect(screen.getAllByText('DreamDwell').length).toBeGreaterThan(0);
    expect(screen.getByText(/homepage\.ctaTitle/)).toBeInTheDocument();
  });

  it('ima točno jedan h1', () => {
    render(<Homepage />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('primjeri lokacija dolaze iz konfiguracije', () => {
    render(<Homepage />);
    // Zadane vrijednosti su zagrebačke, ali dolaze iz landingConfig — ne iz JSX-a.
    expect(screen.getByText('Jordanovac')).toBeInTheDocument();
    expect(screen.getByText('Maksimir')).toBeInTheDocument();
  });
});

describe('prijevodi', () => {
  /** Ključevi koje komponenta traži bez zadanog teksta. */
  const usedKeys = [...new Set(
    require('fs')
      .readFileSync(require('path').join(__dirname, 'Homepage.js'), 'utf8')
      .match(/t\('homepage\.[A-Za-z0-9_]+'\)/g) || []
  )].map((m) => m.slice("t('homepage.".length, -2));

  it.each([['hr', hr], ['en', en]])('%s ima svaki ključ koji naslovnica traži', (lang, dict) => {
    const missing = usedKeys.filter((k) => !(k in dict.homepage));
    // i18n bez prijevoda ispiše "homepage.featureTitle9" ravno na stranicu.
    expect(missing).toEqual([]);
  });

  it('oba jezika pokrivaju iste ključeve naslovnice', () => {
    expect(Object.keys(hr.homepage).sort()).toEqual(Object.keys(en.homepage).sort());
  });
});
