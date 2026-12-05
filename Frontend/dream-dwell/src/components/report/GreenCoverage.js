import React from 'react';
import { pctHr } from '../../utils/hrFormat';
import './report.css';

/**
 * „Pokrivenost prostora parkovima i drvećem" (1.4 u web izvještaju).
 *
 * ZAŠTO JE OVO VIŠE OD JEDNE TABLICE
 * ─────────────────────────────────
 * Ista brojka (`greenCoveragePercent`) ulazi i u stručni komentar i u prag na
 * kojem zaključak lokaciju naziva zelenom. Dok je kupčeva stranica slala prazan
 * `coverageByConfiguration`, nedostajala joj je i tablica i jedan od ulaza u
 * tekst koji čita — pa je isti stan u dokumentu bio „zelen", a na `/analiza`ne.
 *
 * RADIJUS JE DIO ODGOVORA, NE UKRAS
 * ────────────────────────────────
 * „Pokrivenost 12%" bez navedenog kruga je brojka bez mjerila: 12% u krugu od
 * 300 m i 12% u krugu od 2 km su dvije posve različite vijesti. Zato stupac
 * „Radijus analize" nema pravo ispasti iz tablice.
 */
const GreenCoverage = ({ coverage }) => {
  if (!Array.isArray(coverage) || coverage.length === 0) return null;

  return (
    <div className="sr-table-wrap">
      <table className="sr-table">
        <thead>
          <tr>
            <th>Tip</th>
            <th style={{ textAlign: 'right' }}>Radijus analize</th>
            <th style={{ textAlign: 'right' }}>Pokrivenost</th>
          </tr>
        </thead>
        <tbody>
          {coverage.map((g, i) => (
            <tr key={`${g.displayName}-${g.radiusM}-${i}`}>
              <td>{g.displayName}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{g.radiusM} m</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{pctHr(g.percent) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default GreenCoverage;
