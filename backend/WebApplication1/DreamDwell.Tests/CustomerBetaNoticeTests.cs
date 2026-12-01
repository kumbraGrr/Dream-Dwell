using System.Security.Claims;
using Core.Infrastructure.Data.Models;
using DreamDwell.Auth;
using DreamDwell.Controllers;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Obavijest „beta verzija" — pravo po LINKU, tekst iz KONFIGURACIJE.
///
/// Čuva se ugovor, ne izgled:
///  • sesija nosi tekst SAMO kad je kvačica na linku uključena;
///  • prazan tekst u konfiguraciji gasi obavijest svima, i uz kvačicu — jedno
///    polje (<c>BetaNotice</c>) umjesto zastavice + teksta, da frontend ne može
///    prikazati praznu ogradu;
///  • interni pregled je nema (nema linka, nema prava);
///  • uređivanje drugog polja linka NE gasi obavijest (<c>bool?</c>, ne
///    <c>bool</c>, u zahtjevu za izmjenu).
///
/// PROVIDER: isti SQLite in-memory kontekst kao analitika —
/// <see cref="CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext"/>.
/// </summary>
public class CustomerBetaNoticeTests
{
    private const string BetaText = "Beta — testni tekst obavijesti.";

    private sealed class AllSectionsGate : ICustomerSectionGate
    {
        public Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(true);

        public Task<HashSet<string>> EnabledKeysAsync(
            IEnumerable<string> candidateKeys,
            Guid? customerTokenId,
            CancellationToken ct = default)
            => Task.FromResult(candidateKeys.ToHashSet(StringComparer.Ordinal));
    }

    /// <summary>Šifrat bez ključa — izmjena linka ga ne dira; potreban je samo ctor-u.</summary>
    private sealed class StubCipher : ICustomerTokenCipher
    {
        public bool IsConfigured => false;
        public string? NotConfiguredReason => "test";
        public string KeyId => string.Empty;
        public string? Protect(string plainToken) => null;
        public string? Unprotect(string cipher, string? keyId) => null;
    }

    private static (SqliteConnection Connection, DreamDwellContext Context) Db()
    {
        var connection = new SqliteConnection("DataSource=:memory:");
        connection.Open();
        var context = new CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext(connection);
        context.Database.EnsureCreated();
        return (connection, context);
    }

    private static Guid AddToken(DreamDwellContext context, bool showBetaNotice)
    {
        var id = Guid.NewGuid();
        context.CustomerAccessTokens.Add(new CustomerAccessToken
        {
            Id = id,
            Label = "Direktor — beta",
            // TokenHash je jedinstven indeks; prazan string bi srušio drugi token.
            TokenHash = Guid.NewGuid().ToString("N"),
            MaxAnalyses = 10,
            ShowBetaNotice = showBetaNotice,
        });
        context.SaveChanges();
        return id;
    }

    private static async Task<CustomerSessionController.SessionDto> SessionAsync(
        DreamDwellContext context, Guid? tokenId, string text = BetaText)
    {
        var controller = new CustomerSessionController(
            context,
            new AllSectionsGate(),
            Options.Create(new CustomerAnalysisOptions { BetaNoticeText = text }),
            StubServiceArea.Unrestricted());

        // Kupčev token iznosi zahtjev; interni JWT ne nosi tu tvrdnju.
        var identity = new ClaimsIdentity("Test");
        if (tokenId.HasValue)
            identity.AddClaim(new Claim(CustomerAuth.TokenIdClaim, tokenId.Value.ToString()));
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) },
        };

        var result = await controller.GetSession(null, CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(result.Result);
        return Assert.IsType<CustomerSessionController.SessionDto>(ok.Value);
    }

    [Fact]
    public async Task UkljucenaKvacica_SesijaNosiTekst()
    {
        var (connection, context) = Db();
        using var _ = connection;
        var id = AddToken(context, showBetaNotice: true);

        /* DOKAZ DA TEST HVATA GREŠKU: u CustomerSessionController makni
           `BetaNotice = …` iz odgovora za token — polje ostane null i ova
           tvrdnja padne. */
        Assert.Equal(BetaText, (await SessionAsync(context, id)).BetaNotice);
    }

    [Fact]
    public async Task IskljucenaKvacica_SesijaBezObavijesti()
    {
        var (connection, context) = Db();
        using var _ = connection;
        var id = AddToken(context, showBetaNotice: false);

        /* DOKAZ: zamijeni uvjet `token.ShowBetaNotice && …` sa samo
           `!string.IsNullOrWhiteSpace(…)` — obavijest dobije svaki link. */
        Assert.Null((await SessionAsync(context, id)).BetaNotice);
    }

    [Fact]
    public async Task PrazanTekst_NemaObavijestiNiUzKvacicu()
    {
        var (connection, context) = Db();
        using var _ = connection;
        var id = AddToken(context, showBetaNotice: true);

        Assert.Null((await SessionAsync(context, id, text: "   ")).BetaNotice);
    }

    [Fact]
    public async Task InterniPregled_NemaObavijesti()
    {
        var (connection, context) = Db();
        using var _ = connection;
        // Postoji link S kvačicom — interni pregled ga svejedno ne smije
        // naslijediti, jer nije taj link.
        AddToken(context, showBetaNotice: true);

        Assert.Null((await SessionAsync(context, tokenId: null)).BetaNotice);
    }

    [Fact]
    public async Task IzmjenaDrugogPolja_NeGasiObavijest_IzricitaVrijednostJeMijenja()
    {
        var (connection, context) = Db();
        using var _ = connection;
        var id = AddToken(context, showBetaNotice: true);

        var tokens = new CustomerTokensController(
            context,
            new ConfigurationBuilder().Build(),
            new StubCipher(),
            NullLogger<CustomerTokensController>.Instance);

        /* DOKAZ: promijeni `bool? ShowBetaNotice` u `bool` u UpdateTokenRequest i
           mapiranje u `entity.ShowBetaNotice = request.ShowBetaNotice` — izmjena
           samog naziva ugasi obavijest i prva tvrdnja padne. */
        var renamed = await tokens.Update(
            id,
            new CustomerTokensController.UpdateTokenRequest { Label = "Novi naziv" },
            CancellationToken.None);
        var afterRename = Assert.IsType<CustomerTokensController.TokenDto>(
            Assert.IsType<OkObjectResult>(renamed.Result).Value);
        Assert.True(afterRename.ShowBetaNotice);

        var switchedOff = await tokens.Update(
            id,
            new CustomerTokensController.UpdateTokenRequest { ShowBetaNotice = false },
            CancellationToken.None);
        var afterOff = Assert.IsType<CustomerTokensController.TokenDto>(
            Assert.IsType<OkObjectResult>(switchedOff.Result).Value);
        Assert.False(afterOff.ShowBetaNotice);

        // I u bazi, ne samo u odgovoru.
        var stored = await context.CustomerAccessTokens.AsNoTracking().SingleAsync();
        Assert.False(stored.ShowBetaNotice);
    }
}
