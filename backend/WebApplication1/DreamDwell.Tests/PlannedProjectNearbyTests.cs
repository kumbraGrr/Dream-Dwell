using System.Reflection;
using Business.Services.PlannedProjects;
using Core.Infrastructure.Data.Models;
using DreamDwell.Auth;
using DreamDwell.Controllers;
using DreamDwell.Controllers.PlannedProjects;
using DreamDwell.Services.Customer;
using DreamDwell.Services.PlannedProjects;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Faza D — planirani zahvati u izvještaju (PLAN-planned-projects.md §8).
///
/// Tri stvari se ovdje čuvaju, jer bi svaka tiho lagala u dokumentu koji kupac
/// čuva zauvijek:
///   1. udaljenost i SMJER odgovaraju stvarnosti (provjereno na Korajca 37
///      protiv ArcGIS servisa Grada Zagreba, 20. 10. 2026.);
///   2. u izvještaj ide SAMO prihvaćeno, s provjerljivom lokacijom;
///   3. radijus je po izvoru, iz konfiguracije.
/// </summary>
public class PlannedProjectNearbyTests
{
    // Ulica Vilima Korajca 37 — HTRS96 (452060, 5073944) → WGS84 (utils/htrs96.js).
    private const double KorajcaLat = 45.803692192963446;
    private const double KorajcaLon = 15.88324155693422;

    // Točke iz KapitalnaUlaganja2024_novo (outSR=4326), dohvaćene 21. 10. 2026.
    private static readonly (double Lat, double Lon) DomZdravljaSpansko = (45.80290697586995, 15.895090132262297);
    private static readonly (double Lat, double Lon) DvMalesnica = (45.80148908918062, 15.888415840080604);
    private static readonly (double Lat, double Lon) OsDvJankomir = (45.805990651079064, 15.884214563007259);

    private static readonly GeometryFactory Wgs84 = new(new PrecisionModel(), 4326);

    private static Point Pt((double Lat, double Lon) p) => Wgs84.CreatePoint(new Coordinate(p.Lon, p.Lat));

    // ─────────────────────────────────────────────────────────────────────────
    // 1. Geometrija — udaljenost i smjer
    // ─────────────────────────────────────────────────────────────────────────

    [Theory]
    // Ono što je vlasnik ručno pisao u pitch izvještaju: dom zdravlja ~1 km
    // istočno, novi vrtić južno (JI), škola i vrtić Jankomir sjeverno.
    [InlineData("Dom zdravlja – ambulanta Špansko", 923, 67.5, 112.5)]
    [InlineData("DV Malešnica", 470, 112.5, 157.5)]
    [InlineData("OŠ i DV Jankomir – Malešnica", 266, -22.5, 22.5)]
    public void KorajcaStvarneTocke_UdaljenostISmjer(string label, double expectedM, double minBearing, double maxBearing)
    {
        var target = label switch
        {
            "DV Malešnica" => DvMalesnica,
            "OŠ i DV Jankomir – Malešnica" => OsDvJankomir,
            _ => DomZdravljaSpansko,
        };

        var measured = PlannedProjectGeo.DistanceAndBearing(KorajcaLat, KorajcaLon, Pt(target));

        Assert.NotNull(measured);
        var (distance, bearing) = measured!.Value;
        Assert.InRange(distance, expectedM - 10, expectedM + 10);
        Assert.NotNull(bearing);
        // Sjeverni sektor prelazi 0°, pa se kut svodi na (-180, 180].
        var b = bearing!.Value > 180 ? bearing.Value - 360 : bearing.Value;
        Assert.InRange(b, minBearing, maxBearing);
    }

    [Fact]
    public void Linija_MjeriSeDoNajblizeTocke_NeDoPrvogVrha()
    {
        // Prometnica 200 m sjeverno, od 1 km zapadno do 1 km istočno. Prvi vrh
        // je ~1 km daleko na zapadu; čitatelj mora dobiti „200 m sjeverno".
        var dLat = 200.0 / 111195.0;
        var dLon = 1000.0 / (111195.0 * Math.Cos(KorajcaLat * Math.PI / 180));
        var line = Wgs84.CreateLineString(new[]
        {
            new Coordinate(KorajcaLon - dLon, KorajcaLat + dLat),
            new Coordinate(KorajcaLon + dLon, KorajcaLat + dLat),
        });

        var (distance, bearing) = PlannedProjectGeo.DistanceAndBearing(KorajcaLat, KorajcaLon, line)!.Value;

        Assert.InRange(distance, 195, 205);
        Assert.NotNull(bearing);
        var b = bearing!.Value > 180 ? bearing.Value - 360 : bearing.Value;
        Assert.InRange(b, -2, 2);
    }

    [Fact]
    public void PoligonKojiSadrziLokaciju_NulaMetaraBezSmjera()
    {
        var d = 0.002;
        var zone = Wgs84.CreatePolygon(new[]
        {
            new Coordinate(KorajcaLon - d, KorajcaLat - d),
            new Coordinate(KorajcaLon + d, KorajcaLat - d),
            new Coordinate(KorajcaLon + d, KorajcaLat + d),
            new Coordinate(KorajcaLon - d, KorajcaLat + d),
            new Coordinate(KorajcaLon - d, KorajcaLat - d),
        });

        var (distance, bearing) = PlannedProjectGeo.DistanceAndBearing(KorajcaLat, KorajcaLon, zone)!.Value;

        Assert.Equal(0, distance, 3);
        // „Oko 0 m sjeverno" bilo bi besmisleno — smjer izostaje.
        Assert.Null(bearing);
    }

    [Fact]
    public void PraznaGeometrija_NemaMjerenja()
    {
        Assert.Null(PlannedProjectGeo.DistanceAndBearing(KorajcaLat, KorajcaLon, null));
        Assert.Null(PlannedProjectGeo.DistanceAndBearing(KorajcaLat, KorajcaLon, Wgs84.CreatePoint()));
    }

    [Fact]
    public void Predfiltar_PokrivaRadijusIPoDuzini()
    {
        // Istočno-zapadni stupanj je na 45,8° ~30 % kraći: predfiltar izveden
        // iz stupnja širine propustio bi zahvat 950 m istočno uz radijus 1 km.
        var deg = PlannedProjectGeo.PrefilterDegrees(1000, KorajcaLat);
        var lonDegFor1Km = 1000.0 / (111195.0 * Math.Cos(KorajcaLat * Math.PI / 180));
        Assert.True(deg >= lonDegFor1Km * 0.999);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. Što smije u izvještaj
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task SamoPrihvaceno_SProvjerljivomLokacijom()
    {
        await using var db = NewContext();
        var src = AddSource(db, 1, "Kapitalna ulaganja 2024.", 1000, "Kapitalna ulaganja Grada Zagreba 2024.");
        AddCandidate(db, 10, src, "DZ Špansko", DomZdravljaSpansko, PlannedProjectReviewStatus.Prihvaceno);
        // Nepregledan prijedlog uvoza nije tvrdnja.
        AddCandidate(db, 11, src, "Novo, nepregledano", DvMalesnica, PlannedProjectReviewStatus.Novo);
        // Izvor se promijenio nakon odluke — dok se ne potvrdi ponovno, ne ide van.
        AddCandidate(db, 12, src, "Promijenjeno", DvMalesnica, PlannedProjectReviewStatus.Promijenjeno);
        AddCandidate(db, 13, src, "Odbijeno", DvMalesnica, PlannedProjectReviewStatus.Odbijeno);
        AddCandidate(db, 14, src, "Ignorirano", DvMalesnica, PlannedProjectReviewStatus.Ignorirano);
        // Prihvaćeno, ali lokacija nije provjerljiva — „oko 300 m sjeverno"
        // o centru četvrti bila bi izmišljena tvrdnja.
        AddCandidate(db, 15, src, "Četvrt", OsDvJankomir, PlannedProjectReviewStatus.Prihvaceno, precision: "district");
        // Gotov zahvat je postojeći objekt, otkazan ne smije nositi ništa (PLAN §2.1).
        AddCandidate(db, 16, src, "Izgrađeno", OsDvJankomir, PlannedProjectReviewStatus.Prihvaceno, status: "gotovo");
        AddCandidate(db, 17, src, "Otkazano", OsDvJankomir, PlannedProjectReviewStatus.Prihvaceno, status: "otkazano");
        await db.SaveChangesAsync();

        var items = await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 20, default);

        var only = Assert.Single(items);
        Assert.Equal(10, only.Id);
        Assert.InRange(only.DistanceM, 913, 933);
        Assert.Equal("Kapitalna ulaganja Grada Zagreba 2024.", only.SourceCitation);
    }

    [Fact]
    public async Task OperaterovaIspravkaLokacije_StreetSmije()
    {
        await using var db = NewContext();
        var src = AddSource(db, 1, "Izvor", 1000, null);
        AddCandidate(db, 20, src, "Ispravljeno", DvMalesnica, PlannedProjectReviewStatus.Prihvaceno, precision: "street");
        await db.SaveChangesAsync();

        var items = await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 20, default);

        Assert.Single(items);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. Radijus po izvoru, navod, poredak
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task RadijusJePoIzvoru_NavodPadaNaNaziv_PoredakPoUdaljenosti()
    {
        await using var db = NewContext();
        // Uži izvor: dom zdravlja na ~923 m mu je izvan dosega.
        var narrow = AddSource(db, 1, "Uski izvor", 500, null);
        var wide = AddSource(db, 2, "Široki izvor", 1000, "  ");
        AddCandidate(db, 30, narrow, "DZ izvan 500 m", DomZdravljaSpansko, PlannedProjectReviewStatus.Prihvaceno);
        AddCandidate(db, 31, narrow, "Vrtić unutar 500 m", DvMalesnica, PlannedProjectReviewStatus.Prihvaceno);
        AddCandidate(db, 32, wide, "DZ unutar 1000 m", DomZdravljaSpansko, PlannedProjectReviewStatus.Prihvaceno);
        AddCandidate(db, 33, wide, "Škola Jankomir", OsDvJankomir, PlannedProjectReviewStatus.Prihvaceno);
        await db.SaveChangesAsync();

        var items = await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 20, default);

        Assert.Equal(new long[] { 33, 31, 32 }, items.Select(i => i.Id).ToArray());
        // Bez navoda (NULL ili samo razmaci) izvještaj piše naziv izvora.
        Assert.Equal("Široki izvor", items.Single(i => i.Id == 32).SourceCitation);
        Assert.Equal("Uski izvor", items.Single(i => i.Id == 31).SourceCitation);
    }

    [Fact]
    public async Task BezIzvora_PrazanPopis()
    {
        await using var db = NewContext();
        var items = await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 20, default);
        Assert.Empty(items);
    }

    [Fact]
    public async Task GeometrijaImaPrednostPredLatLon()
    {
        // Linija čiji je prvi vrh (Lat/Lon kandidata) 1,5 km daleko, a sama
        // prolazi 200 m sjeverno — mjeri se geometrija, ne reprezentativna točka.
        await using var db = NewContext();
        var src = AddSource(db, 1, "Promet", 1000, null);
        var dLat = 200.0 / 111195.0;
        var dLon = 1500.0 / (111195.0 * Math.Cos(KorajcaLat * Math.PI / 180));
        var line = Wgs84.CreateLineString(new[]
        {
            new Coordinate(KorajcaLon - dLon, KorajcaLat + dLat),
            new Coordinate(KorajcaLon + dLon, KorajcaLat + dLat),
        });
        AddCandidate(db, 40, src, "Prometnica", (KorajcaLat + dLat, KorajcaLon - dLon),
            PlannedProjectReviewStatus.Prihvaceno, geom: line);
        await db.SaveChangesAsync();

        var only = Assert.Single(await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 20, default));
        Assert.InRange(only.DistanceM, 195, 205);
    }

    [Fact]
    public async Task Ogranicenje_IstiUlazIstiRedoslijed()
    {
        await using var db = NewContext();
        var src = AddSource(db, 1, "Izvor", 1000, null);
        // Dva zahvata na istoj točki: poredak mora biti stabilan (Id), jer je
        // snimka izvještaja reproducibilna.
        AddCandidate(db, 51, src, "B", DvMalesnica, PlannedProjectReviewStatus.Prihvaceno);
        AddCandidate(db, 50, src, "A", DvMalesnica, PlannedProjectReviewStatus.Prihvaceno);
        AddCandidate(db, 52, src, "C", DomZdravljaSpansko, PlannedProjectReviewStatus.Prihvaceno);
        await db.SaveChangesAsync();

        var items = await new PlannedProjectNearbyService(db).FindNearAsync(KorajcaLat, KorajcaLon, 2, default);

        Assert.Equal(new long[] { 50, 51 }, items.Select(i => i.Id).ToArray());
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 4. Brave na endpointu i konfiguracija u Manageru
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Endpoint_KupacSamoUzPlacenuSekcijuIPropusnicu()
    {
        var t = typeof(PlannedProjectReportController);

        var section = t.GetCustomAttribute<RequiresSectionAttribute>();
        Assert.NotNull(section);
        Assert.Equal(new[] { "planned_projects" }, section!.SectionKeys);
        // Propusnica veže latitude/longitude uz plaćenu adresu — bez nje bi
        // link vukao zahvate za proizvoljne koordinate.
        Assert.NotNull(t.GetCustomAttribute<RequiresAnalysisAttribute>());
        Assert.Null(t.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Contains(CustomerAuth.Scheme, t.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
        // Kupčev endpoint bez ograničenja obujma bio bi nova rupa (reportSections.gate.test.js).
        Assert.Equal(CustomerRateLimit.DataReadsPolicyName,
            t.GetCustomAttribute<Microsoft.AspNetCore.RateLimiting.EnableRateLimitingAttribute>()!.PolicyName);
    }

    [Fact]
    public void ManagerApi_OstajeSamoInterni()
    {
        // Manager API piše izvore i odluke — kupčeva shema ondje nema što tražiti.
        var auth = typeof(PlannedProjectController).GetCustomAttribute<AuthorizeAttribute>();
        Assert.NotNull(auth);
        Assert.DoesNotContain(CustomerAuth.Scheme, auth!.AuthenticationSchemes ?? "");
    }

    [Fact]
    public async Task Manager_IzmjenaBezPolja_NeVracaRadijusNiNavod()
    {
        // Prekidač „Uključen" šalje cijeli DTO; stari klijent nova polja ne zna.
        // Ni jedno ni drugo ne smije tiho vratiti radijus na 1000 i obrisati navod.
        await using var db = NewContext();
        AddSource(db, 1, "Izvor", 750, "Navod");
        await db.SaveChangesAsync();
        var controller = new PlannedProjectController(db, new NoImport());

        await controller.UpdateSource(1, new PlannedProjectSourceUpsertDto { Name = "Izvor", Url = "https://x", IsEnabled = false }, default);
        var kept = await db.PlannedProjectSources.AsNoTracking().SingleAsync();
        Assert.Equal(750, kept.ReportRadiusMeters);
        Assert.Equal("Navod", kept.ReportCitation);

        // Prazan navod = obriši (izvještaj tada piše Name).
        await controller.UpdateSource(1, new PlannedProjectSourceUpsertDto { Name = "Izvor", Url = "https://x", ReportCitation = "", ReportRadiusMeters = 1200 }, default);
        var changed = await db.PlannedProjectSources.AsNoTracking().SingleAsync();
        Assert.Equal(1200, changed.ReportRadiusMeters);
        Assert.Null(changed.ReportCitation);
    }

    [Theory]
    [InlineData(10)]
    [InlineData(20000)]
    public async Task Manager_RadijusIzvanGranica_400(int radius)
    {
        await using var db = NewContext();
        AddSource(db, 1, "Izvor", 1000, null);
        await db.SaveChangesAsync();
        var controller = new PlannedProjectController(db, new NoImport());

        var result = await controller.UpdateSource(1, new PlannedProjectSourceUpsertDto { Name = "Izvor", Url = "https://x", ReportRadiusMeters = radius }, default);

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Equal(1000, (await db.PlannedProjectSources.AsNoTracking().SingleAsync()).ReportRadiusMeters);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Pomoćno
    // ─────────────────────────────────────────────────────────────────────────

    private static PlannedProjectSource AddSource(DreamDwellContext db, long id, string name, int radius, string? citation)
    {
        var s = new PlannedProjectSource
        {
            Id = id,
            Name = name,
            Url = "https://example.test/query",
            ReportRadiusMeters = radius,
            ReportCitation = citation,
        };
        db.PlannedProjectSources.Add(s);
        return s;
    }

    private static void AddCandidate(
        DreamDwellContext db, long id, PlannedProjectSource source, string title,
        (double Lat, double Lon) at, string reviewStatus,
        string precision = "exact", Geometry? geom = null, string status = "unknown")
    {
        db.PlannedProjectCandidates.Add(new PlannedProjectCandidate
        {
            Id = id,
            SourceId = source.Id,
            ExternalId = id.ToString(),
            ContentHash = "h",
            Title = title,
            Lat = at.Lat,
            Lon = at.Lon,
            // Točke ostaju bez geometrije, kao nakon uvoza (geom_4326 puni
            // trigger u bazi) — servis tada mjeri iz Lat/Lon.
            Geom4326 = geom,
            LocationPrecision = precision,
            Status = status,
            ReviewStatus = reviewStatus,
            LastSeenAt = new DateTime(2026, 10, 20, 0, 0, 0, DateTimeKind.Utc),
        });
    }

    private static DreamDwellContext NewContext()
    {
        var options = new DbContextOptionsBuilder<DreamDwellContext>()
            .UseInMemoryDatabase($"planned-{Guid.NewGuid():N}")
            .Options;
        return new InMemoryContext(options);
    }

    /// <summary>jsonb stupce InMemory ne zna mapirati — v. CustomerScoreParityTests.</summary>
    private sealed class InMemoryContext(DbContextOptions<DreamDwellContext> options)
        : DreamDwellContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);
            modelBuilder.Entity<CustomerAccessToken>().Ignore(e => e.SectionOverride);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.QueryParams);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.FieldMapping);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.CategoryMapping);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.StatusMapping);
            modelBuilder.Entity<PlannedProjectCandidate>().Ignore(e => e.RawJson);
        }
    }

    private sealed class NoImport : IPlannedProjectImportService
    {
        public Task<ImportRunResult> RunAsync(long sourceId, CancellationToken ct) => throw new NotSupportedException();
        public Task<Dictionary<long, ImportRunResult>> RunAllAsync(CancellationToken ct) => throw new NotSupportedException();
    }
}
