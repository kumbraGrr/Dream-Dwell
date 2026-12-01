# Keycloak Custom Theme Setup for DreamDwell

## Overview
This guide shows how to customize Keycloak to show "DreamDwell" branding instead of "Keycloak" and mask the URL.

## Option 1: Custom Keycloak Theme (Recommended)

### 1. Create Custom Theme Directory
```bash
# Navigate to your Keycloak installation
cd /path/to/keycloak/themes

# Create DreamDwell theme directory
mkdir -p dreamdwell/login
mkdir -p dreamdwell/account
mkdir -p dreamdwell/admin
```

### 2. Create Theme Configuration
Create `dreamdwell/login/theme.properties`:
```properties
parent=keycloak
import=common/keycloak
```

### 3. Custom Login Page
Create `dreamdwell/login/login.ftl`:
```html
<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('username','password') displayInfo=realm.password && realm.registrationAllowed && !registrationDisabled??; section>
    <#if section = "header">
        <div class="dreamdwell-header">
            <img src="${url.resourcesPath}/img/dreamdwell-logo.png" alt="DreamDwell" class="dreamdwell-logo">
            <h1>Welcome to DreamDwell</h1>
            <p>Find Your Dream Property</p>
        </div>
    <#elseif section = "form">
        <div class="dreamdwell-login-form">
            <form id="kc-form-login" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
                <div class="form-group">
                    <label for="username">Username or Email</label>
                    <input tabindex="1" id="username" name="username" value="${(login.username!'')}" type="text" autofocus autocomplete="off" />
                </div>
                <div class="form-group">
                    <label for="password">Password</label>
                    <input tabindex="2" id="password" name="password" type="password" autocomplete="off" />
                </div>
                <div class="form-actions">
                    <input tabindex="4" name="login" id="kc-login" type="submit" value="Sign In to DreamDwell" />
                </div>
            </form>
        </div>
    </#if>
</@layout.registrationLayout>
```

### 4. Custom CSS
Create `dreamdwell/login/resources/css/dreamdwell.css`:
```css
.dreamdwell-header {
    text-align: center;
    margin-bottom: 2rem;
    padding: 2rem;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white;
    border-radius: 10px;
}

.dreamdwell-logo {
    max-width: 120px;
    height: auto;
    margin-bottom: 1rem;
}

.dreamdwell-header h1 {
    font-size: 2.5rem;
    margin: 0.5rem 0;
    font-weight: 700;
}

.dreamdwell-header p {
    font-size: 1.2rem;
    margin: 0;
    opacity: 0.9;
}

.dreamdwell-login-form {
    background: white;
    padding: 2rem;
    border-radius: 10px;
    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
}

.form-group {
    margin-bottom: 1.5rem;
}

.form-group label {
    display: block;
    margin-bottom: 0.5rem;
    font-weight: 600;
    color: #333;
}

.form-group input {
    width: 100%;
    padding: 12px;
    border: 2px solid #ddd;
    border-radius: 8px;
    font-size: 16px;
    transition: border-color 0.3s ease;
}

.form-group input:focus {
    outline: none;
    border-color: #667eea;
    box-shadow: 0 0 0 3px rgba(102, 126, 234, 0.1);
}

.form-actions input {
    width: 100%;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white;
    border: none;
    padding: 15px;
    border-radius: 8px;
    font-size: 18px;
    font-weight: 600;
    cursor: pointer;
    transition: transform 0.2s ease;
}

.form-actions input:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
}
```

### 5. Apply Theme in Keycloak Admin
1. Go to Keycloak Admin Console
2. Navigate to your realm (dreamdwell)
3. Go to Realm Settings → Themes
4. Set Login Theme to "dreamdwell"
5. Save

## Option 2: URL Masking with Reverse Proxy

### Using Nginx
```nginx
server {
    listen 80;
    server_name auth.dreamdwell.com;  # Your custom domain
    
    location / {
        proxy_pass http://localhost:8040;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        
        # Hide Keycloak branding
        sub_filter 'Keycloak' 'DreamDwell';
        sub_filter_once off;
    }
}
```

### Using Apache
```apache
<VirtualHost *:80>
    ServerName auth.dreamdwell.com
    ProxyPreserveHost On
    ProxyPass / http://localhost:8040/
    ProxyPassReverse / http://localhost:8040/
    
    # Hide Keycloak branding
    LoadModule substitute_module modules/mod_substitute.so
    Substitute "s/Keycloak/DreamDwell/ni"
</VirtualHost>
```

## Option 3: Frontend URL Masking

### Update Keycloak Configuration
```javascript
// In keycloak.js
const keycloakConfig = {
  url: process.env.REACT_APP_KEYCLOAK_URL || 'http://localhost:8040',
  realm: process.env.REACT_APP_KEYCLOAK_REALM || 'dreamdwell',
  clientId: process.env.REACT_APP_KEYCLOAK_CLIENT_ID || 'dreamdwell-frontend',
  // Add custom login options
  loginOptions: {
    redirectUri: window.location.origin + '/home',
    prompt: 'login',
    // Custom parameters
    kc_idp_hint: 'dreamdwell'
  }
};
```

### Custom Login Component
```javascript
// Custom login page that redirects to Keycloak
const CustomLogin = () => {
  const handleLogin = () => {
    // Redirect to Keycloak with custom parameters
    window.location.href = `${keycloakConfig.url}/realms/${keycloakConfig.realm}/protocol/openid-connect/auth?` +
      `client_id=${keycloakConfig.clientId}&` +
      `redirect_uri=${encodeURIComponent(window.location.origin + '/home')}&` +
      `response_type=code&` +
      `scope=openid`;
  };

  return (
    <div className="dreamdwell-login-page">
      <div className="login-container">
        <img src="/dreamdwell-logo.png" alt="DreamDwell" />
        <h1>Welcome to DreamDwell</h1>
        <p>Find Your Dream Property</p>
        <button onClick={handleLogin} className="dreamdwell-login-btn">
          Sign In to DreamDwell
        </button>
      </div>
    </div>
  );
};
```

## Option 4: Environment Variables for URL Masking

### Update .env file
```bash
# .env
REACT_APP_KEYCLOAK_URL=http://auth.dreamdwell.com
REACT_APP_KEYCLOAK_REALM=dreamdwell
REACT_APP_KEYCLOAK_CLIENT_ID=dreamdwell-frontend
```

### Update keycloak.js
```javascript
const keycloakConfig = {
  url: process.env.REACT_APP_KEYCLOAK_URL || 'http://auth.dreamdwell.com',
  realm: process.env.REACT_APP_KEYCLOAK_REALM || 'dreamdwell',
  clientId: process.env.REACT_APP_KEYCLOAK_CLIENT_ID || 'dreamdwell-frontend',
};
```

## Benefits of Each Approach

### Custom Theme (Option 1)
✅ Complete branding control
✅ Professional appearance
✅ No URL changes needed
❌ Requires Keycloak theme development

### Reverse Proxy (Option 2)
✅ URL masking
✅ Easy to implement
✅ No code changes needed
❌ Requires server configuration

### Frontend Masking (Option 3)
✅ Easy to implement
✅ No server changes
✅ Custom login experience
❌ Still shows Keycloak URL during redirect

### Environment Variables (Option 4)
✅ Simple configuration
✅ Easy to change
✅ No code changes
❌ Requires DNS/server setup

## Recommendation

For the best user experience, I recommend **Option 1 (Custom Theme)** combined with **Option 2 (Reverse Proxy)** for complete branding and URL masking.
