using Core.Geo;

namespace Core.Infrastructure.External.Geocoding;
public class GeocodingLocationModel
{
    public CoordinateModel Coordinates { get; set; } = null!;

    public GeocodingAddressModel Address { get; set; } = null!;
}
