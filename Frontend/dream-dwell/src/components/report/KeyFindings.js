import React from 'react';
import './report.css';

/**
 * Ključni nalazi — pet redaka sažetka (Pješice, Osunčanost, Promet,
 * Tržište, Na što pripaziti), ista tablica kao na naslovnici Worda i PDF-a.
 *
 * Rečenice slaže MODEL (`reportConclusion.buildKeyFindings` → snimka
 * `keyFindings`); ovdje je samo raspored. Model je stavke već propustio kroz
 * bravu po sekciji (Manager / plaćene sekcije), pa komponenta ne bira ništa.
 * Stare snimke polje nemaju — tada se ne crta ništa.
 *
 * @param {Array<{key: string, label: string, text: string}>} findings
 */
const KeyFindings = ({ findings }) => {
  const rows = (Array.isArray(findings) ? findings : []).filter((f) => f?.label && f?.text);
  if (rows.length === 0) return null;

  return (
    <table className="sr-key-findings">
      <tbody>
        {rows.map((f) => (
          <tr key={f.key || f.label}>
            <th scope="row">{f.label}</th>
            <td>{f.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export default KeyFindings;
