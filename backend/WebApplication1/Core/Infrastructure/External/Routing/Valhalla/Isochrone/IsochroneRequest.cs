using Core.Geo;
using Newtonsoft.Json;

namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;
public class IsochroneRequest
{
    [JsonProperty("locations")]
    public List<CoordinateModel> Locations { get; set; }

    [JsonProperty("costing")]
    public string Costing { get; set; }

    [JsonProperty("contours")]
    public List<IsochroneContour> Contours { get; set; }

    // Valhalla quality knobs:
    // - polygons: return polygons instead of lines
    // - denoise/generalize: 0 = keep more detail (sharper isochrone boundary)
    [JsonProperty("polygons")]
    public bool Polygons { get; set; }

    [JsonProperty("denoise")]
    public double Denoise { get; set; }

    [JsonProperty("generalize")]
    public double Generalize { get; set; }

    /// <summary>
    /// Per-costing overrides sent to Valhalla.
    /// For "auto" we cap top_speed to 50 km/h so that urban isochrones are
    /// conservative (Valhalla defaults to free-flow which is too optimistic
    /// for city driving with traffic lights, congestion, etc.).
    /// </summary>
    [JsonProperty("costing_options", NullValueHandling = NullValueHandling.Ignore)]
    public Dictionary<string, object>? CostingOptions { get; set; }

    /// <summary>
    /// Maximum speed in km/h used for "auto" costing isochrones.
    /// Valhalla has no live traffic tiles in this deployment, so 40 km/h is a
    /// conservative Zagreb-wide cap that reduces optimistic free-flow reach.
    /// </summary>
    public const int UrbanCarTopSpeedKmh = 40;

    public IsochroneRequest(CoordinateModel coordinate, string costing, List<double> times)
    {
        Locations = new List<CoordinateModel> { coordinate };
        Costing = costing;
        Contours = times.Select(time => new IsochroneContour(time)).ToList();
        Polygons = true;
        Denoise = 0;
        Generalize = 0;

        // Apply conservative speed cap for car isochrones only
        if (costing == "auto")
        {
            CostingOptions = new Dictionary<string, object>
            {
                ["auto"] = new Dictionary<string, object>
                {
                    ["top_speed"] = UrbanCarTopSpeedKmh
                }
            };
        }
    }
}
