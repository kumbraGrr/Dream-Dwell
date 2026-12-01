using System.Security.Claims;
using System.Text.Json;
using Core.Infrastructure.Data.Models;
using Core.Infrastructure.External.Geocoding;
using Core.Infrastructure.External.Interface;
using Core.Geo;
using DreamDwell.Auth;
using DreamDwell.Controllers;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Analitika pretraga na kupčevim linkovima (zadatak B).
///
/// Tri ponašanja koja se ovdje čuvaju:
///  1. NEUSPJEH se zapisuje (najvrjedniji podatak: gdje geokoder ne razumije
///     ljude) — a NE NAPLAĆUJE. Kvota je kupčev novac; naša greška u
///     razumijevanju adrese nije razlog da je trošimo.
///  2. Uspjeh zapisuje i UPISANO i RAZRIJEŠENO — kako ljudi pišu je
///     analitička vrijednost, ne normalizirani oblik.
///  3. Interni put (bez kupčevog tokena) ne zapisuje ništa — interne bi
///     pretrage zamutile analitiku linkova.
///
/// PROVIDER: SQLite in-memory, ne InMemory. `ExecuteUpdateAsync` (inkrement
/// kvote) je relacijski API — na InMemory provideru baca, pa bi uspješni put
/// bio netestabilan. Geometrijski i jsonb entiteti se ignoriraju (nemaju
/// SQLite prevoditelj i ništa ne diraju u ovim testovima); v.
/// <see cref="AnalyticsSqliteContext"/>.
///
/// DOKAZI DA PADAJU (ručno proven, vraćeno):
///  • <see cref="NeuspjelaPretraga_SeZapisujeINeNaplacuje"/> — pomakni
///    `ExecuteUpdateAsync` (inkrement kvote) IZNAD geokodiranja u
///    <c>CustomerAnalysisController.Start</c>: kvota se potroši i tvrdnja
///    `UsedAnalyses == 0` padne.
///  • <see cref="UspjesnaPretraga_ZapisujeUpisanoIRazrijeseno"/> — makni
///    `RawQuery = request.Address` iz zapisa: oba polja postanu razriješeno
///    ime i `Assert.NotEqual` padne.
///  • <see cref="InterniPut_NeZapisujeNista"/> — makni uvjet `token != null`
///    oko zapisa neuspjeha: redak se pojavi i bez tokena.
///  • <see cref="Analytics_NeVracaClientIp"/> — vrati `ClientIp` u analytics
///    projekciju: serijalizirani odgovor ga otkrije i test padne.
/// </summary>
public class CustomerAnalysisAnalyticsTests
{
    private static readonly Guid TokenId = Guid.Parse("33333333-3333-3333-3333-333333333333");

    private sealed class StubGeocoder : IGeoCodingClient
    {
        private readonly string? _response;

        /// <param name="response">
        /// Nominatimovsirovi JSON ILI null = „nema pogotka". Kupac upisuje
        /// „ilica 5 zg", geokoder vraća NORMALIZIRANO ime — to je razlika
        /// koju test mora vidjeti u zapisu.
        /// </param>
        public StubGeocoder(string? response) => _response = response;

        public Task<IEnumerable<ForwardGeocodeResult>?> ForwardGeocode(AddressModel address)
            => throw new NotSupportedException();

        public Task<string> RawForwardGeocode(string query) => Task.FromResult(_response ?? "");

        public Task<string> RawForwardGeocodeBounded(string query, double west, double south, double east, double north)
            => Task.FromResult(_response ?? "");

        public Task<string> RawReverseGeocode(double lat, double lon) => throw new NotSupportedException();
        public Task<GeocodingLocationModel?> ReverseGeocode(CoordinateModel coordinate) => throw new NotSupportedException();
    }

    private static string GeocodeHitJson => """
        [{"lat":"45.80994","lon":"15.97056","display_name":"Ilica 5, 10000 Zagreb, Hrvatska","address":{"city":"Zagreb"}}]
        """;

    private sealed class FixedGate : ICustomerSectionGate
    {
        public Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(true);

        public Task<HashSet<string>> EnabledKeysAsync(
            IEnumerable<string> candidateKeys,
            Guid? customerTokenId,
            CancellationToken ct = default)
            => Task.FromResult(candidateKeys.ToHashSet(StringComparer.Ordinal));
    }

    /// <summary>Šifrat bez ključa — analitika ga ne dira; potreban je samo ctor-u.</summary>
    private sealed class StubCipher : ICustomerTokenCipher
    {
        public bool IsConfigured => false;
        public string? NotConfiguredReason => "test";
        public string KeyId => string.Empty;
        public string? Protect(string plainToken) => null;
        public string? Unprotect(string cipher, string? keyId) => null;
    }

    /// <summary>
    /// SQLite in-memory verzija konteksta: geometrijski i jsonb entiteti nemaju
    /// SQLite prevoditelj i ništa ne diraju u ovim testovima, pa se ignoriraju —
    /// inače `EnsureCreated` pokuša stvoriti `geometry(MultiPolygon,3765)` i
    /// jsonb stupce koje SQLite ne zna. Ostalo (Categories, log, token) je
    /// potpuno.
    /// </summary>
    internal sealed class AnalyticsSqliteContext(SqliteConnection connection)
        : DreamDwellContext(new DbContextOptionsBuilder<DreamDwellContext>()
            .UseSqlite(connection).Options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);
            modelBuilder.Ignore<Building>();
            modelBuilder.Ignore<BuildingHeight>();
            modelBuilder.Ignore<Railway>();
            modelBuilder.Ignore<Road>();
            modelBuilder.Ignore<Waterway>();
            modelBuilder.Ignore<AdministrativeBorder>();
            modelBuilder.Ignore<ZagrebBoundary>();
            modelBuilder.Ignore<PlannedProjectCandidate>();
            modelBuilder.Ignore<PlannedProjectSource>();
            modelBuilder.Entity<CustomerAccessToken>().Ignore(e => e.SectionOverride);
        }
    }

    private static (CustomerAnalysisController Controller, AnalyticsSqliteContext Context, SqliteConnection Connection)
        MakeController(StubGeocoder geocoder, Guid? tokenId)
    {
        var connection = new SqliteConnection("DataSource=:memory:");
        connection.Open();

        var context = new AnalyticsSqliteContext(connection);
        context.Database.EnsureCreated();

        if (tokenId.HasValue)
        {
            context.CustomerAccessTokens.Add(new CustomerAccessToken
            {
                Id = tokenId.Value,
                Label = "Testni link",
                MaxAnalyses = 25,
                UsedAnalyses = 0,
            });
            context.SaveChanges();
        }

        var controller = new CustomerAnalysisController(
            context,
            new FixedGate(),
            new CustomerAddressResolver(geocoder, StubServiceArea.Unrestricted(), NullLogger<CustomerAddressResolver>.Instance),
            Options.Create(new CustomerAnalysisOptions()),
            new ConfigurationBuilder().Build(),
            NullLogger<CustomerAnalysisController>.Instance);

        // Kupčev token iznosi zahtjev; interni JWT ne nosi tu tvrdnju.
        var identity = new ClaimsIdentity("Test");
        if (tokenId.HasValue)
            identity.AddClaim(new Claim(CustomerAuth.TokenIdClaim, tokenId.Value.ToString()));
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(identity),
                Connection = { RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.7") },
            },
        };
        return (controller, context, connection);
    }

    // ── 1. Neuspjeh ───────────────────────────────────────────────────────────

    [Fact]
    public async Task NeuspjelaPretraga_SeZapisujeINeNaplacuje()
    {
        var (controller, context, connection) = MakeController(new StubGeocoder(null), TokenId);
        using var _ = connection;

        var result = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "naselje Kozari bok 12" },
            CancellationToken.None);

        // Odbijenica postoji (adresa nije nađena)…
        Assert.IsType<NotFoundObjectResult>(result.Result);

        // …ali se redak ZAPISAO: to je podatak „što ljudi upisuju, a ne nalazimo".
        var row = await context.CustomerAnalysisLog.SingleAsync();
        Assert.Equal("not_found", row.Outcome);
        Assert.False(row.Charged);
        Assert.Equal("naselje Kozari bok 12", row.RawQuery);
        Assert.Null(row.Address);          // ništa nije razriješeno — ne izmišljamo
        Assert.Equal(Guid.Empty, row.AnalysisId); // nema propusnice
        Assert.Equal(TokenId, row.TokenId);

        // I ključna tvrdnja: kvota NIJE potrošena. Naplatiti pa ne naći adresu
        // znači da kupac plaća našu grešku.
        var token = await context.CustomerAccessTokens.SingleAsync();
        Assert.Equal(0, token.UsedAnalyses);
    }

    // ── 2. Uspjeh: upisano ≠ razriješeno ─────────────────────────────────────

    [Fact]
    public async Task UspjesnaPretraga_ZapisujeUpisanoIRazrijeseno()
    {
        var (controller, context, connection) = MakeController(new StubGeocoder(GeocodeHitJson), TokenId);
        using var _ = connection;

        var result = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica 5 zg" },
            CancellationToken.None);

        Assert.IsType<OkObjectResult>(result.Result);
        var row = await context.CustomerAnalysisLog.SingleAsync();
        Assert.Equal("ok", row.Outcome);
        Assert.True(row.Charged);
        // Dvije različite stvari u jednom retku: KAKO je kupac napisao i ŠTO je
        // geokoder razriješio. Prvo je analitika, drugo evidencija.
        Assert.Equal("ilica 5 zg", row.RawQuery);
        Assert.Equal("Ilica 5, 10000 Zagreb, Hrvatska", row.Address);
        Assert.NotEqual(row.RawQuery, row.Address);

        // Svježe iz baze: inkrement ide ExecuteUpdateAsync-om MIMO change
        // tracker, pa praćeni entitet u kontekstu i dalje drži staru vrijednost.
        var token = await context.CustomerAccessTokens.AsNoTracking().SingleAsync();
        Assert.Equal(1, token.UsedAnalyses);
    }

    // ── 3. Interni put ───────────────────────────────────────────────────────

    [Fact]
    public async Task InterniPut_NeZapisujeNista()
    {
        // Bez tokena čak ni neuspjeh ne ostavlja trag — analitika je
        // kupčevih linkova, interne pretrage bi je samo zamutile.
        var (controller, context, connection) = MakeController(new StubGeocoder(null), tokenId: null);
        using var _ = connection;

        var result = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica 5 zg" },
            CancellationToken.None);

        Assert.IsType<NotFoundObjectResult>(result.Result);
        Assert.Equal(0, await context.CustomerAnalysisLog.CountAsync());
    }

    // ── 4. Analytics pogled ──────────────────────────────────────────────────

    [Fact]
    public async Task Analytics_NeVracaClientIp()
    {
        var (controller, context, connection) = MakeController(new StubGeocoder(null), TokenId);
        using var _ = connection;

        // Jedan neuspjeli i jedan uspješan pokušaj — dovoljno za sva tri dijela
        // pogleda. Drugi kontroler dijeli ISTI kontekst, da analitika vidi oba
        // zapisa.
        await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "savska cesta" },
            CancellationToken.None);
        var second = new CustomerAnalysisController(
            context,
            new FixedGate(),
            new CustomerAddressResolver(new StubGeocoder(GeocodeHitJson), StubServiceArea.Unrestricted(), NullLogger<CustomerAddressResolver>.Instance),
            Options.Create(new CustomerAnalysisOptions()),
            new ConfigurationBuilder().Build(),
            NullLogger<CustomerAnalysisController>.Instance);
        second.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                    new[] { new Claim(CustomerAuth.TokenIdClaim, TokenId.ToString()) }, "Test")),
                Connection = { RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.7") },
            },
        };
        await second.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica 5 zg" },
            CancellationToken.None);

        var tokens = new CustomerTokensController(
            context,
            new ConfigurationBuilder().Build(),
            new StubCipher(),
            NullLogger<CustomerTokensController>.Instance);
        var analytics = await tokens.GetAnalytics(null, null, null, 50, CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(analytics.Result);

        // Cijeli odgovor, serijaliziran: IP se nigdje ne smije pojaviti —
        // ni kao polje, ni u nekom od tri dijela pogleda (B6).
        var json = JsonSerializer.Serialize(ok.Value!);
        Assert.DoesNotContain("ClientIp", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("203.0.113.7", json);

        // A najčešći neuspjeli upisi stvarno jesu u pogledu — to je popis
        // po kojem se odlučuje.
        Assert.Contains("savska cesta", json);
    }

    // ── 5. Povijest po linku ─────────────────────────────────────────────────

    /// <summary>
    /// „Što je upisao" mora se vidjeti i za NEUSPJELE pokušaje — za beta
    /// testera to je najvrjedniji podatak (gdje ga alat nije razumio). I svaki
    /// redak mora imati vlastiti ključ: neuspjeli pokušaji dijele
    /// AnalysisId = Guid.Empty, pa je Manager, dok je retke ključao po
    /// AnalysisId-ju, dva neuspjeha crtao kao jedan.
    ///
    /// Usput provjerava i djelomični unique indeks: da ne izuzima prazni GUID,
    /// drugi neuspjeh ne bi se ni zapisao.
    /// </summary>
    [Fact]
    public async Task Usage_VracaUpisanoIIshod_ZaSvakiNeuspjeh()
    {
        var (controller, context, connection) = MakeController(new StubGeocoder(null), TokenId);
        using var _ = connection;

        await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "kozari bok 12" },
            CancellationToken.None);
        await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "kozari bok 14" },
            CancellationToken.None);

        var tokens = new CustomerTokensController(
            context,
            new ConfigurationBuilder().Build(),
            new StubCipher(),
            NullLogger<CustomerTokensController>.Instance);
        var usage = await tokens.GetUsage(TokenId, CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(usage.Result);

        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value!));
        var rows = doc.RootElement.GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(2, rows.Count);

        /* DOKAZ DA TEST HVATA GREŠKU: makni `l.RawQuery` ili `l.Outcome` iz
           projekcije u CustomerTokensController.GetUsage — GetProperty baci. */
        Assert.All(rows, r => Assert.Equal("not_found", r.GetProperty("Outcome").GetString()));
        Assert.Contains(rows, r => r.GetProperty("RawQuery").GetString() == "kozari bok 12");
        Assert.Contains(rows, r => r.GetProperty("RawQuery").GetString() == "kozari bok 14");

        // Oba neuspjeha dijele prazan AnalysisId — zato ključ retka ne smije biti on…
        Assert.Single(rows.Select(r => r.GetProperty("AnalysisId").GetGuid()).Distinct());
        // …nego Id retka evidencije, koji jest jedinstven.
        Assert.Equal(2, rows.Select(r => r.GetProperty("Id").GetInt64()).Distinct().Count());
    }
}
