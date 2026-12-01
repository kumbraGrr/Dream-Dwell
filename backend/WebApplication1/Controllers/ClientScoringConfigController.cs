using Dapper;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Npgsql;
using DreamDwell.Configuration;

namespace DreamDwell.Controllers;

/// <summary>
/// Konfiguracija izvora ocjene za SPA (hex vs live API). Zahtijeva JWT.
/// </summary>
[ApiController]
[Route("api/config")]
[Authorize]
public class ClientScoringConfigController : ControllerBase
{
    private readonly IConfiguration _cfg;
    private readonly IOptions<ZoneRankingOptions> _zoneOpts;

    public ClientScoringConfigController(IConfiguration cfg, IOptions<ZoneRankingOptions> zoneOpts)
    {
        _cfg = cfg;
        _zoneOpts = zoneOpts;
    }

    /// <summary>
    /// locationScoreSource: "api" = POST Score/calculate-science, "hex" = GET hexscore/location (precompute),
    /// "hybrid" = SPA: ukupna ocjena i zone iz hex, kategorije i sadržaj iz live API-ja.
    /// </summary>
    [HttpGet("client-scoring")]
    public async Task<IActionResult> GetClientScoring()
    {
        var s = _cfg.GetSection("ClientScoring");
        var src = (s["LocationScoreSource"] ?? "Api").Trim();
        if (!string.Equals(src, "hex", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(src, "api", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(src, "hybrid", StringComparison.OrdinalIgnoreCase))
            src = "api";

        var res = int.TryParse(s["HexResolution"], out var r) ? r : 9;
        var ver = string.IsNullOrWhiteSpace(s["HexScoringVersion"]) ? "1.0" : s["HexScoringVersion"]!.Trim();

        var zon = _zoneOpts.Value;
        var labels = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var kv in zon.ZoneLabels ?? new Dictionary<string, string>())
        {
            if (!string.IsNullOrWhiteSpace(kv.Key))
                labels[kv.Key.Trim()] = kv.Value ?? "";
        }

        foreach (var kv in await TryLoadAdminAreaLabelsAsync(_cfg.GetConnectionString("DreamDwellDatabase")))
            labels[kv.Key] = kv.Value;

        var primaryRules = (zon.PrimaryDetectionOrder ?? new List<PrimaryZoneDetectionRule>())
            .Select(r => new
            {
                areaKey = (r.AreaKey ?? "").Trim(),
                zoneKey = string.IsNullOrWhiteSpace(r.ZoneKey) ? (r.AreaKey ?? "").Trim() : r.ZoneKey!.Trim(),
            })
            .Where(x => x.areaKey.Length > 0)
            .ToList();

        return Ok(new
        {
            locationScoreSource = src.ToLowerInvariant(),
            hexResolution = res,
            hexScoringVersion = ver,
            zoneRanking = new
            {
                primaryDetectionOrder = primaryRules,
                pillOrderByPrimary = zon.PillOrderByPrimary ?? new Dictionary<string, List<string>>(),
                zoneLabels = labels,
                heatmapRankCityAreaKey = string.IsNullOrWhiteSpace(zon.HeatmapRankCityAreaKey)
                    ? "city_zagreb"
                    : zon.HeatmapRankCityAreaKey.Trim(),
            },
        });
    }

    private static async Task<Dictionary<string, string>> TryLoadAdminAreaLabelsAsync(string? connStr)
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(connStr)) return d;
        try
        {
            await using var conn = new NpgsqlConnection(connStr);
            await conn.OpenAsync();
            var rows = await conn.QueryAsync<(string areaKey, string? label)>(
                """
                SELECT area_key::text, label::text
                FROM "Admin_areas"
                WHERE area_key IS NOT NULL
                """);
            foreach (var (areaKey, label) in rows)
            {
                var k = (areaKey ?? "").Trim();
                if (k.Length == 0 || string.IsNullOrWhiteSpace(label)) continue;
                d[k] = label.Trim();
            }
        }
        catch
        {
            /* nema stupca label ili tablica — ignoriraj */
        }

        return d;
    }
}
