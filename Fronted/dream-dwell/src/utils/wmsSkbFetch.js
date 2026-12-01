import {
  ZAGREB_SKB_TRANSPORT_ORDER,
  ZAGREB_SKB_TIME_SLOT_VALUES,
  skbLayerName,
} from '../components/map/MapConstants';
import { extractSkbRazinaDb } from './wmsSkbFormat';

import API_BASE_URL from '../config/api';

/** Dimenzija sintetičkog rastera za GetFeatureInfo (ne mora odgovarati karti). */
const SKB_GFI_WIDTH = 256;
const SKB_GFI_HEIGHT = 256;

/**
 * Minimalan geografski okvir oko odabrane točke (≈ dvostruki polumjer),
 * da WMS uzorkuje buku za zgradu a ne za cijeli viewport.
 */
const SKB_BBOX_HALF_METERS = 65;

function metersToDegDelta(latDeg, meters) {
  const φ = (latDeg * Math.PI) / 180;
  const cos = Math.cos(φ);
  const safeCos = Math.abs(cos) < 1e-6 ? 1e-6 : cos;
  return {
    dLat: meters / 111320,
    dLon: meters / (111320 * safeCos),
  };
}

/**
 * BBOX oko (lng, lat) i piksel (I,J) u istom rasteru — WMS 1.3.0, slika sjever prema gore,
 * (0,0) gornji lijevi kut (sjeverozapadni kut BBOX-a).
 */
function skbTightBBoxAndPixel(lng, latN, width, height, halfMeters) {
  const { dLat, dLon } = metersToDegDelta(latN, halfMeters);
  const west = lng - dLon;
  const east = lng + dLon;
  const south = latN - dLat;
  const north = latN + dLat;
  const lonSpan = east - west;
  const latSpan = north - south;
  let i = Math.floor(((lng - west) / lonSpan) * width);
  let j = Math.floor(((north - latN) / latSpan) * height);
  i = Math.max(0, Math.min(width - 1, i));
  j = Math.max(0, Math.min(height - 1, j));
  return { west, south, east, north, i, j };
}

function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

/**
 * Dohvaća razinu buke (dB) za sve WMS slojeve SKB u točki odabrane lokacije.
 * Koristi uski BBOX oko zgrade (ne cijeli viewport) i I/J u tom rasteru — usklađeno s GetFeatureInfo.
 * @param {number} lat
 * @param {number} lon
 * @param {string} [timeSlot='Lday'] — za naglasak stupca i byTransport
 * @param {object} [headers] — eksplicitna zaglavlja (npr. X-Customer-Token);
 *   bez njega vrijedi globalni fetch wrapper s Keycloak bearerom.
 */
export async function fetchSkbNoiseForLocation(lat, lon, timeSlot = 'Lday', headers = undefined) {
  if (lat == null || lon == null) {
    throw new Error('MISSING_MAP_OR_LOCATION');
  }
  const lng = Number(lon);
  const latN = Number(lat);
  if (!Number.isFinite(lng) || !Number.isFinite(latN)) {
    throw new Error('INVALID_COORDINATES');
  }

  const width = SKB_GFI_WIDTH;
  const height = SKB_GFI_HEIGHT;
  const { west, south, east, north, i, j } = skbTightBBoxAndPixel(
    lng,
    latN,
    width,
    height,
    SKB_BBOX_HALF_METERS
  );

  const doOne = (layer) => {
    const params = new URLSearchParams({
      layer,
      west: String(west),
      south: String(south),
      east: String(east),
      north: String(north),
      width: String(width),
      height: String(height),
      i: String(i),
      j: String(j),
    });
    // No explicit auth headers by default: AuthContext installs a global
    // window.fetch wrapper that attaches the bearer token to every /api call,
    // so this works under the backend's fallback authorization policy. The
    // customer page passes X-Customer-Token + X-Analysis-Id explicitly (no
    // Keycloak there). Also avoids sending Accept: application/json on a WMS
    // GetFeatureInfo that may answer in XML.
    return fetch(`${API_BASE_URL}/WmsZagreb/skb-feature-info?${params}`, headers ? { headers } : undefined).then(async (res) => {
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      return parseBody(text);
    });
  };

  const transports = ZAGREB_SKB_TRANSPORT_ORDER;
  const timeSlots = ZAGREB_SKB_TIME_SLOT_VALUES;
  const tasks = [];
  for (const tk of transports) {
    for (const ts of timeSlots) {
      const layer = skbLayerName(tk, ts);
      if (layer) tasks.push({ tk, ts, layer });
    }
  }
  const results = await Promise.allSettled(tasks.map((task) => doOne(task.layer)));

  const noiseRazinaDb = {};
  transports.forEach((tk) => {
    noiseRazinaDb[tk] = {};
    timeSlots.forEach((ts) => {
      noiseRazinaDb[tk][ts] = null;
    });
  });
  tasks.forEach((task, idx) => {
    const r = results[idx];
    if (r.status === 'fulfilled') {
      noiseRazinaDb[task.tk][task.ts] = extractSkbRazinaDb(r.value);
    }
  });

  const byTransport = Object.fromEntries(
    transports.map((tk) => {
      const taskIdx = tasks.findIndex((x) => x.tk === tk && x.ts === timeSlot);
      if (taskIdx < 0) return [tk, null];
      const r = results[taskIdx];
      return [tk, r.status === 'fulfilled' ? r.value : null];
    })
  );

  return {
    lat: latN,
    lng,
    loading: false,
    error: null,
    byTransport,
    noiseRazinaDb,
    timeSlot,
  };
}
