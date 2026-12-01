import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { zoneChecksHaveFindings } from '../utils/buildShareReportSnapshot';
import Report3DMap from './Report3DMap';
import { solarSectionTitle } from '../utils/solarReport';
import { useParams } from 'react-router-dom';
import Map from 'react-map-gl/maplibre';
import { Marker, Source, Layer } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibre from 'maplibre-gl';
import * as turf from '@turf/turf';
import { useTranslation } from 'react-i18next';
import './SharedReportView.css';
import { getCategoryDisplayName } from '../utils/categoryLabel';
import { formatTopPercentile } from '../utils/locationExpertComment';
import { ZAGREB_SKB_TIME_SLOT_VALUES, ZAGREB_SKB_TRANSPORT_ORDER, ZAGREB_SKB_NOISE_TITLE_HR } from './map/MapConstants';
import { formatSkbDbCell } from '../utils/wmsSkbFormat';
import { decHr, pctHr } from '../utils/hrFormat';
import { formatScore } from './report/scoreScale';
import { formatEducationMissingNote, formatEducationNearest } from '../utils/educationBuckets';
import { walkReachChart, cityConnectionsChart, marketRangeChart } from '../utils/reportCharts';

import API_BASE_URL from '../config/api';

/* Zajedničke prikazne komponente (faza E) — iste ih crta kupčeva `/analiza`.
   Prije su živjele ovdje; premještene su jer su dvije stranice prikazivale isti
   sadržaj iz dva koda i razlika se već bila uvukla (tablica profila je ondje
   imala dva stupca, ovdje četiri). Markup i klase su nepromijenjeni, pa ova
   stranica izgleda točno kao prije. */
import {
  SubSection,
  ScoreGrid,
  WalkabilityTable,
  SwotGrid,
  ProfilesTable,
  SolarMonthlyBars,
  AudienceFit,
  ZonePercentiles,
  SourcesNote,
  TransitScheduleTable,
  ZonesAndRisks,
  PlannedProjects,
  ClosestServices,
  GreenCoverage,
  InfoLayers,
  TrafficForecastTable,
  TransitStops,
  CityConnections,
  ReportBarChart,
  PriceRangeChart,
  KeyFindings,
  getScoreColor,
  getScoreGrade,
} from './report';

// Boje prate `fill-color` sloja izokrona na karti ispod.
const ISOCHRONE_MODES = [
  { mode: 'pedestrian', label: 'Pješice', labelKey: 'sharedReport.isochronesPedestrian', color: '#3b82f6' },
  { mode: 'car', label: 'Automobilom', labelKey: 'sharedReport.isochronesCar', color: '#f59e0b' },
];

// ── Reusable UI building blocks ────────────────────────────────────────────
function SectionCard({ title, children, className = '', id }) {
  return (
    <section className={`sr-section ${className}`.trim()} id={id}>
      {title ? <h2 className="sr-section-title">{title}</h2> : null}
      {children}
    </section>
  );
}

function DataTable({ columns, rows }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="sr-table-wrap">
      <table className="sr-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={c.align ? { textAlign: c.align } : undefined}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri}>
              {columns.map((c) => (
                <td key={c.key} style={c.align ? { textAlign: c.align } : undefined}>
                  {row[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CommuteJobMap({ home, work, carRouteCoords, walkRouteCoords }) {
  const center = useMemo(() => {
    if (home && work) {
      return {
        longitude: (home.lon + work.lon) / 2,
        latitude: (home.lat + work.lat) / 2,
      };
    }
    if (home) return { longitude: home.lon, latitude: home.lat };
    if (work) return { longitude: work.lon, latitude: work.lat };
    return null;
  }, [home, work]);

  const handleLoad = useCallback(
    (e) => {
      try {
        const map = e.target;
        const allCoords = [];
        if (Array.isArray(carRouteCoords)) allCoords.push(...carRouteCoords);
        if (Array.isArray(walkRouteCoords)) allCoords.push(...walkRouteCoords);
        if (home) allCoords.push([home.lon, home.lat]);
        if (work) allCoords.push([work.lon, work.lat]);
        if (allCoords.length < 2) return;
        const lons = allCoords.map((c) => c[0]);
        const lats = allCoords.map((c) => c[1]);
        map.fitBounds(
          [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
          ],
          { padding: 32, maxZoom: 14, duration: 0 }
        );
      } catch {
        /* ignore */
      }
    },
    [carRouteCoords, walkRouteCoords, home, work]
  );

  if (!center) return null;

  const carFeature = Array.isArray(carRouteCoords) && carRouteCoords.length > 1
    ? { type: 'Feature', geometry: { type: 'LineString', coordinates: carRouteCoords } }
    : null;
  const walkFeature = Array.isArray(walkRouteCoords) && walkRouteCoords.length > 1
    ? { type: 'Feature', geometry: { type: 'LineString', coordinates: walkRouteCoords } }
    : null;

  return (
    <div style={{ width: '100%', height: 240, borderRadius: 8, overflow: 'hidden', marginTop: 8, border: '1px solid #e5e7eb' }}>
      <Map
        initialViewState={{ ...center, zoom: 12 }}
        style={{ width: '100%', height: '100%' }}
        mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
        mapLib={maplibre}
        interactive={true}
        onLoad={handleLoad}
      >
        {walkFeature && (
          <Source id="commute-walk" type="geojson" data={walkFeature}>
            <Layer id="commute-walk-line" type="line" paint={{ 'line-color': '#16a34a', 'line-width': 4, 'line-opacity': 0.85 }} />
          </Source>
        )}
        {carFeature && (
          <Source id="commute-car" type="geojson" data={carFeature}>
            <Layer id="commute-car-line" type="line" paint={{ 'line-color': '#dc2626', 'line-width': 4, 'line-opacity': 0.85 }} />
          </Source>
        )}
        {home && (
          <Marker longitude={home.lon} latitude={home.lat}>
            <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#2563eb', border: '2px solid #fff', boxShadow: '0 1px 4px rgba(0,0,0,0.3)' }} title="Lokacija nekretnine" />
          </Marker>
        )}
        {work && (
          <Marker longitude={work.lon} latitude={work.lat}>
            <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#dc2626', border: '2px solid #fff', boxShadow: '0 1px 4px rgba(0,0,0,0.3)' }} title="Odredište" />
          </Marker>
        )}
      </Map>
    </div>
  );
}

/* „Najbliže javne usluge" crta `report/ClosestServices` — ISTA komponenta koju
   crta i kupčeva `/analiza` (PLAN-analiza-v4, BLOK C1). Ovdje ostaje samo
   omotač s naslovom, jer se podsekcija numerira u nizu s ostalima. */
function ClosestServicesPanel({ services }) {
  if (!Array.isArray(services) || services.length === 0) return null;
  return (
    <SubSection title="Najbliže javne usluge">
      <ClosestServices services={services} />
    </SubSection>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════
const SharedReportView = () => {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Načini (pedestrian / car) čije su izokrone ugašene na karti. Samo prikaz —
  // snimka i GeoJSON za preuzimanje ostaju cijeli.
  const [hiddenIsochroneModes, setHiddenIsochroneModes] = useState([]);

  /* App.css sets body { overflow: hidden } — fix for this public page */
  useEffect(() => {
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = 'auto';
    document.documentElement.style.overflow = 'auto';
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);

  useEffect(() => {
    const fetchReport = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/report/${id}`);
        if (response.status === 404) {
          setError('Izvještaj nije pronađen.');
          return;
        }
        if (response.status === 410) {
          setError('Ovaj izvještaj je istekao.');
          return;
        }
        if (!response.ok) {
          setError('Greška pri učitavanju izvještaja.');
          return;
        }
        const data = await response.json();
        setReport(data);
      } catch (err) {
        setError('Nije moguće učitati izvještaj.');
      } finally {
        setLoading(false);
      }
    };
    fetchReport();
  }, [id]);

  const scoreData = useMemo(() => {
    if (!report) return {};
    const raw = report.scoreDataJson ?? report.ScoreDataJson;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw || {};
    } catch {
      return {};
    }
  }, [report]);

  const snapshot = scoreData.snapshot || scoreData.Snapshot;

  const handleReportMapLoad = useCallback(
    (e) => {
      const map = e.target;
      const fc = snapshot?.mapOverlays;
      if (!fc?.features?.length) return;
      try {
        const b = turf.bbox(fc);
        map.fitBounds(
          [
            [b[0], b[1]],
            [b[2], b[3]],
          ],
          { padding: 56, maxZoom: 15, duration: 500 }
        );
      } catch {
        /* ignore bbox errors */
      }
    },
    [snapshot?.mapOverlays]
  );

  const downloadIsochronesGeoJson = useCallback(() => {
    if (!snapshot?.mapOverlays) return;
    const blob = new Blob([JSON.stringify(snapshot.mapOverlays, null, 2)], {
      type: 'application/geo+json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dreamdwell-isochrones-${id || 'report'}.geojson`;
    a.click();
    URL.revokeObjectURL(url);
  }, [snapshot?.mapOverlays, id]);

  // Prekidač samo za načine koji u snimci stvarno postoje.
  const isochroneModes = useMemo(() => {
    const present = new Set((snapshot?.mapOverlays?.features || []).map((f) => f.properties?.mode));
    return ISOCHRONE_MODES.filter((m) => present.has(m.mode));
  }, [snapshot?.mapOverlays]);

  const toggleIsochroneMode = useCallback((mode) => {
    setHiddenIsochroneModes((prev) =>
      prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]
    );
  }, []);

  const isochroneFilter = ['!', ['in', ['get', 'mode'], ['literal', hiddenIsochroneModes]]];

  if (loading) {
    return (
      <div className="sr-loading">
        <div className="sr-spinner" />
        <p style={{ color: '#64748b', marginTop: 16 }}>Učitavanje izvještaja...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="sr-error">
        <div style={{ fontSize: '3rem', marginBottom: 16 }}>&#128279;</div>
        <h2 style={{ color: '#0f172a', marginBottom: 8 }}>{error}</h2>
        <p style={{ color: '#64748b' }}>Provjerite vezu ili zatražite novi izvještaj.</p>
      </div>
    );
  }

  const categories = (scoreData.categories || []).filter((c) => c.includeInTotals !== false);
  const totalScore = scoreData.totalLocationScore ?? null;
  const cover = snapshot?.cover;

  // ── Derived data for the restructured report ────────────────────────────
  const hasNoise = snapshot?.noiseSkb && (snapshot.noiseSkb.noiseRazinaDb || snapshot.noiseSkb.error);
  const hasCommute = snapshot?.commute?.length > 0;
  /* Povezanost s ključnim točkama grada (isti podaci kao Word 2.1–2.4). Sekcija
     2 postoji i bez korisnikovih odredišta — dosad je bez njih nestajala. */
  const hasConnections = snapshot?.cityConnections?.destinations?.length > 0;
  const hasTransport = hasCommute || hasConnections;
  const hasInfoLayers = snapshot?.informationLayers?.length > 0;
  const hasEducation = snapshot?.education?.summary?.length > 0;
  const hasGreen = snapshot?.greenCoverage?.length > 0;
  // Isto pravilo kao na `/analiza`: kartica se pojavljuje samo uz nalaz, ne uz
  // šest redaka „Nema podataka". Izvod je u modelu, da se dva ekrana ne raziđu.
  const hasZones = zoneChecksHaveFindings(snapshot?.zoneChecks);
  // Planirani zahvati (faza D) sjedaju u 1.5 i otvaraju je i kad zona nema.
  // Stare snimke polje nemaju — blok tada izostaje.
  const hasPlannedProjects = snapshot?.plannedProjects?.length > 0;
  const hasEnvironmentalRisks = snapshot?.environmentalRisks?.length > 0;

  /* Filtar napomena („Lokacija pripada naselju …", etikete bez vrijednosti)
     preselio se U `report/ZonesAndRisks`. Ondje je zato što ga inače kupčeva
     stranica ne bi imala — ne odlukom, nego previdom. */
  /* Tablica 1.2 je ISTA tablica koju ispisuju Word i PDF (`walkReachTable`
     iz modela). Stare zamrznute snimke je nemaju — za njih ostaje stari prikaz
     iz `pedestrianReach15Min` / `amenitiesByCategory`. */
  const walkTable = snapshot?.walkReachTable?.rows?.length > 0 ? snapshot.walkReachTable : null;
  /* Grafikoni — opis iz `utils/reportCharts.js`, isti koji crtaju Word i PDF.
     Web ne slijedi konfiguraciju sekcija (javan je, bez autha), pa ih uključuje
     sve za koje snimka ima podatke. Stare snimke bez polja → `null` → ništa. */
  const walkChart = walkReachChart(walkTable);
  const connectionsChart = cityConnectionsChart(snapshot?.cityConnections);
  const priceChart = marketRangeChart(snapshot?.market);
  const legacyPct = snapshot?.percentileRank ?? scoreData?.percentileRank;
  const headlinePct = snapshot?.headlinePercentile
    ?? (legacyPct != null ? { percentile: legacyPct, zoneKey: null, zoneLabel: null } : null);
  const hasAmenities = !!walkTable || snapshot?.pedestrianReach15Min?.byCategory?.length > 0 || snapshot?.amenitiesByCategory?.length > 0;

  return (
    <div className="sr-page">
      {/* ── HEADER ─────────────────────────────────────────────────────── */}
      <header className="sr-header">
        <div className="sr-header-inner">
          <div style={{ fontSize: '1.125rem', fontWeight: 800, color: '#0f172a' }}>DreamDwell</div>
          <div style={{ fontSize: '0.8125rem', color: '#64748b' }}>Analiza lokacije nekretnine</div>
        </div>
      </header>

      <main className="sr-main">
        {/* ── TOC (mirrors DOCX outline) ────────────────────────────────── */}
        <nav className="sr-toc" aria-label="Sadržaj izvještaja">
          <a href="#sr-cover">Podaci o lokaciji</a>
          {snapshot && <a href="#sr-summary">Sažetak analize</a>}
          <a href="#sr-s1">1. Dostupnost lokacije</a>
          {hasTransport && <a href="#sr-s2">2. Prometna povezanost</a>}
          {snapshot?.marketNote && <a href="#sr-s3">3. Tržišni kontekst</a>}
          <a href="#sr-s4">4. Zaključak</a>
          <a href="#sr-s5">5. Izvori podataka</a>
        </nav>

        {/* ═══════════════════════════════════════════════════════════════
            PODACI O LOKACIJI (unnumbered intro — mirrors DOCX cover page)
            ═══════════════════════════════════════════════════════════════ */}
        {cover && (
          <SectionCard title={null} className="sr-block-cover" id="sr-cover">
            <div className="sr-cover-accent" />
            <h1 className="sr-cover-title">{cover.title || 'Analiza lokacije nekretnine'}</h1>
            <div className="sr-cover-grid">
              <div className="sr-cover-row"><span className="sr-cover-label">Adresa</span><span className="sr-cover-val">{cover.street}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Gradska četvrt</span><span className="sr-cover-val">{cover.cityDistrict}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">{cover.localCommittee ? 'Mjesni odbor' : 'Naselje'}</span><span className="sr-cover-val">{cover.settlement}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Poštanski broj</span><span className="sr-cover-val">{cover.postcode}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Grad</span><span className="sr-cover-val">{cover.city}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Koordinate</span><span className="sr-cover-val">{cover.coordinates?.lat?.toFixed(6)}, {cover.coordinates?.lon?.toFixed(6)}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Datum analize</span><span className="sr-cover-val">{cover.dateStr}</span></div>
              <div className="sr-cover-row"><span className="sr-cover-label">Sustav</span><span className="sr-cover-val">DreamDwell V1.1.0</span></div>
              {totalScore !== null && (
                <div className="sr-cover-row">
                  <span className="sr-cover-label">Dostupnost sadržaja (0–10)</span>
                  <span className="sr-cover-val" style={{ fontWeight: 700, color: getScoreColor(totalScore) }}>
                    {formatScore(totalScore)} / 10 · {getScoreGrade(totalScore)}
                  </span>
                </div>
              )}
            </div>
          </SectionCard>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            SAŽETAK ANALIZE (unnumbered — matches DOCX summary block)
            ═══════════════════════════════════════════════════════════════ */}
        {snapshot && (
          <SectionCard title="Sažetak analize" id="sr-summary">
            {/* Score badges row */}
            <div className="sr-summary-badges">
              {/* The 0–100 badge that used to sit here rendered the same number
                  as the badge below (urbanScore100 === totalScore * 10), so the
                  page showed one score twice, on two scales, both labelled
                  "Ukupna ocjena". Dropped in favour of the 0–10 form, which is
                  what DOCX, PDF and the reference report all use. */}
              {totalScore !== null && (
                <div className="sr-badge">
                  <div className="sr-badge-label">{snapshot.urbanScoreTitle || 'Dostupnost sadržaja'}</div>
                  <div className="sr-badge-value" style={{ color: getScoreColor(totalScore) }}>
                    {formatScore(totalScore)}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: 4 }}>/10 · {getScoreGrade(totalScore)}</div>
                </div>
              )}
              {/* Naslovni postotak iz modela — zona adrese, isti koji piše u
                  Wordu i PDF-u. Stare zamrznute snimke ga nemaju i ostaju na
                  ukupnom postotku s kojim su podijeljene. */}
              {headlinePct && (
                <div className="sr-badge" style={{ background: '#eff6ff', border: '1px solid #bfdbfe' }}>
                  <div className="sr-badge-label" style={{ color: '#1e3a8a' }}>
                    {headlinePct.zoneLabel ? 'Rang lokacije' : 'Rang u Zagrebu i okolici'}
                  </div>
                  <div className="sr-badge-value" style={{ color: '#1d4ed8' }}>
                    {formatTopPercentile(headlinePct.percentile, headlinePct.zoneLabel || undefined)}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: '#475569', marginTop: 4, lineHeight: 1.3 }}>
                    prema usporednom hex izračunu
                  </div>
                </div>
              )}
            </div>

            {/* Metodologija uz postotak — koliko je lokacija uspoređeno i
                koliki je prosjek mreže. Rečenicu sastavlja model; starije
                zamrznute snimke je nemaju i tada se ne ispisuje ništa. */}
            {snapshot.scoreBenchmarkNote && (
              <p className="sr-body-muted" style={{ marginTop: 10, marginBottom: 0, fontSize: '0.78rem' }}>
                {snapshot.scoreBenchmarkNote}
              </p>
            )}

            {/* Ključni nalazi iz modela — ista tablica kao na naslovnici Worda i
                PDF-a. Kratki sažetak ostaje samo za snimke bez nje (stari
                linkovi): iste tvrdnje, samo bez dokaza. */}
            {snapshot.keyFindings?.length > 0 ? (
              <div style={{ marginTop: 16, marginBottom: 18 }}>
                <h3 className="sr-subsection-title">Ključni nalazi</h3>
                <KeyFindings findings={snapshot.keyFindings} />
              </div>
            ) : snapshot.shortSummary && (
              <p className="sr-summary-box" style={{ marginTop: 16 }}>{snapshot.shortSummary}</p>
            )}

            {/* Prednosti / Nedostaci (top 3 each, like DOCX) */}
            <div className="sr-two-col">
              <div>
                <div className="sr-subheading-good">Prednosti lokacije</div>
                <ul className="sr-list-pros">
                  {(snapshot.pros?.length ? snapshot.pros.slice(0, 3) : [{ categoryName: 'Nema izraženih prednosti', score: null }]).map((p, i) => (
                    <li key={i}>{getCategoryDisplayName(p)}{p.score != null ? ` (${formatScore(p.score)}/10)` : ''}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="sr-subheading-bad">Nedostaci / rizici</div>
                <ul className="sr-list-cons">
                  {/* Nalazi s dokazom iz modela (`practiceCons`), kao u Wordu i
                      PDF-u. Stare snimke ih nemaju — za njih ostaju nazivi. */}
                  {Array.isArray(snapshot.practiceCons)
                    ? (snapshot.practiceCons.length ? snapshot.practiceCons : ['Nema izraženih nedostataka']).map((txt, i) => (
                      <li key={i}>{txt}</li>
                    ))
                    : (snapshot.cons?.length ? snapshot.cons.slice(0, 3) : [{ categoryName: 'Nema izraženih nedostataka', score: null }]).map((p, i) => (
                      <li key={i}>{getCategoryDisplayName(p)}{p.score != null ? ` (${formatScore(p.score)}/10)` : ''}</li>
                    ))}
                </ul>
              </div>
            </div>

            {/* Score table (all categories) */}
            {categories.length > 0 && (
              <div style={{ marginTop: 20 }}>
                <h3 className="sr-subsection-title">{snapshot.scoresSectionTitle || 'Ocjene po kategorijama'}</h3>
                {snapshot?.scoreReach?.note && (
                  <p className="sr-body-muted" style={{ marginTop: 0, fontSize: '0.78rem' }}>{snapshot.scoreReach.note}</p>
                )}
                <ScoreGrid
                  categories={categories}
                  t={t}
                  scoreReach={snapshot?.scoreReach || null}
                  hiddenCategoryIds={snapshot?.categoryDisplay?.hiddenCategoryIds || null}
                />
              </div>
            )}

            {/* Okolišni rizici table (negative-impact categories) */}
            {hasEnvironmentalRisks && (
              <div style={{ marginTop: 20 }}>
                <h3 className="sr-subsection-title">Okolišni rizici</h3>
                <DataTable
                  columns={[
                    { key: 'categoryName', label: 'Rizik' },
                    { key: 'level', label: 'Procjena' },
                    { key: 'score', label: 'Ocjena', align: 'right' },
                  ]}
                  rows={snapshot.environmentalRisks.map((r) => ({
                    categoryName: getCategoryDisplayName(r),
                    level: r.level,
                    score: `${formatScore(r.score)}/10`,
                  }))}
                />
              </div>
            )}

            {/* AI insight */}
            {snapshot.aiInsight?.text && (
              <div style={{ marginTop: 20 }}>
                <h3 className="sr-subsection-title">{t('sharedReport.aiInsightTitle', 'AI tumačenje')}</h3>
                <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 10, fontSize: '0.78rem' }}>
                  {t(
                    'sharedReport.aiInsightDisclaimer',
                    'Tekst je generiran pomoću AI na temelju strukturiranih podataka ove analize. Ne predstavlja službeno mišljenje niti pravno savjetovanje.'
                  )}
                </p>
                <div className="sr-ai-insight-box">
                  {snapshot.aiInsight.text}
                </div>
                <div className="sr-body-muted" style={{ marginTop: 10, fontSize: '0.7rem' }}>
                  {snapshot.aiInsight.model && <span>{snapshot.aiInsight.model}</span>}
                  {snapshot.aiInsight.cached ? <span>{snapshot.aiInsight.model ? ' · ' : ''}cache</span> : null}
                </div>
              </div>
            )}
          </SectionCard>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 1 — DOSTUPNOST LOKACIJE
            ═══════════════════════════════════════════════════════════════ */}
        <SectionCard title="1. Dostupnost lokacije" id="sr-s1">

          {/* 1.1 Karta lokacije s izokronama */}
          <SubSection title="1.1 Grafički prikaz prostora pješice i automobilom">
            {!cover ? (
              <>
                <h1 className="sr-location-title">{report.locationLabel}</h1>
                <p className="sr-coords">{report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}</p>
              </>
            ) : (
              <p className="sr-coords" style={{ marginTop: 0 }}>
                {report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}
              </p>
            )}

            <div className="sr-map-toolbar">
              {snapshot?.mapOverlays?.features?.length > 0 && (
                <>
                  <span className="sr-map-toolbar-hint">
                    {t('sharedReport.isochronesOnMap', 'Plave = pješke, narančaste = automobilom (vremenske izokrone).')}
                  </span>
                  <div className="sr-iso-toggles" role="group" aria-label={t('sharedReport.isochronesToggle', 'Prikaz izokrona')}>
                    {isochroneModes.map(({ mode, label, labelKey, color }) => {
                      const on = !hiddenIsochroneModes.includes(mode);
                      return (
                        <button
                          key={mode}
                          type="button"
                          className={`sr-iso-toggle${on ? ' is-on' : ''}`}
                          aria-pressed={on}
                          onClick={() => toggleIsochroneMode(mode)}
                        >
                          <span className="sr-iso-swatch" style={{ background: on ? color : 'transparent', borderColor: color }} />
                          {t(labelKey, label)}
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" className="sr-map-download-btn" onClick={downloadIsochronesGeoJson}>
                    {t('sharedReport.downloadGeoJson', 'Preuzmi GeoJSON (izokrone)')}
                  </button>
                </>
              )}
            </div>

            <div className="sr-map-wrap" style={{ marginTop: 12 }}>
              <Map
                initialViewState={{
                  longitude: report.longitude,
                  latitude: report.latitude,
                  zoom: 14,
                }}
                style={{ width: '100%', height: '100%', borderRadius: 8 }}
                mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
                mapLib={maplibre}
                interactive={true}
                onLoad={handleReportMapLoad}
              >
                {snapshot?.mapOverlays?.features?.length > 0 && (
                  <Source id="sr-isochrones" type="geojson" data={snapshot.mapOverlays}>
                    <Layer
                      id="sr-isochrones-fill"
                      type="fill"
                      filter={isochroneFilter}
                      paint={{
                        'fill-color': [
                          'match',
                          ['get', 'mode'],
                          'pedestrian', '#3b82f6',
                          'car', '#f59e0b',
                          '#94a3b8',
                        ],
                        'fill-opacity': 0.22,
                      }}
                    />
                    <Layer
                      id="sr-isochrones-line"
                      type="line"
                      filter={isochroneFilter}
                      paint={{
                        'line-color': [
                          'match',
                          ['get', 'mode'],
                          'pedestrian', '#1d4ed8',
                          'car', '#c2410c',
                          '#64748b',
                        ],
                        'line-width': 2,
                        'line-opacity': 0.85,
                      }}
                    />
                  </Source>
                )}
                <Marker longitude={report.longitude} latitude={report.latitude}>
                  <div className="sr-marker-pin">
                    <div className="sr-marker-inner" />
                  </div>
                </Marker>
              </Map>
            </div>

            {snapshot?.coverageByConfiguration?.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <DataTable
                  columns={[
                    { key: 'name', label: 'Konfiguracija' },
                    { key: 'r', label: 'Radijus', align: 'right' },
                    { key: 'p', label: 'Pokrivenost', align: 'right' },
                  ]}
                  rows={snapshot.coverageByConfiguration.map((c) => ({
                    name: c.displayName,
                    r: `${c.analysisRadiusMeters} m`,
                    p: pctHr(c.coveragePercent) || '—',
                  }))}
                />
              </div>
            )}

            {snapshot?.pedestrianReach15Min?.summaryLine && (
              <p className="sr-body-muted" style={{ marginTop: 12, marginBottom: 0, fontSize: '0.85rem' }}>
                {snapshot.pedestrianReach15Min.summaryLine}
              </p>
            )}
          </SubSection>

          {/* Closest services — walkability essentials */}
          <ClosestServicesPanel services={snapshot?.closestServices} />

          {/* 1.2 Pregled važnih objekata u krugu od 15 minuta hoda */}
          {hasAmenities && (
            <SubSection title="1.2 Pregled važnih objekata u krugu od 15 minuta hoda">
              <ReportBarChart chart={walkChart} />
              {walkTable ? (
                <DataTable
                  columns={[
                    { key: 'category', label: 'Kategorija' },
                    ...walkTable.columns.map((c) => ({ key: c.key, label: c.label, align: 'right' })),
                    { key: 'minDist', label: 'Najbliži', align: 'right' },
                    { key: 'avgDist', label: 'Medijan 5 najbl.', align: 'right' },
                  ]}
                  rows={walkTable.rows.map((r) => ({
                    category: r.category,
                    ...Object.fromEntries(
                      walkTable.columns.map((c) => [c.key, r.counts?.[c.key] > 0 ? String(r.counts[c.key]) : '—'])
                    ),
                    minDist: r.minDistanceM != null ? `${r.minDistanceM} m` : '—',
                    avgDist: r.avgDistanceM != null ? `${r.avgDistanceM} m` : '—',
                  }))}
                />
              ) : (
                <DataTable
                  columns={[
                    { key: 'category', label: 'Kategorija' },
                    { key: 'count', label: 'Broj sadržaja', align: 'right' },
                    { key: 'minDist', label: 'Najbliži', align: 'right' },
                    { key: 'avgDist', label: 'Medijan 5 najbl.', align: 'right' },
                  ]}
                  rows={(snapshot.pedestrianReach15Min?.byCategory?.length > 0
                    ? snapshot.pedestrianReach15Min.byCategory
                    : (snapshot.amenitiesByCategory || []).slice(0, 20)
                  ).map((a) => ({
                    category: getCategoryDisplayName({ categoryName: a.category }),
                    count: String(a.count),
                    minDist: a.minDistanceM != null ? `${a.minDistanceM} m` : '—',
                    avgDist: a.avgDistanceM != null ? `${a.avgDistanceM} m` : '—',
                  }))}
                />
              )}
              {walkTable?.note && (
                <p className="sr-body-muted" style={{ margin: '10px 0 0', fontSize: '0.78rem' }}>{walkTable.note}</p>
              )}
              {/* „Provjereno, nema" (zadatak A): rečenica je sastavljena u
                  modelu — ovdje se samo ispisuje. */}
              {snapshot.checkedEmptyNote && (
                <p className="sr-body-muted" style={{ margin: '10px 0 0', fontSize: '0.8rem' }}>
                  {snapshot.checkedEmptyNote}
                </p>
              )}
            </SubSection>
          )}

          {/* 1.3 Obrazovne institucije */}
          {hasEducation && (
            <SubSection
              title={`1.3 Obrazovne institucije ${
                /* Starije zamrznute snimke nemaju `reachLabel` — one su i
                   nastale s rezom na krug, pa je polumjer za njih točan opis. */
                snapshot.education.reachLabel
                  ?? `u krugu od ${snapshot.education.radiusM ?? 500} m`
              }`}
            >
              <DataTable
                columns={[
                  { key: 'category', label: 'Vrsta' },
                  { key: 'count', label: 'Broj', align: 'right' },
                  { key: 'nearest', label: 'Najbliža', align: 'right' },
                ]}
                rows={snapshot.education.summary.map((e) => ({
                  category: e.category,
                  count: String(e.count),
                  /* Isti formatter kao DOCX i PDF: kad razine nema u krugu,
                     ćelija pokaže najbližu IZVAN zone umjesto crtice. Starije
                     zamrznute snimke nemaju `nearestOutside` i ostaju na
                     crtici — v. `formatEducationNearest`. */
                  nearest: formatEducationNearest(e),
                }))}
              />
              {(() => {
                const note = formatEducationMissingNote(
                  snapshot.education.summary,
                  snapshot.education.reachLabel ?? (snapshot.education.radiusM ?? 500) / 1000
                );
                return note ? (
                  <p className="sr-body-muted" style={{ marginTop: 10, marginBottom: 0 }}>
                    {note}
                  </p>
                ) : null;
              })()}
              {snapshot.education.topByCategory?.map((block, idx) => (
                <div key={idx} style={{ marginTop: 16 }}>
                  <div className="sr-edu-subtitle">{block.category} — najbliže</div>
                  <DataTable
                    columns={[
                      { key: 'name', label: 'Naziv' },
                      { key: 'distanceM', label: 'Udaljenost', align: 'right' },
                    ]}
                    rows={block.rows?.map((r) => ({
                      name: r.name,
                      distanceM: r.distanceM != null ? `${r.distanceM} m` : '—',
                    })) || []}
                  />
                </div>
              ))}
            </SubSection>
          )}

          {/* 1.4 Pokrivenost prostora parkovima i drvećem */}
          {hasGreen && (
            <SubSection title="1.4 Pokrivenost prostora parkovima i drvećem">
              {/* ISTA komponenta koju crta i kupčeva `/analiza`
                  (PLAN-analiza-v4, BLOK C3). */}
              <GreenCoverage coverage={snapshot.greenCoverage} />
            </SubSection>
          )}

          {/* 1.5 Teritorijalna pripadnost, blizina značajnih objekata i rizici.
              Sadržaj crta `report/ZonesAndRisks` — ISTA komponenta koju crta i
              kupčeva `/analiza` (PLAN-analiza-v4, BLOK C2). Ranije je ovdje
              stajalo pet inline tablica; kupčeva stranica nije imala nijednu, a
              druga verzija bi značila dva odgovora na „čemu ova adresa
              pripada". */}
          {(hasZones || hasPlannedProjects) && (
            <SubSection title="1.5 Teritorijalna pripadnost i rizici lokacije">
              <ZonesAndRisks
                zoneChecks={snapshot.zoneChecks}
                environmentalRisks={snapshot.environmentalRisks}
                locationNotes={snapshot.locationNotes}
                earthquake={snapshot.earthquake}
                plannedZones={snapshot.plannedZones}
              />
              {/* Planirani gradski zahvati — gotove rečenice iz modela
                  (`plannedProjects[].text`), iste kao u Wordu i PDF-u. Javni
                  link ne slijedi konfiguraciju sekcija (AGENTS.md), pa ovdje
                  nema brave: ispisuje se ono što je u snimci. */}
              <PlannedProjects items={snapshot.plannedProjects} />
            </SubSection>
          )}

          {/* 1.6 — buka; naslov iz jedne konstante (A7.2), kao u svakom rendereru */}
          {hasNoise && (
            <SubSection title={`1.6 ${ZAGREB_SKB_NOISE_TITLE_HR} na lokaciji`}>
              {snapshot.noiseSkb.error && !snapshot.noiseSkb.noiseRazinaDb ? (
                <p style={{ color: '#b91c1c', margin: 0 }}>Greška pri upitu: {snapshot.noiseSkb.error}</p>
              ) : (
                <>
                  <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 12 }}>
                    Razina u decibelima (dB) prema WMS sloju u točki analize
                    {snapshot.noiseSkb.lat != null && snapshot.noiseSkb.lng != null
                      ? ` · ${Number(snapshot.noiseSkb.lat).toFixed(5)}, ${Number(snapshot.noiseSkb.lng).toFixed(5)}`
                      : ''}
                  </p>
                  <div className="sr-table-wrap">
                    <table className="sr-table">
                      <thead>
                        <tr>
                          <th>Tip prometa</th>
                          {ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => (
                            <th
                              key={ts}
                              style={{
                                textAlign: 'right',
                                fontWeight: ts === (snapshot.noiseSkb.timeSlot || '') ? 800 : 600,
                                color: ts === (snapshot.noiseSkb.timeSlot || '') ? '#0f172a' : '#64748b',
                              }}
                            >
                              {ts}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {ZAGREB_SKB_TRANSPORT_ORDER.map((tk) => (
                          <tr key={tk}>
                            <td>{snapshot.noiseSkb.transportLabels?.[tk] || tk}</td>
                            {ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => {
                              const v = snapshot.noiseSkb.noiseRazinaDb[tk]?.[ts];
                              return (
                                <td key={ts} style={{ textAlign: 'right' }}>
                                  {formatSkbDbCell(v, i18n.language)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {snapshot.noiseSkb.attribution && (
                    <p className="sr-body-muted" style={{ marginTop: 12, marginBottom: 0, fontSize: '0.7rem' }}>
                      {snapshot.noiseSkb.attribution}
                    </p>
                  )}
                </>
              )}
            </SubSection>
          )}

          {/* 1.7 Informativni slojevi */}
          {hasInfoLayers && (
            <SubSection title="1.7 Informativni slojevi">
              {/* ISTA komponenta koju crta i kupčeva `/analiza`
                  (PLAN-analiza-v4, BLOK C5). Prijevodi se PREDAJU, jer kupčeva
                  stranica nema `i18n` kontekst. */}
              <InfoLayers
                layers={snapshot.informationLayers}
                hint={t('sharedReport.informationLayersHint', 'Slojevi označeni kao informativni — ne ulaze u izračun ocjene, ali nose kontekstualne podatke za lokaciju (npr. namjena prostora, status zone, napomene).')}
                badge={t('sharedReport.informationLayersBadge', 'INFO · ne utječe na ocjenu')}
                insideLabel={t('sharedReport.informationLayersInside', 'Unutar zone')}
                outsideLabel={t('sharedReport.informationLayersOutside', 'Izvan zone')}
              />
            </SubSection>
          )}
        </SectionCard>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 2 — PROMETNA POVEZANOST LOKACIJE
            ═══════════════════════════════════════════════════════════════ */}
        {hasTransport && (
          <SectionCard title="2. Prometna povezanost lokacije" id="sr-s2">
            {/* Smjerovi grada × doba dana — ISPISUJE se iz modela; Word i PDF
                čitaju isto polje. Centar je prvi redak, pa web nema zasebnu
                tablicu „Udaljenost do centra" (bila bi ista brojka dvaput). */}
            {hasConnections && (
              <SubSection title="Povezanost s ključnim točkama grada">
                <ReportBarChart chart={connectionsChart} />
                <CityConnections connections={snapshot.cityConnections} />
              </SubSection>
            )}
            {/* Najbliža stajališta (BLOK D1). Do sada ih je imala samo kupčeva
                `/analiza`, jer je jedina znala računati — snimka ih sada nosi,
                pa ih dobivaju svi renderi. Stoje PRIJE puta do posla: prvo
                „ima li tramvaj", pa tek onda „koliko do posla". */}
            {snapshot?.transitStops?.length > 0 && (
              <SubSection title="2.1 Najbliža stajališta javnog prijevoza">
                <TransitStops stops={snapshot.transitStops} />
              </SubSection>
            )}
            {(snapshot.commute || []).map((job, ji) => (
              <SubSection
                key={ji}
                title={snapshot.commute.length === 1
                  ? `2.1 Prometna povezanost sa ${job.label?.toLowerCase() || 'odredištem'}`
                  : `2.${ji + 1} Prometna povezanost sa ${job.label?.toLowerCase() || 'odredištem'}`
                }
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: '0.9rem', color: '#374151', marginBottom: 8 }}>
                  {job.car && <span>Automobil: {decHr(job.car.km)} km · {job.car.duration}</span>}
                  {job.walk && <span>Pješice: {decHr(job.walk.km)} km · {job.walk.duration}</span>}
                </div>

                <CommuteJobMap
                  home={job.home}
                  work={job.work}
                  carRouteCoords={job.carRouteCoords}
                  walkRouteCoords={job.walkRouteCoords}
                />

                {job.transitSchedules?.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                      Javni prijevoz u različito doba dana
                    </div>
                    {/* Ista komponenta koju crta i kupčeva `/analiza`
                        (PLAN-analiza-v3, BLOK D2). Ovdje je nekad stajao
                        inline `DataTable`; dvije verzije istih stupaca značile
                        bi dva voznog reda za isti stan. */}
                    <TransitScheduleTable schedules={job.transitSchedules} />
                  </div>
                )}

                {job.carSchedules?.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                      Prometne prognoze za automobil
                    </div>
                    {/* ISTA komponenta koju crta i kupčeva `/analiza`. */}
                    <TrafficForecastTable schedules={job.carSchedules} />
                  </div>
                )}
              </SubSection>
            ))}
          </SectionCard>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 3 — TRŽIŠNA PROCJENA CIJENE KVADRATNOG METRA
            ═══════════════════════════════════════════════════════════════ */}
        {snapshot?.marketNote && (
          <SectionCard title="3. Tržišni kontekst — tražene cijene kvadratnog metra" id="sr-s3">
            {snapshot.market?.hasMedian && (
              <>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a' }}>
                    {snapshot.market.medianPricePerM2Formatted}
                  </span>
                  <span className="sr-body-muted">
                    {snapshot.market.statLabel || 'medijan'} · {snapshot.market.propertyTypeLabel.toLowerCase()} · {snapshot.market.areaLabel}
                    {snapshot.market.scopeLabel ? ` (${snapshot.market.scopeLabel})` : ''}
                  </span>
                </div>
                <DataTable
                  columns={[
                    { key: 'k', label: 'Pokazatelj' },
                    { key: 'v', label: 'Vrijednost', align: 'right' },
                  ]}
                  rows={[
                    {
                      k: `${(snapshot.market.statLabel || 'medijan').replace(/^./, (c) => c.toUpperCase())} tražene cijene`,
                      v: snapshot.market.medianPricePerM2Formatted,
                    },
                    { k: 'Uobičajeni raspon (P25–P75)', v: snapshot.market.rangeFormatted || '—' },
                    { k: 'Područje', v: `${snapshot.market.areaLabel} (${snapshot.market.scopeLabel})` },
                    { k: 'Broj oglasa u uzorku', v: String(snapshot.market.listingCount) },
                    { k: 'Razdoblje', v: snapshot.market.period || '—' },
                    { k: 'Osnova', v: snapshot.market.priceBasis },
                  ]}
                />
                <div style={{ marginTop: 16 }}>
                  <PriceRangeChart chart={priceChart} />
                </div>
              </>
            )}
            <p className="sr-body-muted">{snapshot.marketNote}</p>
          </SectionCard>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 4 — ZAKLJUČAK I OPĆI DOJAM LOKACIJE
            ═══════════════════════════════════════════════════════════════ */}
        <SectionCard title="4. Zaključak i opći dojam lokacije" id="sr-s4">
          {/* 4.0 Verdict — the sentence that reads the score back.
              Lived only in the PDF for a long time; the shared link showed a
              number and a percentile and left the reader to interpret them. */}
          {snapshot?.conclusion?.verdict?.text && (
            <p className="sr-body-text" style={{ fontWeight: 600, marginTop: 0 }}>
              {snapshot.conclusion.verdict.text}
            </p>
          )}

          {/* Expert comment */}
          {snapshot?.expertComment && (
            <div style={{ marginBottom: 18 }}>
              <p className="sr-body-text">{snapshot.expertComment}</p>
            </div>
          )}

          {/* Zone percentile context */}
          {/* Model vraća samo zone koje izvještaj drugdje ne izgovara — zona
              adrese već stoji u „Rang lokacije" gore (`widerContext`). Stare
              snimke polje nemaju i crtaju sve zone kao prije. */}
          {(() => {
            const zp = snapshot && 'widerContext' in snapshot
              ? snapshot.widerContext?.zonePercentiles
              : snapshot?.zonePercentiles;
            return zp && typeof zp === 'object' ? (
              <SubSection title="Pozicija u širem kontekstu">
                <ZonePercentiles zonePercentiles={zp} />
              </SubSection>
            ) : null;
          })()}

          {/* „Što to znači u praksi" više nema vlastiti popis (A1): SWOT niže
              nosi SVE — Snage/Slabosti su sada rečenice s dokazom, pa bi
              zasebni popis bio doslovno isto, dvaput. */}

          {/* ── 4.x Blokovi iz modela ────────────────────────────────────
              These come from utils/reportConclusion.js and reportCompare.js,
              the same functions the Word file and the PDF render. Until now
              the shared link was the shallowest of the three: it had the
              expert comment and the pros/cons, and nothing else. */}

          {/* 15-minute neighbourhood */}
          {snapshot?.walkability?.rows?.some((r) => r.t5 || r.t10 || r.t15) && (
            <SubSection title="15-minutna četvrt — esencijali pješice">
              <WalkabilityTable walkability={snapshot.walkability} />
            </SubSection>
          )}

          {/* 3D okolina sa sjenama.
              Iznad osunčanosti namjerno: prvo se vidi ŠTO stoji oko zgrade, pa
              tek onda brojke koje iz toga slijede. Sekcija izostaje kad snimka
              nema scenu (stariji linkovi, ili Overpass nije odgovorio pri
              dijeljenju) — bez praznog okvira. */}
          {snapshot?.scene?.buildings?.length > 0 && (
            <SubSection title="Okolina u 3D — sjene susjednih zgrada">
              <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 4, fontSize: '0.78rem' }}>
                Pomakni klizače za doba dana i godine. Zgrada koja je predmet analize je narančasta,
                isprekidani krug pokazuje dokle su susjedi uzeti u obzir.
              </p>
              <Report3DMap scene={snapshot.scene} />
            </SubSection>
          )}

          {/* Osunčanost odabrane strane — samo kad je korisnik uključio na karti.
              Traka po mjesecima umjesto tablice: web podnosi grafiku koju DOCX
              i PDF ne, a brojka je ista jer dolazi iz istog polja modela. */}
          {snapshot?.solar && (
            <SubSection title={solarSectionTitle(snapshot.solar)}>
              <SolarMonthlyBars solar={snapshot.solar} />
            </SubSection>
          )}

          {/* Lifestyle profiles */}
          {snapshot?.conclusion?.profiles?.length > 0 && (
            <SubSection title="Najbolji profil korisnika">
              <ProfilesTable profiles={snapshot.conclusion.profiles} />
            </SubSection>
          )}

          {/* SWOT */}
          {snapshot?.conclusion?.swot && (
            <SubSection title="SWOT — sažetak lokacije">
              <SwotGrid swot={snapshot.conclusion.swot} />
            </SubSection>
          )}

          {/* Audience fit */}
          {(snapshot?.conclusion?.audience?.idealFor?.length > 0 ||
            snapshot?.conclusion?.audience?.notIdealFor?.length > 0) && (
            <SubSection title="Za koga je ova lokacija">
              <AudienceFit audience={snapshot.conclusion.audience} />
            </SubSection>
          )}

          {/* A/B/C comparison — null unless at least two locations were analysed */}
          {snapshot?.locationCompare && (
            <SubSection title="Usporedba lokacija">
              <table className="sr-table">
                <thead>
                  <tr>
                    {snapshot.locationCompare.indicatorHeaders.map((h, i) => <th key={i}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {snapshot.locationCompare.indicatorRows.map((row, i) => (
                    <tr key={i}>{row.map((c, j) => <td key={j}>{c}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </SubSection>
          )}

          {/* Context compare */}
          {snapshot?.contextCompare?.dimensions?.length > 0 && (
            <SubSection title="Usporedba (kontekst)">
              <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 8, fontSize: '0.78rem' }}>
                {snapshot.contextCompare.intro}
              </p>
              <ul className="sr-list-plain">
                {snapshot.contextCompare.dimensions.map((d) => <li key={d.key}>{d.text}</li>)}
              </ul>
            </SubSection>
          )}

          {/* Closing sentence */}
          {snapshot?.closingSummary && (
            <p className="sr-body-text" style={{ fontStyle: 'italic', marginBottom: 0 }}>
              {snapshot.closingSummary}
            </p>
          )}
        </SectionCard>

        {/* ═══════════════════════════════════════════════════════════════
            SECTION 5 — IZVORI PODATAKA I OBVEZATNOST IZVJEŠĆA
            ═══════════════════════════════════════════════════════════════ */}
        <SectionCard title="5. Izvori podataka i obvezatnost izvješća" id="sr-s5">
          <SourcesNote disclaimers={snapshot?.disclaimers} />
        </SectionCard>

        {/* ── FOOTER ──────────────────────────────────────────────────── */}
        <div className="sr-footer">
          <p style={{ margin: 0, color: '#9ca3af', fontSize: '0.75rem' }}>
            Generirano: {new Date(report.createdAt).toLocaleDateString('hr-HR')}
            {report.expiresAt && ` · Istječe: ${new Date(report.expiresAt).toLocaleDateString('hr-HR')}`}
          </p>
          <p style={{ margin: '4px 0 0 0', color: '#9ca3af', fontSize: '0.75rem' }}>
            &copy; DreamDwell &middot; app.mapzez.com
          </p>
        </div>
      </main>
    </div>
  );
};

export default SharedReportView;
