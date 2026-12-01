/**
 * Icon utility functions for handling Base64 icon data
 */

/**
 * Convert Base64 icon data to a data URL that can be used as an icon URL
 * @param {string} base64Data - The Base64 encoded icon data
 * @param {string} mimeType - The MIME type of the icon (default: 'image/png')
 * @returns {string} - Data URL that can be used as an icon URL
 */
export const convertBase64ToDataUrl = (base64Data, mimeType = 'image/png') => {
  if (!base64Data) {
    return null;
  }
  
  // If it's already a data URL, return as is
  if (base64Data.startsWith('data:')) {
    return base64Data;
  }
  
  // If it's a Base64 string without data URL prefix, add it
  if (base64Data.startsWith('iVBORw0KGgo') || base64Data.startsWith('/9j/')) {
    return `data:${mimeType};base64,${base64Data}`;
  }
  
  // If it already has the data URL prefix, return as is
  return base64Data;
};

/**
 * Get icon URL from configuration data
 * @param {Object} config - Configuration object with icon data
 * @returns {string|null} - Icon URL or null if no icon
 */
export const getIconUrl = (config) => {
  // Check if config has direct icon data (updated property name)
  if (config.icon && (config.icon.image || config.icon.Image)) {
    return convertBase64ToDataUrl(config.icon.image || config.icon.Image);
  }
  
  // Check if config has iconId and we need to look up the icon
  if (config.iconId && config.icon) {
    return convertBase64ToDataUrl(config.icon.image || config.icon.Image);
  }
  
  return null;
};

/**
 * Get a professional fallback icon based on configuration type
 * @param {Object} config - Configuration object
 * @returns {string} - Emoji or symbol for fallback icon
 */
export const getFallbackIcon = (config) => {
  const tableName = config.tableName?.toLowerCase() || '';
  
  // Map table names to appropriate icons
  const iconMap = {
    'culture': '🏛️',
    'heritage': '🏛️',
    'museum': '🏛️',
    'church': '⛪',
    'temple': '🛕',
    'mosque': '🕌',
    'school': '🏫',
    'university': '🎓',
    'hospital': '🏥',
    'clinic': '🏥',
    'pharmacy': '💊',
    'restaurant': '🍽️',
    'cafe': '☕',
    'hotel': '🏨',
    'shop': '🛍️',
    'store': '🏪',
    'bank': '🏦',
    'atm': '💳',
    'park': '🌳',
    'garden': '🌻',
    'beach': '🏖️',
    'mountain': '⛰️',
    'lake': '🏞️',
    'river': '🌊',
    'bridge': '🌉',
    'station': '🚉',
    'airport': '✈️',
    'bus': '🚌',
    'metro': '🚇',
    'parking': '🅿️',
    'gas': '⛽',
    'electric': '⚡',
    'wifi': '📶',
    'phone': '📞',
    'mail': '📧',
    'default': '📍'
  };
  
  // Find matching icon or return default
  for (const [key, icon] of Object.entries(iconMap)) {
    if (tableName.includes(key)) {
      return icon;
    }
  }
  
  return iconMap.default;
};

/**
 * Process configuration data to add iconUrl property and fallback icon
 * @param {Array} configurations - Array of configuration objects
 * @returns {Array} - Processed configurations with iconUrl and fallbackIcon properties
 */
export const processConfigurationsWithIcons = (configurations) => {
  return configurations.map(config => {
    return {
      ...config,
      iconUrl: getIconUrl(config),
      fallbackIcon: getFallbackIcon(config),
      // Preserve the category field that was set in the service
      category: config.category
    };
  });
};
