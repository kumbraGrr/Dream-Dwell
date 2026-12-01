using System.Security.Claims;
using System.Text.Encodings.Web;
using Core.Infrastructure.Data.Models;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace DreamDwell.Auth;

// NAPOMENA O SMJEŠTAJU
// ────────────────────
// Ova mapa je `WebApplication1/Auth/`, dio DreamDwell.csproj — NE
// `WebApplication1/Infrastructure/`, koji je zaseban projekt izričito isključen
// iz weba (`<Compile Remove="Infrastructure\**" />`). Prvi pokušaj je bio ondje
// i nije se ni preveo: Infrastructure ne referencira DreamDwell (ovisnost ide
// obrnuto) pa `DreamDwell.Services` ne postoji, a bez Web SDK-a nema ni
// implicitnog `Microsoft.Extensions.Logging`.

/// <summary>Imena i tipovi vezani uz kupčevu autentikacijsku shemu.</summary>
public static class CustomerAuth
{
    public const string Scheme = "Customer";

    /// <summary>Zaglavlje u kojem kupčev preglednik šalje token.</summary>
    public const string HeaderName = "X-Customer-Token";

    /// <summary>Claim s Id-om tokena — po njemu rade brava i kvota.</summary>
    public const string TokenIdClaim = "customer_token_id";

    public const string LabelClaim = "customer_label";

    /// <summary>Smije li ovaj kupac izvesti PDF (pravo po tokenu).</summary>
    public const string PdfClaim = "customer_allow_pdf";

    /// <summary>
    /// Id tokena iz principala, ili <c>null</c> za internog korisnika.
    ///
    /// <c>null</c> je važan slučaj, ne izostanak podatka: znači „interni JWT",
    /// a interni korisnik prolazi kroz svaku bravu.
    /// </summary>
    public static Guid? CustomerTokenId(this ClaimsPrincipal? user)
    {
        var raw = user?.FindFirst(TokenIdClaim)?.Value;
        return Guid.TryParse(raw, out var id) ? id : null;
    }

    public static bool CustomerAllowsPdf(this ClaimsPrincipal? user) =>
        string.Equals(user?.FindFirst(PdfClaim)?.Value, "true", StringComparison.OrdinalIgnoreCase);
}

public class CustomerTokenOptions : AuthenticationSchemeOptions
{
}

/// <summary>
/// Autentikacija kupca po tokenu iz zaglavlja <c>X-Customer-Token</c>.
///
/// ZAŠTO SHEMA, A NE PROVJERA U KONTROLERU
/// ───────────────────────────────────────
/// <c>Program.cs</c> ima <c>FallbackPolicy = RequireAuthenticatedUser()</c>, pa
/// je sve zatvoreno osim onoga s <c>[AllowAnonymous]</c>. Da smo kupca rješavali
/// s <c>[AllowAnonymous]</c> + ručnom provjerom u tijelu metode, prvi sljedeći
/// endpoint na kojem netko zaboravi tu provjeru bio bi otvoren cijelom
/// internetu. Shema se ne zaboravlja — ili je u <c>[Authorize]</c> popisu ili
/// nije.
///
/// Handler NE provjerava kvotu. Kvota se troši samo pri pokretanju analize; da
/// se provjerava ovdje, kupac s potrošenom kvotom ne bi mogao ni pogledati
/// poruku o tome.
/// </summary>
public class CustomerTokenAuthenticationHandler : AuthenticationHandler<CustomerTokenOptions>
{
    private readonly DreamDwellContext _context;
    private readonly IMemoryCache _cache;

    public CustomerTokenAuthenticationHandler(
        IOptionsMonitor<CustomerTokenOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        DreamDwellContext context,
        IMemoryCache cache)
        : base(options, logger, encoder)
    {
        _context = context;
        _cache = cache;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Bez zaglavlja: NoResult, ne Fail. Fail bi prekinuo lanac i onemogućio
        // internom korisniku da se predstavi svojim JWT-om na istom endpointu.
        if (!Request.Headers.TryGetValue(CustomerAuth.HeaderName, out var raw))
            return AuthenticateResult.NoResult();

        var plain = raw.ToString().Trim();
        if (string.IsNullOrEmpty(plain))
            return AuthenticateResult.NoResult();

        string hash;
        try
        {
            hash = CustomerTokenService.HashToken(plain);
        }
        catch (ArgumentException)
        {
            return AuthenticateResult.Fail("Neispravan token.");
        }

        var token = await _context.CustomerAccessTokens
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.TokenHash == hash);

        // Nepostojeći, povučen i istekao daju ISTU poruku. Razlika bi napadaču
        // rekla je li pogodio postojeći token.
        if (token == null || !token.IsUsable(DateTime.UtcNow))
            return AuthenticateResult.Fail("Link nije važeći.");

        await TouchLastUsedAsync(token);

        var identity = new ClaimsIdentity(CustomerAuth.Scheme);
        identity.AddClaim(new Claim(CustomerAuth.TokenIdClaim, token.Id.ToString()));
        identity.AddClaim(new Claim(CustomerAuth.LabelClaim, token.Label ?? string.Empty));
        identity.AddClaim(new Claim(CustomerAuth.PdfClaim, token.AllowPdfExport ? "true" : "false"));
        identity.AddClaim(new Claim(ClaimTypes.NameIdentifier, token.Id.ToString()));

        var principal = new ClaimsPrincipal(identity);
        return AuthenticateResult.Success(
            new AuthenticationTicket(principal, CustomerAuth.Scheme));
    }

    /// <summary>
    /// Zabilježi da je token korišten — najviše jednom u minuti po tokenu.
    ///
    /// Jedna analiza je desetak zahtjeva; pisanje na svaki bio bi UPDATE po
    /// dohvatu, na istom retku, s više paralelnih zahtjeva. To je i nepotrebno
    /// opterećenje i izvor zaključavanja.
    /// </summary>
    private async Task TouchLastUsedAsync(CustomerAccessToken token)
    {
        var cacheKey = $"customer-token-touch:{token.Id}";
        if (_cache.TryGetValue(cacheKey, out _)) return;
        _cache.Set(cacheKey, true, TimeSpan.FromMinutes(1));

        try
        {
            await _context.CustomerAccessTokens
                .Where(t => t.Id == token.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.LastUsedAt, DateTime.UtcNow));
        }
        catch (Exception ex)
        {
            // Evidencija zadnjeg korištenja je udobnost, ne sigurnost. Ako
            // padne, kupac svejedno mora proći — inače bi kvar u pisanju
            // srušio pristup svima.
            Logger.LogWarning(ex, "Nije zapisano LastUsedAt za token {TokenId}", token.Id);
        }
    }
}
