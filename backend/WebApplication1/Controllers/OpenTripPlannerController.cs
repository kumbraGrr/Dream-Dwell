using DreamDwell.ViewModels;
using DreamDwell.ViewModels.Trips;
using Infrastructure.External.OpenTripPlanner;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Linq;
using System.Text.Json;
using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;

namespace DreamDwell.Controllers;

[Route("api/otp2")]
[ApiController]
// OTP nosi dvije sekcije: javni prijevoz i put do posla. Ključevi se predaju
// JEDNOM atributu jer je semantika ILI — kupac koji je platio javni prijevoz ne
// smije ga izgubiti zato što mu je ugašen `commute_jobs`.
// Isti slučaj s FallbackPolicy kao WmsZagreb: nema [Authorize] na klasi.
[RequiresSection("public_transport", "commute_jobs")]
[RequiresAnalysis]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// Obujam, ne pravo. Ishodište je već pribijeno uz plaćenu adresu
// (`RequiresAnalysis` čita `fromLat`/`fromLon`), pa ovaj endpoint ni bez
// ograničenja nije mogao postati planer za cijeli grad — ali je mogao biti
// zvan bez kraja iz jedne adrese. Politika je ZASEBNA od odredišta; razlog je
// u `CustomerRateLimit.TripPlanPolicyName`.
[EnableRateLimiting(CustomerRateLimit.TripPlanPolicyName)]
public class OpenTripPlannerController : ControllerBase
{
    private readonly IOtp2Client _client;

    public OpenTripPlannerController(IOtp2Client client)
    {
        _client = client;
    }

    [HttpPost("trip-plan")]
    public async Task<ActionResult<OtpTripPlanResponse>> TripPlan([FromBody] TripPlanRequest request, CancellationToken ct)
    {
        if (!ModelState.IsValid)
            return BadRequest(ModelState);

        var query = @"
query TripPlan($fromLat: Float!, $fromLon: Float!, $toLat: Float!, $toLon: Float!, $date: String, $time: String, $arriveBy: Boolean) {
  plan(
    from: { lat: $fromLat, lon: $fromLon }
    to: { lat: $toLat, lon: $toLon }
    transportModes: [#{modesPlaceholder}]
    date: $date
    time: $time
    arriveBy: $arriveBy
  ) {
    itineraries {
      duration
      walkTime
      legs {
        mode
        distance
        legGeometry { points }
        from { name lat lon }
        to { name lat lon }
        route { shortName longName }
        trip { tripHeadsign }
      }
    }
  }
}";

        // Whitelist of valid OTP2 transport modes to prevent GraphQL injection
        var validModes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "WALK", "TRANSIT", "BUS", "TRAM", "RAIL", "SUBWAY", "FERRY",
            "CABLE_CAR", "GONDOLA", "FUNICULAR", "BICYCLE", "CAR", "SCOOTER",
            "FLEX", "AIRPLANE"
        };

        var modesValue = request.Modes ?? request.Mode ?? "WALK,TRANSIT";
        var modeTokens = modesValue
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(m => m.ToUpperInvariant())
            .Where(m => validModes.Contains(m))
            .ToArray();

        if (modeTokens.Length == 0)
            return BadRequest("No valid transport modes specified.");

        var modesInline = string.Join(", ", modeTokens.Select(m => $"{{ mode: {m} }}"));
        query = query.Replace("#{modesPlaceholder}", modesInline);

        var variables = new
        {
            fromLat = request.FromLat,
            fromLon = request.FromLon,
            toLat = request.ToLat,
            toLon = request.ToLon,
            date = request.Date,
            time = request.Time,
            arriveBy = request.ArriveBy
        };

        var json = await _client.ExecuteAsync(query, variables, ct);

		// Deserialize into a typed DTO so frontend can work with a stable contract
		var options = new JsonSerializerOptions
		{
			PropertyNameCaseInsensitive = true
		};
		OtpTripPlanResponse? result;
		try
		{
			result = JsonSerializer.Deserialize<OtpTripPlanResponse>(json, options);
		}
		catch (JsonException)
		{
			return StatusCode(502, new { error = "Invalid response from routing service" });
		}
		return Ok(result);
    }
}