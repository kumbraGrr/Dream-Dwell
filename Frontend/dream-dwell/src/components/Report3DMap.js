import React, { useEffect, useMemo, useState, useCallback } from 'react';
import Map, { Source, Layer } from 'react-map-gl/maplibre';
import maplibre from 'maplibre-gl';
import {
  sunPosition,
  makeZonedDateMs,
  buildingShadowPolygons,
  shadowOffsetDeg,
  shadowVisible,
  metersToDeg,
  getDayLength,
  formatMinutesClock,
  dayOfYearToDate,
  dateToDayOfYear,
  MONTH_NAMES_HR,
} from '../utils/solarMath';
import { sceneToBuildings, radiusRingGeoJson, sceneSource } from '../utils/reportScene';
/* Isti izvod fasada koji koristi i ploča osunčanosti — da istaknuta strana na
   zgradi bude DOSLOVNO ona koju je kupac odabrao, a ne druga ploha koja slučajno
   gleda u sličnom smjeru. */
import { buildingFacades } from '../utils/facades';
import './Report3DMap.css';
/* 3D teren ispod zgrada — samo PRIKAZ (v. napomenu ispod karte). */
import MapTerrain3D from './map/MapTerrain3D';
import { hasTerrainSource } from '../config/terrainConfig';

/**
 * 3D prikaz okoline sa sjenama, u podijeljenom izvještaju.
 *
 * ŠTO JE OVDJE DRUKČIJE NEGO NA KARTI
 * ───────────────────────────────────
 * SolarLayer radi nad živim podacima: dohvaća zgrade iz Overpassa i mijenja se
 * dok korisnik pomiče kartu. Ovdje se ne dohvaća ništa. Zgrade su zamrznute u
 * snimci (`snapshot.scene`), pa link izgleda isto i kad je Overpass mrtav.
 *
 * KAMERA JE ZAKLJUČANA NA LOKACIJU
 * ────────────────────────────────
 * Čitatelj smije obići zgradu i nagnuti pogled, ali ne i odlutati. Razlog nije
 * estetika: zamrznuta scena pokriva samo krug oko lokacije, pa bi pomicanje
 * odvelo na prazninu koja izgleda kao kvar. Pomicanje je zato SLOBODNO ali
 * OMEĐENO: `maxBounds` na dvostrukom radijusu scene drži kupca nad podacima, a
 * pojas za spašavanje ako neki gest ipak prođe.
 *
 * VRIJEME JE U ZONI LOKACIJE
 * ──────────────────────────
 * Ne u zoni čitatelja. Link otvoren u Londonu inače bi pokazao zagrebačke
 * sjene pomaknute za sat vremena — oko 15° po azimutu Sunca.
 */

const STEP_MIN = 10;

/** Nagib i visina zumiranja pri kojima se blok zgrade dobro vidi. */
const DEFAULT_VIEW = { zoom: 16.6, pitch: 55, bearing: -20 };

/*
 * ZAŠTO JESEN NIJE NA RAVNODNEVNICI (23.9.)
 * ─────────────────────────────────────────
 * Jer bi tada bila neupotrebljiva kao zaseban gumb. Dvije ravnodnevnice imaju
 * praktički istu geometriju Sunca: u Zagrebu podne 21.3. daje visinu 42.9°, a
 * 23.9. daje 43.9°. Razlika od jednog stupnja se na sjenama ne vidi, pa bi
 * korisnik kliknuo „Jesen", dobio istu sliku kao za „Proljeće" i zaključio da
 * je prikaz pokvaren.
 *
 * Zato je Jesen na sredini godišnjeg doba, na pola puta između ravnodnevnice i
 * zimskog solsticija. Ondje je Sunce na ~25°, između 43° ravnodnevnice i 19°
 * zime — četiri gumba tako daju četiri stvarno različite slike.
 */
const PRESETS = [
  { label: 'Ljeto', month: 6, day: 21, minutes: 12 * 60 },
  { label: 'Jesen', month: 11, day: 5, minutes: 12 * 60 },
  { label: 'Zima', month: 12, day: 21, minutes: 12 * 60 },
  { label: 'Proljeće', month: 3, day: 21, minutes: 12 * 60 },
];

/**
 * Ista podloga kao ostale dvije karte u izvještaju.
 *
 * Prva verzija je gradila vlastiti stil nad `tile.openstreetmap.org`. To je
 * bila dvostruka greška: jedino mjesto u aplikaciji koje gađa taj poslužitelj,
 * a OSMF politika korištenja izričito ne dopušta da proizvod vuče pločice
 * odande. Ostatak aplikacije koristi CARTO, pa i ovo koristi.
 *
 * Positron je blijed, što ovdje odgovara — sjene i 3D blokovi su sadržaj,
 * podloga je samo orijentir.
 */
const BASE_STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

const Report3DMap = ({
  scene,
  title = 'Okolina u 3D — sjene susjednih zgrada',
  /** Azimut fasade odabrane u ploči osunčanosti; `null` = cijela zgrada. */
  highlightFacadeAz = null,
  /** Poziva se s mjesecom (1–12) odabranog dana — v. efekt ispod `month`. */
  onMonthChange = null,
}) => {
  const buildings = useMemo(() => sceneToBuildings(scene), [scene]);
  const anchor = scene?.anchor ?? null;

  const today = useMemo(() => new Date(), []);
  const year = today.getFullYear();

  const [doy, setDoy] = useState(() => dateToDayOfYear(year, 6, 21));
  const [minutes, setMinutes] = useState(12 * 60);
  /* Uputa nestane nakon prvog povlačenja i više se ne vraća. Prva verzija ju
     je vraćala tajmerom, što je jedini asinkroni dio komponente — i jedini
     izvor act() upozorenja u testu. Uputa koja se vraća onome tko je već
     shvatio ionako samo smeta. */
  const [interacted, setInteracted] = useState(false);

  const { month, day } = useMemo(() => dayOfYearToDate(year, doy), [year, doy]);

  /* Mjesec odabranog dana ide roditelju, da ploča osunčanosti ispod pokaže sate
     za isto doba godine. Bez toga Ljeto/Zima mijenjaju sjene, a brojka odmah
     ispod ostaje ista i čita se kao kvar. Javlja se MJESEC, ne dan: ploča
     računa po mjesecima, a klizač dana bi inače budio roditelja na svaki korak. */
  useEffect(() => {
    if (typeof onMonthChange === 'function') onMonthChange(month);
  }, [month, onMonthChange]);

  const sun = useMemo(() => {
    if (!anchor) return { azimuth: 0, elevation: -5 };
    const ms = makeZonedDateMs(year, month, day, minutes, scene?.timeZone ?? null);
    return sunPosition(ms, anchor.lat, anchor.lon);
  }, [anchor, year, month, day, minutes, scene]);

  const dayLen = useMemo(
    () => (anchor ? getDayLength(year, month, day, anchor.lat, anchor.lon) : { sunrise: null, sunset: null }),
    [anchor, year, month, day]
  );

  const buildingsGeoJson = useMemo(() => ({
    type: 'FeatureCollection',
    features: buildings.map((b) => ({
      type: 'Feature',
      properties: { height: b.height, subject: b.isSubject ? 1 : 0 },
      geometry: { type: 'Polygon', coordinates: [b.ring] },
    })),
  }), [buildings]);

  const shadowGeoJson = useMemo(() => {
    if (!anchor || !shadowVisible(sun.elevation) || buildings.length === 0) {
      return { type: 'FeatureCollection', features: [] };
    }
    // Pomak za 1 m visine pa skaliran po zgradi — isti račun kao na karti.
    const off = shadowOffsetDeg(1, sun.elevation, sun.azimuth, anchor.lat);
    const features = [];
    for (const b of buildings) {
      /* Minkowski suma, NE konveksni omotač.
         Prva verzija je zvala `buildingShadowRing`, koji zalije unutrašnjost
         L, U i T tlocrta: dvorište bi bilo prikazano kao zasjenjeno i kad
         sunčeva zraka prolazi kroz zarez. AGENTS.md to izričito zabranjuje, a
         `SolarLayer` na karti već koristi ispravnu funkciju — dvije karte
         istog grada crtale bi različite sjene. */
      const polys = buildingShadowPolygons(
        b.ring,
        off.dLon * b.height,
        off.dLat * b.height
      );
      if (!polys) continue;
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'MultiPolygon', coordinates: polys },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [buildings, anchor, sun.elevation, sun.azimuth]);

  /** Granice kretanja: dvostruki radijus scene.
   *
   *  Ranije je uz ovo stajalo i `dragPan={false}` plus `onMove` koji je kameru
   *  vraćao na sidro — dakle pomicanje je bilo dvostruko zabranjeno i scena se
   *  nije dala razgledati. Sada gest radi, a granica ga zaustavi na rubu
   *  zamrznute scene umjesto da odluta na praznu podlogu. */
  const maxBounds = useMemo(() => {
    if (!anchor) return undefined;
    const r = (scene?.radiusM ?? 250) * 2;
    const dLat = r / 111132;
    const dLon = r / (111132 * Math.cos(anchor.lat * Math.PI / 180));
    return [
      [anchor.lon - dLon, anchor.lat - dLat],
      [anchor.lon + dLon, anchor.lat + dLat],
    ];
  }, [anchor, scene]);

  const radiusGeoJson = useMemo(
    () => radiusRingGeoJson(anchor, scene?.radiusM ?? 0),
    [anchor, scene]
  );

  /** Zraka prema Suncu — pokazuje odakle svjetlo dolazi u odabranom trenutku. */
  const sunRayGeoJson = useMemo(() => {
    if (!anchor || sun.elevation <= 0) return { type: 'FeatureCollection', features: [] };
    const azR = (sun.azimuth * Math.PI) / 180;
    const reach = (scene?.radiusM ?? 200) * 1.15;
    const { dLat, dLon } = metersToDeg(Math.sin(azR) * reach, Math.cos(azR) * reach, anchor.lat);
    const tip = [anchor.lon + dLon, anchor.lat + dLat];
    return {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'ray' }, geometry: { type: 'LineString', coordinates: [[anchor.lon, anchor.lat], tip] } },
        { type: 'Feature', properties: { kind: 'sun' }, geometry: { type: 'Point', coordinates: tip } },
      ],
    };
  }, [anchor, sun.azimuth, sun.elevation, scene]);

  /**
   * Odabrana strana, iscrtana NA zgradi.
   *
   * Kupac dolje bira „J" ili „SZ" i dobiva broj sati sunca — ali bez oznake na
   * zgradi ne zna KOJU plohu je odabrao. Kod nepravilnog tlocrta to je razlika
   * između dvorišta i ulice.
   *
   * Traži se fasada s TOČNO tim azimutom (isti izvod, ista lista), pa je oznaka
   * ista ploha koja ulazi u račun. Uspoređivanje po strani svijeta umjesto po
   * azimutu istaknulo bi bilo koju od dvije plohe u istom sektoru.
   */
  const highlightGeoJson = useMemo(() => {
    const empty = { type: 'FeatureCollection', features: [] };
    if (highlightFacadeAz == null || !anchor) return empty;
    const subject = buildings.find((b) => b.isSubject) ?? null;
    if (!subject) return empty;

    const match = buildingFacades(subject.ring, anchor.lat)
      .find((f) => Math.abs(f.azimuth - highlightFacadeAz) < 0.05);
    if (!match) return empty;

    /* Ista orijentacija zna biti razdvojena po tlocrtu (dvorište, U-oblik), pa
       se ističu SVI njezini zidovi. Istaknuti samo jedan značilo bi pokazati
       pola onoga za što je brojka sunca izračunata. */
    const segments = (match.segments ?? [match.points])
      .filter((seg) => Array.isArray(seg) && seg.length >= 2);
    if (segments.length === 0) return empty;

    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { label: match.short },
        geometry: { type: 'MultiLineString', coordinates: segments },
      }],
    };
  }, [highlightFacadeAz, buildings, anchor]);

  const applyPreset = useCallback((p) => {
    setDoy(dateToDayOfYear(year, p.month, p.day));
    setMinutes(p.minutes);
  }, [year]);


  if (!scene || buildings.length === 0 || !anchor) return null;

  const night = sun.elevation <= 0;

  return (
    <div className="r3d">
      <div className="r3d-head">
        <span className="r3d-title">{title}</span>
        <span className="r3d-sub">
          {buildings.length} zgrada u krugu {scene.radiusM} m
          {scene.omitted > 0 ? ` (+${scene.omitted} udaljenijih izostavljeno)` : ''}
        </span>
      </div>

      <div className="r3d-canvas">
        <Map
          mapLib={maplibre}
          initialViewState={{
            longitude: anchor.lon,
            latitude: anchor.lat,
            ...DEFAULT_VIEW,
          }}
          mapStyle={BASE_STYLE_URL}
          style={{ width: '100%', height: '100%' }}
          onDragStart={() => setInteracted(true)}
          /* Zaključana kamera: okretanje i nagib da, lutanje ne. */
          dragPan
          keyboard
          touchZoomRotate
          dragRotate
          minZoom={15.2}
          maxZoom={18.5}
          maxPitch={75}
          maxBounds={maxBounds}
          attributionControl={{ compact: true }}
          cursor="grab"
        >
          {/* Reljef pod scenom. Zgrade (fill-extrusion) i sjene (fill) maplibre
              sam položi na teren; izračun sjena ostaje za ravno tlo. */}
          <MapTerrain3D />

          <Source id="r3d-radius" type="geojson" data={radiusGeoJson}>
            <Layer
              id="r3d-radius-line"
              type="line"
              paint={{ 'line-color': '#2563eb', 'line-width': 1.6, 'line-dasharray': [3, 3], 'line-opacity': 0.55 }}
            />
          </Source>

          <Source id="r3d-shadows" type="geojson" data={shadowGeoJson}>
            <Layer id="r3d-shadows-fill" type="fill" paint={{ 'fill-color': '#0b1220', 'fill-opacity': 0.28 }} />
          </Source>

          <Source id="r3d-buildings" type="geojson" data={buildingsGeoJson}>
            <Layer
              id="r3d-buildings-3d"
              type="fill-extrusion"
              paint={{
                'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': 0,
                'fill-extrusion-opacity': 0.95,
                'fill-extrusion-color': [
                  'case',
                  ['==', ['get', 'subject'], 1],
                  '#f59e0b',
                  ['interpolate', ['linear'], ['get', 'height'], 4, '#e2e8f0', 25, '#9aa8bb', 80, '#64748b'],
                ],
              }}
            />
          </Source>

          <Source id="r3d-sun" type="geojson" data={sunRayGeoJson}>
            <Layer
              id="r3d-sun-ray"
              type="line"
              filter={['==', ['get', 'kind'], 'ray']}
              paint={{ 'line-color': '#f59e0b', 'line-width': 1.5, 'line-dasharray': [2, 2], 'line-opacity': 0.7 }}
            />
            <Layer
              id="r3d-sun-disc"
              type="circle"
              filter={['==', ['get', 'kind'], 'sun']}
              paint={{ 'circle-radius': 9, 'circle-color': '#fde047', 'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2 }}
            />
          </Source>

          {/* Istaknuta strana ide POSLJEDNJA, dakle iznad zgrada — inače je
              proguta ekstruzija vlastite zgrade i oznaka se ne vidi. Dvije
              linije: široka prigušena podloga i tanka jaka crta, da se vidi i
              na svijetloj i na tamnoj podlozi. */}
          {highlightGeoJson.features.length > 0 && (
            <Source id="r3d-facade" type="geojson" data={highlightGeoJson}>
              <Layer
                id="r3d-facade-glow"
                type="line"
                layout={{ 'line-cap': 'round' }}
                paint={{ 'line-color': '#f59e0b', 'line-width': 12, 'line-opacity': 0.35 }}
              />
              <Layer
                id="r3d-facade-line"
                type="line"
                layout={{ 'line-cap': 'round' }}
                paint={{ 'line-color': '#b45309', 'line-width': 4, 'line-opacity': 0.95 }}
              />
            </Source>
          )}
        </Map>

        {!interacted && <div className="r3d-hint">Povuci za okretanje oko zgrade · Ctrl + povuci za nagib</div>}
      </div>

      <div className="r3d-controls">
        <div className="r3d-row">
          <span className="r3d-clock">{formatMinutesClock(minutes)}</span>
          <input
            className="r3d-slider"
            type="range"
            min={0}
            max={23 * 60 + 50}
            step={STEP_MIN}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            aria-label="Doba dana"
          />
        </div>
        <div className="r3d-row">
          <span className="r3d-date">
            {dayOfYearToDate(year, doy).day}. {MONTH_NAMES_HR[month - 1]}
          </span>
          <input
            className="r3d-slider"
            type="range"
            min={1}
            max={365}
            step={1}
            value={doy}
            onChange={(e) => setDoy(Number(e.target.value))}
            aria-label="Dan u godini"
          />
        </div>
        <div className="r3d-row r3d-presets">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" className="r3d-chip" onClick={() => applyPreset(p)}>
              {p.label}
            </button>
          ))}
          <span className="r3d-readout">
            {night
              ? `🌙 noć · izlazak ${formatMinutesClock(dayLen.sunrise)}, zalazak ${formatMinutesClock(dayLen.sunset)}`
              : `☀ visina ${sun.elevation.toFixed(0)}° · azimut ${sun.azimuth.toFixed(0)}° · dan ${formatMinutesClock(dayLen.sunrise)}–${formatMinutesClock(dayLen.sunset)}`}
          </span>
        </div>
      </div>

      {/* PORIJEKLO VISINA SE NE SMIJE PREŠUTJETI NI POGAĐATI.
          Prije je ovdje bezuvjetno pisalo „(OpenStreetMap)". Čim izvor postane
          promjenjiv, ta je rečenica neistinita u dijelu slučajeva — a stoji u
          dokumentu koji je netko platio. Razlika nije kozmetička: izmjerena
          visina i visina procijenjena iz broja katova (ili zadanih 10 m kad ni
          katova nema) nose različitu težinu kad se gleda hoće li stan imati
          sunca u prosincu. */}
      <p className="r3d-note">
        {sceneSource(scene) === 'dgu'
          ? 'Visine su izmjerene zračnim snimanjem (DGU). '
          : 'Visine su iz OpenStreetMapa; gdje ih nema, procijenjene su iz broja katova. '}
        Zgrade i visine zamrznute su u trenutku izrade izvještaja, pa prikaz ostaje
        isti i kasnije. Vrijeme je u zoni lokacije{scene.timeZone ? ` (${scene.timeZone})` : ''}.
        {hasTerrainSource()
          ? 'Reljef je prikazan iz digitalnog modela visina, ali sjene su geometrijske — izračunate za ravno tlo, bez vegetacije i istaka na pročelju.'
          : 'Sjene su geometrijske — bez reljefa, vegetacije i istaka na pročelju.'}
      </p>
    </div>
  );
};

export default Report3DMap;
