using Core.Geo;
using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Core.Services.DataServices;
using DreamDwell.Controllers;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Zadaća „odsutna kategorija ne ulazi u ocjenu".
///
/// B0 (mjerni alat): ista lokacija, tržnica prisutna blizu / odsutna. Tvrdnja:
/// odsutnost NIJE bolja od prisutnosti — dok je filter izbacivao prazne
/// kategorije iz ponderiranog prosjeka, izbacivanje niske ocjene PODIZALO je
/// prosjek (na stvarnoj adresi: bez tržnice 6,80; s tržnicom na 300 m 5,80).
///
/// DOKAZI DA PADAJU (pravilo „test se mora dokazati", proven manually i vraćeno):
///  • <see cref="OdsutnostNijeBoljaOdPrisutnosti"/> — vrati stari filter
///    (samo <c>HasData</c>) u <c>ScienceScoreCalculator</c>: redak s kaznom
///    nestane, total skoči na razinu bez tržnice i test pocrveni.
///  • <see cref="SlojNijeUpitan_NijeNedostatakLokacije"/> — makni uvjet
///    <c>LayerQueried</c> iz filtra: redak se pojavi i kad sloj NIJE upitan.
///  • <see cref="ZadanoNeKaznjava"/> — zamijeni <c>c.PenalizeAbsence</c> u
///    filtru s <c>true</c>: redak se pojavi i bez operaterove odluke.
///  • <see cref="NoPresentWeightNakonOzivljavanjaMijenjaOcjenu"/> — isti
///    stari filter: oba retka nestanu, tvrdnje o 4,60/1,27 padaju.
/// </summary>
public class ScienceAbsencePenaltyTests
{
    private static readonly Guid FullCustomer   = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid LimitedCustomer = Guid.Parse("22222222-2222-2222-2222-222222222222");

    private sealed class FixedGate(HashSet<string> enabled) : ICustomerSectionGate
    {
        public Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(enabled.Contains(sectionKey));

        public Task<HashSet<string>> EnabledKeysAsync(
            IEnumerable<string> candidateKeys,
            Guid? customerTokenId,
            CancellationToken ct = default)
            => Task.FromResult(candidateKeys.Where(enabled.Contains).ToHashSet(StringComparer.Ordinal));
    }

    private sealed class StubConfigurationService(List<Categories> categories) : IConfigurationService
    {
        public Task<List<Categories>> GetAllCategories() => Task.FromResult(categories);
        public Task<bool> Add() => throw new NotSupportedException();
        public Task<bool> Update() => throw new NotSupportedException();
        public Task<bool> Delete() => throw new NotSupportedException();
        public Task<bool> Get() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTyped() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedPoints() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedPolygonPoints() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedLines() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedAreas() => throw new NotSupportedException();
        public Task<ConfigurationModel?> GetTypedById(int id) => throw new NotSupportedException();
        public Task<ConfigurationModel> CreateTyped(ConfigurationModel config) => throw new NotSupportedException();
        public Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config) => throw new NotSupportedException();
        public Task<bool> DeleteTyped(int id) => throw new NotSupportedException();
        public string BuildQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
        public string BuildPolygonToPointQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public string BuildTypedQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public string BuildPolygonQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public Task<List<PointGenericConfigModel>> GetWithingPolygon(string wktPolygon, string query) => throw new NotSupportedException();
        public Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string polygonWkt, string query, string typeField) => throw new NotSupportedException();
        public Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string polygonWkt, string query, string typeField) => throw new NotSupportedException();
        public string BuildGroupedQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
        public Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string polygonWkt, string query) => throw new NotSupportedException();
        public Task<string> GetPolygonWkt(CoordinateModel coordinate, string costing, int time) => throw new NotSupportedException();
        public Task<List<object>> GetPoiData(string tableName, int limit = 100, int offset = 0,
            string? fclass = null, string? search = null, bool? validated = null) => throw new NotSupportedException();
        public Task<int> CountPoiData(string tableName, string? fclass = null, string? search = null,
            bool? validated = null) => throw new NotSupportedException();
        public Task<List<object>> GetPoiDataWithinPolygon(string tableName, string polygonWkt) => throw new NotSupportedException();
        public Task<bool> DeletePoiRecord(string tableName, int id) => throw new NotSupportedException();
        public Task<object?> UpdatePoiRecord(string tableName, int id, Dictionary<string, object> recordData) => throw new NotSupportedException();
        public Task<List<string>> GetAvailableTables() => throw new NotSupportedException();
        public Task<HashSet<string>> GetExistingTableNames() => throw new NotSupportedException();
        public Task<HashSet<string>> GetTableColumns(string tableName) => throw new NotSupportedException();
        public Task<List<object>> GetRawData(string query) => throw new NotSupportedException();
        public Task<bool> ExecuteRawQuery(string query) => throw new NotSupportedException();
        public Task<List<Icons>> GetAllIcons() => throw new NotSupportedException();
        public Task<Categories> CreateCategory(Categories category) => throw new NotSupportedException();
        public Task<Categories?> UpdateCategory(int id, Categories category) => throw new NotSupportedException();
        public Task<bool> DeleteCategory(int id) => throw new NotSupportedException();
        public Task<Icons> CreateIcon(Icons icon) => throw new NotSupportedException();
        public Task<Icons?> UpdateIcon(int id, Icons icon) => throw new NotSupportedException();
        public Task<bool> DeleteIcon(int id) => throw new NotSupportedException();
        public string BuildTypedQueryWithFiltering(string tableName, List<string> columnNames, string typeColumn, List<string> typeValues) => throw new NotSupportedException();
    }

    /// <summary>
    /// Npgsql jsonb vs InMemory — v. isto objašnjenje u
    /// <c>CustomerScoreParityTests</c>; popis se dopunjuje tek kad test padne.
    /// </summary>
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

    // ── Fixture ───────────────────────────────────────────────────────────────

    private const int MarketId = 99;

    /// <summary>
    /// Tri stalne kategorije s dobrim sadržajem + tržnica. Tržnica ima
    /// TopNPois = 1 (rijetka po prirodi — jedna je dovoljna za zasićenje; v.
    /// nalaz A4 o petorki) i NoPresentWeight = 1,0 (umjerena kazna za prazninu).
    /// </summary>
    private static List<Categories> Categories(bool penalizeMarket, double marketNoPresentWeight = 1.0) => new()
    {
        // Oznake po sekcijama (isto kao u CustomerScoreParityTests): po njima
        // CustomerCategoryFilter veže redak na sekciju, pa suženi paket stvarno
        // izbaci škole iz PRIKAZA (total ostaje isti).
        new Categories { Id = 1, Name = "Osnovne škole", DefaultWeight = 8, SemanticTags = new[] { "education" } },
        new Categories { Id = 2, Name = "Parkovi", DefaultWeight = 6, SemanticTags = new[] { "green" } },
        new Categories { Id = 3, Name = "Trgovine", DefaultWeight = 4, SemanticTags = null },
        new Categories
        {
            Id = MarketId,
            Name = "Tržnice",
            DefaultWeight = 1,
            TopNPois = 1,
            NoPresentWeight = marketNoPresentWeight,
            PenalizeAbsence = penalizeMarket,
        },
    };

    private static List<PointPoiGroup> BaseGroups() => new()
    {
        new()
        {
            CategoryId = 1,
            Pois = new List<PointPoiData>
            {
                new() { Latitude = 45.8104, Longitude = 15.9804 },
                new() { Latitude = 45.8108, Longitude = 15.9808 },
            },
        },
        new()
        {
            CategoryId = 2,
            Pois = new List<PointPoiData> { new() { Latitude = 45.8118, Longitude = 15.9812 } },
        },
        new()
        {
            CategoryId = 3,
            Pois = new List<PointPoiData> { new() { Latitude = 45.8092, Longitude = 15.9792 } },
        },
    };

    private static PointPoiGroup MarketGroup(double deltaLat)
        => new()
        {
            CategoryId = MarketId,
            Pois = new List<PointPoiData> { new() { Latitude = 45.81 + deltaLat, Longitude = 15.98 } },
        };

    private static async Task<ScienceScoreResponse> CalculateAsync(
        List<Categories> categories,
        ScoreCalculationFromDataRequest request,
        Guid? tokenId = null,
        HashSet<string>? enabled = null)
    {
        var options = new DbContextOptionsBuilder<DreamDwellContext>()
            .UseInMemoryDatabase($"absence-{Guid.NewGuid():N}")
            .Options;
        using var context = new InMemoryContext(options);

        var calculator = new ScienceScoreCalculator(
            new StubConfigurationService(categories),
            context,
            new CustomerCategoryFilter(new FixedGate(enabled ?? AllSections())),
            ScoringTestConfig.Off());

        return await calculator.CalculateAsync(request, tokenId);
    }

    private static HashSet<string> AllSections() => new(StringComparer.Ordinal)
        { "education", "parks_greenery", "public_transport", "objects_in_reach" };

    private static HashSet<string> WithoutEducation() => new(StringComparer.Ordinal)
        { "parks_greenery", "public_transport", "objects_in_reach" };

    // ── B0: poredak ───────────────────────────────────────────────────────────

    [Fact]
    public async Task OdsutnostNijeBoljaOdPrisutnosti()
    {
        var cats = Categories(penalizeMarket: true);

        // Tržnica na ~300 m (unutar idealnog) — ocjena ~10 jer je TopNPois 1.
        var near = await CalculateAsync(cats, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = new List<PointPoiGroup>(BaseGroups()) { MarketGroup(0.0027) },
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        });

        // Nema tržnice u krugu — sloj je UPITAN i vratio nula redaka.
        var absent = await CalculateAsync(cats, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        });

        // Bit tvrdnje: odsutnost NE DIŽE total iznad dobre prisutnosti. Prije
        // popravka odsutnost je izbacivala redak i total je bio VIŠI nego s
        // tržnicom — obrnut poredak od onoga što izvještaj tvrdi da mjeri.
        Assert.True(absent.TotalScore < near.TotalScore,
            $"odsutnost ({absent.TotalScore}) mora biti LOŠIJA od prisutnosti ({near.TotalScore})");

        // Kazna se mora VIDJETI kao redak, ne samo u totalu: kategorija koja se
        // kažnjava a ne prikazuje je neobjašnjiva brojka. Metoda je "no_data" —
        // grana koja je do popravka bila mrtva.
        var row = absent.Categories.Single(c => c.CategoryId == MarketId);
        Assert.Equal("no_data", row.Method);
        Assert.Equal(0, row.Count);

        // …a prisutna tržnica nije no_data.
        Assert.DoesNotContain(near.Categories, c => c.CategoryId == MarketId && c.Method == "no_data");
    }

    // ── B2: „nije dohvaćeno" ≠ „nema ga" ──────────────────────────────────────

    [Fact]
    public async Task SlojNijeUpitan_NijeNedostatakLokacije()
    {
        var cats = Categories(penalizeMarket: true);

        // Sloj tržnice NIJE upitan (upit pao / tablica nedostaje): odsutnost iz
        // odgovora je IZOSTANAK PODATKA. Kažnjavanje bi značilo da kupčev paket
        // mijenja ocjenu — jeftiniji paket, više „nestalih" slojeva, lošija
        // ocjena za istu adresu.
        var notQueried = await CalculateAsync(cats, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3 }, // bez MarketId
        });
        Assert.DoesNotContain(notQueried.Categories, c => c.CategoryId == MarketId);

        // Isti zahtjev, sloj upitan i prazan — sada je to NALAZ o lokaciji.
        var queriedEmpty = await CalculateAsync(cats, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        });
        Assert.Contains(queriedEmpty.Categories, c => c.CategoryId == MarketId && c.Method == "no_data");
        Assert.True(queriedEmpty.TotalScore < notQueried.TotalScore,
            "upitana prazna tržnica mora KOŠTATI, neupitana ne smije");
    }

    // ── Zadano: ništa se mijenja bez operaterove odluke ───────────────────────

    [Fact]
    public async Task ZadanoNeKaznjava()
    {
        // PenalizeAbsence = false (zadano): ponašanje identično starom — redak
        // izostaje, total se ne miče. Ovo je ugovor da MIGRACIJA sama po sebi
        // ne pomakne nijednu postojeću analizu.
        var catsOff = Categories(penalizeMarket: false);
        var catsNone = Categories(penalizeMarket: false);
        catsNone.RemoveAll(c => c.Id == MarketId); // kategorija uopće ne postoji

        var withFlagOff = await CalculateAsync(catsOff, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        });
        var withoutCategory = await CalculateAsync(catsNone, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
        });

        Assert.DoesNotContain(withFlagOff.Categories, c => c.CategoryId == MarketId);
        Assert.Equal(withoutCategory.TotalScore, withFlagOff.TotalScore);
    }

    // ── A2: NoPresentWeight nakon oživljavanja nešto mijenja ──────────────────

    [Theory]
    [InlineData(0.0, 4.60)]   // odsutnost jedva primijećena
    [InlineData(1.0, 2.35)]   // umjerena kazna
    [InlineData(1.5, 1.27)]   // jaka kazna (pod s NoPresentWeight iz zadaće)
    public async Task NoPresentWeightNakonOzivljavanjaMijenjaOcjenu(double noPresentWeight, double expectedScore)
    {
        // Prije popravka ovi retci NISU POSTOJALI — grana je bila mrtva i
        // operater je mogao mijenjati težinu do mile volje. Brojke su iz
        // tablice u zadaći (izmjereno nad stvarnim ScoreCategory).
        var cats = Categories(penalizeMarket: true, marketNoPresentWeight: noPresentWeight);

        var res = await CalculateAsync(cats, new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        });

        var row = res.Categories.Single(c => c.CategoryId == MarketId);
        Assert.Equal(expectedScore, row.Score, 2);
    }

    // ── Paritet: kazna ne smije ovisiti o paketu ──────────────────────────────

    [Fact]
    public async Task KaznaJeIstaZaDvaPaketa()
    {
        var cats = Categories(penalizeMarket: true);
        var request = new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
        };

        // Pun i suženi paket: redovi se razlikuju (škole ispadaju), total s
        // kaznom mora biti IDENTIČAN — „ocjenjuje se nad svime" vrijedi i za
        // kaznene retke.
        var full = await CalculateAsync(cats, request, FullCustomer, AllSections());
        var limited = await CalculateAsync(cats, request, LimitedCustomer, WithoutEducation());

        Assert.Equal(full.TotalScore, limited.TotalScore);
        Assert.Contains(full.Categories, c => c.CategoryId == 1);
        Assert.DoesNotContain(limited.Categories, c => c.CategoryId == 1);
        // Kazneni redak je u oba (objects_in_reach nije sužen).
        Assert.Contains(full.Categories, c => c.CategoryId == MarketId);
        Assert.Contains(limited.Categories, c => c.CategoryId == MarketId);
    }

    // ── Zadatak A: „provjereno, nema" — tri stanja + brava vidljivosti ────────

    /// <summary>
    /// Puni zahtjev za A-testove: kategorija 1 (škole, oznake education), 2
    /// (parkovi, green), 3 (trgovine, bez oznaka → objects_in_reach) imaju
    /// sadržaj; tržnica (99, bez oznaka) je UPITANA ALI PRAZNA; zoološki vrt
    /// (98, bez oznaka) NIJE upitan niti konfiguriran.
    /// </summary>
    private static ScoreCalculationFromDataRequest AbsenceRequest(
        HashSet<int> queried,
        HashSet<int> configured)
        => new()
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = queried,
            ConfiguredCategoryIds = configured,
        };

    private static List<Categories> AbsenceCategories() => new()
    {
        new Categories { Id = 1, Name = "Osnovne škole", DefaultWeight = 8, SemanticTags = new[] { "education" } },
        new Categories { Id = 2, Name = "Parkovi", DefaultWeight = 6, SemanticTags = new[] { "green" } },
        new Categories { Id = 3, Name = "Trgovine", DefaultWeight = 4 },
        // Tržnica: prazna, ali upitana i konfigurirana → NALAZ o lokaciji.
        new Categories { Id = 99, Name = "Tržnice", DefaultWeight = 1 },
        // Zoološki vrt: ne postoji ni u konfiguraciji → naša rupa, ne nalaz.
        new Categories { Id = 98, Name = "Zoološki vrt", DefaultWeight = 1 },
        // Klizišta: negativna kategorija — „nema klizišta" je dobra vijest i ne
        // ide na popis „nije pronađeno".
        new Categories { Id = 34, Name = "Klizišta", DefaultWeight = 1, IsNegative = true },
    };

    private static readonly HashSet<int> AbsenceQueried = new() { 1, 2, 3, 99 };
    private static readonly HashSet<int> AbsenceConfigured = new() { 1, 2, 3, 99 };

    [Fact]
    public async Task ProvjerenaIPraznaJeNalaz_NijeUpitanaINijeKonfigurirana_Nisu()
    {
        var request = AbsenceRequest(AbsenceQueried, AbsenceConfigured);

        var full = await CalculateAsync(AbsenceCategories(), request, FullCustomer, AllSections());

        // Tržnica: upitana, konfigurirana, prazna → NALAZ, ide na popis.
        var market = Assert.Single(full.CheckedEmpty ?? [], c => c.CategoryId == MarketId);
        Assert.Equal("Tržnice", market.Name);

        // Zoološki vrt: NEMA konfiguracije → rupa u postavkama, ne nalaz.
        // Klizišta: negativna kategorija → „nema klizišta" je dobra vijest.
        Assert.DoesNotContain(full.CheckedEmpty ?? [], c => c.CategoryId == 98);
        Assert.DoesNotContain(full.CheckedEmpty ?? [], c => c.CategoryId == 34);
        // I stalne kategorije s sadržajem očito nisu „odsutne".
        Assert.DoesNotContain(full.CheckedEmpty ?? [], c => c.CategoryId == 1);
    }

    [Fact]
    public async Task PopisOdsutnih_SlijediBravuPaketa_TotalNe()
    {
        // A3: ista adresa, dva paketa. Škole (education) su provjerene i prazne
        // — u PUNOM paketu vidljive su na popisu odsutnih; u SUŽENOM paketu
        // education brava izbaci škole (kupac ih ne može vidjeti — nisu ni
        // plaćene). Tržnica (objects_in_reach) ostaje u oba. TOTAL je u oba
        // IDENTIČAN: izračun ide prije brava (pravilo „ocjenjuje se nad
        // svime"). DOKAZ: premjesti FilterAsync iznad ComputeTotalScore —
        // totali se razlikuju i tvrdnja pada (isti dokaz kao u
        // CustomerScoreParityTests).
        var queried = new HashSet<int> { 1, 2, 3, 99, 5 };
        var configured = new HashSet<int> { 1, 2, 3, 99, 5 };
        var request = AbsenceRequest(queried, configured);
        var cats = AbsenceCategories();
        // Provjerena i prazna školska kategorija s education oznakom.
        cats.Add(new Categories
        {
            Id = 5,
            Name = "Osnovne škole",
            DefaultWeight = 8,
            SemanticTags = new[] { "education" },
        });

        var full = await CalculateAsync(cats, request, FullCustomer, AllSections());
        var limited = await CalculateAsync(cats, request, LimitedCustomer, WithoutEducation());

        Assert.Equal(full.TotalScore, limited.TotalScore);

        // Pun paket: škole i tržnice provjerene, obje vidljive.
        var fullNames = (full.CheckedEmpty ?? []).Select(a => a.Name).ToList();
        Assert.Contains("Osnovne škole", fullNames);
        Assert.Contains("Tržnice", fullNames);
        // Suženi paket: škole NISU vidljive pa ne mogu biti ni na popisu.
        var limitedNames = (limited.CheckedEmpty ?? []).Select(a => a.Name).ToList();
        Assert.DoesNotContain("Osnovne škole", limitedNames);
    }

    [Fact]
    public async Task UkidaLiSePopis_KadNijeProvjereno()
    {
        // Tržnica NIJE upitana (upit pao) → popis mora biti PRAZAN: tvrditi
        // „provjereno, nema tržnica" bez upita bila bi neistina o lokaciji
        // (A2, treće stanje). DOKAZ: makni provjeru `LayerQueried`/skupova u
        // checkedEmpty — tržnica se pojavi i test padne.
        var request = AbsenceRequest(
            new HashSet<int> { 1, 2, 3 },           // 99 NIJE upitan
            new HashSet<int> { 1, 2, 3, 99 });      // ali je konfiguriran

        var res = await CalculateAsync(AbsenceCategories(), request, FullCustomer, AllSections());

        Assert.Empty(res.CheckedEmpty ?? []);
    }

    [Fact]
    public async Task BezKonfiguracije_NijeNalaz()
    {
        // Tržnica NIJE konfigurirana (nema entiteta) → rupa u postavkama.
        // DOKAZ: makni provjeru `ConfiguredCategoryIds.Contains` — tržnica se
        // pojavi na popisu „provjereno, nema" iako nismo imali što upitati.
        var request = AbsenceRequest(
            new HashSet<int> { 1, 2, 3, 99 },       // upitana (po šali — nema ju)
            new HashSet<int> { 1, 2, 3 });          // ali NIJE konfigurirana

        var res = await CalculateAsync(AbsenceCategories(), request, FullCustomer, AllSections());

        Assert.Empty(res.CheckedEmpty ?? []);
    }
    [Fact]
    public async Task NegativnaKategorija_NijeNaNalistu()
    {
        // Klizišta (negativna, upitana, prazna): „nema klizišta" je DOBRA
        // vijest i ne ide na popis „nije pronađeno". DOKAZ: makni `!c.IsNegative`
        // iz uvjeta — klizišta se pojave i test padne.
        var request = AbsenceRequest(
            new HashSet<int> { 1, 2, 3, 34 },
            new HashSet<int> { 1, 2, 3, 34 });

        // (Klizišta su već u fixtureu s IsNegative = true.)
        var res = await CalculateAsync(AbsenceCategories(), request, FullCustomer, AllSections());

        Assert.DoesNotContain(res.CheckedEmpty ?? [], c => c.CategoryId == 34);
    }

    [Fact]
    public async Task InterniPut_NemaPopisaNepoznatog()
    {
        // Interni put (QueriedCategoryIds/ConfiguredCategoryIds = null): ne
        // znamo što je provjereno, pa NE tvrdimo („prazno ≠ nepoznato").
        // DOKAZ: tretiraj null kao „sve upitano i konfigurirano" — popis bi se
        // napunio svim praznim kategorijama i test padne.
        var res = await CalculateAsync(AbsenceCategories(), new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = BaseGroups(),
            PolygonPois = new List<PolygonPoiGroup>(),
        }, null, AllSections());

        Assert.Null(res.CheckedEmpty);
        Assert.Empty(res.CheckedEmpty ?? []);
    }
}
