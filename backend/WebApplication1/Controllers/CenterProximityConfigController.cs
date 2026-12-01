using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog;
using DreamDwell.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// Udaljenost do centra grada.
[RequiresSection("center_distance")]
[RequiresAnalysis]
public class CenterProximityConfigController : ControllerBase
{
    private readonly DreamDwellContext _context;

    public CenterProximityConfigController(DreamDwellContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<CenterProximityConfig>> Get()
    {
        try
        {
            var config = await _context.CenterProximityConfig.FindAsync(1);
            if (config == null)
            {
                config = new CenterProximityConfig { Id = 1 };
                _context.CenterProximityConfig.Add(config);
                await _context.SaveChangesAsync();
            }
            return Ok(config);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting center proximity config");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpPut]
    public async Task<ActionResult<CenterProximityConfig>> Put([FromBody] CenterProximityConfig config)
    {
        try
        {
            if (config == null)
                return BadRequest("Config data is required");

            config.Id = 1;
            config.UpdatedAt = DateTime.UtcNow;

            var existing = await _context.CenterProximityConfig.FindAsync(1);
            if (existing == null)
            {
                _context.CenterProximityConfig.Add(config);
            }
            else
            {
                existing.Enabled = config.Enabled;
                existing.Latitude = config.Latitude;
                existing.Longitude = config.Longitude;
                existing.DecayKm = config.DecayKm;
                existing.Weight = Math.Clamp(config.Weight, 0, 1);
                existing.UpdatedAt = config.UpdatedAt;
            }

            await _context.SaveChangesAsync();
            var updated = await _context.CenterProximityConfig.FindAsync(1);
            return Ok(updated);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error updating center proximity config");
            return StatusCode(500, "Internal server error");
        }
    }
}
