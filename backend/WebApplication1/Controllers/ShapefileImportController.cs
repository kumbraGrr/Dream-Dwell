using Dapper;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using Serilog;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace DreamDwell.Controllers;

/// <summary>
/// Receives a parsed shapefile (as GeoJSON features) from the browser,
/// creates a new PostGIS table and bulk-inserts the features.
/// GeoJSON coordinates must be WGS84 (lon/lat, EPSG:4326). They are stored as
/// HTRS96 / Croatia TM (EPSG:3765) via ST_Transform.
/// </summary>
[Route("api/[controller]")]
[ApiController]
[Authorize]
public class ShapefileImportController : ControllerBase
{
    private readonly IConfiguration _configuration;

    public ShapefileImportController(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    private NpgsqlConnection CreateConnection()
    {
        var connString = _configuration.GetConnectionString("DreamDwellDatabase")
                         ?? throw new InvalidOperationException("DreamDwellDatabase connection string not configured.");
        return new NpgsqlConnection(connString);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // POST /api/ShapefileImport/import
    // ─────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Creates a new PostGIS table (geometry SRID 3765) from WGS84 GeoJSON.
    /// </summary>
    [HttpPost("import")]
    [RequestSizeLimit(500_000_000)] // 500 MB
    public async Task<ActionResult<ShapefileImportResponse>> Import(
        [FromBody] ShapefileImportRequest request)
    {
        if (request == null)
            return BadRequest("Request body is required.");

        if (string.IsNullOrWhiteSpace(request.TableName))
            return BadRequest("tableName is required.");

        if (!Regex.IsMatch(request.TableName, @"^[a-zA-Z_][a-zA-Z0-9_]*$"))
            return BadRequest("tableName may only contain letters, digits and underscores, and must start with a letter or _.");

        if (request.Features == null || request.Features.Count == 0)
            return BadRequest("No features supplied.");

        if (request.SelectedFields == null || request.SelectedFields.Count == 0)
            return BadRequest("selectedFields is required.");

        var tableName = request.TableName;
        var geomType  = NormaliseGeomType(request.GeometryType);

        Log.Information(
            "Shapefile import request: table={Table}, geomType={GeomType}, features={Count}, fields={Fields}",
            tableName, geomType, request.Features.Count, string.Join(",", request.SelectedFields.Select(f => f.Name)));

        try
        {
            await using var conn = CreateConnection();
            await conn.OpenAsync();

            // ── 1. Create table ─────────────────────────────────────────────
            var columnDefs = request.SelectedFields
                .Select(f => $"\"{Sanitise(f.Name)}\" {MapSqlType(f.Type)}")
                .ToList();

            var colDefsStr = columnDefs.Count > 0
                ? string.Join(",\n    ", columnDefs) + ","
                : "";

            var createSql = $"""
                CREATE TABLE IF NOT EXISTS "{tableName}" (
                    id   SERIAL PRIMARY KEY,
                    {colDefsStr}
                    geom geometry({geomType}, 3765)
                );
                """;

            await conn.ExecuteAsync(createSql);

            await conn.ExecuteAsync(
                $"""CREATE INDEX IF NOT EXISTS "{tableName}_geom_idx" ON "{tableName}" USING GIST (geom);""");

            // ── 2. Bulk insert ───────────────────────────────────────────────
            int inserted = 0;
            var fieldNames = request.SelectedFields.Select(f => f.Name).ToList();

            var colList  = fieldNames.Count > 0
                ? string.Join(", ", fieldNames.Select(n => $"\"{Sanitise(n)}\"")) + ", "
                : "";
            var paramList = fieldNames.Count > 0
                ? string.Join(", ", fieldNames.Select(n => $"@{Sanitise(n)}")) + ", "
                : "";

            // Client always sends GeoJSON in WGS84 (EPSG:4326) lon/lat; store as HTRS96 / Croatia TM.
            var insertSql = $"""
                INSERT INTO "{tableName}" ({colList}geom)
                VALUES ({paramList}ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(@geojson), 4326), 3765));
                """;

            foreach (var feature in request.Features)
            {
                if (feature.Geometry == null)
                    continue;

                var parameters = new DynamicParameters();
                parameters.Add("geojson", feature.Geometry.Value.GetRawText());

                foreach (var fieldName in fieldNames)
                {
                    object? value = null;
                    if (feature.Properties != null &&
                        feature.Properties.TryGetValue(fieldName, out var prop))
                    {
                        value = ExtractValue(prop);
                    }
                    parameters.Add(Sanitise(fieldName), value ?? DBNull.Value);
                }

                await conn.ExecuteAsync(insertSql, parameters);
                inserted++;
            }

            Log.Information("Shapefile import complete: {Count} records into '{Table}'", inserted, tableName);

            return Ok(new ShapefileImportResponse
            {
                Success          = true,
                TableName        = tableName,
                RecordsInserted  = inserted,
                GeometryType     = geomType,
                Message          = $"Successfully imported {inserted} records into table '{tableName}'."
            });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Shapefile import failed for table '{Table}'", tableName);
            return StatusCode(500, "Import failed");
        }
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static string NormaliseGeomType(string? raw) => (raw ?? "").ToLower() switch
    {
        "point"              => "Point",
        "multipoint"         => "MultiPoint",
        "linestring"         => "LineString",
        "multilinestring"    => "MultiLineString",
        "polygon"            => "Polygon",
        "multipolygon"       => "MultiPolygon",
        _                    => "Geometry"   // unknown / mixed → unconstrained
    };

    private static string MapSqlType(string? fieldType) => (fieldType ?? "text").ToLower() switch
    {
        "number"  or "float"  or "double" => "DOUBLE PRECISION",
        "integer" or "int"                => "BIGINT",
        "boolean" or "bool"               => "BOOLEAN",
        "date"                            => "DATE",
        _                                 => "VARCHAR(255)"
    };

    /// <summary>Strip non-alphanumeric characters to create safe Dapper parameter names.</summary>
    private static string Sanitise(string name) =>
        Regex.Replace(name, @"[^a-zA-Z0-9_]", "_");

    private static object? ExtractValue(JsonElement el) => el.ValueKind switch
    {
        JsonValueKind.Null      => null,
        JsonValueKind.True      => true,
        JsonValueKind.False     => false,
        JsonValueKind.Number    => el.TryGetDouble(out var d) ? d : (object?)el.GetRawText(),
        JsonValueKind.String    => el.GetString(),
        _                       => el.GetRawText()
    };
}

// ── DTOs ──────────────────────────────────────────────────────────────────────

public class ShapefileFieldInfo
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("type")]
    public string Type { get; set; } = "text";
}

public class GeoJsonFeature
{
    [JsonPropertyName("geometry")]
    public JsonElement? Geometry { get; set; }

    [JsonPropertyName("properties")]
    public Dictionary<string, JsonElement>? Properties { get; set; }
}

public class ShapefileImportRequest
{
    [JsonPropertyName("tableName")]
    public string TableName { get; set; } = "";

    [JsonPropertyName("geometryType")]
    public string? GeometryType { get; set; }

    [JsonPropertyName("selectedFields")]
    public List<ShapefileFieldInfo> SelectedFields { get; set; } = new();

    [JsonPropertyName("features")]
    public List<GeoJsonFeature> Features { get; set; } = new();
}

public class ShapefileImportResponse
{
    [JsonPropertyName("success")]
    public bool Success { get; set; }

    [JsonPropertyName("tableName")]
    public string TableName { get; set; } = "";

    [JsonPropertyName("recordsInserted")]
    public int RecordsInserted { get; set; }

    [JsonPropertyName("geometryType")]
    public string GeometryType { get; set; } = "";

    [JsonPropertyName("message")]
    public string Message { get; set; } = "";
}
