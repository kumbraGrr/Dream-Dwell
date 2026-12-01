namespace DreamDwell.Services.Ai;

/// <summary>
/// Postgres-backed cache for generated AI insights. Keyed by H3 hex + scoring
/// version + prompt version + language + payload hash so any change in input
/// (e.g. a different category mix) regenerates the answer.
/// </summary>
public interface IAiInsightCache
{
    Task<AiInsightCacheRow?> GetAsync(string cacheKey, string payloadHash, CancellationToken ct);

    Task UpsertAsync(AiInsightCacheRow row, CancellationToken ct);
}
