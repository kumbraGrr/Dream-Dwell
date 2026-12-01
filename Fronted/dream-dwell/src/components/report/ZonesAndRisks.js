import React from 'react';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * „Teritorijalna pripadnost i rizici lokacije" (1.5 u web izvještaju).
 *
 * ZAŠTO JE OVO JEDNA KOMPONENTA, A NE PET
 * ──────────────────────────────────────
 * Pet dijelova (pripadnost, okolišni rizici, napomene, potres, planirane zone)
 * odgovaraju na jedno pitanje: **čemu ova adresa pripada i što joj prijeti**.
 * Razdvojeni u pet kartica gube kontekst — „intenzitet potresa VII" znači nešto
 * drugo pokraj popisa zona nego kao samostalna brojka na sredini ekrana.
 *
 * Svaki dio se sam sakrije kad nema podataka. Ne postoji „prazna" verzija: u
 * ovoj sekciji prazno bi značilo „lokacija ničemu ne pripada i ništa joj ne
 * prijeti", što je tvrdnja, a ne izostanak podatka.
 *
 * OBRNUTA SKALA KOD RIZIKA
 * ────────────────────────
 * `environmentalRisks` dolazi iz modela s VEĆ primijenjenim pravilom da
 * kategorija rizika s visokom ocjenom znači SIGURNU lokaciju, ne ugroženu
 * (`negativeCategoryIsAConcern`). Ovdje se zato ništa ne uspoređuje s pragom —
 * ako se ikad uhvatiš da ovdje pišeš `score > 7`, to je isti previd zbog kojeg
 * je stručni komentar jednom nabrajao opasnosti kojima je lokacija bila
 * NAJDALJE.
 */

const fmtMeters = (m) => {
  if (m == null) return '—';
  if (m === 0) return 'na lokaciji';
  return m < 1000 ? `${m} m` : `${decHr(m / 1000, 1)} km`;
};

/**
 * Napomene koje se NE prikazuju u ovoj sekciji.
 *
 * Filtar je bio u `SharedReportView`, dakle samo na jednoj od dvije stranice.
 * Ovdje je zato što je dio ODGOVORA, ne izgleda: „Lokacija pripada naselju
 * Trešnjevka" već piše na naslovnici, a napomena koja završava dvotočkom je
 * konfigurirana etiketa bez vrijednosti (`LocationNote` ne podržava
 * zamjenske oznake). Da je ostao gore, kupčeva bi stranica prikazala i jedno i
 * drugo — ne zato što je netko tako odlučio, nego zato što je zaboravio.
 */
function isVisibleNote(n) {
  const key = String(n?.key || '').toLowerCase();
  const note = String(n?.note || '').trim();
  const lower = note.toLowerCase();
  if (!note) return false;
  if (key.startsWith('settlements-')) return false;
  if (/^lokacija pripada naselju\b/.test(lower)) return false;
  // Etiketa bez vrijednosti („Stopa kriminala na području:"). Vrijednost danas
  // dolazi iz stupaca poligona (potres) ili se svjesno ne objavljuje (kriminal);
  // u oba slučaja prazna etiketa ne smije doći pred čitatelja.
  if (/[:—-]$/.test(note)) return false;
  if (/najveći intenzitet potresa$/i.test(note)) return false;
  if (/stopa kriminala/i.test(lower)) return false;
  return true;
}

const SubHead = ({ children }) => (
  <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#374151', marginBottom: 6 }}>
    {children}
  </div>
);

const ZonesAndRisks = ({
  zoneChecks: rawZoneChecks,
  environmentalRisks,
  locationNotes,
  earthquake,
  plannedZones,
}) => {
  // „Nema podataka" nije nalaz — redak izostaje, kao u DOCX-u i PDF-u.
  const zoneChecks = (rawZoneChecks || []).filter((z) => z && z.status && z.status !== 'Nema podataka');
  const hasZones = zoneChecks.length > 0;
  const hasRisks = environmentalRisks?.length > 0;
  const visibleNotes = (locationNotes || []).filter(isVisibleNote);
  const hasNotes = visibleNotes.length > 0;
  const hasQuake = !!earthquake?.intenzitet;
  const hasPlanned = plannedZones?.length > 0;

  if (!hasZones && !hasRisks && !hasNotes && !hasQuake && !hasPlanned) return null;

  return (
    <>
      {hasZones && (
        <div className="sr-table-wrap">
          <table className="sr-table">
            <thead>
              <tr>
                <th>Zona / područje</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Udaljenost</th>
              </tr>
            </thead>
            <tbody>
              {zoneChecks.map((z, i) => (
                <tr key={`${z.label}-${i}`}>
                  <td>{z.label}</td>
                  {/* „Unutar zone" → „DA": u stupcu koji se zove Status, pun
                      naziv se ponavlja s prvim stupcem i tablica se teže čita. */}
                  <td>{z.status === 'Unutar zone' ? 'DA' : z.status}</td>
                  <td style={{ textAlign: 'right' }}>{fmtMeters(z.distanceM)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasRisks && (
        <div style={{ marginTop: 14 }}>
          <SubHead>Okolišni rizici</SubHead>
          <div className="sr-table-wrap">
            <table className="sr-table">
              <thead>
                <tr>
                  <th>Rizik</th>
                  <th>Procjena</th>
                  <th style={{ textAlign: 'right' }}>Najbliža pojava</th>
                </tr>
              </thead>
              <tbody>
                {environmentalRisks.map((r, i) => (
                  <tr key={`${r.categoryName}-${i}`}>
                    <td>{r.categoryName}</td>
                    <td>{r.level}</td>
                    <td style={{ textAlign: 'right' }}>
                      {r.nearestDistanceM == null
                        ? '—'
                        : r.nearestDistanceM < 1000
                          ? `${r.nearestDistanceM} m`
                          : `${decHr(r.nearestDistanceM / 1000, 1)} km`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hasNotes && (
        <div style={{ marginTop: 14 }}>
          <div className="sr-table-wrap">
            <table className="sr-table">
              <thead>
                <tr>
                  <th>Izvor</th>
                  <th>Napomena</th>
                </tr>
              </thead>
              <tbody>
                {visibleNotes.map((n, i) => (
                  <tr key={`${n.key || n.displayName}-${i}`}>
                    <td>{n.displayName}</td>
                    <td>{n.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hasQuake && (
        <div style={{ marginTop: 14 }}>
          <SubHead>Potresna aktivnost</SubHead>
          <p style={{ margin: '0 0 4px', fontWeight: 600, color: '#0f172a' }}>
            Najveći očekivani intenzitet potresa: {earthquake.intenzitet}
            {earthquake.podkategorija ? ` (${earthquake.podkategorija})` : ''}
          </p>
          {earthquake.opis && (
            <p className="sr-body-muted" style={{ margin: '0 0 4px' }}>{earthquake.opis}</p>
          )}
          <p className="sr-body-muted" style={{ margin: 0, fontSize: '0.78rem' }}>
            Izvor: sloj seizmičke ugroženosti (najveći zabilježeni makroseizmički intenzitet).
          </p>
        </div>
      )}

      {hasPlanned && (
        <div style={{ marginTop: 14 }}>
          <SubHead>Planirani projekti u blizini</SubHead>
          <div className="sr-table-wrap">
            <table className="sr-table">
              <thead>
                <tr>
                  <th>Projekt / zona</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {plannedZones.map((z, i) => (
                  <tr key={`${z.tableName}-${z.name}-${i}`}>
                    <td>{z.name}</td>
                    <td>{z.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
};

export default ZonesAndRisks;
