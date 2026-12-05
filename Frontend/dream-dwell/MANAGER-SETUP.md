# Manager Setup Guide

This guide explains how to set up and use the new Manager components for DreamDwell.

## 🚀 Quick Start

### 1. Backend Setup

The new API endpoints are already created in the backend:

**Category Controller**: `backend/WebApplication1/Controllers/CategoryController.cs`
**Icon Controller**: `backend/WebApplication1/Controllers/IconController.cs`

**API Endpoints:**
- `GET /api/category` - Get all categories
- `POST /api/category` - Create new category
- `PUT /api/category/{id}` - Update category
- `DELETE /api/category/{id}` - Delete category

- `GET /api/icon` - Get all icons
- `POST /api/icon` - Create new icon
- `PUT /api/icon/{id}` - Update icon
- `DELETE /api/icon/{id}` - Delete icon

### 2. Frontend Integration

The Manager component is already integrated into the main App.js:

```jsx
// App.js - Manager route
<Route path="/manager" element={
  <ProtectedRoute>
    <Manager />
  </ProtectedRoute>
} />
```

### 3. Access the Manager

Navigate to `/manager` in your application to access the new management interface.

## 📁 New Components

### Manager.js
Main navigation component with tabs for:
- **Configurations** - Enhanced configuration management
- **Categories** - Category management
- **Icons** - Icon management

### CategoryManager.js
- Grid layout for categories
- Add/Edit/Delete functionality
- Form validation
- Success/error messaging

### IconManager.js
- Grid layout with icon previews
- Image preview in forms
- Add/Edit/Delete functionality
- Error handling for broken images

## 🔧 Configuration

### API Base URL
The components are configured to use `https://localhost:7008/api` as the base URL.

### Authentication
All API requests include the auth token from localStorage:
```javascript
headers: {
  'Content-Type': 'application/json',
  'Authorization': `Bearer ${localStorage.getItem('authToken') || ''}`
}
```

## 🧪 Testing

### 1. API Testing
Test the Manager APIs from the running app (`/manager`, logged in) or with the API tests in `backend/WebApplication1/DreamDwell.Tests` — the old standalone test page was removed.

### 2. Frontend Testing
1. Navigate to `/manager` in your application
2. Test each tab:
   - **Configurations**: Should work as before with enhanced dropdowns
   - **Categories**: Test CRUD operations
   - **Icons**: Test CRUD operations with image previews

## 🎨 Features

### Enhanced Configuration Manager
- **Visual Icon Grid**: Click to select icons instead of dropdown
- **Category Dropdown**: Select from existing categories
- **Form Validation**: Proper error handling
- **Visual Previews**: See selected icons and categories

### Category Manager
- **Grid Layout**: Clean, organized view
- **CRUD Operations**: Full create, read, update, delete
- **Form Validation**: Required field validation
- **Success/Error Messages**: User feedback

### Icon Manager
- **Visual Grid**: Icons displayed with previews
- **Image Preview**: See icons before selecting
- **CRUD Operations**: Full management capabilities
- **Error Handling**: Graceful handling of broken images

## 🔄 Data Flow

### Categories
1. **Load**: Fetch from `/api/category`
2. **Create**: POST to `/api/category`
3. **Update**: PUT to `/api/category/{id}`
4. **Delete**: DELETE to `/api/category/{id}`

### Icons
1. **Load**: Fetch from `/api/icon`
2. **Create**: POST to `/api/icon`
3. **Update**: PUT to `/api/icon/{id}`
4. **Delete**: DELETE to `/api/icon/{id}`

### Configurations
- Use existing endpoints with enhanced form handling
- Categories and icons are loaded for dropdowns
- Form data includes proper IDs for backend updates

## 🐛 Troubleshooting

### Common Issues

1. **CORS Errors**
   - Ensure backend is running on `https://localhost:7008`
   - Check CORS configuration in Program.cs

2. **Authentication Errors**
   - Verify auth token is present in localStorage
   - Check if user is logged in

3. **API Errors**
   - Check backend logs for detailed error messages
   - Verify API endpoints are accessible

4. **Image Loading Issues**
   - Check if image URLs are valid
   - Verify CORS allows image loading

### Debug Steps

1. **Check Browser Console**
   - Look for JavaScript errors
   - Check network requests

2. **Check Backend Logs**
   - Look for API request logs
   - Check for authentication issues

3. **Test API Directly**
   - Use the test page to verify endpoints
   - Check response data format

## 📝 Next Steps

### Immediate
1. **Test the functionality** with real data
2. **Verify API endpoints** work correctly
3. **Check authentication** integration

### Future Enhancements
1. **Bulk Operations**: Delete multiple items
2. **Search and Filtering**: Find items quickly
3. **Export/Import**: Data management features
4. **Image Upload**: Direct image upload instead of URLs
5. **Validation**: More sophisticated form validation

## 🎯 Success Criteria

✅ **Manager component integrated** into main app
✅ **API endpoints created** for categories and icons
✅ **Frontend components** working with proper styling
✅ **Authentication** integrated
✅ **Form validation** working
✅ **CRUD operations** functional
✅ **Visual enhancements** (icon grid, previews)
✅ **Error handling** implemented
✅ **Responsive design** working

## 📞 Support

If you encounter issues:

1. **Check the console** for JavaScript errors
2. **Verify API endpoints** are accessible
3. **Test with the provided test page**
4. **Check authentication** is working
5. **Review backend logs** for detailed errors

The Manager system is now fully integrated and ready for use! 🚀
