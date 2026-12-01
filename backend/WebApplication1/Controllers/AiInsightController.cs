using DreamDwell.Services.Ai;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using DreamDwell.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

/// <summary>
/// Generated AI verdict for a location ("Zatraži AI tumačenje" CTA in
/// ScoreResults). All input lives in the request body — the controller stays
/// thin and delegates to <see cref="IAiInsightService"/> which handles caching,
/// prompt building and the upstream LLM call.
/// </summary>
[ApiController]
[Route("api/ai")]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// AI tumačenje. Uz bravu ostaje i postojeći rate limiter — brava kaže SMIJE LI,
// limiter koliko često.
[RequiresSection("ai_insight")]
[RequiresAnalysis]
public class AiInsightController : ControllerBase
{
    private readonly IAiInsightService _svc;
    private readonly AiOptions _opts;
    private readonly ILogger<AiInsightController> _log;

    public AiInsightController(
        IAiInsightService svc,
        IOptions<AiOptions> opts,
        ILogger<AiInsightController> log)
    {
        _svc = svc;
        _opts = opts.Value;
        _log = log;
    }

    /// <summary>Returns whether the AI feature is configured. Lets the UI hide / disable the CTA gracefully.</summary>
    [HttpGet("status")]
    [AllowAnonymous]
    public IActionResult Status()
    {
        var configured = _opts.Enabled && !string.IsNullOrWhiteSpace(_opts.ApiKey);
        return Ok(new
        {
            enabled = _opts.Enabled,
            configured,
            provider = _opts.Provider,
            model = _opts.Model,
            promptVersion = _opts.PromptVersion,
        });
    }

    [HttpPost("insight")]
    [EnableRateLimiting("AiInsight")]
    public async Task<IActionResult> Insight([FromBody] AiInsightRequest? req, CancellationToken ct)
    {
        if (req == null)
            return BadRequest(new { error = "Request body je obavezan." });

        if (!_opts.Enabled)
            return StatusCode(503, new { error = "AI tumačenje je trenutno onemogućeno (Ai:Enabled=false)." });

        if (string.IsNullOrWhiteSpace(_opts.ApiKey))
            return StatusCode(503, new { error = "AI provider nije konfiguriran (nedostaje Ai:ApiKey). Vidi SECRETS_ROTATION.md." });

        try
        {
            var resp = await _svc.GetInsightAsync(req, ct).ConfigureAwait(false);
            return Ok(resp);
        }
        catch (OperationCanceledException)
        {
            // Client disconnected — nothing useful to log loudly.
            return StatusCode(499, new { error = "Zahtjev je prekinut." });
        }
        catch (AiProviderException ex)
        {
            // Poruka mora reći ŠTO UČINITI. Generičko „provider nije dostupan"
            // na naplatnu grešku šalje u potragu za mrežnim problemom i sumnju u
            // ključ — a ključ je ispravan, jer se naplatni sloj javlja tek nakon
            // uspješne autentikacije.
            _log.LogWarning(ex, "AI provider greška (trajna={Permanent}, code={Code})",
                ex.IsPermanent, ex.ProviderCode ?? "-");
            return StatusCode(ex.IsPermanent ? 503 : 502,
                new { error = ex.UserMessage, providerCode = ex.ProviderCode, permanent = ex.IsPermanent });
        }
        catch (HttpRequestException ex)
        {
            // Ostaje za stvarne mrežne ispade (DNS, timeout, prekinuta veza).
            _log.LogWarning(ex, "AI provider mrežna greška: {Message}", ex.Message);
            return StatusCode(502, new { error = "AI provider trenutno nije dostupan (mrežna greška)." });
        }
        catch (InvalidOperationException ex)
        {
            _log.LogWarning(ex, "AI insight invalid op: {Message}", ex.Message);
            return BadRequest(new { error = "Neispravan zahtjev za AI tumačenje." });
        }
        catch (Exception ex)
        {
            // Hard fail — don't leak internals to client; the global exception
            // middleware will log full stack with a trace id.
            _log.LogError(ex, "Neuhvaćena AI iznimka: {Message}", ex.Message);
            return StatusCode(500, new { error = "Neočekivana greška pri generiranju AI tumačenja." });
        }
    }
}
