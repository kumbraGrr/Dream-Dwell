using System.Security.Claims;
using Core.Infrastructure.Data.Models;
using DreamDwell.Auth;
using DreamDwell.Controllers;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// „Predložimo samo ono što možemo naći — i samo u području koje pokrivamo."
///
/// ZAŠTO
/// ─────
/// Kupac je dobio prijedlog, kliknuo „Analiziraj" i pročitao „Adresu nismo
/// pronašli": analiza je ISPIS prijedloga ponovno slala u pretragu s dopisanim
/// „, Zagreb, Croatia". Uz to je pretraga bila zakucana na pravokutnik grada,
/// pa mjesta u Zagrebačkoj županiji nisu ni bila predlagana.
///
/// Čuva se ugovor:
///  • odabrani prijedlog analizira SVOJU koordinatu, ispis se ne pretražuje;
///  • prijedlozi, upisana adresa i koordinata prolaze ISTI filtar područja;
///  • filtar ide PRIJE rezanja na pet prijedloga;
///  • izvan područja ≠ nije nađeno — druga poruka, bez naplate, zapisano;
///  • nedostupno područje je NAŠ kvar: bez naplate i bez zapisa u analitiku.
///
/// Geometrija poligona (PostGIS) se ovdje ne ispituje —
/// v. <c>backend/Commands/check-service-area.sql</c>.
/// </summary>
public class CustomerServiceAreaTests
{
    // Grubo „Zagreb i županija" za testove; u produkciji odlučuju poligoni.
    private static readonly GeoBounds ZagrebBox = new(West: 15.3, South: 45.5, East: 16.7, North: 46.0);

    private const string AreaLabel = "Grad Zagreb i Zagrebačka županija";

    private static readonly (string Label, double Lat, double Lon) Ilica =
        ("10, Ilica, Donji grad, Zagreb, Grad Zagreb, 10000, Hrvatska", 45.81313, 15.97188);
    private static readonly (string Label, double Lat, double Lon) Samobor =
        ("Trg kralja Tomislava, Samobor, Zagrebačka županija, Hrvatska", 45.80250, 15.71000);
    private static readonly (string Label, double Lat, double Lon) Krapina =
        ("Ilica, Krapina, Krapinsko-zagorska županija, Hrvatska", 46.16080, 15.87890);
    private static readonly (string Label, double Lat, double Lon) Karlovac =
        ("Ilica, Karlovac, Karlovačka županija, Hrvatska", 45.48720, 15.54780);

    private static readonly Guid TokenId = Guid.Parse("44444444-4444-4444-4444-444444444444");

    private static CustomerAddressResolver Resolver(RecordingGeocoder geo, IServiceArea area) =>
        new(geo, area, NullLogger<CustomerAddressResolver>.Instance);

    private sealed class AllSectionsGate : ICustomerSectionGate
    {
        public Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(true);

        public Task<HashSet<string>> EnabledKeysAsync(
            IEnumerable<string> candidateKeys, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(candidateKeys.ToHashSet(StringComparer.Ordinal));
    }

    private static object? Prop(object? value, string name) =>
        value?.GetType().GetProperty(name)?.GetValue(value);

    // ── Pretraga ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Ograniceno_TraziUPravokutnikuPodrucja_BezDopisanogGrada()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Ilica) };

        var result = await Resolver(geo, StubServiceArea.Box(ZagrebBox)).SearchAsync("ilica 10");

        Assert.Equal(AddressLookupStatus.Found, result.Status);
        Assert.Equal(1, geo.BoundedCalls);
        /* Stara pretraga dopisuje „, Zagreb, Croatia" i zakucani pravokutnik
           GRADA — mjesta u županiji time nikad ne dođu do kupca. */
        Assert.Equal(0, geo.ForwardCalls);
        Assert.Equal(ZagrebBox, geo.LastBounds);
    }

    [Fact]
    public async Task Ograniceno_IzbacujePogotkeIzvanPodrucja_ZadrzavaRedoslijed()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Krapina, Ilica, Samobor) };

        var result = await Resolver(geo, StubServiceArea.Box(ZagrebBox)).SearchAsync("ilica");

        Assert.Equal(AddressLookupStatus.Found, result.Status);
        Assert.Equal(new[] { Ilica.Label, Samobor.Label }, result.Hits.Select(h => h.Display));
        Assert.Equal(Krapina.Label, Assert.Single(result.OutsideHits).Display);
    }

    [Fact]
    public async Task SviPogociIzvanPodrucja_SuOutsideArea_NeNotFound()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Krapina, Karlovac) };

        var result = await Resolver(geo, StubServiceArea.Box(ZagrebBox)).SearchAsync("ilica");

        Assert.Equal(AddressLookupStatus.OutsideArea, result.Status);
        Assert.Empty(result.Hits);
        Assert.Equal(2, result.OutsideHits.Count);
    }

    [Fact]
    public async Task NemaPogodaka_JeNotFound()
    {
        var result = await Resolver(new RecordingGeocoder(), StubServiceArea.Box(ZagrebBox)).SearchAsync("xyzzy 99");

        Assert.Equal(AddressLookupStatus.NotFound, result.Status);
    }

    [Fact]
    public async Task PodrucjeBezPoligona_NePitaGeokoder()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Ilica) };

        var result = await Resolver(geo, StubServiceArea.Missing()).SearchAsync("ilica");

        Assert.Equal(AddressLookupStatus.AreaUnavailable, result.Status);
        Assert.Equal(0, geo.BoundedCalls + geo.ForwardCalls);
    }

    [Fact]
    public async Task Neograniceno_OstajeStaraPretraga()
    {
        var geo = new RecordingGeocoder { ForwardResponse = RecordingGeocoder.Hits(Krapina) };

        var result = await Resolver(geo, StubServiceArea.Unrestricted()).SearchAsync("ilica");

        Assert.Equal(AddressLookupStatus.Found, result.Status);
        Assert.Equal(1, geo.ForwardCalls);
        Assert.Equal(0, geo.BoundedCalls);
    }

    [Fact]
    public async Task Koordinata_UnutraIzvanINedostupno()
    {
        var geo = new RecordingGeocoder();

        Assert.Equal(AddressLookupStatus.Found,
            await Resolver(geo, StubServiceArea.Box(ZagrebBox)).CheckAsync(Ilica.Lat, Ilica.Lon));
        Assert.Equal(AddressLookupStatus.OutsideArea,
            await Resolver(geo, StubServiceArea.Box(ZagrebBox)).CheckAsync(Krapina.Lat, Krapina.Lon));
        // Bez poligona NIJE „izvan" — to bi naš kvar pretvorilo u kupčevu poruku.
        Assert.Equal(AddressLookupStatus.AreaUnavailable,
            await Resolver(geo, StubServiceArea.Missing()).CheckAsync(Ilica.Lat, Ilica.Lon));
    }

    // ── Prijedlozi ───────────────────────────────────────────────────────────

    private static async Task<IReadOnlyList<CustomerSuggestController.AddressSuggestion>> SuggestAsync(
        RecordingGeocoder geo, IServiceArea area)
    {
        var controller = new CustomerSuggestController(
            Resolver(geo, area),
            new MemoryCache(new MemoryCacheOptions()),
            NullLogger<CustomerSuggestController>.Instance);

        var result = await controller.Suggest("ilica", CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(result.Result);
        return Assert.IsAssignableFrom<IReadOnlyList<CustomerSuggestController.AddressSuggestion>>(ok.Value);
    }

    [Fact]
    public async Task Prijedlozi_FiltrirajuPrijeRezanjaNaPet()
    {
        // Tri pogotka IZVAN područja stoje ispred četiri UNUTAR.
        var outside = Enumerable.Range(1, 3)
            .Select(i => ($"{i}, Ilica, Krapina", 46.16 + i * 0.001, 15.88)).ToArray();
        var inside = Enumerable.Range(1, 4)
            .Select(i => ($"{i}, Ilica, Zagreb", 45.81 + i * 0.001, 15.97)).ToArray();
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(outside.Concat(inside).ToArray()) };

        var list = await SuggestAsync(geo, StubServiceArea.Box(ZagrebBox));

        /* DOKAZ DA TEST HVATA GREŠKU: u CustomerAddressResolver.Parse vrati
           rezanje na pet PRIJE filtra — prežive dva prijedloga, ne četiri. */
        Assert.Equal(4, list.Count);
        Assert.All(list, s => Assert.EndsWith("Zagreb", s.Label));
    }

    [Fact]
    public async Task Prijedlozi_NajvisePet()
    {
        var inside = Enumerable.Range(1, 8)
            .Select(i => ($"{i}, Ilica, Zagreb", 45.81 + i * 0.001, 15.97)).ToArray();
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(inside) };

        Assert.Equal(CustomerSuggestController.MaxResults, (await SuggestAsync(geo, StubServiceArea.Box(ZagrebBox))).Count);
    }

    [Fact]
    public async Task Prijedlozi_PodrucjeNedostupno_PrazanPopis()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Ilica) };

        Assert.Empty(await SuggestAsync(geo, StubServiceArea.Missing()));
        Assert.Equal(0, geo.BoundedCalls);
    }

    // ── Pokretanje analize ───────────────────────────────────────────────────

    private static (CustomerAnalysisController Controller, DreamDwellContext Context, SqliteConnection Connection)
        MakeStart(RecordingGeocoder geo, IServiceArea area)
    {
        var connection = new SqliteConnection("DataSource=:memory:");
        connection.Open();

        var context = new CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext(connection);
        context.Database.EnsureCreated();
        context.CustomerAccessTokens.Add(new CustomerAccessToken
        {
            Id = TokenId,
            Label = "Testni link",
            TokenHash = "h-" + Guid.NewGuid().ToString("N"),
            MaxAnalyses = 25,
        });
        context.SaveChanges();

        var controller = new CustomerAnalysisController(
            context,
            new AllSectionsGate(),
            Resolver(geo, area),
            Options.Create(new CustomerAnalysisOptions()),
            new ConfigurationBuilder().Build(),
            NullLogger<CustomerAnalysisController>.Instance);

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                    new[] { new Claim(CustomerAuth.TokenIdClaim, TokenId.ToString()) }, "Test")),
                Connection = { RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.9") },
            },
        };
        return (controller, context, connection);
    }

    private static CustomerAnalysisController.StartAnalysisRequest Picked((string Label, double Lat, double Lon) s) =>
        new() { Address = s.Label, Lat = s.Lat, Lon = s.Lon };

    [Fact]
    public async Task OdabraniPrijedlog_AnaliziraSvojuKoordinatu_NePretrazujeIspis()
    {
        // Za ISPIS prijedloga geokoder ne vraća ništa — točno ono što je kupcu
        // davalo „Adresu nismo pronašli".
        var geo = new RecordingGeocoder
        {
            ForwardResponse = "[]",
            BoundedResponse = "[]",
            ReverseResponse = """{"display_name":"Ilica 10, Zagreb","address":{"suburb":"Donji grad","city":"Zagreb"}}""",
        };
        var (controller, context, connection) = MakeStart(geo, StubServiceArea.Box(ZagrebBox));
        using var _ = connection;

        var result = await controller.Start(Picked(Ilica), CancellationToken.None);

        /* DOKAZ DA TEST HVATA GREŠKU: u Start zamijeni `if (hasCoords)` s
           `if (hasCoords && string.IsNullOrWhiteSpace(request.Address))` —
           ispis ode u pretragu, vrati [] i odgovor je 404. */
        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var response = Assert.IsType<CustomerAnalysisController.StartAnalysisResponse>(ok.Value);
        Assert.Equal(Ilica.Lat, response.Lat, 6);
        Assert.Equal(Ilica.Lon, response.Lon, 6);
        Assert.Equal(Ilica.Label, response.ResolvedAddress);
        // `address` objekt i dalje stiže (obrnutim geokodiranjem) — bez njega
        // tržišna cijena ne razriješi naselje → četvrt.
        Assert.NotNull(response.AddressDetails);
        Assert.Equal(0, geo.ForwardCalls + geo.BoundedCalls);

        var row = await context.CustomerAnalysisLog.SingleAsync();
        Assert.Equal("ok", row.Outcome);
        Assert.True(row.Charged);
    }

    [Fact]
    public async Task KoordinataIzvanPodrucja_422_BezNaplate_ZapisanoKaoOutsideArea()
    {
        var (controller, context, connection) = MakeStart(new RecordingGeocoder(), StubServiceArea.Box(ZagrebBox, AreaLabel));
        using var _ = connection;

        var result = await controller.Start(Picked(Krapina), CancellationToken.None);

        var obj = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, obj.StatusCode);
        Assert.Equal("outside_service_area", Prop(obj.Value, "error"));
        // Naziv područja iz konfiguracije — frontend ne drži zakucano ime grada.
        Assert.Equal(AreaLabel, Prop(obj.Value, "area"));

        var row = await context.CustomerAnalysisLog.SingleAsync();
        Assert.Equal("outside_area", row.Outcome);
        Assert.False(row.Charged);
        Assert.Equal(Krapina.Lat, row.Latitude!.Value, 6);
        Assert.Equal(0, (await context.CustomerAccessTokens.AsNoTracking().SingleAsync()).UsedAnalyses);
    }

    [Fact]
    public async Task UpisanaAdresaSamoIzvanPodrucja_JeOutsideArea_NeNotFound()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Krapina, Karlovac) };
        var (controller, context, connection) = MakeStart(geo, StubServiceArea.Box(ZagrebBox, AreaLabel));
        using var _ = connection;

        var result = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica" }, CancellationToken.None);

        var obj = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, obj.StatusCode);

        var row = await context.CustomerAnalysisLog.SingleAsync();
        Assert.Equal("outside_area", row.Outcome);
        Assert.Equal("ilica", row.RawQuery);
        // Zapisano je GDJE nas traže — prvi pogodak izvan područja.
        Assert.Equal(Krapina.Lat, row.Latitude!.Value, 6);
    }

    [Fact]
    public async Task UpisanaAdresa_PrviPogodakIzvanPodrucja_UzimaPrviUnutar()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Krapina, Samobor, Ilica) };
        var (controller, _, connection) = MakeStart(geo, StubServiceArea.Box(ZagrebBox));
        using var __ = connection;

        var result = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica" }, CancellationToken.None);

        var response = Assert.IsType<CustomerAnalysisController.StartAnalysisResponse>(
            Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.Equal(Samobor.Lat, response.Lat, 6);
        Assert.Equal(Samobor.Label, response.ResolvedAddress);
    }

    [Fact]
    public async Task PodrucjeNedostupno_503_BezNaplateIBezZapisa()
    {
        var geo = new RecordingGeocoder { BoundedResponse = RecordingGeocoder.Hits(Ilica) };
        var (controller, context, connection) = MakeStart(geo, StubServiceArea.Missing());
        using var _ = connection;

        var typed = await controller.Start(
            new CustomerAnalysisController.StartAnalysisRequest { Address = "ilica" }, CancellationToken.None);
        var picked = await controller.Start(Picked(Ilica), CancellationToken.None);

        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(typed.Result).StatusCode);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(picked.Result).StatusCode);
        // Naš kvar nije podatak o tome što ljudi traže, ni razlog za naplatu.
        Assert.Equal(0, await context.CustomerAnalysisLog.CountAsync());
        Assert.Equal(0, (await context.CustomerAccessTokens.AsNoTracking().SingleAsync()).UsedAnalyses);
    }

    // ── Sesija ───────────────────────────────────────────────────────────────

    private static async Task<CustomerSessionController.SessionDto> SessionAsync(IServiceArea area)
    {
        var connection = new SqliteConnection("DataSource=:memory:");
        connection.Open();
        using var _ = connection;
        var context = new CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext(connection);
        context.Database.EnsureCreated();

        var controller = new CustomerSessionController(
            context,
            new AllSectionsGate(),
            Options.Create(new CustomerAnalysisOptions()),
            area);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity("Test")) },
        };

        var result = await controller.GetSession(null, CancellationToken.None);
        return Assert.IsType<CustomerSessionController.SessionDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
    }

    [Fact]
    public async Task Sesija_KazeKojePodrucjePokrivamo_PrijeNegoKupacUpiseAdresu()
    {
        Assert.Equal(AreaLabel, (await SessionAsync(StubServiceArea.Box(ZagrebBox, AreaLabel))).ServiceArea);
        Assert.Null((await SessionAsync(StubServiceArea.Unrestricted())).ServiceArea);
    }
}
