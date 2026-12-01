using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.TomTom;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
// ISKLJUČIVO INTERNO — kupčeva shema je namjerno maknuta.
//
// ZAŠTO
// ─────
// `RequiresAnalysis` pribija zahtjev uz plaćenu lokaciju tako što iz tijela
// izvuče `lat`/`lon`. Ovdje koordinate stižu u `List<CoordinateModel> Locations`,
// a `ExtractCoordinates` gleda samo skalarna svojstva prve razine — liste ne
// otvara. Rezultat: `CoversLocation` ne dobije ništa, vrati `true`, i propusnica
// za Ilicu 100 vrijedi za rutu Osijek→Dubrovnik. TomTom se plaća po pozivu, pa
// to nije samo curenje podataka nego i tuđi račun.
//
// Popravljati `ExtractCoordinates` da razumije liste bilo bi krivo rješenje:
// ishodište bi i dalje dolazilo IZ ZAHTJEVA, a napadač ga bira. Kupčev put ide
// kroz `CustomerCommuteController`, koji ishodište čita iz evidencije analize i
// uopće ga ne prima izvana.
[Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
public class RoutingController : ControllerBase
{
    private readonly IRoutingClient _routingClient;
    private readonly ITomTomRoutingClient _tomTomRoutingClient;
    private readonly ILogger<RoutingController> _logger;

    public RoutingController(IRoutingClient routingClient, ITomTomRoutingClient tomTomRoutingClient, ILogger<RoutingController> logger)
    {
        _routingClient = routingClient;
        _tomTomRoutingClient = tomTomRoutingClient;
        _logger = logger;
    }

    [HttpPost("car-route")]
    public async Task<IActionResult> GetCarRoute([FromBody] RouteRequestModel request)
    {
        try
        {
            _logger.LogInformation("Car route request received with {LocationCount} locations", request.Locations?.Count ?? 0);
            
            if (request.Locations == null || request.Locations.Count < 2)
            {
                _logger.LogWarning("Invalid car route request: insufficient locations");
                return BadRequest("At least two locations are required for routing");
            }

            _logger.LogInformation("Calling routing client for car route");
            var route = await _routingClient.RouteAsync(request.Locations, "auto");
            _logger.LogInformation("Car route calculated successfully");
            return Ok(route);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while getting car route");
            return StatusCode(500, "Error while calculating car route");
        }
    }

    [HttpPost("pedestrian-route")]
    public async Task<IActionResult> GetPedestrianRoute([FromBody] RouteRequestModel request)
    {
        try
        {
            _logger.LogInformation("Pedestrian route request received with {LocationCount} locations", request.Locations?.Count ?? 0);
            
            if (request.Locations == null || request.Locations.Count < 2)
            {
                _logger.LogWarning("Invalid pedestrian route request: insufficient locations");
                return BadRequest("At least two locations are required for routing");
            }

            _logger.LogInformation("Calling routing client for pedestrian route");
            var route = await _routingClient.RouteAsync(request.Locations, "pedestrian");
            _logger.LogInformation("Pedestrian route calculated successfully");
            return Ok(route);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while getting pedestrian route");
            return StatusCode(500, "Error while calculating pedestrian route");
        }
    }

    [HttpPost("car-route-tomtom")]
    public async Task<IActionResult> GetTomTomCarRoute([FromBody] TomTomRouteRequestModel request, CancellationToken cancellationToken)
    {
        try
        {
            _logger.LogInformation("TomTom car route request received with {LocationCount} locations", request.Locations?.Count ?? 0);

            if (request.Locations == null || request.Locations.Count < 2)
            {
                _logger.LogWarning("Invalid TomTom car route request: insufficient locations");
                return BadRequest("At least two locations are required for routing");
            }

            if (!DepartureTime.TryParse(request.DepartAt, out var departAt))
            {
                _logger.LogWarning("Neispravan departAt u zahtjevu za TomTom rutu: {DepartAt}", request.DepartAt);
                return BadRequest("departAt mora biti RFC 3339 (npr. 2026-10-02T08:00:00 ili 2026-10-02T06:00:00Z)");
            }

            var route = await _tomTomRoutingClient.CalculateCarRouteAsync(request.Locations, departAt, cancellationToken);
            _logger.LogInformation("TomTom car route calculated successfully");
            return Ok(route);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while getting TomTom car route");
            return StatusCode(500, "Error while calculating TomTom car route");
        }
    }
}

public class RouteRequestModel
{
    public List<CoordinateModel>? Locations { get; set; }
}

public class TomTomRouteRequestModel
{
    public List<CoordinateModel>? Locations { get; set; }

    /// <summary>
    /// STRING, ne <c>DateTimeOffset</c>: vremenu bez zone („08:00 na adresi")
    /// deserijalizator bi dodijelio zonu servera — u UTC kontejneru to je bio
    /// pomak od dva sata. Tumači ga <see cref="DepartureTime.TryParse"/>.
    /// </summary>
    public string? DepartAt { get; set; }
}
