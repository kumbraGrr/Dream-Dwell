namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;
public class IsochroneResponse
{
    public string Id { get; set; } = null!;
    public List<IsochroneFeature> Features { get; set; } = null!;
    public string Type { get; set; } = null!;
    public string Version { get; set; } = null!;
}
