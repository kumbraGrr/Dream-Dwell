using Core.Infrastructure.Data.Models;
using Core.Services.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NetTopologySuite.Geometries;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class StreetsController : ControllerBase
{
    private readonly IStreetsService _streetService;

    public StreetsController(IStreetsService streetService)
    {
        _streetService = streetService;
    }

    [HttpGet("streets-in-radius")]
    public async Task<IEnumerable<Road>> StreetsInRadius(double lat, double lon)
    {
        var point = new Point(new Coordinate(lon, lat));
        point.SRID = 4326;

        return await _streetService.FindWhichIsWithinPolygon(point);
    }
}
