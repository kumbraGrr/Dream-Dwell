using Newtonsoft.Json;
using System.Text.Json.Serialization;

namespace Core.Infrastructure.External.Routing.Valhalla.Matrix;

public class MatrixResponse
{
    public string Algorithm { get; set; } = null!;
    public string Units { get; set; } = null!;
    public List<Source> Sources { get; set; } = null!;
    public List<Target> Targets { get; set; } = null!;

    [JsonProperty("sources_to_targets")]
    public List<List<SourcesToTarget>> SourcesToTargets { get; set; } = null!;
}
