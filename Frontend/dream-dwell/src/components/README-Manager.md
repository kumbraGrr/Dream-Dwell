# Manager Components

This directory contains the management interface components for the DreamDwell application.

## Components

### 1. Manager.js
Main navigation component that provides tabs for switching between different management interfaces.

**Features:**
- Tab-based navigation
- Responsive design
- Clean, modern UI

**Usage:**
```jsx
import Manager from './components/Manager';

function App() {
  return <Manager />;
}
```

### 2. CategoryManager.js
Manages Category entities with full CRUD operations.

**Features:**
- View all categories in a grid layout
- Create new categories
- Edit existing categories
- Delete categories
- Form validation
- Success/error messaging

**API Endpoints Required:**
- `GET /api/categories` - Get all categories
- `POST /api/categories` - Create new category
- `PUT /api/categories/:id` - Update category
- `DELETE /api/categories/:id` - Delete category

### 3. IconManager.js
Manages Icon entities with full CRUD operations.

**Features:**
- View all icons in a grid layout with previews
- Create new icons with image URL
- Edit existing icons
- Delete icons
- Image preview functionality
- Form validation
- Success/error messaging

**API Endpoints Required:**
- `GET /api/icons` - Get all icons
- `POST /api/icons` - Create new icon
- `PUT /api/icons/:id` - Update icon
- `DELETE /api/icons/:id` - Delete icon

### 4. ConfigurationManagerRefactored.js
Enhanced configuration manager with dropdown support for categories and icons.

**Features:**
- Visual icon grid selector
- Category dropdown
- Full CRUD operations
- Form validation
- POI data management

## File Structure

```
src/components/
├── Manager.js                    # Main navigation component
├── Manager.css                   # Manager styles
├── CategoryManager.js            # Category management
├── CategoryManager.css           # Category manager styles
├── IconManager.js                # Icon management
├── IconManager.css               # Icon manager styles
├── ConfigurationManagerRefactored.js  # Enhanced config manager
└── README-Manager.md             # This file
```

## API Requirements

The manager components expect the following API endpoints:

### Categories API
```javascript
// GET /api/categories
// Returns: Array of category objects
[
  {
    "id": 1,
    "name": "Cultural and Historical Sites",
    "description": "Museums, monuments, historical places"
  }
]

// POST /api/categories
// Body: { "name": "string", "description": "string" }
// Returns: Created category object

// PUT /api/categories/:id
// Body: { "name": "string", "description": "string" }
// Returns: Updated category object

// DELETE /api/categories/:id
// Returns: 200 OK
```

### Icons API
```javascript
// GET /api/icons
// Returns: Array of icon objects
[
  {
    "id": 1,
    "name": "Museum Icon",
    "image": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...",
    "description": "Icon for museums and cultural sites"
  }
]

// POST /api/icons
// Body: { "name": "string", "image": "string", "description": "string" }
// Returns: Created icon object

// PUT /api/icons/:id
// Body: { "name": "string", "image": "string", "description": "string" }
// Returns: Updated icon object

// DELETE /api/icons/:id
// Returns: 200 OK
```

## Authentication

All API requests include authentication headers:
```javascript
headers: {
  'Content-Type': 'application/json',
  'Authorization': `Bearer ${localStorage.getItem('authToken') || ''}`
}
```

## Styling

All components use modern CSS with:
- Responsive design
- Clean, professional appearance
- Consistent color scheme
- Smooth transitions and hover effects
- Mobile-friendly layouts

## Usage Example

```jsx
import React from 'react';
import Manager from './components/Manager';

function App() {
  return (
    <div className="App">
      <Manager />
    </div>
  );
}

export default App;
```

## Features

### Category Manager
- Grid layout for categories
- Add/Edit/Delete functionality
- Form validation
- Success/error messaging

### Icon Manager
- Grid layout with icon previews
- Image preview in forms
- Add/Edit/Delete functionality
- Error handling for broken images

### Configuration Manager
- Enhanced with dropdown selectors
- Visual icon grid selector
- Category dropdown
- Full CRUD operations
- POI data management

## Next Steps

1. Implement the required API endpoints in the backend
2. Add authentication integration
3. Add bulk operations (delete multiple items)
4. Add search and filtering capabilities
5. Add export/import functionality
