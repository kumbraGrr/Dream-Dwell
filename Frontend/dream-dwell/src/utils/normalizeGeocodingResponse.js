export function normalizeGeocodingResponse(payload) {
  const upstreamError = payload?.error ?? payload?.message;
  if (upstreamError) {
    return { results: [], error: String(upstreamError) };
  }

  const results = Array.isArray(payload) ? payload : payload?.results;
  return {
    results: Array.isArray(results) ? results : [],
    error: null,
  };
}
