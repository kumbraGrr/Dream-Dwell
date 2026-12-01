using Business.Services.PlannedProjects;
using Core.Infrastructure.Data.Models;
using DreamDwell.Controllers.PlannedProjects;
using DreamDwell.Services.PlannedProjects;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog;

namespace DreamDwell.Controllers;

/// <summary>
/// Manager API for planned-project sources and the candidate review queue.
///
/// Closed by default: no [AllowAnonymous]. FallbackPolicy already requires an
/// authenticated user, and these endpoints write data, so they stay gated
/// (skill backend). Nothing here feeds the location score or the report.
/// </summary>
[Route("api/[controller]")]
[ApiController]
[Authorize]
public class PlannedProjectController : ControllerBase
{
    private static readonly HashSet<string> AllowedReviewStatuses = new()
    {
        PlannedProjectReviewStatus.Novo,
        PlannedProjectReviewStatus.Prihvaceno,
        PlannedProjectReviewStatus.Odbijeno,
        PlannedProjectReviewStatus.Ignorirano,
        PlannedProjectReviewStatus.Promijenjeno,
    };

    private readonly DreamDwellContext _db;
    private readonly IPlannedProjectImportService _importService;

    public PlannedProjectController(DreamDwellContext db, IPlannedProjectImportService importService)
    {
        _db = db;
        _importService = importService;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Sources
    // ─────────────────────────────────────────────────────────────────────────

    [HttpGet("sources")]
    public async Task<ActionResult<List<PlannedProjectSourceDto>>> GetSources(CancellationToken ct)
    {
        var sources = await _db.PlannedProjectSources
            .AsNoTracking()
            .OrderBy(s => s.Id)
            .ToListAsync(ct);

        var counts = await _db.PlannedProjectCandidates
            .GroupBy(c => c.SourceId)
            .Select(g => new { SourceId = g.Key, Total = g.Count() })
            .ToDictionaryAsync(x => x.SourceId, x => x.Total, ct);

        // RawCategory values that fell through to 'planned-other' per source —
        // the signal that the source's CategoryMapping needs extending. The
        // Manager warns on these so unmapped categories are never silent.
        var unmapped = await _db.PlannedProjectCandidates
            .Where(c => c.CategoryKey == "planned-other" && c.RawCategory != null)
            .GroupBy(c => new { c.SourceId, c.RawCategory })
            .Select(g => new { g.Key.SourceId, g.Key.RawCategory })
            .ToListAsync(ct);
        var unmappedBySource = unmapped.GroupBy(x => x.SourceId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.RawCategory!).Distinct().OrderBy(x => x).ToList());

        return sources.Select(s => ToSourceDto(s,
            counts.GetValueOrDefault(s.Id),
            unmappedBySource.GetValueOrDefault(s.Id, new List<string>()))).ToList();
    }

    [HttpPost("sources")]
    public async Task<ActionResult<PlannedProjectSourceDto>> CreateSource([FromBody] PlannedProjectSourceUpsertDto dto, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(dto.Name)) return BadRequest("Name je obavezan.");
        if (string.IsNullOrWhiteSpace(dto.Url)) return BadRequest("Url je obavezan.");
        if (RadiusError(dto.ReportRadiusMeters) is { } radiusError) return BadRequest(radiusError);

        var entity = new PlannedProjectSource
        {
            Name = dto.Name.Trim(),
            SourceType = string.IsNullOrWhiteSpace(dto.SourceType) ? "arcgis" : dto.SourceType.Trim(),
            Url = dto.Url.Trim(),
            QueryParams = dto.QueryParams,
            FieldMapping = dto.FieldMapping ?? new(),
            CategoryMapping = dto.CategoryMapping ?? new(),
            StatusMapping = dto.StatusMapping ?? new(),
            DefaultConfidence = string.IsNullOrWhiteSpace(dto.DefaultConfidence) ? "medium" : dto.DefaultConfidence,
            IsEnabled = dto.IsEnabled,
            Notes = dto.Notes,
            ReportRadiusMeters = dto.ReportRadiusMeters ?? PlannedProjectReport.DefaultRadiusMeters,
            ReportCitation = string.IsNullOrWhiteSpace(dto.ReportCitation) ? null : dto.ReportCitation.Trim(),
        };
        _db.PlannedProjectSources.Add(entity);
        await _db.SaveChangesAsync(ct);
        return Ok(ToSourceDto(entity, 0, new List<string>()));
    }

    [HttpPut("sources/{id:long}")]
    public async Task<ActionResult<PlannedProjectSourceDto>> UpdateSource(long id, [FromBody] PlannedProjectSourceUpsertDto dto, CancellationToken ct)
    {
        if (RadiusError(dto.ReportRadiusMeters) is { } radiusError) return BadRequest(radiusError);

        var entity = await _db.PlannedProjectSources.FindAsync(new object?[] { id }, ct);
        if (entity == null) return NotFound();

        entity.Name = string.IsNullOrWhiteSpace(dto.Name) ? entity.Name : dto.Name.Trim();
        entity.SourceType = string.IsNullOrWhiteSpace(dto.SourceType) ? entity.SourceType : dto.SourceType.Trim();
        entity.Url = string.IsNullOrWhiteSpace(dto.Url) ? entity.Url : dto.Url.Trim();
        entity.QueryParams = dto.QueryParams ?? entity.QueryParams;
        entity.FieldMapping = dto.FieldMapping ?? entity.FieldMapping;
        entity.CategoryMapping = dto.CategoryMapping ?? entity.CategoryMapping;
        entity.StatusMapping = dto.StatusMapping ?? entity.StatusMapping;
        entity.DefaultConfidence = string.IsNullOrWhiteSpace(dto.DefaultConfidence) ? entity.DefaultConfidence : dto.DefaultConfidence;
        entity.IsEnabled = dto.IsEnabled;
        entity.Notes = dto.Notes;
        // Polje koje klijent ne pošalje ostaje kakvo jest — inače bi stari
        // Manager (ili prekidač „Uključen", koji šalje cijeli DTO) tiho vratio
        // radijus na zadani i obrisao navod izvora.
        if (dto.ReportRadiusMeters.HasValue) entity.ReportRadiusMeters = dto.ReportRadiusMeters.Value;
        if (dto.ReportCitation != null)
            entity.ReportCitation = string.IsNullOrWhiteSpace(dto.ReportCitation) ? null : dto.ReportCitation.Trim();
        entity.UpdatedAt = DateTime.UtcNow;

        await _db.SaveChangesAsync(ct);
        return Ok(ToSourceDto(entity, 0, new List<string>()));
    }

    [HttpDelete("sources/{id:long}")]
    public async Task<IActionResult> DeleteSource(long id, CancellationToken ct)
    {
        var entity = await _db.PlannedProjectSources.FindAsync(new object?[] { id }, ct);
        if (entity == null) return NotFound();

        // A source with candidates is not deletable: the candidates are the
        // audit trail, and the FK would otherwise cascade-or-fail. Tell the
        // caller plainly instead.
        var hasCandidates = await _db.PlannedProjectCandidates.AnyAsync(c => c.SourceId == id, ct);
        if (hasCandidates)
            return Conflict("Izvor ima kandidate i ne može se obrisati. Obrišite ili premjestite kandidate prvo.");

        _db.PlannedProjectSources.Remove(entity);
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Import
    // ─────────────────────────────────────────────────────────────────────────

    [HttpPost("sources/{id:long}/run")]
    public async Task<ActionResult<ImportRunResultDto>> RunSource(long id, CancellationToken ct)
    {
        var result = await _importService.RunAsync(id, ct);
        return Ok(ToRunDto(result));
    }

    [HttpPost("run-all")]
    public async Task<ActionResult<Dictionary<long, ImportRunResultDto>>> RunAll(CancellationToken ct)
    {
        var results = await _importService.RunAllAsync(ct);
        return Ok(results.ToDictionary(kv => kv.Key, kv => ToRunDto(kv.Value)));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Candidates
    // ─────────────────────────────────────────────────────────────────────────

    [HttpGet("candidates")]
    public async Task<ActionResult<object>> GetCandidates(
        [FromQuery] string? reviewStatus,
        [FromQuery] long? sourceId,
        [FromQuery] string? categoryKey,
        [FromQuery] string? q,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default)
    {
        if (page < 1) page = 1;
        if (pageSize < 1) pageSize = 50;
        if (pageSize > 200) pageSize = 200;

        // Default the queue to what an operator actually works: new + changed.
        var statuses = ParseStatuses(reviewStatus);
        if (statuses == null) statuses = new() { PlannedProjectReviewStatus.Novo, PlannedProjectReviewStatus.Promijenjeno };

        var query = _db.PlannedProjectCandidates.AsNoTracking();
        if (statuses.Count > 0) query = query.Where(c => statuses.Contains(c.ReviewStatus));
        if (sourceId.HasValue) query = query.Where(c => c.SourceId == sourceId.Value);
        if (!string.IsNullOrWhiteSpace(categoryKey)) query = query.Where(c => c.CategoryKey == categoryKey);
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(c => EF.Functions.ILike(c.Title, $"%{q}%"));

        var total = await query.CountAsync(ct);
        var items = await query
            .OrderByDescending(c => c.FirstSeenAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Join(_db.PlannedProjectSources.AsNoTracking(),
                  c => c.SourceId, s => s.Id,
                  (c, s) => new { c, SourceName = s.Name })
            .ToListAsync(ct);

        var dtos = items.Select(x => ToListDto(x.c, x.SourceName)).ToList();
        return Ok(new { items = dtos, total, page, pageSize });
    }

    [HttpGet("candidates/{id:long}")]
    public async Task<ActionResult<PlannedProjectCandidateDetailDto>> GetCandidate(long id, CancellationToken ct)
    {
        var row = await _db.PlannedProjectCandidates
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Id == id, ct);
        if (row == null) return NotFound();

        var sourceName = await _db.PlannedProjectSources
            .AsNoTracking()
            .Where(s => s.Id == row.SourceId)
            .Select(s => s.Name)
            .FirstOrDefaultAsync(ct);

        return Ok(ToDetailDto(row, sourceName));
    }

    [HttpPut("candidates/{id:long}")]
    public async Task<ActionResult<PlannedProjectCandidateDetailDto>> UpdateCandidate(long id, [FromBody] CandidateUpdateDto dto, CancellationToken ct)
    {
        var row = await _db.PlannedProjectCandidates.FirstOrDefaultAsync(c => c.Id == id, ct);
        if (row == null) return NotFound();

        if (dto.Title != null) row.Title = dto.Title;
        if (!string.IsNullOrWhiteSpace(dto.CategoryKey)) row.CategoryKey = dto.CategoryKey;
        if (!string.IsNullOrWhiteSpace(dto.Status)) row.Status = dto.Status;
        if (dto.IsNegativeOverride.HasValue) row.IsNegativeOverride = dto.IsNegativeOverride;
        if (dto.LocationText != null) row.LocationText = dto.LocationText;

        // Operator location correction: clear geom so the DB trigger rebuilds it
        // from the new Lat/Lon (the trigger only fills geom when it is NULL).
        if (dto.Lat.HasValue && dto.Lon.HasValue)
        {
            row.Lat = dto.Lat;
            row.Lon = dto.Lon;
            row.Geom4326 = null;
            row.LocationPrecision = "street";
        }

        await _db.SaveChangesAsync(ct);

        var sourceName = await _db.PlannedProjectSources
            .AsNoTracking().Where(s => s.Id == row.SourceId).Select(s => s.Name).FirstOrDefaultAsync(ct);
        return Ok(ToDetailDto(row, sourceName));
    }

    [HttpPost("candidates/{id:long}/review")]
    public async Task<IActionResult> ReviewCandidate(long id, [FromBody] CandidateReviewDto dto, CancellationToken ct)
    {
        if (!AllowedReviewStatuses.Contains(dto.ReviewStatus))
            return BadRequest($"Nepoznat ReviewStatus: {dto.ReviewStatus}");

        var row = await _db.PlannedProjectCandidates.FirstOrDefaultAsync(c => c.Id == id, ct);
        if (row == null) return NotFound();

        ApplyReview(row, dto.ReviewStatus, dto.Note);
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    [HttpPost("candidates/bulk-review")]
    public async Task<IActionResult> BulkReview([FromBody] BulkReviewDto dto, CancellationToken ct)
    {
        if (!AllowedReviewStatuses.Contains(dto.ReviewStatus))
            return BadRequest($"Nepoznat ReviewStatus: {dto.ReviewStatus}");
        if (dto.Ids == null || dto.Ids.Length == 0) return BadRequest("Ids su obavezni.");

        var rows = await _db.PlannedProjectCandidates
            .Where(c => dto.Ids.Contains(c.Id))
            .ToListAsync(ct);
        foreach (var row in rows) ApplyReview(row, dto.ReviewStatus, dto.Note);

        await _db.SaveChangesAsync(ct);
        return Ok(new { reviewed = rows.Count });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Summary
    // ─────────────────────────────────────────────────────────────────────────

    [HttpGet("summary")]
    public async Task<ActionResult<CandidateSummaryDto>> GetSummary(CancellationToken ct)
    {
        var byStatus = await _db.PlannedProjectCandidates
            .GroupBy(c => c.ReviewStatus)
            .Select(g => new { Status = g.Key, Count = g.Count() })
            .ToListAsync(ct);

        var bySource = await (
            from c in _db.PlannedProjectCandidates
            join s in _db.PlannedProjectSources on c.SourceId equals s.Id
            group c by new { s.Id, s.Name } into g
            select new
            {
                g.Key.Id,
                g.Key.Name,
                Total = g.Count(),
                Statuses = g.GroupBy(x => x.ReviewStatus).Select(x => new { Status = x.Key, Count = x.Count() }).ToList(),
            }
        ).ToListAsync(ct);

        var dto = new CandidateSummaryDto
        {
            ByStatus = byStatus.ToDictionary(x => x.Status, x => x.Count),
            BySource = bySource.Select(s => new SourceSummaryRow
            {
                SourceId = s.Id,
                Name = s.Name,
                Total = s.Total,
                ByStatus = s.Statuses.ToDictionary(x => x.Status, x => x.Count),
            }).OrderBy(s => s.SourceId).ToList(),
        };
        return Ok(dto);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────────────────

    private void ApplyReview(PlannedProjectCandidate row, string reviewStatus, string? note)
    {
        row.ReviewStatus = reviewStatus;
        row.ReviewNote = note;
        row.ReviewedBy = OperatorName();
        row.ReviewedAt = DateTime.UtcNow;
    }

    private string OperatorName()
        => User.Claims.FirstOrDefault(c => c.Type == "preferred_username")?.Value
           ?? User.Identity?.Name
           ?? "operater";

    /// <summary>Ista granica kao DB CHECK, ali s porukom umjesto 500 iz baze.</summary>
    private static string? RadiusError(int? radius)
        => radius is { } r && (r < PlannedProjectReport.MinRadiusMeters || r > PlannedProjectReport.MaxRadiusMeters)
            ? $"ReportRadiusMeters mora biti između {PlannedProjectReport.MinRadiusMeters} i {PlannedProjectReport.MaxRadiusMeters} m."
            : null;

    private static List<string>? ParseStatuses(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        return raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                  .Where(s => AllowedReviewStatuses.Contains(s))
                  .ToList();
    }

    private static PlannedProjectSourceDto ToSourceDto(PlannedProjectSource s, int candidateCount, List<string> unmapped) => new()
    {
        Id = s.Id,
        Name = s.Name,
        SourceType = s.SourceType,
        Url = s.Url,
        QueryParams = s.QueryParams,
        FieldMapping = s.FieldMapping,
        CategoryMapping = s.CategoryMapping,
        StatusMapping = s.StatusMapping,
        DefaultConfidence = s.DefaultConfidence,
        IsEnabled = s.IsEnabled,
        Notes = s.Notes,
        ReportRadiusMeters = s.ReportRadiusMeters,
        ReportCitation = s.ReportCitation,
        LastRunAt = s.LastRunAt,
        LastRunStatus = s.LastRunStatus,
        LastRunMessage = s.LastRunMessage,
        LastRunFound = s.LastRunFound,
        LastRunNew = s.LastRunNew,
        LastRunChanged = s.LastRunChanged,
        CandidateCount = candidateCount,
        UnmappedCategories = unmapped,
        CreatedAt = s.CreatedAt,
        UpdatedAt = s.UpdatedAt,
    };

    private static PlannedProjectCandidateListDto ToListDto(PlannedProjectCandidate c, string? sourceName) => new()
    {
        Id = c.Id,
        SourceId = c.SourceId,
        SourceName = sourceName,
        ExternalId = c.ExternalId,
        Title = c.Title,
        CategoryKey = c.CategoryKey,
        RawCategory = c.RawCategory,
        Status = c.Status,
        RawStatus = c.RawStatus,
        LocationText = c.LocationText,
        Lat = c.Lat,
        Lon = c.Lon,
        HasGeometry = c.Geom4326 != null || (c.Lat.HasValue && c.Lon.HasValue),
        LocationPrecision = c.LocationPrecision,
        PlannedYear = c.PlannedYear,
        EstimatedValueEur = c.EstimatedValueEur,
        SourceUrl = c.SourceUrl,
        ReviewStatus = c.ReviewStatus,
        FirstSeenAt = c.FirstSeenAt,
        LastSeenAt = c.LastSeenAt,
    };

    private static PlannedProjectCandidateDetailDto ToDetailDto(PlannedProjectCandidate c, string? sourceName)
    {
        var dto = new PlannedProjectCandidateDetailDto();
        CopyToList(dto, c, sourceName);
        dto.Description = c.Description;
        dto.ReviewedBy = c.ReviewedBy;
        dto.ReviewedAt = c.ReviewedAt;
        dto.ReviewNote = c.ReviewNote;
        dto.IsNegativeOverride = c.IsNegativeOverride;
        dto.SettlementId = c.SettlementId;
        dto.OpcinaId = c.OpcinaId;
        dto.SourceDate = c.SourceDate;
        dto.ContentHash = c.ContentHash;
        dto.RawJson = c.RawJson;
        return dto;
    }

    private static void CopyToList(PlannedProjectCandidateListDto dto, PlannedProjectCandidate c, string? sourceName)
    {
        dto.Id = c.Id;
        dto.SourceId = c.SourceId;
        dto.SourceName = sourceName;
        dto.ExternalId = c.ExternalId;
        dto.Title = c.Title;
        dto.CategoryKey = c.CategoryKey;
        dto.RawCategory = c.RawCategory;
        dto.Status = c.Status;
        dto.RawStatus = c.RawStatus;
        dto.LocationText = c.LocationText;
        dto.Lat = c.Lat;
        dto.Lon = c.Lon;
        dto.HasGeometry = c.Geom4326 != null || (c.Lat.HasValue && c.Lon.HasValue);
        dto.LocationPrecision = c.LocationPrecision;
        dto.PlannedYear = c.PlannedYear;
        dto.EstimatedValueEur = c.EstimatedValueEur;
        dto.SourceUrl = c.SourceUrl;
        dto.ReviewStatus = c.ReviewStatus;
        dto.FirstSeenAt = c.FirstSeenAt;
        dto.LastSeenAt = c.LastSeenAt;
    }

    private static ImportRunResultDto ToRunDto(ImportRunResult r) => new()
    {
        Status = r.Status,
        Message = r.Message,
        Found = r.Found,
        New = r.New,
        Changed = r.Changed,
        Skipped = r.Skipped,
    };
}
