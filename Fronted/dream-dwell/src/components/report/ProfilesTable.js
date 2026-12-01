import React from 'react';
import { formatScore } from './scoreScale';
import './report.css';

/**
 * Najbolji profil korisnika — kome lokacija odgovara i zašto.
 *
 * ČETIRI STUPCA, NE DVA
 * ─────────────────────
 * Kupčeva je stranica ovo prije crtala sama, s „Profil" i „Ocjena". Brojka bez
 * „Što traži" je ocjena bez mjerila: čitatelj vidi 8.1 uz „Obitelj s djecom" i
 * ne zna je li to zato što su škole blizu ili zato što je tiho. Model nosi oba
 * polja i javni izvještaj ih oduvijek prikazuje — kupac koji je taj podnaslov
 * platio dobiva isto.
 *
 * „ZAŠTO OVDJE" — PETI STUPAC KOJI SE POJAVLJUJE SAM (A2)
 * ──────────────────────────────────────────────────────
 * „Što traži" opisuje PROFIL i isti je za svaku adresu. `whyHere` je razlog za
 * OVU lokaciju i dolazi iz `mergeAudienceIntoProfiles` — prije je stajao kao
 * zasebna lista „Za koga je ova lokacija" dvadeset redaka iznad, pa je stranica
 * ista tri profila nabrajala dvaput.
 *
 * Stupac se crta samo kad ga barem jedan redak ima: prazan stupac pun crtica
 * gori je od nikakvog, a lokacija na kojoj nijedna publika ne prelazi prag
 * legitimno nema nijedan razlog.
 */
const ProfilesTable = ({ profiles }) => {
  if (!profiles?.length) return null;

  const hasWhyHere = profiles.some((p) => p?.whyHere);

  return (
    <table className="sr-table">
      <thead>
        <tr>
          <th>Profil</th><th>Ocjena</th><th>Procjena</th><th>Što traži</th>
          {hasWhyHere && <th>Zašto ovdje</th>}
        </tr>
      </thead>
      <tbody>
        {profiles.map((p, i) => (
          <tr key={p.key ?? p.label ?? i}>
            <td>{p.label}</td>
            <td>{formatScore(p.score)}</td>
            <td>{p.verdict || '—'}</td>
            <td>{p.description}</td>
            {hasWhyHere && <td>{p.whyHere || '—'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export default ProfilesTable;
