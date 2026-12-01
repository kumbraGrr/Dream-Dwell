using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog;

namespace DreamDwell.Controllers;

public class SaveListingLinkRequest
{
    public string Url { get; set; } = string.Empty;
    public string? Title { get; set; }
    public string? Source { get; set; }
}

[Route("api/[controller]")]
[ApiController]
public class SavedListingLinkController : ControllerBase
{
    private readonly DreamDwellContext _context;

    public SavedListingLinkController(DreamDwellContext context)
    {
        _context = context;
    }

    private async Task<int?> FindMarketPriceIdByNormalizedUrlAsync(string normalized, CancellationToken ct = default)
    {
        var rows = await _context.MarketPrices
            .AsNoTracking()
            .Where(p => p.SourceUrl != null && p.SourceUrl != "")
            .Select(p => new { p.Id, p.SourceUrl })
            .ToListAsync(ct);
        foreach (var r in rows)
        {
            if (string.Equals(NormalizeListingUrl(r.SourceUrl!), normalized, StringComparison.Ordinal))
                return r.Id;
        }
        return null;
    }

    private static string NormalizeListingUrl(string url)
    {
        if (string.IsNullOrWhiteSpace(url))
            return string.Empty;
        var trimmed = url.Trim();
        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
            return trimmed;
        var b = new UriBuilder(uri) { Fragment = string.Empty };
        var path = b.Path.TrimEnd('/');
        if (path.Length == 0) path = "/";
        b.Path = path;
        return b.Uri.AbsoluteUri;
    }

    /// <summary>
    /// Svi spremljeni linkovi (za filtriranje liste pri uvozu).
    /// </summary>
    [HttpGet]
    [Authorize]
    public async Task<ActionResult<List<SavedListingLink>>> GetAll()
    {
        try
        {
            var rows = await _context.SavedListingLinks
                .AsNoTracking()
                .OrderByDescending(x => x.CreatedAt)
                .ToListAsync();
            return Ok(rows);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting saved listing links");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Sprema samo URL (npr. Njuškalo oglas) bez MarketPrices polja.
    /// </summary>
    [HttpPost]
    [Authorize]
    public async Task<ActionResult<SavedListingLink>> Create([FromBody] SaveListingLinkRequest body)
    {
        try
        {
            if (body == null || string.IsNullOrWhiteSpace(body.Url))
                return BadRequest("Url je obavezan.");

            var normalized = NormalizeListingUrl(body.Url);
            if (string.IsNullOrEmpty(normalized))
                return BadRequest("Neispravan URL.");

            var mpDup = await FindMarketPriceIdByNormalizedUrlAsync(normalized);
            if (mpDup.HasValue)
                return Conflict(new ExistsByUrlResponse { Exists = true, Id = mpDup });

            var savedRows = await _context.SavedListingLinks
                .AsNoTracking()
                .Select(x => new { x.Id, x.Url })
                .ToListAsync();
            foreach (var s in savedRows)
            {
                if (string.Equals(NormalizeListingUrl(s.Url), normalized, StringComparison.Ordinal))
                    return Conflict(new ExistsByUrlResponse { Exists = true, SavedLinkId = s.Id });
            }

            var row = new SavedListingLink
            {
                Url = normalized,
                Title = string.IsNullOrWhiteSpace(body.Title) ? null : body.Title.Trim(),
                Source = string.IsNullOrWhiteSpace(body.Source) ? "njuskalo" : body.Source.Trim(),
                CreatedAt = DateTime.UtcNow,
            };

            _context.SavedListingLinks.Add(row);
            await _context.SaveChangesAsync();

            return StatusCode(StatusCodes.Status201Created, row);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error saving listing link");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpDelete("{id:int}")]
    [Authorize]
    public async Task<ActionResult> Delete(int id)
    {
        try
        {
            var row = await _context.SavedListingLinks.FindAsync(id);
            if (row == null)
                return NotFound();
            _context.SavedListingLinks.Remove(row);
            await _context.SaveChangesAsync();
            return NoContent();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error deleting saved listing link {Id}", id);
            return StatusCode(500, "Internal server error");
        }
    }
}
