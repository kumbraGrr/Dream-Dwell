/**
 * Frontend debug logging — u konzoli uključi npr.:
 *   localStorage.setItem('dreamdwell_debug_map_polygons','1');
 *   location.reload()
 * Isključi: localStorage.removeItem('dreamdwell_debug_map_polygons')
 */

export const DEBUG_MAP_POLYGONS = 'dreamdwell_debug_map_polygons';

export function isDebugEnabled(flag) {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem(flag) === '1';
  } catch {
    return false;
  }
}

export function debugLog(flag, ...args) {
  if (!isDebugEnabled(flag)) return;
  // eslint-disable-next-line no-console
  console.log(`[DreamDwell debug:${flag}]`, ...args);
}
