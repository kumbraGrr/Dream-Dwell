using Business.Services.Geom;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace DreamDwell.Controllers;

[Route("api/boundary")]
[ApiController]
[Authorize]
public class BoundaryController : ControllerBase
{
    private readonly DreamDwellContext _context;

    public BoundaryController(DreamDwellContext context)
    {
        _context = context;
    }

    [HttpGet("zagreb")]
    public async Task<IActionResult> GetZagrebBoundary()
    {
        var boundary = await _context.ZagrebBoundaries
            .AsNoTracking()
            .Select(b => b.Geom)
            .FirstOrDefaultAsync();

        if (boundary == null)
        {
            return NotFound();
        }

        var transformed = TransformService.TransformHTRS96ToWgs84(boundary);
        var feature = new
        {
            type = "Feature",
            geometry = transformed,
            properties = new { name = "Zagreb" }
        };

        return Ok(feature);
    }
}
