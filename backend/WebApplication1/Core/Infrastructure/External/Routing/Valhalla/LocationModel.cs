namespace Core.Infrastructure.External.Routing.Valhalla;
public class LocationModel
{
    public string Type { get; set; } = null!;
    public double Lat { get; set; }
    public double Lon { get; set; }
    public int OriginalIndex { get; set; }
}