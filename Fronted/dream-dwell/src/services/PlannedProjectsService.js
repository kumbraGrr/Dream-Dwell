/**
 * PlannedProjectsService.js
 *
 * API client for the planned-project Manager (sources + candidate queue).
 * Uses the global window.fetch wrapper from AuthContext, which attaches the
 * bearer token to every /api call — so no manual headers here (skill frontend).
 *
 * Nothing here touches scoring or the report; the whole feature is a Manager
 * tool for an operator to import, review and accept/reject candidates.
 */

import API_BASE_URL from '../config/api';

const BASE = `${API_BASE_URL}/PlannedProject`;

async function call(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = (data && (data.title || data.detail || data.message)) || `HTTP ${res.status}`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const PlannedProjectsService = {
  // ── Sources ───────────────────────────────────────────────────────────────
  getSources: () => call(`${BASE}/sources`),

  createSource: (source) =>
    call(`${BASE}/sources`, { method: 'POST', body: JSON.stringify(source) }),

  updateSource: (id, source) =>
    call(`${BASE}/sources/${id}`, { method: 'PUT', body: JSON.stringify(source) }),

  deleteSource: (id) => call(`${BASE}/sources/${id}`, { method: 'DELETE' }),

  runSource: (id) => call(`${BASE}/sources/${id}/run`, { method: 'POST' }),

  runAll: () => call(`${BASE}/run-all`, { method: 'POST' }),

  // ── Candidates ────────────────────────────────────────────────────────────
  getCandidates: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.reviewStatus) qs.set('reviewStatus', params.reviewStatus);
    if (params.sourceId != null && params.sourceId !== '') qs.set('sourceId', params.sourceId);
    if (params.categoryKey) qs.set('categoryKey', params.categoryKey);
    if (params.q) qs.set('q', params.q);
    if (params.page) qs.set('page', params.page);
    if (params.pageSize) qs.set('pageSize', params.pageSize);
    const suffix = qs.toString();
    return call(`${BASE}/candidates${suffix ? `?${suffix}` : ''}`);
  },

  getCandidate: (id) => call(`${BASE}/candidates/${id}`),

  updateCandidate: (id, patch) =>
    call(`${BASE}/candidates/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  reviewCandidate: (id, reviewStatus, note) =>
    call(`${BASE}/candidates/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ reviewStatus, note: note || null }),
    }),

  bulkReview: (ids, reviewStatus, note) =>
    call(`${BASE}/candidates/bulk-review`, {
      method: 'POST',
      body: JSON.stringify({ ids, reviewStatus, note: note || null }),
    }),

  // ── Summary ───────────────────────────────────────────────────────────────
  getSummary: () => call(`${BASE}/summary`),
};

export default PlannedProjectsService;
