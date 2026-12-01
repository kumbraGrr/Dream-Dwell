import React, { useMemo, useState } from 'react';
import { sceneToBuildings } from '../../utils/reportScene';
import { buildingFacades } from '../../utils/facades';
import { computeMonthlyExposure, LOW_SUN_ELEVATION_DEG } from '../../utils/solarMath';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * Osunčanost odabrane strane stana — kat i orijentacija.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Interni alat (`map/SolarLayer.js`) daje analitičaru izbor kata i fasade i
 * time odgovara na pitanje koje kupca zapravo zanima: „koliko sunca ima MOJ
 * stan", a ne „koliko ga ima krov". Kupčeva stranica je do sada imala samo 3D
 * prikaz sjena, bez ijedne brojke po orijentaciji.
 *
 * RAČUN JE ISTI, NE SLIČAN
 * ────────────────────────
 * `computeMonthlyExposure` i `buildingFacades` su iste čiste funkcije kojima
 * računa i interni alat. Vlastiti račun ovdje značio bi da ista zgrada na dva
 * ekrana ima dvije osunčanosti — a upravo je osunčanost ono što se ne da
 * provjeriti pogledom, pa bi razlika prošla nezapaženo dok je netko ne izmjeri.
 *
 * NIŠTA NE DOHVAĆA I NIŠTA NE SPREMA. Ulaz je zamrznuta scena; izbor kata i
 * strane je PITANJE („koliko sunca ima južna soba na 3. katu"), kao i unos
 * odredišta za put do posla. Kad kupac ode, ne ostaje ništa.
 */

const MONTHS_HR = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/** Visina poda odabranog kata. 3 m po katu je ista pretpostavka koju koristi
 *  `osmBuildings.js` kad zgradi nedostaje `height`. */
const FLOOR_HEIGHT_M = 3;

/** Riječ uz sate sunca — isti pragovi kao u internom alatu (`SolarLayer`). */
function verdictFor(hours) {
  if (hours < 2) return 'vrlo slabo osunčano';
  if (hours < 4) return 'slabo osunčano';
  if (hours < 6) return 'umjereno osunčano';
  if (hours < 8) return 'dobro osunčano';
  return 'vrlo dobro osunčano';
}

const SunExposurePanel = ({
  scene,
  year = 2025,
  /* Odabir strane MOŽE živjeti u roditelju, da ista strana bude istaknuta i na
     3D karti iznad. Bez predanog `onFacadeChange` ploča ostaje samostalna —
     tako je stariji pozivatelj (ako se pojavi) i dalje ispravan. */
  facadeAz: facadeAzProp,
  onFacadeChange = null,
  /* Mjesec dana odabranog na 3D karti iznad (1–12), ili null. Ploča tada uz
     godišnji prosjek pokaže i sate za taj mjesec — v. `selected` niže. */
  selectedMonth = null,
}) => {
  const [floor, setFloor] = useState(0);
  const [facadeAzOwn, setFacadeAzOwn] = useState(null);
  const controlled = typeof onFacadeChange === 'function';
  const facadeAz = controlled ? (facadeAzProp ?? null) : facadeAzOwn;
  const setFacadeAz = controlled ? onFacadeChange : setFacadeAzOwn;

  const buildings = useMemo(() => sceneToBuildings(scene), [scene]);
  const subject = useMemo(
    () => buildings.find((b) => b.id === scene?.subjectId) ?? null,
    [buildings, scene]
  );

  const anchor = scene?.anchor ?? null;

  const facades = useMemo(
    () => (subject && anchor ? buildingFacades(subject.ring, anchor.lat) : []),
    [subject, anchor]
  );

  const maxFloor = useMemo(() => {
    if (!subject) return 0;
    const levels = subject.levels ?? Math.floor((subject.height ?? 0) / FLOOR_HEIGHT_M);
    return Math.max(0, Math.min(40, levels - 1));
  }, [subject]);

  /* Vlastita zgrada se isključuje iz sjenčanja (`excludeId`) — inače bi svaki
     stan bio u sjeni same zgrade u kojoj je. Orijentaciju umjesto toga nosi
     `facadeAz`: sunce iza pročelja broji se kao sjena. */
  const monthly = useMemo(() => {
    if (!subject || !anchor) return null;
    try {
      return computeMonthlyExposure(
        buildings,
        { lat: anchor.lat, lon: anchor.lon },
        floor * FLOOR_HEIGHT_M,
        year,
        15,
        subject.id,
        facadeAz
      );
    } catch {
      // Račun je dodatak; njegov kvar ne smije srušiti 3D prikaz iznad.
      return null;
    }
  }, [buildings, anchor, subject, floor, facadeAz, year]);

  /* PRIZEMLJE JE NAJNEPOVOLJNIJI KAT, I TO SE MORA REĆI (B2).
   *
   * Na živoj stranici je zimski stupac šest mjeseci pokazivao 0,0 h i to je
   * izgledalo kao kvar ili kao izgubljen podatak. Provjereno računom nad
   * sintetičkom gustom ulicom (blokovi 21 m, razmak 25 m, Zagreb):
   *
   *   prizemlje  0,0 0,0 0,0 4,5 4,5 5,0 4,5 4,5 0,0 0,0 0,0 0,0
   *   3. kat     0,0 0,0 5,5 6,5 7,5 7,5 7,5 6,5 6,0 5,5 0,0 0,0
   *   6. kat     7,0 8,0 9,5 11,5 12,5 13,5 12,5 11,5 10,0 9,0 7,0 6,5
   *
   * Račun je ISPRAVAN — zimi je sunce u Zagrebu u podne na dvadesetak stupnjeva
   * pa zgrada preko puta doista zakloni prizemlje po cijele dane. Nula je
   * mjerenje, ne izostanak, i zato se ne smije sakriti (bila mi je prva sumnja
   * da je posrijedi regresija u DGU visinama; nije).
   *
   * Ali ploča se otvara na prizemlju, pa kupac prvo vidi najgori mogući slučaj
   * kao da je to odgovor o njegovu stanu. Umjesto mijenjanja zadanog kata — to
   * bi značilo izmisliti na kojem je katu stan — uz brojku ide USPOREDBA s
   * najvišim katom, izračunata istim putem i nad istom scenom.
   */
  const topFloorMonthly = useMemo(() => {
    if (!subject || !anchor || maxFloor <= 0) return null;
    try {
      return computeMonthlyExposure(
        buildings,
        { lat: anchor.lat, lon: anchor.lon },
        maxFloor * FLOOR_HEIGHT_M,
        year,
        15,
        subject.id,
        facadeAz
      );
    } catch {
      return null;
    }
  }, [buildings, anchor, subject, maxFloor, facadeAz, year]);

  if (!subject || !anchor || !monthly?.length) return null;

  const avg = monthly.reduce((sum, m) => sum + m.sunnyHours, 0) / monthly.length;
  const max = Math.max(...monthly.map((m) => m.sunnyHours), 1);

  const topAvg = topFloorMonthly?.length
    ? topFloorMonthly.reduce((sum, m) => sum + m.sunnyHours, 0) / topFloorMonthly.length
    : null;
  /* Usporedba se nudi samo kad NEŠTO znači: gledamo prizemlje, viši kat postoji
     i doista je bitno bolji. Pola sata razlike ne vrijedi rečenice. */
  const showFloorHint = floor === 0 && topAvg != null && topAvg - avg >= 1;

  /* ── ZADATAK B: nula mora reći ZAŠTO je nula ─────────────────────────────
     Sjeverno pročelje: sunce dopire samo pri vrlo niskom kutu (2–6°), a takva
     zraka u gradu gotovo uvijek negdje zapne — nula je MJERENJE, ali bez
     objašnjenja se čita kao „nikad sunca" ili kao kvar. Rečenica slijedi
     obrazac `topFloorMonthly`: brojka ostaje, uz nju ide razlog.

     ── Točka 3: sati PRI NISKOM SUNCU — odvojeni prikaz ────────────────────
     `lowSunHours` (iz `computeMonthlyExposure`) se NE miješa s upotrebljivom
     osunčanošću, ali se ne smije ni sakriti: nula bez njih bi tvrdila da
     sunca uopće nema. Prikazuje se samo uz odabranu stranu (za cijelu zgradu
     je šum) i samo kad ih ima. */
  const darkMonths = monthly.filter((m) => m.sunnyHours === 0).length;
  const sunnyMonths = monthly.filter((m) => m.sunnyHours > 0);
  const lowSunTotal = sunnyMonths.reduce((sum, m) => sum + (m.lowSunHours ?? 0), 0);

  /* ── NEPOZNATE VISINE (zadatak B, točka 1) ───────────────────────────────
     Zgrada bez `height` i `building:levels` nosi procijenjenih 10 m; sjena pri
     niskom suncu raste ~20× s visinom, pa pogreška ide UVIJEK u smjeru više
     sjene. Kupcu se to kaže uz brojku — bez toga bi nula izgledala kao kvar. */
  const unknownHeightCount = buildings.filter((b) => b.heightUnknown).length;

  /* ── Mjesec odabran na 3D karti iznad ─────────────────────────────────────
     Prosjek kroz godinu je isti za Ljeto, Jesen, Zimu i Proljeće, pa je uz gumbe
     godišnjih doba izgledalo kao da doba ne mijenja ništa. Brojka je stupac ISTOG
     mjeseca iz grafikona — nema drugog računa koji bi se s njim razišao. */
  const selected = monthly.find((m) => m.month === selectedMonth) ?? null;

  return (
    <div className="ro-sun">
      <div className="ro-sun-controls">
        <label className="ro-sun-floor">
          <span>Kat</span>
          <select value={floor} onChange={(e) => setFloor(Number(e.target.value))}>
            {Array.from({ length: maxFloor + 1 }, (_, i) => (
              <option key={i} value={i}>{i === 0 ? 'Prizemlje' : `${i}. kat`}</option>
            ))}
          </select>
        </label>

        {facades.length > 1 && (
          <div className="ro-sun-facades">
            <span className="ro-sun-label">Strana stana</span>
            <div className="ro-sun-chips">
              {/* „Cijela zgrada" je namjerno prvi izbor: bez odabrane strane
                  brojka vrijedi za krov i najbolji je mogući slučaj, pa mora
                  biti očito da je to polazište, a ne odgovor o stanu. */}
              <button
                type="button"
                className={`ro-sun-chip${facadeAz == null ? ' ro-sun-chip-on' : ''}`}
                aria-pressed={facadeAz == null}
                onClick={() => setFacadeAz(null)}
              >
                Cijela zgrada
              </button>
              {facades.map((f) => (
                <button
                  key={f.azimuth}
                  type="button"
                  className={`ro-sun-chip${facadeAz === f.azimuth ? ' ro-sun-chip-on' : ''}`}
                  aria-pressed={facadeAz === f.azimuth}
                  title={`${f.label} · ${f.lengthM} m pročelja`}
                  onClick={() => setFacadeAz(facadeAz === f.azimuth ? null : f.azimuth)}
                >
                  {f.short}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <p className="ro-sun-headline">
        {decHr(avg)} h sunca dnevno u prosjeku — <strong>{verdictFor(avg)}</strong>
        {facadeAz == null ? ' (cijela zgrada)' : ''}
      </p>

      {selected && (
        <p className="ro-sun-month">
          Odabrani mjesec ({MONTHS_HR[selected.month - 1]}):{' '}
          <strong>{decHr(selected.sunnyHours)} h</strong> sunca dnevno — {verdictFor(selected.sunnyHours)}
        </p>
      )}

      <div className="sr-solar-bars">
        {monthly.map((m, i) => (
          <div
            key={m.month ?? i}
            className={`sr-solar-col${selected && m.month === selected.month ? ' ro-sun-col-on' : ''}`}
            title={`${MONTHS_HR[i]}: ${decHr(m.sunnyHours)} h sunca dnevno`}
          >
            <span className="sr-solar-val">{decHr(m.sunnyHours)}</span>
            <div className="sr-solar-track">
              <div className="sr-solar-fill" style={{ height: `${(m.sunnyHours / max) * 100}%` }} />
            </div>
            <span className="sr-solar-lbl">{MONTHS_HR[i]}</span>
          </div>
        ))}
      </div>

      {showFloorHint && (
        <p className="sr-body-text" style={{ marginBottom: 6 }}>
          Prikazano je <strong>prizemlje</strong> — najnepovoljniji kat.
          {darkMonths > 0 && ` Zimi je sunce nisko, pa ga okolne zgrade ovdje zaklone kroz ${darkMonths} mjeseci.`}
          {' '}Na {maxFloor}. katu prosjek je <strong>{decHr(topAvg)} h</strong> dnevno.
          Odaberite kat svog stana za točniju brojku.
        </p>
      )}

      {/* Zadatak B: nula uz odabranu STRANU je fizika niskog sunca, ne kvar —
          ali samo „0,0 h" se čita kao „nikad sunca". */}
      {facadeAz != null && darkMonths > 0 && (
        <p className="sr-body-text" style={{ marginBottom: 6 }}>
          Za odabranu stranu u navedenim mjesecima sunce dopire samo pri vrlo
          niskom kutu (ispod {LOW_SUN_ELEVATION_DEG}°), a takvu zraku u gusto
          izgrađenom okolišu često zakloni već prva prepreka.
        </p>
      )}

      {/* Zadatak B, točka 3: sati PRI NISKOM SUNCU — odvojena brojka. Ne miješa
          se s upotrebljivom osunčanošću (to bi uljepšalo brojku), ali i ona
          mora biti vidljiva: nula bez nje bi tvrdila da sunca uopće nema. */}
      {facadeAz != null && lowSunTotal > 0 && (
        <p className="sr-body-text" style={{ marginBottom: 6 }}>
          Pri niskom suncu (ispod {LOW_SUN_ELEVATION_DEG}°) sunce je na ovoj
          strani vidljivo još ~{decHr(lowSunTotal)} h ukupno — brojano
          odvojeno, jer takvo sunce u gradu rijetko koristi.
        </p>
      )}

      {/* Zadatak B, točka 1: nepoznata visina ≠ zgrada od 10 m. Bez ovoga bi
          kupac za svaku zgradu bez OSM podataka dobio sjenu kao od desetokatnice
          i nulu na sjeveru — bez ijedne riječi zašto. */}
      {unknownHeightCount > 0 && (
        <p className="sr-body-muted" style={{ fontSize: '0.75rem', marginBottom: 6 }}>
          {unknownHeightCount === 1
            ? 'Za 1 okolnu zgradu visina nije poznata'
            : `Za ${unknownHeightCount} okolne zgrade visina nije poznata`}
          {' '}i računa se s procijenjenih 10 m — sjene takvih zgrada mogu biti
          precijenjene.
        </p>
      )}

      <p className="sr-body-muted" style={{ fontSize: '0.75rem' }}>
        Računato nad okolnim zgradama iz scene, za 15. dan svakog mjeseca. Visine
        zgrada dolaze iz javnih podataka i mogu odstupati.
      </p>
    </div>
  );
};

export default SunExposurePanel;
