using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace DreamDwell.Services.Ai;

/// <summary>
/// Orchestrator: builds the prompt, consults the cache, calls the underlying
/// LLM provider (<see cref="IAiInsightProvider"/>) on a miss, and persists the
/// answer. The provider and cache are pluggable so we can swap to Anthropic /
/// Azure / local Ollama without touching the controller.
/// </summary>
public class AiInsightService : IAiInsightService
{
    private readonly IAiInsightProvider _provider;
    private readonly IAiInsightCache _cache;
    private readonly AiOptions _opts;
    private readonly ILogger<AiInsightService> _log;

    public AiInsightService(
        IAiInsightProvider provider,
        IAiInsightCache cache,
        IOptions<AiOptions> opts,
        ILogger<AiInsightService> log)
    {
        _provider = provider;
        _cache = cache;
        _opts = opts.Value;
        _log = log;
    }

    public async Task<AiInsightResponse> GetInsightAsync(AiInsightRequest req, CancellationToken ct)
    {
        if (!_opts.Enabled)
            throw new InvalidOperationException("AI tumačenje je onemogućeno (Ai:Enabled = false). Postavi key i flag u appsettings.");

        var lang = NormalizeLanguage(req.Language);
        var scoringVersion = string.IsNullOrWhiteSpace(req.ScoringVersion) ? "unknown" : req.ScoringVersion!;
        var h3 = string.IsNullOrWhiteSpace(req.H3Index) ? "no_h3" : req.H3Index!;
        var cacheKey = $"{h3}|{scoringVersion}|{_opts.PromptVersion}|{lang}";
        var payloadHash = ComputePayloadHash(req, lang);

        var cached = await _cache.GetAsync(cacheKey, payloadHash, ct).ConfigureAwait(false);
        if (cached != null)
        {
            _log.LogDebug("AI insight cache HIT {Key}", cacheKey);
            return new AiInsightResponse(
                Cached: true,
                Text: cached.InsightText,
                Language: cached.Language,
                Model: cached.Model,
                PromptVersion: cached.PromptVersion,
                GeneratedAt: cached.CreatedAt,
                TokensIn: cached.TokensIn,
                TokensOut: cached.TokensOut);
        }

        var (system, user) = BuildPrompts(req, lang);
        var result = await _provider.GenerateAsync(system, user, ct).ConfigureAwait(false);
        var generatedAt = DateTime.UtcNow;
        var expiresAt = generatedAt.AddHours(Math.Max(1, _opts.CacheTtlHours));

        await _cache.UpsertAsync(new AiInsightCacheRow(
            CacheKey: cacheKey,
            H3Index: h3,
            ScoringVersion: scoringVersion,
            PromptVersion: _opts.PromptVersion,
            Language: lang,
            PayloadHash: payloadHash,
            InsightText: result.Text,
            Model: _provider.ModelId,
            TokensIn: result.TokensIn,
            TokensOut: result.TokensOut,
            CreatedAt: generatedAt,
            ExpiresAt: expiresAt
        ), ct).ConfigureAwait(false);

        return new AiInsightResponse(
            Cached: false,
            Text: result.Text,
            Language: lang,
            Model: _provider.ModelId,
            PromptVersion: _opts.PromptVersion,
            GeneratedAt: generatedAt,
            TokensIn: result.TokensIn,
            TokensOut: result.TokensOut);
    }

    private static string NormalizeLanguage(string? raw)
    {
        var v = (raw ?? "hr").Trim().ToLowerInvariant();
        return v switch
        {
            "en" or "en-us" or "en-gb" => "en",
            _ => "hr",
        };
    }

    /// <summary>
    /// Stable SHA-256 over the input fields the prompt actually depends on, so a
    /// score nudge or a reshuffled top/weak list invalidates the cache entry
    /// even though the cache key (h3 + version + lang) didn't change.
    /// </summary>
    private static string ComputePayloadHash(AiInsightRequest r, string lang)
    {
        var canonical = JsonSerializer.Serialize(new
        {
            lang,
            score = Round(r.TotalScore, 2),
            pct = Round(r.OverallPercentile, 1),
            primary = r.PrimaryZoneKey,
            primaryLbl = r.PrimaryZoneLabel,
            interp = r.InterpretationSummary,
            gap = r.PercentileGapNote,
            zoneLbl = r.ZoneDisplayLabels?
                .OrderBy(kv => kv.Key, StringComparer.Ordinal)
                .Select(kv => new { k = kv.Key, v = kv.Value })
                .ToList(),
            zones = r.ZonePercentiles?
                .OrderBy(kv => kv.Key, StringComparer.Ordinal)
                .Select(kv => new { k = kv.Key, v = Round(kv.Value, 1) })
                .ToList(),
            top = r.TopCategories?.Select(c => new { c.Name, c.CategoryKey, s = Round(c.Score, 1), c.ItemCount, d = Round(c.NearestKm, 2) }).ToList(),
            weak = r.WeakCategories?.Select(c => new { c.Name, c.CategoryKey, s = Round(c.Score, 1), c.ItemCount, d = Round(c.NearestKm, 2) }).ToList(),
            overview = r.ScoredCategoriesOverview?.Select(c => new { c.Name, c.CategoryKey, s = Round(c.Score, 1), c.ItemCount, d = Round(c.NearestKm, 2) }).ToList(),
            risks = r.RiskCategories?.Select(c => new { c.Name, c.CategoryKey, s = Round(c.Score, 1) }).ToList(),
            poiApprox = r.ApproximatePoiCount,
            zones2 = r.InfoOnlyZones?
                .OrderBy(z => z.Category, StringComparer.Ordinal)
                .ThenBy(z => z.Title, StringComparer.Ordinal)
                .Select(z => new { z.Category, z.Title, z.Status })
                .ToList(),
            addr = r.Address,
            settlement = r.Settlement,
        });
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(canonical));
        return Convert.ToHexString(bytes);
    }

    private static double? Round(double? v, int digits) => v.HasValue ? Math.Round(v.Value, digits) : (double?)null;

    /// <summary>
    /// Builds (system, user) prompt pair. Keep all locale-specific phrasing
    /// here so we can A/B prompts without touching the provider adapter.
    /// </summary>
    private (string System, string User) BuildPrompts(AiInsightRequest r, string lang)
    {
        var ci = CultureInfo.InvariantCulture;

        if (lang == "hr")
        {
            const string system = """
                Ti si urbanistički analitičar za grad Zagreb i Zagrebačku županiju.
                Pišeš obogaćeni, ali stvaran zaključak o lokaciji na temelju
                strukturiranih podataka koje korisnik predaje. Pravila:
                - Piši hrvatski.
                - Oko 5 kratkih odlomaka, ukupno otprilike 200–280 riječi (dozvoljeno malo više ako ima puno kategorija).
                - Koristi NAZIVE KATEGORIJA TOČNO KAKO SU ZADANI (to su korisniku čitljivi nazivi).
                - Možeš povezivati teme koje nazivi kategorija impliciraju (npr. školstvo, prijevoz, zelenilo, buka, rizik)
                  s tipičnim očekivanjima kupaca/stanara, ALI ne izmišljaj konkretne objekte, ulice ili brojke koje nisu u podacima.
                - Kad su zadani broj stavaka u kategoriji ili najbliža udaljenost, smiješ ih jednom spomenuti kao kontekst širine ponude.
                - Razlikuj „šire područje (županija)" od „Grada Zagreba" kad se percentili razlikuju.
                - Ako postoji „Kontekst iz sučelja", uskladi se s njim i proširi ga dubinom — ne prepisuj ga riječ po riječ.
                - Bez marketinških floskula; ton neutralan i stručan.
                - Završi jednom rečenicom tko bi mogao zadovoljiti prioritete ove lokacije ili što provjeriti dalje (pravno/stanje objekta nije tvoja domena).
                """;
            var user = BuildUserPromptHr(r, ci);
            return (system, user);
        }

        const string systemEn = """
            You are an urban analyst covering the City of Zagreb and Zagreb County.
            You produce a richer but still factual verdict from structured user data. Rules:
            - Write English.
            - About 5 short paragraphs, roughly 200–280 words total (a bit more if many categories are listed).
            - Use CATEGORY LABELS exactly as provided (these are user-facing display names).
            - You may connect implied themes (schools, transit, greenery, noise, risk) to buyer/tenant expectations,
              but do not invent specific facilities, street names, or counts not present in the data.
            - When item counts or nearest distances are given for a category, you may mention them once as breadth-of-amenity context.
            - Distinguish "wider county area" from "City of Zagreb" when percentiles diverge.
            - If "Context from the UI" is present, align with and deepen it — do not copy it verbatim.
            - No marketing hype; neutral professional tone.
            - Close with one sentence on who might value this location or what to verify next (legal/building condition is out of scope).
            """;
        var userEn = BuildUserPromptEn(r, ci);
        return (systemEn, userEn);
    }

    private static string BuildUserPromptHr(AiInsightRequest r, CultureInfo ci)
    {
        var sb = new StringBuilder(2048);
        sb.AppendLine("Podaci o lokaciji:");
        if (!string.IsNullOrWhiteSpace(r.Address)) sb.AppendLine($"- Adresa: {r.Address}");
        if (!string.IsNullOrWhiteSpace(r.Settlement)) sb.AppendLine($"- Naselje / područje: {r.Settlement}");
        if (r.ApproximatePoiCount is > 0) sb.AppendLine($"- Približan broj točkastih sadržaja (POI) u prikazu na karti: {r.ApproximatePoiCount}");
        if (r.TotalScore.HasValue) sb.AppendLine($"- Ukupna ocjena (0–10): {r.TotalScore.Value.ToString("0.0", ci)}");
        if (r.OverallPercentile.HasValue)
            sb.AppendLine($"- Globalni percentil (Zagreb i okolica, Zagrebačka županija): bolji od {Math.Round(r.OverallPercentile.Value)} % lokacija");
        if (!string.IsNullOrWhiteSpace(r.PrimaryZoneKey))
        {
            var zhum = !string.IsNullOrWhiteSpace(r.PrimaryZoneLabel) ? r.PrimaryZoneLabel : r.PrimaryZoneKey;
            sb.AppendLine($"- Primarna zona (tehnički ključ {r.PrimaryZoneKey}): {zhum}");
        }
        if (r.ZonePercentiles is { Count: > 0 })
        {
            sb.AppendLine("- Percentili po zonama (koristi čitljive nazive kad su zadani):");
            foreach (var kv in r.ZonePercentiles!.OrderByDescending(x => x.Value))
            {
                var lbl = r.ZoneDisplayLabels != null && r.ZoneDisplayLabels.TryGetValue(kv.Key, out var ud) && !string.IsNullOrWhiteSpace(ud)
                    ? ud
                    : kv.Key;
                sb.AppendLine($"    · {lbl}: bolji od {Math.Round(kv.Value)} %");
            }
        }
        if (!string.IsNullOrWhiteSpace(r.InterpretationSummary))
        {
            sb.AppendLine();
            sb.AppendLine("Kontekst iz sučelja (pravilo-based sažetak — proširi i nadogradi, ne kopiraj doslovno):");
            sb.AppendLine(r.InterpretationSummary.Trim());
        }
        if (!string.IsNullOrWhiteSpace(r.PercentileGapNote))
        {
            sb.AppendLine();
            sb.AppendLine("Napomena o razlici percentila (grad vs. šire područje):");
            sb.AppendLine(r.PercentileGapNote.Trim());
        }
        if (r.ScoredCategoriesOverview is { Count: > 0 })
        {
            sb.AppendLine();
            sb.AppendLine("- Pregled kategorija u ocjeni (korisnički naziv | ocjena | broj stavaka ako postoji | najbliže u km zrakom ako postoji):");
            foreach (var c in r.ScoredCategoriesOverview)
                AppendCategoryPromptLineHr(sb, c, ci);
        }
        if (r.TopCategories is { Count: > 0 })
        {
            sb.AppendLine("- Najjače kategorije (akcent):");
            foreach (var c in r.TopCategories!) AppendCategoryPromptLineHr(sb, c, ci);
        }
        if (r.WeakCategories is { Count: > 0 })
        {
            sb.AppendLine("- Slabije kategorije (akcent):");
            foreach (var c in r.WeakCategories!) AppendCategoryPromptLineHr(sb, c, ci);
        }
        if (r.RiskCategories is { Count: > 0 })
        {
            sb.AppendLine("- Kategorije okolišnog / prostornog rizika (viša ocjena = veći izloženost u modelu):");
            foreach (var c in r.RiskCategories) AppendCategoryPromptLineHr(sb, c, ci);
        }
        if (r.InfoOnlyZones is { Count: > 0 })
        {
            sb.AppendLine("- Informativni slojevi (kontekst, ne ulaze u ocjenu):");
            foreach (var z in r.InfoOnlyZones!)
            {
                var bits = new List<string>();
                if (!string.IsNullOrWhiteSpace(z.Title)) bits.Add(z.Title!);
                if (!string.IsNullOrWhiteSpace(z.Status)) bits.Add(z.Status!);
                sb.AppendLine($"    · {z.Category}: {(bits.Count > 0 ? string.Join(" — ", bits) : "(bez detalja)")}");
            }
        }
        sb.AppendLine();
        sb.AppendLine("Napravi profesionalni zaključak prema gornjim pravilima sustava.");
        return sb.ToString();
    }

    private static void AppendCategoryPromptLineHr(StringBuilder sb, AiCategoryDto c, CultureInfo ci)
    {
        var core = $"{c.Name} ({c.Score?.ToString("0.0", ci) ?? "-"}/10)";
        var bits = new List<string> { core };
        if (c.ItemCount is > 0) bits.Add($"{c.ItemCount} stavaka u kategoriji");
        if (c.NearestKm is double nk && nk > 0 && !double.IsNaN(nk))
            bits.Add($"najbliže ≈ {nk.ToString("0.##", ci)} km (zrakom)");
        if (!string.IsNullOrWhiteSpace(c.CategoryKey)) bits.Add($"[ključ: {c.CategoryKey}]");
        sb.AppendLine($"    · {string.Join(" · ", bits)}");
    }

    private static string BuildUserPromptEn(AiInsightRequest r, CultureInfo ci)
    {
        var sb = new StringBuilder(2048);
        sb.AppendLine("Location data:");
        if (!string.IsNullOrWhiteSpace(r.Address)) sb.AppendLine($"- Address: {r.Address}");
        if (!string.IsNullOrWhiteSpace(r.Settlement)) sb.AppendLine($"- Settlement / area: {r.Settlement}");
        if (r.ApproximatePoiCount is > 0) sb.AppendLine($"- Approximate POI count visible on the map: {r.ApproximatePoiCount}");
        if (r.TotalScore.HasValue) sb.AppendLine($"- Total score (0–10): {r.TotalScore.Value.ToString("0.0", ci)}");
        if (r.OverallPercentile.HasValue)
            sb.AppendLine($"- Wider-area percentile (Zagreb + surroundings, Zagreb County): better than {Math.Round(r.OverallPercentile.Value)} %");
        if (!string.IsNullOrWhiteSpace(r.PrimaryZoneKey))
        {
            var zhum = !string.IsNullOrWhiteSpace(r.PrimaryZoneLabel) ? r.PrimaryZoneLabel : r.PrimaryZoneKey;
            sb.AppendLine($"- Primary zone (key {r.PrimaryZoneKey}): {zhum}");
        }
        if (r.ZonePercentiles is { Count: > 0 })
        {
            sb.AppendLine("- Per-zone percentiles (use display labels when provided):");
            foreach (var kv in r.ZonePercentiles!.OrderByDescending(x => x.Value))
            {
                var lbl = r.ZoneDisplayLabels != null && r.ZoneDisplayLabels.TryGetValue(kv.Key, out var ud) && !string.IsNullOrWhiteSpace(ud)
                    ? ud
                    : kv.Key;
                sb.AppendLine($"    · {lbl}: better than {Math.Round(kv.Value)} %");
            }
        }
        if (!string.IsNullOrWhiteSpace(r.InterpretationSummary))
        {
            sb.AppendLine();
            sb.AppendLine("Context from the UI (rule-based summary — deepen it, do not copy verbatim):");
            sb.AppendLine(r.InterpretationSummary.Trim());
        }
        if (!string.IsNullOrWhiteSpace(r.PercentileGapNote))
        {
            sb.AppendLine();
            sb.AppendLine("Note on percentile gap (city vs wider area):");
            sb.AppendLine(r.PercentileGapNote.Trim());
        }
        if (r.ScoredCategoriesOverview is { Count: > 0 })
        {
            sb.AppendLine();
            sb.AppendLine("- Scored categories overview (user-facing label | score | item count if any | nearest km crow-flies if any):");
            foreach (var c in r.ScoredCategoriesOverview)
                AppendCategoryPromptLineEn(sb, c, ci);
        }
        if (r.TopCategories is { Count: > 0 })
        {
            sb.AppendLine("- Strongest categories (emphasis):");
            foreach (var c in r.TopCategories!) AppendCategoryPromptLineEn(sb, c, ci);
        }
        if (r.WeakCategories is { Count: > 0 })
        {
            sb.AppendLine("- Weakest categories (emphasis):");
            foreach (var c in r.WeakCategories!) AppendCategoryPromptLineEn(sb, c, ci);
        }
        if (r.RiskCategories is { Count: > 0 })
        {
            sb.AppendLine("- Environmental / spatial risk categories (higher score = higher modeled exposure):");
            foreach (var c in r.RiskCategories) AppendCategoryPromptLineEn(sb, c, ci);
        }
        if (r.InfoOnlyZones is { Count: > 0 })
        {
            sb.AppendLine("- Information-only layers (context, not scored):");
            foreach (var z in r.InfoOnlyZones!)
            {
                var bits = new List<string>();
                if (!string.IsNullOrWhiteSpace(z.Title)) bits.Add(z.Title!);
                if (!string.IsNullOrWhiteSpace(z.Status)) bits.Add(z.Status!);
                sb.AppendLine($"    · {z.Category}: {(bits.Count > 0 ? string.Join(" — ", bits) : "(no details)")}");
            }
        }
        sb.AppendLine();
        sb.AppendLine("Produce a professional verdict per the system rules above.");
        return sb.ToString();
    }

    private static void AppendCategoryPromptLineEn(StringBuilder sb, AiCategoryDto c, CultureInfo ci)
    {
        var core = $"{c.Name} ({c.Score?.ToString("0.0", ci) ?? "-"}/10)";
        var bits = new List<string> { core };
        if (c.ItemCount is > 0) bits.Add($"{c.ItemCount} items in category");
        if (c.NearestKm is double nk && nk > 0 && !double.IsNaN(nk))
            bits.Add($"nearest ≈ {nk.ToString("0.##", ci)} km (crow)");
        if (!string.IsNullOrWhiteSpace(c.CategoryKey)) bits.Add($"[key: {c.CategoryKey}]");
        sb.AppendLine($"    · {string.Join(" · ", bits)}");
    }
}
