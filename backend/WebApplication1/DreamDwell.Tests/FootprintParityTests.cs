using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Core.Services.DataServices;
using DreamDwell.Controllers;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// „Ista adresa — ista ocjena, bez obzira s kojeg je ekrana zatražena."
///
/// ZAŠTO
/// ─────
/// Karta šalje tlocrt odabrane zgrade, pa je sadržavanje zone računala
/// preklapanjem ≥ 50 %. Kupčeva `/analiza` i ekran za ugađanje tlocrt nisu imali
/// i računali su po TOČKI. Za zonske slojeve (buka, opasnosti, naselja) to je
/// razlika između udaljenosti 0 i stvarne — dakle razlika u ocjeni za istu
/// adresu (<c>NALAZ-cetiri-ocjene.md</c>).
///
/// Popravak: kad pozivatelj ne pošalje tlocrt, nađe ga server
/// (<see cref="IBuildingFootprintResolver"/>). Ovi testovi čuvaju da ta dva
/// puta daju ISTI ulaz u izračun.
///
/// Fixture je namjerno postavljen tako da točka NIJE u zoni, a zgrada JEST
/// preklopljena preko praga — da se „po točki" i „po tlocrtu" uopće mogu
/// razlikovati. Bez toga bi test prolazio i kad popravka nema.
/// </summary>
public class FootprintParityTests
{
    // HTRS96 (SRID 3765), okolica Zagreba. Zona pokriva x ∈ [500, 600].
    private const double PointX = 450.0;   // IZVAN zone
    private const double PointY = 1000.0;

    /// <summary>Zona: kvadrat koji NE sadrži točku, ali sadrži većinu tlocrta.</summary>
    private static Polygon ZonePolygon()
    {
        var gf = NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);
        return gf.CreatePolygon(new[]
        {
            new Coordinate(500, 900), new Coordinate(600, 900),
            new Coordinate(600, 1100), new Coordinate(500, 1100),
            new Coordinate(500, 900),
        });
    }

    /// <summary>
    /// Tlocrt zgrade: x ∈ [440, 590]. Sadrži točku (450) i preklapa zonu s
    /// 90/150 = 60 % > SubstantialOverlapThreshold (50 %).
    /// </summary>
    private static Polygon BuildingFootprint()
    {
        var gf = NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);
        return gf.CreatePolygon(new[]
        {
            new Coordinate(440, 950), new Coordinate(590, 950),
            new Coordinate(590, 1050), new Coordinate(440, 1050),
            new Coordinate(440, 950),
        });
    }

    private sealed class StubResolver(Geometry? footprint) : IBuildingFootprintResolver
    {
        public Task<Building?> FindSmallestContainingAsync(double lat, double lon, CancellationToken ct = default)
            => Task.FromResult<Building?>(null);

        public Task<(Geometry? Footprint, Point? Centroid)> TryResolveHtrs96Async(
            double lat, double lon, CancellationToken ct = default)
        {
            if (footprint == null) return Task.FromResult<(Geometry?, Point?)>((null, null));
            var centroid = footprint.Centroid;
            centroid.SRID = 3765;
            return Task.FromResult<(Geometry?, Point?)>((footprint, centroid));
        }
    }

    private static IConfiguration Config(bool resolveWhenMissing = true) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Scoring:ResolveBuildingFootprintWhenMissing"] = resolveWhenMissing ? "true" : "false",
            })
            .Build();

    private static async Task<ScoreCalculationFromDataRequest> BuildAsync(
        string? clientGeoJson, Geometry? resolverFootprint, bool resolveWhenMissing = true)
    {
        var service = new CustomerScoreService(
            new PolygonOnlyConfigurationService(ZonePolygon()),
            new StubResolver(resolverFootprint),
            // Svjež keš po pozivu — inače bi jedan test punio ulaz drugome.
            new MemoryCache(new MemoryCacheOptions()),
            Config(resolveWhenMissing));

        // Koordinate su svejedno koje — stub ne geokodira; bitna je geometrija.
        return await service.BuildRequestAsync(45.81, 15.98, clientGeoJson);
    }

    private static bool ZoneContains(ScoreCalculationFromDataRequest req) =>
        req.PolygonPois!.Single().Polygons!.All(p => p.ContainsLocation);

    /// <summary>
    /// Ako ovo padne, fixture više ne razlikuje „po točki" od „po tlocrtu" i
    /// svi ostali testovi u razredu postaju bezvrijedni — prolazili bi i bez
    /// popravka.
    /// </summary>
    [Fact]
    public async Task Fixture_BezTlocrta_TockaNijeUZoni()
    {
        var req = await BuildAsync(clientGeoJson: null, resolverFootprint: null, resolveWhenMissing: false);
        Assert.False(ZoneContains(req));
        Assert.Equal("none", req.FootprintSource);
    }

    [Fact]
    public async Task ServerRazrijesenTlocrt_DajeIstoSadrzavanjeKaoKlijentov()
    {
        // Karta: tlocrt stiže iz zahtjeva.
        var odKlijenta = await BuildAsync(GeoJsonFootprint(), resolverFootprint: null);
        // /analiza i ugađanje: tlocrt nalazi server za ISTU zgradu.
        var sServera = await BuildAsync(clientGeoJson: null, resolverFootprint: BuildingFootprint());

        Assert.True(ZoneContains(odKlijenta));

        /* DOKAZ DA TEST HVATA GREŠKU: ugasi razrješavanje u
           `CustomerScoreService.BuildRequestAsync` (ili postavi zastavicu na
           false) — sadržavanje padne na točku i ova tvrdnja pukne. */
        Assert.Equal(ZoneContains(odKlijenta), ZoneContains(sServera));
        Assert.True(ZoneContains(sServera));
    }

    /// <summary>
    /// Korajca 37: sadržavanje se stavljalo na razini SLOJA na svaki poligon,
    /// a poligon koji „sadrži lokaciju" dobiva udaljenost 0 — pa je daleki
    /// poligon istog sloja vrijedio kao da je ispod nosa (10/10 uz objekt na
    /// ~950 m). Sada samo poligon koji doista pokriva adresu nosi zastavicu.
    /// </summary>
    [Fact]
    public async Task SadrzavanjeJePoPoligonu_NePoSloju()
    {
        var gf = NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);
        var daleko = gf.CreatePolygon(new[]
        {
            new Coordinate(5000, 5000), new Coordinate(5100, 5000),
            new Coordinate(5100, 5100), new Coordinate(5000, 5100),
            new Coordinate(5000, 5000),
        });
        var service = new CustomerScoreService(
            new PolygonOnlyConfigurationService(ZonePolygon(), new[] { daleko }),
            new StubResolver(BuildingFootprint()),
            new MemoryCache(new MemoryCacheOptions()),
            Config());

        var req = await service.BuildRequestAsync(45.81, 15.98, null);
        var polys = req.PolygonPois!.Single().Polygons!;

        Assert.Equal(2, polys.Count);
        Assert.Equal(1, polys.Count(p => p.ContainsLocation));
    }

    [Fact]
    public async Task PodrijetloTlocrta_ZavrsavaUZahtjevu()
    {
        Assert.Equal("client", (await BuildAsync(GeoJsonFootprint(), null)).FootprintSource);
        Assert.Equal("resolved", (await BuildAsync(null, BuildingFootprint())).FootprintSource);
        Assert.Equal("none", (await BuildAsync(null, null)).FootprintSource);
    }

    /// <summary>
    /// Zastavica mora stvarno gasiti razrješavanje — grad bez tablice građevina
    /// se na nju oslanja.
    /// </summary>
    [Fact]
    public async Task UgasenaZastavica_NeTraziTlocrt()
    {
        var req = await BuildAsync(null, BuildingFootprint(), resolveWhenMissing: false);
        Assert.Equal("none", req.FootprintSource);
        Assert.False(ZoneContains(req));
    }

    /// <summary>
    /// Keširani ulaz se dijeli, ali gornji objekt NE — `ScoreForLocation` na
    /// njega piše klizače. Da se dijelio, ugađanje jednog zahtjeva curilo bi u
    /// sljedeći, a to je gora greška od sporosti koju keš rješava.
    /// </summary>
    [Fact]
    public async Task Kes_NeNosiUgadanjeIzZahtjevaUZahtjev()
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var service = new CustomerScoreService(
            new PolygonOnlyConfigurationService(ZonePolygon()),
            new StubResolver(BuildingFootprint()),
            cache,
            Config());

        /* TRI poziva, ne dva. Prvi je promašaj keša i vraća kopiju svježe
           sagrađenog ulaza — na njemu se curenje NE MOŽE vidjeti, jer keširani
           objekt nikad nije bio u njegovim rukama. Curenje je moguće tek između
           dva POGOTKA keša, pa se mora mutirati DRUGI poziv i provjeriti treći.
           (Prva verzija ovog testa je mutirala prvi i prolazila i s namjerno
           pokvarenim kodom.) */
        await service.BuildRequestAsync(45.81, 15.98);

        var drugi = await service.BuildRequestAsync(45.81, 15.98);
        drugi.CategoryOverrides = new Dictionary<int, CategoryTuning>
        {
            [7] = new CategoryTuning { TotalScoreWeight = 40 },
        };
        drugi.CategoryImportance = new Dictionary<int, double> { [7] = 5.0 };

        var treci = await service.BuildRequestAsync(45.81, 15.98);

        /* DOKAZ DA TEST HVATA GREŠKU: vrati `return cached;` umjesto
           `return Clone(cached);` — treći zahtjev naslijedi klizače drugog. */
        Assert.Null(treci.CategoryOverrides);
        Assert.Null(treci.CategoryImportance);

        // Sadržaj ulaza je i dalje isti — keš mora vrijediti, ne samo biti siguran.
        Assert.Equal(drugi.FootprintSource, treci.FootprintSource);
        Assert.Equal(ZoneContains(drugi), ZoneContains(treci));
    }

    /// <summary>
    /// GeoJSON (WGS84) tlocrta koji se nakon reprojekcije poklapa s
    /// <see cref="BuildingFootprint"/>. Gradi se iz HTRS96 koordinata unatrag,
    /// da obje strane usporedbe opisuju istu zgradu.
    /// </summary>
    private static string GeoJsonFootprint()
    {
        var ring = BuildingFootprint().Shell.Coordinates
            .Select(c => Business.Services.Geom.TransformService.TransformHTRS96ToWgs84(new Point(c.X, c.Y)))
            .Select(p => $"[{p.X.ToString(System.Globalization.CultureInfo.InvariantCulture)},{p.Y.ToString(System.Globalization.CultureInfo.InvariantCulture)}]");
        return $"{{\"type\":\"Polygon\",\"coordinates\":[[{string.Join(',', ring)}]]}}";
    }
}
