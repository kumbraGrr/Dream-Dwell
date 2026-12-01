using DreamDwell.Auth;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace DreamDwell.Controllers;

/// <summary>
/// Ocjena lokacije za kupca — ulaz u ocjenjivanje dolazi iz BAZE, ne iz zahtjeva
/// (PLAN-analiza-v2, BLOK 2).
///
/// Ranije je frontend slao POI-je s <c>Score/calculate-science</c>, a za kupca
/// su dolazili iz već filtriranog <c>get-points</c> — pa mu je kategorija ugašene
/// sekcije ulazila u izračun kao odsutna i ista adresa dobivala drugu ocjenu
/// ovisno o paketu. Kršenje pravila „ocjenjuje se nad svime, prikazuje
/// filtrirano" (CustomerCategoryFilter.cs). Ovaj endpoint to popravlja:
/// <see cref="ICustomerScoreService"/> dohvati NEFILTRIRANE POI-je i poligone
/// oko lokacije iz evidencije, <see cref="IScienceScoreCalculator"/> izračuna
/// istom jezgrom kojom računa karta, a redovi se filtriraju po sekcijama tek
/// na izlazu — kao i uvijek.
/// </summary>
[Route("api/customer")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[RequiresAnalysis]
public class CustomerScoreController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly ICustomerScoreService _input;
    private readonly IScienceScoreCalculator _calculator;
    private readonly ILogger<CustomerScoreController> _logger;

    public CustomerScoreController(
        DreamDwellContext context,
        ICustomerScoreService input,
        IScienceScoreCalculator calculator,
        ILogger<CustomerScoreController> logger)
    {
        _context = context;
        _input = input;
        _calculator = calculator;
        _logger = logger;
    }

    /// <summary>
    /// NEMA <c>[RequiresSection("category_scores")]</c> — namjerno.
    ///
    /// Zaključak, SWOT i profili korisnika hrane se ocjenama; kupcu koji je
    /// kupio SWOT a ne i tablicu ocjena, gašenje ovog endpointa ubilo bi ono
    /// što JEST platio. Prikaz tablice već je zaključan u
    /// <c>CustomerResultScreen.js</c> (<c>can.scores</c>). Ista logika kao za
    /// POI kategorije: računaj nad svime, prikaži plaćeno.
    ///
    /// Tijelo je prazno — lokacija se čita iz evidencije analize po
    /// <c>X-Analysis-Id</c>, isto kao ishodište u <c>CustomerCommuteController</c>.
    /// Da dolazila iz zahtjeva, propusnica za jednu adresu bila bi ključ za
    /// ocjenu cijelog grada.
    /// </summary>
    [HttpPost("score")]
    [EnableRateLimiting(CustomerRateLimit.DataReadsPolicyName)]
    [ProducesResponseType(typeof(ScienceScoreResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<ScienceScoreResponse>> Score(CancellationToken ct)
    {
        var tokenId = User.CustomerTokenId();

        var resolved = await ResolveOriginAsync(tokenId, ct);
        if (resolved == null)
            return StatusCode(StatusCodes.Status403Forbidden, new { error = "analysis_required" });
        var (lat, lon) = resolved.Value;

        // Kupac upisuje adresu i ne klika tlocrt, pa ga ovdje nema što poslati.
        // Tlocrt zato traži sam sastavljač ulaza (IBuildingFootprintResolver):
        // bez toga bi kupac dobio sadržavanje zona po TOČKI, a karta po
        // preklapanju ≥ 50 % — ista adresa, dvije ocjene.
        var request = await _input.BuildRequestAsync(lat, lon, null, ct);
        var response = await _calculator.CalculateAsync(request, tokenId, ct);

        // Jedan redak po analizi — dovoljan za provjeru pariteta brojki između
        // karte i kupčeve stranice bez kopanja po tijelima zahtjeva.
        _logger.LogInformation(
            "Kupčeva ocjena izračunata: token {TokenId}, lokacija ({Lat:F5}, {Lon:F5}), total {Total}, vidljivih kategorija {Visible}",
            tokenId, lat, lon, response.TotalScore, response.Categories.Count);

        return Ok(response);
    }

    /// <summary>
    /// Lokacija iz evidencije analize — zrcalo
    /// <c>CustomerCommuteController.ResolveOriginAsync</c>. Propusnicu je
    /// <c>RequiresAnalysis</c> već provjerio; ovdje se ponavlja vlasništvo i
    /// postojanje koordinata jer od tog retka ovisi cijeli ulaz u izračun.
    /// </summary>
    private async Task<(double Lat, double Lon)?> ResolveOriginAsync(Guid? tokenId, CancellationToken ct)
    {
        var raw = Request.Headers[RequiresAnalysisAttribute.HeaderName].ToString();
        if (!Guid.TryParse(raw, out var analysisId)) return null;

        var entry = await _context.CustomerAnalysisLog
            .AsNoTracking()
            .FirstOrDefaultAsync(l => l.AnalysisId == analysisId, ct);

        if (entry == null) return null;
        if (tokenId != null && entry.TokenId != tokenId.Value) return null;
        if (entry.Latitude == null || entry.Longitude == null) return null;

        return (entry.Latitude.Value, entry.Longitude.Value);
    }
}
