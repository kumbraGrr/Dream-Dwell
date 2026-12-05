import React from 'react';
import './report.css';

/**
 * Podnaslov s razdjelnom crtom — omot svake sekcije izvještaja.
 *
 * Prepisano iz `SharedReportView.js`. Ovdje je zato što ga sada koriste dvije
 * stranice; da je ostao ondje, kupčeva bi ga stranica prepisala i prva izmjena
 * razmaka razišla bi ih.
 */
const SubSection = ({ title, children }) => (
  <div className="sr-subsection">
    <h3 className="sr-subsection-title">{title}</h3>
    {children}
  </div>
);

export default SubSection;
