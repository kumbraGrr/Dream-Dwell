import { useState, useCallback, useMemo } from 'react';
import ConfigurationManagerService from '../../services/ConfigurationManagerService';

/**
 * Custom hook for managing type columns view
 */
export const useTypeColumns = () => {
  const [showTypeColumns, setShowTypeColumns] = useState(false);
  const [typeColumns, setTypeColumns] = useState([]);
  const [typeColumnsStats, setTypeColumnsStats] = useState([]);
  const [typeColumnsLoading, setTypeColumnsLoading] = useState(false);

  const configService = useMemo(() => new ConfigurationManagerService(), []);

  const loadTypeColumns = useCallback(async () => {
    setTypeColumnsLoading(true);
    
    try {
      const [columns, stats] = await Promise.all([
        configService.getTypeColumns(),
        configService.getTypeColumnsStats()
      ]);
      
      setTypeColumns(columns);
      setTypeColumnsStats(stats);
    } catch (err) {
      // Error loading type columns - could be logged to error service in production
    } finally {
      setTypeColumnsLoading(false);
    }
  }, [configService]);

  const handleTypeColumnsToggle = useCallback(() => {
    setShowTypeColumns(prev => !prev);
  }, []);

  return {
    showTypeColumns,
    typeColumns,
    typeColumnsStats,
    typeColumnsLoading,
    handleTypeColumnsToggle,
    loadTypeColumns
  };
};
