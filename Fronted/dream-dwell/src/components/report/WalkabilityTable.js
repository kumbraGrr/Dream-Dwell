import React from 'react';
import './report.css';

/**
 * 15-minutna četvrt — šest esencijala i je li svaki dostupan pješice u 5/10/15
 * minuta.
 *
 * Prazna tablica se ne crta: `rows` u kojima nijedan esencijal nije dostupan
 * znače da izokrone nisu stigle (sekcija nije plaćena, Valhalla je pala), a ne
 * da u četvrti nema ničega. Razlika je bitna — prazna tablica je tvrdnja o
 * lokaciji, izostanak sekcije nije.
 */
const WalkabilityTable = ({ walkability }) => {
  const rows = walkability?.rows;
  if (!rows?.some((r) => r.t5 || r.t10 || r.t15)) return null;

  return (
    <>
      <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 10, fontSize: '0.78rem' }}>
        Dostupnost 6 osnovnih dnevnih sadržaja u krugu od 5 / 10 / 15 minuta pješačenja.
      </p>
      <table className="sr-table">
        <thead>
          <tr>
            <th>Esencijal</th><th>5 min</th><th>10 min</th><th>15 min</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td>{r.t5 ? '✓' : '—'}</td>
              <td>{r.t10 ? '✓' : '—'}</td>
              <td>{r.t15 ? '✓' : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {walkability.verdictText && (
        <p className="sr-body-text" style={{ marginBottom: 0 }}>{walkability.verdictText}</p>
      )}
    </>
  );
};

export default WalkabilityTable;
