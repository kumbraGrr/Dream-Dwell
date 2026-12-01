using System.ComponentModel.DataAnnotations;
using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace DreamDwell.Controllers;

/// <summary>
/// Report section visibility: which podnaslovi (subsections) of the generated
/// location report (DOCX + PDF) are included.
///
/// The catalog of sections lives in the frontend
/// (src/config/reportSections.js). This API stores only overrides: a row with
/// IsEnabled=false removes that section from every generated report; a missing
/// row means the catalog default (enabled).
/// </summary>
[Route("api/[controller]")]
[ApiController]
[Authorize]
public class ReportSectionsController : ControllerBase
{
    private readonly DreamDwellContext _context;

    public ReportSectionsController(DreamDwellContext context)
    {
        _context = context;
    }

    public class ReportSectionDto
    {
        public string SectionKey { get; set; } = string.Empty;
        public bool IsEnabled { get; set; }
    }

    /// <summary>All stored overrides. Absent keys = catalog default (enabled).</summary>
    [HttpGet]
    [ProducesResponseType(typeof(List<ReportSectionDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<ReportSectionDto>>> GetAll(CancellationToken cancellationToken) =>
        Ok(await LoadAllAsync(cancellationToken));

    /// <summary>
    /// Sami retci, bez omota akcijskog rezultata.
    ///
    /// <c>Save</c> treba isti popis. Omatanje <c>GetAll()</c> u još jedan
    /// <c>Ok(...)</c> serijalizira OMOT, pa klijent dobije
    /// <c>{"result":{...},"value":null}</c> umjesto polja — a to je bila prava
    /// greška: spremanje u Manageru izgleda uspješno, ali frontend keš u
    /// <c>reportSections.js</c> prima samo polje, pa tiho zadrži konfiguraciju
    /// od PRIJE spremanja. Svaki DOCX/PDF generiran u toj sesiji preglednika
    /// još uvijek sadrži sekciju koju je operater upravo ugasio.
    /// </summary>
    private async Task<List<ReportSectionDto>> LoadAllAsync(CancellationToken cancellationToken)
    {
        var rows = await _context.ReportSectionSettings
            .AsNoTracking()
            .OrderBy(r => r.SectionKey)
            .ToListAsync(cancellationToken);

        return rows
            .Select(r => new ReportSectionDto
            {
                SectionKey = r.SectionKey,
                IsEnabled = r.IsEnabled,
            })
            .ToList();
    }

    /// <summary>
    /// Upsert a batch of overrides. Keys not present in the catalog are stored
    /// anyway (harmless — generators ignore unknown keys) so a frontend catalog
    /// rollback/forward never loses settings.
    /// </summary>
    [HttpPut]
    [ProducesResponseType(typeof(List<ReportSectionDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<List<ReportSectionDto>>> Save(
        [FromBody] List<ReportSectionDto> sections,
        CancellationToken cancellationToken)
    {
        if (sections is null || sections.Count == 0)
            return BadRequest("Empty payload.");

        if (sections.Any(s => string.IsNullOrWhiteSpace(s.SectionKey) || s.SectionKey.Length > 100))
            return BadRequest("Every entry needs a SectionKey (1–100 chars).");

        // Deduplicate by key, last write wins.
        var byKey = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var s in sections)
            byKey[s.SectionKey.Trim()] = s.IsEnabled;

        var keys = byKey.Keys.ToList();
        var existing = await _context.ReportSectionSettings
            .Where(r => keys.Contains(r.SectionKey))
            .ToDictionaryAsync(r => r.SectionKey, StringComparer.Ordinal, cancellationToken);

        foreach (var (key, enabled) in byKey)
        {
            if (existing.TryGetValue(key, out var row))
            {
                row.IsEnabled = enabled;
                row.UpdatedAt = DateTime.UtcNow;
            }
            else
            {
                _context.ReportSectionSettings.Add(new ReportSectionSetting
                {
                    SectionKey = key,
                    IsEnabled = enabled,
                    UpdatedAt = DateTime.UtcNow,
                });
            }
        }

        await _context.SaveChangesAsync(cancellationToken);

        // Isti oblik kao GET: golo polje. Frontend ovim odgovorom zamjenjuje
        // svoj keš, pa mora biti polje — vidi LoadAllAsync.
        return Ok(await LoadAllAsync(cancellationToken));
    }
}
