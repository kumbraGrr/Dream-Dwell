import React from 'react';

/**
 * Učitavatelj analize — „very cool" vrtuljak s PRAVIM napretkom.
 *
 * Zašto postoji: dotadašnji vrtuljak (border-kružić) nije pokazivao da proces
 * TRAJE ni gdje je — kupac bi nakon pet sekundi gledao u nijemi krug i pitao se
 * je li se nešto zaglavilo. Ovaj prikazuje stvarno stanje: svaki dohvat
 * (feeds) je korak koji se zaokruži čim stigne, prsten nosi postotak, a statusna
 * linija kaže što se upravo dohvaća. Kad nešto stvarno zaglavi, vidi se KOJI
 * korak stoji — a REVEAL_TIMEOUT_MS i dalje spašava prikaz.
 *
 * Čisto prikazno: nema dohvatâ ni stanja; `feeds` i `required` donosi ekran.
 * Namjerno NIJE u `components/report/` — čuvar pariteta iz
 * `report.purity.test.js` traži da SVAKU komponentu odande uvoze OBA renderera,
 * a ovo je isključivo kupčev ekran čekanja.
 */

/** Ključ dohvata → naziv koraka koji kupac čita. Nepoznat ključ se ispisuje
 *  doslovno — bolje ružan redak nego tihi nestanak dohvata s popisa. */
export const FEED_LABELS = {
  points: 'Sadržaji u okolici',
  scores: 'Ocjene lokacije',
  contours: 'Doseg pješice i autom',
  polygons: 'Pokrivenost zonama',
  services: 'Najbliže javne usluge',
  noise: 'Razina buke',
  scene: '3D okolina i sjene',
  model: 'Zaključak analize',
};

const AnalysisLoader = ({ feeds = {}, required = [] }) => {
  const steps = (required || []).map((key) => ({
    key,
    label: FEED_LABELS[key] || key,
    done: feeds[key] === 'done',
  }));
  const doneCount = steps.filter((s) => s.done).length;
  const percent = steps.length === 0 ? 100 : Math.round((doneCount / steps.length) * 100);
  const current = steps.find((s) => !s.done) || null;

  // Prsten: opseg za r=54; dasharray crta SAMO svoj dio luka (postotak).
  const R = 54;
  const CIRC = 2 * Math.PI * R;
  const dash = (CIRC * percent) / 100;

  return (
    <div className="al-root">
      <div className="al-visual">
        {/* Radarski pogled koji „skenira" okolinu — vizualna metafora analize
            koja traži sadržaje oko adrese. Čisto ukras; kome smatra vrtnja,
            ne smije je dobiti (prefers-reduced-motion dolazi u CSS-u). */}
        <div className="al-sweep" aria-hidden="true" />
        <div className="al-ripple al-ripple-a" aria-hidden="true" />
        <div className="al-ripple al-ripple-b" aria-hidden="true" />

        <svg className="al-ring" viewBox="0 0 132 132" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="al-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#667eea" />
              <stop offset="100%" stopColor="#764ba2" />
            </linearGradient>
          </defs>
          <circle cx="66" cy="66" r={R} fill="none" stroke="#e2e8f0" strokeWidth="8" />
          <circle
            className="al-ring-progress"
            cx="66" cy="66" r={R}
            fill="none"
            stroke="url(#al-grad)"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${CIRC}`}
            transform="rotate(-90 66 66)"
          />
        </svg>

        <div className="al-pin" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" focusable="false">
            <path
              d="M12 21s-7-6.1-7-11a7 7 0 1 1 14 0c0 4.9-7 11-7 11z"
              fill="#eef2ff" stroke="#667eea" strokeWidth="1.8"
            />
            <circle cx="12" cy="10" r="2.4" fill="#667eea" />
          </svg>
        </div>

        <div className="al-percent">
          {percent}<span className="al-percent-sign">%</span>
        </div>
      </div>

      <p className="al-title">Slažem analizu lokacije</p>
      <p className="al-status">
        {current ? (
          <>
            <span className="al-status-verb">Trenutno:</span> {current.label}
          </>
        ) : (
          'Završavam prikaz'
        )}
        <span className="al-dots" aria-hidden="true"><span /><span /><span /></span>
      </p>

      <ul className="al-steps">
        {steps.map((s) => (
          <li
            key={s.key}
            className={`al-step${s.done ? ' al-step-done' : current && s.key === current.key ? ' al-step-current' : ' al-step-todo'}`}
          >
            <span className="al-step-mark" aria-hidden="true">{s.done ? '✓' : '•'}</span>
            <span className="al-step-label">{s.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default AnalysisLoader;
