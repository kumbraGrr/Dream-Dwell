import React from 'react';
import { PLANNED_PROJECTS_TITLE, PLANNED_PROJECTS_NOTE } from '../../utils/plannedProjects';
import './report.css';

/**
 * „Planirani gradski zahvati u blizini" — ISTA komponenta na `/report/:id`
 * (u 1.5) i na kupčevoj `/analiza` (vlastita kartica, samo kad je sekcija
 * `planned_projects` plaćena).
 *
 * Rečenice dolaze GOTOVE iz modela (`model.plannedProjects[].text`, sastavlja
 * ih `utils/plannedProjects.js`): udaljenost, smjer, faza i izvor s godinom.
 * Ovdje se ništa ne slaže ni ne broji — Word i PDF ispisuju isti tekst.
 *
 * Prazno = ništa. „Nema planiranih zahvata" bila bi tvrdnja o gradu, a znači
 * samo da u bazi nema prihvaćenog zahvata u dosegu.
 *
 * `title` je opcionalan: web izvještaj ga crta kao podnaslov unutar 1.5, a
 * kupčeva kartica ima vlastiti naslov pa ga ne ponavlja.
 */
const PlannedProjects = ({ items, title = PLANNED_PROJECTS_TITLE }) => {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <div style={{ marginTop: 14 }}>
      {title && (
        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#374151', marginBottom: 6 }}>
          {title}
        </div>
      )}
      <ul className="sr-list-plain">
        {items.map((p, i) => (
          <li key={p.id ?? i}>{p.text}</li>
        ))}
      </ul>
      <p className="sr-body-muted" style={{ marginTop: 8, fontSize: '0.78rem' }}>
        {PLANNED_PROJECTS_NOTE}
      </p>
    </div>
  );
};

export default PlannedProjects;
