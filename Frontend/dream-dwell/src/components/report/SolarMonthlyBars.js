import React from 'react';
import {
  solarHeadline,
  solarNotes,
  solarFacadeRows,
  solarFacadeSpreadNote,
  SOLAR_FACADE_COLUMNS,
} from '../../utils/solarReport';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * Osunčanost po mjesecima — stupci sati sunca.
 *
 * Traka umjesto tablice jer web podnosi grafiku koju DOCX i PDF ne; brojka je
 * ista jer dolazi iz istog polja modela (`model.solar.monthly`).
 *
 * Naslov sekcije NE crta ova komponenta: `solarSectionTitle(solar)` ovisi o
 * tome je li korisnik odabrao stan ili krov, a naslov je posao omota
 * (`SubSection`) na stranici. Komponenta ostaje ono što crta sadržaj.
 */
const SolarMonthlyBars = ({ solar }) => {
  const monthly = solar?.monthly;
  if (!monthly?.length) return null;

  // Najviši stupac određuje ljestvicu. `1` kao donja granica sprječava dijeljenje
  // nulom kad su svi mjeseci na nuli (sjeverna soba u dubokoj sjeni).
  const max = Math.max(...monthly.map((x) => x.sunnyHours), 1);

  return (
    <>
      <p className="sr-body-text" style={{ marginTop: 0, fontWeight: 600 }}>
        {solarHeadline(solar)}
      </p>
      <div className="sr-solar-bars">
        {monthly.map((m) => (
          <div
            key={m.month}
            className="sr-solar-col"
            title={`${m.month}. mjesec: ${decHr(m.sunnyHours)} h sunca dnevno`}
          >
            <span className="sr-solar-val">{decHr(m.sunnyHours)}</span>
            <div className="sr-solar-track">
              <div className="sr-solar-fill" style={{ height: `${(m.sunnyHours / max) * 100}%` }} />
            </div>
            <span className="sr-solar-lbl">{m.month}</span>
          </div>
        ))}
      </div>
      {/* Slike sjena — iste koje ulaze u Word i PDF, crtane iz geometrije.
          Web ima i živi 3D prikaz, ali te slike nose vrijeme dana, što 3D ne. */}
      {solar.shadowPanels?.length > 0 && (
        <>
          <p className="sr-body-text" style={{ marginTop: 16, marginBottom: 6, fontWeight: 600 }}>
            Sjene tijekom dana — {solar.date.day}. {solar.date.month}.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {solar.shadowPanels.map((panel) => (
              <figure key={panel.label} style={{ margin: 0, flex: '1 1 180px', minWidth: 0 }}>
                <img
                  src={panel.dataUrl}
                  alt={`Sjene u ${panel.label}`}
                  style={{ width: '100%', height: 'auto', borderRadius: 6, display: 'block' }}
                />
                <figcaption className="sr-body-muted" style={{ fontSize: '0.75rem', marginTop: 4 }}>
                  {panel.sunUp
                    ? `${panel.label} — Sunce na ${panel.elevationDeg}°`
                    : `${panel.label} — ispod horizonta`}
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="sr-body-muted" style={{ marginTop: 6, fontSize: '0.75rem' }}>
            Sjene iz tlocrta i visina okolnih zgrada; reljef i vegetacija nisu uključeni.
            Sjever je gore, crvena točka je analizirana adresa.
          </p>
        </>
      )}

      {/* Usporedba svih strana zgrade — ista tablica koju ispisuju Word i PDF.
          Ulazi samo kad je mjerena; `byFacade` je `null` inače. */}
      {solarFacadeRows(solar).length > 0 && (
        <>
          <p className="sr-body-text" style={{ marginTop: 16, marginBottom: 6, fontWeight: 600 }}>
            Sve strane zgrade — usporedba
          </p>
          <table className="sr-table">
            <thead>
              <tr>
                {SOLAR_FACADE_COLUMNS.map((c, i) => (
                  <th key={c} style={{ textAlign: i > 0 && i < 4 ? 'right' : 'left' }}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {solarFacadeRows(solar).map((row) => (
                <tr key={row[0]}>
                  {row.map((cell, i) => (
                    <td key={i} style={{ textAlign: i > 0 && i < 4 ? 'right' : 'left' }}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {solarFacadeSpreadNote(solar) && (
            <p className="sr-body-muted" style={{ marginTop: 8 }}>{solarFacadeSpreadNote(solar)}</p>
          )}
        </>
      )}
      <ul className="sr-list-plain">
        {solarNotes(solar).map((n, i) => <li key={i}>{n}</li>)}
      </ul>
    </>
  );
};

export default SolarMonthlyBars;
