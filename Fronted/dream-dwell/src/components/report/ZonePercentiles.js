import React from 'react';
import { formatTopPercentile } from '../../utils/locationExpertComment';
import './report.css';

/**
 * „Pozicija u širem kontekstu" — gdje je lokacija u odnosu na druge u istoj zoni.
 *
 * Ključevi zona dolaze iz ocjenjivanja i nisu ljudska imena, pa se prevode
 * ovdje. Nepoznat ključ se ispisuje kakav jest umjesto da se sakrije: bolje da
 * čitatelj vidi neobično ime nego da mu podatak tiho nestane.
 *
 * NAPOMENA O PODACIMA: kupčeva ocjena (`/api/customer/score`) trenutno NE vraća
 * percentile — vraća ih samo hex put. Komponenta se zato na `/analiza` sama
 * sakrije. Kad percentili dođu i tamo, radit će bez ijedne izmjene.
 */
const ZONE_LABELS = {
  city_zagreb: 'Grad Zagreb',
  county_zagrebacka: 'Zagrebačka županija',
};

const ZonePercentiles = ({ zonePercentiles }) => {
  if (!zonePercentiles || typeof zonePercentiles !== 'object') return null;

  const entries = Object.entries(zonePercentiles)
    .filter(([, v]) => Number.isFinite(Number(v)));
  if (entries.length === 0) return null;

  return (
    <>
      <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 10, fontSize: '0.78rem' }}>
        Usporedba s drugim lokacijama u istoj zoni.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {entries.map(([k, v]) => (
          <div key={k} className="sr-percentile-pill">
            {formatTopPercentile(v, ZONE_LABELS[k] || k)}
          </div>
        ))}
      </div>
    </>
  );
};

export default ZonePercentiles;
