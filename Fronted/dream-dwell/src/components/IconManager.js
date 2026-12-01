import React, { useState, useEffect, useCallback } from 'react';
import './IconManager.css';
import API_BASE_URL from '../config/api';

/**
 * IconManager Component
 * Manages Icon entities with full CRUD operations
 * Provides interface for viewing, editing, creating, and deleting icons
 */
const IconManager = () => {
  const ICON_API_URL = `${API_BASE_URL}/icon`;
  // State management
  const [icons, setIcons] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  
  // Form states
  const [showForm, setShowForm] = useState(false);
  const [editingIcon, setEditingIcon] = useState(null);
  const [formData, setFormData] = useState({
    Image: ''
  });
  const [formErrors, setFormErrors] = useState({});

  /**
   * Load all icons from the API
   */
  const loadIcons = useCallback(async () => {
    setLoading(true);
    setError(null);
    
    try {
      const response = await fetch(ICON_API_URL, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${window.keycloak?.token || ''}`
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      setIcons(data);
    } catch (err) {
      if (err.message.includes('Failed to fetch') || err.message.includes('ERR_CONNECTION_REFUSED')) {
        setError('Backend server is not running. Please start the backend API server.');
      } else {
        setError(`Failed to load icons: ${err.message}`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Handle form submission for create/update
   */
  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    // Validate form data
    if (!formData.Image.trim()) {
      setFormErrors({ Image: 'Icon image is required' });
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const url = editingIcon ? `${ICON_API_URL}/${editingIcon.id}` : ICON_API_URL;
      const method = editingIcon ? 'PUT' : 'POST';
      
      const response = await fetch(url, {
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${window.keycloak?.token || ''}`
        },
        body: JSON.stringify(formData)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const result = await response.json();
      
      if (editingIcon) {
        setIcons(prev => 
          prev.map(icon => icon.id === result.id ? result : icon)
        );
        setSuccess('Icon updated successfully!');
      } else {
        setIcons(prev => [...prev, result]);
        setSuccess('Icon created successfully!');
      }

      // Reset form and close
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(`Failed to ${editingIcon ? 'update' : 'create'} icon: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle delete icon
   */
  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this icon? This action cannot be undone.')) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${ICON_API_URL}/${id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${window.keycloak?.token || ''}`
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      setIcons(prev => prev.filter(icon => icon.id !== id));
      setSuccess('Icon deleted successfully!');
    } catch (err) {
      setError(`Failed to delete icon: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle edit icon
   */
  const handleEdit = (icon) => {
    setEditingIcon(icon);
    setFormData({
      Image: icon.Image || icon.image || ''
    });
    setShowForm(true);
  };

  /**
   * Reset form to initial state
   */
  const resetForm = () => {
    setFormData({
      Image: ''
    });
    setEditingIcon(null);
    setFormErrors({});
  };

  /**
   * Handle form field changes
   */
  const handleFormChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
    
    // Clear field-specific error
    if (formErrors[field]) {
      setFormErrors(prev => ({
        ...prev,
        [field]: null
      }));
    }
  };

  /**
   * Clear success/error messages
   */
  const clearMessages = () => {
    setSuccess(null);
    setError(null);
  };

  // Load icons on component mount
  useEffect(() => {
    loadIcons();
  }, [loadIcons]);

  return (
    <>
    <div className="icon-manager">
      <div className="icon-header">
        <h2>Icon Manager</h2>
        <p>Manage icons for your application</p>
      </div>

      {/* Success/Error Messages */}
      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button onClick={clearMessages} className="close-btn">×</button>
        </div>
      )}
      
      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button onClick={clearMessages} className="close-btn">×</button>
        </div>
      )}

      {/* Controls */}
      <div className="controls">
        <button 
          onClick={() => {
            resetForm();
            setShowForm(true);
          }}
          className="btn btn-primary"
        >
          Add New Icon
        </button>
      </div>

      {/* Icons Grid */}
      <div className="icons-table-container">
        {loading && <div className="loading">Loading icons...</div>}
        
        {!loading && icons.length === 0 && (
          <div className="no-data">No icons found</div>
        )}
        
        {!loading && icons.length > 0 && (
          <div className="icons-grid">
            {icons.map(icon => (
              <div key={icon.id} className="icon-card">
                <div className="icon-preview">
                  <img 
                    src={icon.Image || icon.image} 
                    alt={`Icon ${icon.id}`}
                    onError={(e) => {
                      e.target.style.display = 'none';
                      e.target.nextSibling.style.display = 'flex';
                    }}
                  />
                  <div className="icon-placeholder">
                    <span>?</span>
                  </div>
                </div>
                
                <div className="icon-info">
                  <h4>Icon {icon.id}</h4>
                  <div className="icon-meta">
                    <span className="icon-id">ID: {icon.id}</span>
                  </div>
                </div>
                
                <div className="icon-actions">
                  <button 
                    onClick={() => handleEdit(icon)}
                    className="btn btn-sm btn-outline"
                  >
                    Edit
                  </button>
                  <button 
                    onClick={() => handleDelete(icon.id)}
                    className="btn btn-sm btn-danger"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>

    {/* Icon Form Modal - Rendered outside main container */}
    {showForm && (
      <div 
        className="icon-modal-overlay" 
        style={{ 
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
          width: '100vw',
          height: '100vh'
        }}
        onClick={() => {
          resetForm();
          setShowForm(false);
        }}
      >
        <div 
          className="icon-modal" 
          style={{ 
            backgroundColor: 'white', 
            padding: '20px',
            borderRadius: '8px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
            maxWidth: '600px',
            width: '90%',
            maxHeight: '90vh',
            overflow: 'auto',
            position: 'relative',
            zIndex: 10000,
            margin: 'auto',
            display: 'block'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="icon-modal-header">
            <h3>{editingIcon ? 'Edit Icon' : 'Add New Icon'}</h3>
            <button 
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="close-btn"
            >
              ×
            </button>
          </div>
          
          <form onSubmit={handleSubmit} className="icon-modal-body">
            <div className="form-group">
              <label htmlFor="Image">Icon Image (Base64) *</label>
              <textarea
                id="Image"
                value={formData.Image}
                onChange={(e) => handleFormChange('Image', e.target.value)}
                className={`form-control ${formErrors.Image ? 'error' : ''}`}
                placeholder="Enter icon image as base64 string (data:image/png;base64,...)"
                rows="6"
                required
              />
              {formErrors.Image && <div className="error-text">{formErrors.Image}</div>}
              
              {/* Image Preview */}
              {formData.Image && (
                <div className="image-preview">
                  <label>Preview:</label>
                  <img 
                    src={formData.Image} 
                    alt="Icon preview" 
                    onError={(e) => {
                      e.target.style.display = 'none';
                      e.target.nextSibling.style.display = 'block';
                    }}
                  />
                  <div className="image-error" style={{ display: 'none' }}>
                    Failed to load image
                  </div>
                </div>
              )}
            </div>

            {formErrors.general && (
              <div className="error-text">{formErrors.general}</div>
            )}

            <div className="icon-modal-actions">
              <button 
                type="submit" 
                className="btn btn-primary"
                disabled={loading}
              >
                {loading ? 'Saving...' : (editingIcon ? 'Update' : 'Create')}
              </button>
              <button 
                type="button" 
                className="btn btn-secondary"
                onClick={() => {
                  resetForm();
                  setShowForm(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    </>
  );
};

export default IconManager;
