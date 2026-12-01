using System.ComponentModel.DataAnnotations;

namespace DreamDwell.ViewModels;

public class TripPlanRequest
{
    [Required] 
    public double FromLat { get; set; }
    
    [Required] 
    public double FromLon { get; set; }
    
    [Required] 
    public double ToLat { get; set; }
    
    [Required] 
    public double ToLon { get; set; }

    public string? Mode { get; set; } = "WALK,TRANSIT";
    public string? Modes { get; set; } = "WALK,TRANSIT";
    public string? Date { get; set; }
    public string? Time { get; set; }
    public bool? ArriveBy { get; set; }
}
