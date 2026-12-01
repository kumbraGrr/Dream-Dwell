using Core.Geo;

namespace Core.Infrastructure.External.Routing.TomTom;

public class TomTomCarRouteResponse
{
    public string Provider { get; set; } = "TomTom";
    public double? DistanceKm { get; set; }
    public double? TravelTimeMin { get; set; }
    public double? TrafficDelayMin { get; set; }
    public List<CoordinateModel> Coordinates { get; set; } = [];
}
