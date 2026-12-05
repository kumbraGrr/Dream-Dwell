import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import {
  sunPosition,
  makeLocalDate,
  computeDayProfile,
  computeMonthlyExposure,
  computeGroundHeatmap,
  getDayLength,
  formatMinutesClock,
  dayOfYearToDate,
  dateToDayOfYear,
  buildingShadowPolygons,
  pointInRing,
  shadowOffsetDeg,
  shadowVisible,
  metersToDeg,
  distanceMeters,
  MONTH_NAMES_HR,
} from '../../utils/solarMath';
import { buildingsToGeoJson } from '../../utils/osmBuildings';
/* ISTI lanac izvora koji rabe i kupčeva stranica i dijeljeni izvještaj.
   Da je ovdje ostao goli `fetchOsmBuildings`, ista adresa bi na `/map` imala
   procijenjenu visinu iz OSM katova, a na `/analiza` izmjerenu — i sjene bi se
   razlikovale a da nitko ne zna zašto. */
import { fetchBuildingsForScene, fetchInternalBuildingHeights } from '../../utils/buildingSources';
import { buildingFacades } from '../../utils/facades';
import FacadePlan from './FacadePlan';
import { buildSolarReportSnapshot } from '../../utils/solarReport';
import './SolarLayer.css';

const TIME_STEP_MIN = 10;
// Poznato ograničenje: 250 m je kraće od najdužih sjena (20 m zgrada pri Suncu
// na 5° baca ~229 m; zimi i preko 500 m). Zgrade izvan kruga ne ulaze u račun
// osunčanosti — HANDOFF §8. Povećati samo uzorus s Overpass opterećenjem.
const FETCH_RADIUS_M = 250;
const FETCH_RADIUS_METERS = FETCH_RADIUS_M;
const REFETCH_DIST_M = 120;

/* Datumi, ne nazivi godišnjih doba — interni alat gleda čovjek koji zna što
   znači 21.6. Dodan 5.11. jer između ravnodnevnice i zime nije bilo ničega, a
   jesenska ravnodnevnica (23.9.) daje gotovo istu sliku kao 21.3. — vidi
   obrazloženje u Report3DMap.js. */
const PRESETS = [
  { label: 'Sada', kind: 'now' },
  { label: '21.6', month: 6, day: 21 },
  { label: '21.3', month: 3, day: 21 },
  { label: '5.11', month: 11, day: 5 },
  { label: '21.12', month: 12, day: 21 },
];

function formatDoyLabel(year, doy) {
  const { month, day } = dayOfYearToDate(year, doy);
  return `${day}. ${MONTH_NAMES_HR[month - 1].slice(0, 3)}.`;
}

function verdictFor(sunnyHours) {
  if (sunnyHours < 2) return { text: 'vrlo slabo osunčano', tone: 'bad' };
  if (sunnyHours < 4) return { text: 'slabo osunčano', tone: 'bad' };
  if (sunnyHours < 6) return { text: 'umjereno osunčano', tone: 'mid' };
  if (sunnyHours < 8) return { text: 'dobro osunčano', tone: 'good' };
  return { text: 'odlično osunčano', tone: 'good' };
}

const DayStrip = ({ profile, nowMinutes }) => (
  <div className="sl-strip">
    {profile.map((s) => {
      const isNow = nowMinutes != null && Math.abs(s.minutes - nowMinutes) < 10;
      return (
        <div
          key={s.minutes}
          className={`sl-strip-seg sl-${s.state}${isNow ? ' sl-now' : ''}`}
          title={`${formatMinutesClock(s.minutes)} — ${s.state === 'sun' ? 'sunčano' : s.state === 'shade' ? 'u sjeni' : 'noć'}`}
        />
      );
    })}
    <div className="sl-strip-hours">
      {[6, 9, 12, 15, 18, 21].map((h) => (
        <span key={h} style={{ left: `${((h * 60 - 180) / (22 * 60 - 180)) * 100}%` }}>{h}h</span>
      ))}
    </div>
  </div>
);

const MonthlyBars = ({ monthly }) => {
  const max = Math.max(...monthly.map((m) => m.sunnyHours), 1);
  return (
    <div className="sl-monthly">
      {monthly.map((m) => (
        <div key={m.month} className="sl-monthly-col" title={`${MONTH_NAMES_HR[m.month - 1]}: ${m.sunnyHours.toFixed(1)} h sunca`}>
          <div className="sl-monthly-bar-wrap">
            <div className="sl-monthly-bar" style={{ height: `${(m.sunnyHours / max) * 100}%` }} />
          </div>
          <span className="sl-monthly-label">{m.month}</span>
        </div>
      ))}
    </div>
  );
};

const ExposureCard = ({
  selection, floor, setFloor,
  facades, facadeAz, setFacadeAz,
  exposure, computing, year, doy, nowMinutes,
  sun, onClose,
}) => {
  if (!selection) return null;
  const b = selection.building;
  const maxFloor = b ? Math.max(0, Math.min(40, (b.levels ?? Math.floor(b.height / 3)) - 1)) : 0;
  const sunnyHours = exposure ? (exposure.dayProfile.filter((s) => s.state === 'sun').length * 20) / 60 : null;
  const daylight = exposure ? exposure.dayProfile.filter((s) => s.state !== 'night').length * (20 / 60) : null;
  const avgMonthly = exposure ? exposure.monthly.reduce((acc, m) => acc + m.sunnyHours, 0) / 12 : null;
  const verdict = sunnyHours != null ? verdictFor(avgMonthly ?? sunnyHours) : null;

  return (
    <div className="sl-card sl-exposure">
      <button className="sl-close-x" onClick={onClose} title="Zatvori">✕</button>
      <div className="sl-card-title">{b ? `Zgrada OSM #${b.id}` : 'Točka na terenu'}</div>
      {b && (
        <div className="sl-exp-meta">
          {Math.round(b.height)} m{b.levels ? ` · ${b.levels} katova` : ''}{b.heightIsEstimated ? ' (procjena)' : ''}
        </div>
      )}
      {b && (
        <label className="sl-floor-row">
          Kat:
          <select value={floor} onChange={(e) => setFloor(Number(e.target.value))}>
            {Array.from({ length: maxFloor + 1 }, (_, i) => (
              <option key={i} value={i}>{i === 0 ? 'Prizemlje' : `${i}. kat`}</option>
            ))}
          </select>
        </label>
      )}
      {/* Strana zgrade.
          Bez ovoga svi stanovi u zgradi dobiju isti, najbolji rezultat, jer je
          vlastita zgrada isključena iz sjenčanja (`excludeId`) — što je točno
          za krov, a za stan nije. Kad je strana odabrana, mjeri se 1 m ispred
          tog pročelja i Sunce iza njega se broji kao sjena.

          Tlocrt je tu jer same kratice (S, JZ, I) ne kažu KOJA je to strana
          ove zgrade. Sa sjeverom gore i žutom zrakom Sunca odnos je vidljiv. */}
      {b && facades.length > 1 && (
        <div className="sl-facade-row">
          <div className="sl-facade-label">Strana stana — klikni zid ili gumb:</div>
          <div className="sl-facade-split">
            <FacadePlan
              ring={b.ring}
              lat={selection.point.lat}
              facades={facades}
              facadeAz={facadeAz}
              onPick={(az) => setFacadeAz(az === facadeAz ? null : az)}
              sunAzimuth={sun?.azimuth ?? null}
              sunUp={(sun?.elevation ?? -1) > 0}
            />
            <div className="sl-facade-chips">
              <button
                type="button"
                className={`sl-facade-chip${facadeAz == null ? ' sl-facade-on' : ''}`}
                onClick={() => setFacadeAz(null)}
                title="Cijela zgrada / krov — bez orijentacije"
              >
                Krov / cijela zgrada
              </button>
              {facades.map((f) => (
                <button
                  key={f.azimuth}
                  type="button"
                  className={`sl-facade-chip${facadeAz === f.azimuth ? ' sl-facade-on' : ''}`}
                  onClick={() => setFacadeAz(f.azimuth)}
                  title={`Pročelje gleda prema ${f.azimuth}° · ${f.lengthM} m · ${f.share}% opsega`}
                >
                  <span className="sl-facade-key">{f.short}</span>
                  <span className="sl-facade-name">{f.label}</span>
                  <span className="sl-facade-len">{f.lengthM} m</span>
                </button>
              ))}
            </div>
          </div>
          <div className="sl-facade-hint">
            {facadeAz == null
              ? 'Krov: gleda u nebo, vlastita zgrada ga ne zaklanja.'
              : (() => {
                  const f = facades.find((x) => x.azimuth === facadeAz);
                  if (!f) return '';
                  return `${f.label}: prozori gledaju prema ${f.azimuth}° (0° = sjever, 90° = istok, 180° = jug). Sunce iza ovog zida ne ulazi u stan.`;
                })()}
          </div>
        </div>
      )}
      {computing && <div className="sl-computing">Računam osunčanost…</div>}
      {!computing && exposure && (
        <>
          <div className="sl-exp-big">
            <span className="sl-exp-hours">{sunnyHours.toFixed(1)} h</span>
            <span className="sl-exp-sub">sunca / {daylight.toFixed(1)} h dana ({formatDoyLabel(year, doy)})</span>
          </div>
          <DayStrip profile={exposure.dayProfile} nowMinutes={nowMinutes} />
          <div className="sl-strip-legend">
            <span className="sl-dot sl-sun" /> sunčano
            <span className="sl-dot sl-shade" /> u sjeni
            <span className="sl-dot sl-night" /> noć
          </div>
          <div className="sl-card-subtitle">Po mjesecima (h sunca)</div>
          <MonthlyBars monthly={exposure.monthly} />
          <div className="sl-exp-meta">
            Prosjek: <b>{avgMonthly.toFixed(1)} h/dan</b> — {verdict.text}
          </div>
          <p className="sl-disclaimer">
            Procjena iz OSM visina okolnih zgrada (bez reljefa i vlastite zgrade).
            Obuhvat: {FETCH_RADIUS_METERS} m oko odabrane adrese (bez adrese: oko središta karte) — sjene duže od toga
            (nisko zimsko sunce) nisu u računu, pa osunčanost može biti viša nego u stvarnosti.
          </p>
          <p className="sl-disclaimer">
            Odabrana zgrada automatski ulazi u izvještaj — mjesečna osunčanost i
            usporedba svih strana. Zatvaranjem kartice sekcija izlazi iz njega.
          </p>
        </>
      )}
    </div>
  );
};

/**
 * Sloj "Sjene 3D i osunčanost" — samostalan: dohvaća OSM zgrade oko središta
 * karte, crta 3D zgrade + sjene + luk Sunca i prikazuje timeline (sat/datum).
 * Klik na zgradu bira je za procjenu osunčanosti (putem clickHandlerRef).
 */
const SolarLayer = ({ active, mapRef, clickHandlerRef, onSolarReportChange = null, focus = null }) => {
  const now = new Date();
  const year = now.getFullYear();
  const todayDoy = dateToDayOfYear(year, now.getMonth() + 1, now.getDate());

  const [anchor, setAnchor] = useState(null);
  const [buildings, setBuildings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const lastFetchRef = useRef(null);

  const [dateDoy, setDateDoy] = useState(todayDoy);
  const [timeMin, setTimeMin] = useState(Math.min(Math.max(now.getHours() * 60 + now.getMinutes(), 4 * 60), 22 * 60));
  const [playing, setPlaying] = useState(false);
  const [heatOn, setHeatOn] = useState(false);
  // Zgrade se mogu ugasiti: 3D blokovi zaklone podlogu, a sjene i toplinska
  // karta su često ono što se zapravo gleda.
  const [showBuildings, setShowBuildings] = useState(true);
  const [heatGeoJson, setHeatGeoJson] = useState(null);

  const [selection, setSelection] = useState(null);
  // null = cijela zgrada (kao dosad, npr. krov/dvorište); inače azimut fasade.
  const [facadeAz, setFacadeAz] = useState(null);
  const [floor, setFloor] = useState(1);
  const [exposure, setExposure] = useState(null);
  /** Izloženost SVIH pročelja — računa se samo za izvještaj, v. efekt niže. */
  const [facadeExposures, setFacadeExposures] = useState(null);
  const [computing, setComputing] = useState(false);

  /* Odabrana adresa, ako je ima. Dok postoji, scena je PRIBIJENA uz nju:
     zgrade se dohvaćaju oko adrese, a pomicanje karte ih ne seli. Prije je
     svaki `moveend` > 120 m (uključujući let karte na novu adresu) dohvaćao
     oko središta karte, pa su zgrade „bježale" za kamerom umjesto da stoje
     oko adrese koja se analizira. Bez adrese ponašanje je kao dosad. */
  const focusLat = Number(focus?.lat);
  const focusLon = Number(focus?.lon);
  const hasFocus = Number.isFinite(focusLat) && Number.isFinite(focusLon);
  const focusRef = useRef(null);
  focusRef.current = hasFocus ? { lat: focusLat, lon: focusLon } : null;

  /* Redni broj dohvata: odgovor za staru adresu koji stigne nakon nove ne
     smije prebrisati scenu (Overpass zna kasniti sekundama). */
  const fetchSeqRef = useRef(0);

  const maybeFetchBuildings = useCallback((lat, lon, force = false) => {
    if (!force && lastFetchRef.current) {
      const d = distanceMeters(lat, lon, lastFetchRef.current.lat, lastFetchRef.current.lon);
      if (d < REFETCH_DIST_M) return;
    }
    const seq = ++fetchSeqRef.current;
    const isCurrent = () => fetchSeqRef.current === seq;
    lastFetchRef.current = { lat, lon };
    setAnchor({ lat, lon });
    setLoading(true);
    setError(null);
    fetchBuildingsForScene({
      lat,
      lon,
      radiusM: FETCH_RADIUS_M,
      fetchFromDb: fetchInternalBuildingHeights,
    })
      .then(({ buildings: list }) => { if (isCurrent()) setBuildings(list); })
      .catch(() => {
        if (!isCurrent()) return;
        setBuildings([]);
        // Dovde se dolazi tek kad padnu OBA izvora — poruka to i kaže, umjesto
        // da krivi Overpass za nešto što je možda pao u našoj bazi.
        setError('Podaci o zgradama trenutno nisu dostupni — pokušaj za koji minut.');
      })
      .finally(() => { if (isCurrent()) setLoading(false); });
  }, []);

  /** Uključivanje: nagni kameru, dohvati zgrade; moveend > 120 m → ponovni dohvat.
   *  mapRef se popuni tek na map 'load', pa retry-dok ne postoji. */
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let retryTimer = null;
    let detach = null;

    const attach = () => {
      if (cancelled) return;
      const map = mapRef?.current;
      if (!map) {
        retryTimer = setTimeout(attach, 200);
        return;
      }
      const pinned = focusRef.current;
      if (pinned) {
        maybeFetchBuildings(pinned.lat, pinned.lon, true);
      } else {
        const center = map.getCenter();
        maybeFetchBuildings(center.lat, center.lng, true);
      }
      if (map.getPitch() < 30) {
        map.easeTo({ pitch: 52, bearing: map.getBearing() || -18, duration: 700 });
      }
      const onMoveEnd = () => {
        // Uz odabranu adresu scena stoji — pomicanje kamere je razgledavanje.
        if (focusRef.current) return;
        const c = map.getCenter();
        maybeFetchBuildings(c.lat, c.lng);
      };
      map.on('moveend', onMoveEnd);
      detach = () => {
        try {
          map.off('moveend', onMoveEnd);
          if (map.getPitch() > 5) map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
        } catch {
          /* map već uništena */
        }
      };
    };

    attach();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (detach) detach();
    };
  }, [active, mapRef, maybeFetchBuildings]);

  useEffect(() => {
    if (!active) {
      setBuildings([]);
      setSelection(null);
      setFacadeAz(null);
      setExposure(null);
      setHeatGeoJson(null);
      setPlaying(false);
      setHeatOn(false);
      setShowBuildings(true);
      /* `setFacadeExposures(null)` umjesto nekadašnjeg `setInReport(false)`:
         gašenjem sloja mora nestati i usporedba pročelja, inače bi ostala
         zamrznuta na prošloj zgradi i ušla u sljedeći izvještaj. */
      setFacadeExposures(null);
      lastFetchRef.current = null;
    }
  }, [active]);

  /* Nova adresa → odmah makni staru scenu i odabranu zgradu (njezina
     osunčanost opisuje drugu adresu i ne smije ući u izvještaj), pa dohvati
     oko nove. Ne čeka se kraj leta karte: zgrade se pojave na adresi, ne
     usput. Isti dohvat (`< 120 m`) se ne ponavlja. */
  useEffect(() => {
    if (!active || !hasFocus) return;
    const prev = lastFetchRef.current;
    if (prev && distanceMeters(focusLat, focusLon, prev.lat, prev.lon) < 1) return;
    setBuildings([]);
    setSelection(null);
    setFacadeAz(null);
    setExposure(null);
    setFacadeExposures(null);
    setHeatGeoJson(null);
    maybeFetchBuildings(focusLat, focusLon, true);
  }, [active, hasFocus, focusLat, focusLon, maybeFetchBuildings]);

  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      setTimeMin((t) => (t >= 22 * 60 ? 4 * 60 : t + TIME_STEP_MIN));
    }, 120);
    return () => clearInterval(id);
  }, [playing]);

  const { month, day } = useMemo(() => dayOfYearToDate(year, dateDoy), [year, dateDoy]);
  const date = useMemo(() => makeLocalDate(year, month, day, timeMin), [year, month, day, timeMin]);
  const sun = useMemo(
    () => (anchor ? sunPosition(date.getTime(), anchor.lat, anchor.lon) : { azimuth: 0, elevation: -1 }),
    [date, anchor]
  );
  const dayLen = useMemo(
    () => (anchor ? getDayLength(year, month, day, anchor.lat, anchor.lon) : { sunrise: null, sunset: null }),
    [year, month, day, anchor]
  );

  const shadowGeoJson = useMemo(() => {
    if (!active || !shadowVisible(sun.elevation) || !buildings.length || !anchor) {
      return { type: 'FeatureCollection', features: [] };
    }
    const off = shadowOffsetDeg(1, sun.elevation, sun.azimuth, anchor.lat);
    const features = [];
    buildings.forEach((b) => {
      // Minkowski suma footprinta i pomaka sjene — točno za L/U/T oblike
      // (dvorište se ne zatamnjuje ako zrak sunca prolazi kroz zarez).
      const polys = buildingShadowPolygons(
        b.ring,
        off.dLon * b.height,
        off.dLat * b.height
      );
      if (!polys) return;
      features.push({
        type: 'Feature',
        properties: { id: b.id },
        geometry: { type: 'MultiPolygon', coordinates: polys },
      });
    });
    return { type: 'FeatureCollection', features };
  }, [active, buildings, sun.elevation, sun.azimuth, anchor]);

  const buildingsGeoJson = useMemo(
    () => buildingsToGeoJson(buildings, selection?.building?.id ?? null),
    [buildings, selection]
  );

  /** Luk Sunčeve putanje po tlu za odabrani datum. */
  const sunArcGeoJson = useMemo(() => {
    if (!active || !anchor) return { type: 'FeatureCollection', features: [] };
    const coords = [];
    const dots = [];
    for (let m = 4 * 60; m <= 22 * 60; m += 20) {
      const d = makeLocalDate(year, month, day, m);
      const s = sunPosition(d.getTime(), anchor.lat, anchor.lon);
      if (s.elevation <= 1) continue;
      const azR = (s.azimuth * Math.PI) / 180;
      const { dLat, dLon } = metersToDeg(Math.sin(azR) * 380, Math.cos(azR) * 380, anchor.lat);
      const p = [anchor.lon + dLon, anchor.lat + dLat];
      coords.push(p);
      if (m % 60 === 0) dots.push(p);
    }
    const features = [];
    if (coords.length >= 2) {
      features.push({ type: 'Feature', properties: { kind: 'arc' }, geometry: { type: 'LineString', coordinates: coords } });
    }
    dots.forEach((p) => features.push({ type: 'Feature', properties: { kind: 'dot' }, geometry: { type: 'Point', coordinates: p } }));
    return { type: 'FeatureCollection', features };
  }, [active, year, month, day, anchor]);

  const sunMarkerGeoJson = useMemo(() => {
    if (!active || !anchor || sun.elevation <= 0) return { type: 'FeatureCollection', features: [] };
    const azR = (sun.azimuth * Math.PI) / 180;
    const { dLat, dLon } = metersToDeg(Math.sin(azR) * 380, Math.cos(azR) * 380, anchor.lat);
    const p = [anchor.lon + dLon, anchor.lat + dLat];
    return {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'ray' }, geometry: { type: 'LineString', coordinates: [[anchor.lon, anchor.lat], p] } },
        { type: 'Feature', properties: { kind: 'sun' }, geometry: { type: 'Point', coordinates: p } },
      ],
    };
  }, [active, sun.elevation, sun.azimuth, anchor]);

  const selectionGeoJson = useMemo(() => {
    if (!selection) return { type: 'FeatureCollection', features: [] };
    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [selection.point.lon, selection.point.lat] },
      }],
    };
  }, [selection]);

  /** Fasade odabrane zgrade — izvedene iz tlocrta, najduže prve. */
  const facades = useMemo(() => {
    if (!selection || selection.kind !== 'building') return [];
    return buildingFacades(selection.building.ring, selection.point.lat);
  }, [selection]);

  /** Pročelja odabrane zgrade na karti: zid + kratka strelica prema van.
   *  Bez ovoga korisnik vidi kraticu u kartici, ali ne i na koji se zid odnosi.
   *  Namjerno bez `symbol` sloja s tekstom — rasterske podloge (satelit) nemaju
   *  glyphs, pa bi natpisi tiho nestali. Slova nosi tlocrt u kartici. */
  const facadeGeoJson = useMemo(() => {
    if (!facades.length || !selection?.building) return { type: 'FeatureCollection', features: [] };
    const lat = selection.point.lat;
    const features = [];
    for (const f of facades) {
      const n = { x: Math.sin((f.azimuth * Math.PI) / 180), y: Math.cos((f.azimuth * Math.PI) / 180) };
      const along = { x: -n.y, y: n.x };
      const half = f.lengthM / 2;
      const a = metersToDeg(along.x * half, along.y * half, lat);
      const sel = facadeAz === f.azimuth;
      features.push({
        type: 'Feature',
        properties: { azimuth: f.azimuth, selected: sel },
        geometry: {
          type: 'LineString',
          coordinates: [
            [f.mid.lon - a.dLon, f.mid.lat - a.dLat],
            [f.mid.lon + a.dLon, f.mid.lat + a.dLat],
          ],
        },
      });
      const tip = metersToDeg(n.x * (sel ? 9 : 5), n.y * (sel ? 9 : 5), lat);
      features.push({
        type: 'Feature',
        properties: { azimuth: f.azimuth, selected: sel, kind: 'tick' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [f.mid.lon, f.mid.lat],
            [f.mid.lon + tip.dLon, f.mid.lat + tip.dLat],
          ],
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [facades, facadeAz, selection]);

  /** Osunčanost odabrane zgrade/točke (debounced). */
  useEffect(() => {
    if (!active || !selection || buildings.length === 0) {
      setExposure(null);
      return undefined;
    }
    let cancelled = false;
    setComputing(true);
    const t = setTimeout(() => {
      const pointH = selection.kind === 'building' ? floor * 3 + 1.5 : 0;
      const excludeId = selection.kind === 'building' ? selection.building.id : null;

      // Kad je odabrana fasada, mjerimo 1 m ispred TE strane i Sunce iza
      // pročelja brojimo kao sjenu. Bez toga svi stanovi u zgradi dijele istu,
      // najbolju izloženost — a kupca zanima upravo strana.
      const chosen = facadeAz == null ? null : facades.find((f) => f.azimuth === facadeAz);
      const samplePoint = chosen ? chosen.sample : selection.point;
      const orientation = chosen ? chosen.azimuth : null;

      const dayProfile = computeDayProfile(buildings, samplePoint, pointH, year, month, day, excludeId, 20, orientation);
      const monthly = computeMonthlyExposure(buildings, samplePoint, pointH, year, day, excludeId, orientation);
      if (!cancelled) {
        setExposure({ dayProfile, monthly });
        setComputing(false);
      }
    }, 30);
    return () => {
      cancelled = true;
      clearTimeout(t);
      setComputing(false);
    };
  }, [active, selection, floor, buildings, year, month, day, facadeAz, facades]);

  /**
   * Usporedba SVIH pročelja — za izvještaj, ne za ekran.
   *
   * ZAŠTO JE ODVOJENO OD GORNJEG EFEKTA
   * ───────────────────────────────────
   * Gornji efekt računa jedno pročelje i okida na svaki pomak klizača kata,
   * datuma i odabira fasade. Ovdje je posla N puta više (svako pročelje ima
   * vlastitu mjesečnu izloženost = 12 dnevnih profila), pa se računa SAMO kad
   * je sekcija uključena u izvještaj. Redovna uporaba karte to ne plaća.
   *
   * Ne ovisi o `facadeAz`: usporedba je ista bez obzira koje je pročelje
   * korisnik odabrao, pa klik po fasadama ne pokreće ponovni izračun.
   */
  useEffect(() => {
    if (!active || !selection || selection.kind !== 'building'
        || facades.length === 0 || buildings.length === 0) {
      setFacadeExposures(null);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      const pointH = floor * 3 + 1.5;
      const excludeId = selection.building.id;
      const out = facades.map((f) => ({
        facade: f,
        monthly: computeMonthlyExposure(
          buildings, f.sample, pointH, year, day, excludeId, f.azimuth
        ),
      }));
      if (!cancelled) setFacadeExposures(out);
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [active, selection, facades, buildings, floor, year, day]);

  /** Snimka za izvještaj.
   *  Jedan smjer: karta gura, Details čita. Kad je kvačica ugašena šalje se
   *  null, pa sekcija u izvještaju nestane umjesto da ostane zamrznuta na
   *  prošlom odabiru. */
  useEffect(() => {
    if (!onSolarReportChange) return;
    if (!active || !selection || !exposure) {
      onSolarReportChange(null);
      return;
    }
    const chosen = facadeAz == null ? null : facades.find((f) => f.azimuth === facadeAz);
    onSolarReportChange(
      buildSolarReportSnapshot({
        building: selection.building ?? null,
        point: chosen ? chosen.sample : selection.point,
        floor: selection.kind === 'building' ? floor : null,
        facade: chosen,
        exposure,
        facadeExposures,
        year,
        month,
        day,
        stepMin: 20,
        neighbourCount: Math.max(0, buildings.length - 1),
      })
    );
  }, [active, selection, exposure, facadeExposures, facadeAz, facades, floor, year, month, day, buildings.length, onSolarReportChange]);

  /** Toplinska karta tla (debounced). */
  useEffect(() => {
    if (!active || !heatOn || buildings.length === 0 || !anchor) {
      setHeatGeoJson(null);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      const extentM = 150;
      const gridN = 32;
      const cells = computeGroundHeatmap(buildings, anchor, extentM, year, month, day, gridN, 30);
      if (cancelled) return;
      const halfM = extentM / gridN / 2;
      const o = metersToDeg(halfM, halfM, anchor.lat);
      const features = cells.map((c) => ({
        type: 'Feature',
        properties: { norm: c.maxHours > 0 ? c.hours / c.maxHours : 0 },
        geometry: {
          type: 'Polygon',
          coordinates: [[[c.lon - o.dLon, c.lat - o.dLat], [c.lon + o.dLon, c.lat - o.dLat], [c.lon + o.dLon, c.lat + o.dLat], [c.lon - o.dLon, c.lat + o.dLat], [c.lon - o.dLon, c.lat - o.dLat]]],
        },
      }));
      setHeatGeoJson({ type: 'FeatureCollection', features });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [active, heatOn, buildings, anchor, year, month, day]);

  /** Klik handler koji AssetMap zove prvi u jedinstvenom click flow-u. */
  const handleSolarClick = useCallback((e) => {
    const map = mapRef?.current;
    if (!map || !buildings.length) return false;

    // Prvo pročelja: ako je korisnik ciljao zid odabrane zgrade, mijenjamo
    // samo stranu. Tanka linija se teško pogađa, pa se gleda kvadratić od 8 px.
    try {
      const pad = 8;
      const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
      const fh = map.queryRenderedFeatures(box, { layers: ['dd-solar-facade-line'] });
      if (fh.length) {
        const az = fh[0].properties?.azimuth;
        if (az != null) {
          setFacadeAz((cur) => (cur === az ? null : az));
          return true;
        }
      }
    } catch {
      /* sloj još nije na karti */
    }

    let b = null;
    try {
      const feats = map.queryRenderedFeatures(e.point, { layers: ['dd-solar-3d'] });
      if (feats.length) b = buildings.find((x) => x.id === feats[0].properties?.id) ?? null;
    } catch {
      /* sloj skriven ili još nije dodan */
    }
    // Kad su 3D zgrade ugašene queryRenderedFeatures ne vraća ništa, pa bi
    // odabir prestao raditi. Tlocrt i dalje znamo — tražimo ga geometrijski.
    if (!b) {
      const pt = [e.lngLat.lng, e.lngLat.lat];
      b = buildings.find((x) => pointInRing(pt, x.ring)) ?? null;
    }
    if (!b) return false;
    setSelection({ kind: 'building', building: b, point: { lat: e.lngLat.lat, lon: e.lngLat.lng } });
    // Nova zgrada = nove fasade; stari azimut na nju se ne odnosi.
    setFacadeAz(null);
    setFloor((f) => Math.min(f, Math.max(0, (b.levels ?? Math.floor(b.height / 3)) - 1)));
    return true;
  }, [buildings, mapRef]);

  useEffect(() => {
    if (!clickHandlerRef) return undefined;
    if (active) clickHandlerRef.current = handleSolarClick;
    else clickHandlerRef.current = null;
    return () => {
      if (clickHandlerRef) clickHandlerRef.current = null;
    };
  }, [active, handleSolarClick, clickHandlerRef]);

  const applyPreset = useCallback((p) => {
    if (p.kind === 'now') {
      const n = new Date();
      setDateDoy(dateToDayOfYear(year, n.getMonth() + 1, n.getDate()));
      setTimeMin(Math.min(Math.max(n.getHours() * 60 + n.getMinutes(), 4 * 60), 22 * 60));
      return;
    }
    setDateDoy(dateToDayOfYear(year, p.month, p.day));
  }, [year]);

  if (!active) return null;

  return (
    <>
      {heatGeoJson && (
        <Source id="dd-solar-heat" type="geojson" data={heatGeoJson}>
          <Layer
            id="dd-solar-heat-fill"
            type="fill"
            paint={{
              'fill-color': [
                'interpolate', ['linear'], ['get', 'norm'],
                0, '#475569',
                0.25, '#0891b2',
                0.5, '#eab308',
                0.75, '#f59e0b',
                1, '#f97316',
              ],
              'fill-opacity': 0.6,
            }}
          />
        </Source>
      )}
      <Source id="dd-solar-shadows" type="geojson" data={shadowGeoJson}>
        <Layer
          id="dd-solar-shadows-fill"
          type="fill"
          paint={{ 'fill-color': '#0b1220', 'fill-opacity': 0.3 }}
        />
      </Source>
      <Source id="dd-solar-buildings" type="geojson" data={buildingsGeoJson}>
        <Layer
          id="dd-solar-3d"
          type="fill-extrusion"
          layout={{ visibility: showBuildings ? 'visible' : 'none' }}
          paint={{
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.96,
            'fill-extrusion-color': [
              'case',
              ['==', ['get', 'selected'], true],
              '#f59e0b',
              ['interpolate', ['linear'], ['get', 'height'], 4, '#e2e8f0', 25, '#94a3b8', 80, '#64748b'],
            ],
          }}
        />
      </Source>
      <Source id="dd-solar-arc" type="geojson" data={sunArcGeoJson}>
        <Layer
          id="dd-solar-arc-line"
          type="line"
          filter={['==', ['get', 'kind'], 'arc']}
          paint={{ 'line-color': '#f59e0b', 'line-width': 1.5, 'line-dasharray': [2, 2], 'line-opacity': 0.65 }}
        />
        <Layer
          id="dd-solar-arc-dots"
          type="circle"
          filter={['==', ['get', 'kind'], 'dot']}
          paint={{ 'circle-radius': 3, 'circle-color': '#fbbf24', 'circle-opacity': 0.8 }}
        />
      </Source>
      <Source id="dd-solar-sun" type="geojson" data={sunMarkerGeoJson}>
        <Layer
          id="dd-solar-sun-ray"
          type="line"
          filter={['==', ['get', 'kind'], 'ray']}
          paint={{ 'line-color': '#f59e0b', 'line-width': 1.5, 'line-dasharray': [2, 2], 'line-opacity': 0.7 }}
        />
        <Layer
          id="dd-solar-sun-disc"
          type="circle"
          filter={['==', ['get', 'kind'], 'sun']}
          paint={{
            'circle-radius': 11,
            'circle-color': '#fde047',
            'circle-stroke-color': '#f59e0b',
            'circle-stroke-width': 2,
          }}
        />
      </Source>
      <Source id="dd-solar-facades" type="geojson" data={facadeGeoJson}>
        <Layer
          id="dd-solar-facade-line"
          type="line"
          filter={['!=', ['get', 'kind'], 'tick']}
          paint={{
            'line-color': ['case', ['==', ['get', 'selected'], true], '#f59e0b', '#1d4ed8'],
            'line-width': ['case', ['==', ['get', 'selected'], true], 7, 3],
            'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.95, 0.55],
          }}
        />
        <Layer
          id="dd-solar-facade-tick"
          type="line"
          filter={['==', ['get', 'kind'], 'tick']}
          paint={{
            'line-color': ['case', ['==', ['get', 'selected'], true], '#f59e0b', '#1d4ed8'],
            'line-width': ['case', ['==', ['get', 'selected'], true], 3, 1.5],
            'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.9, 0.4],
          }}
        />
      </Source>
      <Source id="dd-solar-sel" type="geojson" data={selectionGeoJson}>
        <Layer
          id="dd-solar-sel-point"
          type="circle"
          paint={{
            'circle-radius': 6,
            'circle-color': '#2563eb',
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2,
          }}
        />
      </Source>

      {/* Overlay paneli (isti DOM kontekst kao ControlPanel) */}
      {(loading || error) && (
        <div className={`sl-status${error ? ' sl-status-error' : ''}`}>
          {error || `Učitavam zgrade… (${buildings.length})`}
        </div>
      )}
      <ExposureCard
        selection={selection}
        floor={floor}
        setFloor={setFloor}
        facades={facades}
        facadeAz={facadeAz}
        setFacadeAz={setFacadeAz}
        exposure={exposure}
        computing={computing}
        year={year}
        doy={dateDoy}
        nowMinutes={timeMin}
        sun={sun}
        onClose={() => { setSelection(null); setFacadeAz(null); }}
      />
      <div className="sl-timeline">
        <div className="sl-tl-row">
          <button
            className={`sl-btn sl-play${playing ? ' sl-play-active' : ''}`}
            onClick={() => setPlaying((p) => !p)}
            title="Animiraj dan"
          >{playing ? '⏸' : '▶'}</button>
          <div className="sl-time-display">{formatMinutesClock(timeMin)}</div>
          <input
            className="sl-slider sl-slider-time"
            type="range"
            min={0}
            max={23 * 60 + 50}
            step={TIME_STEP_MIN}
            value={timeMin}
            onChange={(e) => setTimeMin(Number(e.target.value))}
          />
          <div className="sl-date-block">
            <div className="sl-date-label">{formatDoyLabel(year, dateDoy)}</div>
            <input
              className="sl-slider sl-slider-date"
              type="range"
              min={1}
              max={365}
              step={1}
              value={dateDoy}
              onChange={(e) => setDateDoy(Number(e.target.value))}
            />
          </div>
          <div className="sl-presets">
            <button
              className={`sl-chip${heatOn ? ' sl-chip-active' : ''}`}
              onClick={() => setHeatOn((v) => !v)}
              title="Toplinska karta osunčanosti tla za odabrani datum"
            >🔥 Tlo</button>
            <button
              className={`sl-chip${showBuildings ? ' sl-chip-active' : ''}`}
              onClick={() => setShowBuildings((v) => !v)}
              title="Prikaži ili sakrij 3D zgrade (sjene i toplinska karta ostaju)"
            >🏢 Zgrade</button>
            {PRESETS.map((p) => (
              <button key={p.label} className="sl-chip" onClick={() => applyPreset(p)}>{p.label}</button>
            ))}
          </div>
        </div>
        <div className="sl-tl-sub">
          {sun.elevation > 0
            ? `☀ ${sun.elevation.toFixed(1)}° / az ${sun.azimuth.toFixed(0)}° · ${formatMinutesClock(dayLen.sunrise)}–${formatMinutesClock(dayLen.sunset)} · ${buildings.length} zgrada · klikni zgradu za osunčanost`
            : `🌙 noć · ${formatMinutesClock(dayLen.sunrise)}–${formatMinutesClock(dayLen.sunset)} · ${buildings.length} zgrada · klikni zgradu za osunčanost`}
        </div>
      </div>
    </>
  );
};

export default SolarLayer;
