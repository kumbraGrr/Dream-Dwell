using Core.Geo;
using Core.Services.TransformService;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using DreamDwell.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// Izokrone nose i walkability; bez njih kupac vidi ocjene, ali ne i doseg.
[RequiresSection("iso_maps")]
[RequiresAnalysis]
public class ContoursController : ControllerBase
{
    private readonly IIsochroneService _isochroneService;

    public ContoursController(IIsochroneService isochroneService)
    {
        _isochroneService = isochroneService;
    }

    [HttpGet("pedestrian-contours")]
    public async Task<IActionResult> PedestrianContours(double lat, double lon)
    {
        if (lat < -90 || lat > 90 || lon < -180 || lon > 180)
            return BadRequest(new { error = "Coordinates out of range (lat: -90..90, lon: -180..180)" });

        var coordinate = new CoordinateModel(lat, lon);
        var contours = await _isochroneService.GetPedestrianIsochroneContours(coordinate);
        return Ok(ToGeoJson(contours));
    }

    [HttpGet("car-contours")]
    public async Task<IActionResult> CarContours(double lat, double lon)
    {
        if (lat < -90 || lat > 90 || lon < -180 || lon > 180)
            return BadRequest(new { error = "Coordinates out of range (lat: -90..90, lon: -180..180)" });

        var coordinate = new CoordinateModel(lat, lon);
        var contours = await _isochroneService.GetCarIsochroneContours(coordinate);
        return Ok(ToGeoJson(contours));
    }

    /// <summary>
    /// Each feature carries `properties.minutes` so the frontend can map a
    /// contour to its duration without relying on response order. Previously
    /// the response had no properties block, and the frontend hard-coded
    /// `[5, 10, 15, 30][i]` against the response index — that produced
    /// inverted accessibility tables when Valhalla returned shells in
    /// largest-to-smallest order.
    /// </summary>
    private static IEnumerable<object> ToGeoJson(List<IsochroneContourPolygon> contours) =>
        contours.Select(c => new
        {
            type = "Feature",
            properties = new { minutes = c.Minutes },
            geometry = new
            {
                type = "Polygon",
                coordinates = new[]
                {
                    c.Geometry.ExteriorRing.Coordinates.Select(p => new[] { p.X, p.Y }).ToArray()
                }
            }
        });
}
