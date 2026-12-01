using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.External.Interface;
public interface IGeoCodingClient
{
    Task<IEnumerable<ForwardGeocodeResult>?> ForwardGeocode(AddressModel address);

    Task<string> RawForwardGeocode(string query);

    /// <summary>
    /// Free-text search limited to a WGS84 viewbox, WITHOUT appending a city to
    /// the query. Used by the customer page, whose area comes from configuration
    /// (Customer:ServiceArea) rather than from a hardcoded "Zagreb, Croatia".
    /// </summary>
    Task<string> RawForwardGeocodeBounded(string query, double west, double south, double east, double north);

    /// <summary>
    /// Raw Nominatim reverse geocode — returns the JSON string as-is (with
    /// display_name, address.city_district, address.suburb, etc.).
    /// </summary>
    Task<string> RawReverseGeocode(double lat, double lon);

    Task<GeocodingLocationModel?> ReverseGeocode(CoordinateModel coordinate);
}
