// ============================================================================
// MAP STYLES — design tokens aligned with the app header
// (white frosted cards, slate text, #2563eb accent)
// ============================================================================

export const mapStyles = {
  container: {
    height: '90vh',
    width: '100%'
  },

  map: {
    height: '100%',
    width: '100%'
  },

  controlPanel: {
    marginTop: '0',
    marginLeft: '0',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    padding: '14px',
    borderRadius: '12px',
    boxShadow: '0 8px 28px rgba(15, 23, 42, 0.16)',
    fontSize: '12px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    zIndex: 500,
    width: '264px',
    border: '1px solid rgba(15, 23, 42, 0.1)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)'
  },

  controlPanelHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '10px',
    borderBottom: '1px solid rgba(15, 23, 42, 0.08)',
    paddingBottom: '8px'
  },

  controlPanelTitle: {
    margin: '0',
    color: '#0f172a',
    fontWeight: '700',
    fontSize: '13px',
    letterSpacing: '-0.02em',
    display: 'flex',
    alignItems: 'center',
    gap: '6px'
  },

  toggleButton: {
    background: 'transparent',
    border: '1px solid rgba(15, 23, 42, 0.12)',
    fontSize: '14px',
    cursor: 'pointer',
    padding: '0',
    borderRadius: '7px',
    color: '#64748b',
    transition: 'color 0.18s ease, border-color 0.18s ease, background-color 0.18s ease',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    lineHeight: 1
  },

  controlsContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px'
  },

  controlSection: {
    flex: '1'
  },

  sectionTitle: {
    margin: '0 0 7px 0',
    color: '#64748b',
    fontWeight: '600',
    fontSize: '10.5px',
    letterSpacing: '0.06em',
    textTransform: 'uppercase'
  },

  selectInput: {
    width: '100%',
    padding: '7px 9px',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    fontSize: '12px',
    backgroundColor: '#ffffff',
    cursor: 'pointer',
    color: '#0f172a',
    fontWeight: '500',
    transition: 'border-color 0.18s ease, box-shadow 0.18s ease',
    outline: 'none'
  },

  /** 2×2 segmented basemap picker. */
  basemapGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '6px'
  },

  basemapOption: {
    padding: '7px 8px',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
    backgroundColor: '#ffffff',
    color: '#334155',
    fontSize: '12px',
    fontWeight: '500',
    cursor: 'pointer',
    textAlign: 'center',
    transition: 'background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease',
    outline: 'none'
  },

  basemapOptionActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#2563eb',
    color: '#1d4ed8',
    fontWeight: '600'
  },

  /** Checkbox row used for layer/route toggles. */
  checkRow: {
    fontSize: '12.5px',
    color: '#334155',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '3px 0',
    cursor: 'pointer',
    userSelect: 'none'
  },

  checkInput: {
    width: '14px',
    height: '14px',
    accentColor: '#2563eb',
    cursor: 'pointer',
    margin: 0,
    flexShrink: 0
  },

  showControlsButton: {
    /* Styling lives in ShowControlsButton.css — kept for API compatibility. */
  },

  togglePanel: {
    position: 'absolute',
    bottom: '8px',
    left: '8px',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    padding: '8px',
    borderRadius: '10px',
    boxShadow: '0 4px 16px rgba(15, 23, 42, 0.14)',
    fontSize: '11px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    zIndex: 499,
    minWidth: '200px',
    border: '1px solid rgba(15, 23, 42, 0.1)',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)'
  }
};
