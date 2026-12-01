using System.ComponentModel.DataAnnotations;
using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using DreamDwell.Services.Customer;

namespace DreamDwell.Controllers;

/// <summary>
/// Izdavanje i upravljanje pristupnim tokenima za kupčevu stranicu
/// (<c>/analiza</c>). Koristi ga Manager, tab „Pristupni linkovi".
///
/// <b>Ovaj kontroler je INTERNI.</b> Samo <c>[Authorize]</c> s Keycloak JWT-om;
/// kupčeva shema mu nikad ne smije prići — inače bi si token mogao izdati novi
/// token i sam sebi podići prava.
///
/// Token se provjerava po SHA-256 sažetku (on je i dalje jedini indeks), a uz
/// njega se — kad je ključ konfiguriran — sprema i reverzibilni šifrat
/// (<c>CustomerTokenCipher</c>), pa se URL može ponovno prikazati. Bez ključa
/// ili za linkove izdane prije šifrat migracije, <c>{id}/link</c> vraća
/// <c>link_unavailable</c> i ništa se ne ruši.
/// </summary>
[Route("api/customer-tokens")]
[ApiController]
[Authorize]
public class CustomerTokensController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly IConfiguration _configuration;
    private readonly ICustomerTokenCipher _cipher;
    private readonly ILogger<CustomerTokensController> _logger;

    public CustomerTokensController(
        DreamDwellContext context,
        IConfiguration configuration,
        ICustomerTokenCipher cipher,
        ILogger<CustomerTokensController> logger)
    {
        _context = context;
        _configuration = configuration;
        _cipher = cipher;
        _logger = logger;
    }

    /// <summary>Zadani broj analiza pri izdavanju — konfiguracija, ne kod.</summary>
    private int? DefaultMaxAnalyses
    {
        get
        {
            // Nepostavljeno → 25 (razumno zadano, ne neograničeno: token bez
            // kvote je otvoren račun). Izričita 0 → neograničeno, za slučaj
            // kad se to stvarno želi.
            var raw = _configuration["Customer:DefaultMaxAnalyses"];
            if (string.IsNullOrWhiteSpace(raw)) return 25;
            if (!int.TryParse(raw, out var parsed)) return 25;
            return parsed <= 0 ? null : parsed;
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // DTO-i
    // ─────────────────────────────────────────────────────────────────────────

    /// <summary>Token kakav se vraća u popisu — bez ičega tajnog.</summary>
    public class TokenDto
    {
        public Guid Id { get; set; }
        public string Label { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime? ExpiresAt { get; set; }
        public int? MaxAnalyses { get; set; }
        public int UsedAnalyses { get; set; }
        public bool IsRevoked { get; set; }
        public bool AllowPdfExport { get; set; }
        public bool ShowBetaNotice { get; set; }
        public Dictionary<string, bool>? SectionOverride { get; set; }
        public DateTime? LastUsedAt { get; set; }
        public string? Notes { get; set; }
        /// <summary>Izvedeno: je li token upotrebljiv sada (istek + povlačenje + kvota).</summary>
        public string Status { get; set; } = "active";
    }

    /// <summary>Odgovor na izdavanje — JEDINO mjesto gdje plaintext postoji bez otključavanja.</summary>
    public class IssuedTokenDto
    {
        public TokenDto Token { get; set; } = new();
        /// <summary>
        /// Plaintext. Prikazuje se odmah; poslije se može ponovno dohvatiti
        /// samo preko <c>{id}/link</c> i samo ako je šifrat spremljen.
        /// </summary>
        public string PlainToken { get; set; } = string.Empty;
        /// <summary>Gotov link za kupca, s tokenom u fragmentu.</summary>
        public string Url { get; set; } = string.Empty;
    }

    public class CreateTokenRequest
    {
        [MaxLength(200)]
        public string Label { get; set; } = string.Empty;
        public DateTime? ExpiresAt { get; set; }
        public int? MaxAnalyses { get; set; }
        public bool AllowPdfExport { get; set; }
        /// <summary>Obavijest „beta verzija" na /analiza. Zadano isključeno.</summary>
        public bool ShowBetaNotice { get; set; }
        public Dictionary<string, bool>? SectionOverride { get; set; }
        [MaxLength(2000)]
        public string? Notes { get; set; }
        /// <summary>Osnova za link, npr. <c>https://app.mapzez.com</c>.</summary>
        public string? BaseUrl { get; set; }
    }

    public class UpdateTokenRequest
    {
        [MaxLength(200)]
        public string? Label { get; set; }
        public DateTime? ExpiresAt { get; set; }
        public int? MaxAnalyses { get; set; }
        public bool? AllowPdfExport { get; set; }
        /// <summary>null = ne diraj. Uređivanje naziva ne smije ugasiti obavijest.</summary>
        public bool? ShowBetaNotice { get; set; }
        public Dictionary<string, bool>? SectionOverride { get; set; }
        [MaxLength(2000)]
        public string? Notes { get; set; }
        public bool? IsRevoked { get; set; }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Akcije
    // ─────────────────────────────────────────────────────────────────────────

    /// <summary>Svi tokeni, najnoviji prvo. Bez sažetaka — oni nikad ne izlaze van.</summary>
    [HttpGet]
    [ProducesResponseType(typeof(List<TokenDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<TokenDto>>> GetAll(CancellationToken cancellationToken)
    {
        var rows = await _context.CustomerAccessTokens
            .AsNoTracking()
            .OrderByDescending(t => t.CreatedAt)
            .ToListAsync(cancellationToken);

        return Ok(rows.Select(ToDto).ToList());
    }

    /// <summary>Zadane vrijednosti za obrazac izdavanja.</summary>
    /// <summary>
    /// Zadane vrijednosti za izdavanje + STANJE ŠIFRE.
    ///
    /// `linkDisplayEnabled` postoji da sučelje može reći istinu PRIJE nego
    /// netko izda link koji se poslije neće moći prikazati. Bez toga se stanje
    /// servera saznaje tek klikom na „Prikaži link", i to kroz poruku koja je
    /// pogađala uzrok.
    /// </summary>
    [HttpGet("defaults")]
    public ActionResult<object> GetDefaults() =>
        Ok(new
        {
            defaultMaxAnalyses = DefaultMaxAnalyses,
            linkDisplayEnabled = _cipher.IsConfigured,
            linkDisplayReason = _cipher.NotConfiguredReason,
        });

    /// <summary>Izdaj token. Plaintext se vraća jednom i nigdje se ne pohranjuje.</summary>
    [HttpPost]
    [ProducesResponseType(typeof(IssuedTokenDto), StatusCodes.Status201Created)]
    public async Task<ActionResult<IssuedTokenDto>> Create(
        [FromBody] CreateTokenRequest request,
        CancellationToken cancellationToken)
    {
        if (request == null) return BadRequest(new { error = "Tijelo zahtjeva je obavezno." });

        if (request.MaxAnalyses is < 0)
            return BadRequest(new { error = "Broj analiza ne može biti negativan." });

        if (request.ExpiresAt != null && request.ExpiresAt <= DateTime.UtcNow)
            return BadRequest(new { error = "Datum isteka je u prošlosti." });

        var plain = CustomerTokenService.GenerateToken();

        // Šifrat ide uz sažetak — bez konfiguriranog ključa Protect vraća null
        // i izdavanje normalno nastavlja (samo se URL poslije ne može prikazati).
        var cipher = _cipher.Protect(plain);

        var entity = new CustomerAccessToken
        {
            Id = Guid.NewGuid(),
            TokenHash = CustomerTokenService.HashToken(plain),
            TokenCipher = cipher,
            TokenCipherKeyId = cipher != null ? _cipher.KeyId : null,
            Label = (request.Label ?? string.Empty).Trim(),
            CreatedAt = DateTime.UtcNow,
            CreatedBy = CurrentUser(),
            ExpiresAt = request.ExpiresAt,
            // Izostavljen `maxAnalyses` znači „uzmi zadano iz konfiguracije".
            // Izričita nula znači neograničeno — vidi DefaultMaxAnalyses.
            MaxAnalyses = request.MaxAnalyses ?? DefaultMaxAnalyses,
            AllowPdfExport = request.AllowPdfExport,
            ShowBetaNotice = request.ShowBetaNotice,
            SectionOverride = NormalizeOverride(request.SectionOverride),
            Notes = request.Notes,
        };

        if (entity.MaxAnalyses == 0) entity.MaxAnalyses = null;

        _context.CustomerAccessTokens.Add(entity);
        await _context.SaveChangesAsync(cancellationToken);

        return Created($"/api/customer-tokens/{entity.Id}", new IssuedTokenDto
        {
            Token = ToDto(entity),
            PlainToken = plain,
            Url = BuildUrl(request.BaseUrl, plain),
        });
    }

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<TokenDto>> Update(
        Guid id,
        [FromBody] UpdateTokenRequest request,
        CancellationToken cancellationToken)
    {
        var entity = await _context.CustomerAccessTokens
            .FirstOrDefaultAsync(t => t.Id == id, cancellationToken);
        if (entity == null) return NotFound();
        if (request == null) return BadRequest(new { error = "Tijelo zahtjeva je obavezno." });

        if (request.Label != null) entity.Label = request.Label.Trim();
        if (request.Notes != null) entity.Notes = request.Notes;
        if (request.AllowPdfExport != null) entity.AllowPdfExport = request.AllowPdfExport.Value;
        if (request.ShowBetaNotice != null) entity.ShowBetaNotice = request.ShowBetaNotice.Value;
        if (request.IsRevoked != null) entity.IsRevoked = request.IsRevoked.Value;
        if (request.ExpiresAt != null) entity.ExpiresAt = request.ExpiresAt;
        if (request.SectionOverride != null) entity.SectionOverride = NormalizeOverride(request.SectionOverride);

        if (request.MaxAnalyses != null)
        {
            if (request.MaxAnalyses < 0)
                return BadRequest(new { error = "Broj analiza ne može biti negativan." });
            entity.MaxAnalyses = request.MaxAnalyses == 0 ? null : request.MaxAnalyses;
        }

        await _context.SaveChangesAsync(cancellationToken);
        return Ok(ToDto(entity));
    }

    /// <summary>
    /// Povlačenje. Namjerno NIJE brisanje: evidencija analiza visi o tokenu
    /// preko stranog ključa, a povučeni token je dokaz da je pristup postojao.
    /// </summary>
    [HttpPost("{id:guid}/revoke")]
    public async Task<ActionResult<TokenDto>> Revoke(Guid id, CancellationToken cancellationToken)
    {
        var entity = await _context.CustomerAccessTokens
            .FirstOrDefaultAsync(t => t.Id == id, cancellationToken);
        if (entity == null) return NotFound();

        entity.IsRevoked = true;
        await _context.SaveChangesAsync(cancellationToken);
        return Ok(ToDto(entity));
    }

    /// <summary>Vrati kvotu na nulu — kupac je platio novi paket.</summary>
    [HttpPost("{id:guid}/reset-usage")]
    public async Task<ActionResult<TokenDto>> ResetUsage(Guid id, CancellationToken cancellationToken)
    {
        var entity = await _context.CustomerAccessTokens
            .FirstOrDefaultAsync(t => t.Id == id, cancellationToken);
        if (entity == null) return NotFound();

        entity.UsedAnalyses = 0;
        await _context.SaveChangesAsync(cancellationToken);
        return Ok(ToDto(entity));
    }

    /// <summary>Zadnjih 100 analiza tog tokena — za provjeru zloupotrebe.</summary>
    [HttpGet("{id:guid}/usage")]
    public async Task<ActionResult<object>> GetUsage(Guid id, CancellationToken cancellationToken)
    {
        var rows = await _context.CustomerAnalysisLog
            .AsNoTracking()
            .Where(l => l.TokenId == id)
            .OrderByDescending(l => l.RequestedAt)
            .Take(100)
            .Select(l => new
            {
                // Ključ retka za Manager. NE AnalysisId: neuspjeli pokušaji
                // dijele AnalysisId = Guid.Empty, pa su dva krivo upisana
                // adresa bila jedan redak u „Povijesti".
                l.Id,
                l.AnalysisId,
                // Doslovno upisano. Za neuspjeli pokušaj JEDINI trag — Address
                // je tada null jer ništa nije razriješeno.
                l.RawQuery,
                l.Address,
                l.Outcome,
                l.Latitude,
                l.Longitude,
                l.RequestedAt,
                l.ClientIp,
            })
            .ToListAsync(cancellationToken);

        // Potpuni broj uz ogradeni popis: Manager potvrdu brisanja ("nestaje i
        // N analiza") mora pokazati PRAVI N, a Take(100) ga podbacuje kod
        // izdašnih kupaca.
        var total = await _context.CustomerAnalysisLog
            .CountAsync(l => l.TokenId == id, cancellationToken);

        return Ok(new { rows, total });
    }

    // ── Analitika preko SVIH tokena (zadatak B, B5) ─────────────────────────

    /// <summary>
    /// Skupni pregled pretraga preko svih linkova: po tokenu, najčešći
    /// NEUSPJELI upisi i po području.
    ///
    /// Zašto postoji: <c>/usage</c> je „zadnjih 100 za JEDAN token" i služi
    /// provjeri zloupotrebe. Za pitanje „gdje i što ljudi upisuju" treba
    /// pogled preko svega — a najvrjedniji su upravo neuspjeli upisi: govore
    /// gdje geokoder ne razumije ljude.
    ///
    /// BEZ <c>ClientIp</c> u odgovoru — namjerno (B6). IP služi evidenciji
    /// zloupotrebe (`/usage`), analitici ne treba, a svako njegovo širenje
    /// povećava GDPR izloženost. Rok čuvanja IP-a nosi
    /// <c>CustomerAnalyticsRetentionJob</c>.
    /// </summary>
    /// <param name="from">Od (UTC), neobavezno.</param>
    /// <param name="to">Do (UTC), neobavezno.</param>
    /// <param name="outcome">Filtriraj po ishodu (ok/not_found/invalid), neobavezno.</param>
    /// <param name="limit">Straničenje najčešćih upisa (zadano 50, najviše 200).</param>
    [HttpGet("analytics")]
    public async Task<ActionResult<object>> GetAnalytics(
        [FromQuery] DateTime? from = null,
        [FromQuery] DateTime? to = null,
        [FromQuery] string? outcome = null,
        [FromQuery] int limit = 50,
        CancellationToken cancellationToken = default)
    {
        var cappedLimit = Math.Clamp(limit, 1, 200);

        var query = _context.CustomerAnalysisLog.AsNoTracking();
        if (from.HasValue) query = query.Where(l => l.RequestedAt >= from.Value);
        if (to.HasValue) query = query.Where(l => l.RequestedAt <= to.Value);
        // Pokazatelj „najčešći NEUSPJELI" uvijek gleda neuspjehe, neovisno o
        // globalnom filtru — to je popis po kojem se odlučuje.
        var failures = query.Where(l => l.Outcome == "not_found");
        if (!string.IsNullOrWhiteSpace(outcome))
            query = query.Where(l => l.Outcome == outcome);

        // 1. Po linku — broj pokušaja, uspješnih, naplaćenih, prvi i zadnji.
        var perTokenRaw = await query
            .GroupBy(l => l.TokenId)
            .Select(g => new
            {
                TokenId = g.Key,
                Attempts = g.Count(),
                Ok = g.Count(x => x.Outcome == "ok"),
                NotFound = g.Count(x => x.Outcome == "not_found"),
                Charged = g.Count(x => x.Charged),
                First = g.Min(x => x.RequestedAt),
                Last = g.Max(x => x.RequestedAt),
            })
            .OrderByDescending(t => t.Attempts)
            .ToListAsync(cancellationToken);

        var tokenIds = perTokenRaw.Select(t => t.TokenId).ToList();
        var labelsById = await _context.CustomerAccessTokens
            .AsNoTracking()
            .Where(t => tokenIds.Contains(t.Id))
            .ToDictionaryAsync(t => t.Id, t => t.Label, cancellationToken);

        var perToken = perTokenRaw.Select(t => new
        {
            t.TokenId,
            Label = labelsById.GetValueOrDefault(t.TokenId),
            t.Attempts,
            t.Ok,
            t.NotFound,
            t.Charged,
            t.First,
            t.Last,
        });

        // 2. Najčešći neuspjeli upisi — doslovno ono što je kupac upisao.
        var topFailed = await failures
            .Where(l => l.RawQuery != null && l.RawQuery != "")
            .GroupBy(l => l.RawQuery!)
            .Select(g => new { RawQuery = g.Key, Count = g.Count() })
            .OrderByDescending(x => x.Count)
            .ThenBy(x => x.RawQuery)
            .Take(cappedLimit)
            .ToListAsync(cancellationToken);

        // 3. Po području — zaokružene koordinate (~1,1 km), jer naselje iz
        // slobodnog teksta adrese ne izlazi pouzdano. Dovoljno za „gdje".
        var byArea = await query
            .Where(l => l.Latitude != null && l.Longitude != null)
            .Select(l => new
            {
                AreaLat = Math.Round(l.Latitude!.Value, 2),
                AreaLon = Math.Round(l.Longitude!.Value, 2),
                l.Outcome,
            })
            .GroupBy(a => new { a.AreaLat, a.AreaLon })
            .Select(g => new
            {
                g.Key.AreaLat,
                g.Key.AreaLon,
                Attempts = g.Count(),
                Ok = g.Count(x => x.Outcome == "ok"),
                NotFound = g.Count(x => x.Outcome == "not_found"),
            })
            .OrderByDescending(a => a.Attempts)
            .Take(cappedLimit)
            .ToListAsync(cancellationToken);

        return Ok(new { perToken, topFailed, byArea });
    }

    /// <summary>
    /// Ponovno prikaži link — otključa šifrat i složi cijeli URL.
    ///
    /// Vraća URL, ne goli token: Manager treba link, a golim tokenom se lakše
    /// slučajno rukuje krivo.
    ///
    /// Svako otkrivanje se bilježi (tko i kada): vjerodajnica koja se može
    /// ponovno pročitati traži trag čitatelja — bez toga se zloupotreba ne
    /// razlikuje od normalnog rada.
    /// </summary>
    [HttpGet("{id:guid}/link")]
    [ProducesResponseType(typeof(object), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(object), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<object>> GetLink(
        Guid id,
        [FromQuery] string? baseUrl,
        CancellationToken cancellationToken)
    {
        var entity = await _context.CustomerAccessTokens
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == id, cancellationToken);
        if (entity == null) return NotFound();

        /* TRI RAZLIČITA UZROKA, TRI RAZLIČITA ODGOVORA.
           Ranije su sva tri davala `link_unavailable`, a sučelje je uz to
           tvrdilo ČETVRTI („link je izdan prije nego je uključeno spremanje
           URL-a") bez ijedne provjere. Za novoizdani link ta je poruka bila
           jednostavno neistinita, i slala je čovjeka da izdaje nove linkove
           koji opet ne rade. */

        // 1. Server nema ključ. Ni jedan link neće raditi, ni novi ni stari —
        //    a to je posao administratora, ne razlog da se izdaje novi token.
        if (!_cipher.IsConfigured)
        {
            _logger.LogWarning(
                "Prikaz linka nije moguć: šifra tokena nije konfigurirana. {Reason}",
                _cipher.NotConfiguredReason);
            return NotFound(new { error = "cipher_not_configured", reason = _cipher.NotConfiguredReason });
        }

        // 2. Ključ postoji, ali ovaj token nema šifrat — izdan je prije nego
        //    je ključ postavljen. TEK ovdje „izdaj novi link" ima smisla.
        if (entity.TokenCipher == null)
            return NotFound(new { error = "link_unavailable" });

        // 3. Šifrat postoji, ali se ne da otključati — ključ je rotiran.
        var plain = _cipher.Unprotect(entity.TokenCipher, entity.TokenCipherKeyId);
        if (plain == null)
        {
            _logger.LogWarning(
                "Šifrat tokena {TokenId} se ne da otključati; zapisan keyId={StoredKeyId}, trenutni={CurrentKeyId}",
                entity.Id, entity.TokenCipherKeyId, _cipher.KeyId);
            return NotFound(new { error = "key_rotated", storedKeyId = entity.TokenCipherKeyId });
        }

        // Zapis ide TEK ovdje, nakon uspjelog otključavanja. Prije je stajao
        // iznad, pa je i neuspio pokušaj ostavljao redak „link otkriven" — a
        // trag koji laže gori je od traga kojeg nema: revizija bi nabrojala
        // otkrivanja koja se nisu dogodila.
        _logger.LogInformation(
            "Pristupni link otkriven: token {TokenId}, korisnik {User}",
            entity.Id, CurrentUser() ?? "?");

        // `baseUrl` iz queryja kao i pri izdavanju (`window.location.origin`) —
        // iza dva nginxa `Host` zaglavlje nije pouzdano.
        return Ok(new { url = BuildUrl(baseUrl, plain) });
    }

    /// <summary>
    /// Trajno brisanje linka — s razlikom prema <see cref="Revoke"/>:
    /// povučeni token OSTAJE kao dokaz da je pristup postojao, obrisani
    /// nestaje zajedno s evidencijom analiza (FK <c>ON DELETE CASCADE</c>).
    /// Radnje su dvije jer su dvije namjene: evidencija i zabrana.
    /// </summary>
    [HttpDelete("{id:guid}")]
    [ProducesResponseType(typeof(object), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(object), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<object>> Delete(Guid id, CancellationToken cancellationToken)
    {
        var entity = await _context.CustomerAccessTokens
            .FirstOrDefaultAsync(t => t.Id == id, cancellationToken);
        if (entity == null) return NotFound();

        var deletedAnalyses = await _context.CustomerAnalysisLog
            .CountAsync(l => l.TokenId == id, cancellationToken);

        _logger.LogInformation(
            "Pristupni link obrisan: token {TokenId}, korisnik {User}, analiza nestaje {Deleted}",
            entity.Id, CurrentUser() ?? "?", deletedAnalyses);

        _context.CustomerAccessTokens.Remove(entity);
        await _context.SaveChangesAsync(cancellationToken); // CASCADE čisti evidenciju

        return Ok(new { deletedAnalyses });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Pomoćno
    // ─────────────────────────────────────────────────────────────────────────

    private string? CurrentUser() =>
        User?.FindFirst("preferred_username")?.Value
        ?? User?.FindFirst("email")?.Value
        ?? User?.Identity?.Name;

    /// <summary>
    /// U bazu ide samo ono što nešto GASI.
    ///
    /// <c>true</c> u override-u ne smije ništa otvoriti — brava radi presjek s
    /// globalnom konfiguracijom. Da se spremaju i <c>true</c> vrijednosti,
    /// netko bi ih poslije pročitao kao „ovom kupcu je dopušteno" i napisao
    /// uniju umjesto presjeka. Ovako takva zabuna nije moguća: u zapisu
    /// postoje samo zabrane.
    /// </summary>
    private static Dictionary<string, bool>? NormalizeOverride(Dictionary<string, bool>? raw)
    {
        if (raw == null) return null;
        var disabled = raw
            .Where(kv => kv.Value == false && !string.IsNullOrWhiteSpace(kv.Key))
            .ToDictionary(kv => kv.Key.Trim(), _ => false);
        return disabled.Count == 0 ? null : disabled;
    }

    private static string BuildUrl(string? baseUrl, string plainToken)
    {
        var root = (baseUrl ?? string.Empty).TrimEnd('/');
        // Token ide u FRAGMENT, ne u query. Fragment se ne šalje serveru, pa ne
        // završi ni u access logovima ni u Referer zaglavlju kad kupac klikne
        // vanjski link.
        return string.IsNullOrEmpty(root)
            ? $"/analiza#t={plainToken}"
            : $"{root}/analiza#t={plainToken}";
    }

    private static TokenDto ToDto(CustomerAccessToken t) => new()
    {
        Id = t.Id,
        Label = t.Label,
        CreatedAt = t.CreatedAt,
        CreatedBy = t.CreatedBy,
        ExpiresAt = t.ExpiresAt,
        MaxAnalyses = t.MaxAnalyses,
        UsedAnalyses = t.UsedAnalyses,
        IsRevoked = t.IsRevoked,
        AllowPdfExport = t.AllowPdfExport,
        ShowBetaNotice = t.ShowBetaNotice,
        SectionOverride = t.SectionOverride,
        LastUsedAt = t.LastUsedAt,
        Notes = t.Notes,
        Status = DeriveStatus(t),
    };

    private static string DeriveStatus(CustomerAccessToken t)
    {
        if (t.IsRevoked) return "revoked";
        if (t.ExpiresAt != null && t.ExpiresAt <= DateTime.UtcNow) return "expired";
        if (t.IsQuotaExhausted()) return "exhausted";
        return "active";
    }
}
