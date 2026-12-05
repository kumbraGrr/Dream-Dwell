/**
 * aiInsightService.js
 *
 * Thin client for the backend `POST /api/ai/insight` endpoint that powers the
 * "Zatraži AI tumačenje" CTA in ScoreResults. Keeps auth + URL handling out
 * of the component.
 */

import API_BASE_URL from '../config/api';
import keycloak from '../keycloak';

/**
 * Ensures a fresh(ish) JWT before calling a protected endpoint. Keycloak-js
 * `updateToken(minValiditySeconds)` refreshes the access token if it expires
 * within that window — avoids 401s on long-lived sessions.
 */
async function getAuthHeaders() {
  const k = (typeof window !== 'undefined' && window.keycloak) || keycloak;
  try {
    if (k?.authenticated) {
      await k.updateToken(70);
    }
  } catch {
    /* session expired or offline — caller may get 401 */
  }
  const token = k?.token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * Returns whether the AI feature is enabled and configured on the backend.
 * The endpoint is anonymous on purpose so the UI can decide whether to even
 * show the CTA without paying for a JWT round-trip on every render.
 *
 * @returns {Promise<{enabled:boolean, configured:boolean, model?:string, provider?:string, promptVersion?:string}>}
 */
export async function fetchAiInsightStatus() {
  try {
    const resp = await fetch(`${API_BASE_URL}/ai/status`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!resp.ok) return { enabled: false, configured: false };
    return await resp.json();
  } catch {
    return { enabled: false, configured: false };
  }
}

/**
 * Posts the structured location signal and returns the AI-generated verdict.
 *
 * @param {object} payload
 * @param {string=} payload.h3Index
 * @param {string=} payload.scoringVersion
 * @param {string=} payload.language          'hr' | 'en' (server normalises)
 * @param {string=} payload.address
 * @param {string=} payload.settlement
 * @param {number=} payload.totalScore        0–10
 * @param {number=} payload.overallPercentile 0–100
 * @param {string=} payload.primaryZoneKey
 * @param {Object<string,number>=} payload.zonePercentiles
 * @param {Array<{name:string, score?:number, categoryKey?:string, itemCount?:number, nearestKm?:number}>=} payload.topCategories
 * @param {Array<{name:string, score?:number, categoryKey?:string, itemCount?:number, nearestKm?:number}>=} payload.weakCategories
 * @param {Array<{name:string, score?:number, categoryKey?:string, itemCount?:number, nearestKm?:number}>=} payload.scoredCategoriesOverview
 * @param {Array<{name:string, score?:number, categoryKey?:string, itemCount?:number, nearestKm?:number}>=} payload.riskCategories
 * @param {string=} payload.primaryZoneLabel
 * @param {string=} payload.interpretationSummary
 * @param {string=} payload.percentileGapNote
 * @param {Object<string,string>=} payload.zoneDisplayLabels
 * @param {number=} payload.approximatePoiCount
 * @param {Array<{category:string, title?:string, status?:string}>=} payload.infoOnlyZones
 * @param {AbortSignal=} signal
 * @returns {Promise<{ cached:boolean, text:string, language:string, model:string, promptVersion:string, generatedAt:string, tokensIn?:number, tokensOut?:number }>}
 */
export async function requestAiInsight(payload, signal) {
  const headers = await getAuthHeaders();
  const resp = await fetch(`${API_BASE_URL}/ai/insight`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload || {}),
    signal,
  });

  if (!resp.ok) {
    let message = `AI insight HTTP ${resp.status}`;
    try {
      const body = await resp.json();
      if (body?.error) message = body.error;
    } catch {
      /* non-JSON */
    }
    if (resp.status === 429) {
      message = message.includes('Limit') ? message : 'Previše zahtjeva za AI tumačenje (max 20/sat). Pokušajte kasnije.';
    }
    const err = new Error(message);
    err.status = resp.status;
    throw err;
  }
  return await resp.json();
}
