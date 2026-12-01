using System.Text.Json;
using Core.Infrastructure.Data.Models;
using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace DreamDwell.Controllers;

/// <summary>
/// Pokretanje kupčeve analize — jedino mjesto gdje se troši kvota.
///
/// ZAŠTO SE BROJE ANALIZE, A NE POZIVI
/// ───────────────────────────────────
/// Jedna analiza je desetak poziva (ocjene, izokrone, cijene, buka, tlocrti).
/// Brojati svaki bio bi besmisleno i za nas i za kupca. Zato se ovdje jednom
/// naplati, izda propusnica (<c>analysisId</c>), a kasniji pozivi je nose i ne
/// broje se.
///
/// Propusnica je ujedno ograničenje: vrijedi za JEDNU lokaciju i kratko. Bez
/// toga bi jedna plaćena analiza postala ključ za sustavno vučenje podataka po
/// cijelom gradu.
/// </summary>
[Route("api/customer")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
public class CustomerAnalysisController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly ICustomerSectionGate _gate;
    private readonly ICustomerAddressResolver _addresses;
    private readonly CustomerAnalysisOptions _options;
    private readonly IConfiguration _configuration;
    private readonly ILogger<CustomerAnalysisController> _logger;

    public CustomerAnalysisController(
        DreamDwellContext context,
        ICustomerSectionGate gate,
        ICustomerAddressResolver addresses,
        IOptions<CustomerAnalysisOptions> options,
        IConfiguration configuration,
        ILogger<CustomerAnalysisController> logger)
    {
        _configuration = configuration;
        _context = context;
        _gate = gate;
        _addresses = addresses;
        _options = options.Value;
        _logger = logger;
    }

    public class StartAnalysisRequest
    {
        /// <summary>Adresa koju je kupac upisao. Ili ovo, ili lat+lon.</summary>
        public string? Address { get; set; }
        public double? Lat { get; set; }
        public double? Lon { get; set; }
        /// <summary>Ključevi sekcija iz kataloga (frontend ga posjeduje).</summary>
        public List<string>? Sections { get; set; }
    }

    public class StartAnalysisResponse
    {
        public Guid AnalysisId { get; set; }
        public double Lat { get; set; }
        public double Lon { get; set; }
        public string? ResolvedAddress { get; set; }
        public List<string> EnabledSections { get; set; } = new();
        public bool AllowPdfExport { get; set; }
        /// <summary>null = neograničeno.</summary>
        public int? RemainingAnalyses { get; set; }
        /// <summary>Do kada propusnica vrijedi — frontend zna kad tražiti novu.</summary>
        public DateTime ExpiresAt { get; set; }

        /// <summary>
        /// Koji izvor ocjena vrijedi: „api" (calculate-science), „hex" ili „hybrid".
        ///
        /// Šalje se ovdje umjesto da se kupcu otvori `config/client-scoring`.
        /// Jedan endpoint manje otvoren, a kupac ionako mora pokrenuti analizu
        /// prije nego mu izvor zatreba.
        /// </summary>
        public string ScoringSource { get; set; } = "api";

        /// <summary>
        /// Nominatimov `address` objekt (grad, gradska četvrt, naselje).
        ///
        /// Bez njega tržišna cijena ne može razriješiti lanac naselje →
        /// gradska četvrt → šire područje, pa kupčev izvještaj ostane bez
        /// cijene iako je sekciju platio. Geokodiranje se ionako radi ovdje —
        /// šteta je baciti ostatak odgovora i onda otvarati Geocoding kupcu.
        /// </summary>
        public JsonElement? AddressDetails { get; set; }
    }

    [HttpPost("analysis")]
    [EnableRateLimiting(CustomerRateLimit.PolicyName)]
    [ProducesResponseType(typeof(StartAnalysisResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<StartAnalysisResponse>> Start(
        [FromBody] StartAnalysisRequest request,
        CancellationToken cancellationToken)
    {
        if (request == null)
            return BadRequest(new { error = "Tijelo zahtjeva je obavezno." });

        var hasCoords = request.Lat != null && request.Lon != null;
        if (string.IsNullOrWhiteSpace(request.Address) && !hasCoords)
            return BadRequest(new { error = "missing_location" });

        var tokenId = User.CustomerTokenId();

        // ── Kvota ────────────────────────────────────────────────────────────
        // `AsNoTracking`: entitet se više ne mijenja kroz change tracker nego
        // uvjetnim ExecuteUpdateom niže — praćenje bi donijelo izgubljenu
        // izmjenu pri paralelnim zahtjevima (dva čitanja 24/25 → dva upisa 25).
        CustomerAccessToken? token = null;
        if (tokenId != null)
        {
            token = await _context.CustomerAccessTokens
                .AsNoTracking()
                .FirstOrDefaultAsync(t => t.Id == tokenId.Value, cancellationToken);

            if (token == null) return NotFound(new { error = "invalid_link" });

            if (token.IsQuotaExhausted())
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    error = "quota_exhausted",
                    used = token.UsedAnalyses,
                    max = token.MaxAnalyses,
                });
            }
        }

        // ── Lokacija ─────────────────────────────────────────────────────────
        // Dva ulaza, JEDNO pravilo područja (ICustomerAddressResolver):
        //  • koordinata — kupac je odabrao prijedlog; analizira se TA točka.
        //    Ranije se ispis prijedloga ponovno pretraživao s dopisanim
        //    „, Zagreb, Croatia", pa je kupac za adresu koju smo mu SAMI
        //    predložili čitao „Adresu nismo pronašli";
        //  • tekst — ista pretraga kao prijedlozi, pa se ono što bi bilo
        //    predloženo ovdje i nađe.
        double lat, lon;
        string? resolved = null;
        JsonElement? addressDetails = null;

        if (hasCoords)
        {
            lat = request.Lat!.Value;
            lon = request.Lon!.Value;
            if (Math.Abs(lat) > 90 || Math.Abs(lon) > 180)
                return BadRequest(new { error = "invalid_coordinates" });

            var status = await _addresses.CheckAsync(lat, lon, cancellationToken);
            if (status == AddressLookupStatus.AreaUnavailable)
                return ServiceAreaUnavailable();
            if (status == AddressLookupStatus.OutsideArea)
            {
                await LogUnchargedAttemptAsync(token, request.Address, "outside_area", lat, lon, cancellationToken);
                return OutsideServiceArea();
            }

            // Natpis je ono što je kupac odabrao. `address` objekt (lanac naselje
            // → četvrt za tržišnu cijenu) dolazi obrnutim geokodiranjem: prijedlog
            // namjerno nosi samo ime i točku.
            var reverse = await _addresses.ReverseAsync(lat, lon, cancellationToken);
            resolved = string.IsNullOrWhiteSpace(request.Address) ? reverse?.Display : request.Address.Trim();
            addressDetails = reverse?.Details;
        }
        else
        {
            var search = await _addresses.SearchAsync(request.Address!, cancellationToken);
            switch (search.Status)
            {
                case AddressLookupStatus.AreaUnavailable:
                    return ServiceAreaUnavailable();

                case AddressLookupStatus.OutsideArea:
                {
                    // Geokoder JE našao adresu — samo ne u području koje pokrivamo.
                    // Druga poruka od „nije nađeno": kupac ne treba preformulirati,
                    // nego saznaje da tu lokaciju zasad ne analiziramo.
                    var outside = search.OutsideHits.FirstOrDefault();
                    await LogUnchargedAttemptAsync(
                        token, request.Address, "outside_area", outside?.Lat, outside?.Lon, cancellationToken);
                    return OutsideServiceArea();
                }

                case AddressLookupStatus.NotFound:
                    await LogUnchargedAttemptAsync(token, request.Address, "not_found", null, null, cancellationToken);
                    return NotFound(new { error = "address_not_found" });
            }

            var hit = search.Hits[0];
            lat = hit.Lat;
            lon = hit.Lon;
            resolved = hit.Display;
            addressDetails = hit.Details;
        }

        // ── Naplata i evidencija ─────────────────────────────────────────────
        // Tek SADA, kad znamo da posao ima smisla. Naplatiti pa ne naći adresu
        // znači da kupac plaća našu grešku.
        var analysisId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        if (token != null)
        {
            // Uvjetni inkrement = provjera i naplata u jednom atomskom koraku.
            // Gornja provjera je samo ljubazna rana odbijenica; ovdje se broj
            // stvarno odlučuje, pa dva paralelna zahtjeva uz zadnje mjesto ne
            // mogu oba proći.
            var incremented = await _context.CustomerAccessTokens
                .Where(t => t.Id == token.Id
                            && (t.MaxAnalyses == null || t.UsedAnalyses < t.MaxAnalyses))
                .ExecuteUpdateAsync(
                    s => s.SetProperty(t => t.UsedAnalyses, t => t.UsedAnalyses + 1),
                    cancellationToken);

            if (incremented == 0)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    error = "quota_exhausted",
                    used = token.UsedAnalyses,
                    max = token.MaxAnalyses,
                });
            }

            token.UsedAnalyses += 1;

            _context.CustomerAnalysisLog.Add(new CustomerAnalysisLogEntry
            {
                TokenId = token.Id,
                AnalysisId = analysisId,
                // Analitika (zadatak B): i UPISANO i RAZRIJEŠENO. Kad geokoder
                // normalizira („ilica 5 zg" → „Ilica 5, 10000 Zagreb"), ta dva
                // se razlikuju — a zanimljivo je baš prvo. null kad je analiza
                // pokrenuta koordinatama.
                RawQuery = request.Address,
                Address = resolved ?? request.Address,
                Outcome = "ok",
                Charged = true,
                Latitude = lat,
                Longitude = lon,
                RequestedAt = now,
                ClientIp = HttpContext.Connection.RemoteIpAddress?.ToString(),
            });
            await _context.SaveChangesAsync(cancellationToken);
        }

        var enabled = await _gate.EnabledKeysAsync(
            request.Sections ?? new List<string>(), tokenId, cancellationToken);

        return Ok(new StartAnalysisResponse
        {
            AnalysisId = analysisId,
            Lat = lat,
            Lon = lon,
            ResolvedAddress = resolved ?? request.Address,
            EnabledSections = enabled.ToList(),
            AllowPdfExport = token?.AllowPdfExport ?? true,
            RemainingAnalyses = token?.MaxAnalyses == null
                ? null
                : Math.Max(0, token.MaxAnalyses.Value - token.UsedAnalyses),
            ExpiresAt = now.AddMinutes(_options.AnalysisTtlMinutes),
            ScoringSource = EffectiveScoringSource(),
            AddressDetails = addressDetails,
        });
    }

    /// <summary>
    /// Isto pravilo kao <c>ClientScoringConfigController</c>: nepoznata ili
    /// prazna vrijednost pada na „api". Dvije kopije istog pravila su rizik —
    /// ako se ovdje ikad promijeni, promijeni i ondje.
    /// </summary>
    private string EffectiveScoringSource()
    {
        var src = (_configuration["ClientScoring:LocationScoreSource"] ?? "api").Trim();
        return src.Equals("hex", StringComparison.OrdinalIgnoreCase)
               || src.Equals("hybrid", StringComparison.OrdinalIgnoreCase)
               || src.Equals("api", StringComparison.OrdinalIgnoreCase)
            ? src.ToLowerInvariant()
            : "api";
    }

    /// <summary>
    /// 422 „izvan područja". Naziv područja ide u odgovor iz konfiguracije, da
    /// poruka kupcu kaže ŠTO pokrivamo, a frontend ne drži zakucano ime grada.
    /// </summary>
    private ObjectResult OutsideServiceArea() =>
        StatusCode(StatusCodes.Status422UnprocessableEntity, new
        {
            error = "outside_service_area",
            area = _addresses.AreaLabel,
        });

    /// <summary>
    /// 503: poligoni područja nisu dostupni — naš kvar, ne kupčev. Bez naplate i
    /// BEZ zapisa u analitiku pretraga: to nije podatak o tome što ljudi traže.
    /// </summary>
    private ObjectResult ServiceAreaUnavailable() =>
        StatusCode(StatusCodes.Status503ServiceUnavailable, new { error = "service_area_unavailable" });

    /// <summary>
    /// Neuspjeli pokušaj se ZAPISUJE, a NE NAPLAĆUJE (zadatak B).
    ///
    /// Zapis: upravo su ti upisi najvrjedniji analitički podatak — gdje geokoder
    /// ne razumije ljude (<c>not_found</c>) i gdje nas traže, a ne pokrivamo
    /// (<c>outside_area</c>). Naplata: kvota je kupčev novac; nenađena ili
    /// nepokrivena adresa nije razlog da je trošimo.
    ///
    /// <c>AnalysisId = Guid.Empty</c> (analiza nije ni počela), <c>Address = null</c>
    /// (ništa nije razriješeno — „prazno ≠ nepoznato"). Samo za kupčeve tokene:
    /// interne pretrage bi zamutile analitiku linkova.
    /// </summary>
    private async Task LogUnchargedAttemptAsync(
        CustomerAccessToken? token,
        string? rawQuery,
        string outcome,
        double? lat,
        double? lon,
        CancellationToken ct)
    {
        if (token == null) return;

        _context.CustomerAnalysisLog.Add(new CustomerAnalysisLogEntry
        {
            TokenId = token.Id,
            AnalysisId = Guid.Empty,
            RawQuery = rawQuery,
            Address = null,
            Outcome = outcome,
            Charged = false,
            Latitude = lat,
            Longitude = lon,
            RequestedAt = DateTime.UtcNow,
            ClientIp = HttpContext.Connection.RemoteIpAddress?.ToString(),
        });
        await _context.SaveChangesAsync(ct);
    }
}
