import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import keycloak from '../keycloak';
import { invalidateScoringRemoteCache } from '../config/scoringConfig';
import { invalidateReportSectionsCache } from '../config/reportSections';

import API_BASE_URL from '../config/api';
const TOKEN_STORAGE_KEY = 'dreamdwell_kc_tokens';
const REMEMBER_ME_KEY = 'dreamdwell_remember_me';

function getStorage() {
  try {
    return localStorage.getItem(REMEMBER_ME_KEY) === 'true' ? localStorage : sessionStorage;
  } catch {
    return sessionStorage;
  }
}

/** Token is considered valid if it exists and expires in more than 10 seconds */
function isTokenValid(keycloak) {
  if (!keycloak?.token || !keycloak?.tokenParsed?.exp) return false;
  return keycloak.tokenParsed.exp * 1000 > Date.now() + 10000;
}

function getStoredTokens() {
  try {
    const storage = getStorage();
    const raw = storage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.token && data?.refreshToken) return data;
    return null;
  } catch {
    return null;
  }
}

function setStoredTokens(kc) {
  if (!kc?.token || !kc?.refreshToken) return;
  try {
    const storage = getStorage();
    storage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({
      token: kc.token,
      refreshToken: kc.refreshToken,
      idToken: kc.idToken || null
    }));
  } catch (_) {}
}

function clearStoredTokens() {
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch (_) {}
}

async function setUserFromKeycloak(keycloak, setUser) {
  try {
    const userInfo = await keycloak.loadUserInfo();
    setUser({
      id: keycloak.subject,
      name: userInfo.name || userInfo.preferred_username,
      email: userInfo.email,
      roles: keycloak.realmAccess?.roles || [],
      token: keycloak.token
    });
  } catch {
    setUser({
      id: keycloak.subject,
      name: keycloak.tokenParsed?.preferred_username || keycloak.tokenParsed?.name,
      email: keycloak.tokenParsed?.email,
      roles: keycloak.realmAccess?.roles || [],
      token: keycloak.token
    });
  }
}

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [keycloakInstance, setKeycloakInstance] = useState(null);
  const initialized = useRef(false);

  // Initialize Keycloak
  useEffect(() => {
    const initKeycloak = async () => {
      // Prevent multiple initializations (e.g. Strict Mode second run)
      if (initialized.current) {
        setKeycloakInstance(keycloak);
        setLoading(false);
        return;
      }

      try {
        initialized.current = true;

        const baseInitOptions = {
          pkceMethod: 'S256',
          checkLoginIframe: false,
          enableLogging: false
        };

        // Restore session from sessionStorage so refresh keeps user logged in
        const stored = getStoredTokens();
        const initOptions = stored?.token && stored?.refreshToken
          ? { ...baseInitOptions, token: stored.token, refreshToken: stored.refreshToken, idToken: stored.idToken || undefined }
          : { ...baseInitOptions, onLoad: undefined };

        let authenticated = false;
        try {
          authenticated = await keycloak.init(initOptions);
        } catch (initError) {
          console.warn('Keycloak init error (non-fatal):', initError);
          if (stored) clearStoredTokens();
          authenticated = false;
        }

        setKeycloakInstance(keycloak);
        window.keycloak = keycloak;

        const hasValidToken = keycloak.token && isTokenValid(keycloak);
        if (hasValidToken) {
          // Token is present and not expired — set user (covers both authenticated=true and false)
          await setUserFromKeycloak(keycloak, setUser);
          setStoredTokens(keycloak);
          invalidateScoringRemoteCache();
          window.dispatchEvent(new CustomEvent('dreamdwell-scoring-source-changed'));
        } else if (authenticated && keycloak.token) {
          // Keycloak accepted the stored tokens during init but the access token is already
          // expired. Try one eager refresh before giving up so a slightly-stale session can
          // be recovered without forcing the user back to login.
          try {
            const refreshed = await keycloak.updateToken(70);
            if (refreshed && isTokenValid(keycloak)) {
              await setUserFromKeycloak(keycloak, setUser);
              setStoredTokens(keycloak);
              invalidateScoringRemoteCache();
              window.dispatchEvent(new CustomEvent('dreamdwell-scoring-source-changed'));
            } else {
              clearStoredTokens();
              setUser(null);
            }
          } catch {
            clearStoredTokens();
            setUser(null);
          }
        } else {
          // No valid session — wipe any stale stored tokens so the next load starts clean.
          clearStoredTokens();
          setUser(null);
        }
      } catch (error) {
        console.error('Keycloak init failed:', error);
        initialized.current = false;
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initKeycloak();
  }, []);

useEffect(() => {
  if (!keycloakInstance) {
    return undefined;
  }

  const originalFetch = window.fetch;
  const authenticatedFetch = async (url, options = {}) => {
      let token = keycloakInstance.token;
      const urlString = typeof url === 'string' ? url : url?.url?.toString?.() || url.toString();
      const apiOrigin = `${window.location.origin}/api`;
      const isApiCall =
        urlString.startsWith(API_BASE_URL) ||
        urlString.startsWith(apiOrigin) ||
        urlString.startsWith('/api');

      // Proactively refresh shortly-before-expiry tokens for API calls to avoid transient 401s.
      if (isApiCall && token) {
        try {
          const refreshed = await keycloakInstance.updateToken(30);
          if (refreshed) {
            setStoredTokens(keycloakInstance);
            token = keycloakInstance.token;
          }
        } catch (_) {
          // Keep current token; request/retry flow below will handle failures.
        }
      }

      const opts = { ...options };
      if (isApiCall && token) {
        opts.headers = {
          ...(opts.headers && (opts.headers instanceof Headers ? Object.fromEntries(opts.headers) : opts.headers)),
          'Authorization': `Bearer ${token}`
        };
      }

      let response = await originalFetch(url, opts);

      if (isApiCall && response.status === 401 && keycloakInstance.token) {
        try {
          const refreshed = await keycloakInstance.updateToken(70);
          if (refreshed && keycloakInstance.token) {
            setStoredTokens(keycloakInstance);
            const retryOpts = { ...options };
            retryOpts.headers = {
              ...(retryOpts.headers && (retryOpts.headers instanceof Headers ? Object.fromEntries(retryOpts.headers) : retryOpts.headers)),
              'Authorization': `Bearer ${keycloakInstance.token}`
            };
            response = await originalFetch(url, retryOpts);
          }
        } catch (_) {}
      }
      // Redirect to login when the session is genuinely dead: no token at all, or the token
      // is expired and refresh already failed above. Do NOT redirect when the token is valid
      // and the backend returned 401 for an authorization reason (not an auth reason).
      if (isApiCall && response.status === 401 && !window.location.pathname.startsWith('/login')) {
        if (!isTokenValid(keycloakInstance)) {
          clearStoredTokens();
          window.location.href = '/login';
        }
      }

      return response;
  };

  window.fetch = authenticatedFetch;
  return () => {
    // Only restore our own wrapper. A newer provider instance may already have
    // installed a replacement and must not be overwritten during cleanup.
    if (window.fetch === authenticatedFetch) {
      window.fetch = originalFetch;
    }
  };
}, [keycloakInstance]);

  const login = useCallback(async (redirectPath) => {
    try {
      const path = typeof redirectPath === 'string' && redirectPath && redirectPath !== '/login'
        ? redirectPath
        : (window.location.pathname !== '/login' ? window.location.pathname : '/home');
      // Overridei sekcija čitaju se s bearerom; keš iz prethodne sesije ne
      // smije preživjeti promjenu identiteta.
      invalidateReportSectionsCache();
      await keycloak.login({
        redirectUri: window.location.origin + path
      });
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  }, []);

  const logout = useCallback(() => {
    clearStoredTokens();
    invalidateReportSectionsCache();
    keycloak.logout({
      redirectUri: window.location.origin
    });
  }, []);

  // Token refresh and persist to sessionStorage so refresh keeps session.
  // Any single updateToken failure used to call keycloak.logout() immediately → redirect to
  // {KEYCLOAK_URL}/.../openid-connect/logout (felt "random" on network blips or wrong REACT_APP_* in prod).
  useEffect(() => {
    const shouldRefresh =
      keycloakInstance &&
      (keycloakInstance.authenticated || isTokenValid(keycloakInstance));
    if (!shouldRefresh) {
      return;
    }

    const refreshOnceWithRetries = async () => {
      const delaysMs = [0, 2000, 5000];
      for (let i = 0; i < delaysMs.length; i++) {
        if (delaysMs[i] > 0) {
          await new Promise((r) => setTimeout(r, delaysMs[i]));
        }
        try {
          const refreshed = await keycloakInstance.updateToken(30);
          if (refreshed) {
            setStoredTokens(keycloakInstance);
          }
          return;
        } catch {
          /* try next delay */
        }
      }
      clearStoredTokens();
      logout();
    };

    const refreshInterval = setInterval(refreshOnceWithRetries, 30000);

    return () => clearInterval(refreshInterval);
  }, [keycloakInstance, logout]);

  const getToken = useCallback(() => {
    return keycloakInstance?.token;
  }, [keycloakInstance]);

  const isAuthenticated = useCallback(() => {
    if (!keycloakInstance?.token) return false;
    return keycloakInstance.authenticated || isTokenValid(keycloakInstance);
  }, [keycloakInstance]);

  const hasRole = useCallback((role) => {
    return keycloakInstance?.hasRealmRole(role) || false;
  }, [keycloakInstance]);

  // Memoize keycloak instance to prevent unnecessary re-renders
  // Only update when authenticated state or token actually changes
  const stableKeycloak = useMemo(() => {
    return keycloakInstance;
  }, [
    keycloakInstance?.authenticated,
    keycloakInstance?.token,
    keycloakInstance === null ? 'null' : 'not-null' // Handle null case
  ]);

  const value = useMemo(() => ({
    user,
    login,
    logout,
    loading,
    keycloak: stableKeycloak,
    getToken,
    isAuthenticated,
    hasRole
  }), [user, login, logout, loading, stableKeycloak, getToken, isAuthenticated, hasRole]);
  

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};