using Newtonsoft.Json;

namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;
public class IsochroneContour
{
    [JsonProperty("time")]
    public double Time { get; set; }

    public IsochroneContour(double time)
    {
        Time = time;
    }
}
