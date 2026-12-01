# Keycloak Integration for DreamDwell Backend

This document describes the Keycloak integration setup for the DreamDwell .NET backend.

## Configuration

### 1. Keycloak Settings

The Keycloak configuration is stored in `appsettings.json`:

```json
{
  "Keycloak": {
    "Authority": "http://localhost:8040/realms/dreamdwell",
    "Audience": "dreamdwell-frontend",
    "RequireHttps": false
  }
}
```

### 2. Required NuGet Packages

The following packages have been added to support JWT authentication:

- `Microsoft.AspNetCore.Authentication.JwtBearer` (8.0.0)
- `System.IdentityModel.Tokens.Jwt` (7.0.3)

## Authentication Flow

### 1. JWT Token Validation

The backend validates JWT tokens issued by Keycloak using the following configuration:

- **Authority**: Points to your Keycloak realm
- **Audience**: Validates that tokens are intended for the `dreamdwell-frontend` client
- **Token Validation**: Validates issuer, audience, lifetime, and signing key

### 2. Protected Endpoints

All API controllers now require authentication by default:

- `ConfigController` - Configuration and testing endpoints
- `GeocodingController` - Geocoding services
- `RoutingController` - Routing services
- `AdministrativeController` - Administrative border services
- `ContoursController` - Isochrone contour services
- `StreetsController` - Street data services

### 3. Public Endpoints

The following endpoints are available without authentication:

- `GET /health` - Health check endpoint
- `GET /api/auth/user` - Get current user info (requires valid token)
- `POST /api/auth/validate` - Validate current token

## Frontend Integration

### 1. Token Usage

The frontend should include the JWT token in the Authorization header:

```
Authorization: Bearer <your-jwt-token>
```

### 2. User Information

The `/api/auth/user` endpoint returns user information extracted from the JWT token:

```json
{
  "success": true,
  "user": {
    "id": "user-id",
    "email": "user@example.com",
    "name": "User Name",
    "role": "user-role"
  }
}
```

## Keycloak Setup Requirements

### 1. Realm Configuration

Create a realm named `dreamdwell` in your Keycloak instance.

### 2. Client Configuration

Create a client named `dreamdwell-frontend` with the following settings:

- **Client ID**: `dreamdwell-frontend`
- **Client Protocol**: `openid-connect`
- **Access Type**: `confidential` or `public`
- **Valid Redirect URIs**: Add your frontend URLs
- **Web Origins**: Add your frontend domains

### 3. User Roles

Configure appropriate roles in your Keycloak realm for user management.

## Development Notes

- The backend is configured to work with HTTP (not HTTPS) for development
- CORS is configured to allow requests from `https://app.mapzez.com` (and localhost for development)
- Swagger UI includes JWT authentication support for testing

## Testing

1. Start your Keycloak instance
2. Configure the realm and client as described above
3. Start the backend application
4. Use Swagger UI at `/swagger` to test endpoints with JWT tokens
5. The frontend can now authenticate users through Keycloak and use the tokens to access protected endpoints
