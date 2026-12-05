import React, { useMemo } from 'react';
import { buildLocationCompare } from '../utils/reportCompare';
import './CustomerResultScreen.css';

/**
 * Usporedba dviju lokacija (A i B) za kupca.
 *
 * NIŠTA NE DOHVAĆA
 * ────────────────
 * Sve brojke stižu kao gotove snimke od roditelja. To nije lijenost nego
 * nužnost: propusnica (`analysisId`) vrijedi 15 minuta, pa je dok kupac
 * analizira B propusnica za A odavno mrtva. Usporedba koja bi tada zvala
 * backend ili ne bi radila ili bi naplatila analizu drugi put — obje varijante
 * kupac vidi kao prijevaru.
 *
 * ZAŠTO SAMO DVIJE
 * ────────────────
 * Interni alat nosi A/B/C jer agent uspoređuje ponudu. Kupac bira između dva
 * stana; treći stupac na mobitelu ionako ne stane, a svaka lokacija troši
 * analizu iz kvote.
 *
 * RAČUN JE ZAJEDNIČKI
 * ───────────────────
 * `buildLocationCompare` je isti onaj koji hrani PDF i DOCX. Da se ovdje
 * pisala vlastita tablica, prva promjena praga razišla bi kupčev ekran i
 * dokument koji je platio.
 */

const CustomerCompareScreen = ({ slots, onClose, betaNotice = null }) => {
  const [a, b] = slots || [];

  const compare = useMemo(
    () => buildLocationCompare({ compareA: a, compareB: b }),
    [a, b]
  );

  // Manje od dvije lokacije nije usporedba — `buildLocationCompare` to sam
  // presuđuje i vraća null, pa se pravilo ne dva puta izmišlja.
  if (!compare) return null;

  return (
    <div className="crs" role="dialog" aria-modal="true" aria-label="Usporedba lokacija">
      <div className="crs-bar">
        <div className="crs-bar-text">
          <span className="crs-eyebrow">Usporedba</span>
          <span className="crs-address">
            {compare.entries.map((e) => e.address || `Lokacija ${e.label}`).join('  ·  ')}
          </span>
        </div>
        <button className="crs-close" onClick={onClose} aria-label="Zatvori usporedbu">✕</button>
      </div>

      {/* Ista beta ograda kao na ekranu rezultata — i ovaj je preko cijelog
          prozora, a uspoređuje baš brojke koje se u beti još mijenjaju. */}
      {betaNotice && (
        <div className="crs-beta" role="note">
          <span className="crs-beta-tag">Beta</span>
          <span>{betaNotice}</span>
        </div>
      )}

      <div className="crs-body">
        <section className="crs-card">
          <h2 className="crs-h2">Pokazatelji</h2>
          <div className="crs-table-scroll">
            <table className="crs-table">
              <thead>
                <tr>{compare.indicatorHeaders.map((h) => <th key={h}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {compare.indicatorRows.map((row) => (
                  <tr key={row[0]}>
                    {row.map((cell, i) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <td key={i} className={i === 0 ? undefined : 'crs-num'}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Broj sadržaja NIJE ocjena. Bez ove rečenice kupac zaključi da je
              lokacija s više kafića bolja od one s parkom. */}
          <p className="crs-muted crs-note">
            Broj sadržaja govori koliko ih je u dohvatu, ne koliko vrijede. Ocjena ih već
            vaga po udaljenosti i vrsti.
          </p>
        </section>

        {compare.hasCommute && (
          <section className="crs-card">
            <h2 className="crs-h2">Put do posla</h2>
            <div className="crs-table-scroll">
              <table className="crs-table">
                <thead>
                  <tr>{compare.commuteHeaders.map((h) => <th key={h}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {compare.commuteRows.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, i) => (
                        // eslint-disable-next-line react/no-array-index-key
                        <td key={i} className={i === 0 ? undefined : 'crs-num'}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Odredište koje postoji samo kod jedne lokacije dobiva redak s
                crticom kod druge — praznina je podatak, brisanje retka bi
                sakrilo upravo razliku zbog koje tablica postoji. */}
            <p className="crs-muted crs-note">
              Crtica znači da to odredište nije izračunato za tu lokaciju.
            </p>
          </section>
        )}
      </div>
    </div>
  );
};

export default CustomerCompareScreen;
