/**
 * Utility functions for WKT (Well-Known Text) format conversion
 */

/**
 * Convert GeoJSON coordinates array to WKT POLYGON format
 * @param {Array} coordinates - GeoJSON coordinates array (ring of [lon, lat] pairs)
 * @returns {string} WKT POLYGON string
 */
export function coordinatesToWkt(coordinates) {
  if (!coordinates || !Array.isArray(coordinates) || coordinates.length < 3) {
    throw new Error('Invalid coordinates: must be an array with at least 3 points');
  }

  // Ensure the polygon is closed (first point equals last point)
  const coords = [...coordinates];
  const first = coords[0];
  const last = coords[coords.length - 1];
  
  // Close the polygon if not already closed
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([first[0], first[1]]);
  }

  // Format coordinates as "lon lat, lon lat, ..."
  const coordString = coords
    .map(coord => {
      if (!Array.isArray(coord) || coord.length < 2) {
        throw new Error(`Invalid coordinate: ${JSON.stringify(coord)}`);
      }
      return `${coord[0]} ${coord[1]}`;
    })
    .join(', ');

  return `POLYGON((${coordString}))`;
}

/**
 * Get the largest contour polygon (by area) from an array of contours
 * @param {Array} contours - Array of contour objects with coordinates
 * @returns {Object|null} The largest contour or null if none found
 */
export function getLargestContour(contours) {
  if (!contours || contours.length === 0) {
    return null;
  }

  let largest = null;
  let maxArea = 0;

  contours.forEach(contour => {
    if (!contour.coordinates || !Array.isArray(contour.coordinates) || contour.coordinates.length < 3) {
      return;
    }

    // Calculate approximate area using shoelace formula
    const coords = contour.coordinates;
    let area = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      area += coords[i][0] * coords[i + 1][1];
      area -= coords[i + 1][0] * coords[i][1];
    }
    area = Math.abs(area) / 2;

    if (area > maxArea) {
      maxArea = area;
      largest = contour;
    }
  });

  return largest;
}

