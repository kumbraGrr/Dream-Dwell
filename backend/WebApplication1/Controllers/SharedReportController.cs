using System.Text.Json.Serialization;
using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog;

namespace DreamDwell.Controllers;

[Route("api/report")]
[ApiController]
public class SharedReportController : ControllerBase
{
    private readonly DreamDwellContext _context;

    public SharedReportController(DreamDwellContext context)
    {
        _context = context;
    }

    [HttpPost("share")]
    [Authorize]
    public async Task<ActionResult<object>> CreateSharedReport([FromBody] CreateSharedReportRequest request)
    {
        try
        {
            if (request == null)
                return BadRequest("Request data is required");

            var report = new SharedReport
            {
                Id = Guid.NewGuid(),
                LocationLabel = request.LocationLabel ?? "Unknown",
                Latitude = request.Latitude,
                Longitude = request.Longitude,
                ScoreDataJson = request.ScoreDataJson ?? "{}",
                PriceStatsJson = request.PriceStatsJson,
                CreatedAt = DateTime.UtcNow,
                ExpiresAt = DateTime.UtcNow.AddDays(30)
            };

            _context.SharedReports.Add(report);
            await _context.SaveChangesAsync();

            return Ok(new
            {
                id = report.Id,
                url = $"/report/{report.Id}",
                expiresAt = report.ExpiresAt
            });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error creating shared report");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpGet("{id:guid}")]
    [AllowAnonymous]
    public async Task<ActionResult<SharedReport>> GetSharedReport(Guid id)
    {
        try
        {
            var report = await _context.SharedReports.FindAsync(id);
            if (report == null)
                return NotFound("Report not found");

            if (report.ExpiresAt.HasValue && report.ExpiresAt.Value < DateTime.UtcNow)
                return Gone();

            return Ok(report);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting shared report {Id}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    private ObjectResult Gone()
    {
        return StatusCode(410, "This report has expired");
    }
}

public class CreateSharedReportRequest
{
    [JsonPropertyName("locationLabel")]
    public string? LocationLabel { get; set; }

    [JsonPropertyName("latitude")]
    public double Latitude { get; set; }

    [JsonPropertyName("longitude")]
    public double Longitude { get; set; }

    [JsonPropertyName("scoreDataJson")]
    public string? ScoreDataJson { get; set; }

    [JsonPropertyName("priceStatsJson")]
    public string? PriceStatsJson { get; set; }
}
