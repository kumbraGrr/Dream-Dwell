using Core.Geo;

namespace Core.Infrastructure.External.Geocoding;
public class ForwardGeocodeResult
{
    public CoordinateModel Coordinates { get; set; }
    public string DisplayName { get; set; }

    public ForwardGeocodeResult(CoordinateModel coordinates, string displayName)
    {
        Coordinates = coordinates;
        DisplayName = displayName;
    }
}
