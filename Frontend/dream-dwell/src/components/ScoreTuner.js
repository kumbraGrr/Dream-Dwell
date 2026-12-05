import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
/* `MapGL`, ne `Map`: komponenta sjenča globalni JS `Map` koji se ovdje rabi za
   per-pin `AbortController` evidenciju (`new Map()`). */
import MapGL, { Marker, NavigationControl } from 'react-map-gl/maplibre';
import API_BASE_URL from '../config/api';
import { apiAuthHeaders } from '../utils/apiAuth';
/* Podloge iz ISTOG popisa koji hrani ostale karte — vlastita kopija ovdje
   značila bi da satelit na dvije karte pokazuje dvije godine snimke. */
import { BASEMAP_OPTIONS } from './map/MapConstants';
/* Ray-casting za „je li točka u prstenu" već postoji i izvezen je baš zbog
   po-poligonske zastavice. Vlastita kopija ovdje značila bi da tuner i karta
   drukčije odgovaraju na isto pitanje. */
import { pointInRing } from '../utils/relevantPolygons';
import { getEffectiveScoringConfig } from '../config/scoringConfig';
import ConfigurationManagerService from '../services/ConfigurationManagerService';
import { formatScore } from './report/scoreScale';
import './ScoreTuner.css';

/**
 * Ekran za UGAĐANJE ocjene (zadaća „ekran za ugađanje ocjene — slajderi + karta").
 *
 * ZAŠTO POSTOJI: ugađanje je bilo slijepo — težina se mijenjala u modalu, pa se
 * išlo na kartu, ručno pokretala analiza i čekalo 6–7 mrežnih poziva, sve za
 * jednu brojku. Ondje se NIJE vidjelo jedino važno: je li se POREDAK lokacija
 * popravio ili se sve samo pomaknulo.
 *
 * UGOVORI:
 *  • NACRT, pa „Primijeni" — u bazu se piše tek na izričit klik. Do tada ništa
 *    ne mijenja ništa ni za koga osim za ovaj ekran (iznimka od „ocjenjuje se
 *    nad svime", opravdana upravo nacrtom).
 *  • POI-ji se dohvaćaju JEDNOM po prikvačenoj lokaciji — pomak klizača
 *    mijenja kako se boduju, ne koje su sadržaji u blizini.
 *  • IZVOR je uvijek 'api' — hex je precomputed i ne reagira na težine
 *    (ScoreResults to i piše korisniku).
 *  • „Primijeni" šalje CIJELI objekt kategorije (backend preslikava polje po
 *    polje: izostavljeno polje = obrisano polje) — uključivo `id` i
 *    `userFriendlyName`, jer njihovo izostavljanje briše kupčev hrvatski naziv.
 */

const DEBOUNCE_MS = 250;
const FLOOR_HEIGHT_M = 3;

/** Definicije klizača — redoslijed, raspon i rečenica „što znači". */
const SLIDERS = [
  { field: 'totalScoreWeight', label: 'Težina', min: 0, max: 10, step: 0.5,
    hint: 'Koliko kategorija vrijedi u ukupnoj ocjeni' },
  { field: 'distanceDecayFactorKm', label: 'Doseg', min: 0.1, max: 3, step: 0.1,
    hint: 'Na toj udaljenosti sadržaj vrijedi ~37 % (exp(-d/L))' },
  { field: 'topNPois', label: 'Broj najbližih', min: 1, max: 15, step: 1,
    hint: 'Koliko se najbližih sadržaja uopće broji' },
  { field: 'referenceAccessibilityA', label: 'Strmina', min: 0.5, max: 8, step: 0.1,
    hint: 'Manje = stroža ocjena za slabu dostupnost' },
  { field: 'noPresentWeight', label: 'Kazna za odsutnost', min: 0, max: 1.5, step: 0.1,
    hint: '0 → ocjena ≈4,6; 1 → ≈2,4; 1,5 → ≈1,3' },
  { field: 'negativeImpactMaxDistanceKm', label: 'Gornja granica dometa', min: 0, max: 3, step: 0.05,
    hint: '⚠ Unatoč nazivu vrijedi za SVE kategorije, ne samo rizične' },
];

/** Preslikavanje drafta u polja koja CategoryTuning na backendu čita. */
const TUNING_FIELDS = [
  'totalScoreWeight',
  'distanceDecayFactorKm',
  'topNPois',
  'referenceAccessibilityA',
  'noPresentWeight',
  'negativeImpactMaxDistanceKm',
  'penalizeAbsence',
];

const num = (v, fallback = null) => {
  if (v === '' || v == null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Boje prikvačenih lokacija — ista boja na karti i na kartici.
 *
 * Prije su svi pinovi bili isti tamni oblik, pa se na karti nije vidjelo koji je
 * koji; kartica je govorila „Lokacija 3", a na karti su bile tri identične kapi.
 * Broj i boja zajedno rješavaju to i kad su pinovi blizu jedan drugome.
 *
 * Osam boja jer se realno uspoređuje nekoliko lokacija; deveta se vrti ispočetka.
 */
const PIN_COLORS = [
  '#2a78d6', '#eb6834', '#1baf7a', '#eda100',
  '#e87ba4', '#6250d6', '#e34948', '#008300',
];

const pinColor = (index) => PIN_COLORS[index % PIN_COLORS.length];

/**
 * Križić s BIJELOM aureolom, kao data-URI.
 *
 * Zadani `crosshair` je tanka crna linija: na svijetloj podlozi se jedva vidi, a
 * na tamnoj nestane posve. Vlasnik je to i prijavio („miš je bijel, ne vidim
 * gdje klikam"). Ovaj ima bijeli obrub ispod tamne linije, pa se vidi na obje.
 * Točka pogotka je sredina (12 12), inače klik ne pada gdje se cilja.
 */
const CROSSHAIR = "url(\"data:image/svg+xml;utf8,"
  + "%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E"
  + "%3Cg stroke='%23fff' stroke-width='4' stroke-linecap='round'%3E"
  + "%3Cpath d='M12 3v6M12 15v6M3 12h6M15 12h6'/%3E%3C/g%3E"
  + "%3Cg stroke='%230f172a' stroke-width='1.6' stroke-linecap='round'%3E"
  + "%3Cpath d='M12 3v6M12 15v6M3 12h6M15 12h6'/%3E%3C/g%3E"
  + "%3C/svg%3E\") 12 12, crosshair";

const ScoreTuner = () => {
  const service = useMemo(() => new ConfigurationManagerService(), []);

  const [categories, setCategories] = useState([]);
  const [categoriesError, setCategoriesError] = useState(null);

  /** Prikačene lokacije: { id, lat, lon, label, baseScore, tunedScore, cats, state }. */
  const [pins, setPins] = useState([]);

  /* Zadana podloga je TAMNA, a ne „streets".
     „Streets" je u ovom projektu Positron — najblijedi stil koji postoji. Na
     bijeloj kartici Managera izgleda kao prazna ploha (vlasnik: „mapa je
     bijela"), a tamni pinovi se na njoj gube. Tamna podloga daje kontrast i
     pinovima i križiću. Ostale podloge ostaju u prekidaču. */
  /* Razrada se otvara po lokaciji, ne za sve odjednom: tri otvorene razrade od
     po 20 redaka su opet zid brojki kroz koji se ne vidi. */
  const [openBreakdown, setOpenBreakdown] = useState(null);

  const [basemap, setBasemap] = useState('dark');
  const basemapStyle = useMemo(
    () => (BASEMAP_OPTIONS.find((b) => b.value === basemap) || BASEMAP_OPTIONS[0]).url,
    [basemap]
  );
  const nextPinId = useRef(1);
  const abortMap = useRef(new Map());

  /** Nacrt ugađanja: { [catId]: { field: value } } — SAMO dirana polja. */
  const [drafts, setDrafts] = useState({});
  /** Koja su polja dirana: { [catId]: { field: true } }. */
  const [touched, setTouched] = useState({});
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [error, setError] = useState(null);

  const scoringCfgRef = useRef({ source: 'api' });

  // ── Kategorije iz baze ───────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/category`, {
          headers: { Accept: 'application/json', ...apiAuthHeaders() },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled && Array.isArray(data)) setCategories(data);
      } catch (e) {
        if (!cancelled) setCategoriesError(e.message);
      }
    })();
    (async () => {
      try {
        scoringCfgRef.current = await getEffectiveScoringConfig();
      } catch {
        scoringCfgRef.current = { source: 'api' };
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Izračun ──────────────────────────────────────────────────────────────

  /** Zadatak B (mjerenje): uz prikvačenu lokaciju sa slabim ocjenama (rijetke
   *  kategorije, malo sadržaja) brojke se ponašaju SUPROTNO intuiciji — kazna
   *  za odsutnost tada može DIZATI total jer je prosjek ionako u podu. Zato uz
   *  prikvačenu lokaciju piše i broj sadržaja: na gusto izgrađenoj adresi
   *  klizači rade „kao u dokumentaciji", na rijetkoj suprotno — i to nije kvar. */
  /* Broj sadržaja dolazi iz ODGOVORA, ne iz zasebnog dohvata: jedina brojka
     koja išta znači je ona koju je izračun doista vidio. */
  const poisCount = (pin) => (pin.cats || [])
    .reduce((sum, c) => sum + (c.count ?? 0), 0);

  /* Dijagnostika ulaza, uz svaku prikvačenu lokaciju.
     Kad se ocjena ovdje i ona u analizi ne poklapaju, pitanje je uvijek isto —
     je li razlika u MODELU ili u ULAZU. Bez ovih brojki se na to odgovara
     nagađanjem; sesija 6. 9. 2026. potrošena je upravo na to. Zato ekran sam
     kaže koliko je grupa i sadržaja poslao i kojim modelom je računao. */
  const inputSummary = (pin) => {
    const cats = pin.cats || [];
    return {
      kategorija: cats.length,
      sadrzaja: poisCount(pin),
      ocijenjeno: cats.filter((c) => c.includeInTotals !== false).length,
    };
  };

  /* ⚠ ULAZ GRADI SERVER, ne ovaj ekran.
     Dok je tuner sam slagao POI grupe, ista adresa davala je različitu ocjenu
     ovdje, na `/map` i na `/analiza` — jer je svaki ekran imao vlastita pravila
     filtriranja i sadržavanja zona (v. `NALAZ-cetiri-ocjene.md`).
     `POST /api/Score/for-location` sastavlja ulaz istim kodom koji hrani
     kupčevu ocjenu, pa razilaženje nema odakle nastati. */
  const calculateFor = useCallback(async (pin, overrides, signal) => {
    return service.scoreForLocation(
      {
        lat: pin.lat,
        lon: pin.lon,
        // Klik po karti nema odabranu zgradu; tlocrt ostaje za buduće
        // prikvačivanje preko tražilice, gdje zgrada postoji.
        buildingGeometry: pin.buildingGeometry ?? null,
        ...(overrides && Object.keys(overrides).length > 0
          ? { categoryOverrides: overrides }
          : {}),
      },
      { signal }
    );
  }, [service]);

  /** Overrides iz nacrta — SAMO dirana polja; null znači „uzmi iz baze". */
  const buildOverrides = useCallback(() => {
    const overrides = {};
    Object.entries(drafts).forEach(([catId, fields]) => {
      const t = touched[catId] || {};
      const entries = Object.keys(t)
        .filter((f) => t[f])
        .filter((f) => TUNING_FIELDS.includes(f))
        .map((f) => [f, fields[f]]);
      if (entries.length === 0) return;
      overrides[Number(catId)] = Object.fromEntries(entries);
    });
    return overrides;
  }, [drafts, touched]);

  /** Jedan prolaz izračuna preko SVIH prikvačenih lokacija. */
  const recalcAll = useCallback(async (overrides) => {
    // Ponovno se računaju lokacije koje su već dobile baznu ocjenu.
    const runnable = pins.filter((p) => p.state === 'ready' || p.state === 'recalculating');
    if (runnable.length === 0) return;

    setPins((prev) => prev.map((p) => (
      (p.state === 'ready' || p.state === 'recalculating') ? { ...p, state: 'recalculating' } : p
    )));

    await Promise.all(runnable.map(async (pin) => {
      // Prekini zaostali zahtjev iste lokacije — stari odgovor je više ništa.
      abortMap.current.get(pin.id)?.abort();
      const ac = new AbortController();
      abortMap.current.set(pin.id, ac);
      try {
        const res = await calculateFor(pin, overrides, ac.signal);
        setPins((prev) => prev.map((p) => (
          p.id === pin.id
            ? {
              ...p,
              tunedScore: res?.totalScore ?? res?.totalLocationScore ?? null,
              /* Razrada po kategorijama STIŽE U ISTOM ODGOVORU. Prije se
                 odbacivala, pa je ekran znao reći da je ocjena pala s 5,80 na
                 5,40 — ali ne i koja je kategorija to napravila. Za alat za
                 ugađanje to je jedini podatak koji brojku čini provjerljivom. */
              cats: Array.isArray(res?.categories) ? res.categories : null,
              state: 'ready',
            }
            : p
        )));
      } catch (err) {
        if (err?.name === 'AbortError') return;
        setPins((prev) => prev.map((p) => (
          p.id === pin.id ? { ...p, state: 'error' } : p
        )));
      }
    }));
  }, [pins, calculateFor]);

  /* Debounce 250 ms (korak 6): ScoreResults nema debounce uopće — jedan
     zahtjev po koraku povlačenja. Ovdje tri brza pomaka = JEDAN izračun.

     Preskakanje: bez overridea, kad su sve lokacije već ocijenjene, NOVI
     prolaz bi ponovno izračunao isto (dupli poziv nakon dohvata POI-ja).
     Iznimka je `forceRecalcRef` — „Odbaci" ga diže da se brojke vrate na
     bazu, jer tada je promjena da NEMA overridea. */
  const debounceRef = useRef(null);
  const forceRecalcRef = useRef(false);
  const recalcTrigger = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const overrides = buildOverrides();
      const hasOverrides = Object.keys(overrides).length > 0;
      const allScored = pins.every(
        (p) => p.state !== 'ready' || Number.isFinite(Number(p.tunedScore))
      );
      if (!hasOverrides && allScored && !forceRecalcRef.current) return;
      forceRecalcRef.current = false;
      recalcAll(hasOverrides ? overrides : null);
    }, DEBOUNCE_MS);
  }, [buildOverrides, recalcAll, pins]);

  /* Recalc se pokreće na promjenu nacrta i kad lokacija dobije baznu ocjenu
     (poziv završi KASNIJE od klika, pa je taj trenutak i trenutak za prvi
     izračun s nacrtom — ne čeka se sljedeći pomak klizača). */
  const pinsSignature = pins.map((p) => `${p.id}:${p.state}`).join('|');
  useEffect(() => {
    recalcTrigger();
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [drafts, touched, pinsSignature, recalcTrigger]);

  // ── Prikvačivanje ────────────────────────────────────────────────────────

  /* Prikvačivanje je JEDAN poziv: server sam sastavi POI-je i vrati ocjenu.

     Prije je ovaj ekran sam dohvaćao POI-je (`fetchLocationPois`) i slao ih u
     izračun. To je bio treći sastavljač ulaza u sustavu — uz `ScoreResults.js`
     i `CustomerScoreService` — i upravo je zato ista adresa davala tri
     različite ocjene. Sada ulaz gradi server, pa je klijentski dohvat i
     nepotreban i štetan: opisivao bi ulaz koji se za ocjenu više ne koristi. */
  const addPin = useCallback(async (lat, lon) => {
    const id = nextPinId.current++;
    const label = `Lokacija ${id}`;
    setPins((prev) => [...prev, {
      id, lat, lon, label, baseScore: null, tunedScore: null, cats: null, state: 'loading',
    }]);

    try {
      // BAZA: izračun BEZ overridea — referentna ocjena prije ugađanja.
      const base = await service.scoreForLocation({ lat, lon });
      const baseScore = base?.totalScore ?? base?.totalLocationScore ?? null;

      setPins((prev) => prev.map((p) => (
        p.id === id
          ? {
            ...p,
            baseScore,
            tunedScore: baseScore,
            cats: Array.isArray(base?.categories) ? base.categories : null,
            state: 'ready',
          }
          : p
      )));
    } catch (e) {
      if (e?.name === 'AbortError') return;
      setPins((prev) => prev.map((p) => (p.id === id ? { ...p, state: 'error' } : p)));
    }
  }, [service]);

  const onMapClick = useCallback((e) => {
    const ll = e?.lngLat;
    if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) return;
    addPin(ll.lat, ll.lng);
  }, [addPin]);

  const removePin = useCallback((pinId) => {
    abortMap.current.get(pinId)?.abort();
    abortMap.current.delete(pinId);
    setPins((prev) => prev.filter((p) => p.id !== pinId));
  }, []);

  // ── Klizači ──────────────────────────────────────────────────────────────

  const setDraft = useCallback((catId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [catId]: { ...(prev[catId] || {}), [field]: value },
    }));
    setTouched((prev) => ({
      ...prev,
      [catId]: { ...(prev[catId] || {}), [field]: true },
    }));
  }, []);

  const discardDrafts = useCallback(() => {
    setDrafts({});
    setTouched({});
  }, []);

  const dirtyCount = Object.keys(touched).filter(
    (catId) => Object.values(touched[catId] || {}).some(Boolean)
  ).length;

  // ── Primijeni / Odbaci ───────────────────────────────────────────────────

  const applyTuning = useCallback(async () => {
    const overrides = buildOverrides();
    const catIds = Object.keys(overrides).map(Number);
    if (catIds.length === 0) return;

    setSaving(true);
    setError(null);
    try {
      /* Payload mora nositi CIJELI objekt: backend preslikava polje po polje,
         pa IZOSTAVLJENO polje = OBRISANO polje. Zato se širi cijeli objekt iz
         baze, a preko njega dirana ugađanja.
         ⚠ `id` (Update ga traži u tijelu) i `userFriendlyName` (njegovo
         izostavljanje briše kupčev hrvatski naziv — kvar upravo popravljen)
         idu eksplicitno. */
      await Promise.all(catIds.map(async (catId) => {
        const full = categories.find((c) => c.id === catId);
        if (!full) return;
        const payload = {
          ...full,
          id: full.id,
          userFriendlyName: full.userFriendlyName ?? null,
          ...overrides[catId],
        };
        const res = await fetch(`${API_BASE_URL}/category/${catId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...apiAuthHeaders(),
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`Spremanje kategorije ${catId} nije uspjelo: HTTP ${res.status}`);
      }));

      setDrafts({});
      setTouched({});
      setSavedBanner(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }, [buildOverrides, categories]);

  const discardTuning = useCallback(() => {
    // Vraća brojke na bazu — diže zastavicu da sljedeći prolaz izračuna i bez
    // overridea (u suprotnom bi „ništa dirano" značilo „ništa ne računaj" i
    // stare brojke ostale na ekranu kao da su baze).
    forceRecalcRef.current = true;
    setDrafts({});
    setTouched({});
    setSavedBanner(false);
  }, []);

  // ── Prikaz ───────────────────────────────────────────────────────────────

  const byId = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  /** Kategorije se dijele: glavne (težina > 0) i prigušene (težina 0 — u
   *  agregaciji ionako ulaze s 0,1 zbog Math.Max(0.1, …)). */
  const { mainCategories, zeroWeightCategories } = useMemo(() => {
    const main = [];
    const zero = [];
    categories.forEach((c) => {
      if ((c.defaultWeight ?? 0) === 0) zero.push(c);
      else main.push(c);
    });
    main.sort((a, b) => String(a.userFriendlyName ?? a.name ?? '')
      .localeCompare(String(b.userFriendlyName ?? b.name ?? ''), 'hr'));
    zero.sort((a, b) => String(a.userFriendlyName ?? a.name ?? '')
      .localeCompare(String(b.userFriendlyName ?? b.name ?? ''), 'hr'));
    return { mainCategories: main, zeroWeightCategories: zero };
  }, [categories]);

  /** Rang po tunedScore (silazno) — poredak je ono što se ugađa. */
  const rankByPinId = useMemo(() => {
    const scored = pins
      .filter((p) => Number.isFinite(Number(p.tunedScore)))
      .sort((a, b) => Number(b.tunedScore) - Number(a.tunedScore));
    const map = new Map();
    scored.forEach((p, i) => map.set(p.id, i + 1));
    return map;
  }, [pins]);

  const sliderValue = (cat, field) => {
    const d = drafts[cat.id]?.[field];
    if (d != null) return d;
    const base = cat[field];
    return base != null ? base : null;
  };

  const renderSlider = (cat) => (
    <div key={cat.id} className="st-slider-row">
      <div className="st-slider-head">
        <span className="st-slider-label">{cat.userFriendlyName || cat.name}</span>
        {cat.isNegative && <span className="st-badge st-badge-negative">rizik</span>}
      </div>
      {SLIDERS.map((s) => {
        const oldV = num(cat[s.field]);
        const newV = sliderValue(cat, s.field);
        const changed = newV != null && oldV != null && newV !== oldV;
        return (
          <div key={s.field} className="st-slider">
            <span className="st-slider-name" title={s.hint}>{s.label}</span>
            <input
              type="range"
              className="score-importance-slider"
              min={s.min}
              max={s.max}
              step={s.step}
              value={newV ?? s.min}
              aria-label={`${cat.userFriendlyName || cat.name} — ${s.label}`}
              onChange={(e) => setDraft(cat.id, s.field, parseFloat(e.target.value))}
            />
            <span className="st-slider-values">
              {oldV != null && <span className="st-slider-old">{oldV}</span>}
              <span className={`st-slider-new${changed ? ' st-slider-changed' : ''}`}>
                {newV != null ? newV : '—'}
              </span>
            </span>
          </div>
        );
      })}
      <div className="st-slider st-slider-checkbox">
        <label className="st-check">
          <input
            type="checkbox"
            checked={drafts[cat.id]?.penalizeAbsence ?? cat.penalizeAbsence ?? false}
            aria-label={`${cat.userFriendlyName || cat.name} — kažnjavaj odsutnost`}
            onChange={(e) => setDraft(cat.id, 'penalizeAbsence', e.target.checked)}
          />
          Kažnjavaj odsutnost
        </label>
        <span className="st-slider-old">{cat.penalizeAbsence ? 'uključeno' : 'isključeno'} u bazi</span>
      </div>
    </div>
  );

  return (
    <div className="st-root">
      <div className="st-toolbar">
        <p className="st-hint">
          Klikni kartu da prikačniš lokaciju. Pomakni klizače — ocjene svih
          prikvačenih lokacija se preračunaju odjednom. Ništa se ne sprema dok
          ne klikneš „Primijeni".
        </p>

        {/* ⚠ DVA RAZLIČITA MODELA OCJENE POSTOJE, I LAKO SE ZAMIJENE.
            Vlasnik je 6. 9. 2026. prijavio da ista lokacija ovdje daje 4,7, a u
            analizi 8,0 — i to NIJE kvar, nego dva algoritma:

              • ovaj ekran i KUPČEVA analiza (`POST /api/customer/score`) koriste
                znanstveni model iz `Categories` (težine, doseg, TopN, strmina);
              • interna karta `/map` prikazuje `hex_scores`, a to je od v2
                „Transform Transport 15-minute City Score": osam makrogrupa
                JEDNAKE važnosti, najbliža udaljenost → vrijeme hoda →
                `exp(-λt)`, zbroj 0–8 → 1–10.

            Taj drugi model NE ČITA nijednu težinu iz `Categories`. Ugađanje
            ovdje na njega ne utječe — ali utječe na ono što kupac plaća.
            Bez ove rečenice se ista zabuna vraća svaki put. */}
        <p className="st-hint st-hint-warn">
          Ovdje se ugađa <strong>ocjena koju dobiva kupac</strong> (model iz
          kategorija). Interna karta <code>/map</code> prikazuje drugi model —
          15-minutni gradski indeks iz <code>hex_scores</code>, koji težine iz
          kategorija uopće ne čita. Razlika između te dvije brojke je očekivana,
          nije kvar.
        </p>
        {dirtyCount > 0 && (
          <div className="st-dirty-bar">
            <span>nespremljeno: {dirtyCount} {dirtyCount === 1 ? 'kategorija' : 'kategorije'}</span>
            <div className="st-dirty-actions">
              <button type="button" className="st-btn" onClick={discardTuning} disabled={saving}>
                Odbaci
              </button>
              <button
                type="button"
                className="st-btn st-btn-primary"
                onClick={applyTuning}
                disabled={saving}
              >
                {saving ? 'Spremam…' : 'Primijeni'}
              </button>
            </div>
          </div>
        )}
        {savedBanner && (
          <div className="st-saved-banner" role="status">
            Spremljeno. Napomena: <strong>hex (precompute)</strong> ocjene ostaju
            stare dok se ne pokrene ponovni izračun
            (<code>backend/Scripts/hex_scores/</code>) — dok toga nema, „api" i
            „hex" prikazuju različite ocjene za istu adresu.
            <button type="button" className="st-banner-close" onClick={() => setSavedBanner(false)}>×</button>
          </div>
        )}
        {error && <div className="st-error" role="alert">{error}</div>}
        {categoriesError && <div className="st-error" role="alert">Kategorije se ne mogu učitati: {categoriesError}</div>}
      </div>

      <div className="st-columns">
        <div className="st-map">
          <div className="st-basemaps" role="radiogroup" aria-label="Podloga karte">
            {BASEMAP_OPTIONS.map((b) => (
              <button
                key={b.value}
                type="button"
                role="radio"
                aria-checked={basemap === b.value}
                className={`st-basemap-btn${basemap === b.value ? ' is-on' : ''}`}
                onClick={() => setBasemap(b.value)}
              >
                {/* Emoji ispred imena je ostatak interne karte; ovdje se odbacuje. */}
                {String(b.label || b.value).replace(/^\P{L}+/u, '')}
              </button>
            ))}
          </div>

          <MapGL
            initialViewState={{ latitude: 45.815, longitude: 15.9819, zoom: 11 }}
            style={{ width: '100%', height: '100%' }}
            mapStyle={basemapStyle}
            onClick={onMapClick}
            cursor={CROSSHAIR}
          >
            <NavigationControl position="top-right" />
            {pins.map((pin, i) => (
              <Marker key={pin.id} latitude={pin.lat} longitude={pin.lon} anchor="bottom">
                {/* Broj i boja odgovaraju kartici desno — bez toga su tri
                    prikvačene lokacije tri identične kapi. */}
                <div
                  className={`st-pin${pin.state === 'error' ? ' st-pin-error' : ''}`}
                  style={pin.state === 'error' ? undefined : { background: pinColor(i) }}
                  title={pin.label}
                >
                  <span className="st-pin-num">{i + 1}</span>
                </div>
              </Marker>
            ))}
          </MapGL>
          {pins.length === 0 && (
            <div className="st-map-empty" aria-hidden="true">
              Klikni na kartu da prikačniš lokaciju
            </div>
          )}
        </div>

        <div className="st-pins">
          <h3 className="st-section-title">Prikvačene lokacije</h3>
          {pins.length === 0 && (
            <p className="st-muted">Još nema prikvačenih lokacija — klikni kartu.</p>
          )}
          {pins.map((pin, i) => {
            const rank = rankByPinId.get(pin.id);
            const delta = Number.isFinite(Number(pin.tunedScore)) && Number.isFinite(Number(pin.baseScore))
              ? Number(pin.tunedScore) - Number(pin.baseScore)
              : null;
            return (
              <div key={pin.id} className={`st-pin-card${pin.state === 'error' ? ' st-pin-card-error' : ''}`}>
                <div className="st-pin-head">
                  {/* Ista boja i isti broj kao pin na karti — to je jedina veza
                      između kartice i točke, pa mora biti očita. */}
                  <span
                    className="st-pin-badge"
                    style={{ background: pin.state === 'error' ? '#b91c1c' : pinColor(i) }}
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  <span className="st-pin-label">{pin.label}</span>
                  <button
                    type="button"
                    className="st-pin-remove"
                    aria-label={`Ukloni ${pin.label}`}
                    onClick={() => removePin(pin.id)}
                  >
                    ×
                  </button>
                </div>
                <div className="st-pin-scores">
                  {pin.state === 'loading' && <span className="st-muted">dohvaćam sadržaje…</span>}
                  {pin.state === 'error' && <span className="st-error">dohvat sadržaja nije uspio</span>}
                  {pin.baseScore != null && (
                    <span className="st-score-old">{formatScore(pin.baseScore, 2)}</span>
                  )}
                  {delta != null && (
                    <span className={`st-score-delta${delta > 0 ? ' up' : delta < 0 ? ' down' : ''}`}>
                      {delta > 0 ? '+' : ''}{formatScore(delta, 2)}
                    </span>
                  )}
                  {pin.tunedScore != null && (
                    <span className="st-score-new">{formatScore(pin.tunedScore, 2)}</span>
                  )}
                  {rank != null && <span className="st-rank">#{rank} po poredku</span>}
                </div>
                {pin.cats && pin.cats.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="st-breakdown-toggle"
                      aria-expanded={openBreakdown === pin.id}
                      onClick={() => setOpenBreakdown((cur) => (cur === pin.id ? null : pin.id))}
                    >
                      {openBreakdown === pin.id ? 'Sakrij razradu' : 'Zašto ova ocjena?'}
                    </button>

                    {openBreakdown === pin.id && (
                      <ul className="st-breakdown">
                        {/* Poredano po UDJELU U OCJENI, ne po ocjeni: kategorija
                            s ocjenom 10 i težinom 0,1 ne objašnjava ništa, a
                            ona s ocjenom 3 i udjelom 9 % objašnjava sve. */}
                        {[...pin.cats]
                          .filter((c) => c.includeInTotals !== false)
                          .sort((a, b) => (b.weightPercent ?? 0) - (a.weightPercent ?? 0))
                          .slice(0, 12)
                          .map((c) => (
                            <li key={c.categoryId} className="st-breakdown-row">
                              <span className="st-bd-name">
                                {c.userFriendlyName || c.categoryName}
                              </span>
                              <span className="st-bd-share">
                                {Math.round(c.weightPercent ?? 0)} %
                              </span>
                              <span
                                className={`st-bd-score${c.isNegative ? ' is-neg' : ''}`}
                                title={c.isNegative
                                  ? 'Rizik: 10 znači da opasnosti nema ili je daleko'
                                  : undefined}
                              >
                                {Number(c.score).toFixed(1)}
                              </span>
                              <span className="st-bd-count">
                                {c.count ?? 0}×
                              </span>
                            </li>
                          ))}
                      </ul>
                    )}
                  </>
                )}

                {pin.state === 'ready' && (() => {
                  const u = inputSummary(pin);
                  return (
                    <p className="st-input-summary">
                      ulaz sa servera · {u.kategorija} kategorija ·{' '}
                      {u.sadrzaja} sadržaja · {u.ocijenjeno} u ocjeni
                    </p>
                  );
                })()}

                {poisCount(pin) === 0 && pin.state !== 'loading' && (
                  <p className="st-hint st-hint-tight">
                    Malo sadržaja u krugu: klizači se ovdje mogu ponašati suprotno
                    intuiciji (kazna za odsutnost može PODIGNUTI ocjenu — prosjek je
                    ionako u podu).
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="st-sliders">
          <h3 className="st-section-title">Ugađanje po kategoriji</h3>
          {categoriesError && <p className="st-muted">Kategorije nisu učitane.</p>}
          {mainCategories.map((cat) => (
            <div key={cat.id} className="st-cat">
              {renderSlider(cat)}
            </div>
          ))}
          {zeroWeightCategories.length > 0 && (
            <>
              <h4 className="st-zero-title">
                Težina 0 — u agregaciji ulaze s 0,1 (prigušeno)
              </h4>
              {zeroWeightCategories.map((cat) => (
                <div key={cat.id} className="st-cat st-cat-zero">
                  {renderSlider(cat)}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ScoreTuner;
