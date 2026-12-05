import { useState, useCallback, useMemo } from 'react';
import ConfigurationManagerService from '../../services/ConfigurationManagerService';
import { processConfigurationsWithIcons } from '../../utils/iconUtils';

/**
 * Custom hook for managing configuration data (CRUD operations)
 */
export const useConfigurationData = () => {
  const [configurations, setConfigurations] = useState([]);
  const [icons, setIcons] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const configService = useMemo(() => new ConfigurationManagerService(), []);

  const clearMessages = useCallback(() => {
    setError(null);
    setSuccess(null);
  }, []);

  const loadConfigurations = useCallback(async (filterType = 'all') => {
    setLoading(true);
    setError(null);
    
    try {
      let data;
      switch (filterType) {
        case 'points':
          data = await configService.getPointConfigurations();
          break;
        case 'polygonpoints':
          data = await configService.getPolygonPointConfigurations();
          break;
        case 'polygon':
        case 'polygons':
          // GET /api/configuration/polygons — service has no dedicated getPolygons() method,
          // so fall back to getAllConfigurations() which covers all geometry types.
          data = await configService.getAllConfigurations();
          break;
        default:
          data = await configService.getAllConfigurations();
      }
      
      // Handle the new unified data structure
      if (data.configurations) {
        // Process configurations to add iconUrl property
        const processedConfigurations = processConfigurationsWithIcons(data.configurations);
        setConfigurations(processedConfigurations);
        
        // Store icons and categories for future use
        if (data.icons) {
          setIcons(data.icons);
        }
        if (data.categories) {
          setCategories(data.categories);
        }
      } else {
        // Fallback for old data structure
        setConfigurations(data);
      }
    } catch (err) {
      // Check if it's a connection error
      const msg = err?.message ?? '';
      if (msg.includes('Failed to fetch') || msg.includes('ERR_CONNECTION_REFUSED')) {
        setError('Backend server is not running. Please start the backend API server on port 5212.');
      } else {
        setError(`Failed to load configurations: ${msg}`);
      }
    } finally {
      setLoading(false);
    }
  }, [configService]);

  const handleDelete = useCallback(async (id) => {
    if (!window.confirm('Are you sure you want to delete this configuration?')) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await configService.deleteConfiguration(id);
      setConfigurations(prev => prev.filter(config => config.id !== id));
      setSuccess('Configuration deleted successfully!');
    } catch (err) {
      setError(`Failed to delete configuration: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [configService]);

  return {
    configurations,
    icons,
    categories,
    loading,
    error,
    success,
    loadConfigurations,
    handleDelete,
    clearMessages
  };
};
