import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
/* 3D teren na zahtjev — isti sastavak kao interna karta i web izvještaj. */
import MapTerrain3D from '../map/MapTerrain3D';
/* `MapGl`, ne `Map`: zadani izvoz se drugdje uvozi kao `Map` i time zasjeni
   ugrađeni `Map` — `new Map()` u istoj datoteci onda pokušava instancirati
   React komponentu i sruši render. Uhvatio test, ne pregled. */
import MapGl, {
  Marker, Popup, Source, Layer,
  NavigationControl, ScaleControl, FullscreenControl,
} from 'react-map-gl/maplibre';
import maplibre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import ContourLayer from '../map/ContourLayer';
/* Podloge dolaze iz ISTOG popisa koji hrani internu kartu (`/map`). Vlastita
   kopija ovdje značila bi da satelit na dvije karte pokazuje dvije godine
   snimke — a kupac je taj koji na temelju nje broji katove. */
import { BASEMAP_OPTIONS } from '../map/MapConstants';
import { pointGeometryToWgs84 } from '../../utils/htrs96';
/* Jedan izbor relevantnosti za kartu i izvještaj (PLAN-analiza-v3, BLOK B).
   Ako bi se ovdje pisao vlastiti uvjet „koja je podloga važna", karta bi imala
   DRUGU definiciju od teksta izvještaja — i kupac bi opet vidio zgradu u sedam
   naselja. */
import { selectRelevantPolygonGroups, polygonRelationLabel } from '../../utils/relevantPolygons';
/* Ime stajališta iz para `columnNames` × `columnValues` — isti izvod koji rabi
   i tablica „Javni prijevoz u blizini". Vlastito čitanje imena ovdje značilo bi
   da stajalište u tablici i isto stajalište na karti nose različit natpis. */
import { stopNameFrom } from '../../utils/transitStops';
/* Pravilo 7: oba pomoćnika već postoje, pišu se samo uvozom.
   • `haversineKm` — zračna udaljenost točka–točka (iste formule kao tablica
     ocjena, ne novi izračun);
   • `formatNearestDistanceKm` — JEDAN ispis udaljenosti („320 m", „1,20 km"),
     da oblačić i tablica ne počnu pisati istu brojku različito. */
import { haversineKm } from '../../utils/geoDistance';
import { formatNearestDistanceKm } from '../../utils/locationScoreFormat';
/* Izvor visina za zasjenjenje je PODATAK, ne konstanta u komponenti — druga
   instalacija mora moći promijeniti ili ugasiti izvor bez diranja koda. */
import {
  TERRAIN_TILES_URL, TERRAIN_ENCODING, TERRAIN_MAXZOOM, hasTerrainSource, TERRAIN_3D_SOURCE_ID,
} from '../../config/terrainConfig';
import './report.css';

/**
 * Karta za čitanje — lokacija, sadržaji u okolici i izokrone.
 *
 * ZAŠTO NIJE `AssetMapRefactored`
 * ──────────────────────────────
 * Interna karta je alat: klik bira lokaciju, slojevi se pale i gase, panel
 * uređuje konfiguraciju. Kupcu ništa od toga ne smije postojati — i nije dovoljno
 * te kontrole sakriti, jer bi prva sljedeća izmjena interne karte vratila neku
 * od njih na kupčev ekran a da nitko ne primijeti. Zato zasebna komponenta koja
 * fizički nema nijedan takav handler.
 *
 * GRANICA JE „OSTAJE LI IŠTA PROMIJENJENO KAD KUPAC ODE"
 * ─────────────────────────────────────────────────────
 * Dopušteno: pomicanje, zumiranje, klik na sadržaj koji otvori njegov naziv.
 * To je gledanje. Zabranjeno: odabir lokacije klikom, uređivanje, prebacivanje
 * izvora ocjene, poveznice na `/map` ili `/manager`. Ovdje ne ostaje ništa.
 *
 * NIŠTA NE DOHVAĆA (faza E)
 * ─────────────────────────
 * Sve stiže kao props iz stranice. Čim bi karta sama dohvaćala, kupčeva bi
 * stranica kroz nju došla do onoga što joj je operater ugasio — brava na
 * sekcijama stoji na dohvatu, ne na crtanju.
 *
 * IZOKRONE CRTA `map/ContourLayer`, ISTI KOJI CRTA I INTERNU KARTU. Boje i
 * prozirnosti po vremenu su proizvodna odluka (`CONTOUR_COLORS`); druga kopija
 * značila bi da isti raspon pješačenja na dva ekrana ima dvije boje.
 */

/**
 * Boje kategorija — determinističke po `categoryId`.
 *
 * Kupčev `get-points` nosi ikonu, ali ne i boju kategorije; slaganje ikona na
 * kartu je teže i sporije nego što ovdje vrijedi. Bitno je da ista kategorija
 * ima istu boju pri svakom otvaranju, pa se bira po ostatku dijeljenja, ne po
 * redoslijedu u odgovoru — inače bi ista adresa dvaput dala drukčije boje.
 *
 * ⚠ PALETA JE PROVJERENA ALATOM, NE OKOM (1. 9. 2026.)
 * ────────────────────────────────────────────────────
 * Prijašnja je PADALA na razdvojivosti za daltoniste: `#4d7c0f` (maslinasta)
 * i `#be123c` (grimizna) imale su ΔE 2,6 za deuteranopiju — za oko 8 % muškaraca
 * to je ista boja na karti, a susjedne su u paleti pa su ih dvije kategorije
 * redovito dobivale. Zamijenjene su s `#65a30d` i `#db2777`, a `#059669` s
 * `#0d9488` radi razmaka prema plavoj.
 *
 * Sadašnja prolazi svih pet provjera (svijetla i tamna podloga):
 *   raspon svjetline, minimalna zasićenost, razdvojivost za daltoniste
 *   (najgori susjedni par ΔE 8,6), razdvojivost za normalan vid (ΔE 23,3),
 *   kontrast prema podlozi.
 *
 * Ako mijenjaš boje, PRVO pokreni validator, ne procjenjuj okom. Uz njega ide
 * i pravilo: boja ide uz IME u popisu slojeva, nikad sama — identitet
 * kategorije ne smije visiti samo o boji.
 */
const CATEGORY_COLORS = [
  '#2563eb', '#dc2626', '#0d9488', '#d97706', '#7c3aed',
  '#0891b2', '#db2777', '#65a30d', '#b45309', '#4f46e5',
];

const colorForCategory = (categoryId, fallbackIndex) => {
  const n = Number.isFinite(categoryId) ? categoryId : fallbackIndex;
  return CATEGORY_COLORS[Math.abs(n) % CATEGORY_COLORS.length];
};

/**
 * Zasjenjenje terena ispod svijetle podloge.
 *
 * ZAŠTO NE „RELJEF" KAO ZADANA PODLOGA
 * ────────────────────────────────────
 * „Reljef" u ovom projektu znači OpenTopoMap. To su pločice volonterskog
 * servisa čija politika korištenja nije pisana za komercijalni proizvod, a
 * vizualno su GUSTE — konture, staze, natpisi vrhova. Kupčev je zadatak
 * pročitati gdje su sadržaji, pa bi bučnija podloga radila protiv zahtjeva
 * „preglednija mapa". Ostaje kao IZBOR, ne kao zadano.
 *
 * Umjesto toga: mirna svijetla podloga + zasjenjenje. Nagib se osjeti (bitno
 * za padine i klizišta), a čitljivost ostaje.
 *
 * Izvor je AWS-ov otvoreni skup visina (Terrarium kodiranje) — otvoreni
 * podaci, bez ključa.
 */
const TERRAIN_SOURCE_ID = 'ro-terrain-dem';
const HILLSHADE_LAYER_ID = 'ro-hillshade';
/* URL, kodiranje i maxzoom stižu iz `config/terrainConfig` — v. tamo zašto.
   Prazan URL je podržan izbor („ova instalacija nema DEM"), ne kvar. */

/**
 * Podloge NA KOJIMA zasjenjenje ima smisla.
 *
 * Na satelitu je reljef već na snimci, a na „Reljefu" ga stil sam crta — u oba
 * slučaja bi zasjenjenje bilo drugi sloj istog podatka, i samo bi zatamnilo
 * sliku. Zato samo svijetla i tamna karta.
 */
const HILLSHADE_ON = new Set(['streets', 'dark']);

/**
 * Sekcije popisa slojeva, u redoslijedu čitanja.
 *
 * Redoslijed nije proizvoljan: prvo ono čega ima najviše i zbog čega se karta
 * otvara (sadržaji), pa prijevoz, pa podloge kao kontekst, pa doseg kao
 * izvedena stvar. Sekcija bez ijednog retka se ne crta — prazan naslov je
 * obećanje sadržaja kojeg nema.
 */
const LAYER_SECTIONS = [
  { key: 'poi', title: 'Sadržaji' },
  { key: 'transit', title: 'Javni prijevoz' },
  { key: 'polygons', title: 'Podloge' },
  { key: 'contours', title: 'Doseg' },
];

const POI_LAYER_ID = 'ro-poi';
const POLYGON_LAYER_ID = 'ro-polygons';
const TRANSIT_LAYER_ID = 'ro-transit';

/**
 * Javni prijevoz ima FIKSNU boju, izvan palete kategorija.
 *
 * Paleta je determinističko raspoređivanje po `categoryId` — dobra za „ista
 * kategorija uvijek ista boja", beskorisna za „koja je od ovih deset boja
 * tramvaj". Prijevoz je jedina kategorija koju kupac traži očima prije nego
 * pročita legendu, pa dobiva boju koju druge ne mogu dobiti.
 */
const TRANSIT_COLOR = '#0f766e';

/**
 * Hrvatski natpisi podloga.
 *
 * Popis podloga se NE prepisuje — uzima se `BASEMAP_OPTIONS`, pa podloga
 * dodana internoj karti odmah postoji i ovdje. Prevode se samo natpisi: interni
 * su engleski s emojijem („🛰️ Satellite"), a kupčeva je stranica hrvatska.
 * Podloga bez prijevoda zadržava svoj izvorni natpis umjesto da nestane s
 * izbornika — nestanak bi značio da je promjena na `/map` tiho skratila kupčev
 * izbor.
 */
const BASEMAP_LABELS_HR = {
  streets: 'Karta',
  satellite: 'Satelit',
  terrain: 'Reljef',
  dark: 'Tamna',
  'satellite-labels': 'Satelit + nazivi',
};

/**
 * Zadana podloga.
 *
 * Ostaje svijetla karta, ali sada s zasjenjenjem terena ispod (v.
 * `TERRAIN_SOURCE_ID`) — traženi „reljef" bez gubitka čitljivosti koju gusta
 * topografska podloga pojede.
 */
const DEFAULT_BASEMAP = 'streets';

const BASEMAPS = BASEMAP_OPTIONS.map((o) => ({
  value: o.value,
  // Emoji ispred imena je ostatak interne karte; ovdje se odbacuje kao i u
  // `map/ControlPanel`.
  label: BASEMAP_LABELS_HR[o.value] || String(o.label || o.value).replace(/^\P{L}+/u, ''),
  style: o.url,
}));

/**
 * Smije li se sloj uopće nacrtati kupcu.
 *
 * `ShowToClient` je oznaka na konfiguraciji sloja i **odnosi se na kartu**:
 * interna karta ju već poštuje (`AssetMapRefactored`, `ClusteredMarkerLayer`),
 * kupčeva je do sada nije gledala — pa je operater mogao maknuti sloj s karte,
 * a on je i dalje stajao na `/analiza`.
 *
 * NIJE isto što i brava po sekcijama. `RequiresSection` odlučuje što kupac
 * SMIJE dobiti (i briše retke na serveru); ovo je operaterska odluka što ima
 * smisla CRTATI. Zato filtar stoji ovdje, a ne u dohvatu — i zato NE dira ni
 * ocjenu ni tablice: ocjenjuje se nad svime, a `ShowToClient` ne znači
 * „ne računaj", nego „ne crtaj".
 *
 * Zadano je `true`: sloj bez izričite oznake se crta, kao i na internoj karti.
 */
const isDrawableForClient = (group) => group?.showToClient !== false;

/**
 * Boja poligona — konfigurirana ako postoji, inače po paleti.
 *
 * Pravilo je prepisano iz `map/ConfigPolygonLayer.js`, uključujući to da
 * konfigurirana boja ima prednost: operater ju je postavio da bi zone bile
 * prepoznatljive, i kupčeva karta ne smije birati svoju.
 */
const colorForPolygon = (configured, fallbackIndex) => {
  if (typeof configured === 'string' && /^#[0-9A-Fa-f]{6}$/.test(configured)) return configured;
  return colorForCategory(null, fallbackIndex);
};

const ReadOnlyMap = ({
  location,
  addressLabel,
  pointGroups,
  polygonGroups,
  /** Naziv naselja iz adrese — da sažimanje naselja bira isto ime koje piše u izvještaju. */
  addressSettlement = null,
  contours,
  showContours = true,
  showPolygons = true,
  /** `Set` `categoryId`-jeva javnog prijevoza (`utils/transitStops`). Kad je
   *  prazan ili izostane, prijevoz se crta kao svaka druga kategorija — karta
   *  ne pogađa što je prijevoz, nego joj se kaže. */
  transitCategoryIds = null,
  height = 380,
}) => {
  const [popup, setPopup] = useState(null);

  const isTransitGroup = useCallback(
    (g) => !!transitCategoryIds && g?.categoryId != null && transitCategoryIds.has(g.categoryId),
    [transitCategoryIds]
  );

  /* Prekidači slojeva.
     PRAVO I PRIKAZ SU DVIJE RAZLIČITE STVARI. `showContours`/`showPolygons`
     dolaze iz plaćenih sekcija i ovdje se NE mogu poništiti — prekidač smije
     samo sakriti ono što kupac ionako smije vidjeti, nikad otkriti ono što ne
     smije. Zato svugdje `pravo && prekidač`, nikad samo prekidač. */
  const [layerOn, setLayerOn] = useState({
    /* Doseg je RAZDVOJEN (zadatak 2): pješice i autom su dva različita odgovora
       na različita pitanja („može li se bez auta" / „koliko daleko vozom") i
       kupac ih pali svaki za sebe. Podatak je odvojio već backend — dva poziva
       u `customerSession` — ovdje se razdvaja samo prikaz. */
    poi: true, polygons: true, contoursWalk: true, contoursCar: true, transit: true,
  });

  /* Ugašeni POJASEVI dosega, ključem `<tip>-<minute>` (npr. `pedestrian-10`).

     Zašto skup ugašenih, a ne popis upaljenih: pojas koji stigne naknadno
     (drugi paket, druga ponuda) tako je upaljen bez da ga itko mora dodati —
     obrnuto bi novi doseg tiho bio nevidljiv. Isto pravilo kao `offCategories`.

     Zašto uz `contoursWalk`/`contoursCar`, a ne umjesto njih: grupni prekidač
     gasi cijeli način kretanja jednim klikom, što je i dalje najčešća radnja.
     Pojasevi su pod njim, kao kategorije pod „Sadržajima". */
  const [offContours, setOffContours] = useState(() => new Set());

  const toggleContour = useCallback((key) => {
    setOffContours((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const toggle = useCallback(
    (key) => setLayerOn((prev) => ({ ...prev, [key]: !prev[key] })),
    []
  );

  /* Ugašene KATEGORIJE (po `categoryId`), zasebno od grupnih prekidača.
     Drži se skup ONOGA ŠTO JE UGAŠENO, ne upaljenog: kategorija koja stigne
     naknadno (drugi paket, drugi odgovor) tako je upaljena bez da je itko
     mora dodati u popis. Obrnuto bi novi sadržaj tiho bio nevidljiv.

     Ključ je `categoryId`, ne ime: ime je operaterska postavka i mijenja se iz
     Managera — vezanje na njega tiho bi razvezalo prekidač pri preimenovanju. */
  const [offCategories, setOffCategories] = useState(() => new Set());

  const toggleCategory = useCallback((categoryId) => {
    if (categoryId == null) return;
    setOffCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  }, []);

  const categoryVisible = useCallback(
    (categoryId) => categoryId == null || !offCategories.has(categoryId),
    [offCategories]
  );

  /* Odabrana podloga.
     Mijenjanje podloge je GLEDANJE, ne uređivanje: kad kupac ode, ne ostaje
     ništa — zato smije stajati na kupčevoj karti, za razliku od odabira
     lokacije ili prebacivanja izvora ocjene. */
  const [basemap, setBasemap] = useState(DEFAULT_BASEMAP);
  /* 3D teren je IZBOR, ne zadano: karta je ovdje za čitanje gdje su
     sadržaji, a nagnuta karta skriva dio krugova iza „brda". Uključivanje
     nagne pogled (bez nagiba se reljef ne vidi), gašenje ga ispravi. */
  const [terrain3d, setTerrain3d] = useState(false);
  const glMapRef = useRef(null);
  const toggleTerrain3d = useCallback(() => {
    const next = !terrain3d;
    setTerrain3d(next);
    const map = glMapRef.current;
    try {
      if (next && map && map.getPitch() < 30) map.easeTo({ pitch: 55, duration: 700 });
      else if (!next && map && map.getPitch() > 5) map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    } catch {
      /* karta još nije spremna */
    }
  }, [terrain3d]);

  /* ID omotača — cilj „cijelog zaslona" (zadatak 1). Bez `containerId` bi
     maplibre u cijeli zaslon poslao SAMO spremnik karte, a popis slojeva je
     njegov BRAT: kupcu bi ostala karta s krugovima bez ijednog objašnjenja —
     baš na mjestu (mobitel, 380 px) gdje mu legenda najviše treba. `useId`
     daje jedinstven i stabilan id po instanci, pa dvije karte na stranici
     (poveznica za usporedbu) ne targiraju jedna drugoj omotač. */
  const wrapId = useId();

  /* `mapStyle` mora biti STABILNA referenca: satelit i reljef su objekti stila,
     a nova referenca pri svakom renderu tjera maplibre na `setStyle()` — karta
     bi treptala i svaki put ponovno slagala slojeve. `BASEMAP_OPTIONS` su
     modulske konstante, pa je dovoljno ne graditi novi objekt ovdje. */
  const basemapStyle = useMemo(
    () => (BASEMAPS.find((b) => b.value === basemap) || BASEMAPS[0]).style,
    [basemap]
  );

  const poiVisible = layerOn.poi;
  const polygonsVisible = showPolygons && layerOn.polygons;
  const transitVisible = layerOn.transit;

  /* Podloge — SAMO relevantne, po istim pravilima koja rabi izvještaj
     (BLOK B). Sve što `get-polygons` vrati, a nema odnosa prema adresi,
     ovdje se ne vidi: poligon na 2 km nije činjenica o adresi, a sedam
     naselja preko jedne zgrade je razlog zbog kojeg je ovo izdvojeno. */
  const relevantPolygons = useMemo(
    () => selectRelevantPolygonGroups({
      /* Filtar ide PRIJE pravila relevantnosti, ne u njega:
         `selectRelevantPolygonGroups` dijeli i izvještaj, a izvještaj
         legitimno nabraja zone koje na karti nisu nacrtane. */
      polygonGroups: (polygonGroups || []).filter(isDrawableForClient),
      location,
      addressSettlement,
    }),
    [polygonGroups, location, addressSettlement]
  );

  /* Jedan GeoJSON izvor za sve sadržaje umjesto DOM markera.
     Kategorija zna nositi stotine točaka; toliko `<Marker>` elemenata zaledi
     stranicu na mobitelu, a krugovi u sloju crta GPU. */
  const poiFeatures = useMemo(() => {
    // Bez lokacije nema ni odakle se mjeri udaljenost (a komponenta ionako
    // ne renderira — hook se ipak izvršava PRIJE ranog returna).
    if (!location) return { type: 'FeatureCollection', features: [] };
    const features = [];
    (pointGroups || []).forEach((g, gi) => {
      // Operater je taj sloj maknuo s karte.
      if (!isDrawableForClient(g)) return;
      // Prijevoz ima vlastiti sloj i vlastiti prekidač; ovdje bi se crtao
      // dvaput, a gašenje prekidača skinulo bi samo jedan od dva kruga.
      if (isTransitGroup(g)) return;
      // Kupac je ugasio baš tu kategoriju u legendi.
      if (!categoryVisible(g?.categoryId)) return;
      const category = g?.userFriendlyName || g?.categoryName || g?.tableName || 'Sadržaj';
      const color = colorForCategory(g?.categoryId, gi);
      (g?.pointGenericModel || []).forEach((p) => {
        const c = pointGeometryToWgs84(p?.geometry);
        // Točka bez upotrebljive geometrije se preskače; jedna loša ne smije
        // srušiti cijeli sloj.
        if (!c) return;
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          properties: {
            category,
            color,
            /* STRIKTNO (zadatak 3): bez rezervnog puta na prvi stupac. Za
               stajališta je rezerva bezopasna; na proizvoljnom sloju bi kao
               podebljani naslov oblačića stalo „javna zelena površina" ili
               „da". Sloj koji želi imena, dobije imenski stupac u Manageru. */
            name: stopNameFrom(g, p, { strict: true }),
            /* Zračna udaljenost od adrese. 0 je MJERENJE (točka na adresi),
               ne „nepoznato" — prikaz je ne smije progutati. */
            distanceKm: haversineKm(location.lat, location.lon, c.lat, c.lon),
            /* Vrsta i kategorija putuju u značajki SAMO zato da oblačić zna
               kad je ono o čemu govori prestalo biti nacrtano (v. `useEffect`
               niže). Ništa se od toga ne ispisuje. */
            kind: 'poi',
            categoryId: g?.categoryId ?? null,
          },
        });
      });
    });
    return { type: 'FeatureCollection', features };
  }, [pointGroups, isTransitGroup, categoryVisible, location]);

  /* Stajališta javnog prijevoza — zaseban izvor, da imaju svoju boju, svoj
     prekidač i da se crtaju IZNAD ostalih sadržaja. Kad je stajalište prekriveno
     s tri kruga trgovina, odgovor na „ima li tramvaj blizu" nije vidljiv. */
  const transitFeatures = useMemo(() => {
    if (!location) return { type: 'FeatureCollection', features: [] };
    const features = [];
    (pointGroups || []).forEach((g) => {
      if (!isDrawableForClient(g)) return;
      if (!isTransitGroup(g)) return;
      const category = g?.userFriendlyName || g?.categoryName || g?.tableName || 'Javni prijevoz';
      (g?.pointGenericModel || []).forEach((p) => {
        const c = pointGeometryToWgs84(p?.geometry);
        if (!c) return;
        /* NAMJERNO NESTRIKTNO, za razliku od POI sloja iznad.

           Rezervni put („prva upotrebljiva vrijednost") je pisan BAŠ za
           stajališta i ovdje nije rizik nego uvjet: `selectTransitStops`, koji
           hrani tablicu „Javni prijevoz u blizini" na ISTOJ stranici, zove
           `stopNameFrom` nestriktno. Striktno ovdje značilo bi da stajalište
           sa stupcima `Šifra` / `Oznaka` u tablici ima ime, a na karti nema —
           a upravo to je razlog zbog kojeg se ime uopće čita zajedničkom
           funkcijom (v. uvoz na vrhu datoteke). Razlika u imenu iste stvari na
           dva mjesta iste stranice čita se kao kvar u podacima.

           Rizik zbog kojeg POI ide striktno ovdje je malen: sloj stajališta
           nosi ime stajališta, ne vrstu objekta. */
        const name = stopNameFrom(g, p);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          properties: {
            category,
            color: TRANSIT_COLOR,
            /* Bez nadimka kategorijom: kategorija je u oblačiću svoj redak;
               dupli naslov bi bio „Tramvajska stajališta" dvaput. */
            name,
            distanceKm: haversineKm(location.lat, location.lon, c.lat, c.lon),
            kind: 'transit',
          },
        });
      });
    });
    return { type: 'FeatureCollection', features };
  }, [pointGroups, isTransitGroup, location]);

  /* Relevantne podloge u dvije razine: one koje SADRŽE lokaciju su činjenica
     o adresi (puna ispuna), a najbliža „u blizini" po sloju je kontekst (tanja
     linija, slabija ispuna). Kupac tako od boje čita je li podloga činjenica
     ili samo okolina. */
  const polygonFeatures = useMemo(() => {
    if (!polygonsVisible) return { type: 'FeatureCollection', features: [] };
    const features = [];
    const addTier = (entries, tier) => {
      entries.forEach((p, i) => {
        if (!Array.isArray(p?.ring) || p.ring.length < 3) return;
        features.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [p.ring] },
          properties: {
            name: p.name,
            /* IME SLOJA uz ime zone: „Črnomerec" sam ne kaže ČEGA je to zona,
               a upravo to je bila pritužba „ne znam koja je koja".

               ⚠ Kad poligon nema vlastito ime, `polygonDisplayName` pada na
               ime sloja — tada su obje vrijednosti iste i prikaz mora
               izostaviti jednu (ista zamka kao POI `name || category`, koja
               bi dala naslov „Parkovi" iznad retka „Parkovi"). */
            layerLabel: p.layerLabel && p.layerLabel !== p.name ? p.layerLabel : null,
            relation: polygonRelationLabel({ ...p, contains: tier === 'containing' }),
            tier,
            color: colorForPolygon(p.color, i),
            kind: 'polygon',
          },
        });
      });
    };
    addTier(relevantPolygons.containing, 'containing');
    addTier(relevantPolygons.nearby, 'nearby');
    return { type: 'FeatureCollection', features };
  }, [relevantPolygons, polygonsVisible]);

  /* Legenda nosi točke (kategorija + broj) i podloge (ime + odnos prema
     lokaciji). Boja bez objašnjenja je ukras; a podloga bez imena u legendi je
     ono što je vlasnik zamijerio — „ne znam koja je koja". */
  /* Koje se kategorije UOPĆE mogu gasiti — „sve/ništa" mora raditi nad istim
     skupom nad kojim rade pojedinačni prekidači, inače „Sakrij sve" ostavi
     nešto na karti i izgleda kao kvar. */
  const toggleableIds = useMemo(
    () => (pointGroups || [])
      .filter((g) => isDrawableForClient(g) && !isTransitGroup(g) && g?.categoryId != null)
      .map((g) => g.categoryId),
    [pointGroups, isTransitGroup]
  );
  const toggleableCount = useMemo(() => new Set(toggleableIds).size, [toggleableIds]);

  const legend = useMemo(() => {
    const seen = new Map();
    (pointGroups || []).forEach((g, gi) => {
      // Natpis za sloj koji se ne crta objašnjava boju koje na karti nema.
      if (!isDrawableForClient(g)) return;
      const transit = isTransitGroup(g);
      /* Legenda prati GRUPNE prekidače: natpis za ugašen sloj objašnjava boju
         koje na karti nema.

         ⚠ Ali NE prati po-kategorijske: ugašena kategorija MORA ostati u
         legendi, jer je legenda jedino mjesto s kojeg se pali natrag. Kad bi
         nestala, gašenje bi bilo nepovratno bez ponovnog učitavanja stranice.
         Ugašeni natpis se prikazuje prigušeno (`off`). */
      if (transit ? !transitVisible : !poiVisible) return;
      const label = g?.userFriendlyName || g?.categoryName || g?.tableName;
      const count = (g?.pointGenericModel || []).length;
      if (!label || count === 0) return;

      /* C2 (zadaća „sjene i prikaz slojeva"): isti sadržaj u OSM-u legitimno
         postoji i kao čvor i kao tlocrt — dvije grupe, isti natpis i ISTI
         `categoryId`. Na karti se crtaju OBE, pa brojka mora biti ZBROJ;
         „prva konfiguracija" bi pokazala 12 dok na karti stoji 20 točaka.
         Spaja se samo ISTA kategorija: isti natpis uz RAZLIČITU („Javni
         sadržaji" dvaput) čeka konfiguracijsku odluku i ostaje prvi redak. */
      const existing = seen.get(label);
      if (existing) {
        if (
          existing.categoryId != null &&
          existing.categoryId === (g?.categoryId ?? null)
        ) {
          existing.count += count;
        }
        return;
      }
      seen.set(label, {
        label,
        count,
        shape: 'dot',
        // `categoryId` čini natpis PREKIDAČEM. Bez njega je legenda ono što je
        // dosad bila — objašnjenje boje i ništa više.
        categoryId: g?.categoryId ?? null,
        section: transit ? 'transit' : 'poi',
        // Prijevoz ima vlastiti grupni prekidač; drugi prekidač za istu stvar
        // znači dva stanja koja se mogu razići.
        toggleable: !transit && g?.categoryId != null,
        off: !transit && !categoryVisible(g?.categoryId),
        color: transit ? TRANSIT_COLOR : colorForCategory(g?.categoryId, gi),
      });
    });
    if (polygonsVisible) {
      const addPolygon = (p, i) => {
        const label = p?.name;
        const relation = polygonRelationLabel({ ...p, contains: p.distanceKm === 0 });
        const key = `${label}|${relation}`;
        if (!label || seen.has(key)) return;
        seen.set(key, {
          label,
          relation,
          section: 'polygons',
          shape: 'area',
          color: colorForPolygon(p.color, i),
          context: p.distanceKm !== 0,
        });
      };
      relevantPolygons.containing.forEach(addPolygon);
      relevantPolygons.nearby.forEach(addPolygon);
    }
    return [...seen.values()];
  }, [pointGroups, relevantPolygons, polygonsVisible, poiVisible, transitVisible,
      isTransitGroup, categoryVisible]);

  /* Izokrone stižu bez identiteta; `ContourLayer` traži `id`/`sourceId` jer o
     njima ovisi i njegova animacija otkrivanja. */
  const contourData = useMemo(
    () => (contours || [])
      .filter((c) => Array.isArray(c?.coordinates) && c.coordinates.length > 2)
      .map((c) => ({
        ...c,
        id: `ro-contour-${c.type}-${c.timeMinutes}`,
        sourceId: `ro-contour-src-${c.type}-${c.timeMinutes}`,
      })),
    [contours]
  );

  /* ── Razdvojeni doseg (zadatak 2) ────────────────────────────────────────
     `contourData` ostaje SVE što je plaćeno — granice kretanja i početni kadar
     računaju se iz NJEGA. Gornje gašenje na `visibleContours` (samo crtanje)
     ne smije suziti maxBounds: karta koja odjednom odbije pomicanje ondje gdje
     je maloprije radila izgleda kao kvar, a nastala je iz „malog" prekidača. */
  const hasWalkContours = contourData.some((c) => c.type === 'pedestrian');
  const hasCarContours = contourData.some((c) => c.type === 'car');
  /* Ključ pojasa mora biti IZVEDEN na jednom mjestu: `groupRows` ga gradi za
     prekidač, a ovdje se po njemu filtrira. Dva zasebna sastavljanja istog
     niza raziđu se prvom izmjenom formata i prekidač prestane gasiti išta. */
  const contourKey = (c) => `${c.type}-${c.timeMinutes}`;

  const visibleContours = showContours
    ? contourData.filter((c) => {
      const modeOn = c.type === 'pedestrian' ? layerOn.contoursWalk : layerOn.contoursCar;
      return modeOn && !offContours.has(contourKey(c));
    })
    : [];

  /* Granice kretanja.
     Kupčevi podaci postoje samo oko JEDNE analizirane lokacije (propusnica
     pokriva `Customer:MaxDistanceFromAnalysisKm`, zadano 2 km). Bez granice
     kupac odluta na prazan dio karte i to izgleda kao kvar, a ne kao rub
     podataka. Zato pomicanje ostaje slobodno, ali unutar okvira podataka uz
     malu marginu — ograničenje je zbog razumljivosti, ne zbog sigurnosti. */
  const maxBounds = useMemo(() => {
    const coords = [];
    contourData.forEach((c) => coords.push(...c.coordinates));
    poiFeatures.features.forEach((f) => coords.push(f.geometry.coordinates));
    transitFeatures.features.forEach((f) => coords.push(f.geometry.coordinates));
    polygonFeatures.features.forEach((f) => coords.push(...f.geometry.coordinates[0]));
    if (location) coords.push([location.lon, location.lat]);
    if (coords.length === 0) return undefined;

    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    // Margina od ~1 km da rub podataka ne bude i rub kretanja — inače se karta
    // "odbija" od granice čim se dotakne najudaljeniji POI.
    const dLat = 1000 / 111132;
    const dLon = 1000 / (111132 * Math.cos((location?.lat ?? 45.8) * Math.PI / 180));
    return [
      [Math.min(...lons) - dLon, Math.min(...lats) - dLat],
      [Math.max(...lons) + dLon, Math.max(...lats) + dLat],
    ];
  }, [contourData, poiFeatures, transitFeatures, polygonFeatures, location]);

  /* Kadar se namješta jednom, na učitavanju: kasnije pomicanje je kupčevo i ne
     smije mu se otimati. Uzimaju se i izokrone, jer one određuju stvarni doseg
     prikaza — bez njih bi karta stala na najbližem POI-ju i 15-minutni krug bi
     ispao izvan kadra. */
  const handleLoad = useCallback((e) => {
    glMapRef.current = e?.target ?? null;
    try {
      const map = e.target;
      const coords = [];
      contourData.forEach((c) => coords.push(...c.coordinates));
      poiFeatures.features.forEach((f) => coords.push(f.geometry.coordinates));
      transitFeatures.features.forEach((f) => coords.push(f.geometry.coordinates));
      polygonFeatures.features.forEach((f) => coords.push(...f.geometry.coordinates[0]));
      if (location) coords.push([location.lon, location.lat]);
      if (coords.length < 2) return;
      const lons = coords.map((c) => c[0]);
      const lats = coords.map((c) => c[1]);
      map.fitBounds(
        [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding: 36, maxZoom: 15, duration: 0 }
      );
    } catch {
      /* Kadar je udobnost; njegov kvar ne smije srušiti kartu. */
    }
  }, [contourData, poiFeatures, transitFeatures, polygonFeatures, location]);

  /* Klik otvara oblačić o sadržaju. To je gledanje, ne uređivanje — ništa se
     ne sprema i ništa ne ostaje kad kupac ode.

     Sadržaj po vrsti značajke:
       točka  → ime (ako sloj ima imena), kategorija, „zračno X od adrese";
       poligon→ ime podloge i odnos prema adresi (poligon nema jednu točku,
                pa udaljenost nema što značiti). */
  const handleClick = useCallback((e) => {
    const f = e?.features?.[0];
    if (!f) { setPopup(null); return; }
    // Poligon nema „svoju" točku — popup ide na mjesto klika, jer bi prvi vrh
    // velikog prstena mogao biti izvan vidljivog dijela karte.
    const isPoint = f.geometry?.type === 'Point';
    const coords = isPoint ? f.geometry.coordinates : null;
    const p = f.properties || {};
    /* Udaljenost se čuva kao BROJ (0 je mjerenje); tekst se slaže prikazu,
       da „zračno" stoji uz svaki ispis i da format nosi `formatNearestDistanceKm`. */
    const distanceKm = isPoint && Number.isFinite(Number(p.distanceKm))
      ? Number(p.distanceKm)
      : null;
    setPopup({
      lon: coords ? coords[0] : e.lngLat?.lng,
      lat: coords ? coords[1] : e.lngLat?.lat,
      name: p.name || null,
      /* Točka: kategorija sadržaja. Poligon: ime sloja — isti redak, ista
         uloga („čega je ovo primjerak"), pa oblačić ima jedan oblik za obje
         vrste, a ne dva koja se uče zasebno. */
      category: isPoint ? (p.category || 'Sadržaj') : (p.layerLabel || null),
      color: p.color || null,
      distanceKm,
      relation: p.relation || null,
      /* Za gašenje oblačića kad sloj nestane — ne za ispis. */
      kind: p.kind || null,
      categoryId: Number.isFinite(Number(p.categoryId)) ? Number(p.categoryId) : null,
    });
  }, []);

  /* ── OBLAČIĆ SE GASI KAD ONO O ČEMU GOVORI VIŠE NIJE NACRTANO ────────────
     Zatečeno ponašanje: klik na trgovinu otvori oblačić, pa se ta kategorija
     ugasi u popisu slojeva — točka nestane s karte, a oblačić OSTANE visjeti
     nad praznom kartom i dalje tvrdi „Konzum, 320 m". Isto je radilo „Sakrij
     sve" i grupni prekidači.

     Rješenje je namjerno vezano uz PRAVO NA PRIKAZ, ne uz popis značajki:
     provjera „postoji li još ta točka u `poiFeatures`" bila bi skuplja (linearno
     po stotinama točaka pri svakom renderu) i lomila bi se na točkama bez
     identiteta. Vidljivost sloja je jedini uvjet koji je ovdje istinit.

     `categoryVisible(null)` je `true` — sadržaj bez `categoryId` se ionako ne
     može ugasiti pojedinačno, pa mu oblačić ne smije nestati. */
  useEffect(() => {
    if (!popup) return;
    const stillDrawn = popup.kind === 'poi'
      ? poiVisible && categoryVisible(popup.categoryId)
      : popup.kind === 'transit'
        ? transitVisible
        : popup.kind === 'polygon'
          ? polygonsVisible
          // Nepoznata vrsta: ne gasi se. Oblačić koji nestane bez razloga je
          // gori kvar od oblačića koji predugo stoji.
          : true;
    if (!stillDrawn) setPopup(null);
  }, [popup, poiVisible, transitVisible, polygonsVisible, categoryVisible]);

  /* Escape zatvara oblačić.
     Zatvarao se dosad samo klikom na križić (22 px) ili klikom u prazno — a
     „prazno" na gustoj karti znači promašiti stotinu krugova iz prve. Escape
     je uobičajen izlaz iz svakog privremenog sloja i ne košta ništa.
     Slušatelj visi samo dok oblačić postoji: trajni `keydown` na dokumentu s
     kupčeve stranice je trag koji ondje nema što raditi. */
  useEffect(() => {
    if (!popup) return undefined;
    const onKey = (ev) => { if (ev.key === 'Escape') setPopup(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [popup]);

  /* Pad vanjskog izvora se BILJEŽI, ne guta.
     Pločice visina dolaze s tuđeg javnog servisa; kad padne, karta i dalje radi
     (zasjenjenja jednostavno nema) i to je namjerno — ali dosad se nije vidjelo
     NIGDJE, pa je ovisnost u plaćenom proizvodu stajala bez ijednog mjerenja.

     Namjerno `console.warn`, a ne prikaz kupcu: zasjenjenje je kontekst, ne
     podatak o adresi, i njegov izostanak ne mijenja nijednu tvrdnju izvještaja.
     Poruka kupcu o kvaru koji ga se ne tiče je šum. */
  const handleMapError = useCallback((e) => {
    const src = e?.sourceId || e?.source?.id;
    if (src === TERRAIN_SOURCE_ID || src === TERRAIN_3D_SOURCE_ID) {
      console.warn('[karta] izvor visina nedostupan — karta ostaje bez zasjenjenja', e?.error?.message || e?.error || '');
      return;
    }
    console.warn('[karta] maplibre greška', src || '', e?.error?.message || e?.error || '');
  }, []);

  if (!location) return null;

  /* Skupni prekidači, kao PODACI a ne kao JSX.
     Prije su bili pet puta prepisani gumb u traci; sad ih popis crta jednim
     obrascem, pa se novi sloj dodaje retkom ovdje, a ne još jednim blokom
     razmještaja.

     ⚠ `pravo && prekidač` u `on`, i uvjet postojanja u `show`: prekidač za
     sloj kojeg nema je obećanje koje puca na klik. */
  /* Namjerno OBIČAN niz, ne `useMemo`: stoji ISPOD ranog izlaza
     `if (!location) return null`, pa bi kao hook bio pozvan uvjetno — što
     eslint (`react-hooks/rules-of-hooks`) i hvata, a testovi ne, jer uvijek
     šalju lokaciju. Pet objekata po renderu ionako ne treba pamćenje. */
  const groupRows = [
    {
      key: 'poi',
      section: 'poi',
      label: 'Sadržaji',
      show: poiFeatures.features.length > 0 || !layerOn.poi,
      on: layerOn.poi,
      onToggle: () => toggle('poi'),
    },
    {
      key: 'transit',
      section: 'transit',
      label: 'Javni prijevoz',
      show: transitFeatures.features.length > 0,
      on: layerOn.transit,
      onToggle: () => toggle('transit'),
    },
    {
      key: 'polygons',
      section: 'polygons',
      label: 'Podloge',
      show: showPolygons
        && (relevantPolygons.containing.length > 0 || relevantPolygons.nearby.length > 0),
      on: layerOn.polygons,
      onToggle: () => toggle('polygons'),
    },
    {
      key: 'contoursWalk',
      section: 'contours',
      label: 'Doseg pješice',
      show: showContours && hasWalkContours,
      on: layerOn.contoursWalk,
      onToggle: () => toggle('contoursWalk'),
    },
    {
      key: 'contoursCar',
      section: 'contours',
      label: 'Doseg autom',
      show: showContours && hasCarContours,
      on: layerOn.contoursCar,
      onToggle: () => toggle('contoursCar'),
    },
  ].filter((g) => g.show);

  /* Pojasevi dosega kao POJEDINAČNI retci, ispod svog grupnog prekidača.

     Zatečeno: „Doseg pješice" je palio i gasio svih pet pojaseva odjednom, pa
     se 5-minutni krug nije dao pogledati bez 15-minutnog preko njega — a to je
     upravo usporedba zbog koje izokrone i postoje.

     Redak se prikazuje samo dok je njegov NAČIN upaljen: prekidač za pojas
     ugašenog načina ne bi promijenio ništa na karti, a stajao bi upaljen. */
  const contourRows = showContours
    ? contourData
      .filter((c) => (c.type === 'pedestrian' ? layerOn.contoursWalk : layerOn.contoursCar))
      // Poredak je vremenski, ne redoslijed dolaska s poslužitelja: 5, 10, 15.
      .slice()
      .sort((a, b) => (a.type === b.type
        ? (a.timeMinutes ?? 0) - (b.timeMinutes ?? 0)
        : (a.type === 'pedestrian' ? -1 : 1)))
      .map((c) => {
        const key = contourKey(c);
        return {
          key,
          section: 'contours',
          label: `${c.type === 'pedestrian' ? 'Pješice' : 'Autom'} ${c.timeMinutes} min`,
          on: !offContours.has(key),
          onToggle: () => toggleContour(key),
          isBand: true,
        };
      })
    : [];


  return (
    /* VISINA KARTE JE CSS VARIJABLA NA OMOTAČU, a ne inline visina karte.

       Dva razloga, oba nastala u ovom zahvatu:
         • popis slojeva na širokom zaslonu stoji UZ kartu i mora biti jednako
           visok — bez zajedničke varijable bi popis od dvadeset redaka
           rastegnuo redak rešetke i karta bi plutala uz dvostruko viši stupac;
         • 380 px je MOBILNA mjera; na širokom zaslonu je karta veličine
           sličice. CSS to sada podiže (`max(…, 52vh)`), a inline visina bi mu
           to onemogućila — inline stil nadjačava svako pravilo iz datoteke.

       Prop `height` ostaje ugovor komponente i DONJA granica: pozivatelj koji
       traži nižu kartu je i dobije, samo je više ne dobiva i na 1600 px. */
    <div className="ro-map-wrap" id={wrapId} style={{ '--ro-map-h-base': `${height}px` }}>
      <div className="ro-map">
        {/* Podloga stoji NA karti, kao u svakom kartografskom alatu — ondje je
            se traži, a ne u redu gumba iznad. Odgovara na drugo pitanje od
            slojeva: slojevi biraju ŠTO se crta, podloga ISPOD ČEGA. */}
        {BASEMAPS.length > 1 && (
          <div className="ro-basemaps" role="radiogroup" aria-label="Podloga karte">
            {BASEMAPS.map((b) => (
              <button
                key={b.value}
                type="button"
                role="radio"
                aria-checked={basemap === b.value}
                className={`ro-basemap-btn${basemap === b.value ? ' is-on' : ''}`}
                onClick={() => setBasemap(b.value)}
              >
                {b.label}
              </button>
            ))}
          </div>
        )}

        {hasTerrainSource() && (
          <button
            type="button"
            className={`ro-terrain-btn${terrain3d ? ' is-on' : ''}`}
            aria-pressed={terrain3d}
            onClick={toggleTerrain3d}
            title="Reljef iz digitalnog modela visina — samo prikaz"
          >
            3D teren
          </button>
        )}

        <MapGl
          initialViewState={{ longitude: location.lon, latitude: location.lat, zoom: 13 }}
          style={{ width: '100%', height: '100%' }}
          mapStyle={basemapStyle}
          mapLib={maplibre}
          onLoad={handleLoad}
          onError={handleMapError}
          onClick={handleClick}
          interactiveLayerIds={[TRANSIT_LAYER_ID, POI_LAYER_ID, POLYGON_LAYER_ID]}
          maxBounds={maxBounds}
          minZoom={11}
        >
          {/* Kontrole za GLEDANJE, iste kakve ima interna karta.
              Zum i kompas jer se karta na dodirnom zaslonu teško zumira
              prstima; mjerilo jer je „koliko je to daleko" pitanje zbog kojeg
              kupac kartu i otvara; cijeli zaslon jer se na mobitelu u okviru
              od 380 px ne vidi ni jedan doseg pješice.
              Nijedna ne ostavlja trag kad kupac ode. */}
          {/* Zasjenjenje terena ISPOD svih naših slojeva. Traženi „reljef",
              ali kao osjećaj nagiba, ne kao druga karta preko prve.
              Namjerno samo na svijetloj i tamnoj podlozi (v. HILLSHADE_ON):
              satelit ga već nosi u snimci, a „Reljef" ga sam crta. */}
          {HILLSHADE_ON.has(basemap) && hasTerrainSource() && (
            <Source
              id={TERRAIN_SOURCE_ID}
              type="raster-dem"
              tiles={[TERRAIN_TILES_URL]}
              tileSize={256}
              maxzoom={TERRAIN_MAXZOOM}
              encoding={TERRAIN_ENCODING}
            >
              <Layer
                id={HILLSHADE_LAYER_ID}
                type="hillshade"
                paint={{
                  // Prigušeno namjerno: zadatak podloge je da se NE natječe sa
                  // sadržajem. Jače zasjenjenje lijepo izgleda na praznoj karti
                  // i pojede krugove čim ih se pojavi stotinu.
                  'hillshade-exaggeration': 0.35,
                  'hillshade-shadow-color': '#6b7280',
                  'hillshade-highlight-color': '#ffffff',
                  'hillshade-accent-color': '#9ca3af',
                }}
              />
            </Source>
          )}

          {/* 3D teren: izvor ostaje montiran, prekidač samo pali/gasi teren.
              Ravno zasjenjenje iznad ima SVOJ izvor — maplibre traži dva. */}
          <MapTerrain3D enabled={terrain3d} />

          <NavigationControl position="top-right" visualizePitch />
          {/* CIJELOM ZASLONU je cilj OMOTAČ (karta + popis slojeva), ne sama
              karta — v. `wrapId` gore. Skrivanje gumba umjesto toga bilo bi
              gubitak, ne popravak. */}
          <FullscreenControl position="top-right" containerId={wrapId} />
          <ScaleControl position="bottom-left" maxWidth={120} unit="metric" />
          {/* Crta se `visibleContours` — NE `contourData`. Razlika je namjerna
              i objašnjena gore: `contourData` nosi granice kretanja i početni
              kadar, pa gašenje jednog dosega ne smije suziti kartu.
              (Ovdje je zaostao stari `contoursVisible`, kojeg više nema —
              komponenta je zbog toga padala na svakom renderu.) */}
          {visibleContours.map((c, i) => (
            <ContourLayer
              key={c.sourceId}
              contourData={c}
              showPedestrianContours
              showCarContours
              staggerIndex={i}
            />
          ))}

          {/* Poligoni se dodaju PRIJE točaka, dakle ispod njih: zona je podloga,
              a sadržaji su ono što se čita. Obrnut redoslijed prekrio bi
              krugove ispunom zone.

              Dvije razine (BLOK B): „containing" je činjenica o adresi, a
              „nearby" je kontekst — tanja linija i slabija ispuna, da težina
              boje ne laže o važnosti. */}
          {polygonFeatures.features.length > 0 && (
            <Source id="ro-polygons-src" type="geojson" data={polygonFeatures}>
              <Layer
                id={POLYGON_LAYER_ID}
                type="fill"
                paint={{
                  'fill-color': ['get', 'color'],
                  /* Pojačano: 0,07 / 0,18 bilo je praktički nevidljivo ispod
                     mase POI krugova — vlasnik je to i prijavio („ne vide se
                     poligoni"). Namjerno se NE ide više: poligoni leže ISPOD
                     točaka i jača ispuna ih proguta u gustom centru. */
                  'fill-opacity': ['case', ['==', ['get', 'tier'], 'nearby'], 0.14, 0.28],
                }}
              />
              <Layer
                id={`${POLYGON_LAYER_ID}-stroke`}
                type="line"
                paint={{
                  'line-color': ['get', 'color'],
                  /* Rub nosi glavninu čitljivosti: obris se vidi i preko
                     točaka, a ispuna ne — zato raste više od ispune. */
                  'line-width': ['case', ['==', ['get', 'tier'], 'nearby'], 1.2, 2.2],
                  'line-opacity': ['case', ['==', ['get', 'tier'], 'nearby'], 0.6, 0.9],
                }}
              />
            </Source>
          )}

          {poiVisible && poiFeatures.features.length > 0 && (
            <Source id="ro-poi-src" type="geojson" data={poiFeatures}>
              <Layer
                id={POI_LAYER_ID}
                type="circle"
                paint={{
                  'circle-radius': 5,
                  'circle-color': ['get', 'color'],
                  'circle-stroke-width': 1.5,
                  'circle-stroke-color': '#ffffff',
                  'circle-opacity': 0.9,
                }}
              />
            </Source>
          )}

          {/* Prijevoz POSLIJE ostalih sadržaja, dakle iznad njih, i s većim
              krugom: to je sloj koji kupac traži prvi. */}
          {transitVisible && transitFeatures.features.length > 0 && (
            <Source id="ro-transit-src" type="geojson" data={transitFeatures}>
              <Layer
                id={TRANSIT_LAYER_ID}
                type="circle"
                paint={{
                  'circle-radius': 6.5,
                  'circle-color': TRANSIT_COLOR,
                  'circle-stroke-width': 2,
                  'circle-stroke-color': '#ffffff',
                  'circle-opacity': 0.95,
                }}
              />
            </Source>
          )}

          {/* ANALIZIRANA ADRESA — mora se vidjeti prije svega ostalog.
              Prije je ovo bio krug od 16 px u boji `#2563eb`, a to je TOČNO
              `CATEGORY_COLORS[0]` — dakle ista boja kao prva kategorija POI-ja,
              samo malo veći. Otud „teško je zaključiti u masi POI-ja".

              Sada se razlikuje po TRI stvari odjednom, jer u gustom centru
              nijedna sama nije dovoljna:
                • OBLIKOM — kap s vrhom, a svi POI-ji su krugovi. Oblik se
                  raspoznaje i kad su boje slične i kad je sve sitno;
                • AUREOLOM — svijetli prsten odvaja je od svega ispod;
                • NATPISOM — adresa stoji ispod oznake, pa nema dvojbe koja je
                  točka „moja". Natpis je uvijek vidljiv, ne na prijelaz mišem:
                  na dodirnom zaslonu prijelaza nema.
              `anchor="bottom"` jer vrh kapi pokazuje točku, a ne njezino
              središte. */}
          <Marker longitude={location.lon} latitude={location.lat} anchor="bottom">
            <div className="ro-map-subject">
              <span className="ro-map-subject-halo" aria-hidden="true" />
              <span className="ro-map-subject-pin" aria-hidden="true" />
              <span className="ro-map-subject-label">
                {addressLabel || 'Analizirana lokacija'}
              </span>
            </div>
          </Marker>

          {popup && (
            <Popup
              longitude={popup.lon}
              latitude={popup.lat}
              closeButton
              closeOnClick={false}
              onClose={() => setPopup(null)}
              /* SIDRO SE NE ZADAJE — namjerno.
                 Bilo je `anchor="bottom"`, dakle oblačić UVIJEK iznad točke.
                 Karta je visoka 380 px; klik na sadržaj pri njezinu gornjem
                 rubu tada gura oblačić izvan okvira i kupac vidi odrezan
                 pravokutnik. Bez `anchor` maplibre bira stranu tako da
                 oblačić stane u kartu — to mu je i zadano ponašanje, koje je
                 zadavanje sidra isključilo.
                 `offset` je onda nužan: bez njega oblačić sjedne NA točku o
                 kojoj govori i pokrije ju. */
              offset={14}
              /* Maplibreov zadani `maxWidth` je 240 px, a to je UŽE od zbroja
                 `.ro-map-popup` (220) i ispune `.maplibregl-popup-content`
                 (2×12) — duga imena su se lomila prije nego što CSS kaže. */
              maxWidth="264px"
            >
              {/* Tri retka po važnosti: ime (može ga ne biti — redak tada
                  OTPADA, ne ostaje prazan ni se ponavlja kategorija), ispod
                  kategorija, ispod udaljenost. Poligon: ime + odnos.

                  „ZRAČNO" nije ukras u rečenici: na istoj karti stoje izokrone
                  PJEŠAČKOG dosega, pa gola brojka „320 m" obećava vrijeme
                  hoda koje preko pruge ili ograde ne postoji. Riječ razdvaja
                  podatak od tvrdnje. */}
              <div className="ro-map-popup">
                {popup.name && (
                  <div className="ro-map-popup-name">
                    {popup.color && (
                      <span
                        className="ro-map-popup-dot"
                        aria-hidden="true"
                        style={{ background: popup.color }}
                      />
                    )}
                    {popup.name}
                  </div>
                )}
                {popup.category && <div className="ro-map-popup-cat">{popup.category}</div>}
                {popup.distanceKm != null && (
                  <div className="ro-map-popup-dist">
                    zračno {formatNearestDistanceKm(popup.distanceKm)} od adrese
                  </div>
                )}
                {popup.relation && <div className="ro-map-popup-relation">{popup.relation}</div>}
              </div>
            </Popup>
          )}
        </MapGl>
      </div>

      {/* ══ JEDAN POPIS SLOJEVA ═══════════════════════════════════════════
          Prije su ovo bile DVIJE kontrole: traka od četiri gumba iznad karte i
          legenda ispod nje, koja je naknadno dobila prekidače po kategoriji.
          Dvije skupine prekidača, različitog izgleda, za istu vrstu posla —
          korisnik je to i prijavio kao neintuitivno. Spojeno je u jedan popis:
          redak = sloj, s kvačicom, bojom, imenom i brojem.

          ⚠ PRAVO I PRIKAZ OSTAJU DVIJE STVARI. Svugdje `pravo && prekidač`
          (`showPolygons && layerOn.polygons`, `showContours && …`), nikad samo
          prekidač: prekidač smije SAKRITI ono što kupac ionako smije vidjeti,
          nikad OTKRITI ono što ne smije. */}
      {(groupRows.length > 0 || legend.length > 0) && (
        <div className="ro-layers" role="group" aria-label="Slojevi na karti">
          <div className="ro-layers-head">
            <span className="ro-layers-title">Slojevi</span>
            {/* „Sve / ništa" se pojavljuje tek kad ima što gasiti. Uz jednu
                kategoriju bi dva gumba objašnjavala izbor kojeg nema. */}
            {toggleableCount > 1 && (
              <span className="ro-map-legend-actions">
                <button
                  type="button"
                  className="ro-map-legend-action"
                  onClick={() => setOffCategories(new Set())}
                  disabled={offCategories.size === 0}
                >
                  Prikaži sve
                </button>
                <button
                  type="button"
                  className="ro-map-legend-action"
                  onClick={() => setOffCategories(new Set(toggleableIds))}
                  disabled={offCategories.size >= toggleableCount}
                >
                  Sakrij sve
                </button>
              </span>
            )}
          </div>

          {LAYER_SECTIONS.map((section) => {
            const groups = groupRows.filter((g) => g.section === section.key);
            const items = legend.filter((l) => l.section === section.key);
            if (groups.length === 0 && items.length === 0) return null;

            return (
              <div className="ro-layers-section" key={section.key}>
                <div className="ro-layers-section-title">{section.title}</div>

                {[...groups, ...contourRows.filter((c) => c.section === section.key)].map((g) => (
                  /* Skupni prekidač. Pristupačno ime je GOLA riječ („Sadržaji"),
                     bez kvačice i broja — kvačica je `aria-hidden`, jer stanje
                     već nosi `aria-pressed`. Dva izvora istog stanja u imenu i
                     atributu čitač ekrana pročita dvaput. */
                  <button
                    key={g.key}
                    type="button"
                    className={`ro-layers-row ${g.isBand ? 'ro-layers-band' : 'ro-layers-group'}${g.on ? '' : ' is-off'}`}
                    aria-pressed={g.on}
                    onClick={g.onToggle}
                  >
                    <span className={`ro-check${g.on ? ' is-on' : ''}`} aria-hidden="true" />
                    {g.label}
                  </button>
                ))}

                <ul className="ro-map-legend">
                  {items.map((l) => {
                    const body = (
                      <>
                        {l.toggleable
                          ? <span className={`ro-check${l.off ? '' : ' is-on'}`} aria-hidden="true" />
                          : <span className="ro-check-spacer" aria-hidden="true" />}
                        <span
                          className={`ro-map-swatch${l.shape === 'area' ? ' ro-map-swatch-area' : ''}`}
                          style={{ background: l.color }}
                        />
                        <span className="ro-layers-label">{l.label}</span>
                        {l.relation ? (
                          /* Odnos prema lokaciji je dio zahtjeva, ne ukras: „koja
                             je koja podloga" bez „gdje je prema meni" je pola
                             odgovora. */
                          <span className={`ro-map-relation${l.context ? ' ro-map-relation-context' : ''}`}>
                            {l.relation}
                          </span>
                        ) : (
                          <span className="ro-map-count">{l.count}</span>
                        )}
                      </>
                    );

                    return (
                      <li
                        key={`${l.label}|${l.relation || ''}`}
                        className={l.off ? 'is-off' : undefined}
                      >
                        {l.toggleable ? (
                          /* GUMB, ne `onClick` na `<li>`: redak koji pali i gasi
                             sloj mora biti dohvatljiv tipkovnicom i najavljen
                             čitaču ekrana. */
                          <button
                            type="button"
                            className="ro-map-legend-toggle ro-layers-row"
                            aria-pressed={!l.off}
                            title={l.off ? `Prikaži: ${l.label}` : `Sakrij: ${l.label}`}
                            onClick={() => toggleCategory(l.categoryId)}
                          >
                            {body}
                          </button>
                        ) : (
                          <span className="ro-layers-row ro-layers-static">{body}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ReadOnlyMap;
