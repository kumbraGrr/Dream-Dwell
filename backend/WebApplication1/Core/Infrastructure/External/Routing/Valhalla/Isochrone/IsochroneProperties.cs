using Newtonsoft.Json;

namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;
public class IsochroneProperties
{
    [JsonProperty("fill-opacity")]
    public double FillOpacity { get; set; }
    public string FillColor { get; set; } = null!;
    public double Opacity { get; set; }
    public string Fill { get; set; } = null!;
    public string Color { get; set; } = null!;
    public int Contour { get; set; }
    public string Metric { get; set; } = null!;

}
