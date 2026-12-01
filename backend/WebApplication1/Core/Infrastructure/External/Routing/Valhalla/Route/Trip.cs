namespace Core.Infrastructure.External.Routing.Valhalla.Route;
public class Trip
{
    public List<LocationModel> Locations { get; set; } = null!;
    public List<Leg> Legs { get; set; } = null!;
    public Summary Summary { get; set; } = null!;
    public string StatusMessage { get; set; } = null!;
    public int Status { get; set; }
    public string Units { get; set; } = null!;
    public string Language { get; set; } = null!;
}
