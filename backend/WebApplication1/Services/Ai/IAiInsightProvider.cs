namespace DreamDwell.Services.Ai;

/// <summary>
/// Pluggable adapter for the underlying LLM provider. Swap implementations in
/// <c>Program.cs</c> (e.g. OpenAI / Azure OpenAI / Anthropic / local Ollama) —
/// the controller and cache layer never touch provider-specific shapes.
/// </summary>
public interface IAiInsightProvider
{
    /// <summary>
    /// Returns the generated insight text plus token-accounting metadata.
    /// Throws on transport / API errors so the controller can map to 5xx.
    /// </summary>
    Task<AiProviderResult> GenerateAsync(
        string systemPrompt,
        string userPrompt,
        CancellationToken cancellationToken = default);

    /// <summary>Model id this adapter is wired to (echoed in the response + cache row for observability).</summary>
    string ModelId { get; }
}

public record AiProviderResult(string Text, int? TokensIn, int? TokensOut);
