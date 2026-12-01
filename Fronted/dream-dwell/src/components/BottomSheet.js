import React, { useState, useRef, useCallback, useEffect } from 'react';

const SNAP_COLLAPSED = 60;
const SNAP_HALF = 50;
const SNAP_FULL = 90;

/**
 * Draggable bottom sheet (mobile) that can also act as a plain pane wrapper.
 *
 * `active=false` keeps the SAME element structure but drops the fixed
 * positioning and the drag handle, applying `inactiveStyle` instead. This
 * matters for more than styling: App used to render two completely separate
 * JSX trees for mobile and desktop, so crossing the 768 px breakpoint (e.g.
 * maximising the browser window) made React unmount and remount the whole
 * subtree. Every layer the map held — isochrones, config polygons, markers —
 * lives in AssetMap's `useState`, so it silently reset to empty and the map
 * went blank with a clean console. Keeping one tree keeps the state.
 */
const BottomSheet = ({ children, isVisible = true, active = true, inactiveStyle = null }) => {
  const [heightPercent, setHeightPercent] = useState(SNAP_COLLAPSED);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartY = useRef(0);
  const dragStartHeight = useRef(0);
  const sheetRef = useRef(null);

  const handleDragStart = useCallback((clientY) => {
    setIsDragging(true);
    dragStartY.current = clientY;
    dragStartHeight.current = heightPercent;
  }, [heightPercent]);

  const handleDragMove = useCallback((clientY) => {
    if (!isDragging) return;
    const vh = window.innerHeight;
    const delta = dragStartY.current - clientY;
    const deltaPercent = (delta / vh) * 100;
    const newHeight = Math.min(SNAP_FULL, Math.max(8, dragStartHeight.current + deltaPercent));
    setHeightPercent(newHeight);
  }, [isDragging]);

  const handleDragEnd = useCallback(() => {
    setIsDragging(false);
    setHeightPercent(prev => {
      if (prev < 25) return SNAP_COLLAPSED;
      if (prev < 70) return SNAP_HALF;
      return SNAP_FULL;
    });
  }, []);

  useEffect(() => {
    if (!isDragging || !active) return;

    const onMouseMove = (e) => handleDragMove(e.clientY);
    const onMouseUp = () => handleDragEnd();
    const onTouchMove = (e) => {
      if (e.touches.length === 1) handleDragMove(e.touches[0].clientY);
    };
    const onTouchEnd = () => handleDragEnd();

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [isDragging, handleDragMove, handleDragEnd]);

  const toggleExpand = () => {
    setHeightPercent(prev => prev > 30 ? SNAP_COLLAPSED : SNAP_HALF);
  };

  if (!isVisible) return null;

  const sheetStyle = active
    ? {
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        height: `${heightPercent}vh`,
        backgroundColor: '#fff',
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        boxShadow: '0 -4px 24px rgba(0,0,0,0.15)',
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'column',
        transition: isDragging ? 'none' : 'height 0.3s cubic-bezier(0.22, 1, 0.36, 1)',
        touchAction: 'none',
        willChange: 'height',
      }
    : { display: 'flex', flexDirection: 'column', ...(inactiveStyle || {}) };

  // NOTE: the handle is rendered as `active && …` rather than being omitted, so
  // the children array keeps a stable length and `children` stays at index 1 in
  // both modes. Changing a child's index would remount the details subtree and
  // lose its state (commute jobs, expanded categories) on every resize.
  return (
    <div
      ref={sheetRef}
      className={active ? 'dd-bottom-sheet' : 'dd-pane-wrapper'}
      style={sheetStyle}
    >
      {active && (
        <div
          className="dd-bottom-sheet-handle"
          onMouseDown={(e) => handleDragStart(e.clientY)}
          onTouchStart={(e) => {
            if (e.touches.length === 1) handleDragStart(e.touches[0].clientY);
          }}
          onClick={toggleExpand}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '8px 16px 4px 16px',
            cursor: 'grab',
            flexShrink: 0,
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        >
          <div style={{
            width: 36,
            height: 4,
            borderRadius: 2,
            backgroundColor: '#d1d5db',
            marginBottom: 4,
          }} />
          <div style={{
            fontSize: '0.6875rem',
            color: '#9ca3af',
            fontWeight: 500,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
          }}>
            {heightPercent <= 15 ? '▲ Detalji' : heightPercent >= 80 ? '▼ Smanji' : 'Detalji lokacije'}
          </div>
        </div>
      )}

      <div
        style={
          active
            ? {
                flex: 1,
                overflowY: 'auto',
                overflowX: 'hidden',
                WebkitOverflowScrolling: 'touch',
                padding: '0 8px 8px 8px',
              }
            : { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }
        }
      >
        {children}
      </div>
    </div>
  );
};

export default BottomSheet;
