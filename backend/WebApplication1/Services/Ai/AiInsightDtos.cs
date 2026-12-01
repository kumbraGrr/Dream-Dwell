using System.Text.Json.Serialization;

namespace DreamDwell.Services.Ai;

/// <summary>
/// Payload sent from the frontend "Zatraži AI tumačenje" CTA. Mirrors the
/// data we surface in <c>ScoreResults.js</c> so the LLM has a complete
/// picture of what the user is looking at.
/// </summary>
public record AiInsightRequest(
    string? H3Index,
    string? ScoringVersion,
    string? Language,
    string? Address,
    double? TotalScore,
    double? OverallPercentile,
    string? PrimaryZoneKey,
    Dictionary<string, double>? ZonePercentiles,
    List<AiCategoryDto>? TopCategories,
    List<AiCategoryDto>? WeakCategories,
    List<AiInfoZoneDto>? InfoOnlyZones,
    /// <summary>Optional client-supplied location label (e.g. settlement). Helpful for grounding the AI in geography.</summary>
    string? Settlement,
    /// <summary>Human zone name for primary zone (e.g. "Grad Zagreb"), not the technical key.</summary>
    string? PrimaryZoneLabel = null,
    /// <summary>Rule-based verdict paragraph from the UI (same language as request) — model expands on it.</summary>
    string? InterpretationSummary = null,
    /// <summary>Plain-text explanation when city vs county percentiles diverge.</summary>
    string? PercentileGapNote = null,
    /// <summary>Map zone keys → UI labels for percentiles block.</summary>
    Dictionary<string, string>? ZoneDisplayLabels = null,
    /// <summary>Wider scored category list with counts/distances (user-facing names in <see cref="AiCategoryDto.Name"/>).</summary>
    List<AiCategoryDto>? ScoredCategoriesOverview = null,
    /// <summary>Negative-impact (environmental risk) categories the user sees as high/medium.</summary>
    List<AiCategoryDto>? RiskCategories = null,
    /// <summary>Approximate POI count from the map — grounding only, not exact census.</summary>
    int? ApproximatePoiCount = null);

public record AiCategoryDto(
    string Name,
    double? Score,
    string? CategoryKey = null,
    int? ItemCount = null,
    double? NearestKm = null);

/// <summary>Selected info-only context the user already sees in Details/Report (zone status, planned use, etc).</summary>
public record AiInfoZoneDto(string Category, string? Title, string? Status);

public record AiInsightResponse(
    bool Cached,
    string Text,
    string Language,
    string Model,
    string PromptVersion,
    DateTime GeneratedAt,
    int? TokensIn,
    int? TokensOut
);

/// <summary>Internal record for cache rows.</summary>
public record AiInsightCacheRow(
    string CacheKey,
    string H3Index,
    string ScoringVersion,
    string PromptVersion,
    string Language,
    string PayloadHash,
    string InsightText,
    string Model,
    int? TokensIn,
    int? TokensOut,
    DateTime CreatedAt,
    DateTime ExpiresAt
);

/// <summary>Strongly-typed view of the <c>Ai</c> appsettings section.</summary>
public class AiOptions
{
    public const string SectionName = "Ai";

    /// <summary>Currently only "OpenAI" is shipped; interface is pluggable.</summary>
    public string Provider { get; set; } = "OpenAI";

    /// <summary>OpenAI / Azure-OpenAI / OpenAI-compatible base URL.</summary>
    public string BaseUrl { get; set; } = "https://api.openai.com/v1/";

    /// <summary>Model id, e.g. "gpt-4o-mini". Cheap default keeps the per-call cost trivial.</summary>
    public string Model { get; set; } = "gpt-4o-mini";

    /// <summary>API key — DO NOT commit. Pull via env (`Ai__ApiKey`) or user-secrets.</summary>
    public string? ApiKey { get; set; }

    public int MaxTokens { get; set; } = 600;
    public double Temperature { get; set; } = 0.4;

    /// <summary>Cache TTL for generated insights. 24h is a sane default — same hex changes rarely.</summary>
    public int CacheTtlHours { get; set; } = 24;

    /// <summary>Bumped whenever the prompt template changes — invalidates the cache.</summary>
    public string PromptVersion { get; set; } = "v1";

    /// <summary>HTTP timeout for the upstream call (seconds).</summary>
    public int TimeoutSeconds { get; set; } = 30;

    /// <summary>If false, /api/ai/insight returns 503 until a key is configured. Avoids surprise charges.</summary>
    public bool Enabled { get; set; } = false;
}
