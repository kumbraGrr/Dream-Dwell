import React from 'react';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * „Najbliže javne usluge" — bolnica, ljekarna, policija, vatrogasci.
 *
 * ZAŠTO OVO NIJE ISTO ŠTO I „SADRŽAJI U OKOLICI"
 * ─────────────────────────────────────────────
 * Sadržaji u okolici odgovaraju na „ima li ovdje života". Ovo odgovara na
 * pitanje koje se postavlja jednom, i to u najgorem trenutku: **koliko je
 * daleko hitna**. Zato je zasebna tablica s najbližim JEDNIM po vrsti, a ne
 * popis svih.
 *
 * BROJKE DOLAZE SA SERVERA, NE RAČUNAJU SE OVDJE
 * ─────────────────────────────────────────────
 * Udaljenost mjeri PostGIS u HTRS96 (`ST_Distance`), a minute hoda su
 * `udaljenost / 80` — ista pretpostavka koju rabe i najbliža stajališta
 * (`utils/transitStops.js`). Vlastiti račun ovdje značio bi da ista bolnica u
 * prodanom izvještaju i na `/analiza` ima dvije udaljenosti.
 *
 * Naslov NIJE dio komponente: `/report/:id` ga crta kroz `SubSection` (numerira
 * se u nizu s ostalim podsekcijama), a `/analiza` kroz vlastitu karticu.
 */

const fmtDistance = (m) => (m < 1000 ? `${Math.round(m)} m` : `${decHr(m / 1000, 1)} km`);

const ClosestServices = ({ services }) => {
  if (!Array.isArray(services) || services.length === 0) return null;

  return (
    <>
      <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 12, fontSize: '0.8rem' }}>
        Ravna linija od analizirane lokacije, pješački hod ~ 5 km/h
      </p>
      <div className="sr-table-wrap">
        <table className="sr-table">
          <thead>
            <tr>
              <th>Usluga</th>
              <th style={{ textAlign: 'right' }}>Udaljenost</th>
              <th style={{ textAlign: 'right' }}>Pješice</th>
            </tr>
          </thead>
          <tbody>
            {services.map((s, i) => (
              <tr key={`${s.serviceType || s.label}-${i}`}>
                <td>
                  <div style={{ fontWeight: 600 }}>{s.label}</div>
                  {s.name && (
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 1 }}>
                      {s.name}
                    </div>
                  )}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {fmtDistance(s.distanceMeters)}
                </td>
                {/* „<1 min" umjesto „0 min": nula se čita kao „nema podatka",
                    a služba preko puta je najbolja moguća vijest. */}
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

export default ClosestServices;
