using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Serilog;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class ConfigurationController : ControllerBase
{
    private readonly IConfigurationService _configurationService;

    public ConfigurationController(IConfigurationService configurationService)
    {
        _configurationService = configurationService;
    }

    /// <summary>
    /// Get all typed configurations with icons and categories
    /// Returns CategoryId and IconId for each configuration
    /// </summary>
    /// <returns>Complete configuration data including icons and categories</returns>
    [HttpGet]
    public async Task<ActionResult<object>> GetAll()
    {
        try
        {
            var configurations = await _configurationService.GetAllTyped();
            var icons = await _configurationService.GetAllIcons();
            var categories = await _configurationService.GetAllCategories();

            // Create lookup dictionaries for icons and categories
            var iconLookup = icons.ToDictionary(i => i.Id, i => i);
            var categoryLookup = categories.ToDictionary(c => c.Id, c => c);

            // Ensure CategoryId and IconId are included in the response with actual data
            var configurationsWithIds = configurations.Select(c => new
            {
                c.Id,
                c.TableName,
                c.UserFriendlyName,
                c.TypeColumn,
                c.ColumnNames,
                c.ColumnDisplayNames,
                c.GeomType,
                c.TypeValues,
                c.Color, // Include Color field for polygon configurations
                ShowToClient = c.ShowToClient,
                IncludeInTotals = c.IncludeInTotals,
                IsInformationOnly = c.IsInformationOnly,
                OnlyCountWhenContainsLocation = c.OnlyCountWhenContainsLocation,
                AnalysisRadiusMeters = c.AnalysisRadiusMeters,
                NoteWhenContainsLocation = c.NoteWhenContainsLocation,
                NoteWhenNotContainsLocation = c.NoteWhenNotContainsLocation,
                OverridesGenericFclasses = c.OverridesGenericFclasses,
                AllowMultipleContaining = c.AllowMultipleContaining,
                CategoryId = c.CategoryId,
                IconId = c.IconId,
                // Include actual category and icon data - handle null/0 values gracefully
                Category = c.CategoryId.HasValue && c.CategoryId.Value > 0 && categoryLookup.ContainsKey(c.CategoryId.Value)
                    ? new
                    {
                        categoryLookup[c.CategoryId.Value].Id,
                        categoryLookup[c.CategoryId.Value].Name,
                        UserFriendlyName = categoryLookup[c.CategoryId.Value].UserFriendlyName,
                        DisplayName = CategoryDisplay.GetDisplayName(categoryLookup[c.CategoryId.Value]),
                    }
                    : null,
                Icon = c.IconId.HasValue && c.IconId.Value > 0 && iconLookup.ContainsKey(c.IconId.Value)
                    ? new { iconLookup[c.IconId.Value].Id, iconLookup[c.IconId.Value].Image }
                    : null
            }).ToList();

            return Ok(new
            {
                configurations = configurationsWithIds,
                icons = icons.Select(i => new { i.Id, i.Image }),
                categories = categories.Select(c => new {
                    c.Id,
                    c.Name,
                    c.UserFriendlyName,
                    DisplayName = CategoryDisplay.GetDisplayName(c),
                    c.Section,
                    c.DefaultWeight,
                    c.CountWeight,
                    c.DistanceWeight,
                    c.NoPresentWeight,
                    c.IsNegative,
                    c.NegativeImpactMaxDistanceKm,
                    c.OnlyCountWhenContainsLocation,
                    c.NoteWhenContainsLocation,
                    c.NoteWhenNotContainsLocation,
                    // Zadaća „odsutna kategorija ne ulazi u ocjenu": bez ovog
                    // polja operater i dalje ne bi mogao upaliti kaznu za
                    // praznu kategoriju iz Managera, a NoPresentWeight bi ostao
                    // mrtav papir (grana no_data koju filter nikad nije puštao).
                    c.PenalizeAbsence,
                    // Meta kategorije za izvještaj (Details → reportModel):
                    // skrivene kategorije izlaze iz 4.1 i prednosti/nedostataka.
                    c.ShowInReport
                })
            });
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get all typed point configurations
    /// </summary>
    /// <returns>List of typed point configurations</returns>
    [HttpGet("points")]
    public async Task<ActionResult<List<ConfigurationModel>>> GetPoints()
    {
        try
        {
            var configurations = await _configurationService.GetAllTypedPoints();
            return Ok(configurations);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get all typed polygon point configurations
    /// </summary>
    /// <returns>List of typed polygon point configurations</returns>
    [HttpGet("polygonpoints")]
    public async Task<ActionResult<List<ConfigurationModel>>> GetPolygonPoints()
    {
        try
        {
            var configurations = await _configurationService.GetAllTypedPolygonPoints();
            return Ok(configurations);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpGet("lines")]
    public async Task<ActionResult<List<ConfigurationModel>>> GetLines()
    {
        try
        {
            var configurations = await _configurationService.GetAllTypedLines();
            return Ok(configurations);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    [HttpGet("polygons")]
    public async Task<ActionResult<List<ConfigurationModel>>> GetPolygons()
    {
        try
        {
            var configurations = await _configurationService.GetAllTypedAreas();
            return Ok(configurations);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get typed configuration by ID
    /// </summary>
    /// <param name="id">Configuration ID</param>
    /// <returns>Typed configuration</returns>
    [HttpGet("{id}")]
    public async Task<ActionResult<ConfigurationModel>> GetById(int id)
    {
        try
        {
            var configuration = await _configurationService.GetTypedById(id);

            if (configuration == null)
            {
                return NotFound($"Configuration with ID {id} not found");
            }

            return Ok(configuration);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Create new typed configuration
    /// </summary>
    /// <param name="configuration">Configuration to create</param>
    /// <returns>Created configuration</returns>
    [HttpPost]
    public async Task<ActionResult<ConfigurationModel>> Create([FromBody] ConfigurationModel configuration)
    {
        try
        {
            if (configuration == null)
            {
                return BadRequest("Configuration data is required");
            }

            var createdConfiguration = await _configurationService.CreateTyped(configuration);
            return CreatedAtAction(nameof(GetById), new { id = createdConfiguration.Id }, createdConfiguration);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Update existing typed configuration
    /// </summary>
    /// <param name="id">Configuration ID</param>
    /// <param name="configuration">Updated configuration</param>
    /// <returns>Updated configuration</returns>
    [HttpPut("{id}")]
    public async Task<ActionResult<ConfigurationModel>> Update(int id, [FromBody] ConfigurationModel configuration)
    {
        try
        {
            if (configuration == null)
            {
                return BadRequest("Configuration data is required");
            }

            if (id != configuration.Id)
            {
                return BadRequest("ID mismatch between URL and request body");
            }

            var updatedConfiguration = await _configurationService.UpdateTyped(id, configuration);

            if (updatedConfiguration == null)
            {
                return NotFound($"Configuration with ID {id} not found");
            }

            return Ok(updatedConfiguration);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Delete typed configuration
    /// </summary>
    /// <param name="id">Configuration ID</param>
    /// <returns>Success status</returns>
    [HttpDelete("{id}")]
    public async Task<ActionResult> Delete(int id)
    {
        try
        {
            var result = await _configurationService.DeleteTyped(id);

            if (!result)
            {
                return NotFound($"Configuration with ID {id} not found");
            }

            return NoContent();
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get all unique type columns from configurations
    /// </summary>
    /// <returns>List of unique type columns</returns>
    [HttpGet("type-columns")]
    public async Task<ActionResult<List<string>>> GetTypeColumns()
    {
        try
        {
            var configurations = await _configurationService.GetAllTyped();
            var typeColumns = configurations
                .Where(c => !string.IsNullOrEmpty(c.TypeColumn))
                .Select(c => c.TypeColumn)
                .Distinct()
                .OrderBy(tc => tc)
                .ToList();

            return Ok(typeColumns);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get type columns with their usage statistics
    /// </summary>
    /// <returns>List of type columns with usage count</returns>
    [HttpGet("type-columns/stats")]
    public async Task<ActionResult<List<object>>> GetTypeColumnsStats()
    {
        try
        {
            var configurations = await _configurationService.GetAllTyped();
            var typeColumnStats = configurations
                .Where(c => !string.IsNullOrEmpty(c.TypeColumn))
                .GroupBy(c => c.TypeColumn)
                .Select(g => new
                {
                    TypeColumn = g.Key,
                    UsageCount = g.Count(),
                    Tables = g.Select(c => c.TableName).Distinct().ToList(),
                    Categories = new List<object>() // g.Select(c => c.Category).Distinct().ToList() // Disabled until foreign keys are set up
                })
                .OrderBy(s => s.TypeColumn)
                .ToList();

            return Ok(typeColumnStats);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get POI data from a specific table
    /// </summary>
    /// <param name="tableName">Name of the table to query</param>
    /// <param name="limit">Maximum number of records to return (default: 100)</param>
    /// <param name="offset">Number of records to skip (default: 0)</param>
    /// <returns>List of POI data records</returns>
    /// <param name="fclass">Filtar po vrsti (fclass/class/type — koji god tablica ima). Sadrzi, ne jednako.</param>
    /// <param name="search">Pretraga po tekstualnim stupcima tablice.</param>
    /// <param name="validated">Filtar po stupcu validated, ako ga tablica ima.</param>
    [HttpGet("poi-data/{tableName}")]
    public async Task<ActionResult<List<object>>> GetPoiData(
        string tableName, int limit = 100, int offset = 0,
        string? fclass = null, string? search = null, bool? validated = null)
    {
        Log.Information("GET POI data request for table {TableName} with limit {Limit} and offset {Offset}", tableName, limit, offset);

        try
        {
            var poiData = await _configurationService.GetPoiData(tableName, limit, offset, fclass, search, validated);
            Log.Information("Successfully retrieved {RecordCount} POI records from table {TableName}", poiData.Count, tableName);
            return Ok(poiData);
        }
        catch (ArgumentException ex)
        {
            Log.Warning("Table not found: {TableName} - {Message}", tableName, ex.Message);
            return NotFound(new { error = $"Table '{tableName}' not found", tableName = tableName });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error retrieving POI data from table {TableName}: {Message}", tableName, ex.Message);
            return StatusCode(500, new { error = "Internal server error", tableName = tableName });
        }
    }

    /// <summary>
    /// Koliko redaka odgovara filtru.
    /// </summary>
    /// <remarks>
    /// Postoji jer je stranicenje dosad bilo POGODENO: preglednik je dohvacao
    /// jedan redak vise od stranice i iz toga zakljucivao „ima jos". Ukupan broj
    /// nikad nije bio poznat, pa ni broj stranica, a s filtrom pogotovo.
    /// </remarks>
    [HttpGet("poi-data/{tableName}/count")]
    public async Task<ActionResult<object>> CountPoiData(
        string tableName, string? fclass = null, string? search = null, bool? validated = null)
    {
        try
        {
            var total = await _configurationService.CountPoiData(tableName, fclass, search, validated);
            return Ok(new { total });
        }
        catch (ArgumentException ex)
        {
            Log.Warning("Table not found: {TableName} - {Message}", tableName, ex.Message);
            return NotFound(new { error = $"Table '{tableName}' not found", tableName });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error counting POI data in table {TableName}: {Message}", tableName, ex.Message);
            return StatusCode(500, new { error = "Internal server error", tableName });
        }
    }

    /// <summary>
    /// Get POI data within a polygon area
    /// </summary>
    /// <param name="tableName">Name of the table to query</param>
    /// <param name="polygonWkt">WKT polygon string</param>
    /// <returns>List of POI data records within the polygon</returns>
    [HttpPost("poi-data/{tableName}/within-polygon")]
    public async Task<ActionResult<List<object>>> GetPoiDataWithinPolygon(string tableName, [FromBody] string polygonWkt)
    {
        try
        {
            var poiData = await _configurationService.GetPoiDataWithinPolygon(tableName, polygonWkt);
            return Ok(poiData);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Delete a POI record by ID
    /// </summary>
    /// <param name="tableName">Name of the table</param>
    /// <param name="id">ID of the record to delete</param>
    /// <returns>Success status</returns>
    [HttpDelete("poi-data/{tableName}/{id}")]
    public async Task<ActionResult> DeletePoiRecord(string tableName, int id)
    {
        try
        {
            var result = await _configurationService.DeletePoiRecord(tableName, id);
            if (!result)
            {
                return NotFound($"Record with ID {id} not found in table {tableName}");
            }
            return NoContent();
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Update a POI record
    /// </summary>
    /// <param name="tableName">Name of the table</param>
    /// <param name="id">ID of the record to update</param>
    /// <param name="recordData">Updated record data</param>
    /// <returns>Updated record</returns>
    [HttpPut("poi-data/{tableName}/{id}")]
    public async Task<ActionResult<object>> UpdatePoiRecord(string tableName, int id, [FromBody] Dictionary<string, object> recordData)
    {
        Log.Information("PUT POI record request for table {TableName}, ID {Id} with {FieldCount} fields",
            tableName, id, recordData.Count);
        Log.Debug("Update data: {RecordData}", recordData);

        try
        {
            var updatedRecord = await _configurationService.UpdatePoiRecord(tableName, id, recordData);
            if (updatedRecord == null)
            {
                Log.Warning("Record with ID {Id} not found in table {TableName}", id, tableName);
                return NotFound($"Record with ID {id} not found in table {tableName}");
            }

            Log.Information("Successfully updated record {Id} in table {TableName}", id, tableName);
            return Ok(updatedRecord);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error updating POI record {Id} in table {TableName}: {Message}", id, tableName, ex.Message);
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get list of available tables in the database
    /// </summary>
    /// <returns>List of available table names</returns>
    [HttpGet("available-tables")]
    public async Task<ActionResult<List<string>>> GetAvailableTables()
    {
        try
        {
            var tables = await _configurationService.GetAvailableTables();
            return Ok(tables);
        }
        catch (Exception)
        {
            return StatusCode(500, "Internal server error");
        }
    }
}