import React, { useState, useMemo } from 'react';

const CategoriesList = ({ markers, onCategorySelect, selectedCategory }) => {
  const [isExpanded, setIsExpanded] = useState(true);

  // Group markers by category
  const groupedMarkers = useMemo(() => {
    const groups = {};
    
    markers.forEach(markerGroup => {
      markerGroup.forEach(marker => {
        // Use categoryName from backend, fallback to tableName, then 'Uncategorized'
        const category = marker.categoryName || marker.tableName || 'Uncategorized';
        if (!groups[category]) {
          groups[category] = [];
        }
        groups[category].push(marker);
      });
    });
    
    return groups;
  }, [markers]);

  // Sort categories by marker count (most markers first)
  const sortedCategories = useMemo(() => {
    return Object.entries(groupedMarkers)
      .map(([category, markers]) => ({
        category,
        count: markers.length,
        markers
      }))
      .sort((a, b) => b.count - a.count);
  }, [groupedMarkers]);

  const handleCategoryClick = (category) => {
    onCategorySelect(category === selectedCategory ? null : category);
  };

  return (
    <div style={{
      position: 'fixed',
      top: '20px',
      right: '20px',
      width: '300px',
      maxHeight: '80vh',
      backgroundColor: 'rgba(255, 255, 255, 0.95)',
      backdropFilter: 'blur(8px)',
      borderRadius: '12px',
      boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
      border: '1px solid rgba(255, 255, 255, 0.2)',
      zIndex: 1000,
      overflow: 'hidden',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    }}>
      {/* Header */}
      <div style={{
        padding: '16px',
        borderBottom: '1px solid #e5e7eb',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        cursor: 'pointer'
      }} onClick={() => setIsExpanded(!isExpanded)}>
        <h3 style={{
          margin: 0,
          fontSize: '18px',
          fontWeight: '600',
          color: '#1f2937'
        }}>
          📍 Categories ({Object.keys(groupedMarkers).length})
        </h3>
        <div style={{
          transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
          transition: 'transform 0.2s ease',
          fontSize: '20px',
          color: '#6b7280'
        }}>
          ▼
        </div>
      </div>

      {/* Categories List */}
      {isExpanded && (
        <div style={{
          maxHeight: '60vh',
          overflowY: 'auto'
        }}>
          {sortedCategories.map(({ category, count, markers }) => (
            <div
              key={category}
              onClick={() => handleCategoryClick(category)}
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid #f3f4f6',
                cursor: 'pointer',
                backgroundColor: selectedCategory === category ? '#dbeafe' : 'transparent',
                transition: 'background-color 0.2s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
              onMouseEnter={(e) => {
                if (selectedCategory !== category) {
                  e.target.style.backgroundColor = '#f9fafb';
                }
              }}
              onMouseLeave={(e) => {
                if (selectedCategory !== category) {
                  e.target.style.backgroundColor = 'transparent';
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '16px' }}>
                  {getCategoryIcon(category)}
                </span>
                <span style={{
                  fontSize: '14px',
                  fontWeight: '500',
                  color: '#374151'
                }}>
                  {category}
                </span>
              </div>
              <div style={{
                backgroundColor: selectedCategory === category ? '#3b82f6' : '#e5e7eb',
                color: selectedCategory === category ? 'white' : '#6b7280',
                padding: '4px 8px',
                borderRadius: '12px',
                fontSize: '12px',
                fontWeight: '600',
                minWidth: '24px',
                textAlign: 'center'
              }}>
                {count}
              </div>
            </div>
          ))}
          
          {sortedCategories.length === 0 && (
            <div style={{
              padding: '20px',
              textAlign: 'center',
              color: '#6b7280',
              fontSize: '14px'
            }}>
              No markers found
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// Helper function to get category icons
const getCategoryIcon = (category) => {
  const iconMap = {
    // Cultural & Heritage
    'Culture': '🏛️',
    'Heritage': '🏛️',
    'Museum': '🏛️',
    'Monument': '🏛️',
    'Historical': '🏛️',
    
    // Religious
    'Church': '⛪',
    'Temple': '🛕',
    'Mosque': '🕌',
    'Synagogue': '🕍',
    'Religious': '⛪',
    
    // Education
    'Education': '🎓',
    'School': '🏫',
    'University': '🎓',
    'College': '🎓',
    'Library': '📚',
    
    // Healthcare
    'Healthcare': '🏥',
    'Hospital': '🏥',
    'Clinic': '🏥',
    'Pharmacy': '💊',
    'Medical': '🏥',
    'Health': '🏥',
    
    // Food & Dining
    'Food': '🍽️',
    'Restaurant': '🍽️',
    'Cafe': '☕',
    'Bar': '🍺',
    'Dining': '🍽️',
    
    // Accommodation
    'Accommodation': '🏨',
    'Hotel': '🏨',
    'Hostel': '🏨',
    'Lodging': '🏨',
    
    // Shopping
    'Shopping': '🛍️',
    'Shop': '🛍️',
    'Store': '🏪',
    'Market': '🛒',
    'Mall': '🏬',
    
    // Finance
    'Finance': '🏦',
    'Bank': '🏦',
    'ATM': '💳',
    'Financial': '🏦',
    
    // Nature & Recreation
    'Nature': '🌳',
    'Park': '🌳',
    'Garden': '🌻',
    'Beach': '🏖️',
    'Mountain': '⛰️',
    'Lake': '🏞️',
    'River': '🌊',
    'Forest': '🌲',
    'Recreation': '🎯',
    
    // Transport
    'Transport': '🚉',
    'Station': '🚉',
    'Airport': '✈️',
    'Bus': '🚌',
    'Metro': '🚇',
    'Train': '🚂',
    'Parking': '🅿️',
    'Transportation': '🚉',
    
    // Services
    'Services': '⚡',
    'Gas': '⛽',
    'Electric': '⚡',
    'Wifi': '📶',
    'Phone': '📞',
    'Mail': '📧',
    'Post': '📮',
    'Government': '🏛️',
    'Administrative': '🏛️',
    
    // Entertainment
    'Entertainment': '🎭',
    'Theater': '🎭',
    'Cinema': '🎬',
    'Sports': '⚽',
    'Gym': '💪',
    'Recreation': '🎯',
    
    // Default
    'Uncategorized': '📍'
  };

  // Try exact match first
  if (iconMap[category]) {
    return iconMap[category];
  }
  
  // Try case-insensitive match
  const lowerCategory = category.toLowerCase();
  for (const [key, icon] of Object.entries(iconMap)) {
    if (key.toLowerCase() === lowerCategory) {
      return icon;
    }
  }
  
  // Try partial match
  for (const [key, icon] of Object.entries(iconMap)) {
    if (lowerCategory.includes(key.toLowerCase()) || key.toLowerCase().includes(lowerCategory)) {
      return icon;
    }
  }
  
  return '📍';
};

export default CategoriesList;
