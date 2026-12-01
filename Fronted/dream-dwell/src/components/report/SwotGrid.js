import React from 'react';
import './report.css';

/**
 * SWOT — četiri kvadranta iz `model.conclusion.swot`.
 *
 * Raspored je 2×2 i namjerno fiksan: snage nasuprot slabosti, prilike nasuprot
 * prijetnji. Prazan kvadrant OSTAJE prazan umjesto da se izbaci — kad lokacija
 * nema nijednu prijetnju, to je nalaz, a preslagivanje u tri stupca sakrilo bi
 * ga tako da izgleda kao da prijetnje nisu ni gledane.
 */
const SwotGrid = ({ swot }) => {
  if (!swot) return null;

  return (
    <>
      <div className="sr-two-col">
        <div>
          <div className="sr-subheading-good">Snage</div>
          <ul className="sr-list-pros">
            {(swot.strengths || []).map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </div>
        <div>
          <div className="sr-subheading-bad">Slabosti</div>
          <ul className="sr-list-cons">
            {(swot.weaknesses || []).map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </div>
      </div>
      <div className="sr-two-col" style={{ marginTop: 12 }}>
        <div>
          <div className="sr-subheading-good">Prilike</div>
          <ul className="sr-list-pros">
            {(swot.opportunities || []).map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </div>
        <div>
          <div className="sr-subheading-bad">Prijetnje</div>
          <ul className="sr-list-cons">
            {(swot.threats || []).map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </div>
      </div>
    </>
  );
};

export default SwotGrid;
