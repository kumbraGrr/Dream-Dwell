using Newtonsoft.Json;

namespace Core.Infrastructure.External.Routing.Valhalla.Matrix;
public class SourcesToTarget
{
    public double? Distance { get; set; } = double.MaxValue;
    public int? Time { get; set; } = int.MaxValue;

    [JsonProperty("to_index")]
    public int ToIndex { get; set; }
    [JsonProperty("from_index")]
    public int FromIndex { get; set; }
}
