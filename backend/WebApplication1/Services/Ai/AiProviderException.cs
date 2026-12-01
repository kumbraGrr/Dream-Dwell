using System.Text.Json;

namespace DreamDwell.Services.Ai;

/// <summary>
/// Greška vraćena od LLM providera, razvrstana na trajnu i prolaznu.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Sve negativne odgovore prije se treralo kao `HttpRequestException`, pa je
/// korisnik uvijek dobivao „AI provider trenutno nije dostupan". Ta poruka šalje
/// u krivom smjeru: zvuči kao mrežni ispad, pa se traži problem u URL-u,
/// vatrozidu ili ključu.
///
/// Stvarni slučaj: Z.ai je vratio HTTP 429 s tijelom
/// <c>{"error":{"code":"1113","message":"Insufficient balance..."}}</c>.
/// 429 inače znači „uspori i pokušaj kasnije", ali ovaj 429 znači „nema novca na
/// računu" — čekanje ne pomaže, a poruka je navela na sumnju u ključ, iako je
/// ključ bio ispravan (naplatni sloj se javlja TEK nakon autentikacije).
///
/// Zato razlikujemo:
///   - <see cref="IsPermanent"/> = true  → ne ponavljaj, javi korisniku što učiniti
///   - <see cref="IsPermanent"/> = false → prolazno, ima smisla kasnije
/// </summary>
public sealed class AiProviderException : Exception
{
    public int StatusCode { get; }

    /// <summary>Kod providera iz tijela odgovora (npr. Z.ai "1113"), ako postoji.</summary>
    public string? ProviderCode { get; }

    /// <summary>Trajna greška — ponavljanje nema smisla dok se nešto ne promijeni izvana.</summary>
    public bool IsPermanent { get; }

    /// <summary>Poruka namijenjena korisniku — kaže što učiniti, ne samo što je puklo.</summary>
    public string UserMessage { get; }

    public AiProviderException(int statusCode, string? providerCode, bool isPermanent,
        string userMessage, string technicalMessage)
        : base(technicalMessage)
    {
        StatusCode = statusCode;
        ProviderCode = providerCode;
        IsPermanent = isPermanent;
        UserMessage = userMessage;
    }

    /// <summary>
    /// Razvrstaj HTTP odgovor providera.
    ///
    /// Kodovi se ne čitaju samo iz HTTP statusa jer providerи isti status koriste
    /// za različite stvari — vidi 429 gore. Kad postoji kod u tijelu, on je
    /// mjerodavniji.
    /// </summary>
    public static AiProviderException FromResponse(int status, string body)
    {
        var code = TryReadProviderCode(body);
        var snippet = body.Length > 400 ? body[..400] + "…" : body;
        var tech = $"AI provider error {status} (code {code ?? "-"}): {snippet}";

        // Nedostatak sredstava / neaktivan paket. Z.ai: 1113. Ponavljanje ne pomaže.
        if (code is "1113" or "1112" ||
            body.Contains("Insufficient balance", StringComparison.OrdinalIgnoreCase) ||
            body.Contains("insufficient_quota", StringComparison.OrdinalIgnoreCase) ||
            body.Contains("exceeded your current quota", StringComparison.OrdinalIgnoreCase))
        {
            return new AiProviderException(status, code, true,
                "AI komentar nije generiran: pružatelj javlja da nema sredstava na računu. " +
                "Ako IMAŠ aktivnu pretplatu, provjeri Ai__BaseUrl — kod Z.ai su pretplata " +
                "(/api/coding/paas/v4/) i nadoplata (/api/paas/v4/) odvojeni računi, pa " +
                "pretplata ne pokriva pay-as-you-go endpoint.",
                tech);
        }

        // Autentikacija / ovlasti — ključ je kriv, istekao ili nema pravo na model.
        if (status is 401 or 403)
        {
            return new AiProviderException(status, code, true,
                "AI komentar nije generiran: AI pružatelj je odbio ključ. " +
                "Provjeri Ai__ApiKey i ima li ključ pravo na odabrani model.",
                tech);
        }

        // Nepoznat model / neispravan zahtjev — konfiguracija, ne mreža.
        if (status == 404 || body.Contains("model", StringComparison.OrdinalIgnoreCase)
                             && body.Contains("not", StringComparison.OrdinalIgnoreCase)
                             && status == 400)
        {
            return new AiProviderException(status, code, true,
                "AI komentar nije generiran: AI pružatelj ne prepoznaje model. " +
                "Provjeri Ai__Model i Ai__BaseUrl.",
                tech);
        }

        // Pravo ograničenje brzine — prolazno.
        if (status == 429)
        {
            return new AiProviderException(status, code, false,
                "AI komentar trenutno nije dostupan (previše zahtjeva). Pokušaj za koju minutu.",
                tech);
        }

        return new AiProviderException(status, code, false,
            "AI komentar trenutno nije dostupan.", tech);
    }

    private static string? TryReadProviderCode(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("error", out var err) &&
                err.ValueKind == JsonValueKind.Object &&
                err.TryGetProperty("code", out var c))
            {
                return c.ValueKind == JsonValueKind.String ? c.GetString() : c.ToString();
            }
        }
        catch (JsonException)
        {
            // Tijelo nije JSON (npr. HTML od proxyja) — kod jednostavno nemamo.
        }
        return null;
    }
}
