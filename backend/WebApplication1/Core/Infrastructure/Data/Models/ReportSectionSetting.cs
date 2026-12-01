using System.ComponentModel.DataAnnotations;

namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Per-section on/off switch for the generated location report (DOCX + PDF).
/// The frontend owns the canonical catalog of section keys
/// (Fronted/dream-dwell/src/config/reportSections.js); this table stores only
/// overrides. Unknown keys are ignored by the generators; missing rows mean
/// "enabled" (catalog default).
/// </summary>
public class ReportSectionSetting
{
    public int Id { get; set; }

    /// <summary>Stable key from the frontend catalog (e.g. "swot", "noise").</summary>
    [Required]
    [MaxLength(100)]
    public string SectionKey { get; set; } = string.Empty;

    /// <summary>false = section is excluded from generated reports.</summary>
    public bool IsEnabled { get; set; } = true;

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
