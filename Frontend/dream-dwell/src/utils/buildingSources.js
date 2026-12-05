/**
 * Odakle dolaze tlocrti i visine za 3D scenu.
 *
 * PRAVILO U JEDNOJ REČENICI
 * ─────────────────────────
 * Prvo pitaj NAŠU BAZU. Ima li građevina — uzmi njih i stani. Nema li ih
 * (nula redaka) ili upit padne — tek tada OpenStreetMap.
 *
 * NIKAD OBA IZVORA
 * ────────────────
 * DGU tlocrti i OSM tlocrti su dva odvojena mjerenja iste ulice. Spojeni bi
 * dali dvostruke zgrade s dvije različite visine, i to samo ondje gdje se
 * pokrivanja preklapaju — dakle greška koja se vidi na nekim adresama, a na
 * drugima ne. Jedna scena, jedan izvor.
 *
 * ZAŠTO REZERVA UOPĆE POSTOJI, KAD IMAMO PODATKE
 * ──────────────────────────────────────────────
 * Jer DGU pokriva Zagreb, a proizvod se ne zove Zagreb. Prva adresa izvan
 * pokrivenog područja inače bi dobila praznu 3D sekciju. Rezerva je dio
 * funkcije, ne zakrpa.
 *
 * ⚠ POZNATO OGRANIČENJE: DJELOMIČNA POKRIVENOST
 * ─────────────────────────────────────────────
 * Ako baza pokriva SAMO DIO traženog kruga, vratit će retke, rezerva se neće
 * aktivirati, i scena će prikazati dio zgrada kao da su sve. To je jedini tihi
 * način na koji ova značajka može lagati — nema poruke, nema praznine, samo
 * manjka nekoliko zgrada koje bi bacale sjenu.
 *
 * Ovdje se to NE rješava (detekcija pokrivenosti je zaseban posao, traži
 * poligon pokrivanja ili usporedbu s brojem OSM zgrada, dakle drugi dohvat).
 * Zapisano je da se zna da postoji, a ne da se otkrije za pola godine.
 *
 * DOHVAT SE PREDAJE, NE UVOZI
 * ───────────────────────────
 * `fetchFromDb` dolazi kao argument, kao `planTrip` u `buildOtpSchedules`.
 * Tako ova funkcija ne zna ni za propusnicu ni za Keycloak, pa je mogu zvati i
 * kupčeva stranica (`X-Customer-Token`) i interni alat (bearer) — a scena se
 * gradi jednim kodom umjesto dvama.
 */

import { fetchOsmBuildings } from './osmBuildings';
import API_BASE_URL from '../config/api';

/** Izvor koji se upisuje u snimku. Vrijednosti su dio oblika snimke — ne mijenjaj ih. */
export const BUILDING_SOURCE = {
  DGU: 'dgu',
  OSM: 'osm',
};

/**
 * Redak iz `heights-near` → oblik koji `buildSceneSnapshot` već prima.
 *
 * Backend namjerno šalje gotovo isti oblik (v. `BuildingHeightNearDto`), pa je
 * ovdje ostalo samo ono što se ne može poslati: brojčani `id` mora biti
 * usporediv s OSM `id`-jem jer po njemu `findBuildingAtPoint` i `subjectId`
 * biraju zgradu. OSM `id` je oblika `way/123`; ovdje `dgu/123`, da se dva
 * prostora identiteta nikad ne pomiješaju.
 */
function dbRowToBuilding(row) {
  if (!row || !Array.isArray(row.ring) || row.ring.length < 4) return null;
  const height = Number(row.height);
  if (!Number.isFinite(height) || height <= 0) return null;

  return {
    id: `dgu/${row.id}`,
    ring: row.ring,
    height,
    // OSM put nosi `levels` iz taga; ovdje ga nema jer se visina mjeri, ne
    // izvodi iz katova. `null`, ne izmišljena procjena iz visine.
    levels: null,
    cLat: row.cLat,
    cLon: row.cLon,
    areaM2: row.areaM2,
    distM: row.distM,
    baseElevationM: row.baseElevationM ?? null,
    heightIsEstimated: row.heightIsEstimated === true,
  };
}

/**
 * Građevine za 3D scenu, iz najboljeg raspoloživog izvora.
 *
 * @param {object}   p
 * @param {number}   p.lat
 * @param {number}   p.lon
 * @param {number}   p.radiusM
 * @param {Function} [p.fetchFromDb] `({lat, lon, radiusM}) => Promise<Array|null>`.
 *        Izostane li, ide se ravno na OSM — tako interni alat bez propusnice
 *        i dalje radi bez posebne grane.
 * @returns {Promise<{buildings: Array, source: 'dgu'|'osm'}>}
 *          Baca samo ako padnu OBA izvora — pozivatelj tada prikaže kvar.
 */
export async function fetchBuildingsForScene({ lat, lon, radiusM, fetchFromDb = null }) {
  if (typeof fetchFromDb === 'function') {
    try {
      const rows = await fetchFromDb({ lat, lon, radiusM });
      const buildings = (Array.isArray(rows) ? rows : [])
        .map(dbRowToBuilding)
        .filter(Boolean);
      /* Nula redaka NIJE kvar nego „ovdje nemamo podatke" — i jedino po tome
         se prepoznaje rub pokrivenosti. Zato se rezerva pokreće i na praznom
         odgovoru, a ne samo na iznimci. */
      if (buildings.length > 0) {
        return { buildings, source: BUILDING_SOURCE.DGU };
      }
    } catch (err) {
      /* Kvar baze ne smije ubiti sekciju kad postoji rezerva — ali ne smije ni
         proći nezabilježen, jer bi se rezerva tiho pretvorila u glavni put i
         nitko ne bi znao da smo prestali koristiti vlastite podatke. */
      // eslint-disable-next-line no-console
      console.warn('Visine iz baze nisu dohvaćene, prelazim na OpenStreetMap', err);
    }
  }

  const buildings = await fetchOsmBuildings(lat, lon, radiusM);
  return { buildings, source: BUILDING_SOURCE.OSM };
}

/**
 * Dohvat visina za INTERNI alat (`/map`, `/details`).
 *
 * Kupčeva stranica predaje svoj `fetchFromDb` s propusnicom
 * (`fetchCustomerBuildingHeights`); interni alat ide Keycloak bearerom. Ta se
 * dva puta razlikuju SAMO u zaglavlju, pa je ovo ovdje, uz lanac izvora, a ne
 * po dvaput prepisano u `Details.js` i `SolarLayer.js` — dvije kopije bi
 * značile da se dva interna ekrana mogu raziću u tome koji endpoint zovu.
 *
 * `BuildingsController` prihvaća oba načina prijave; internom korisniku
 * `RequiresSection` i `RequiresAnalysis` propuštaju sve.
 */
export async function fetchInternalBuildingHeights({ lat, lon, radiusM }) {
  const token = window?.keycloak?.token || '';
  const res = await fetch(
    `${API_BASE_URL}/Buildings/heights-near`
      + `?latitude=${lat}&longitude=${lon}&radiusMeters=${Math.round(radiusM)}`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
  );
  if (!res.ok) throw new Error(`heights-near HTTP ${res.status}`);
  return res.json();
}
