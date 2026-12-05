import React from 'react';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * „Javni prijevoz u blizini" — najbliža stajališta i hod do njih.
 *
 * ZAŠTO JE OVO PRVO ŠTO KUPAC PITA
 * ────────────────────────────────
 * Ocjena kategorije „Prijevoz: 7,4" ne odgovara ni na jedno pitanje koje kupac
 * stvarno ima. „Tramvaj 4 min pješice, autobus 9 min" odgovara na oba. Do sada
 * je kupčeva stranica imala samo ocjenu.
 *
 * NIŠTA NE DOHVAĆA I NIŠTA NE RAČUNA. Ulaz su gotovi redci iz modela
 * (`snapshot.transitStops`). Izbor i mjerenje rade se JEDNOM, u snimci, pa
 * prodani dokument i kupčeva stranica nabrajaju ista stajališta istim redom.
 * Dok je komponenta računala sama, tablicu je imala samo `/analiza` — u
 * izvještaju je nije bilo, jer snimka stajališta nije nosila.
 *
 * PRAG UDALJENOSTI NAMJERNO NE POSTOJI. Stajalište na 1,4 km jest loša vijest,
 * ali je vijest; prešućeno stajalište izgleda kao da ih nema uopće, što je
 * druga i gora tvrdnja.
 */

const fmtDistance = (m) => (m < 1000 ? `${Math.round(m)} m` : `${decHr(m / 1000, 1)} km`);

const TransitStops = ({ stops }) => {
  /* Kad stajališta nema, tablica se ne crta — ali se ni ne šuti. Prazna sekcija
     bez rečenice je dvosmislena: kupac ne zna je li podataka nema ili ih nema
     u blizini. Sama sekcija se ne prikazuje ako kategorije prijevoza uopće
     nema u odgovoru (to rješava pozivatelj), pa je ova rečenica samo za slučaj
     „kategorija postoji, ali je u krugu prazna". */
  if (!Array.isArray(stops) || stops.length === 0) {
    return (
      <p className="sr-body-muted">
        U dohvaćenom krugu oko lokacije nije pronađeno nijedno stajalište javnog
        prijevoza.
      </p>
    );
  }

  return (
    <>
      <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 12, fontSize: '0.8rem' }}>
        Ravna linija od analizirane lokacije, pješački hod ~ 5 km/h. Stvarna
        šetnja je duža od zračne udaljenosti.
      </p>
      <div className="sr-table-wrap">
        <table className="sr-table">
          <thead>
            <tr>
              <th>Stajalište</th>
              <th style={{ textAlign: 'right' }}>Udaljenost</th>
              <th style={{ textAlign: 'right' }}>Pješice</th>
            </tr>
          </thead>
          <tbody>
            {stops.map((s, i) => (
              <tr key={`${s.lat},${s.lon},${i}`}>
                <td>
                  {/* Ime zna nedostajati (OSM čvor bez `name`). Tada vrsta nosi
                      redak sama — „—" u prvom stupcu izgleda kao kvar. */}
                  <div style={{ fontWeight: 600 }}>{s.name || s.kind}</div>
                  {s.name && (
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 1 }}>
                      {s.kind}
                    </div>
                  )}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {fmtDistance(s.distanceMeters)}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#64748b' }}>
                  ~{s.walkingMinutes > 0 ? s.walkingMinutes : '<1'} min
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};

export default TransitStops;
