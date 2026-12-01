using DreamDwell.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace DreamDwell.Controllers;

/// <summary>
/// Precomputed H3 hex scoreovi (tablica hex_scores). Čitanje iz baze — bez scoring logike.
/// </summary>
[ApiController]
[Route("api/hexscore")]
[Authorize]
public class HexScoreController : ControllerBase
{
    private readonly IH3ScoreService _hex;
    private readonly IConfiguration _cfg;

    public HexScoreController(IH3ScoreService hex, IConfiguration cfg)
    {
        _hex = hex;
        _cfg = cfg;
    }

    private int DefaultHexResolution => _cfg.GetValue("ClientScoring:HexResolution", 9);

    /// <summary>Score za koordinatu (klik na karti).</summary>
    [HttpGet("location")]
    public async Task<IActionResult> GetLocation(
        [FromQuery] double lat,
        [FromQuery] double lon,
        [FromQuery] int? resolution = null,
        [FromQuery] string? version = null)
    {
        if (lat < 45.5 || lat > 46.2 || lon < 15.3 || lon > 16.7)
            return BadRequest("Lokacija je izvan pokrivenosti (ZGŽ).");

        var res = resolution ?? DefaultHexResolution;
        var result = await _hex.GetByCoordinatesAsync(lat, lon, res, version);
        if (result == null)
            return NotFound("Nema precomputed podataka za ovu lokaciju. Pokrenite precompute skriptu.");

        return Ok(result);
    }

    /// <summary>
    /// Heatmap hexovi za bounding box (pan/zoom).
    /// rankScope: global (zadano) = NTILE nad svim hexovima verzije;
    /// viewport = NTILE samo nad hexovima u trenutačnom okviru;
    /// city_zagreb = NTILE samo nad hexovima unutar poligona Grada Zagreba (izvan = decile 0, siva).
    /// </summary>
    [HttpGet("heatmap")]
    public async Task<IActionResult> GetHeatmap(
        [FromQuery] double south,
        [FromQuery] double west,
        [FromQuery] double north,
        [FromQuery] double east,
        [FromQuery] int? resolution = null,
        [FromQuery] string? version = null,
        [FromQuery] string? rankScope = null)
    {
        var res = resolution ?? DefaultHexResolution;
        var items = await _hex.GetHeatmapAsync(south, west, north, east, res, version, rankScope);
        return Ok(new { count = items.Count, hexes = items });
    }

    /// <summary>Usporedba više lokacija.</summary>
    /// <param name="preserveOrder">true = isti redoslijed kao u tijelu (za spajanje s oglasima); false = sortirano po scoreu (zadano).</param>
    [HttpPost("compare")]
    public async Task<IActionResult> Compare(
        [FromBody] List<CoordinateRequest>? locations,
        [FromQuery] int? resolution = null,
        [FromQuery] string? version = null,
        [FromQuery] bool preserveOrder = false,
        CancellationToken cancellationToken = default)
    {
        if (locations == null || locations.Count == 0)
            return BadRequest("Pošalji listu koordinata.");

        if (locations.Count > 2000)
            return BadRequest("Maksimalno 2000 lokacija.");

        var res = resolution ?? DefaultHexResolution;
        var batch = await _hex.GetBatchForCompareAsync(
            locations.Select(x => (x.Lat, x.Lon)).ToList(),
            res,
            version,
            cancellationToken);

        var results = new List<HexCompareRow>(locations.Count);
        for (var i = 0; i < locations.Count; i++)
        {
            var loc = locations[i];
            var row = batch[i];
            results.Add(new HexCompareRow(
                Index: i + 1,
                Lat: loc.Lat,
                Lon: loc.Lon,
                Found: row != null,
                Score: row?.TotalScore,
                Pct: row?.PercentileRank,
                Label: row == null
                    ? "Nema podataka"
                    : row.PercentileRank is double pct
                        ? $"Bolje od {pct:F0}% lokacija u ZGŽ"
                        : "Bez postotka",
                Dims: row == null
                    ? null
                    : new HexCompareDims(
                        row.ScoreMobility,
                        row.ScoreAmenities,
                        row.ScoreEducation,
                        row.ScoreHealth,
                        row.ScoreEnvironment,
                        row.ScoreSafety)
            ));
        }

        if (!preserveOrder)
            results = results.OrderByDescending(x => x.Score ?? 0).ToList();

        return Ok(results);
    }

    /// <summary>Top-N po dimenziji.</summary>
    [HttpGet("top")]
    public async Task<IActionResult> GetTop(
        [FromQuery] int n = 20,
        [FromQuery] string dimension = "total",
        [FromQuery] int? resolution = null,
        [FromQuery] string? version = null)
    {
        var res = resolution ?? DefaultHexResolution;
        var items = await _hex.GetTopAsync(n, dimension, res, version);
        return Ok(items);
    }

    /// <summary>Dostupne scoring verzije (iz scoring_metadata).</summary>
    [HttpGet("versions")]
    public async Task<IActionResult> GetVersions()
    {
        var versions = await _hex.GetVersionsAsync();
        return Ok(versions);
    }

    /// <summary>Agregirane statistike.</summary>
    [HttpGet("stats")]
    public async Task<IActionResult> GetStats(
        [FromQuery] int? resolution = null,
        [FromQuery] string? version = null,
        [FromQuery] string? zone = null)
    {
        var res = resolution ?? DefaultHexResolution;
        var stats = await _hex.GetStatsAsync(res, version, zone);
        return Ok(stats);
    }
}

public record HexCompareDims(
    double? Mobility,
    double? Amenities,
    double? Education,
    double? Health,
    double? Environment,
    double? Safety);

public record HexCompareRow(
    int Index,
    double Lat,
    double Lon,
    bool Found,
    double? Score,
    double? Pct,
    string Label,
    HexCompareDims? Dims);
