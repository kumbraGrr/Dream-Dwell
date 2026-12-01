using System.Data;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Core.Infrastructure.Data.Models;
using Dapper;
using DreamDwell.Configuration;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Npgsql;
using Serilog;
using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;

namespace DreamDwell.Controllers;

public class SettlementMarketStatsDto
{
    public long SettlementId { get; set; }
    public string SettlementName { get; set; } = "";
    public int ListingCount { get; set; }
    public decimal? AvgPriceEur { get; set; }
    public decimal? AvgPricePerM2 { get; set; }
    public decimal? MinPriceEur { get; set; }
    public decimal? MaxPriceEur { get; set; }

    /// <summary>
    /// Median €/m². Preferred over <see cref="AvgPricePerM2"/> for anything a
    /// client reads: a handful of penthouses drags the mean well above what a
    /// typical unit in the area actually lists for.
    /// </summary>
    public decimal? MedianPricePerM2 { get; set; }

    /// <summary>25th percentile €/m² — lower bound of the typical range.</summary>
    public decimal? P25PricePerM2 { get; set; }

    /// <summary>75th percentile €/m² — upper bound of the typical range.</summary>
    public decimal? P75PricePerM2 { get; set; }

    /// <summary>
    /// Oldest listing date in the sample — the "from" of the period.
    ///
    /// DateTime, not DateOnly: "MarketPrices"."ListingDate" is a `timestamp`
    /// in the database, so Npgsql hands back a DateTime and Dapper throws
    /// `Invalid cast from 'System.DateTime' to 'System.DateOnly'` on the whole
    /// row. Check the actual column type before picking the CLR type — the
    /// EF entity declaring DateOnly does not make the column a date.
    /// </summary>
    public DateTime? FirstListingDate { get; set; }

    /// <summary>Newest listing date in the sample — the "to" of the period.</summary>
    public DateTime? LastListingDate { get; set; }
}

public class OpcinaMarketStatsDto
{
    public int OpcinaId { get; set; }
    public string? ZaLabele { get; set; }
    public string? JmsIme { get; set; }
    public string? Naziv { get; set; }
    public int ListingCount { get; set; }
    public decimal? AvgPriceEur { get; set; }
    public decimal? AvgPricePerM2 { get; set; }
    public decimal? MinPriceEur { get; set; }
    public decimal? MaxPriceEur { get; set; }

    /// <summary>Median €/m² — this is what the report quotes, not the mean.</summary>
    public decimal? MedianPricePerM2 { get; set; }
    public decimal? P25PricePerM2 { get; set; }
    public decimal? P75PricePerM2 { get; set; }
    /// <summary>DateTime, not DateOnly — the column is a `timestamp`. See SettlementMarketStatsDto.</summary>
    public DateTime? FirstListingDate { get; set; }
    public DateTime? LastListingDate { get; set; }
}

/// <summary>
/// Whole-dataset aggregate — the widest fallback for the report's price
/// section when neither the settlement nor the district/općina has a usable
/// sample. Deliberately area-agnostic so it works for any city's dataset.
/// </summary>
public class OverallMarketStatsDto
{
    public int ListingCount { get; set; }
    public decimal? AvgPricePerM2 { get; set; }
    public decimal? MedianPricePerM2 { get; set; }
    public decimal? P25PricePerM2 { get; set; }
    public decimal? P75PricePerM2 { get; set; }
    /// <summary>DateTime, not DateOnly — the column is a `timestamp`. See SettlementMarketStatsDto.</summary>
    public DateTime? FirstListingDate { get; set; }
    public DateTime? LastListingDate { get; set; }
}

/// <summary>
/// One step of the report's market-price fallback chain, from the
/// `MarketPriceLevels` table.
///
/// Order, threshold, label and on/off are configuration because they are
/// policy that varies per city — see
/// Commands/add-marketprice-levels-config.sql.
/// </summary>
public class MarketPriceLevelDto
{
    /// <summary>settlement · district · overall — maps to an aggregation endpoint.</summary>
    public string LevelKey { get; set; } = "";
    public int SortOrder { get; set; }
    /// <summary>Printed next to the figure so the reader knows what area it describes.</summary>
    public string DisplayLabel { get; set; } = "";
    /// <summary>Below this many listings the level is skipped.</summary>
    public int MinListings { get; set; }

    public bool IsEnabled { get; set; } = true;
    public string? Notes { get; set; }

    /// <summary>
    /// Geocode precisions countable AT THIS LEVEL. Precision marks the finest
    /// area a listing can honestly be attributed to — a 'district' centroid is
    /// valid for a district median and invalid for a settlement one.
    /// </summary>
    public string[] AllowedPrecisions { get; set; } = Array.Empty<string>();
}

/// <summary>Payload for saving the whole chain at once.</summary>
public class MarketPriceLevelSaveDto
{
    public string LevelKey { get; set; } = "";
    public int SortOrder { get; set; }
    public string DisplayLabel { get; set; } = "";
    public int MinListings { get; set; }
    public string[] AllowedPrecisions { get; set; } = Array.Empty<string>();
    public bool IsEnabled { get; set; }
    public string? Notes { get; set; }
}

/// <summary>
/// How many listings carry each geocode precision.
///
/// Shown in Manager next to the level editor: changing AllowedPrecisions
/// without seeing these numbers is editing blind. A precision holding 60 % of
/// the dataset is a very different decision from one holding 12 rows.
/// </summary>
public class GeocodePrecisionCountDto
{
    public string GeocodePrecision { get; set; } = "";
    public int ListingCount { get; set; }
}

public class HexOpcinaCrossRequest
{
    public List<int>? ListingIds { get; set; }
}

public class HexOpcinaCrossRowDto
{
    public int ListingId { get; set; }
    public bool FoundHex { get; set; }
    public string? H3Index { get; set; }
    public double? TotalScore { get; set; }
    public bool FoundOpcina { get; set; }
    public int? OpcinaId { get; set; }
    public string? OpcinaNaziv { get; set; }
}

public class HexOpcinaCrossCountsDto
{
    public int WithHex { get; set; }
    public int WithOpcina { get; set; }
    public int WithBoth { get; set; }
    public int NoHex { get; set; }
    public int NoOpcina { get; set; }
}

public class OpcinaMiniSummaryDto
{
    public int? OpcinaId { get; set; }
    public string? OpcinaNaziv { get; set; }
    public int Count { get; set; }
    public decimal? AvgPriceEur { get; set; }
    public decimal? AvgPricePerM2 { get; set; }
}

public class HexOpcinaCrossResponseDto
{
    public int Resolution { get; set; }
    public string ScoringVersion { get; set; } = "";
    public string ScoringVersionSource { get; set; } = "";
    /// <summary>cell_boundary_st_contains | h3_latlng_to_cell | h3_lat_lng_to_cell — način spajanja na hex_scores.</summary>
    public string HexLookupMode { get; set; } = "cell_boundary_st_contains";
    public int UsedCount { get; set; }
    public List<HexOpcinaCrossRowDto> Rows { get; set; } = new();
    public HexOpcinaCrossCountsDto Counts { get; set; } = new();
    public List<OpcinaMiniSummaryDto> OpcinaSummary { get; set; } = new();
}

public class ExistsByUrlResponse
{
    public bool Exists { get; set; }
    /// <summary>MarketPrices.Id ako je link već u tržišnim cijenama.</summary>
    public int? Id { get; set; }
    /// <summary>SavedListingLinks.Id ako je link već samo u spremljenim linkovima.</summary>
    public int? SavedLinkId { get; set; }
}

/// <summary>
/// Market price data — scraped listings plus spatial aggregations.
///
/// AUTHENTICATION: the whole controller requires a token. It previously
/// carried ten <c>[AllowAnonymous]</c> endpoints, including a bare
/// <c>GET /api/MarketPrice</c> that returned every scraped listing with its
/// <c>SourceUrl</c> — the complete commercial dataset, downloadable by anyone
/// who knew the URL. The aggregates were equally open, exposing the price
/// picture per city district.
///
/// Nothing public depends on these endpoints:
///   • the shared report page (/report/{id}) reads a stored snapshot and calls
///     no other API — prices are baked in at share time by the authenticated
///     app (Details.js → resolveMarketContext);
///   • the Manager price map already sends a Bearer token.
///
/// Do not reintroduce <c>[AllowAnonymous]</c> here. If a public price widget is
/// ever needed, add a separate, deliberately-scoped read endpoint rather than
/// opening these.
/// </summary>
[Route("api/[controller]")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// Cijene su najosjetljiviji dio ponude — brava mora biti na razini kontrolera,
// ne pojedine akcije, da nova akcija ne procuri po zaboravu.
[RequiresSection("market_prices")]
[RequiresAnalysis]
// Ovi endpointi primaju NAZIVE područja, ne koordinate, pa im propusnica ne
// može pribiti plaćenu lokaciju. Rate limit ovdje ograničava obujam preuzimanja
// s jedne propusnice (cijela tablica po naseljima u nekoliko poziva).
[EnableRateLimiting(CustomerRateLimit.DataReadsPolicyName)]
public class MarketPriceController : ControllerBase
{
    /// <summary>
    /// Raised timeout for the remaining genuinely spatial query (hex-opcina-cross).
    ///
    /// The per-area aggregations no longer need it: they join on the
    /// denormalised SettlementId/OpcinaId columns instead of recomputing
    /// ST_Within for every listing × polygon pair on each request. Once
    /// hex-opcina-cross is migrated too, bring this back down — a 120 s budget
    /// hides the next regression of this kind instead of surfacing it.
    /// </summary>
    private const int HeavySpatialQueryCommandTimeoutSeconds = 120;

    private readonly DreamDwellContext _context;
    private readonly SettlementsSpatialOptions _settlementsOptions;
    private readonly AdminOpcineSpatialOptions _opcinaOptions;
    private readonly IConfiguration _configuration;

    public MarketPriceController(
        DreamDwellContext context,
        IOptions<SettlementsSpatialOptions> settlementsOptions,
        IOptions<AdminOpcineSpatialOptions> opcinaOptions,
        IConfiguration configuration)
    {
        _context = context;
        _settlementsOptions = settlementsOptions.Value;
        _opcinaOptions = opcinaOptions.Value;
        _configuration = configuration;
    }

    /// <summary>
    /// Only listings whose coordinate is trustworthy may enter per-AREA
    /// statistics (settlement / općina). A district or city centroid stands in
    /// for an unknown address — counting those as real placements is what piled
    /// 59.6 % of the dataset into Gornji grad - Medveščak and made every
    /// district median wrong.
    ///
    /// NULL is NOT reliable. Treating it as such would mean any future insert
    /// that forgets to set precision silently re-creates the original bug; the
    /// database also defaults the column to 'unknown' as a second line of
    /// defence.
    ///
    /// 'unknown' is deliberately excluded too. The legacy rows cannot be
    /// rescued — their addresses are gone — so they contribute to the city-wide
    /// figure only (see GetStatsOverall, which intentionally does NOT filter on
    /// precision). Area aggregates repopulate on their own as freshly scraped
    /// rows arrive with 'exact' or 'street'.
    /// </summary>
    /// <summary>Every precision value the schema allows. Used to validate input.</summary>
    private static readonly string[] AllPrecisions =
        { "exact", "street", "district", "city", "unknown" };

    /// <summary>
    /// SQL predicate limiting an aggregation to the precisions a level accepts.
    ///
    /// Values are whitelisted against <see cref="AllPrecisions"/> and inlined,
    /// never concatenated from raw input — the caller supplies them in a query
    /// string. An empty or fully-invalid list yields `false`, i.e. no rows,
    /// rather than silently widening to everything.
    /// </summary>
    private static string PrecisionFilterSql(string? csv, string alias = "mp")
    {
        var requested = (csv ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(v => v.ToLowerInvariant())
            .Where(v => AllPrecisions.Contains(v))
            .Distinct()
            .ToList();

        // No usable input → fall back to the strictest sensible set rather than
        // to "everything". Widening by accident is how a district median ends up
        // built from listings that are not in it.
        if (requested.Count == 0) requested = new List<string> { "exact", "street" };

        var list = string.Join(", ", requested.Select(v => $"'{v}'"));
        return $@"({alias}.""GeocodePrecision"" IN ({list}))";
    }

    /// <summary>
    /// The Manager price map (`/geojson` endpoints) must NOT apply
    /// <see cref="PrecisionFilterSql"/>.
    ///
    /// It is a data-inspection tool: its job is to show what the table actually
    /// contains, including the rows whose placement we do not trust. Applying
    /// the report's strictness there made every općina disappear from the map,
    /// because right now every existing row is unknown/city/district.
    ///
    /// Instead the map gets BOTH counts — total and reliable — so the operator
    /// can see the gap at a glance. That contrast is exactly what would have
    /// made the "59.6 % in Gornji grad" problem obvious months ago.
    /// </summary>
    private const string ReliableCountSql =
        @"COUNT(*) FILTER (WHERE mp.""GeocodePrecision"" IN ('exact','street'))::int AS ""ReliableListingCount""";

    private static bool IsSafePgIdentifier(string name) =>
        !string.IsNullOrWhiteSpace(name)
        && name.Length <= 63
        && Regex.IsMatch(name, @"^[a-zA-Z_][a-zA-Z0-9_]*$", RegexOptions.CultureInvariant);

    /// <summary>
    /// Geometrija naselja u EPSG:3765 za ST_Within s točkom oglasa (istu projekciju koristi i DGU).
    /// </summary>
    private static string SqlSettlementGeomHtrs96(string tableAlias, string quotedGeomColumn) =>
        $"""
CASE
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) = 4326 THEN ST_Transform({tableAlias}.{quotedGeomColumn}, 3765)
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) = 3765 THEN {tableAlias}.{quotedGeomColumn}
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) > 0 THEN ST_Transform({tableAlias}.{quotedGeomColumn}, 3765)
  ELSE ST_SetSRID({tableAlias}.{quotedGeomColumn}, 3765)
END
""";

    /// <summary>
    /// Geometrija u EPSG:4326 za ST_AsGeoJSON — bez duplog 4326→3765→4326 (mogući pad PROJ-a na produkciji).
    /// </summary>
    private static string SqlSettlementGeomWgs84(string tableAlias, string quotedGeomColumn) =>
        $"""
CASE
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) = 4326 THEN {tableAlias}.{quotedGeomColumn}
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) = 3765 THEN ST_Transform({tableAlias}.{quotedGeomColumn}, 4326)
  WHEN COALESCE(ST_SRID({tableAlias}.{quotedGeomColumn}), 0) > 0 THEN ST_Transform({tableAlias}.{quotedGeomColumn}, 4326)
  ELSE ST_Transform(ST_SetSRID({tableAlias}.{quotedGeomColumn}, 3765), 4326)
END
""";

    /// <summary>
    /// Agregacija tržišnih cijena po naselju: točka oglasa (WGS84) unutar poligona naselja (HTRS96/TM, 3765).
    /// </summary>
    [HttpGet("stats-by-settlement")]
    public async Task<ActionResult<List<SettlementMarketStatsDto>>> GetStatsBySettlement(
        [FromQuery] string? propertyType = null,
        // Comma-separated geocode precisions this level accepts (MarketPriceLevels).
        // Whitelisted in PrecisionFilterSql; unknown values are dropped.
        [FromQuery] string? precisions = null,
        CancellationToken cancellationToken = default)
    {
        var o = _settlementsOptions;
        if (!IsSafePgIdentifier(o.TableName)
            || !IsSafePgIdentifier(o.IdColumn)
            || !IsSafePgIdentifier(o.NameColumn)
            || !IsSafePgIdentifier(o.GeomColumn))
        {
            return BadRequest("Neispravna SettlementsSpatial konfiguracija (TableName / stupci).");
        }

        var qt = QuotePgIdent(o.TableName);
        var qId = QuotePgIdent(o.IdColumn);
        var qName = QuotePgIdent(o.NameColumn);
        var qGeom = QuotePgIdent(o.GeomColumn);

        // CTE: filtrirani oglasi; join ide preko denormaliziranog SettlementId,
        // ne preko prostornog sadržavanja — vidi Commands/add-marketprice-spatial-and-provenance.sql.
        var sql = $"""
            WITH mp AS (
              SELECT
                mp."Id",
                mp."PriceEur",
                mp."PricePerM2",
                mp."ListingDate",
                mp."SettlementId"
              FROM "MarketPrices" mp
              WHERE (@PropertyType IS NULL OR mp."PropertyType" = @PropertyType)
                AND mp."SettlementId" IS NOT NULL
                AND {PrecisionFilterSql(precisions)}
            )
            SELECT
              s.{qId} AS "SettlementId",
              s.{qName} AS "SettlementName",
              COUNT(mp."Id")::int AS "ListingCount",
              ROUND(AVG(mp."PriceEur")::numeric, 2) AS "AvgPriceEur",
              ROUND(AVG(mp."PricePerM2")::numeric, 2) AS "AvgPricePerM2",
              -- Median + quartiles: the report quotes these, not the mean.
              ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "MedianPricePerM2",
              ROUND(PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "P25PricePerM2",
              ROUND(PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "P75PricePerM2",
              MIN(mp."ListingDate") AS "FirstListingDate",
              MAX(mp."ListingDate") AS "LastListingDate",
              MIN(mp."PriceEur") AS "MinPriceEur",
              MAX(mp."PriceEur") AS "MaxPriceEur"
            FROM mp
            -- Report statistics: only areas that actually have listings.
            -- FK equi-join; containment was computed once by trg_marketprice_areas.
            INNER JOIN public.{qt} s ON s.{qId} = mp."SettlementId"
            GROUP BY s.{qId}, s.{qName}
            HAVING COUNT(mp."Id") > 0
            ORDER BY s.{qName}
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<SettlementMarketStatsDto>(
                new CommandDefinition(
                    sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                    cancellationToken: cancellationToken))).ToList();

            return Ok(rows);
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex, "Settlements tablica nije pronađena — provjerite SettlementsSpatial:TableName");
            return NotFound("Tablica naselja nije pronađena. Provjerite appsettings (SettlementsSpatial) i PostGIS.");
        }
        catch (Exception ex)
        {
            Log.Error(ex, "stats-by-settlement");
            return StatusCode(500, "Greška pri agregaciji po naseljima");
        }
    }

    /// <summary>
    /// GeoJSON poligoni naselja s agregatima (WGS84) za prikaz na karti.
    /// </summary>
    [HttpGet("stats-by-settlement/geojson")]
    public async Task<IActionResult> GetStatsBySettlementGeoJson(
        [FromQuery] string? propertyType = null,
        CancellationToken cancellationToken = default)
    {
        var o = _settlementsOptions;
        if (!IsSafePgIdentifier(o.TableName)
            || !IsSafePgIdentifier(o.IdColumn)
            || !IsSafePgIdentifier(o.NameColumn)
            || !IsSafePgIdentifier(o.GeomColumn))
        {
            return BadRequest("Neispravna SettlementsSpatial konfiguracija (TableName / stupci).");
        }

        var qt = QuotePgIdent(o.TableName);
        var qId = QuotePgIdent(o.IdColumn);
        var qName = QuotePgIdent(o.NameColumn);
        var qGeom = QuotePgIdent(o.GeomColumn);
        var settlementGeomWgs84 = SqlSettlementGeomWgs84("s", qGeom);

        // LEFT JOIN so all settlements appear on the map regardless of whether
        // they have price listings. Settlements without data show as neutral grey;
        // those with data are coloured by avgPricePerM2 choropleth.
        var sql = $"""
            WITH mp AS (
              SELECT
                mp."Id",
                mp."PriceEur",
                mp."PricePerM2",
                mp."SettlementId",
                -- Projected because the outer SELECT counts over it
                -- (ReliableCountSql). In the outer query `mp` is THIS CTE, not
                -- the table, so anything it references must be listed here.
                mp."GeocodePrecision"
              FROM "MarketPrices" mp
              WHERE (@PropertyType IS NULL OR mp."PropertyType" = @PropertyType)
                AND mp."SettlementId" IS NOT NULL
                -- NO precision filter here on purpose: this feeds the Manager
                -- price map, which must show the data as it really is.
            )
            SELECT
              s.{qId}::text AS "SettlementIdText",
              s.{qName} AS "SettlementName",
              COUNT(mp."Id")::int AS "ListingCount",
              {ReliableCountSql},
              ROUND(AVG(mp."PriceEur")::numeric, 2) AS "AvgPriceEur",
              ROUND(AVG(mp."PricePerM2")::numeric, 2) AS "AvgPricePerM2",
              MIN(mp."PriceEur") AS "MinPriceEur",
              MAX(mp."PriceEur") AS "MaxPriceEur",
              ST_AsGeoJSON({settlementGeomWgs84})::text AS "GeomGeoJson"
            FROM public.{qt} s
            -- FK equi-join; LEFT so settlements without listings still render grey.
            LEFT JOIN mp ON mp."SettlementId" = s.{qId}
            GROUP BY s.{qId}, s.{qName}, s.{qGeom}
            ORDER BY s.{qName}
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<SettlementGeoSqlRow>(
                new CommandDefinition(
                    sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                    cancellationToken: cancellationToken))).ToList();

            var features = new JsonArray();
            foreach (var r in rows)
            {
                if (string.IsNullOrWhiteSpace(r.GeomGeoJson))
                    continue;
                JsonNode? geomNode;
                try
                {
                    geomNode = JsonNode.Parse(r.GeomGeoJson);
                }
                catch
                {
                    continue;
                }

                var props = new JsonObject
                {
                    ["settlementId"] = r.SettlementIdText ?? "",
                    ["settlementName"] = r.SettlementName ?? "",
                    ["listingCount"] = r.ListingCount,
                    ["reliableListingCount"] = r.ReliableListingCount,
                    ["avgPriceEur"] = r.AvgPriceEur,
                    ["avgPricePerM2"] = r.AvgPricePerM2,
                    ["minPriceEur"] = r.MinPriceEur,
                    ["maxPriceEur"] = r.MaxPriceEur,
                };

                features.Add(new JsonObject
                {
                    ["type"] = "Feature",
                    ["geometry"] = geomNode,
                    ["properties"] = props,
                });
            }

            var root = new JsonObject
            {
                ["type"] = "FeatureCollection",
                ["features"] = features,
            };
            return Content(root.ToJsonString(), "application/json");
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex, "Settlements tablica nije pronađena — provjerite SettlementsSpatial:TableName");
            return NotFound("Tablica naselja nije pronađena. Provjerite appsettings (SettlementsSpatial) i PostGIS.");
        }
        catch (Exception ex)
        {
            Log.Error(ex, "stats-by-settlement/geojson");
            return StatusCode(500, "Greška pri GeoJSON naseljima");
        }
    }

    /// <summary>
    /// Agregacija tržišnih cijena po općini (Admin_opcine + MarketPrices).
    /// </summary>
    [HttpGet("stats-by-opcina")]
    public async Task<ActionResult<List<OpcinaMarketStatsDto>>> GetStatsByOpcina(
        [FromQuery] string? propertyType = null,
        // Comma-separated geocode precisions this level accepts (MarketPriceLevels).
        // Whitelisted in PrecisionFilterSql; unknown values are dropped.
        [FromQuery] string? precisions = null,
        CancellationToken cancellationToken = default)
    {
        var o = _opcinaOptions;
        if (!IsSafePgIdentifier(o.TableName)
            || !IsSafePgIdentifier(o.IdColumn)
            || !IsSafePgIdentifier(o.NameColumn)
            || !IsSafePgIdentifier(o.GeomColumn)
            || !IsSafePgIdentifier(o.ZaLabeleColumn)
            || !IsSafePgIdentifier(o.JmsImeColumn))
        {
            return BadRequest("Neispravna AdminOpcineSpatial konfiguracija (TableName / stupci).");
        }

        var qt = QuotePgIdent(o.TableName);
        var qId = QuotePgIdent(o.IdColumn);
        var qZa = QuotePgIdent(o.ZaLabeleColumn);
        var qJms = QuotePgIdent(o.JmsImeColumn);
        var qName = QuotePgIdent(o.NameColumn);
        var qGeom = QuotePgIdent(o.GeomColumn);

        var sql = $"""
            WITH mp AS (
              SELECT
                mp."Id",
                mp."PriceEur",
                mp."PricePerM2",
                mp."ListingDate",
                mp."OpcinaId"
              FROM "MarketPrices" mp
              WHERE (@PropertyType IS NULL OR mp."PropertyType" = @PropertyType)
                AND mp."OpcinaId" IS NOT NULL
                AND {PrecisionFilterSql(precisions)}
            )
            SELECT
              s.{qId}::int AS "OpcinaId",
              s.{qZa} AS "ZaLabele",
              s.{qJms} AS "JmsIme",
              s.{qName} AS "Naziv",
              COUNT(mp."Id")::int AS "ListingCount",
              ROUND(AVG(mp."PriceEur")::numeric, 2) AS "AvgPriceEur",
              ROUND(AVG(mp."PricePerM2")::numeric, 2) AS "AvgPricePerM2",
              -- Median + quartiles: the report quotes these, the mean is kept
              -- only for backwards compatibility with the price map viewer.
              ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "MedianPricePerM2",
              ROUND(PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "P25PricePerM2",
              ROUND(PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY mp."PricePerM2")::numeric, 2) AS "P75PricePerM2",
              MIN(mp."ListingDate") AS "FirstListingDate",
              MAX(mp."ListingDate") AS "LastListingDate",
              MIN(mp."PriceEur") AS "MinPriceEur",
              MAX(mp."PriceEur") AS "MaxPriceEur"
            FROM mp
            -- Report statistics: only areas that actually have listings.
            -- FK equi-join; containment was computed once by trg_marketprice_areas.
            INNER JOIN public.{qt} s ON s.{qId} = mp."OpcinaId"
            GROUP BY s.{qId}, s.{qZa}, s.{qJms}, s.{qName}
            HAVING COUNT(mp."Id") > 0
            ORDER BY s.{qName}
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<OpcinaMarketStatsDto>(
                new CommandDefinition(
                    sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                    cancellationToken: cancellationToken))).ToList();

            return Ok(rows);
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex, "Admin_opcine tablica nije pronađena — provjerite AdminOpcineSpatial:TableName");
            return NotFound("Tablica Admin_opcine nije pronađena. Provjerite appsettings (AdminOpcineSpatial) i PostGIS.");
        }
        catch (Exception ex)
        {
            Log.Error(ex, "stats-by-opcina");
            return StatusCode(500, "Greška pri agregaciji po općinama");
        }
    }

    /// <summary>
    /// Agregat cijelog skupa oglasa — najširi kontekst za izvještaj kada ni
    /// naselje ni općina/gradska četvrt nemaju dovoljno oglasa.
    ///
    /// DELIBERATELY does not filter on GeocodePrecision. A city-wide median does
    /// not depend on where inside the city a listing sits, so the legacy rows
    /// whose exact address is unrecoverable still belong here — this is the
    /// level they are honest at. Obvious junk (a 100 € "apartment") is excluded
    /// instead, since that distorts any figure at any level.
    ///
    /// Namjerno bez prostornog joina: nema tvrdo kodiranog grada ni županije,
    /// pa vrijedi za bilo koji skup podataka koji se učita.
    /// </summary>
    /// <summary>
    /// The configured fallback chain for the report's price section.
    ///
    /// Returns enabled levels in the order they should be tried. Falls back to
    /// the historical hard-coded chain when the table is missing, so an
    /// un-migrated database keeps working instead of losing the price entirely.
    /// </summary>
    [HttpGet("levels")]
    public async Task<ActionResult<List<MarketPriceLevelDto>>> GetLevels(
        // Manager needs the disabled rows too, so they can be switched back on.
        [FromQuery] bool includeDisabled = false,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT "LevelKey", "SortOrder", "DisplayLabel", "MinListings",
                   "AllowedPrecisions", "IsEnabled", "Notes"
              FROM public."MarketPriceLevels"
             WHERE (@IncludeDisabled OR "IsEnabled")
             ORDER BY "SortOrder"
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<MarketPriceLevelDto>(
                new CommandDefinition(sql, new { IncludeDisabled = includeDisabled },
                    cancellationToken: cancellationToken))).ToList();

            return Ok(rows.Count > 0 ? rows : DefaultLevels());
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex,
                "MarketPriceLevels table missing — using the built-in chain. "
                + "Run Commands/add-marketprice-levels-config.sql to make it configurable.");
            return Ok(DefaultLevels());
        }
        catch (Exception ex)
        {
            Log.Error(ex, "market price levels");
            return Ok(DefaultLevels());
        }
    }

    /// <summary>
    /// The chain as it behaved before it became configurable. Used only when the
    /// table is absent or empty — never silently return "no levels", because
    /// that would drop the price section without explanation.
    /// </summary>
    private static List<MarketPriceLevelDto> DefaultLevels() => new()
    {
        new() { LevelKey = "settlement", SortOrder = 1, DisplayLabel = "naselje", MinListings = 5,
                AllowedPrecisions = new[] { "exact", "street" } },
        new() { LevelKey = "district",   SortOrder = 2, DisplayLabel = "gradska četvrt / općina", MinListings = 5,
                AllowedPrecisions = new[] { "exact", "street", "district", "unknown" } },
        new() { LevelKey = "overall",    SortOrder = 3, DisplayLabel = "šire područje", MinListings = 5,
                AllowedPrecisions = new[] { "exact", "street", "district", "city", "unknown" } },
    };

    /// <summary>
    /// Replace the whole chain. All-or-nothing inside one transaction: a
    /// half-applied chain could silently reorder the report's price levels.
    ///
    /// Validation mirrors the SQL constraints, because the UI is not the only
    /// possible caller and a bad chain is worse than a rejected save.
    /// </summary>
    [HttpPut("levels")]
    public async Task<IActionResult> SaveLevels(
        [FromBody] List<MarketPriceLevelSaveDto> levels,
        CancellationToken cancellationToken = default)
    {
        if (levels == null || levels.Count == 0)
            return BadRequest("Nema razina za spremanje.");

        var known = new[] { "settlement", "district", "overall" };
        foreach (var l in levels)
        {
            if (!known.Contains(l.LevelKey))
                return BadRequest($"Nepoznata razina '{l.LevelKey}'.");
            if (string.IsNullOrWhiteSpace(l.DisplayLabel))
                return BadRequest($"Razina '{l.LevelKey}' nema naziv za prikaz.");
            if (l.MinListings < 1)
                return BadRequest($"Razina '{l.LevelKey}': minimalni broj oglasa mora biti barem 1.");
            var bad = (l.AllowedPrecisions ?? Array.Empty<string>())
                .Where(p => !AllPrecisions.Contains(p)).ToList();
            if (bad.Count > 0)
                return BadRequest($"Razina '{l.LevelKey}': nepoznata preciznost {string.Join(", ", bad)}.");
            if (l.IsEnabled && (l.AllowedPrecisions?.Length ?? 0) == 0)
                return BadRequest($"Razina '{l.LevelKey}' je uključena a ne prihvaća nijednu preciznost — nikad ne bi vratila podatke.");
        }

        if (!levels.Any(l => l.IsEnabled))
            return BadRequest("Barem jedna razina mora biti uključena, inače izvještaj nikad ne bi prikazao cijenu.");

        var dupes = levels.Where(l => l.IsEnabled)
            .GroupBy(l => l.SortOrder).Where(g => g.Count() > 1).Select(g => g.Key).ToList();
        if (dupes.Count > 0)
            return BadRequest($"Isti redoslijed na više uključenih razina: {string.Join(", ", dupes)}.");

        var conn = _context.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open)
            await conn.OpenAsync(cancellationToken);

        using var tx = await conn.BeginTransactionAsync(cancellationToken);
        try
        {
            const string upsert = """
                INSERT INTO public."MarketPriceLevels"
                    ("LevelKey","SortOrder","DisplayLabel","MinListings","AllowedPrecisions","IsEnabled","Notes")
                VALUES (@LevelKey, @SortOrder, @DisplayLabel, @MinListings, @AllowedPrecisions, @IsEnabled, @Notes)
                ON CONFLICT ("LevelKey") DO UPDATE SET
                    "SortOrder"         = EXCLUDED."SortOrder",
                    "DisplayLabel"      = EXCLUDED."DisplayLabel",
                    "MinListings"       = EXCLUDED."MinListings",
                    "AllowedPrecisions" = EXCLUDED."AllowedPrecisions",
                    "IsEnabled"         = EXCLUDED."IsEnabled",
                    "Notes"             = EXCLUDED."Notes"
                """;

            foreach (var l in levels)
            {
                await conn.ExecuteAsync(new CommandDefinition(upsert, new
                {
                    l.LevelKey,
                    l.SortOrder,
                    l.DisplayLabel,
                    l.MinListings,
                    AllowedPrecisions = l.AllowedPrecisions ?? Array.Empty<string>(),
                    l.IsEnabled,
                    l.Notes,
                }, transaction: tx, cancellationToken: cancellationToken));
            }

            await tx.CommitAsync(cancellationToken);
            return Ok(new { saved = levels.Count });
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            await tx.RollbackAsync(cancellationToken);
            return NotFound("Tablica MarketPriceLevels ne postoji. Pokrenite Commands/add-marketprice-levels-config.sql.");
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync(cancellationToken);
            Log.Error(ex, "save market price levels");
            return StatusCode(500, "Greška pri spremanju razina.");
        }
    }

    /// <summary>
    /// Listing counts per geocode precision — the context an operator needs to
    /// judge what including or excluding a precision actually costs.
    /// </summary>
    [HttpGet("precision-summary")]
    public async Task<ActionResult<List<GeocodePrecisionCountDto>>> GetPrecisionSummary(
        [FromQuery] string? propertyType = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT COALESCE("GeocodePrecision", 'unknown') AS "GeocodePrecision",
                   COUNT(*)::int AS "ListingCount"
              FROM public."MarketPrices"
             WHERE (@PropertyType IS NULL OR "PropertyType" = @PropertyType)
             GROUP BY 1
             ORDER BY 2 DESC
            """;
        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<GeocodePrecisionCountDto>(
                new CommandDefinition(sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    cancellationToken: cancellationToken))).ToList();
            return Ok(rows);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "precision summary");
            return Ok(new List<GeocodePrecisionCountDto>());
        }
    }

    [HttpGet("stats-overall")]
    public async Task<ActionResult<OverallMarketStatsDto>> GetStatsOverall(
        [FromQuery] string? propertyType = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
              COUNT(*)::int AS "ListingCount",
              ROUND(AVG("PricePerM2")::numeric, 2) AS "AvgPricePerM2",
              ROUND(PERCENTILE_CONT(0.5)  WITHIN GROUP (ORDER BY "PricePerM2")::numeric, 2) AS "MedianPricePerM2",
              ROUND(PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY "PricePerM2")::numeric, 2) AS "P25PricePerM2",
              ROUND(PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY "PricePerM2")::numeric, 2) AS "P75PricePerM2",
              MIN("ListingDate") AS "FirstListingDate",
              MAX("ListingDate") AS "LastListingDate"
            FROM "MarketPrices"
            WHERE (@PropertyType IS NULL OR "PropertyType" = @PropertyType)
              AND "PricePerM2" IS NOT NULL
              -- Junk guard: the dataset contains listings at 100 € and at
              -- 3 000 000 € for the same district. Those are parsing failures,
              -- not the market, and a median is not immune to enough of them.
              AND "PriceEur" >= 10000
              AND "AreaM2" > 0
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var row = await conn.QuerySingleOrDefaultAsync<OverallMarketStatsDto>(
                new CommandDefinition(
                    sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                    cancellationToken: cancellationToken));

            return Ok(row ?? new OverallMarketStatsDto());
        }
        catch (Exception ex)
        {
            Log.Error(ex, "stats-overall");
            return StatusCode(500, "Greška pri ukupnoj agregaciji cijena");
        }
    }

    /// <summary>
    /// GeoJSON poligoni općina s agregatima (WGS84) za prikaz na karti cijena.
    /// </summary>
    [HttpGet("stats-by-opcina/geojson")]
    public async Task<IActionResult> GetStatsByOpcinaGeoJson(
        [FromQuery] string? propertyType = null,
        CancellationToken cancellationToken = default)
    {
        var o = _opcinaOptions;
        if (!IsSafePgIdentifier(o.TableName)
            || !IsSafePgIdentifier(o.IdColumn)
            || !IsSafePgIdentifier(o.NameColumn)
            || !IsSafePgIdentifier(o.GeomColumn)
            || !IsSafePgIdentifier(o.ZaLabeleColumn)
            || !IsSafePgIdentifier(o.JmsImeColumn))
        {
            return BadRequest("Neispravna AdminOpcineSpatial konfiguracija (TableName / stupci).");
        }

        var qt = QuotePgIdent(o.TableName);
        var qId = QuotePgIdent(o.IdColumn);
        var qZa = QuotePgIdent(o.ZaLabeleColumn);
        var qJms = QuotePgIdent(o.JmsImeColumn);
        var qName = QuotePgIdent(o.NameColumn);
        var qGeom = QuotePgIdent(o.GeomColumn);
        var settlementGeomWgs84 = SqlSettlementGeomWgs84("s", qGeom);

        var sql = $"""
            WITH mp AS (
              SELECT
                mp."Id",
                mp."PriceEur",
                mp."PricePerM2",
                mp."OpcinaId",
                -- Projected because the outer SELECT counts over it
                -- (ReliableCountSql). In the outer query `mp` is THIS CTE, not
                -- the table, so anything it references must be listed here.
                mp."GeocodePrecision"
              FROM "MarketPrices" mp
              WHERE (@PropertyType IS NULL OR mp."PropertyType" = @PropertyType)
                AND mp."OpcinaId" IS NOT NULL
                -- NO precision filter here on purpose: this feeds the Manager
                -- price map, which must show the data as it really is.
            )
            SELECT
              s.{qId}::text AS "OpcinaIdText",
              s.{qZa} AS "ZaLabele",
              s.{qJms} AS "JmsIme",
              s.{qName} AS "Naziv",
              COUNT(mp."Id")::int AS "ListingCount",
              {ReliableCountSql},
              ROUND(AVG(mp."PriceEur")::numeric, 2) AS "AvgPriceEur",
              ROUND(AVG(mp."PricePerM2")::numeric, 2) AS "AvgPricePerM2",
              MIN(mp."PriceEur") AS "MinPriceEur",
              MAX(mp."PriceEur") AS "MaxPriceEur",
              ST_AsGeoJSON({settlementGeomWgs84})::text AS "GeomGeoJson"
            FROM public.{qt} s
            -- LEFT, driven from the polygon side, so EVERY općina renders on the
            -- Manager map even with no listings — matching the settlement layer.
            -- An INNER JOIN here made the whole općina layer disappear from the
            -- map, because the report's precision filter excluded every row.
            LEFT JOIN mp ON mp."OpcinaId" = s.{qId}
            GROUP BY s.{qId}, s.{qZa}, s.{qJms}, s.{qName}, s.{qGeom}
            ORDER BY s.{qName}
            """;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var rows = (await conn.QueryAsync<OpcinaGeoSqlRow>(
                new CommandDefinition(
                    sql,
                    new { PropertyType = string.IsNullOrWhiteSpace(propertyType) ? null : propertyType },
                    commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                    cancellationToken: cancellationToken))).ToList();

            var features = new JsonArray();
            foreach (var r in rows)
            {
                if (string.IsNullOrWhiteSpace(r.GeomGeoJson))
                    continue;
                JsonNode? geomNode;
                try
                {
                    geomNode = JsonNode.Parse(r.GeomGeoJson);
                }
                catch
                {
                    continue;
                }

                var props = new JsonObject
                {
                    ["opcinaId"] = r.OpcinaIdText ?? "",
                    ["zaLabele"] = r.ZaLabele ?? "",
                    ["jmsIme"] = r.JmsIme ?? "",
                    ["naziv"] = r.Naziv ?? "",
                    ["listingCount"] = r.ListingCount,
                    ["reliableListingCount"] = r.ReliableListingCount,
                    ["avgPriceEur"] = r.AvgPriceEur,
                    ["avgPricePerM2"] = r.AvgPricePerM2,
                    ["minPriceEur"] = r.MinPriceEur,
                    ["maxPriceEur"] = r.MaxPriceEur,
                };

                features.Add(new JsonObject
                {
                    ["type"] = "Feature",
                    ["geometry"] = geomNode,
                    ["properties"] = props,
                });
            }

            var root = new JsonObject
            {
                ["type"] = "FeatureCollection",
                ["features"] = features,
            };
            return Content(root.ToJsonString(), "application/json");
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex, "Admin_opcine tablica nije pronađena — provjerite AdminOpcineSpatial:TableName");
            return NotFound("Tablica Admin_opcine nije pronađena. Provjerite appsettings (AdminOpcineSpatial) i PostGIS.");
        }
        catch (Exception ex)
        {
            Log.Error(ex, "stats-by-opcina/geojson");
            return StatusCode(500, "Greška pri GeoJSON općinama");
        }
    }

    /// <summary>
    /// SQLSTATE 42883 — nepoznata funkcija; za h3-pg ≥ 4.2.3 treba <c>h3_latlng_to_cell(geometry, …)</c>, starije imaju <c>h3_lat_lng_to_cell(lat, lon, …)</c>.
    /// </summary>
    private static bool IsPostgresUndefinedH3Function(Exception ex)
    {
        if (ex is AggregateException ae)
        {
            foreach (var inner in ae.InnerExceptions)
            {
                if (IsPostgresUndefinedH3Function(inner))
                    return true;
            }
        }

        for (var e = ex; e != null; e = e.InnerException)
        {
            if (e is PostgresException pg && pg.SqlState == "42883")
            {
                var m = pg.Message ?? "";
                if (m.Contains("h3_", StringComparison.OrdinalIgnoreCase))
                    return true;
            }

            var msg = e.Message ?? "";
            if (msg.Contains("42883", StringComparison.Ordinal) && msg.Contains("h3_", StringComparison.OrdinalIgnoreCase))
                return true;
        }

        return false;
    }

    /// <summary>
    /// Presjek oglasa s postojećim hex_scores (zadnja verzija u scoring_metadata) i poligonima Admin_opcine — jedan SQL.
    /// </summary>
    [HttpPost("hex-opcina-cross")]
    public async Task<ActionResult<HexOpcinaCrossResponseDto>> PostHexOpcinaCross(
        [FromBody] HexOpcinaCrossRequest? request,
        CancellationToken cancellationToken = default)
    {
        if (request?.ListingIds == null || request.ListingIds.Count == 0)
            return BadRequest("Pošalji ListingIds (barem jedan Id).");

        var ids = request.ListingIds.Where(id => id > 0).Distinct().ToArray();
        if (ids.Length == 0)
            return BadRequest("Nema valjanih Id-eva.");

        if (ids.Length > 2000)
            return BadRequest("Maksimalno 2000 oglasa po zahtjevu.");

        var o = _opcinaOptions;
        if (!IsSafePgIdentifier(o.TableName)
            || !IsSafePgIdentifier(o.IdColumn)
            || !IsSafePgIdentifier(o.NameColumn)
            || !IsSafePgIdentifier(o.GeomColumn))
        {
            return BadRequest("Neispravna AdminOpcineSpatial konfiguracija (TableName / stupci).");
        }

        var qt = QuotePgIdent(o.TableName);
        var qId = QuotePgIdent(o.IdColumn);
        var qName = QuotePgIdent(o.NameColumn);
        var qGeom = QuotePgIdent(o.GeomColumn);
        var opcinaGeom3765 = SqlSettlementGeomHtrs96("s", qGeom);

        var resolution = _configuration.GetValue("ClientScoring:HexResolution", 9);
        if (resolution < 0 || resolution > 15)
            resolution = 9;

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync(cancellationToken);

            var verFromMeta = await conn.QueryFirstOrDefaultAsync<string?>(
                new CommandDefinition(
                    """
                    SELECT scoring_version
                    FROM scoring_metadata
                    ORDER BY computed_at DESC
                    LIMIT 1
                    """,
                    cancellationToken: cancellationToken));

            var scoringVersion = (verFromMeta ?? "").Trim();
            var versionSource = "scoring_metadata";
            if (string.IsNullOrEmpty(scoringVersion))
            {
                scoringVersion = (await conn.QueryFirstOrDefaultAsync<string?>(
                    new CommandDefinition(
                        """
                        SELECT scoring_version
                        FROM hex_scores
                        ORDER BY computed_at DESC NULLS LAST
                        LIMIT 1
                        """,
                        cancellationToken: cancellationToken)) ?? "").Trim();
                versionSource = "hex_scores";
            }

            if (string.IsNullOrEmpty(scoringVersion))
                return BadRequest("Nema scoring verzije u bazi (scoring_metadata / hex_scores).");

            // 1) Preferirano: točka unutar H3 poligona iz hex_scores (isti smisao kao indeks ćelije; nema h3_latlng_to_cell).
            //    Na produkciji pokreni backend/Commands/hex_scores-gist-h3-cell-boundary.sql za GiST indeks.
            var sqlHexByBoundaryOverlap = $"""
                WITH ord AS (
                    SELECT u.id::int AS id, (u.ord::int - 1) AS sort_idx
                    FROM unnest(@Ids::int[]) WITH ORDINALITY AS u(id, ord)
                ),
                mp_rows AS (
                    SELECT
                        ord.sort_idx,
                        mp."Id",
                        mp."PriceEur",
                        mp."PricePerM2",
                        mp."AreaM2",
                        mp."Latitude",
                        mp."Longitude",
                        ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326) AS pt_4326,
                        ST_Transform(ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326), 3765) AS pt_3765
                    FROM ord
                    INNER JOIN "MarketPrices" mp ON mp."Id" = ord.id
                )
                SELECT
                    mr."Id" AS ListingId,
                    mr."PriceEur",
                    mr."PricePerM2",
                    mr."AreaM2",
                    hs.h3_index AS H3Index,
                    hs.total_score AS TotalScore,
                    opi.opcina_id AS OpcinaId,
                    opi.opcina_naziv AS OpcinaNaziv
                FROM mp_rows mr
                LEFT JOIN hex_scores hs
                  ON hs.scoring_version = @Ver
                 AND hs.resolution = @Res::integer
                 AND ST_Contains(
                       ST_SetSRID((h3_cell_to_boundary(hs.h3_index::h3index))::geometry, 4326),
                       mr.pt_4326
                     )
                LEFT JOIN LATERAL (
                    SELECT
                        s.{qId}::int AS opcina_id,
                        s.{qName}::text AS opcina_naziv
                    FROM public.{qt} s
                    WHERE ST_Within(mr.pt_3765, {opcinaGeom3765})
                    LIMIT 1
                ) opi ON true
                ORDER BY mr.sort_idx
                """;

            // 2) h3-pg ≥ 4.2.3: h3_latlng_to_cell(geometry, res)
            var sqlH3LatLngGeom = $"""
                WITH ord AS (
                    SELECT u.id::int AS id, (u.ord::int - 1) AS sort_idx
                    FROM unnest(@Ids::int[]) WITH ORDINALITY AS u(id, ord)
                ),
                mp_rows AS (
                    SELECT
                        ord.sort_idx,
                        mp."Id",
                        mp."PriceEur",
                        mp."PricePerM2",
                        mp."AreaM2",
                        mp."Latitude",
                        mp."Longitude",
                        ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326) AS pt_4326,
                        ST_Transform(ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326), 3765) AS pt_3765
                    FROM ord
                    INNER JOIN "MarketPrices" mp ON mp."Id" = ord.id
                )
                SELECT
                    mr."Id" AS ListingId,
                    mr."PriceEur",
                    mr."PricePerM2",
                    mr."AreaM2",
                    hs.h3_index AS H3Index,
                    hs.total_score AS TotalScore,
                    opi.opcina_id AS OpcinaId,
                    opi.opcina_naziv AS OpcinaNaziv
                FROM mp_rows mr
                LEFT JOIN hex_scores hs
                  ON hs.h3_index = h3_latlng_to_cell(mr.pt_4326, @Res::integer)::text
                 AND hs.scoring_version = @Ver
                LEFT JOIN LATERAL (
                    SELECT
                        s.{qId}::int AS opcina_id,
                        s.{qName}::text AS opcina_naziv
                    FROM public.{qt} s
                    WHERE ST_Within(mr.pt_3765, {opcinaGeom3765})
                    LIMIT 1
                ) opi ON true
                ORDER BY mr.sort_idx
                """;

            // 3) Starije h3-pg: h3_lat_lng_to_cell(lat, lon, res)
            var sqlH3LatLngLegacy = $"""
                WITH ord AS (
                    SELECT u.id::int AS id, (u.ord::int - 1) AS sort_idx
                    FROM unnest(@Ids::int[]) WITH ORDINALITY AS u(id, ord)
                ),
                mp_rows AS (
                    SELECT
                        ord.sort_idx,
                        mp."Id",
                        mp."PriceEur",
                        mp."PricePerM2",
                        mp."AreaM2",
                        mp."Latitude",
                        mp."Longitude",
                        ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326) AS pt_4326,
                        ST_Transform(ST_SetSRID(ST_MakePoint(mp."Longitude", mp."Latitude"), 4326), 3765) AS pt_3765
                    FROM ord
                    INNER JOIN "MarketPrices" mp ON mp."Id" = ord.id
                )
                SELECT
                    mr."Id" AS ListingId,
                    mr."PriceEur",
                    mr."PricePerM2",
                    mr."AreaM2",
                    hs.h3_index AS H3Index,
                    hs.total_score AS TotalScore,
                    opi.opcina_id AS OpcinaId,
                    opi.opcina_naziv AS OpcinaNaziv
                FROM mp_rows mr
                LEFT JOIN hex_scores hs
                  ON hs.h3_index = h3_lat_lng_to_cell(mr."Latitude"::double precision, mr."Longitude"::double precision, @Res::integer)::text
                 AND hs.scoring_version = @Ver
                LEFT JOIN LATERAL (
                    SELECT
                        s.{qId}::int AS opcina_id,
                        s.{qName}::text AS opcina_naziv
                    FROM public.{qt} s
                    WHERE ST_Within(mr.pt_3765, {opcinaGeom3765})
                    LIMIT 1
                ) opi ON true
                ORDER BY mr.sort_idx
                """;

            var param = new { Ids = ids, Res = resolution, Ver = scoringVersion };
            var strategyModes = new[] { "cell_boundary_st_contains", "h3_latlng_to_cell", "h3_lat_lng_to_cell" };
            var strategySqls = new[] { sqlHexByBoundaryOverlap, sqlH3LatLngGeom, sqlH3LatLngLegacy };

            List<HexOpcinaCrossSqlRow>? sqlRows = null;
            var hexLookupMode = "";
            for (var i = 0; i < strategySqls.Length; i++)
            {
                try
                {
                    sqlRows = (await conn.QueryAsync<HexOpcinaCrossSqlRow>(
                        new CommandDefinition(
                            strategySqls[i],
                            param,
                            commandTimeout: HeavySpatialQueryCommandTimeoutSeconds,
                            cancellationToken: cancellationToken))).ToList();
                    hexLookupMode = strategyModes[i];
                    break;
                }
                catch (Exception ex) when (IsPostgresUndefinedH3Function(ex))
                {
                    Log.Debug(ex, "hex-opcina-cross: strategija {Strategy} nije dostupna u PostgreSQLu", strategyModes[i]);
                }
            }

            if (sqlRows is null)
            {
                return StatusCode(503,
                    "PostgreSQL ne izlaže potrebne h3 funkcije (h3_cell_to_boundary za poligone ćelija ili h3_latlng_to_cell / h3_lat_lng_to_cell). Provjeri CREATE EXTENSION h3 i verziju h3-pg.");
            }

            var rows = new List<HexOpcinaCrossRowDto>(sqlRows.Count);
            var withHex = 0;
            var withOpcina = 0;
            var withBoth = 0;
            var noHex = 0;
            var noOpcina = 0;

            foreach (var r in sqlRows)
            {
                var foundHex = !string.IsNullOrEmpty(r.H3Index) && r.TotalScore != null;
                var foundOpcina = r.OpcinaId.HasValue;
                if (foundHex) withHex++;
                else noHex++;
                if (foundOpcina) withOpcina++;
                else noOpcina++;
                if (foundHex && foundOpcina) withBoth++;

                rows.Add(new HexOpcinaCrossRowDto
                {
                    ListingId = r.ListingId,
                    FoundHex = foundHex,
                    H3Index = r.H3Index,
                    TotalScore = r.TotalScore == null ? null : Convert.ToDouble(r.TotalScore),
                    FoundOpcina = foundOpcina,
                    OpcinaId = r.OpcinaId,
                    OpcinaNaziv = r.OpcinaNaziv,
                });
            }

            var opcinaGroups = sqlRows
                .Where(x => x.OpcinaId.HasValue)
                .GroupBy(x => (x.OpcinaId!.Value, x.OpcinaNaziv ?? ""))
                .Select(g =>
                {
                    var prices = g.Select(x => x.PriceEur).ToList();
                    var ppm = g
                        .Select(x => x.PricePerM2 ?? (x.AreaM2 is > 0 and var a ? x.PriceEur / a : null))
                        .Where(x => x != null)
                        .Select(x => (decimal)x!)
                        .ToList();
                    return new OpcinaMiniSummaryDto
                    {
                        OpcinaId = g.Key.Item1,
                        OpcinaNaziv = string.IsNullOrEmpty(g.Key.Item2) ? null : g.Key.Item2,
                        Count = g.Count(),
                        AvgPriceEur = prices.Count == 0 ? null : Math.Round(prices.Average(), 2),
                        AvgPricePerM2 = ppm.Count == 0 ? null : Math.Round(ppm.Average(), 2),
                    };
                })
                .OrderByDescending(x => x.Count)
                .Take(25)
                .ToList();

            return Ok(new HexOpcinaCrossResponseDto
            {
                Resolution = resolution,
                ScoringVersion = scoringVersion,
                ScoringVersionSource = versionSource,
                HexLookupMode = hexLookupMode,
                UsedCount = rows.Count,
                Rows = rows,
                Counts = new HexOpcinaCrossCountsDto
                {
                    WithHex = withHex,
                    WithOpcina = withOpcina,
                    WithBoth = withBoth,
                    NoHex = noHex,
                    NoOpcina = noOpcina,
                },
                OpcinaSummary = opcinaGroups,
            });
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            Log.Warning(ex, "hex-opcina-cross: tablica nedostaje");
            return NotFound("Tablica Admin_opcine ili hex_scores / scoring_metadata nije pronađena.");
        }
        catch (Exception ex)
        {
            Log.Error(ex, "hex-opcina-cross");
            return StatusCode(500, "Greška presjeka hex + općina");
        }
    }

    private sealed class HexOpcinaCrossSqlRow
    {
        public int ListingId { get; set; }
        public decimal PriceEur { get; set; }
        public decimal? PricePerM2 { get; set; }
        public decimal? AreaM2 { get; set; }
        public string? H3Index { get; set; }
        public decimal? TotalScore { get; set; }
        public int? OpcinaId { get; set; }
        public string? OpcinaNaziv { get; set; }
    }

    private sealed class OpcinaGeoSqlRow
    {
        public string? OpcinaIdText { get; set; }
        public string? ZaLabele { get; set; }
        public string? JmsIme { get; set; }
        public string? Naziv { get; set; }
        public int ListingCount { get; set; }
        public decimal? AvgPriceEur { get; set; }
        public decimal? AvgPricePerM2 { get; set; }
        public decimal? MinPriceEur { get; set; }
        public decimal? MaxPriceEur { get; set; }
        /// <summary>
        /// How many of <see cref="ListingCount"/> have a coordinate we trust
        /// ('exact' / 'street'). The map shows both so the gap is visible: a
        /// district with 2 408 listings and 0 reliable ones is the signature of
        /// a geocoding fallback, not of a hot market.
        /// </summary>
        public int ReliableListingCount { get; set; }
        public string? GeomGeoJson { get; set; }
    }

    private sealed class SettlementGeoSqlRow
    {
        /// <summary>Primarni ključ naselja (broj ili tekst, ovisno o tablici).</summary>
        public string? SettlementIdText { get; set; }
        public string? SettlementName { get; set; }
        public int ListingCount { get; set; }
        public decimal? AvgPriceEur { get; set; }
        public decimal? AvgPricePerM2 { get; set; }
        public decimal? MinPriceEur { get; set; }
        public decimal? MaxPriceEur { get; set; }
        /// <summary>
        /// How many of <see cref="ListingCount"/> have a coordinate we trust
        /// ('exact' / 'street'). The map shows both so the gap is visible: a
        /// district with 2 408 listings and 0 reliable ones is the signature of
        /// a geocoding fallback, not of a hot market.
        /// </summary>
        public int ReliableListingCount { get; set; }
        public string? GeomGeoJson { get; set; }
    }

    private static string QuotePgIdent(string name) => "\"" + name.Replace("\"", "\"\"") + "\"";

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

    /// <returns>Id postojećeg zapisa s istim normaliziranim linkom, ili null.</returns>
    private async Task<int?> FindDuplicateIdBySourceUrlAsync(string? sourceUrl, int? excludeId = null, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(sourceUrl))
            return null;
        var normalized = NormalizeListingUrl(sourceUrl);
        if (string.IsNullOrEmpty(normalized))
            return null;

        var rows = await _context.MarketPrices
            .AsNoTracking()
            .Where(p => p.SourceUrl != null && p.SourceUrl != "")
            .Select(p => new { p.Id, p.SourceUrl })
            .ToListAsync(cancellationToken);

        foreach (var r in rows)
        {
            if (excludeId.HasValue && r.Id == excludeId.Value)
                continue;
            if (string.Equals(NormalizeListingUrl(r.SourceUrl!), normalized, StringComparison.Ordinal))
                return r.Id;
        }

        return null;
    }

    /// <returns>MarketPrice Id ako postoji drugi zapis; SavedListingLinks Id ako postoji samo tamo.</returns>
    private async Task<(int? MarketPriceId, int? SavedLinkId)> FindListingUrlConflictAsync(
        string? sourceUrl,
        int? excludeMarketPriceId = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(sourceUrl))
            return (null, null);
        var normalized = NormalizeListingUrl(sourceUrl);
        if (string.IsNullOrEmpty(normalized))
            return (null, null);

        var mpId = await FindDuplicateIdBySourceUrlAsync(normalized, excludeMarketPriceId, cancellationToken);
        if (mpId.HasValue)
            return (mpId, null);

        var links = await _context.SavedListingLinks
            .AsNoTracking()
            .Select(x => new { x.Id, x.Url })
            .ToListAsync(cancellationToken);
        foreach (var L in links)
        {
            if (string.Equals(NormalizeListingUrl(L.Url), normalized, StringComparison.Ordinal))
                return (null, L.Id);
        }

        return (null, null);
    }

    /// <summary>
    /// Provjera postoji li već isti normalizirani link u MarketPrices ili SavedListingLinks.
    /// </summary>
    [HttpGet("exists-by-url")]
    public async Task<ActionResult<ExistsByUrlResponse>> ExistsByUrl([FromQuery] string? url, [FromQuery] int? excludeId = null)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(url))
                return BadRequest("Parametar url je obavezan.");

            var (mpId, slId) = await FindListingUrlConflictAsync(url, excludeId);
            if (!mpId.HasValue && !slId.HasValue)
                return Ok(new ExistsByUrlResponse { Exists = false });

            return Ok(new ExistsByUrlResponse { Exists = true, Id = mpId, SavedLinkId = slId });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error checking MarketPrice by url");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpGet]
    public async Task<ActionResult<List<MarketPrice>>> GetAll()
    {
        try
        {
            var prices = await _context.MarketPrices
                .AsNoTracking()
                .OrderByDescending(p => p.CreatedAt)
                .ToListAsync();
            return Ok(prices);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting market prices");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Oglasi unutar pravokutnika (karta cijena / viewport) — ograničeno radi performansi.
    /// </summary>
    [HttpGet("map")]
    public async Task<ActionResult<List<MarketPrice>>> GetInBounds(
        [FromQuery] double south,
        [FromQuery] double west,
        [FromQuery] double north,
        [FromQuery] double east,
        [FromQuery] int limit = 8000)
    {
        try
        {
            if (south >= north || west >= east)
                return BadRequest("Neispravan okvir: south mora biti manji od north, west manji od east.");

            var cap = Math.Clamp(limit, 1, 20000);
            var prices = await _context.MarketPrices
                .AsNoTracking()
                .Where(p =>
                    p.Latitude >= south && p.Latitude <= north &&
                    p.Longitude >= west && p.Longitude <= east)
                .OrderByDescending(p => p.CreatedAt)
                .Take(cap)
                .ToListAsync();
            return Ok(prices);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting market prices in bounds");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<MarketPrice>> GetById(int id)
    {
        try
        {
            var price = await _context.MarketPrices.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id);
            if (price == null)
                return NotFound($"MarketPrice with ID {id} not found");

            return Ok(price);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting market price {Id}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpPost]
    [Authorize]
    public async Task<ActionResult<MarketPrice>> Create([FromBody] MarketPrice price)
    {
        try
        {
            if (price == null)
                return BadRequest("MarketPrice data is required");

            if (!string.IsNullOrWhiteSpace(price.SourceUrl))
            {
                price.SourceUrl = NormalizeListingUrl(price.SourceUrl);
                var (mpId, slId) = await FindListingUrlConflictAsync(price.SourceUrl);
                if (mpId.HasValue || slId.HasValue)
                    return Conflict(new ExistsByUrlResponse { Exists = true, Id = mpId, SavedLinkId = slId });
            }

            price.Id = 0;
            price.CreatedAt = DateTime.UtcNow;

            _context.MarketPrices.Add(price);
            await _context.SaveChangesAsync();

            return CreatedAtAction(nameof(GetById), new { id = price.Id }, price);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error creating market price");
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpPut("{id}")]
    [Authorize]
    public async Task<ActionResult<MarketPrice>> Update(int id, [FromBody] MarketPrice price)
    {
        try
        {
            if (price == null)
                return BadRequest("MarketPrice data is required");

            var existing = await _context.MarketPrices.FindAsync(id);
            if (existing == null)
                return NotFound($"MarketPrice with ID {id} not found");

            if (!string.IsNullOrWhiteSpace(price.SourceUrl))
            {
                var normalized = NormalizeListingUrl(price.SourceUrl);
                var (mpId, slId) = await FindListingUrlConflictAsync(normalized, excludeMarketPriceId: id);
                if (mpId.HasValue || slId.HasValue)
                    return Conflict(new ExistsByUrlResponse { Exists = true, Id = mpId, SavedLinkId = slId });
                price.SourceUrl = normalized;
            }

            existing.PropertyType = price.PropertyType;
            existing.PriceEur = price.PriceEur;
            existing.AreaM2 = price.AreaM2;
            existing.Rooms = price.Rooms;
            existing.Floor = price.Floor;
            existing.IsNewBuild = price.IsNewBuild;
            existing.ListingDate = price.ListingDate;
            existing.Latitude = price.Latitude;
            existing.Longitude = price.Longitude;
            existing.Source = price.Source;
            existing.SourceUrl = price.SourceUrl;

            await _context.SaveChangesAsync();
            return Ok(existing);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error updating market price {Id}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpDelete("{id}")]
    [Authorize]
    public async Task<ActionResult> Delete(int id)
    {
        try
        {
            var price = await _context.MarketPrices.FindAsync(id);
            if (price == null)
                return NotFound($"MarketPrice with ID {id} not found");

            _context.MarketPrices.Remove(price);
            await _context.SaveChangesAsync();
            return NoContent();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error deleting market price {Id}", id);
            return StatusCode(500, "Internal server error");
        }
    }
}
