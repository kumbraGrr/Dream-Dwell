using Core.Geo;
using System.Text.Json.Serialization;

namespace Core.Infrastructure.External.Routing.Valhalla.Route;

public record RouteRequest
{
    public List<CoordinateModel> Locations { get; set; }
    public string Costing { get; set; }

    [JsonPropertyName("directions_options")]
    public DirectionsOptions DirectionsOptions { get; set; } = new(); // Default value specified already in the class

    [JsonPropertyName("directions_type")]
    public string DirectionsType { get; set; } = "none";

    public RouteRequest(List<CoordinateModel> locations, string costing)
    {
        Locations = locations;
        Costing = costing;
    }
}
