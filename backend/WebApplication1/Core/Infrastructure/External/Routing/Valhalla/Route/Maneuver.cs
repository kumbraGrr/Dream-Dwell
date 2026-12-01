namespace Core.Infrastructure.External.Routing.Valhalla.Route;
public class Maneuver
{
    public int Type { get; set; }
    public string Instruction { get; set; } = null!;
    public string VerbalSuccinctTransitionInstruction { get; set; } = null!;
    public string VerbalPreTransitionInstruction { get; set; } = null!;
    public string VerbalPostTransitionInstruction { get; set; } = null!;
    public List<string> StreetNames { get; set; } = null!;
    public double Time { get; set; }
    public double Length { get; set; }
    public double Cost { get; set; }
    public int BeginShapeIndex { get; set; }
    public int EndShapeIndex { get; set; }
    public bool VerbalMultiCue { get; set; }
    public string TravelMode { get; set; } = null!;
    public string TravelType { get; set; } = null!;
    public string VerbalTransitionAlertInstruction { get; set; } = null!;
}
