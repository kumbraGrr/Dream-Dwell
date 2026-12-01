using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using DreamDwell.Controllers;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Serilog;

namespace DreamDwell.Services;

/// <summary>
/// Jezgra <c>POST /api/Score/calculate-science</c> — jedan model, više pozivatelja.
///
/// Izdvojeno iz <c>ScoreController</c>-a kad je dodan kupčev put
/// (PLAN-analiza-v2, BLOK 2): i interni alat i kupčeva stranica moraju ići kroz
/// ISTI račun. Paritet brojke je uvjet vjerodostojnosti proizvoda — kupac koji
/// za istu adresu vidi drugu ocjenu nego u izvještaju koji je platio s pravom
/// pomisli da lažemo.
///
/// Razlika između pozivatelja je SAMO <c>customerTokenId</c>: po njemu
/// <see cref="ICustomerCategoryFilter"/> odbacuje retke ugašenih sekcija iz
/// ODGOVORA. Ukupna ocjena se uvijek računa nad svime (pravilo iz koraka 2
/// ROADMAP-e: ocjenjuje se nad svime, prikazuje filtrirano).
/// </summary>
public interface IScienceScoreCalculator
{
    Task<ScienceScoreResponse> CalculateAsync(
        ScoreCalculationFromDataRequest request,
        Guid? customerTokenId,
        CancellationToken ct = default);
}

public class ScienceScoreCalculator : IScienceScoreCalculator
{
    /// <summary>Singleton row ID for center proximity configuration.</summary>
    private const int CenterProximityConfigId = 1;

    private const double CenterMinScore   = 1.0;
    private const double CenterMaxBonus   = 9.0;
    private const double CenterMinDecayKm = 0.1;

    private readonly IConfigurationService _configurationService;
    private readonly DreamDwellContext _context;
    private readonly ICustomerCategoryFilter _categoryFilter;

    /// <summary>
    /// Doseg pješačenja (km) unutar kojeg se ocjenjuje, ili null = staro
    /// ponašanje (cijeli radijus dohvata). Postavka
    /// <c>Scoring:WalkReachKm</c>; 0 ili izostanak = isključeno.
    ///
    /// PREKIDAČ IDE U PARU S <c>ClientScoring:HexScoringVersion</c>. Ocjena
    /// kategorija dolazi odavde, a ukupna ocjena i percentili iz
    /// <c>hex_scores</c> — dok se hex ne preračuna s istim dosegom
    /// (<c>precompute.py --walk-reach-km</c>) i verzija ne podigne, dokument bi
    /// mijeao dvije osnove. Zato je zadano isključeno.
    /// </summary>
    private readonly double? _walkReachKm;

    public ScienceScoreCalculator(
        IConfigurationService configurationService,
        DreamDwellContext context,
        ICustomerCategoryFilter categoryFilter,
        IConfiguration configuration)
    {
        _configurationService = configurationService;
        _context = context;
        _categoryFilter = categoryFilter;
        var reach = configuration.GetValue<double?>("Scoring:WalkReachKm");
        _walkReachKm = reach is > 0 ? reach : null;
    }

    public async Task<ScienceScoreResponse> CalculateAsync(
        ScoreCalculationFromDataRequest request,
        Guid? customerTokenId,
        CancellationToken ct = default)
    {
        // ⚠ OVDJE SE PRIMJENJUJU PRIVREMENI PARAMETRI, I TO NAD KOPIJOM.
        //
        // `GetAllCategories()` vraća entitete koje EF PRATI. Da se override
        // upisao na njih, prvi sljedeći `SaveChanges` u istom zahtjevu spremio
        // bi privremene težine u bazu — ekran za ugađanje bi tiho mijenjao
        // produkcijsku konfiguraciju svakim pomakom klizača. Zato klon.
        //
        // Prednost primjene BAŠ OVDJE: sve nizvodno (`ResolveParams`,
        // `ScoreCategory`, `ComputeTotalScore`) čita kategoriju kao i inače i
        // ne zna da postoji ikakav override. Nema druge grane koja bi se
        // razišla s glavnom.
        var allCategories = ApplyTuning(
            await _configurationService.GetAllCategories(),
            request.CategoryOverrides);

        var pointByCat     = new Dictionary<int, List<PointPoiData>>();
        var polyByCat      = new Dictionary<int, List<PolygonPoiData>>();
        var includeInTotal = new Dictionary<int, bool>();
        // Display count: only items from groups with IncludeInTotals=true.
        var countInTotals  = new Dictionary<int, int>();

        // S uključenim dosegom pješačenja broji se samo ono unutar njega —
        // isti filtar (IncludeInTotals) kao i prije, samo uži krug.
        bool WithinReach(double? lat, double? lon) =>
            _walkReachKm is null
            || (lat.HasValue && lon.HasValue
                && CalculateHaversineDistance(
                       request.Location!.Latitude, request.Location!.Longitude,
                       lat.Value, lon.Value) <= _walkReachKm.Value);

        foreach (var g in request.PointPois ?? Enumerable.Empty<PointPoiGroup>())
        {
            if (!g.CategoryId.HasValue) continue;
            var cid = g.CategoryId.Value;
            includeInTotal[cid] = includeInTotal.GetValueOrDefault(cid) || g.IncludeInTotals;
            if (g.IsInformationOnly || g.Pois is null) continue;
            var valid = g.Pois.Where(p => p is not null).ToList();
            GetOrAdd(pointByCat, cid).AddRange(valid);
            if (g.IncludeInTotals)
                countInTotals[cid] = countInTotals.GetValueOrDefault(cid)
                    + valid.Count(p => WithinReach(p.Latitude ?? p.ReprojectedY, p.Longitude ?? p.ReprojectedX));
        }

        foreach (var g in request.PolygonPois ?? Enumerable.Empty<PolygonPoiGroup>())
        {
            if (!g.CategoryId.HasValue) continue;
            var cid = g.CategoryId.Value;
            includeInTotal[cid] = includeInTotal.GetValueOrDefault(cid) || g.IncludeInTotals;
            if (g.IsInformationOnly || g.Polygons is null) continue;
            var polys = FilterPolygonsForScience(g, request.Location!);

            GetOrAdd(polyByCat, cid).AddRange(polys);
            if (g.IncludeInTotals)
                countInTotals[cid] = countInTotals.GetValueOrDefault(cid)
                    + polys.Count(pg => pg.ContainsLocation
                        || WithinReach(pg.CenterLat ?? pg.FirstLat, pg.CenterLon ?? pg.FirstLon));
        }

        // ── Koje kategorije ulaze u ocjenu ────────────────────────────────────
        //
        // Zadaća „odsutna kategorija ne ulazi u ocjenu" (A1/B1): filter koji je
        // stajao ovdje vraćao je SAMO kategorije sa sadržajem, pa je odsutnost
        // sadržaja IZBAČIVALA kategoriju iz ponderiranog prosjeka — i time ga
        // podizala. Lokacija bez tržnice ocjenjivala se bolje od one s njom.
        //
        // Sad postoje dva prolaza:
        //  1. kategorija IMA sadržaj → ocjenjuje se (kao i prije);
        //  2. kategorija NEMA sadržaj, ali je operater označio
        //     <c>PenalizeAbsence</c> i sloj je STVARNO upitan → ulazi kroz
        //     granu „no_data" u <c>ScienceBasedScoring.ScoreCategory</c>
        //     (kazna po <c>NoPresentWeight</c> — grana je postojala, filter
        //     prije nje nikad nije puštao kategoriju do nje).
        //
        // „Stvarno upitan" razlikuje ODSUTNOST SADRŽAJA (sloj vraća nula
        // redaka — nalaz o lokaciji) od IZOSTANKA PODATKA (upit pao — sloj
        // nikad nije ni gledan). Kažnjavanje drugoga značilo bi da kupčev
        // paket utječe na ocjenu: jeftiniji paket = više „nestalih" slojeva =
        // lošija ocjena za istu adresu. Interni payload (null) tretira se kao
        // „sve upitano" — interni alat šalje sve što je dobio.
        bool LayerQueried(Categories c) =>
            request.QueriedCategoryIds == null || request.QueriedCategoryIds.Contains(c.Id);

        bool HasData(Categories c) =>
            (pointByCat.TryGetValue(c.Id, out var pd) && pd.Count > 0) ||
            (polyByCat.TryGetValue(c.Id, out var pg) && pg.Count > 0);

        var categoriesToScore = allCategories
            .Where(c => HasData(c) || (c.PenalizeAbsence && !c.IsNegative && LayerQueried(c)))
            .ToList();

        // ── Zadatak A (A2): tri stanja odsutnosti, ne dva ─────────────────────
        //
        // „Provjereno, nema" — sloj je STVARNO upitan (QueriedCategoryIds) i
        // kategorija ima konfiguraciju (ConfiguredCategoryIds), a vratio je nula
        // redaka. SAMO ovo je nalaz o lokaciji i samo ovo ide kupcu.
        //
        // Ostatak (nije upitan: nema konfiguracije ili je upit pao) — NIJE
        // nalaz; ide u log kao i dosad. Tu listu kupcu NE ŠALJEMO: izvještaj
        // koji tvrdi „na lokaciji nema bolnica" zato što kupac nije platio
        // zdravstvo ne je netočno formulirano — to je NEISTINA o lokaciji.
        //
        // Negativne kategorije izostaju: „nema klizišta" je dobra vijest, a na
        // popisu „nije pronađeno" čita se kao mana.
        //
        // IZVORI: oba skupa puni <c>CustomerScoreService</c> (isti obrazac).
        // `null` = interni put (payload s karte) — za njega NE ZNAMO što je
        // provjereno, pa popis OSTAJE NULL: prazno ≠ nepoznato. Tvrditi prazan
        // popis bez znanja bila bi neistina o lokaciji.
        List<AbsentCategory>? checkedEmpty;
        if (request.QueriedCategoryIds != null && request.ConfiguredCategoryIds != null)
        {
            checkedEmpty = allCategories
                .Where(c => !HasData(c)
                            && !c.IsNegative
                            && LayerQueried(c)
                            && request.ConfiguredCategoryIds.Contains(c.Id))
                .Select(c => new AbsentCategory(
                    c.Id,
                    CategoryDisplay.GetDisplayName(c),
                    c.Section))
                .ToList();
        }
        else
        {
            checkedEmpty = null;
        }

        // Kategorije koje se i dalje tiho izostavljaju — zapis u log, jer je
        // tiho izbacivanje upravo ono što je ovaj kvar činilo nevidljivim
        // (isti obrazac kao ConfigurationPointFilter kad sloj svede na nulu).
        var checkedIds = (checkedEmpty ?? []).Select(a => a.CategoryId).ToHashSet();
        var excluded = allCategories
            .Where(c => !HasData(c) && !(c.PenalizeAbsence && !c.IsNegative && LayerQueried(c)) && !checkedIds.Contains(c.Id))
            .Select(c => CategoryDisplay.GetDisplayName(c))
            .ToList();
        if (excluded.Count > 0)
        {
            Log.Information(
                "score: {Count} kategorija bez sadržaja ne ulazi u ocjenu ({Names}{More})",
                excluded.Count,
                string.Join(", ", excluded.Take(12)),
                excluded.Count > 12 ? ", …" : "");
        }

        var scienceResults = new List<ScienceCategoryResult>(categoriesToScore.Count);
        var loc = request.Location!;

        foreach (var cat in categoriesToScore)
        {
            double importanceMultiplier = 1.0;
            // `>= 0`, ne `> 0`: klizač u sučelju ima `min="0"`, a sa `> 0` je
            // poslana nula tiho padala na 1.0 — kategorija koju je operater htio
            // ugasiti ostajala je na punoj težini. Nula sada prolazi, a
            // `Math.Clamp` je spusti na donju granicu 0,1.
            if (request.CategoryImportance != null &&
                request.CategoryImportance.TryGetValue(cat.Id, out var m) && m >= 0)
            {
                importanceMultiplier = Math.Clamp(m, 0.1, 10.0);
            }

            var distances = new List<double>();
            if (pointByCat.TryGetValue(cat.Id, out var pois))
            {
                foreach (var p in pois)
                    AddDistance(distances, loc, p.Latitude ?? p.ReprojectedY, p.Longitude ?? p.ReprojectedX);
            }

            if (polyByCat.TryGetValue(cat.Id, out var polys))
            {
                foreach (var pg in polys)
                {
                    if (pg.ContainsLocation)
                    {
                        // Location is inside this polygon — distance is 0.
                        distances.Add(0.0);
                    }
                    else
                    {
                        AddDistance(distances, loc, pg.CenterLat ?? pg.FirstLat, pg.CenterLon ?? pg.FirstLon);
                    }
                }
            }

            scienceResults.Add(
                ScienceBasedScoring.ScoreCategory(cat, distances, importanceMultiplier, _walkReachKm));
        }

        // Set IncludeInTotals BEFORE computing total so the weighted average excludes them.
        // Also override Count to exclude items from groups with IncludeInTotals=false.
        foreach (var c in scienceResults)
        {
            c.IncludeInTotals = !includeInTotal.TryGetValue(c.CategoryId, out var inc) || inc;
            // Brojač grupa zna i za `IncludeInTotals` i (kad je uključen) za
            // doseg pješačenja. Bez njega bi uz ocjenu za 15 min hoda stajao
            // broj iz cijelog radijusa dohvata.
            c.Count = countInTotals.GetValueOrDefault(c.CategoryId);
        }

        var total = ScienceBasedScoring.ComputeTotalScore(
            scienceResults,
            allCategories,
            request.CategoryImportance);
        var totalScore = await ApplyCenterProximityAsync(total.TotalScore, scienceResults.Count, loc, ct);

        // Brava na retcima. `totalScore` je već izračunat iznad, nad svim
        // kategorijama — isti stan daje istu ocjenu bez obzira na paket.
        var scienceById = allCategories.ToDictionary(c => c.Id, c => c);
        var visibleCategories = await _categoryFilter.FilterAsync(
            total.Categories,
            c => scienceById.TryGetValue(c.CategoryId, out var cat) ? cat.SemanticTags : null,
            customerTokenId,
            ct);

        // A3: popis „provjereno, nema" ide kroz ISTU bravu kao redci. Inače
        // popis „nema toga u blizini" postaje popis onoga što kupac nije
        // platio — sadržaj paketa bi procurio na najgluplji mogući način.
        // (Za interni put FilterAsync i dalje sve vraća — kratki spoj je unutra.)
        // NULL ulaz ostaje null: nepoznato se ne pretvara u „provjereno, ništa".
        List<AbsentCategory>? visibleCheckedEmpty = checkedEmpty == null
            ? null
            : await _categoryFilter.FilterAsync(
                checkedEmpty,
                c => scienceById.TryGetValue(c.CategoryId, out var cat) ? cat.SemanticTags : null,
                customerTokenId,
                ct);

        return new ScienceScoreResponse(
            Math.Round(totalScore, 1),
            total.PenaltyApplied,
            visibleCategories,
            visibleCheckedEmpty,
            request.FootprintSource);
    }

    private static List<PolygonPoiData> FilterPolygonsForScience(
        PolygonPoiGroup group,
        LocationModel location)
    {
        var polygons = (group.Polygons ?? new List<PolygonPoiData>())
            .Where(p => p is not null)
            .Where(p => !group.OnlyCountWhenContainsLocation || p.ContainsLocation)
            .ToList();

        if (group.AnalysisRadiusMeters is not > 0)
            return polygons;

        double radiusKm = group.AnalysisRadiusMeters.Value / 1000.0;
        return polygons.Where(p =>
        {
            if (p.ContainsLocation) return true;
            double? lat = p.CenterLat ?? p.FirstLat;
            double? lon = p.CenterLon ?? p.FirstLon;
            if (!lat.HasValue || !lon.HasValue) return false;
            return CalculateHaversineDistance(
                location.Latitude,
                location.Longitude,
                lat.Value, lon.Value) <= radiusKm;
        }).ToList();
    }

    private async Task<double> ApplyCenterProximityAsync(
        double baseScore,
        int resultCount,
        LocationModel loc,
        CancellationToken ct)
    {
        var cfg = await _context.CenterProximityConfig.FindAsync(new object[] { CenterProximityConfigId }, ct);
        if (cfg is null || !cfg.Enabled || cfg.Weight <= 0) return baseScore;

        var distKm      = CalculateHaversineDistance(loc.Latitude, loc.Longitude, cfg.Latitude, cfg.Longitude);
        var factor      = Math.Exp(-distKm / Math.Max(CenterMinDecayKm, cfg.DecayKm));
        var centerScore = CenterMinScore + factor * CenterMaxBonus;
        var w           = Math.Clamp(cfg.Weight, 0, 1);
        return resultCount == 0 ? centerScore : (1.0 - w) * baseScore + w * centerScore;
    }

    private static void AddDistance(List<double> sink, LocationModel origin, double? lat, double? lon)
    {
        if (lat.HasValue && lon.HasValue)
            sink.Add(CalculateHaversineDistance(origin.Latitude, origin.Longitude, lat.Value, lon.Value));
    }

    private static List<T> GetOrAdd<T>(Dictionary<int, List<T>> dict, int key)
    {
        if (!dict.TryGetValue(key, out var list))
            dict[key] = list = new List<T>();
        return list;
    }

    /// <summary>
    /// Haversine udaljenost u km. Ista formula stoji i u
    /// <c>ScoreController</c> za legacy <c>calculate-from-data</c> put — dvije
    /// kopije standardne formule umjesto preusmjeravanja cijelog internog
    /// endpointa kroz ovaj servis.
    /// </summary>
    public static double CalculateHaversineDistance(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6371; // Earth's radius in kilometers
        double dLat = ToRadians(lat2 - lat1);
        double dLon = ToRadians(lon2 - lon1);

        double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                   Math.Cos(ToRadians(lat1)) * Math.Cos(ToRadians(lat2)) *
                   Math.Sin(dLon / 2) * Math.Sin(dLon / 2);

        // Clamp to [0,1] to prevent NaN from floating-point rounding
        a = Math.Clamp(a, 0.0, 1.0);
        double c = 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
        return R * c;
    }

    private static double ToRadians(double degrees) => degrees * Math.PI / 180.0;

    /// <summary>
    /// Vraća kategorije s primijenjenim privremenim parametrima iz zahtjeva.
    ///
    /// Bez override-a vraća ULAZNU listu nepromijenjenu — nema kopiranja kad
    /// nema što mijenjati, pa uobičajeni put (analiza, kupčeva staza) ne plaća
    /// ništa za mogućnost koju ne koristi.
    ///
    /// Kad override-a ima, kopira se SAMO dirana kategorija. Ostale ostaju iste
    /// reference: manje smeća i jasnije u debuggeru koja je kategorija dirana.
    /// </summary>
    private static List<Categories> ApplyTuning(
        List<Categories> categories,
        Dictionary<int, CategoryTuning>? overrides)
    {
        if (overrides == null || overrides.Count == 0) return categories;

        var result = new List<Categories>(categories.Count);
        foreach (var cat in categories)
        {
            if (!overrides.TryGetValue(cat.Id, out var t) || t == null)
            {
                result.Add(cat);
                continue;
            }

            // Ručna kopija: `Categories` je klasa, ne record, pa nema `with`.
            // Kopiraju se SVA polja — izostavljeno polje bi se u kloniranoj
            // kategoriji čitalo kao zadano i tiho promijenilo ocjenu.
            var c = new Categories
            {
                Id = cat.Id,
                Name = cat.Name,
                UserFriendlyName = cat.UserFriendlyName,
                Section = cat.Section,
                SemanticTags = cat.SemanticTags,
                DefaultWeight = cat.DefaultWeight,
                CountWeight = cat.CountWeight,
                DistanceWeight = cat.DistanceWeight,
                NoPresentWeight = cat.NoPresentWeight,
                IsNegative = cat.IsNegative,
                OnlyCountWhenContainsLocation = cat.OnlyCountWhenContainsLocation,
                NoteWhenContainsLocation = cat.NoteWhenContainsLocation,
                NoteWhenNotContainsLocation = cat.NoteWhenNotContainsLocation,
                UseAreaScoring = cat.UseAreaScoring,
                MaxExpectedArea = cat.MaxExpectedArea,
                DistanceDecayFactorKm = cat.DistanceDecayFactorKm,
                NegativeImpactMaxDistanceKm = cat.NegativeImpactMaxDistanceKm,
                CountSaturationK = cat.CountSaturationK,
                TotalScoreWeight = cat.TotalScoreWeight,
                TopNPois = cat.TopNPois,
                ReferenceAccessibilityA = cat.ReferenceAccessibilityA,
                PenalizeAbsence = cat.PenalizeAbsence,
            };

            // `??=` bi ovdje bio kriv: on piše samo kad je ODREDIŠTE null, a mi
            // pišemo kad je IZVOR (override) različit od null.
            if (t.TotalScoreWeight.HasValue)            c.TotalScoreWeight = t.TotalScoreWeight;
            if (t.DistanceDecayFactorKm.HasValue)       c.DistanceDecayFactorKm = t.DistanceDecayFactorKm;
            if (t.TopNPois.HasValue)                    c.TopNPois = t.TopNPois;
            if (t.ReferenceAccessibilityA.HasValue)     c.ReferenceAccessibilityA = t.ReferenceAccessibilityA;
            if (t.NoPresentWeight.HasValue)             c.NoPresentWeight = t.NoPresentWeight.Value;
            if (t.NegativeImpactMaxDistanceKm.HasValue) c.NegativeImpactMaxDistanceKm = t.NegativeImpactMaxDistanceKm;
            if (t.PenalizeAbsence.HasValue)             c.PenalizeAbsence = t.PenalizeAbsence.Value;

            result.Add(c);
        }
        return result;
    }
}
