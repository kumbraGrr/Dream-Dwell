using Core.Infrastructure.Data.Models;
using DreamDwell.Auth;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace DreamDwell.Controllers;

/// <summary>
/// „Je li ovaj link još važeći i što smije vidjeti?"
///
/// Ovo je JEDINI endpoint koji je otvoren kupčevoj shemi prije faze C, i to je
/// namjerno sigurno: vraća isključivo stanje SAMOG TOKENA — naziv, preostalu
/// kvotu, pravo na PDF i popis dopuštenih sekcija. Nijedan podatak o nekoj
/// lokaciji ne prolazi ovuda, pa nema što vezati uz <c>X-Analysis-Id</c>.
///
/// Podatkovni endpointi (cijene, izokrone, buka…) ostaju zatvoreni dok ne
/// postoji provjera analize — vidi TASK §B5.
/// </summary>
[Route("api/customer")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
public class CustomerSessionController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly ICustomerSectionGate _gate;
    private readonly CustomerAnalysisOptions _options;
    private readonly IServiceArea _serviceArea;

    public CustomerSessionController(
        DreamDwellContext context,
        ICustomerSectionGate gate,
        IOptions<CustomerAnalysisOptions> options,
        IServiceArea serviceArea)
    {
        _context = context;
        _gate = gate;
        _options = options.Value;
        _serviceArea = serviceArea;
    }

    public class SessionDto
    {
        public string Label { get; set; } = string.Empty;
        public bool AllowPdfExport { get; set; }
        /// <summary>null = neograničeno.</summary>
        public int? RemainingAnalyses { get; set; }
        public DateTime? ExpiresAt { get; set; }
        /// <summary>
        /// Ključevi sekcija koje ovaj kupac smije vidjeti. Frontend ih koristi da
        /// ni ne pokušava dohvat onoga što ne smije — ali to je udobnost, ne
        /// obrana. Brava na endpointima ostaje.
        /// </summary>
        public List<string> EnabledSections { get; set; } = new();
        /// <summary>Je li pozivatelj interni korisnik (za testiranje iznutra).</summary>
        public bool IsInternal { get; set; }
        /// <summary>
        /// Tekst obavijesti „beta verzija", ili null kad se ne prikazuje.
        ///
        /// Jedno polje, ne zastavica + tekst: tako frontend ne može prikazati
        /// obavijest bez teksta ni tekst bez prava. Pravo je na linku
        /// (<c>ShowBetaNotice</c>), formulacija u konfiguraciji.
        /// </summary>
        public string? BetaNotice { get; set; }
        /// <summary>
        /// Naziv područja koje analiza pokriva („Grad Zagreb i Zagrebačka
        /// županija"), ili null kad ograničenja nema. Kupcu se to kaže PRIJE nego
        /// upiše adresu izvan njega, a ne tek porukom o odbijenoj analizi.
        /// </summary>
        public string? ServiceArea { get; set; }
    }

    /// <summary>
    /// Stanje linka. Shema je već odbila povučene i istekle tokene, pa dolazak
    /// dovde znači da je link važeći.
    /// </summary>
    private string? ServiceAreaLabel() => _serviceArea.IsRestricted ? _serviceArea.Label : null;

    [HttpGet("session")]
    [ProducesResponseType(typeof(SessionDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<SessionDto>> GetSession(
        [FromQuery] string? sections,
        CancellationToken cancellationToken)
    {
        var tokenId = User.CustomerTokenId();

        // Katalog ključeva živi u frontendu, pa ih frontend i šalje. Backend ne
        // drži drugu kopiju popisa — jedan katalog, bez dupliranja.
        var candidates = (sections ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var enabled = await _gate.EnabledKeysAsync(candidates, tokenId, cancellationToken);

        if (tokenId == null)
        {
            // Interni korisnik: nema tokena, nema kvote, vidi sve.
            return Ok(new SessionDto
            {
                Label = "Interni pregled",
                AllowPdfExport = true,
                RemainingAnalyses = null,
                EnabledSections = enabled.ToList(),
                IsInternal = true,
                ServiceArea = ServiceAreaLabel(),
            });
        }

        var token = await _context.CustomerAccessTokens
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == tokenId.Value, cancellationToken);

        // Token je nestao između autentikacije i ovog upita (obrisan ručno u
        // bazi). Rijetko, ali 404 je ovdje iskreniji od praznog odgovora.
        if (token == null) return NotFound(new { error = "invalid_link" });

        return Ok(new SessionDto
        {
            Label = token.Label,
            AllowPdfExport = token.AllowPdfExport,
            RemainingAnalyses = token.MaxAnalyses == null
                ? null
                : Math.Max(0, token.MaxAnalyses.Value - token.UsedAnalyses),
            ExpiresAt = token.ExpiresAt,
            EnabledSections = enabled.ToList(),
            IsInternal = false,
            ServiceArea = ServiceAreaLabel(),
            // Interni pregled je namjerno bez obavijesti (gore): nema linka pa
            // nema ni prava. Prazan tekst u konfiguraciji gasi je svima.
            BetaNotice = token.ShowBetaNotice && !string.IsNullOrWhiteSpace(_options.BetaNoticeText)
                ? _options.BetaNoticeText.Trim()
                : null,
        });
    }
}
