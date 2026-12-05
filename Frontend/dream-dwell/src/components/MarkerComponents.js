import { useState } from 'react';
import { Marker, Popup } from 'react-map-gl/maplibre';

function MarkerWithPopup({
  longitude,
  latitude,
  iconUrl,
  iconSize,
  popupContent,
  fallbackIcon,
  isOpen,
  onOpen,
  onClose,
  /** 0–1 fade when toggling category visibility on the map */
  opacity = 1,
}) {
  const [isHovered, setIsHovered] = useState(false);

  const [w, h] = iconSize ?? [32, 32];

  const markerStyle = {
    width: w,
    height: h,
    cursor: 'pointer',
    transition: 'all 0.2s ease-in-out',
    transform: isHovered ? 'scale(1.1)' : 'scale(1)',
    filter: isHovered
      ? 'drop-shadow(0 4px 8px rgba(0,0,0,0.3))'
      : 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))',
    zIndex: isHovered ? 1000 : 1
  };

  const fallbackStyle = {
    width: w,
    height: h,
    backgroundColor: '#2563eb',
    borderRadius: '50%',
    border: '3px solid white',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'white',
    fontSize: '14px',
    fontWeight: '600',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
    transition: 'all 0.2s ease-in-out',
    transform: isHovered ? 'scale(1.1)' : 'scale(1)',
    zIndex: isHovered ? 1000 : 1
  };

  const handleClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (onOpen) onOpen();
  };

  const resolvedContent = typeof popupContent === 'object'
    ? popupContent.content
    : popupContent;

  const fadeWrap = {
    opacity,
    pointerEvents: opacity < 0.04 ? 'none' : 'auto',
    transition: 'none',
  };

  return (
    <>
      <Marker
        longitude={longitude}
        latitude={latitude}
        onClick={(e) => {
          e?.originalEvent?.stopPropagation?.();
          e?.preventDefault?.();
          if (onOpen) onOpen();
        }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div style={fadeWrap}>
        {iconUrl ? (
          <img
            src={iconUrl}
            alt="POI"
            style={markerStyle}
            onClick={handleClick}
            onError={(e) => {
              e.target.style.display = 'none';
              if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
            }}
          />
        ) : null}
        <div
          style={{ ...fallbackStyle, display: iconUrl ? 'none' : 'flex' }}
          onClick={handleClick}
        >
          {fallbackIcon || '\u{1F4CD}'}
        </div>
        </div>
      </Marker>

      {isOpen && (
        <Popup
          latitude={latitude}
          longitude={longitude}
          closeButton={true}
          closeOnClick={false}
          onClose={onClose}
          anchor="bottom"
          offset={[0, -10]}
          className="poi-marker-popup"
        >
          <div
            className="dd-poi-popup-body"
            style={{
              padding: '14px 16px',
              minWidth: '220px',
              maxWidth: '380px',
              maxHeight: '340px',
              overflowY: 'auto',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              fontSize: '14px',
              lineHeight: 1.55,
              color: '#1f2937'
            }}
            dangerouslySetInnerHTML={{ __html: resolvedContent || '<p>No content</p>' }}
          />
        </Popup>
      )}
    </>
  );
}

export default MarkerWithPopup;
