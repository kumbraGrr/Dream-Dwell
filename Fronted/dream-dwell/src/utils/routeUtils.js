// Decode a Valhalla polyline6 shape string into [lon, lat] coordinate pairs
// Based on standard Google polyline decoding with precision=6
export function decodeValhallaShape(encoded, precision = 6) {
  if (!encoded) return [];

  // If we already have an array of coordinates, just return it as-is.
  if (Array.isArray(encoded)) {
    // Expect either [[lon,lat], [lon,lat], ...] or [ [ [lon,lat], ... ] ]
    if (Array.isArray(encoded[0])) {
      // If it's nested (e.g. [ [lon,lat], ... ]) assume it's already usable.
      return encoded;
    }
    return [];
  }

  if (typeof encoded !== 'string') return [];

  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const factor = Math.pow(10, precision);

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b;

    // Decode latitude
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);

    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    // Decode longitude
    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);

    const dlon = (result & 1) ? ~(result >> 1) : (result >> 1);
    lon += dlon;

    // Valhalla uses lat,lon – convert to [lon, lat] for MapLibre
    coordinates.push([lon / factor, lat / factor]);
  }

  return coordinates;
}


