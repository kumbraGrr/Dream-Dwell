import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Report3DMap from './Report3DMap';
import { findBuildingAtPoint } from '../utils/osmBuildings';
/* Tlocrti idu kroz LANAC IZVORA, ne ravno na Overpass: prvo naša baza
   (izmjerene visine), pa tek ako ondje nema pokrivenosti — OpenStreetMap. */
import { fetchBuildingsForScene } from '../utils/buildingSources';
import {
  fetchCustomerPoints,
  fetchCustomerPolygons,
  fetchCustomerNoise,
  fetchCustomerScores,
  categoryMetaFromGroups,
  fetchCustomerContours,
  groupItemsFromPoints,
  fetchCustomerCommute,
  fetchCustomerTripPlan,
  fetchCustomerClosestServices,
  fetchCustomerBuildingHeights,
  customerHeaders,
} from '../utils/customerSession';
/* Vozni redovi — ISTI izračun koji radi i interni alat (`Details.js`).
   Mrežni poziv se predaje, pa izračun ne zna ni za Keycloak ni za propusnicu. */
import { buildOtpSchedules } from '../utils/otpSchedules';
import {
  ZAGREB_SKB_TRANSPORT_ORDER,
  ZAGREB_SKB_TRANSPORT_LABELS_HR,
  ZAGREB_SKB_TIME_SLOT_VALUES,
  ZAGREB_SKB_NOISE_TITLE_HR,
} from './map/MapConstants';
/* Jedan zapis razine buke (A7.2): `formatSkbDbCell` dijele sva četiri
   renderera — `toFixed(1)` ovdje pisao je „75.0 dB" na hrvatskoj stranici i
   prisiljavao decimalu koju izvor (razred ≥ 75) nema. */
import { formatSkbDbCell } from '../utils/wmsSkbFormat';
import { buildReportModel } from '../utils/reportModel';
import { buildSceneSnapshot } from '../utils/reportScene';
/* Iste prikazne komponente koje crta `/report/:id` (faza E). Kupčeva stranica
   je četvrti renderer istog modela — ako ovdje ikad zatreba vlastita verzija
   neke od ovih tablica, to je znak da se razilaze, ne da treba kopija. */
import {
  ScoreGrid, WalkabilityTable, SwotGrid, ProfilesTable, ReadOnlyMap, SunExposurePanel,
  AudienceFit, ZonePercentiles, SourcesNote, TransitStops,
  TransitScheduleTable, ZonesAndRisks, ClosestServices, GreenCoverage, InfoLayers,
  TrafficForecastTable, ReportBarChart, PriceRangeChart, KeyFindings, PlannedProjects,
} from './report';
/* Grafikoni — isti opis koji crtaju Word, PDF i `/report/:id`. */
import { walkReachChart, marketRangeChart } from '../utils/reportCharts';
import { transitCategoryIdSet } from '../utils/transitStops';
/* Poligoni koje stranica već dohvaća za kartu — presloženi u oblik koji model
   čita. Bez ovoga su teritorijalna pripadnost, potres i planirane zone prazne,
   iako je podatak već na ekranu (PLAN-analiza-v4, BLOK C2). */
import { flattenPolygonGroups, locationNotesFromGroups, polygonCategoryItems } from '../utils/customerPolygons';
/* Pokrivenost po sloju — isti izračun koji radi i interni alat. Ulaz su isti
   poligoni; bez njega je sekcija 1.4 prazna, a `greenCoveragePercent` (ulaz u
   stručni komentar i zaključak) nula. */
import { buildCoverageByConfiguration } from '../utils/polygonCoverage';
/* Isti izvod adrese koji rabe PDF, DOCX i snimka izvještaja. Bez njega je
   ekran s kojeg je dokument naručen pisao sirovi ispis geokodera, a sam
   dokument „Ilica 100" — razlika koju nitko nije primijetio jer je svaka
   strana za sebe izgledala ispravno. */
import { formatAddressLabel } from '../utils/addressLabel';
/* Jedan redak po nazivu, uz brojanje RAZLIČITIH točaka — više konfiguracija
   dijeli isto prikazno ime i vraća iste sadržaje. */
import { summarizePointGroups } from '../utils/pointGroupSummary';
import { zoneCardHasFindings } from '../utils/buildShareReportSnapshot';
/* Učitavatelj s pravim napretkom: prsten + koraci po dohvatima (`feeds`). */
import AnalysisLoader from './AnalysisLoader';
import { formatScore } from './report/scoreScale';
import { decHr } from '../utils/hrFormat';
import './CustomerResultScreen.css';

/**
 * Ekran s rezultatima za kupca — zaseban prikaz preko karte.
 *
 * PRAVILO KOJE SE NE SMIJE PREKRŠITI
 * ──────────────────────────────────
 * **Nijedna kontrola koja mijenja podatke.** Nema postavki, nema uređivanja
 * napomena, nema poveznica na Manager. Dopušteno je ono što je gledanje:
 * skrolanje, otvaranje sekcija, klizači vremena na 3D karti (oni mijenjaju
 * prikaz, ne podatak) i zatvaranje ekrana.
 *
 * Unos odredišta za put do posla JE iznimka, i to promišljena: on ništa ne
 * sprema, nego postavlja pitanje — „koliko mi treba odavde do tamo". Granica
 * nije „ima li polje za unos" nego „ostaje li išta promijenjeno kad kupac
 * ode". Ovdje ne ostaje.
 *
 * ŠTO SE PRIKAZUJE OVISI O `enabledSections`
 * ──────────────────────────────────────────
 * Popis dolazi s backenda i već je presjek globalne konfiguracije i prava tog
 * kupca. Sekcija koje nema u popisu **jednostavno nema** — bez poruke „nemate
 * pristup", jer bi ona kupcu rekla što postoji a on nema.
 *
 * BRAVA IDE NA SVAKI BLOK, I NA ONAJ IZRAČUNAT U PREGLEDNIKU
 * ─────────────────────────────────────────────────────────
 * Sekcije stižu na ekran dvama putevima, i razlika je bila rupa:
 *
 * • Sekcije s vlastitim endpointom (buka, izokrone, cijene, 3D, put do posla)
 *   backend zaključava sam — `RequiresSection` vrati `section_disabled` i
 *   podatak nikad ne krene.
 * • Ocjene, zaključak, SWOT, profili, 15-minutna četvrt i stručni komentar
 *   NEMAJU svoj endpoint. Računaju se OVDJE, iz `buildReportModel`, nad
 *   podacima koje kupac ionako smije dohvatiti. Backend ih zato ne može
 *   zaustaviti — a bez provjere u renderu prikazivali su se i kupcu kojem su
 *   ugašeni, dakle točno ono što se plaća.
 *
 * Zašto se ne zatvore i na backendu: zaključak i SWOT hrane se ocjenama, pa bi
 * gašenje `Score/calculate-science` kupcu s ugašenim `category_scores` ubilo i
 * ono što JEST platio. Vrijedi isto pravilo kao za POI kategorije — ocjenjuje
 * se nad svime, prikazuje ono što je plaćeno.
 */

const has = (sections, key) => Array.isArray(sections) && sections.includes(key);

/* Razredi doba dana dolaze iz JEDNOG popisa (A7.3) — `ZAGREB_SKB_TIME_SLOT_VALUES`
   u MapConstants. Ručna kopija `ZAGREB_SKB_TIME_SLOT_VALUES` je tiho zaostajala: nova klasa u
   konstanti nikad ne bi stigla na kupčev ekran. */

/**
 * Koliko se najdulje čeka prije nego se rezultat pokaže bez obzira na sve.
 *
 * ZAŠTO UOPĆE POSTOJI GORNJA GRANICA
 * ──────────────────────────────────
 * Ekran čeka da se SVI dohvati slegnu pa tek onda pokazuje rezultat — inače
 * kupac gleda kako se sekcije pojavljuju jedna po jedna, ocjena se mijenja pod
 * prstom i „nema stajališta" stoji pet sekundi prije nego stajališta stignu.
 *
 * Ali čekanje na sve je opasno na jedan tih način: dovoljno je da netko doda
 * novi dohvat i zaboravi ga prijaviti kao gotovog, i plaćena analiza zauvijek
 * ostaje pod vrtuljkom — na ekranu kupca, ne u testu. Zato ovdje stoji tvrda
 * granica: nakon nje se prikazuje ono što je stiglo. Sekcije koje kasne i dalje
 * se dopune same kad stignu.
 */
const REVEAL_TIMEOUT_MS = 20000;

/**
 * Dohvati na koje se čeka prije prvog prikaza.
 *
 * Popis je IZRIČIT, ne izveden iz onoga što se zateklo u `feeds`: izveden bi se
 * sam skratio čim netko zaboravi prijaviti novi dohvat, i pravilo bi tiho
 * prestalo vrijediti baš u trenutku kad je prekršeno. Ovako novi dohvat mora
 * ovdje ući rukom — a dok nije, granica čekanja ga ionako pokrije.
 *
 * Svaki od ovih ključeva prijavljuje „done" I KAD SE PRESKAČE (sekcija nije
 * plaćena), jer se ono što se ne dohvaća ne smije ni čekati.
 */
const REQUIRED_FEEDS = ['points', 'scores', 'contours', 'model', 'polygons', 'services', 'noise', 'scene'];

/** Minute → „42 min" / „1 h 05 min". Isti oblik kao u prodanom izvještaju. */
const formatMinutes = (m) => {
  if (m == null || Number.isNaN(m)) return '—';
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(Math.round(m % 60)).padStart(2, '0')} min`;
};

/**
 * ID sekcije za sadržaj (zadatak 5).
 *
 * ⚠ IZVEDEN IZ KLJUČA, NE IZ NASLOVA. Naslovi su tekst koji se mijenja (danas
 * „Tržišna cijena", sutra „Cijene u kvartu"), a ključevi su stabilni — to je
 * cijeli razlog zašto `config/reportSections.js` postoji. Sidro izvedeno iz
 * naslova pukne pri prvoj promjeni formulacije, i to tiho: poveznica ostane,
 * samo više ne vodi nikamo.
 *
 * Većina ključeva je iz kataloga. Četiri sekcije nemaju svoj katalozni ključ
 * jer nisu zasebne stavke ponude nego dijelovi ekrana (`location`,
 * `closest_services`); one nose lokalni ključ istog oblika. Ako neka od njih
 * jednom dobije ključ u katalogu, mijenja se SAMO ovdje.
 */
const secDomId = (key) => `crs-sec-${key}`;

const CustomerResultScreen = ({
  analysis,
  token,
  onClose,
  onSnapshot,
  initialDestination = '',
  /** `{ lat, lon }` odabranog prijedloga za `initialDestination`, ili null. */
  initialDestinationPoint = null,
  /** Tekst obavijesti „beta verzija" iz sesije, ili null. */
  betaNotice = null,
}) => {
  const [points, setPoints] = useState(null);
  const [pointsState, setPointsState] = useState('idle');
  /* Poligoni pokrivenosti — SAMO za kartu. Ne ulaze ni u ocjenu ni u model;
     ulaz u ocjenjivanje gradi backend sam (BLOK 2). */
  const [polygons, setPolygons] = useState(null);
  const [noise, setNoise] = useState(null);
  const [scores, setScores] = useState(null);
  const [model, setModel] = useState(null);
  const [contours, setContours] = useState([]);
  // 'loading' | 'ready' | 'omitted' | 'expired' | 'failed' — kvar se ne smije
  // zamrznuti kao "nema izokrona", jer bi 15-minutna četvrt ostala 0/6.
  const [contoursState, setContoursState] = useState('loading');
  const [scene, setScene] = useState(null);
  const [sceneState, setSceneState] = useState('idle');
  /* Odabrana strana zgrade. Živi OVDJE, a ne u ploči osunčanosti, jer je gledaju
     dvije komponente: ploča računa sate sunca za tu stranu, a 3D karta je
     ističe na zgradi. Dvije kopije stanja značile bi da karta pokazuje jednu
     plohu, a brojka govori o drugoj. */
  const [facadeAz, setFacadeAz] = useState(null);
  /* Mjesec dana odabranog na 3D karti (Ljeto/Jesen/Zima/Proljeće i klizač
     dana). Isti razlog kao za `facadeAz`: bira ga karta, a ploča osunčanosti
     ispod nje pokazuje sate za taj mjesec. */
  const [sceneMonth, setSceneMonth] = useState(null);

  /* Stanje svakog dohvata: 'loading' → 'done'. Ključ koji nikad ne stigne do
     „done" drži vrtuljak — zato postoji `REVEAL_TIMEOUT_MS`. */
  const [feeds, setFeeds] = useState({});
  const markFeed = useCallback((key, value) => {
    setFeeds((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  // Put do posla
  const [commuteJobs, setCommuteJobs] = useState([]);
  const [destination, setDestination] = useState('');
  const [commuteRunning, setCommuteRunning] = useState(false);
  const [commuteError, setCommuteError] = useState(null);
  const [commuteExhausted, setCommuteExhausted] = useState(false);
  /* Koliko je odredišta još dopušteno. Broj javlja BACKEND
     (`remainingDestinations`), ne preglednik — granica se provodi ondje
     (`Customer:MaxCommuteDestinations`, zadano 3) i ovdje se samo prikazuje.
     Vlastito brojanje bi značilo da sučelje tvrdi jedno, a server radi drugo. */
  const [remainingDestinations, setRemainingDestinations] = useState(null);
  const [transitRunning, setTransitRunning] = useState(false);

  /* Najbliže javne usluge (BLOK C1). Vlastito stanje, jer stižu iz zasebnog
     poziva i kasnije od POI-ja — model se s njima pregradi kad dođu. */
  const [closestServices, setClosestServices] = useState(null);

  /* Sadržaji po nazivu — bez sedam redaka „Kulturna i povijesna mjesta". */
  const pointSummary = useMemo(() => summarizePointGroups(points), [points]);

  /* „Ilica 100, Zagreb" umjesto punog ispisa geokodera. */
  const addressLabel = useMemo(
    () => formatAddressLabel(analysis?.addressDetails, analysis?.resolvedAddress)
      || 'Odabrana lokacija',
    [analysis]
  );

  const canSee3d = useMemo(
    () => has(analysis?.enabledSections, 'map_3d'),
    [analysis]
  );

  const canSeeCommute = useMemo(
    () => has(analysis?.enabledSections, 'commute_jobs'),
    [analysis]
  );

  /* Semantičke oznake kategorija — jedan izvor za model, kartu i javni prijevoz.
     Prije je ovo živjelo unutar efekta koji gradi model, pa bi svaki drugi
     korisnik oznaka morao pozvati istu funkciju ponovo; dvije verzije iste
     mape značile bi da kategorija na karti nije prijevoz, a u tablici jest. */
  const categoryMetaById = useMemo(() => categoryMetaFromGroups(points), [points]);

  /* Kategorije javnog prijevoza — po njima se odlučuje hoće li se sekcija
     „Javni prijevoz" uopće ponuditi. Sekcija s naslovom i rečenicom „nema
     stajališta" kad prijevoz nije ni dohvaćen bila bi netočna tvrdnja. */
  const transitCategoryIds = useMemo(
    () => transitCategoryIdSet(points, categoryMetaById),
    [points, categoryMetaById]
  );

  /* Sekcije bez vlastitog endpointa — jedina brava im je ova.
     Ključevi su iz kataloga (`src/config/reportSections.js`); tipfeler ovdje
     znači sekcija koja se nikad ne prikaže, pa ih čuva test uz katalog. */
  const can = useMemo(() => {
    const s = analysis?.enabledSections;
    return {
      scores: has(s, 'category_scores'),
      verdict: has(s, 'impression'),
      swot: has(s, 'swot'),
      profiles: has(s, 'lifestyle_profile'),
      walkability: has(s, 'walkability_15min'),
      expert: has(s, 'expert_comment'),
      // Karta i izokrone na njoj su DVIJE stavke ponude: kupac može dobiti
      // pregled lokacije bez dosega pješice, i obrnuto. Zato dva ključa, ne
      // jedan — spajanje bi prodalo jedno, a dalo oboje.
      map: has(s, 'map_overview'),
      isochrones: has(s, 'iso_maps'),
      polygons: has(s, 'polygon_coverage'),
      audience: has(s, 'who_is_it_for'),
      practice: has(s, 'practice_meaning'),
      widerContext: has(s, 'wider_context'),
      sources: has(s, 'sources'),
      transit: has(s, 'public_transport'),
      zones: has(s, 'zones_membership'),
      // Planirani zahvati imaju i backend bravu (`RequiresSection` na
      // `/PlannedProject/near`), ali model ih gradi u pregledniku — pa i ovu.
      planned: has(s, 'planned_projects'),
      greenery: has(s, 'parks_greenery'),
      infoLayers: has(s, 'info_layers'),
      traffic: has(s, 'traffic_forecasts'),
    };
  }, [analysis]);

  /* Pokrivenost se računa iz istih poligona, pa ide uz njih. Izdvojeno u
     `useMemo` jer ulazi i u model (kroz `buildReportModel`) i u uvjet
     prikaza — dva poziva iste funkcije značila bi dvije liste. */
  const flatPolygons = useMemo(() => flattenPolygonGroups(polygons), [polygons]);

  const coverageByConfiguration = useMemo(
    () => buildCoverageByConfiguration(flatPolygons, categoryMetaById),
    [flatPolygons, categoryMetaById]
  );

  /* Kartica pripadnosti nosi pet nezavisnih tablica; prikazuje se ako BAREM
     JEDNA ima sadržaj. Sama komponenta se zna sakriti, ali naslov je ovdje —
     bez ove provjere bi kupac dobio karticu „Teritorijalna pripadnost i
     rizici" s ničim ispod, što se čita kao „ničemu ne pripada i ništa joj ne
     prijeti", a to je tvrdnja koju nitko nije provjerio. */
  /* Cijela odluka je u modelu — `zoneCardHasFindings`. Ovdje je stajao popis
     uvjeta spojenih s `||`, i upravo je zato prvi popravak bio nepotpun:
     popravio sam `zoneChecks`, a karticu je otvarao `environmentalRisks`. */
  const hasZoneContent = zoneCardHasFindings(model);

  /* Kartica „Zaključak" nosi tri odvojene stavke ponude (verdikt, SWOT,
     profili). Prikazuje se ako je BAREM JEDNA plaćena — inače bi kupac koji je
     kupio samo SWOT dobio praznu karticu s naslovom. */
  const showConclusionCard =
    (can.verdict && (model?.conclusion?.verdict?.text || model?.closingSummary))
    || (can.swot && model?.conclusion?.swot)
    || (can.profiles && model?.conclusion?.profiles?.length > 0)
    || (can.practice && (model?.pros?.length > 0 || model?.cons?.length > 0))
    || (can.audience && (model?.conclusion?.audience?.idealFor?.length > 0
      || model?.conclusion?.audience?.notIdealFor?.length > 0))
    || (can.widerContext && model?.zonePercentiles);

  /* 3D okolina se gradi u trenutku, ne iz zamrznute snimke.
     Na `/report/:id` scena je zamrznuta jer je izvještaj snimka; ovdje je
     analiza živa, pa tlocrti dolaze iz Overpassa sada. Ako padne, sekcija
     izostane — analiza se zbog toga ne prekida. */
  useEffect(() => {
    if (!canSee3d || !analysis || !token) {
      setScene(null);
      // Sekcija koja se ne dohvaća se ni ne čeka.
      markFeed('scene', 'done');
      return undefined;
    }
    let cancelled = false;
    setSceneState('loading');
    markFeed('scene', 'loading');

    (async () => {
      try {
        const radiusM = 250;
        const { buildings, source } = await fetchBuildingsForScene({
          lat: analysis.lat,
          lon: analysis.lon,
          radiusM,
          // Dohvat se PREDAJE: lanac izvora ne zna za propusnicu ni za token,
          // pa isti kod hrani i interni alat.
          fetchFromDb: ({ lat, lon, radiusM: r }) => fetchCustomerBuildingHeights(
            token, analysis.analysisId, { lat, lon, radiusM: r }
          ),
        });
        if (cancelled) return;
        const subject = findBuildingAtPoint(buildings, analysis.lon, analysis.lat);
        const built = buildSceneSnapshot({
          buildings,
          anchor: { lat: analysis.lat, lon: analysis.lon },
          radiusM,
          subjectBuildingId: subject?.id ?? null,
          source,
        });
        if (cancelled) return;
        setScene(built);
        setSceneState(built ? 'ready' : 'empty');
      } catch (err) {
        if (cancelled) return;
        /* Prije je ovdje stajao goli `catch {}`. Sekcija bi tada nestala bez
           ijednog traga — ni na ekranu, ni u konzoli — pa je jedini simptom bio
           „ne vidim 3D karte", bez načina da se sazna zbog čega.

           Dovde se dolazi tek kad padnu OBA izvora: pad baze `fetchBuildingsForScene`
           sam hvata i prelazi na Overpass. */
        // eslint-disable-next-line no-console
        console.warn('3D okolina nije dohvaćena ni iz baze ni s Overpassa', err);
        setSceneState('failed');
      } finally {
        if (!cancelled) markFeed('scene', 'done');
      }
    })();

    return () => { cancelled = true; };
  }, [analysis, token, canSee3d, markFeed]);

  /* Sadržaji u okolici. Backend već filtrira retke po sekcijama koje je kupac
     platio, pa se ovdje ništa dodatno ne prosijava — inače bi postojale dvije
     brave koje se mogu raziću. */
  useEffect(() => {
    if (!analysis || !token) {
      markFeed('points', 'done');
      return undefined;
    }
    let cancelled = false;
    setPointsState('loading');
    markFeed('points', 'loading');

    (async () => {
      const res = await fetchCustomerPoints(token, analysis.analysisId, analysis.lat, analysis.lon);
      if (cancelled) return;
      markFeed('points', 'done');
      if (res.data) {
        setPoints(Array.isArray(res.data) ? res.data : []);
        setPointsState('ready');
      } else if (res.omitted) {
        setPointsState('omitted');   // sekcija nije plaćena — tiho izostavi
      } else if (res.expired) {
        setPointsState('expired');
      } else {
        setPointsState('failed');
      }
    })();

    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* Poligoni pokrivenosti za kartu. Dohvaćaju se samo kad su plaćeni: poziv
     koji nitko neće vidjeti je potrošena kvota čitanja i sekunda čekanja.
     Neuspjeh je tih — karta bez zona je i dalje karta. */
  useEffect(() => {
    if (!analysis || !token || !has(analysis.enabledSections, 'polygon_coverage')) {
      markFeed('polygons', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('polygons', 'loading');
    (async () => {
      const res = await fetchCustomerPolygons(token, analysis.analysisId, analysis.lat, analysis.lon);
      if (cancelled) return;
      if (res.data) setPolygons(Array.isArray(res.data) ? res.data : []);
      markFeed('polygons', 'done');
    })();
    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* Najbliže javne usluge — hitna, ljekarna, policija, vatrogasci.

     Endpoint je kupcu bio otvoren i prije; stranica ga jednostavno nije zvala,
     pa je sekcija u prodanom izvještaju postojala a na `/analiza` ne. Brava je
     na retku (`objects_in_reach`), pa kupac koji tu sekciju nije platio dobije
     prazan popis i sekcija izostane sama.

     Neuspjeh je tih: ovo je dodatak uz sadržaje, a ne razlog da se ekran
     prekine. */
  useEffect(() => {
    if (!analysis || !token || !has(analysis.enabledSections, 'objects_in_reach')) {
      markFeed('services', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('services', 'loading');
    (async () => {
      const res = await fetchCustomerClosestServices(
        token, analysis.analysisId, analysis.lat, analysis.lon
      );
      if (cancelled) return;
      if (res.data) setClosestServices(res.data);
      markFeed('services', 'done');
    })();
    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* Ocjene — ulaz backend dohvaća sam iz baze (nefiltrirano), pa se poziv
     NE čeka na POI-je. Ukupna ocjena računa se nad svime, a backend vraća samo
     retke sekcija koje je kupac platio. */
  useEffect(() => {
    if (!analysis || !token) {
      markFeed('scores', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('scores', 'loading');

    (async () => {
      const res = await fetchCustomerScores(token, analysis.analysisId);
      if (cancelled) return;
      if (res.data) setScores(res.data);
      markFeed('scores', 'done');
    })();

    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* Izokrone. Trebaju za 15-minutnu četvrt; model ih sam pretvara u poligone
     i broji koji esencijali padaju unutra. */
  useEffect(() => {
    if (!analysis || !token) {
      markFeed('contours', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('contours', 'loading');
    (async () => {
      const res = await fetchCustomerContours(token, analysis.analysisId, analysis.lat, analysis.lon);
      if (cancelled) return;
      markFeed('contours', 'done');
      if (res.omitted) {
        setContours([]);
        setContoursState('omitted');
      } else if (res.expired) {
        setContours([]);
        setContoursState('expired');
      } else if (res.failed) {
        setContours([]);
        setContoursState('failed');
      } else {
        setContours(res.data || []);
        setContoursState('ready');
      }
    })();
    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* Put do posla. Jedno odredište po pozivu, na kupčev zahtjev — ne unaprijed,
      jer svaki poziv troši TomTomovu kvotu i nema smisla dok kupac ne kaže kamo
      putuje. Ishodište se NE šalje; backend ga uzima iz evidencije analize.

      `rawDest` je iznimka „na zahtjev": odredište koje je kupac upisao već na
      pokretanju analize (polje „gdje gravitirate") predaje se ovdje kroz isti
      put — ne poseban endpoint, ne drugačije tijelo. Bez parametra se čita
      stanje obrasca, kako je i bilo. */
  const addDestination = useCallback(async (e, rawDest, destinationPoint = null) => {
    e?.preventDefault?.();
    const dest = String(rawDest ?? destination).trim();
    if (!dest || commuteRunning) return;

    setCommuteRunning(true);
    setCommuteError(null);
    /* Natpis odredišta je ONO ŠTO JE KUPAC UPISAO.
       Bez predanog natpisa backend pada na puni ispis geokodera, pa je u
       tablici pisalo „Mano 2, 50, Radnička cesta, Mjesni odbor Kanal, Gradska
       četvrt Trnje, Zagreb, Grad Zagreb, 10114, Hrvatska" — i to dvaput, jednom
       u tablici puta i jednom u naslovu prometnih prognoza.

       Razriješena adresa se ne gubi: ide u `resolvedAddress` i prikazuje se kao
       opis retka, pa kupac i dalje može provjeriti je li pogođeno pravo mjesto. */
    // Koordinata samo uz odabrani prijedlog; bez nje poziv ostaje točno kakav je
    // bio (četiri argumenta) — i sve što ga provjerava.
    const res = destinationPoint
      ? await fetchCustomerCommute(token, analysis.analysisId, dest, dest, destinationPoint)
      : await fetchCustomerCommute(token, analysis.analysisId, dest, dest);
    setCommuteRunning(false);

    if (res.data) {
      setDestination('');
      setRemainingDestinations(res.data.remainingDestinations ?? null);
      if (res.data.remainingDestinations === 0) setCommuteExhausted(true);
      // Oblik je onaj koji `buildReportModel` očekuje pod `commuteJobs` —
      // prepisano iz Details.js, ne izmišljeno, da zaključak i tablica čitaju
      // istu strukturu kao interni alat.
      const jobId = `${res.data.lat},${res.data.lon}#${Date.now()}`;
      setCommuteJobs((prev) => [
        ...prev,
        {
          // Jedinstveno po unosu: isto odredište dvaput je dopušteno dok ima
          // mjesta, a dvije tablice s istim React ključem se izmiješaju.
          id: jobId,
          label: res.data.label,
          /* Puni ispis geokodera — potvrda da je pogođeno pravo mjesto. */
          resolvedAddress: res.data.resolvedAddress ?? null,
          lat: res.data.lat,
          lon: res.data.lon,
          homeLat: analysis.lat,
          homeLon: analysis.lon,
          carDistanceKm: res.data.car?.distanceKm ?? null,
          carTimeMin: res.data.car?.timeMin ?? null,
          walkDistanceKm: res.data.walk?.distanceKm ?? null,
          walkTimeMin: res.data.walk?.timeMin ?? null,
          /* Prometne prognoze računa BACKEND, uz isto odredište.

             TomTom se plaća po pozivu, pa se — za razliku od voznog reda —
             ne zove iz preglednika: ovako je gornja granica troška poznata
             unaprijed (3 odredišta × termini × 2 smjera). `null` kad sekcija
             nije plaćena, prazan niz se ne šalje. */
          carTomTomSchedules: res.data.carSchedules ?? null,
        },
      ]);

      /* Vozni red javnog prijevoza (BLOK D2) — TEK NAKON što je odredište
         prihvaćeno, i samo ako je `public_transport` plaćen.

         Zašto poslije, a ne usporedo: odredište koje backend odbije (nepoznata
         adresa, potrošena kvota) ne smije pokrenuti šesnaest upita OTP-u. A
         zašto uopće kroz odredište: `trip-plan` traži cilj, pa polasci „s
         najbližeg stajališta, bilo kamo" ovim putem ne postoje (to je D3, i to
         je odluka o novom OTP putu, ne zadatak).

         Auto i pješke su već na ekranu; vozni red stiže za koju sekundu i
         dopunjuje isti redak. Čekati sve zajedno značilo bi da kupac gleda u
         prazno dok se računa ono što ga možda i ne zanima. */
      if (can.transit) {
        setTransitRunning(true);
        buildOtpSchedules({
          home: { lat: analysis.lat, lon: analysis.lon },
          work: { lat: res.data.lat, lon: res.data.lon },
          planTrip: (vars) => fetchCustomerTripPlan(token, analysis.analysisId, vars),
        })
          .then((otpSchedules) => {
            if (!otpSchedules.length) return;
            setCommuteJobs((prev) => prev.map(
              (j) => (j.id === jobId ? { ...j, otpSchedules } : j)
            ));
          })
          // Vozni red je dodatak uz put do posla; njegov kvar ne smije obrisati
          // ni auto ni pješke, koji su već izračunati i točni.
          .catch(() => {})
          .finally(() => setTransitRunning(false));
      }
      return;
    }

    if (res.limit) {
      setCommuteExhausted(true);
      setRemainingDestinations(0);
      setCommuteError(`Više od ${res.max} odredišta po analizi nije moguće.`);
    } else if (res.outsideArea) {
      setCommuteError(res.area
        ? `Odredište je izvan područja koje zasad pokrivamo (${res.area}).`
        : 'Odredište je izvan područja koje zasad pokrivamo.');
    } else if (res.notFound) {
      setCommuteError('Odredište nismo pronašli. Pokušajte s brojem i nazivom ulice.');
    } else if (res.expired) {
      setCommuteError('Analiza je istekla. Zatvorite prikaz i pokrenite novu pretragu.');
    } else {
      setCommuteError('Rutu trenutno nije moguće izračunati. Pokušajte za koju minutu.');
    }
  }, [analysis, token, destination, commuteRunning, can.transit]);

  /* Odredište upisano već na pokretanju analize („gdje gravitirate") —
     pošalje se ODMAH, kroz isti put kao ručni unos, pa je rezultat na ekranu
     čim se prikaže. Ne čeka se otkrivanje: poziv je neovisan o dohvatima i
     teče usporedo s njima.

     Ref osigurava JEDNOSTRUKO slanje: učinak se ponavlja pri svakoj izmjeni
     ovisnosti (npr. `destination` u `addDestination`u), a dvaput poslano
     odredište dvaput troši kvotu.

     Kad `commute_jobs` nije plaćen, šalje se ništa — tiho, jer je polje na
     pokretanju NEOBAVEZNO: greška nad nečime što kupac nije tražio bila bi
     poruka o sekciji koju nema pravo ni vidjeti. */
  const initialCommuteSentRef = useRef(false);
  useEffect(() => {
    if (initialCommuteSentRef.current) return;
    if (!analysis || !canSeeCommute) return;
    const dest = String(initialDestination || '').trim();
    if (!dest) return;
    initialCommuteSentRef.current = true;
    addDestination(undefined, dest, initialDestinationPoint);
  }, [analysis, canSeeCommute, initialDestination, initialDestinationPoint, addDestination]);

  /* Zaključak (SWOT, profili, za koga) ide KROZ MODEL, nikad se ne piše ovdje.
     `buildReportModel` je isti onaj koji hrani DOCX, PDF i podijeljeni
     izvještaj — zato kupac čita isti tekst koji stoji u dokumentu koji je
     platio. Kad bi se ovdje pisala vlastita rečenica, razišla bi se prvom
     izmjenom pragova. */
  useEffect(() => {
    // Čeka i izokrone: bez njih bi model izračunao 15-minutnu četvrt kao
    // praznu i to bi ostalo zamrznuto na ekranu.
    if (!analysis) return undefined;
    if (!scores?.categories || !points) {
      /* Model se gradi iz ocjena i točaka. Ako je bilo koje od toga završilo
         BEZ podataka (sekcija nije plaćena, poziv pao), model neće ni krenuti —
         pa se na njega ne smije čekati. Bez ove grane bi jedan neuspio dohvat
         ocjena zadržao cijeli ekran pod vrtuljkom do isteka granice. */
      if (feeds.scores === 'done' && feeds.points === 'done') markFeed('model', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('model', 'loading');

    (async () => {
      try {
        const built = await buildReportModel({
          // Bez kupčevih zaglavlja bi tržišna cijena išla kroz Keycloak bearer
          // koji na /analiza ne postoji — 401, lanac pao, sekcija prazna iako
          // je plaćena. `null` kad nije plaćena: preskače se mreža.
          marketContext: has(analysis.enabledSections, 'market_prices') ? undefined : null,
          authHeaders: customerHeaders(token, analysis.analysisId),
          // Isto pravilo kao cijena: neplaćeno → `null`, bez poziva. Plaćeno →
          // model dohvaća s kupčevim zaglavljima; backend i sam zaključava.
          plannedProjects: has(analysis.enabledSections, 'planned_projects') ? undefined : null,
          // A5/A4: SWOT prilike ne smiju prepričavati sekcije koje kupac već
          // vidi — `enabledSections` je točno popis onoga što će na ekranu.
          visibleSections: analysis.enabledSections ?? null,
          selectedLocation: { lat: analysis.lat, lon: analysis.lon },
          selectedAddress: analysis.resolvedAddress || '',
          // Iz odgovora na analizu — bez toga tržišna cijena ne razriješi lanac
          // naselje → gradska četvrt → šire područje.
          selectedAddressDetails: analysis.addressDetails || null,
          /* Isti poligoni koje karta već crta. Prije je ovdje stajao prazan
             niz, pa su tri sekcije modela (pripadnost, potres, planirane zone)
             bile prazne bez ijedne poruke — a podatak je bio dohvaćen.
             Prijevod oblika je u `utils/customerPolygons`, prepisan iz
             `SearchBox`, da obje stranice zaključe istu pripadnost. */
          configPolygons: flatPolygons,
          scoresData: {
            scores: scores.categories.map((c) => ({
              categoryId: c.categoryId,
              categoryName: c.categoryName,
              score: c.score,
              isNegative: c.isNegative,
              negativeImpactApplies: c.negativeImpactApplies,
              includeInTotals: c.includeInTotals !== false,
              count: c.count,
            })),
            totalLocationScore: scores.totalScore ?? null,
          },
          /* Pokrivenost parkovima/zelenilom. Prije prazno — pa je sekcija 1.4
             izostajala, a zeleni postotak koji ulazi u stručni komentar bio
             nula, što je tekstu davalo drukčiji zaključak nego u prodanom
             dokumentu o istoj adresi. */
          coverageByConfiguration: coverageByConfiguration,
          /* Ručno napisane napomene operatera („lokacija je unutar zone
             poplave"). Jedini dio izvještaja koji nije izračunat nego napisan,
             i dosad se na kupčevoj stranici bacao. */
          locationNotesByEntity: locationNotesFromGroups(categoryMetaById, points, polygons),
          commuteJobs,
          /* Točke I poligoni u istim kantama, kao na internom putu.

             Snimka iz ovoga izvodi dvije stvari i one se razlikuju: „Sadržaji"
             broje SAMO točke (`pointOnlyCategories`), a „Informativni slojevi"
             gledaju cijele kante. Dok su ovdje išle samo točke, informativni
             slojevi su na kupčevoj stranici bili prazni bez ijedne poruke —
             sloj s napomenom operatera postojao je u bazi i nikad se nije
             pokazao. */
          groupItemsByCategory: () => {
            const byCategory = groupItemsFromPoints(points);
            const polys = polygonCategoryItems(polygons, { lat: analysis.lat, lon: analysis.lon });
            for (const [cat, items] of Object.entries(polys)) {
              byCategory[cat] = [...(byCategory[cat] || []), ...items];
            }
            return byCategory;
          },
          totalItems: 0,
          contours,
          categoryMetaById,
          closestServices,
          /* BUKA U MODEL, ne samo u vlastitu tablicu.
             Nađeno na produkciji: SWOT je tvrdio „Nisu detektirani znatni
             okolišni rizici" dok je ista stranica pokazivala 75 dB cestovnog
             prometa. `detectNoiseThreat` postoji i radi — samo mu podatak nikad
             nije stigao, jer je buka išla ravno u prikaz i nigdje drugdje.
             Oblik je isti koji očekuje `buildNoiseSkbSnapshot`. */
          zagrebSkbWmsInfo: noise,
          /* Smjerovi grada (Word sekcija 2) idu kroz interne rute koje traže
             Keycloak — kupčev token bi dobio 401 na svih 36 poziva. Kupac
             ima svoj put do posla preko `CustomerCommuteController`. */
          cityConnections: null,
        });
        if (!cancelled) setModel(built);
      } catch {
        // Zaključak je dodatak; njegov kvar ne smije srušiti ostatak ekrana.
        if (!cancelled) setModel(null);
      } finally {
        if (!cancelled) markFeed('model', 'done');
      }
    })();

    return () => { cancelled = true; };
  }, [analysis, token, scores, points, polygons, flatPolygons, coverageByConfiguration,
      contours, commuteJobs, categoryMetaById, closestServices, noise,
      feeds.scores, feeds.points, markFeed]);

  /* Snimka za usporedbu — dogovoreni oblik `buildLocationCompare`, isti koji
     interni alat gradi u `Details.js#buildCompareSnapshot`.

     ZAŠTO SE PODIŽE GORE, A NE ČUVA OVDJE
     ─────────────────────────────────────
     Propusnica traje 15 minuta. Dok kupac analizira drugu lokaciju, prva je
     odavno istekla — usporedba koja bi tada ponovno dohvaćala podatke ne bi
     radila, a i naplatila bi analizu drugi put. Zato roditelj čuva GOTOVE
     brojke, a usporedba ništa ne dohvaća. */
  useEffect(() => {
    if (!onSnapshot || !analysis) return;
    if (!points || pointsState !== 'ready') return;

    const grouped = groupItemsFromPoints(points);
    const topCategories = Object.entries(grouped)
      .map(([category, items]) => ({ category, count: items.length }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    onSnapshot({
      analysisId: analysis.analysisId,
      address: analysis.resolvedAddress || null,
      location: { lat: analysis.lat, lon: analysis.lon },
      totalScore: scores?.totalScore ?? null,
      totalItems: Object.values(grouped).reduce((sum, items) => sum + items.length, 0),
      topCategories,
      commuteJobs,
    });
  }, [onSnapshot, analysis, points, pointsState, scores, commuteJobs]);

  /* Buka. `omitted` je normalan ishod, ne greška. */
  useEffect(() => {
    if (!analysis || !token || !has(analysis.enabledSections, 'noise')) {
      markFeed('noise', 'done');
      return undefined;
    }
    let cancelled = false;
    markFeed('noise', 'loading');
    (async () => {
      const res = await fetchCustomerNoise(token, analysis.analysisId, analysis.lat, analysis.lon);
      if (cancelled) return;
      if (res.data) setNoise(res.data);
      markFeed('noise', 'done');
    })();
    return () => { cancelled = true; };
  }, [analysis, token, markFeed]);

  /* PRIKAZ TEK KAD JE SVE SLEGLO.
     Prije je svaka sekcija ulazila na ekran čim njezin dohvat stigne: ocjena se
     mijenjala pod prstom, „nema stajališta" je stajalo pet sekundi prije nego
     stajališta stignu, a karta je namještala kadar triput. Kupcu koji čita
     mjerenja to nije „brže", nego nepouzdano — pa se čeka, a onda pokaže odjednom. */
  const allFeedsDone = REQUIRED_FEEDS.every((k) => feeds[k] === 'done');

  /* Otkriveno OSTAJE otkriveno. Model se pregrađuje i kasnije (novo odredište
     za put do posla), a vrtuljak koji se vrati preko pročitanog teksta izgleda
     kao da se analiza ponavlja. */
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (allFeedsDone) setRevealed(true);
  }, [allFeedsDone]);

  useEffect(() => {
    if (revealed) return undefined;
    const t = setTimeout(() => setRevealed(true), REVEAL_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [revealed]);

  /* ⚠ SVE KUKE STOJE IZNAD RANOG IZLAZA `if (!analysis) return null;`.
     Blok sadržaja je pri pisanju završio ISPOD njega: testovi su prošli (uvijek
     šalju `analysis`), a build je pao na `react-hooks/rules-of-hooks` — kuka
     pozvana uvjetno razbija redoslijed pri prvom renderu bez analize. */
  /* ── SADRŽAJ SE ČITA IZ RENDERIRANOG DOM-a, NE IZ KATALOGA ──────────────
     Na ekranu je dvadesetak kartica u jednom stupcu i nijedan put do njih;
     kupac koji traži „koliko je do posla" skrola kroz sve.

     Popis se NE gradi iz kataloga sekcija niti iz `can.*`: svaka sekcija ima
     vlastiti uvjet prikaza (`can.zones && hasZoneContent`, `model?.market
     ?.hasMedian`, …), a prepisivanje tih uvjeta u drugi popis znači da će se
     prvom izmjenom razići — i sadržaj će nuditi sekciju koju kupac nije platio
     ili koja nema podataka. Obećanje koje puca na klik.

     Zato je izvor istine ono ŠTO JE STVARNO NACRTANO: pročitaju se sekcije s
     `id`-em i njihov `h2`. Popis time ne može lagati.

     Prije `revealed` je u tijelu samo učitavatelj, pa upit ne nađe nijednu
     sekciju i traka se ne pojavi — bez ijedne dodatne provjere. Ovdje je
     STAJALA provjera `if (!revealed) return;`; mutacija ju je razotkrila kao
     mrtav kod (uklonjena bez ijednog crvenog testa) i zato je maknuta. Uvjet
     koji ništa ne mijenja tvrdi da nešto čuva.

     Sve se sekcije pojave ODJEDNOM (v. komentar uz `revealed`), pa jedan
     prolaz nakon te promjene vidi konačno stanje. */
  const bodyRef = useRef(null);
  const [toc, setToc] = useState([]);

  useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    const items = [...root.querySelectorAll('section[id^="crs-sec-"]')]
      .map((el) => {
        const h = el.querySelector('h2');
        const label = h?.textContent?.trim();
        // Sekcija bez naslova nema čime biti u sadržaju; preskače se umjesto
        // da uđe kao prazna stavka.
        return label ? { id: el.id, label } : null;
      })
      .filter(Boolean);
    setToc(items);
  }, [revealed, model, points, scores, contours, noise]);

  /* Skok na sekciju. Kliže se `.crs-body`, ne prozor: cijeli je rezultat
     modal s vlastitim klizanjem (`overflow-y: auto`), pa `location.hash` ne bi
     pomaknuo ništa. `scroll-margin-top` u CSS-u drži naslov ispod ljepljive
     trake sadržaja. */
  const jumpTo = useCallback((id) => {
    const el = bodyRef.current?.querySelector(`#${CSS.escape(id)}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  if (!analysis) return null;

  return (
    <div className="crs" role="dialog" aria-modal="true" aria-label="Rezultat analize">
      <div className="crs-bar">
        <div className="crs-bar-text">
          <span className="crs-eyebrow">Analiza lokacije</span>
          <span className="crs-address">{addressLabel}</span>
        </div>
        {/* Jedina kontrola u zaglavlju — zatvaranje nije uređivanje. */}
        <button className="crs-close" onClick={onClose} aria-label="Zatvori rezultat">✕</button>
      </div>

      {/* Beta ograda i OVDJE: ovaj ekran je preko cijelog prozora, pa obavijest
          s ulazne stranice pod njim nije vidljiva — a upravo se brojke na njemu
          u beti još mijenjaju. Redak stupčastog flexa, kao traka sadržaja. */}
      {betaNotice && (
        <div className="crs-beta" role="note">
          <span className="crs-beta-tag">Beta</span>
          <span>{betaNotice}</span>
        </div>
      )}

      {/* TRAKA SADRŽAJA STOJI IZVAN KLIZIŠTA, između zaglavlja i tijela.

          Prva izvedba ju je stavila U `.crs-body` kao `position: sticky`. Na
          ekranu se vidjelo zašto to ne valja: `.crs-body` ima `padding: 16px`,
          a `top: 0` pribija traku uz njegov SADRŽAJNI rub — pa je kroz tih 16
          piksela iznad trake prolazio tekst kartica. Zakrpe (negativna margina,
          sjena iste boje) su ili rasle traku ili nisu pokrivale prazninu.

          Ovdje problema nema jer ga nema odakle biti: `.crs` je stupčasti flex,
          traka je njegov redak i po građi stoji iznad tijela koje se kliže.
          Bez `sticky`, bez negativnih margina, bez `scroll-margin` računice.

          JEDAN REDAK koji se pomiče vodoravno — popis koji se lomi u četiri
          retka pojeo bi pola mobitela, a stalna traka vrijedi samo dok je
          niska. Prikazuje se tek uz BAREM DVIJE sekcije: sadržaj s jednom
          stavkom je ukras, ne put. */}
      {toc.length > 1 && (
        <nav className="crs-toc" aria-label="Sadržaj analize">
          {toc.map((t) => (
            <button
              key={t.id}
              type="button"
              className="crs-toc-item"
              onClick={() => jumpTo(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
      )}

      <div className="crs-body" ref={bodyRef}>
        {/* Dok se dohvati slažu, ekran nosi SAMO učitavatelj — bez naslova
            sekcija i bez praznih tablica. Naslov „Javni prijevoz" iznad ničega
            je tvrdnja da stajališta nema, a ne da se još čekaju.

            Učitavatelj pokazuje PRAVI napredak (prsten + koraci iz `feeds`):
            nijemi krug nakon pet sekundi izgleda kao zastoj, a ovdje se vidi
            i KOJI korak stoji kad nešto stvarno zaglavi. `role="status"` i
            `aria-live` ostaju na kontejneru — najava čitačima ekrana nosi
            statusnu liniju koja se mijenja kako koraci dolaze. */}
        {!revealed && (
          <div className="crs-loading" role="status" aria-live="polite">
            <AnalysisLoader feeds={feeds} required={REQUIRED_FEEDS} />
          </div>
        )}

        {/* Sve sekcije su u jednom fragmentu da se prikažu ODJEDNOM. Uvlaka
            ispod namjerno ostaje kakva je bila — pomicanje 480 redaka udesno
            zbog jedne zagrade zamaskiralo bi svaku sljedeću izmjenu u diffu. */}
        {revealed && (
        <>
        <section className="crs-card" id={secDomId('location')}>
          <h2 className="crs-h2">Lokacija</h2>
          <dl className="crs-facts">
            <div>
              <dt>Adresa</dt>
              <dd>{addressLabel}</dd>
              {/* Puni ispis geokodera ostaje dostupan, samo sitnije: kupac koji
                  provjerava je li pogođena PRAVA adresa treba vidjeti i mjesni
                  odbor i poštanski broj. Skratiti ga bez traga značilo bi
                  sakriti jedinu potvrdu da smo analizirali njegovu zgradu. */}
              {analysis.resolvedAddress && analysis.resolvedAddress !== addressLabel && (
                <dd className="crs-address-full">{analysis.resolvedAddress}</dd>
              )}
            </div>
            <div>
              <dt>Koordinate</dt>
              <dd>{analysis.lat.toFixed(5)}, {analysis.lon.toFixed(5)}</dd>
            </div>
          </dl>
        </section>

        {/* Ključni nalazi — ista tablica kao na naslovnici izvještaja. Model ju
            je već propustio kroz bravu po sekciji (`visibleSections` =
            `enabledSections`), pa stavka neplaćene sekcije ovdje ne postoji. */}
        {model?.keyFindings?.length > 0 && (
          <section className="crs-card">
            <h2 className="crs-h2">Ključni nalazi</h2>
            <KeyFindings findings={model.keyFindings} />
          </section>
        )}

        {/* Karta stoji ODMAH iza adrese, prije brojki: čitatelj prvo želi
            vidjeti GDJE je, pa tek onda što to znači. Sadržaji su oni isti koje
            je backend već profiltrirao po plaćenim sekcijama — karta ne
            dohvaća ništa svoje, pa kroz nju ne može procuriti ono što tablica
            ne pokazuje. */}
        {can.map && pointsState === 'ready' && (
          <section className="crs-card" id={secDomId('map_overview')}>
            <h2 className="crs-h2">Karta lokacije</h2>
            <ReadOnlyMap
              location={{ lat: analysis.lat, lon: analysis.lon }}
              addressLabel={analysis.resolvedAddress}
              pointGroups={points}
              polygonGroups={polygons}
              // Naselje iz adrese: da sažimanje naselja na karti bira isto ime
              // koje stoji u izvještaju, a ne prvi poligon koji je stigao.
              addressSettlement={
                analysis.addressDetails?.suburb
                || analysis.addressDetails?.quarter
                || analysis.addressDetails?.neighbourhood
                || null
              }
              contours={contours}
              // Izokrone se plaćaju zasebno (`iso_maps`). Kad nisu plaćene,
              // karta ostaje — samo bez obojanih pojaseva dosega.
              showContours={can.isochrones && contoursState === 'ready'}
              // Pokrivenost poligonima je treća zasebna stavka ponude.
              showPolygons={can.polygons}
              // Vlastita boja i vlastiti prekidač za stajališta — ali samo kad
              // je javni prijevoz plaćen. Bez toga bi ugašena sekcija dobila
              // istaknut sloj na karti, a tablicu ne bi imala.
              transitCategoryIds={can.transit ? transitCategoryIds : null}
            />
          </section>
        )}

        {/* `category_scores` je zasebna stavka ponude. Backend ocjene i dalje
            računa i šalje (zaključak i SWOT se njima hrane), pa je ovo jedino
            mjesto na kojem se tablica smije zaustaviti. */}
        {can.scores && scores?.categories?.length > 0 && (
          <section className="crs-card" id={secDomId('category_scores')}>
            <h2 className="crs-h2">Ocjena lokacije</h2>
            <div className="crs-total">
              <span className="crs-total-num">{formatScore(scores.totalScore)}</span>
              <span className="crs-total-sub">/ 10</span>
            </div>
            {/* Ista mreža kartica koju crta `/report/:id` — s trakom, brojem
                sadržaja i najbližom udaljenošću. Prije je ovdje stajala vlastita
                tablica s dva stupca: kupac je vidio 8.2 uz „Škole" i nije znao
                je li to jedna škola preko puta ili pet na kilometar. */}
            {model?.scoreReach?.note && <p className="crs-muted crs-note">{model.scoreReach.note}</p>}
            <ScoreGrid
              categories={[...scores.categories].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))}
              scoreReach={model?.scoreReach || null}
              hiddenCategoryIds={model?.categoryDisplay?.hiddenCategoryIds || null}
            />
            {/* Obrnuta skala: kod negativnih kategorija 10 znači da je opasnost
                DALEKO, dakle dobro. Bez ove rečenice čitatelj pročita obrnuto. */}
            <p className="crs-muted crs-note">
              Kod rizika (buka, poplave, klizišta) viša ocjena znači da je izvor rizika dalje.
            </p>
          </section>
        )}

        {showConclusionCard && (
          <section className="crs-card" id={secDomId('impression')}>
            <h2 className="crs-h2">Zaključak</h2>
            {/* `verdict` je OBJEKT s `.text`, ne string. Prva verzija je
                renderirala sam objekt, što React odbija s „Objects are not
                valid as a React child" — provjereno kako to radi
                SharedReportView, ne po pretpostavci. */}
            {can.verdict && model.conclusion?.verdict?.text && (
              <p className="crs-verdict">{model.conclusion.verdict.text}</p>
            )}
            {can.verdict && model.closingSummary && (
              <p className="crs-muted">{model.closingSummary}</p>
            )}

            {/* Isti SWOT koji stoji u izvještaju. Prijašnja verzija je
                izbacivala prazne kvadrante — lokacija bez ijedne prijetnje je
                nalaz, a nestali kvadrant izgleda kao da prijetnje nisu ni
                gledane. Sada su sva četiri uvijek tu, kao i u dokumentu.

                SWOT je sada NOSITELJ i onoga što je „Što to znači u praksi"
                govorila: Snage/Slabosti su rečenice s dokazom (broj sadržaja,
                najbliži, ocjena), ne goli nazivi (A1). Prije je pet redaka
                ispod stajao isti popis pod drugim naslovom — kupac bi čitao
                „nemaju što reći, pa ponavljaju".

                Ulaz je `can.swot || can.practice`: `practice_meaning` je
                PLAĆENA sekcija, pa njezin sadržaj (dokazne rečenice) mora
                ostati vidljiv i kupcu koji je platio samo nju. */}
            {(can.swot || can.practice) && <SwotGrid swot={model.conclusion?.swot} />}

            {can.audience && (
              <>
                {(model.conclusion?.audience?.idealFor?.length > 0
                  || model.conclusion?.audience?.notIdealFor?.length > 0) && (
                  <h3 className="crs-h3">Za koga je ova lokacija</h3>
                )}
                <AudienceFit audience={model.conclusion?.audience} />
              </>
            )}

            {/* Percentili zona za sada dolaze samo hex putem; kupčeva ocjena ih
                nema, pa se komponenta sama sakrije. Ostaje uvezana da proradi
                bez izmjene čim podatak dođe. */}
            {can.widerContext && model.widerContext?.zonePercentiles && (
              <>
                <h3 className="crs-h3">Pozicija u širem kontekstu</h3>
                <ZonePercentiles zonePercentiles={model.widerContext.zonePercentiles} />
              </>
            )}

            {can.profiles && model.conclusion?.profiles?.length > 0 && (
              <>
                <h3 className="crs-h3">Kome ova lokacija najviše odgovara</h3>
                {/* Četiri stupca kao u izvještaju, ne dva. Ocjena 8.1 uz
                    „Obitelj s djecom" bez „Što traži" je brojka bez mjerila —
                    čitatelj ne zna je li zaslužena školama ili tišinom. */}
                {/* Četiri do pet stupaca teksta ne stane u mobitel. Kliže se
                    sama tablica, ne cijela kartica sa zaključkom i SWOT-om. */}
                <div className="crs-table-scroll">
                  <ProfilesTable profiles={model.conclusion.profiles} />
                </div>
              </>
            )}
          </section>
        )}

        {can.walkability && model?.walkability?.rows?.some((r) => r.t5 || r.t10 || r.t15) && (
          <section className="crs-card" id={secDomId('walkability_15min')}>
            <h2 className="crs-h2">15-minutna četvrt</h2>
            <WalkabilityTable walkability={model.walkability} />
          </section>
        )}

        {/* Najbliže javne usluge (BLOK C1). Ide PRIJE pripadnosti i prijevoza
            jer odgovara na pitanje koje se postavlja jednom, u najgorem
            trenutku: koliko je daleko hitna.

            Čita se IZ MODELA, ne iz sirovog odgovora: model već ima isti
            popis koji ide u prodani izvještaj. */}
        {model?.closestServices?.length > 0 && (
          <section className="crs-card" id={secDomId('closest_services')}>
            <h2 className="crs-h2">Najbliže javne usluge</h2>
            <ClosestServices services={model.closestServices} />
          </section>
        )}

        {/* Informativni slojevi (BLOK C5) — namjena prostora, status zone,
            napomene. Ne ulaze u ocjenu; značka to i kaže, jer bi kupac inače
            zonu klizišta ispod ocjene 7,4 pročitao kao grešku u ocjeni. */}
        {can.infoLayers && model?.informationLayers?.length > 0 && (
          <section className="crs-card" id={secDomId('info_layers')}>
            <h2 className="crs-h2">Informativni slojevi</h2>
            <InfoLayers layers={model.informationLayers} />
          </section>
        )}

        {/* Pokrivenost parkovima i zelenilom (BLOK C3). */}
        {can.greenery && model?.greenCoverage?.length > 0 && (
          <section className="crs-card" id={secDomId('parks_greenery')}>
            <h2 className="crs-h2">Pokrivenost parkovima i zelenilom</h2>
            <GreenCoverage coverage={model.greenCoverage} />
          </section>
        )}

        {/* Teritorijalna pripadnost i rizici (BLOK C2).

            Ide PRIJE prijevoza jer odgovara na pitanje koje mijenja odluku:
            čemu adresa pripada i što joj prijeti. Sve pet tablica dolaze iz
            modela — pripadnost, rizici i planirane zone iz poligona koje je
            karta ionako dohvatila, napomene iz ručnog teksta operatera.

            Komponenta se sama sakrije kad nema ničega, pa se ovdje ne provjerava
            sadržaj: prazna kartica s naslovom bila bi tvrdnja da lokacija
            ničemu ne pripada. */}
        {can.zones && hasZoneContent && (
          <section className="crs-card" id={secDomId('zones_membership')}>
            <h2 className="crs-h2">Teritorijalna pripadnost i rizici</h2>
            <ZonesAndRisks
              zoneChecks={model.zoneChecks}
              environmentalRisks={model.environmentalRisks}
              locationNotes={model.locationNotes}
              earthquake={model.earthquake}
              plannedZones={model.plannedZones}
            />
          </section>
        )}

        {/* Planirani gradski zahvati u blizini (faza D). Informativno, bez
            utjecaja na ocjenu; rečenice gotove iz modela, iste kao u
            prodanom dokumentu. Kartica postoji samo kad je sekcija plaćena I
            kad u dosegu ima prihvaćenih zahvata — prazna kartica bila bi
            tvrdnja da se oko adrese ništa ne planira. */}
        {can.planned && model?.plannedProjects?.length > 0 && (
          <section className="crs-card" id={secDomId('planned_projects')}>
            <h2 className="crs-h2">Planirani gradski zahvati u blizini</h2>
            <PlannedProjects items={model.plannedProjects} title={null} />
          </section>
        )}

        {/* Javni prijevoz (BLOK D1). Uvjet traži i kategoriju u odgovoru, ne
            samo plaćenu sekciju: kupac koji je platio prijevoz, a kategorija
            mu je operaterski ugašena, inače bi dobio naslov i rečenicu „nema
            stajališta" — što je tvrdnja o gradu, a radi se o konfiguraciji. */}
        {can.transit && pointsState === 'ready' && transitCategoryIds.size > 0 && (
          <section className="crs-card" id={secDomId('public_transport')}>
            <h2 className="crs-h2">Javni prijevoz u blizini</h2>
            {/* Redci dolaze IZ MODELA — isti izračun koji vidi i prodani
                izvještaj. Ranije je komponenta računala sama, pa je tablicu
                imala samo ova stranica. */}
            <TransitStops stops={model?.transitStops} />
          </section>
        )}

        {/* Polja su `hasMedian` i `medianPricePerM2Formatted`, ne `pricePerM2`.
            Prva verzija je pretpostavila drugo ime i cijena se ne bi prikazala
            nikad — tiho, jer bi uvjet bio uvijek lažan. Provjereno kako to
            čita SharedReportView. */}
        {model?.market?.hasMedian && (
          <section className="crs-card" id={secDomId('market_prices')}>
            <h2 className="crs-h2">Tržišna cijena</h2>
            <div className="crs-total">
              <span className="crs-total-num crs-price">
                {model.market.medianPricePerM2Formatted}
              </span>
              <span className="crs-total-sub">/ m²</span>
            </div>
            <p className="crs-muted">
              {model.market.statLabel || 'medijan'}
              {model.market.propertyTypeLabel ? ` · ${model.market.propertyTypeLabel.toLowerCase()}` : ''}
              {model.market.areaLabel ? ` · ${model.market.areaLabel}` : ''}
              {model.market.scopeLabel ? ` (${model.market.scopeLabel})` : ''}
            </p>
            <PriceRangeChart chart={marketRangeChart(model.market)} />
          </section>
        )}

        {canSeeCommute && (
          <section className="crs-card" id={secDomId('commute_jobs')}>
            <h2 className="crs-h2">Put do posla</h2>

            {commuteJobs.length > 0 && (
              <table className="crs-table">
                <thead>
                  <tr><th>Odredište</th><th>Automobilom</th><th>Pješice</th></tr>
                </thead>
                <tbody>
                  {commuteJobs.map((job) => (
                    <tr key={job.id}>
                      <td>{job.label}</td>
                      <td className="crs-num">
                        {job.carTimeMin != null
                          ? `${formatMinutes(job.carTimeMin)}${job.carDistanceKm != null ? ` · ${decHr(job.carDistanceKm)} km` : ''}`
                          : '—'}
                      </td>
                      <td className="crs-num">
                        {job.walkTimeMin != null
                          ? `${formatMinutes(job.walkTimeMin)}${job.walkDistanceKm != null ? ` · ${decHr(job.walkDistanceKm)} km` : ''}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* Vozni red javnog prijevoza po odredištu (BLOK D2).

                Redci se čitaju IZ MODELA (`model.commute`), ne iz sirovih
                sekundi u stanju: format minuta i naziv tipa dana ondje već
                postoje i isti su oni koje ispisuje prodani izvještaj. Vlastito
                formatiranje ovdje bilo bi treće mjesto na kojem se „1 h 05 min"
                može raziću.

                Poravnanje je po redoslijedu: `model.commute` nastaje iz
                `commuteJobs` istim `map`-om, pa je i-ti redak isto odredište. */}
            {can.transit && commuteJobs.map((job, ji) => {
              const schedules = model?.commute?.[ji]?.transitSchedules;
              if (!schedules?.length) return null;
              return (
                <div key={`transit-${job.id}`} className="crs-transit">
                  <h3 className="crs-h3">
                    Javni prijevoz u različito doba dana — {job.label}
                  </h3>
                  <TransitScheduleTable schedules={schedules} />
                </div>
              );
            })}

            {/* Prometne prognoze za automobil (`traffic_forecasts`). Stižu
                ZAJEDNO s odredištem, ne naknadno kao vozni red — backend ih
                računa u istom pozivu. */}
            {can.traffic && commuteJobs.map((job, ji) => {
              const schedules = model?.commute?.[ji]?.carSchedules;
              if (!schedules?.length) return null;
              return (
                <div key={`traffic-${job.id}`} className="crs-transit">
                  <h3 className="crs-h3">
                    Prometne prognoze za automobil — {job.label}
                  </h3>
                  <TrafficForecastTable schedules={schedules} />
                </div>
              );
            })}

            {/* Vozni red stiže nakon auta i pješaka. Bez ove rečenice izgleda
                kao da javnog prijevoza nema, umjesto da se još računa. */}
            {can.transit && transitRunning && (
              <p className="crs-muted">Tražim vozni red javnog prijevoza…</p>
            )}

            {/* Unos, ne uređivanje: postavlja pitanje i ništa ne sprema. */}
            {!commuteExhausted && (
              <form className="crs-commute" onSubmit={addDestination}>
                <label className="crs-label" htmlFor="crs-destination">
                  Kamo svakodnevno putujete?
                </label>
                {/* Preostala odredišta se pišu PRIJE nego se potroše. Forma
                    koja bez najave nestane nakon trećeg unosa izgleda kao kvar;
                    „još 1" je granica koju kupac vidi na vrijeme. */}
                {remainingDestinations != null && (
                  <p className="crs-muted">
                    {remainingDestinations === 1
                      ? 'Možete dodati još jedno odredište.'
                      : `Možete dodati još ${remainingDestinations} odredišta.`}
                  </p>
                )}
                <div className="crs-commute-row">
                  <input
                    id="crs-destination"
                    type="text"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="npr. Radnička cesta 50, Zagreb"
                    disabled={commuteRunning}
                  />
                  <button
                    type="submit"
                    className="crs-btn"
                    disabled={commuteRunning || !destination.trim()}
                  >
                    {commuteRunning ? 'Računam…' : 'Izračunaj'}
                  </button>
                </div>
              </form>
            )}

            {commuteError && <p className="crs-error">{commuteError}</p>}

            {commuteJobs.length === 0 && !commuteError && (
              <p className="crs-muted crs-note">
                Vrijeme vožnje računa se s trenutnim prometnim uvjetima, pa se kroz dan mijenja.
              </p>
            )}
          </section>
        )}

        {can.expert && model?.expertComment && (
          <section className="crs-card" id={secDomId('expert_comment')}>
            <h2 className="crs-h2">Stručni komentar</h2>
            <p className="crs-muted">{model.expertComment}</p>
          </section>
        )}

        {canSee3d && (
          <section className="crs-card" id={secDomId('solar')}>
            <h2 className="crs-h2">Okolina i sjene</h2>
            {sceneState === 'loading' && (
              <p className="crs-muted">Učitavam okolne zgrade…</p>
            )}
            {sceneState === 'ready' && scene && (
              <>
                <Report3DMap
                  scene={scene}
                  highlightFacadeAz={facadeAz}
                  onMonthChange={setSceneMonth}
                />
                {/* Kat i strana stana — isti račun kojim to radi interni alat.
                    Bez toga 3D pokazuje sjene, ali ne odgovara na pitanje zbog
                    kojeg ih kupac gleda: koliko sunca ima BAŠ njegov stan. */}
                <SunExposurePanel
                  scene={scene}
                  facadeAz={facadeAz}
                  onFacadeChange={setFacadeAz}
                  selectedMonth={sceneMonth}
                />
              </>
            )}
            {/* DVA RAZLIČITA ISHODA, DVIJE RAZLIČITE REČENICE.

                Dosad su oba pisala „nisu dostupni za ovu lokaciju" — što je za
                pad Overpassa bilo netočno: podaci postoje, izvor je bio
                zauzet. Kupac je time dobio krivu pouku („moja adresa nema
                podatke") umjesto one koja vrijedi („pokušaj za koju minutu"),
                a mi nismo imali načina razlikovati to dvoje iz opisa kvara. */}
            {sceneState === 'failed' && (
              <p className="crs-muted">
                Tlocrte okolnih zgrada trenutno nije moguće dohvatiti (izvor je zauzet).
                Pokušajte ponovno za koju minutu — ostatak analize je potpun.
              </p>
            )}
            {sceneState === 'empty' && (
              <p className="crs-muted">
                Za okolicu ove adrese nema upisanih tlocrta zgrada, pa se 3D prikaz ne može složiti.
              </p>
            )}
          </section>
        )}

        {pointsState === 'ready' && points && points.length > 0 && (
          <section className="crs-card" id={secDomId('objects_in_reach')}>
            <h2 className="crs-h2">Sadržaji u okolici</h2>
            {/* Doseg pješice po kategorijama iz modela (`walkReachTable`) —
                isti grafikon kao 1.2 u izvještaju. Bez izokrona ga nema. */}
            <ReportBarChart chart={walkReachChart(model?.walkReachTable)} />
            <table className="crs-table">
              <thead>
                <tr><th>Kategorija</th><th>Broj</th></tr>
              </thead>
              <tbody>
                {pointSummary.map((r) => (
                  <tr key={r.name}><td>{r.name}</td><td className="crs-num">{r.count}</td></tr>
                ))}
              </tbody>
            </table>
            {/* „Provjereno, nema" (zadatak A): nalaz o lokaciji, ne praznina.
                Formulira jedan helper — isti redak ide u izvještaj. */}
            {model?.checkedEmptyNote && (
              <p className="crs-note crs-muted">{model.checkedEmptyNote}</p>
            )}
          </section>
        )}

        {pointsState === 'loading' && (
          <section className="crs-card"><p className="crs-muted">Učitavam sadržaje u okolici…</p></section>
        )}

        {/* Istekla propusnica NIJE prijevara nego kupac koji je predugo gledao. */}
        {pointsState === 'expired' && (
          <section className="crs-card">
            <p className="crs-muted">
              Analiza je istekla. Zatvorite ovaj prikaz i pokrenite novu pretragu.
            </p>
          </section>
        )}

        {pointsState === 'failed' && (
          <section className="crs-card">
            <p className="crs-muted">
              Sadržaje u okolici trenutno nije moguće dohvatiti. Ostatak analize je i dalje dostupan.
            </p>
          </section>
        )}

        {(contoursState === 'failed' || contoursState === 'expired') && (
          <section className="crs-card">
            <p className="crs-muted">
              {contoursState === 'expired'
                ? 'Analiza je istekla. Zatvorite ovaj prikaz i pokrenite novu pretragu.'
                : 'Doseg pješice (15-minutna četvrt) trenutno nije dostupan.'}
            </p>
          </section>
        )}

        {/* Buka — ista tabela kao u izvještaju (promet × doba dana), iz istog
            WMS dohvata kao interni alat. Prazno (sve null) = sekcija izostaje. */}
        {noise?.noiseRazinaDb
          && ZAGREB_SKB_TRANSPORT_ORDER.some((tk) => ZAGREB_SKB_TIME_SLOT_VALUES.some((ts) => noise.noiseRazinaDb[tk]?.[ts] != null)) && (
          <section className="crs-card" id={secDomId('noise')}>
            <h2 className="crs-h2">{ZAGREB_SKB_NOISE_TITLE_HR}</h2>
            {/* Izvor + četiri razreda dana ne stane u mobitel; kliže se tablica. */}
            <div className="crs-table-scroll">
              <table className="crs-table">
                <thead>
                  <tr><th>Izvor</th>{ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => <th key={ts}>{ts}</th>)}</tr>
                </thead>
                <tbody>
                  {ZAGREB_SKB_TRANSPORT_ORDER.map((tk) => (
                    <tr key={tk}>
                      <td>{ZAGREB_SKB_TRANSPORT_LABELS_HR[tk] || tk}</td>
                      {ZAGREB_SKB_TIME_SLOT_VALUES.map((ts) => {
                        const v = noise.noiseRazinaDb[tk]?.[ts];
                        return (
                          <td key={ts} className="crs-num">
                            {formatSkbDbCell(v)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Što o buci kaže SVAKI izvor (A7.6). Tablica iznad je samo jedan
                od četiri — planski poligon, prostorna napomena i bodovana
                kategorija mjere istu stvar drugim mjerilom i smiju se s njom
                razilaziti. Prije su te tvrdnje bile razasute po stranici, pa je
                SWOT javljao 75 dB dok je stručni komentar dva odlomka niže
                tvrdio da rizika nema. Nalaz dolazi IZ MODELA — ovdje se ne
                izvodi ništa, inače bi ovo bio peti izvor. */}
            {model?.noiseFinding?.sources?.length > 1 && (
              <ul className="crs-note-list">
                {model.noiseFinding.sources.map((s) => (
                  <li key={s.key}>
                    <strong>{s.label}:</strong> {s.says}
                  </li>
                ))}
              </ul>
            )}
            {model?.noiseFinding?.disagreement && (
              <p className="crs-muted crs-note">
                Izvori se razilaze, i to se navodi umjesto da se bira jedan:
                strategijska karta mjeri razinu, a planski sloj označava namjenu.
              </p>
            )}

            <p className="crs-muted crs-note">
              Izvor: Geoportal Grada Zagreba (strategijska karta buke).
            </p>
          </section>
        )}

        {/* Iskreno o dosegu. Kupac koji vidi prazan prostor pretpostavi kvar;
            kupac koji pročita što slijedi zna na čemu je.

            Popis se SKRAĆUJE kako se sekcije uključuju. Ocjene, cijene i put do
            posla su otišle odavde jer su gotove; ostaviti ih ovdje značilo bi
            reći kupcu da mu nešto nedostaje dok to gleda. */}
        {/* Izvori idu ZADNJI i uvijek kad su plaćeni — bez njih je izvještaj
            samo tekst o adresi. S njima je tvrdnja koja ima porijeklo. */}
        {can.sources && (
          <section className="crs-card" id={secDomId('sources')}>
            <h2 className="crs-h2">Izvori podataka</h2>
            <SourcesNote disclaimers={model?.disclaimers} />
          </section>
        )}
        </>
        )}
      </div>
    </div>
  );
};

export default CustomerResultScreen;
