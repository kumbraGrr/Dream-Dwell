import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

const ProtectedRoute = ({ children }) => {
  const { user, loading, keycloak } = useAuth();
  const location = useLocation();

  // Show loading while Keycloak initializes
  if (loading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
      }}>
        <div style={{
          backgroundColor: 'white',
          borderRadius: '20px',
          padding: '40px',
          textAlign: 'center',
          boxShadow: '0 20px 40px rgba(0,0,0,0.1)'
        }}>
          <div style={{
            width: '50px',
            height: '50px',
            border: '4px solid #e9ecef',
            borderTop: '4px solid #667eea',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
            margin: '0 auto 20px auto'
          }}></div>
          <p style={{
            color: '#6c757d',
            fontSize: '1.1rem',
            margin: '0'
          }}>
            Prijavljujem vas...
          </p>
        </div>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  // Token is valid only if it exists AND is not expired. This is the sole source of truth —
  // keycloak.authenticated can be true even for expired tokens when Keycloak JS accepts
  // stored tokens during init without immediately validating their expiry.
  const hasToken = !!(keycloak?.token && keycloak?.tokenParsed?.exp && keycloak.tokenParsed.exp * 1000 > Date.now() + 10000);
  const isAuthenticated = hasToken;

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
};

export default ProtectedRoute;
