using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace DreamDwell.Services.Ai;

/// <summary>
/// OpenAI Chat Completions adapter. Compatible with any provider speaking
/// OpenAI-style endpoints (Azure OpenAI, vLLM, llama.cpp server, OpenRouter…) —
/// just point <c>Ai:BaseUrl</c> + <c>Ai:Model</c> at it.
/// </summary>
public class OpenAiInsightProvider : IAiInsightProvider
{
    private readonly HttpClient _http;
    private readonly AiOptions _opts;
    private readonly ILogger<OpenAiInsightProvider> _log;

    public OpenAiInsightProvider(HttpClient http, IOptions<AiOptions> opts, ILogger<OpenAiInsightProvider> log)
    {
        _http = http;
        _opts = opts.Value;
        _log = log;

        if (!string.IsNullOrWhiteSpace(_opts.BaseUrl))
            _http.BaseAddress = new Uri(_opts.BaseUrl.EndsWith("/") ? _opts.BaseUrl : _opts.BaseUrl + "/");

        _http.Timeout = TimeSpan.FromSeconds(Math.Max(5, _opts.TimeoutSeconds));

        if (!string.IsNullOrWhiteSpace(_opts.ApiKey))
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", _opts.ApiKey);
    }

    public string ModelId => _opts.Model;

    public async Task<AiProviderResult> GenerateAsync(
        string systemPrompt,
        string userPrompt,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_opts.ApiKey))
            throw new InvalidOperationException("Ai:ApiKey nije postavljen — postavi ga kroz env (Ai__ApiKey) ili user-secrets.");

        // We use chat/completions (not /responses) for broadest provider compatibility.
        var payload = new ChatCompletionRequest
        {
            Model = _opts.Model,
            MaxTokens = _opts.MaxTokens,
            Temperature = _opts.Temperature,
            Messages = new[]
            {
                new ChatMessage { Role = "system", Content = systemPrompt },
                new ChatMessage { Role = "user", Content = userPrompt },
            },
        };

        using var resp = await _http.PostAsJsonAsync("chat/completions", payload, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            var body = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            var ex = AiProviderException.FromResponse((int)resp.StatusCode, body);
            // Trajna greška je konfiguracijska/naplatna — logiraj je kao Error da se
            // ne izgubi među prolaznim mrežnim upozorenjima.
            if (ex.IsPermanent)
                _log.LogError("AI provider TRAJNA greška {Status} (code {Code}): {Body}",
                    (int)resp.StatusCode, ex.ProviderCode ?? "-", body);
            else
                _log.LogWarning("AI provider returned {Status}: {Body}", (int)resp.StatusCode, body);
            throw ex;
        }

        var parsed = await resp.Content.ReadFromJsonAsync<ChatCompletionResponse>(cancellationToken: cancellationToken).ConfigureAwait(false)
            ?? throw new InvalidOperationException("AI odgovor nije parsiran.");

        var text = parsed.Choices?.FirstOrDefault()?.Message?.Content?.Trim();
        if (string.IsNullOrWhiteSpace(text))
            throw new InvalidOperationException("AI odgovor je prazan.");

        return new AiProviderResult(
            Text: text,
            TokensIn: parsed.Usage?.PromptTokens,
            TokensOut: parsed.Usage?.CompletionTokens);
    }

    // ──────────── DTOs (private to this adapter; do not leak) ────────────

    private class ChatCompletionRequest
    {
        [JsonPropertyName("model")] public string Model { get; set; } = "";
        [JsonPropertyName("messages")] public IList<ChatMessage> Messages { get; set; } = new List<ChatMessage>();
        [JsonPropertyName("max_tokens")] public int MaxTokens { get; set; } = 512;
        [JsonPropertyName("temperature")] public double Temperature { get; set; } = 0.4;
    }

    private class ChatMessage
    {
        [JsonPropertyName("role")] public string Role { get; set; } = "";
        [JsonPropertyName("content")] public string Content { get; set; } = "";
    }

    private class ChatCompletionResponse
    {
        [JsonPropertyName("choices")] public List<Choice>? Choices { get; set; }
        [JsonPropertyName("usage")] public Usage? Usage { get; set; }
    }

    private class Choice
    {
        [JsonPropertyName("message")] public ChatMessage? Message { get; set; }
    }

    private class Usage
    {
        [JsonPropertyName("prompt_tokens")] public int? PromptTokens { get; set; }
        [JsonPropertyName("completion_tokens")] public int? CompletionTokens { get; set; }
    }
}
