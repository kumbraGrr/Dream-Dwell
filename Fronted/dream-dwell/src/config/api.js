/**
 * Central API configuration.
 *
 * Set REACT_APP_API_URL in your .env / .env.production to point at the
 * correct backend without touching any component or service file.
 *
 * Example .env.production:
 *   REACT_APP_API_URL=https://app.example.com/api
 *
 * If the site is served over HTTPS but the build still has http:// for the same
 * host, browsers block requests (mixed content). We upgrade same-host http → https.
 */
function resolveApiBaseUrl() {
  const fromEnv = process.env.REACT_APP_API_URL || 'http://localhost:5212/api';
  if (
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    fromEnv.startsWith('http://')
  ) {
    try {
      const u = new URL(fromEnv, window.location.origin);
      if (u.hostname === window.location.hostname) {
        return `${fromEnv.replace(/^http:\/\//i, 'https://')}`;
      }
    } catch {
      /* fall through */
    }
  }
  return fromEnv;
}

const API_BASE_URL = resolveApiBaseUrl();

export default API_BASE_URL;
