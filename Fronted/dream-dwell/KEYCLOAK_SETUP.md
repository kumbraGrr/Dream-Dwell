# Keycloak Setup Guide for DreamDwell

This guide will help you set up Keycloak authentication for your DreamDwell application.

## Prerequisites

- Keycloak server running on `localhost:8040`
- Admin access to Keycloak

## Step 1: Create a Realm

1. Open Keycloak Admin Console: `http://localhost:8040`
2. Log in with your admin credentials
3. Click on the dropdown in the top-left corner (usually shows "Master")
4. Click "Create Realm"
5. Enter realm name: `dreamdwell`
6. Click "Create"

## Step 2: Create a Client

1. In the `dreamdwell` realm, go to "Clients" in the left sidebar
2. Click "Create"
3. Fill in the form:
   - **Client ID**: `dreamdwell-frontend`
   - **Client Protocol**: `openid-connect`
   - **Root URL**: `https://app.mapzez.com` (your React app URL)
4. Click "Save"

## Step 3: Configure Client Settings

1. In the client details page, go to the "Settings" tab
2. Configure the following:
   - **Access Type**: `public`
   - **Standard Flow Enabled**: `ON`
   - **Implicit Flow Enabled**: `OFF`
   - **Direct Access Grants Enabled**: `OFF`
   - **Service Accounts Enabled**: `OFF`
   - **Authorization Enabled**: `OFF`
   - **Valid Redirect URIs**: 
     ```
     https://app.mapzez.com/*
     https://app.mapzez.com/home
     https://app.mapzez.com/silent-check-sso.html
     ```
   - **Web Origins**: 
     ```
     https://app.mapzez.com
     ```
   - **Admin URL**: `https://app.mapzez.com`
3. Click "Save"

## Step 4: Create Users

1. Go to "Users" in the left sidebar
2. Click "Add user"
3. Fill in the form:
   - **Username**: `admin`
   - **Email**: `admin@dreamdwell.com`
   - **First Name**: `Admin`
   - **Last Name**: `User`
   - **Email Verified**: `ON`
4. Click "Save"
5. Go to the "Credentials" tab
6. Click "Set password"
7. Set password: `<odaberi lozinku>` (ne zapisuj je u repozitorij)
8. Turn off "Temporary" if you want the password to be permanent
9. Click "Set Password"

## Step 5: Create Roles (Optional)

1. Go to "Realm Roles" in the left sidebar
2. Click "Create role"
3. Create roles like:
   - `admin`
   - `user`
   - `viewer`

## Step 6: Assign Roles to Users

1. Go to "Users" → Select your user
2. Go to "Role Mappings" tab
3. Click "Assign role"
4. Select the roles you want to assign
5. Click "Assign"

## Step 7: Configure Realm Settings

1. Go to "Realm Settings" in the left sidebar
2. Go to "Login" tab
3. Configure:
   - **User registration**: `ON` (if you want users to register)
   - **Forgot password**: `ON`
   - **Remember me**: `ON`
   - **Verify email**: `ON` (recommended)

## Step 8: Test the Integration

1. Start your React application: `npm start`
2. Navigate to `https://app.mapzez.com`
3. Click "Sign In with Keycloak"
4. You should be redirected to Keycloak login page
5. Log in with your created user credentials
6. You should be redirected back to your application

## Troubleshooting

### Common Issues:

1. **CORS Errors**: Make sure your Web Origins and Valid Redirect URIs are correctly configured
2. **Redirect Issues**: Ensure the redirect URI matches exactly (including protocol and port)
3. **Token Issues**: Check that the client is configured as "public" type
4. **Realm Not Found**: Make sure you're using the correct realm name in the configuration

### Configuration Files:

The application is configured to use:
- **Keycloak URL**: `http://localhost:8040`
- **Realm**: `dreamdwell`
- **Client ID**: `dreamdwell-frontend`

### Environment Variables (Optional):

You can also use environment variables by creating a `.env` file:

```env
REACT_APP_KEYCLOAK_URL=http://localhost:8040
REACT_APP_KEYCLOAK_REALM=dreamdwell
REACT_APP_KEYCLOAK_CLIENT_ID=dreamdwell-frontend
```

Then update `src/keycloak.js` to use these variables:

```javascript
const keycloakConfig = {
  url: process.env.REACT_APP_KEYCLOAK_URL || 'http://localhost:8040',
  realm: process.env.REACT_APP_KEYCLOAK_REALM || 'dreamdwell',
  clientId: process.env.REACT_APP_KEYCLOAK_CLIENT_ID || 'dreamdwell-frontend',
};
```

## Security Notes

- Always use HTTPS in production
- Configure proper CORS settings
- Use strong passwords
- Enable email verification
- Consider enabling two-factor authentication
- Regularly update Keycloak to the latest version

## Additional Features

You can extend this setup with:
- Social login providers (Google, Facebook, etc.)
- LDAP/Active Directory integration
- Custom themes
- Advanced security policies
- Multi-factor authentication
