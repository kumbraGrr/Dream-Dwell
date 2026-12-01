namespace Core.Infrastructure.External.Routing.Valhalla.Isochrone;
public class IsochroneFeature
{
    public IsochroneProperties Properties { get; set; } = null!;
    public IsochroneGeometry Geometry { get; set; } = null!;
    public string Type { get; set; } = null!;
}
