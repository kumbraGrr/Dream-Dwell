import React from 'react';
import './report.css';
import { formatTravelMinutes } from '../../utils/cityConnections';
import { decHr } from '../../utils/hrFormat';

/**
 * „Povezanost s ključnim točkama grada" — ISTI podaci kao Word 2.1–2.4 i PDF
 * 2.2 (`snapshot.cityConnections`, v. `utils/cityConnections.js`).
 *
 * Web ovu sekciju dosad nije imao: Word ju je dohvaćao sam pri izvozu, pa je
 * podijeljeni link za istu adresu bio bez nje. Ovdje se samo ISPISUJE — ni
 * dohvat ni izbor termina ne smiju se ponovno izmišljati u prikazu.
 *
 * Stare zamrznute snimke polje nemaju → komponenta ne crta ništa.
 */
const cell = (m) => (m != null ? formatTravelMinutes(m) : '—');

const CityConnections = ({ connections }) => {
  if (!connections?.destinations?.length) return null;
  const sampleLabel = new Map((connections.samples || []).map((s) => [s.key, s.label]));

  return (
    <div>
      {connections.destinations.map((d) => (
        <div key={d.key} style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, color: '#0f172a', marginBottom: 4 }}>{d.label}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: '0.9rem', color: '#374151', marginBottom: 6 }}>
            {d.car && (
              <span>
                Automobil ({connections.typicalCarLabel}): {d.car.km != null ? `${decHr(d.car.km)} km · ` : ''}{cell(d.car.minutes)}
              </span>
            )}
            {d.walk && (
              <span>Pješice: {d.walk.km != null ? `${decHr(d.walk.km)} km · ` : ''}{cell(d.walk.minutes)}</span>
            )}
          </div>
          {(d.carByTime.some((t) => t.minutes != null) || d.transitByTime.some((t) => t.minutes != null)) && (
            <div className="sr-table-wrap">
              <table className="sr-table">
                <thead>
                  <tr>
                    <th>Vrijeme polaska</th>
                    <th style={{ textAlign: 'right' }}>Automobil</th>
                    <th style={{ textAlign: 'right' }}>Javni prijevoz</th>
                    <th>Način</th>
                  </tr>
                </thead>
                <tbody>
                  {connections.samples.map((s) => {
                    const car = d.carByTime.find((t) => t.key === s.key);
                    const tr = d.transitByTime.find((t) => t.key === s.key);
                    return (
                      <tr key={s.key}>
                        <td>{sampleLabel.get(s.key) || s.key}</td>
                        {/* „—" znači „nije se dalo izračunati", ne „nema veze". */}
                        <td style={{ textAlign: 'right' }}>{cell(car?.minutes)}</td>
                        <td style={{ textAlign: 'right' }}>{cell(tr?.minutes)}</td>
                        <td>{tr?.modes || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
      {connections.note && (
        <p className="sr-body-muted" style={{ margin: '6px 0 0', fontSize: '0.78rem' }}>{connections.note}</p>
      )}
    </div>
  );
};

export default CityConnections;
