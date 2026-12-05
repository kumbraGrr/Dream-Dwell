import Keycloak from 'keycloak-js';

// REACT_APP_* exist only at build/start time (Create React App). The prod image must set them via
// Docker build-args (see Dockerfile); otherwise defaults here are used and logout/login will point
// at the wrong host/realm (e.g. localhost while the app is on app.mapzez.com).
const keycloakConfig = {
  url: process.env.REACT_APP_KEYCLOAK_URL || 'http://localhost:8040',
  realm: process.env.REACT_APP_KEYCLOAK_REALM || 'dreamdwell',
  clientId: process.env.REACT_APP_KEYCLOAK_CLIENT_ID || 'dreamdwell-frontend',
};

// Initialize Keycloak
const keycloak = new Keycloak(keycloakConfig);

export default keycloak;