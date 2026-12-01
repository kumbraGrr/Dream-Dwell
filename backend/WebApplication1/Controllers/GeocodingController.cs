using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using Core.Infrastructure.External.Interface;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace DreamDwell.Controllers;


[Route("api/[controller]")]
[ApiController]
[Authorize]
public class GeocodingController : ControllerBase
{
    private readonly ILogger<GeocodingController> _logger;
    private readonly IGeoCodingClient _geocodingService;
    public GeocodingController(
        ILogger<GeocodingController> logger,
        IGeoCodingClient geocodingService)
    {
        _logger = logger;
        _geocodingService = geocodingService;
    }

    [HttpPost("forward")]
    public async Task<IActionResult> ForwardGeocode([FromBody] string address)
    {
        if (string.IsNullOrWhiteSpace(address))
        {
            // Prazan upit — bez 400; klijent dobije praznu listu kao „nema rezultata”.
            return Ok(Array.Empty<ForwardGeocodeResult>());
        }

        try
        {
            var coordinates = await _geocodingService.ForwardGeocode(new AddressModel()
            {
                City = "Zagreb",
                Country = "Croatia",
                Street = address
            });
            return Ok(coordinates);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while forward geocoding");
            return StatusCode(500);
        }
    }

    [HttpGet("raw-forward")]
    public async Task<IActionResult> RawForwardGeocode([FromQuery] string q, [FromQuery] string format = "json")
    {
        if (string.IsNullOrWhiteSpace(q))
        {
            return Content("[]", "application/json");
        }

        try
        {
            var coordinates = await _geocodingService.RawForwardGeocode(q);
            if (string.IsNullOrEmpty(coordinates))
            {
                return Content("[]", "application/json");
            }
            return Content(coordinates, "application/json");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while forward geocoding");
            return StatusCode(500);
        }
    }

    /// <summary>
    /// Raw reverse geocode — returns the full Nominatim JSON (display_name,
    /// address.city_district, address.suburb, etc.) for a coordinate.
    /// Used by the report generator when the user clicked on the map
    /// (no forward-geocode address details available).
    /// </summary>
    [HttpGet("raw-reverse")]
    public async Task<IActionResult> RawReverseGeocode([FromQuery] double lat, [FromQuery] double lon)
    {
        try
        {
            var json = await _geocodingService.RawReverseGeocode(lat, lon);
            return Content(json ?? "{}", "application/json");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while raw reverse geocoding ({Lat}, {Lon})", lat, lon);
            return Content("{}", "application/json");
        }
    }

    [HttpPost("reverse")]
    public async Task<IActionResult> ReverseGeocode([FromBody] CoordinateModel coordinate)
    {
        try
        {
            var location = await _geocodingService.ReverseGeocode(coordinate);
            return Ok(location);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error while reverse geocoding");
            return StatusCode(500);
        }
    }
}
