namespace Core.Infrastructure.External.Routing.Valhalla.Route;
public class Leg
{
    public List<Maneuver> Maneuvers { get; set; } = null!;
    public Summary Summary { get; set; } = null!;
    public string Shape { get; set; } = null!;
}
