namespace Core.Infrastructure.External.Routing.Valhalla.Route;
public class Summary
{
    public bool HasTimeRestrictions { get; set; }
    public bool HasToll { get; set; }
    public bool HasHighway { get; set; }
    public bool HasFerry { get; set; }
    public double MinLat { get; set; }
    public double MinLon { get; set; }
    public double MaxLat { get; set; }
    public double MaxLon { get; set; }
    public double Time { get; set; }
    public double Length { get; set; }
    public double Cost { get; set; }
}
