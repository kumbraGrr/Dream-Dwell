using Dapper;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace DreamDwell.Services.Ai;

/// <summary>
/// Dapper / Npgsql cache writer. We keep this trivial — the only complication
/// is honouring <c>expires_at</c> and the payload-hash invalidation so we don't
/// serve stale answers when the underlying scoring inputs shift.
/// </summary>
public class AiInsightCache : IAiInsightCache
{
    private readonly string _conn;
    private readonly ILogger<AiInsightCache> _log;

    public AiInsightCache(IConfiguration cfg, ILogger<AiInsightCache> log)
    {
        _conn = cfg.GetConnectionString("DreamDwellDatabase")
            ?? throw new InvalidOperationException("Connection string 'DreamDwellDatabase' nedostaje.");
        _log = log;
    }

    public async Task<AiInsightCacheRow?> GetAsync(string cacheKey, string payloadHash, CancellationToken ct)
    {
        const string sql = """
            SELECT
                cache_key       AS CacheKey,
                h3_index        AS H3Index,
                scoring_version AS ScoringVersion,
                prompt_version  AS PromptVersion,
                language        AS Language,
                payload_hash    AS PayloadHash,
                insight_text    AS InsightText,
                model           AS Model,
                tokens_in       AS TokensIn,
                tokens_out      AS TokensOut,
                created_at      AS CreatedAt,
                expires_at      AS ExpiresAt
            FROM ai_insight_cache
            WHERE cache_key = @CacheKey
              AND payload_hash = @PayloadHash
              AND expires_at > NOW()
            LIMIT 1;
            """;
        try
        {
            await using var conn = new NpgsqlConnection(_conn);
            await conn.OpenAsync(ct).ConfigureAwait(false);
            var row = await conn.QueryFirstOrDefaultAsync<AiInsightCacheRow>(
                new CommandDefinition(sql, new { CacheKey = cacheKey, PayloadHash = payloadHash }, cancellationToken: ct))
                .ConfigureAwait(false);
            return row;
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            // Tablica još nije primijenjena (create-ai-insight-cache-table.sql) — degradiraj na cache-miss.
            _log.LogWarning("ai_insight_cache tablica ne postoji; cache je preskočen. Pokreni create-ai-insight-cache-table.sql.");
            return null;
        }
    }

    public async Task UpsertAsync(AiInsightCacheRow row, CancellationToken ct)
    {
        const string sql = """
            INSERT INTO ai_insight_cache (
                cache_key, h3_index, scoring_version, prompt_version, language,
                payload_hash, insight_text, model, tokens_in, tokens_out,
                created_at, expires_at
            ) VALUES (
                @CacheKey, @H3Index, @ScoringVersion, @PromptVersion, @Language,
                @PayloadHash, @InsightText, @Model, @TokensIn, @TokensOut,
                @CreatedAt, @ExpiresAt
            )
            ON CONFLICT (cache_key) DO UPDATE SET
                payload_hash = EXCLUDED.payload_hash,
                insight_text = EXCLUDED.insight_text,
                model        = EXCLUDED.model,
                tokens_in    = EXCLUDED.tokens_in,
                tokens_out   = EXCLUDED.tokens_out,
                created_at   = EXCLUDED.created_at,
                expires_at   = EXCLUDED.expires_at;
            """;
        try
        {
            await using var conn = new NpgsqlConnection(_conn);
            await conn.OpenAsync(ct).ConfigureAwait(false);
            await conn.ExecuteAsync(new CommandDefinition(sql, row, cancellationToken: ct)).ConfigureAwait(false);
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            _log.LogWarning("ai_insight_cache tablica ne postoji; cache nije zapisan. Pokreni create-ai-insight-cache-table.sql.");
        }
    }
}
