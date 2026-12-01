import React from 'react';
import './report.css';

/**
 * „Javni prijevoz u različito doba dana" — vozni red prema odredištu.
 *
 * ZAŠTO JE OVO IZVUČENO IZ `SharedReportView`
 * ──────────────────────────────────────────
 * Tablica je već postojala, ali samo u web izvještaju. Kupčeva stranica ima
 * odredište i ima OTP, a nije imala tablicu — pa bi joj alternativa bila druga
 * verzija istih stupaca. Isti stan s dva različita voznog reda na dva ekrana je
 * greška koja se ne primijeti dok netko ne usporedi ta dva ekrana.
 *
 * Ulaz je `transitSchedules` iz modela izvještaja
 * (`buildShareReportSnapshot`), dakle već formatirani redci — komponenta ne
 * računa minute i ne zna za sekunde.
 */
const TransitScheduleTable = ({ schedules }) => {
  if (!Array.isArray(schedules) || schedules.length === 0) return null;

  return (
    <div className="sr-table-wrap">
      <table className="sr-table">
        <thead>
          <tr>
            <th>Dan / Sat</th>
            <th style={{ textAlign: 'right' }}>Odlazak</th>
            <th>Linije (odlazak)</th>
            <th style={{ textAlign: 'right' }}>Povratak</th>
            <th>Linije (povratak)</th>
          </tr>
        </thead>
        <tbody>
          {schedules.map((s, i) => (
            <tr key={`${s.dayType}-${s.time}-${i}`}>
              <td>{`${s.dayType} ${s.time}`}</td>
              {/* „—" znači „nije se dalo izračunati", ne „nema veze". Razlika je
                  bitna: prva je naš kvar, druga je činjenica o lokaciji. */}
              <td style={{ textAlign: 'right' }}>{s.toDuration || '—'}</td>
              <td>{s.toModes || s.modes || '—'}</td>
              <td style={{ textAlign: 'right' }}>{s.fromDuration || '—'}</td>
              <td>{s.fromModes || s.modes || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default TransitScheduleTable;
