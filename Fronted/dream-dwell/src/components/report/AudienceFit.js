import React from 'react';
import './report.css';

/**
 * „Za koga je ova lokacija" — kome odgovara, a kome možda ne.
 *
 * OBA STUPCA ILI NIJEDAN NEMA SMISLA, ali se crtaju odvojeno: lokacija kojoj
 * model nije našao nijednu zamjerku legitimno ima samo „idealna za". Prazan
 * naslov bez stavki ne crtamo — to bi bilo pitanje bez odgovora.
 *
 * Jedini izvor je `model.conclusion.audience`; tekst se ovdje NE sastavlja.
 */
const AudienceFit = ({ audience }) => {
  const idealFor = audience?.idealFor || [];
  const notIdealFor = audience?.notIdealFor || [];
  if (idealFor.length === 0 && notIdealFor.length === 0) return null;

  return (
    <>
      {idealFor.length > 0 && (
        <>
          <div className="sr-subheading-good">Idealna za</div>
          <ul className="sr-list-pros">
            {idealFor.map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </>
      )}
      {notIdealFor.length > 0 && (
        <>
          <div className="sr-subheading-bad" style={{ marginTop: 10 }}>Možda nije idealna za</div>
          <ul className="sr-list-cons">
            {notIdealFor.map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </>
      )}
    </>
  );
};

export default AudienceFit;
