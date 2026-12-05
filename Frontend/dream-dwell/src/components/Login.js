import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate, useLocation } from 'react-router-dom';
import './CustomLogin.css';
import { useTranslation } from 'react-i18next';

const REMEMBER_ME_KEY = 'dreamdwell_remember_me';

const Login = () => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return localStorage.getItem(REMEMBER_ME_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const { login, keycloak, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();

  // OIDC: redirect_uri is set when calling login(); after login IdP redirects there. For "already logged in" we use React Router state from ProtectedRoute.
  const redirectTo = location.state?.from?.pathname || '/home';

  // Redirect if already authenticated
  useEffect(() => {
    const tokenExpiresAt = Number(keycloak?.tokenParsed?.exp || 0) * 1000;
    const hasValidToken =
      !!keycloak?.token &&
      tokenExpiresAt > Date.now() + 10000;
    if (!authLoading && hasValidToken) {
      navigate(redirectTo, { replace: true });
    }
  }, [keycloak?.token, keycloak?.tokenParsed?.exp, navigate, authLoading, redirectTo]);

  const handleKeycloakLogin = async () => {
    setError('');
    setLoading(true);
    try {
      localStorage.setItem(REMEMBER_ME_KEY, rememberMe ? 'true' : 'false');
    } catch (_) {}

    try {
      await login(redirectTo);
      // The redirect will happen automatically via Keycloak
    } catch (err) {
      setError(t('login.error'));
      setLoading(false);
    }
  };

  // Show loading state if auth is loading or if we're in the process of logging in
  if (authLoading || (loading && keycloak?.authenticated)) {
    return (
      <div className="custom-login-page">
        <div className="login-background">
          <div className="login-container">
            <div className="dreamdwell-header">
              <div className="logo-container">
                <div className="dreamdwell-logo">🏠</div>
                <h1>DreamDwell</h1>
              </div>
            </div>
            <div className="login-form-container">
              <div className="login-form">
                <div style={{ textAlign: 'center', padding: '40px' }}>
                  <div className="spinner" style={{ margin: '0 auto 20px' }}></div>
                  <p>{t('login.signingIn')}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="custom-login-page">
      <div className="login-background">
        <div className="login-container">
          {/* DreamDwell Header */}
          <div className="dreamdwell-header">
            <div className="logo-container">
              <div className="dreamdwell-logo">🏠</div>
              <h1>DreamDwell</h1>
            </div>
            <p className="tagline">{t('login.tagline')}</p>
          </div>

          {/* Login Form */}
          <div className="login-form-container">
            <div className="login-form">
              <h2>{t('login.welcomeBack')}</h2>
              <p>{t('login.signInPrompt')}</p>
              
              {error && (
                <div className="error-message">
                  {error}
                </div>
              )}

              <label className="remember-me-checkbox">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <span>{t('login.rememberMe')}</span>
              </label>

              <button 
                onClick={handleKeycloakLogin}
                disabled={loading}
                className="dreamdwell-login-btn"
              >
                {loading ? (
                  <>
                    <span className="spinner"></span>
                    {t('login.signingIn')}
                  </>
                ) : (
                  <>
                    🔐 {t('login.signInButton')}
                  </>
                )}
              </button>

              <div className="login-footer">
                <p>{t('login.secureAuth')}</p>
                <div className="security-badges">
                  <span>🔒 {t('login.secure')}</span>
                  <span>🛡️ {t('login.protected')}</span>
                  <span>✅ {t('login.verified')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Features Preview */}
          <div className="features-preview">
            <div className="feature-item">
              <div className="feature-icon">🗺️</div>
              <h3>{t('login.featureMaps')}</h3>
              <p>{t('login.featureMapsDesc')}</p>
            </div>
            <div className="feature-item">
              <div className="feature-icon">🔍</div>
              <h3>{t('login.featureSearch')}</h3>
              <p>{t('login.featureSearchDesc')}</p>
            </div>
            <div className="feature-item">
              <div className="feature-icon">🚶‍♂️</div>
              <h3>{t('login.featureRoutes')}</h3>
              <p>{t('login.featureRoutesDesc')}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;
