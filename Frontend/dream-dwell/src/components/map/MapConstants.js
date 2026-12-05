// ============================================================================
// MAP CONSTANTS
// ============================================================================

export const DEFAULT_POSITION = [45.8150, 15.9819]; // Zagreb coordinates
export const DEFAULT_ZOOM = 14;

const GLYPHS_URL = 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf';

const ESRI_SATELLITE_SOURCE = {
  type: 'raster',
  tiles: [
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
  ],
  tileSize: 256,
  attribution: 'Tiles © Esri'
};

const ESRI_SATELLITE_LAYER = {
  id: 'esri-satellite',
  type: 'raster',
  source: 'esri-satellite',
  paint: {
    'raster-opacity': 1
  }
};

const SATELLITE_STYLE = {
  version: 8,
  glyphs: GLYPHS_URL,
  sources: {
    'esri-satellite': ESRI_SATELLITE_SOURCE
  },
  layers: [ESRI_SATELLITE_LAYER]
};

/** Esri reference overlay (transparent PNG with labels only). */
const esriReferenceSource = (service) => ({
  type: 'raster',
  tiles: [
    `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/${service}/MapServer/tile/{z}/{y}/{x}`
  ],
  tileSize: 256,
  attribution: 'Labels © Esri'
});

/**
 * Satellite with street and place names on top — the same pairing Esri
 * serves as its "Imagery Hybrid" basemap.
 */
const SATELLITE_LABELS_STYLE = {
  version: 8,
  glyphs: GLYPHS_URL,
  sources: {
    'esri-satellite': ESRI_SATELLITE_SOURCE,
    'esri-transportation': esriReferenceSource('World_Transportation'),
    'esri-places': esriReferenceSource('World_Boundaries_and_Places')
  },
  layers: [
    ESRI_SATELLITE_LAYER,
    { id: 'esri-transportation', type: 'raster', source: 'esri-transportation' },
    { id: 'esri-places', type: 'raster', source: 'esri-places' }
  ]
};

const OPENTOPO_STYLE = {
  version: 8,
  glyphs: GLYPHS_URL,
  sources: {
    'opentopo': {
      type: 'raster',
      tiles: [
        'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'
      ],
      tileSize: 256,
      attribution: '© OpenTopoMap (CC-BY-SA)'
    }
  },
  layers: [
    {
      id: 'opentopo',
      type: 'raster',
      source: 'opentopo',
      paint: {
        'raster-opacity': 1
      }
    }
  ]
};

export const BASEMAP_OPTIONS = [
  { 
    value: 'satellite', 
    label: '🛰️ Satellite', 
    url: SATELLITE_STYLE
  },
  { 
    value: 'streets', 
    label: '🗺️ Streets', 
    url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
  },
  { 
    value: 'terrain', 
    label: '🏔️ Terrain', 
    url: OPENTOPO_STYLE
  },
  { 
    value: 'dark', 
    label: '🌙 Dark', 
    url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
  },
  {
    value: 'satellite-labels',
    label: '🛰️ Satellite + labels',
    url: SATELLITE_LABELS_STYLE
  }
];

/** Vremenski razred (isti za sve 4 tipa prometa) */
export const ZAGREB_SKB_TIME_SLOTS = [
  { value: 'Lday', label: 'Lday (dan)' },
  { value: 'Lden', label: 'Lden' },
  { value: 'Leve', label: 'Leve (večer)' },
  { value: 'Lnight', label: 'Lnight (noć)' },
];

/** Redoslijed stupaca u tablici buke (usklađeno s WMS slojevima) */
export const ZAGREB_SKB_TIME_SLOT_VALUES = ['Lday', 'Lden', 'Leve', 'Lnight'];

/**
 * Naziv sekcije o buci — JEDAN izvor. Prije ove konstante isti WMS sloj nosio
 * je četiri različita naslova („Buka", „Buka (strategijska karta — razina,
 * dB)", „1.6 Posebna tabela buke na lokaciji"…) ovisno o rendereru; rendereri
 * koji žele kontekst NADograđuju ovu osnovu, ne pišu svoju.
 */
export const ZAGREB_SKB_NOISE_TITLE_HR = 'Buka';

const SKB_TRANSPORT_PREFIX = {
  cesta: 'SKB_R4_Cestovni_promet',
  industrija: 'SKB_R4_Industrijski_pogon',
  tramvaj: 'SKB_R4_Tramvajski_promet',
  zeljeznica: 'SKB_R4_Zeljeznicki_promet',
};

/** Ime WMS sloja za tip prometa + razred (npr. Lday) */
export function skbLayerName(transportKey, timeSlot) {
  const prefix = SKB_TRANSPORT_PREFIX[transportKey];
  if (!prefix || !timeSlot) return null;
  return `${prefix}_${timeSlot}`;
}

export const ZAGREB_SKB_TRANSPORT_ORDER = ['cesta', 'industrija', 'tramvaj', 'zeljeznica'];

/** Ključevi za i18n (map.wmsSkb*) */
export const ZAGREB_SKB_TRANSPORT_I18N_KEYS = {
  cesta: 'map.wmsSkbCesta',
  industrija: 'map.wmsSkbIndustrija',
  tramvaj: 'map.wmsSkbTramvaj',
  zeljeznica: 'map.wmsSkbZeljeznica',
};

/** Statički HR nazivi za PDF / dijeljeni izvještaj (bez i18n) */
export const ZAGREB_SKB_TRANSPORT_LABELS_HR = {
  cesta: 'Cestovni promet',
  industrija: 'Industrijski pogon',
  tramvaj: 'Tramvajski promet',
  zeljeznica: 'Željeznički promet',
};

/** Isti izvori kao pridjev uz „buka" („Povišena cestovna buka"). */
export const ZAGREB_SKB_NOISE_ADJ_HR = {
  cesta: 'cestovna',
  industrija: 'industrijska',
  tramvaj: 'tramvajska',
  zeljeznica: 'željeznička',
};

/** Javni WMS SKB (strategijska karta buke) — slojevi s Geoportala Grada Zagreba */
export const ZAGREB_SKB_WMS_LAYERS = [
  { value: 'SKB_R4_Cestovni_promet_Lday', label: 'Cestovni promet — Lday' },
  { value: 'SKB_R4_Cestovni_promet_Lden', label: 'Cestovni promet — Lden' },
  { value: 'SKB_R4_Cestovni_promet_Leve', label: 'Cestovni promet — Leve' },
  { value: 'SKB_R4_Cestovni_promet_Lnight', label: 'Cestovni promet — Lnight' },
  { value: 'SKB_R4_Industrijski_pogon_Lday', label: 'Industrijski pogon — Lday' },
  { value: 'SKB_R4_Industrijski_pogon_Lden', label: 'Industrijski pogon — Lden' },
  { value: 'SKB_R4_Industrijski_pogon_Leve', label: 'Industrijski pogon — Leve' },
  { value: 'SKB_R4_Industrijski_pogon_Lnight', label: 'Industrijski pogon — Lnight' },
  { value: 'SKB_R4_Tramvajski_promet_Lday', label: 'Tramvajski promet — Lday' },
  { value: 'SKB_R4_Tramvajski_promet_Lden', label: 'Tramvajski promet — Lden' },
  { value: 'SKB_R4_Tramvajski_promet_Leve', label: 'Tramvajski promet — Leve' },
  { value: 'SKB_R4_Tramvajski_promet_Lnight', label: 'Tramvajski promet — Lnight' },
  { value: 'SKB_R4_Zeljeznicki_promet_Lday', label: 'Željeznički promet — Lday' },
  { value: 'SKB_R4_Zeljeznicki_promet_Lden', label: 'Željeznički promet — Lden' },
  { value: 'SKB_R4_Zeljeznicki_promet_Leve', label: 'Željeznički promet — Leve' },
  { value: 'SKB_R4_Zeljeznicki_promet_Lnight', label: 'Željeznički promet — Lnight' },
];

export const CONTOUR_COLORS = {
  pedestrian: {
    5: '#228B22',   // Light green
    10: '#32CD32',  // Lime green
    15: '#90EE90',  // Forest green
    30: '#CFF5CF'   // Very light green
  },
  car: {
    5: '#FFB6C1',   // Light pink
    10: '#FF69B4',  // Hot pink
    15: '#DC143C'   // Crimson
  }
};

