import { normalizeGeocodingResponse } from './normalizeGeocodingResponse';

describe('normalizeGeocodingResponse', () => {
  const suggestion = { display_name: 'Gospodska 32', lat: '45.8', lon: '15.9' };

  it('accepts the direct Nominatim array response', () => {
    expect(normalizeGeocodingResponse([suggestion])).toEqual({
      results: [suggestion],
      error: null,
    });
  });

  it('accepts a proxy response wrapped in results', () => {
    expect(normalizeGeocodingResponse({ results: [suggestion] })).toEqual({
      results: [suggestion],
      error: null,
    });
  });

  it('surfaces an upstream error returned with HTTP 200', () => {
    expect(normalizeGeocodingResponse({ error: 'Rate limit exceeded' })).toEqual({
      results: [],
      error: 'Rate limit exceeded',
    });
  });

  it('treats an unknown response shape as no results', () => {
    expect(normalizeGeocodingResponse({ data: [] })).toEqual({
      results: [],
      error: null,
    });
  });
});
