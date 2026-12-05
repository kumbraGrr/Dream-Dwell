import React from 'react';
import './report.css';

/**
 * „Prometne prognoze za automobil" — vrijeme vožnje po dobu dana.
 *
 * ZAŠTO STOJI UZ VOZNI RED, A NE SAMOSTALNO
 * ────────────────────────────────────────
 * Odgovara na isto pitanje kao tablica javnog prijevoza („koliko mi treba do
 * posla u 8, a koliko u 20"), samo drugim prijevoznim sredstvom. Zato koristi
 * ISTE termine (`OTP_TIME_SLOTS` u pregledniku, `TrafficForecastSlots` na
 * serveru) — različiti bi značili da kupac uspoređuje 8 sati tramvajem s 9
 * sati autom i ne zna zašto se ne poklapaju.
 *
 * Ulaz su formatirani redci iz modela (`carSchedules`), ne minute: format
 * „1 h 05 min" već postoji u snimci i ne smije se ovdje ponovo izmišljati.
 */
/**
 * Nosi li raspored ijedno stvarno vrijeme.
 *
 * TABLICA PUNA CRTICA NIJE NALAZ (B3).
 * Na živoj stranici je „Prometne prognoze" bila mreža u kojoj je gotovo svaka
 * ćelija „—". Čitatelju to izgleda ili kao kvar prikaza ili — gore — kao da smo
 * provjerili i ništa nismo našli. Ni jedno nije istina: „—" ovdje znači da se
 * ruta nije dala izračunati.
 *
 * Isto pravilo koje već primjenjuju `WalkabilityTable` (prazna tablica se ne
 * crta) i `zoneCardHasFindings`. Prag je JEDAN ispunjen redak, a ne postotak:
 * jedan izračunat termin je stvarna informacija o ovoj lokaciji, a odlučivati
 * „koliko je dovoljno" značilo bi izmišljati prag.
 */
export function trafficForecastHasFindings(schedules) {
  return (schedules || []).some((s) => s && (s.toDuration || s.fromDuration));
}

const TrafficForecastTable = ({ schedules }) => {
  if (!Array.isArray(schedules) || schedules.length === 0) return null;
  if (!trafficForecastHasFindings(schedules)) return null;

  return (
    <div className="sr-table-wrap">
      <table className="sr-table">
        <thead>
          <tr>
            <th>Dan / Sat</th>
            <th style={{ textAlign: 'right' }}>Odlazak</th>
            <th style={{ textAlign: 'right' }}>Povratak</th>
          </tr>
        </thead>
        <tbody>
          {schedules.map((s, i) => (
            <tr key={`${s.dayType}-${s.time}-${i}`}>
              <td>{`${s.dayType} ${s.time}`}</td>
              {/* „—" znači „nije se dalo izračunati", ne „nema prometa". */}
              <td style={{ textAlign: 'right' }}>{s.toDuration || '—'}</td>
              <td style={{ textAlign: 'right' }}>{s.fromDuration || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default TrafficForecastTable;
