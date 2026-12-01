# Configuration Manager

A comprehensive React component for managing ConfigurationTypedModel entities with full CRUD operations.

## Features

- **Full CRUD Operations**: Create, Read, Update, Delete configurations
- **Filtering**: Filter by geometry type (all, points, polygon points)
- **Search**: Search configurations by table name, category, or geometry type
- **Form Validation**: Client-side validation for all required fields
- **Responsive Design**: Works on desktop and mobile devices
- **Error Handling**: Comprehensive error handling with user-friendly messages

## Files Created

1. **ConfigurationManagerService.js** - Service layer for API calls
2. **ConfigurationManager.js** - Main React component
3. **ConfigurationManager.css** - Styling for the component
4. **ConfigurationManagerExample.js** - Example integration

## API Endpoints Used

The component interacts with the following endpoints:

- `GET /api/ConfigurationTyped` - Get all configurations
- `GET /api/ConfigurationTyped/points` - Get point configurations
- `GET /api/ConfigurationTyped/polygonpoints` - Get polygon point configurations
- `GET /api/ConfigurationTyped/{id}` - Get configuration by ID
- `POST /api/ConfigurationTyped` - Create new configuration
- `PUT /api/ConfigurationTyped/{id}` - Update configuration
- `DELETE /api/ConfigurationTyped/{id}` - Delete configuration

## Configuration Model

The component manages `ConfigurationTypedModel` objects with the following structure:

```javascript
{
  id: number,
  tableName: string,
  typeColumn: string,
  columnNames: string[],
  columnDisplayNames: string[],
  geomType: string, // 'Point', 'PolygonPoint', 'Polygon'
  image: string,
  typeValues: string[],
  category: string
}
```

## Usage

### Basic Integration

```jsx
import React from 'react';
import ConfigurationManager from './components/ConfigurationManager';

function App() {
  return (
    <div className="App">
      <ConfigurationManager />
    </div>
  );
}

export default App;
```

### With Routing

```jsx
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import ConfigurationManager from './components/ConfigurationManager';

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/configurations" element={<ConfigurationManager />} />
        {/* other routes */}
      </Routes>
    </Router>
  );
}
```

## Environment Variables

Make sure to set the API base URL in your environment:

```bash
# .env file
REACT_APP_API_URL=http://localhost:5000/api
```

## Authentication

The component expects an authentication token to be available. Update the `getAuthToken()` method in `ConfigurationManagerService.js` to match your authentication system:

```javascript
getAuthToken() {
  // Example: Get token from localStorage
  return localStorage.getItem('authToken') || '';
  
  // Example: Get token from context
  // return this.authContext.token;
  
  // Example: Get token from Keycloak
  // return this.keycloak.token;
}
```

## Styling

The component includes comprehensive CSS styling. You can customize the appearance by modifying `ConfigurationManager.css` or by overriding the CSS classes in your application.

## Form Validation

The component includes client-side validation for:

- Required fields (tableName, typeColumn, geomType, etc.)
- Array fields (columnNames, columnDisplayNames, typeValues)
- URL validation for image field
- Geometry type selection

## Error Handling

The component handles various error scenarios:

- Network errors
- API errors (404, 500, etc.)
- Validation errors
- Authentication errors

## Responsive Design

The component is fully responsive and works on:

- Desktop computers
- Tablets
- Mobile phones

## Browser Support

The component uses modern JavaScript features and requires:

- React 16.8+ (hooks support)
- Modern browsers with ES6+ support
- Fetch API support

## Dependencies

The component has minimal dependencies:

- React (for the component)
- No external UI libraries required
- Uses native HTML form elements
- Custom CSS for styling

## Customization

You can customize the component by:

1. Modifying the CSS classes in `ConfigurationManager.css`
2. Extending the `ConfigurationManagerService` class
3. Adding additional validation rules
4. Customizing the form fields
5. Adding new filter options

## Troubleshooting

### Common Issues

1. **API Connection Issues**
   - Check the `REACT_APP_API_URL` environment variable
   - Verify the backend API is running
   - Check CORS settings

2. **Authentication Issues**
   - Update the `getAuthToken()` method
   - Verify token format and expiration
   - Check authentication headers

3. **Validation Errors**
   - Ensure all required fields are filled
   - Check array fields have at least one item
   - Verify URL format for image field

### Debug Mode

To enable debug logging, add this to your browser console:

```javascript
localStorage.setItem('debug', 'ConfigurationManager');
```

## Future Enhancements

Potential improvements for future versions:

- Bulk operations (bulk delete, bulk update)
- Import/Export functionality
- Advanced filtering options
- Search suggestions
- Undo/Redo functionality
- Real-time updates
- Offline support
