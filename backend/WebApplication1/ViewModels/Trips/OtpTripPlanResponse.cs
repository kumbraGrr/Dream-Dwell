using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace DreamDwell.ViewModels.Trips;

public class OtpTripPlanResponse
{
    [JsonPropertyName("data")]
    public OtpTripPlanData? Data { get; set; }

    [JsonPropertyName("errors")]
    public List<OtpGraphQlError>? Errors { get; set; }
}

public class OtpTripPlanData
{
    [JsonPropertyName("plan")]
    public OtpTripPlan? Plan { get; set; }
}

public class OtpTripPlan
{
    [JsonPropertyName("itineraries")]
    public List<OtpItinerary> Itineraries { get; set; } = new();
}

public class OtpItinerary
{
    [JsonPropertyName("duration")]
    public double? Duration { get; set; }

    [JsonPropertyName("walkTime")]
    public double? WalkTime { get; set; }

    [JsonPropertyName("legs")]
    public List<OtpLeg> Legs { get; set; } = new();
}

public class OtpLeg
{
    [JsonPropertyName("mode")]
    public string? Mode { get; set; }

    [JsonPropertyName("distance")]
    public double? Distance { get; set; }

    [JsonPropertyName("legGeometry")]
    public OtpLegGeometry? LegGeometry { get; set; }

    [JsonPropertyName("from")]
    public OtpLegPlace? From { get; set; }

    [JsonPropertyName("to")]
    public OtpLegPlace? To { get; set; }

    [JsonPropertyName("route")]
    public OtpRoute? Route { get; set; }

    [JsonPropertyName("trip")]
    public OtpTrip? Trip { get; set; }
}

public class OtpRoute
{
    [JsonPropertyName("shortName")]
    public string? ShortName { get; set; }

    [JsonPropertyName("longName")]
    public string? LongName { get; set; }
}

public class OtpTrip
{
    [JsonPropertyName("tripHeadsign")]
    public string? TripHeadsign { get; set; }
}

public class OtpLegGeometry
{
    [JsonPropertyName("points")]
    public string? Points { get; set; }
}

public class OtpLegPlace
{
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("lat")]
    public double? Lat { get; set; }

    [JsonPropertyName("lon")]
    public double? Lon { get; set; }
}

public class OtpGraphQlError
{
    [JsonPropertyName("message")]
    public string? Message { get; set; }
}
