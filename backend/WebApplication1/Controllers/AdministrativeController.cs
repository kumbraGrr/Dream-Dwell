using Core.Infrastructure.Data.Models;
using Core.Services.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NetTopologySuite.Geometries;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class AdministrativeController : ControllerBase
{
    private readonly IAdministrativeBorderService _administrativeBorderService;

    public AdministrativeController(IAdministrativeBorderService administrativeBorderService)
    {
        _administrativeBorderService = administrativeBorderService;
    }

    [HttpGet("get-administrative-border")]
    public async Task<List<AdministrativeBorder>> GetAdministrativeBorder(double lat, double lon)
    {
        var coordinate = new Coordinate(lon, lat);
        return await _administrativeBorderService.FindWhichContainsPoint(coordinate);
    }
}
