using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Core.Services.LocationScoring;
using DreamDwell.Auth;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
// SAMO INTERNI JWT. Kupčeva shema je maknuta i ne smije se vratiti.
//
// ZAŠTO
// ─────
// `ScoreCalculationFromDataRequest` nosi VEZANE liste `PointPois` i
// `PolygonPois` — dakle ulaz u ocjenjivanje bira pozivatelj. Za internog
// analitičara to je smisao endpointa: ocjenjuje se točno ono što je na karti.
// Za kupca je to rupa koju je BLOK 2 upravo zatvorio: dok je ovdje stajala
// kupčeva shema, kupac je mogao poslati vlastiti popis POI-ja i dobiti ocjenu
// nad skupom koji sam bira — a `/customer/score` postoji baš zato da ulaz
// dolazi iz baze, ne iz zahtjeva.
//
// Filtriranje redaka po sekcijama nije obrana od toga: ono čisti IZLAZ, a ovdje
// je problem ULAZ. Ista pogreška i isti popravak kao kod `RoutingController`
// (koordinate u listi) — popravljati bravu da razumije liste bilo bi krivo jer
// bi ulaz i dalje birao pozivatelj.
//
// Kupčev put je `CustomerScoreController` (`POST /api/customer/score`), s
// praznim tijelom i lokacijom iz evidencije analize.
[Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
// Ostaje: bezopasno je za internog (tokenId == null → propušta), a ako netko
// ikad vrati kupčevu shemu, brava je već na mjestu.
[RequiresAnalysis]
public class ScoreController : ControllerBase
{
    private const int TopNNearestPois = 5;

    /// <summary>Singleton row ID for center proximity configuration.</summary>
    private const int CenterProximityConfigId = 1;

    private const double CenterMinScore   = 1.0;
    private const double CenterMaxBonus   = 9.0;
    private const double CenterMinDecayKm = 0.1;

    private readonly IConfigurationService _configurationService;
    private readonly ILocationScoringService _locationScoringService;
    private readonly DreamDwellContext _context;
    // Potreban i ovdje: calculate-from-data nosi istu bravu na retcima.
    private readonly ICustomerCategoryFilter _categoryFilter;
    private readonly IScienceScoreCalculator _scoreCalculator;
    // Sastavljač ulaza — isti koji hrani kupčevu ocjenu. Postoji ovdje da
    // `for-location` ne bi bio ČETVRTI sastavljač; v. opis endpointa.
    private readonly ICustomerScoreService _scoreInput;

    public ScoreController(
        IConfigurationService configurationService,
        ILocationScoringService locationScoringService,
        DreamDwellContext context,
        ICustomerCategoryFilter categoryFilter,
        IScienceScoreCalculator scoreCalculator,
        ICustomerScoreService scoreInput)
    {
        _configurationService = configurationService;
        _locationScoringService = locationScoringService;
        _context = context;
        _categoryFilter = categoryFilter;
        _scoreCalculator = scoreCalculator;
        _scoreInput = scoreInput;
    }

    /// <summary>
/// Calculate scores based on actual POI data (points and polygons) provided by the client.
///
/// Key improvements over previous version:
///   - TopNPois per category (DB column) — rare POIs (hospitals) use N=2-3,
///     abundant POIs (cafes) use N=10, negative hazards always N=1
///   - ReferenceAccessibilityA per category — controls how steeply quality
///     rises with accessibility; transport/schools need short decay, culture longer
///   - CountWeight now used as a bonus on top of distance score —
///     rewards locations with many options, not just one nearby
///   - NoPresentWeight formula less aggressive — floors at 1.5 not 1.0
    ///   - Negative categories: only nearest object considered (TopN=1 in DB)
    /// </summary>
[HttpPost("calculate-from-data")]
public async Task<ActionResult<List<CategoryScoreResponse>>> CalculateScoresFromData(
    [FromBody] ScoreCalculationFromDataRequest request)
{
    try
    {
        if (request == null)
            return BadRequest("Request data is required");
 
        if (request.Location == null)
            return BadRequest("Location is required for score calculation");
 
        var allCategories = await _configurationService.GetAllCategories();
 
        // ── Group POI data by category ────────────────────────────────────────
        var categoryPoiData     = new Dictionary<int, List<PointPoiData>>();
        var categoryPolygonData = new Dictionary<int, List<PolygonPoiData>>();
        // Track whether each category's counts should be included in totals/countBonus.
        // A category is excluded only when ALL its groups opt out.
        var categoryIncludeInTotals = new Dictionary<int, bool>();
        // Count only items from groups where IncludeInTotals == true
        // (grass/forest polygons etc. should not inflate the displayed count).
        var categoryCountInTotals = new Dictionary<int, int>();

        if (request.PointPois != null)
        {
            foreach (var poiGroup in request.PointPois)
            {
                if (!poiGroup.CategoryId.HasValue || poiGroup.Pois == null) continue;
                // Information-only groups are displayed only; they never contribute to scoring.
                if (poiGroup.IsInformationOnly) continue;
                var catId = poiGroup.CategoryId.Value;
                if (!categoryPoiData.ContainsKey(catId))
                    categoryPoiData[catId] = new List<PointPoiData>();
                var validPois = poiGroup.Pois.Where(p => p != null).ToList();
                categoryPoiData[catId].AddRange(validPois);
                // If any group says include, the category is included
                if (!categoryIncludeInTotals.ContainsKey(catId))
                    categoryIncludeInTotals[catId] = poiGroup.IncludeInTotals;
                else if (poiGroup.IncludeInTotals)
                    categoryIncludeInTotals[catId] = true;
                // Track display count: only groups with IncludeInTotals
                if (poiGroup.IncludeInTotals)
                {
                    if (!categoryCountInTotals.ContainsKey(catId))
                        categoryCountInTotals[catId] = 0;
                    categoryCountInTotals[catId] += validPois.Count;
                }
            }
        }

        if (request.PolygonPois != null)
        {
            foreach (var polygonGroup in request.PolygonPois)
            {
                if (!polygonGroup.CategoryId.HasValue || polygonGroup.Polygons == null) continue;
                // Information-only groups are displayed only; they never contribute to scoring.
                if (polygonGroup.IsInformationOnly) continue;
                var catId = polygonGroup.CategoryId.Value;
                if (!categoryPolygonData.ContainsKey(catId))
                    categoryPolygonData[catId] = new List<PolygonPoiData>();

                var toAdd = polygonGroup.Polygons.Where(p => p != null).ToList();
                if (polygonGroup.OnlyCountWhenContainsLocation)
                    toAdd = toAdd.Where(p => p.ContainsLocation).ToList();

                // ── Hard radius cutoff per configuration ────────────────────────
                // When the configuration has AnalysisRadiusMeters set, polygons farther
                // than that distance from the analyzed location are excluded from scoring.
                // Polygons containing the location are always retained.
                if (polygonGroup.AnalysisRadiusMeters is > 0 && request.Location != null)
                {
                    double radiusKm = polygonGroup.AnalysisRadiusMeters.Value / 1000.0;
                    toAdd = toAdd.Where(p =>
                    {
                        if (p.ContainsLocation) return true;
                        double? lat = p.CenterLat ?? p.FirstLat;
                        double? lon = p.CenterLon ?? p.FirstLon;
                        if (!lat.HasValue || !lon.HasValue) return false;
                        double distKm = CalculateHaversineDistance(
                            request.Location.Latitude, request.Location.Longitude,
                            lat.Value, lon.Value);
                        return distKm <= radiusKm;
                    }).ToList();
                }

                categoryPolygonData[catId].AddRange(toAdd);
                if (!categoryIncludeInTotals.ContainsKey(catId))
                    categoryIncludeInTotals[catId] = polygonGroup.IncludeInTotals;
                else if (polygonGroup.IncludeInTotals)
                    categoryIncludeInTotals[catId] = true;
                // Track display count: only groups with IncludeInTotals
                if (polygonGroup.IncludeInTotals)
                {
                    if (!categoryCountInTotals.ContainsKey(catId))
                        categoryCountInTotals[catId] = 0;
                    categoryCountInTotals[catId] += toAdd.Count;
                }
            }
        }
 
        // Koje kategorije ulaze u ocjenu — zrcelo filtra iz
        // ScienceScoreCalculator.CalculateAsync (zadaća „odsutna kategorija ne
        // ulazi u ocjenu"). Odsutnost sadržaja više ne izbacuje kategoriju iz
        // prosjeka KAD je operater označio PenalizeAbsence i sloj je stvarno
        // upitan; grana „Nothing found" dolje (kazna po NoPresentWeight) time
        // prestaje biti mrtav kod. Dva puta, isto pravilo — kopija ovdje jer
        // je ovo odvojen algoritam (legacy), a paritet ponašanja je uvjet.
        bool LayerQueried(Categories c) =>
            request.QueriedCategoryIds == null || request.QueriedCategoryIds.Contains(c.Id);

        bool HasData(Categories c) =>
            (categoryPoiData.TryGetValue(c.Id, out var pd) && pd.Count > 0) ||
            (categoryPolygonData.TryGetValue(c.Id, out var pgd) && pgd.Count > 0);

        var categoriesToScore = allCategories
            .Where(c => HasData(c) || (c.PenalizeAbsence && !c.IsNegative && LayerQueried(c)))
            .ToList();

        var excludedFromScoring = allCategories
            .Where(c => !HasData(c) && !(c.PenalizeAbsence && !c.IsNegative && LayerQueried(c)))
            .Select(c => c.Name)
            .ToList();
        if (excludedFromScoring.Count > 0)
        {
            Serilog.Log.Information(
                "calculate-from-data: {Count} kategorija bez sadržaja ne ulazi u ocjenu ({Names}{More})",
                excludedFromScoring.Count,
                string.Join(", ", excludedFromScoring.Take(12)),
                excludedFromScoring.Count > 12 ? ", …" : "");
        }
 
        var scores = new List<CategoryScoreResponse>();
 
        // ── Per-category scoring ───────────────────────────────────────────────
        foreach (var category in categoriesToScore)
        {
            bool includeInTotals = !categoryIncludeInTotals.TryGetValue(category.Id, out var inc) || inc;

            // ── User multiplier (custom importance) ───────────────────────────
            double userMultiplier = 1.0;
            // `>= 0`, ne `> 0`: klizač u sučelju ima `min="0"`, a sa `> 0` je
            // poslana nula tiho padala na 1.0 — kategorija koju je operater htio
            // ugasiti ostajala je na punoj težini. Nula sada prolazi, a
            // `Math.Clamp` je spusti na donju granicu 0,1.
            if (request.CategoryImportance != null &&
                request.CategoryImportance.TryGetValue(category.Id, out var m) && m >= 0)
            {
                userMultiplier = Math.Clamp(m, 0.1, 10.0);
            }
 
            // ── Per-category tuning parameters ────────────────────────────────
            // TopNPois: how many nearest POIs to consider (set in DB per category)
            //   IsNegative → always 1 (only nearest hazard matters)
            //   Rare POIs (hospitals, emergency) → 2-3
            //   Abundant POIs (cafes, shops)     → 10
            int topN = category.IsNegative
                ? 1
                : (category.TopNPois ?? DefaultTopNPois);
 
            // ReferenceAccessibilityA: controls steepness of quality curve
            //   quality = 1 - exp(-accessibilityIndex / refA)
            //   Small refA → steep curve → location punished hard for low accessibility
            //   Large refA → gentle curve → distance matters less
            double refA = category.ReferenceAccessibilityA ?? GetDefaultRefA(category);
 
            // Distance decay (km): how fast individual POI contribution drops with distance
            double decay = category.DistanceDecayFactorKm
                           ?? request.DistanceDecayFactor
                           ?? GetDefaultDecayKm(category.Name);
 
            double noPresentWeight = category.NoPresentWeight * userMultiplier;
 
            // Negative-only: hard distance cap — beyond this, hazard is ignored entirely
            double? negativeMaxKm = category.IsNegative
                ? category.NegativeImpactMaxDistanceKm
                : null;
 
            // ── Collect distance samples ──────────────────────────────────────
            int totalCount = 0;
            double? minDistanceKmAny = null;
            var distanceFactors = new List<(double DistanceKm, double Factor)>();
 
            void AddSample(double lat, double lon)
            {
                var (distKm, factor) = GetDistanceAndFactor(lat, lon, request.Location!, decay);
 
                minDistanceKmAny = minDistanceKmAny.HasValue
                    ? Math.Min(minDistanceKmAny.Value, distKm)
                    : distKm;
 
                // Hard cap for negative categories
                if (negativeMaxKm is > 0 && distKm > negativeMaxKm.Value)
                    return;
 
                distanceFactors.Add((distKm, factor));
            }
 
            if (categoryPoiData.TryGetValue(category.Id, out var pois) && pois.Count > 0)
            {
                foreach (var poi in pois)
                {
                    double? lat = poi.Latitude  ?? poi.ReprojectedY;
                    double? lon = poi.Longitude ?? poi.ReprojectedX;
                    if (lat.HasValue && lon.HasValue)
                        AddSample(lat.Value, lon.Value);
                }
                totalCount += pois.Count;
            }
 
            if (categoryPolygonData.TryGetValue(category.Id, out var polygons) && polygons.Count > 0)
            {
                foreach (var polygon in polygons)
                {
                    if (polygon.ContainsLocation)
                    {
                        // Location is inside this polygon — distance is effectively 0.
                        // Pass the location's own coordinates so Haversine returns ≈ 0 km
                        // and the decay factor is 1.0 (maximum contribution).
                        AddSample(request.Location!.Latitude, request.Location!.Longitude);
                    }
                    else
                    {
                        double? lat = polygon.CenterLat ?? polygon.FirstLat;
                        double? lon = polygon.CenterLon ?? polygon.FirstLon;
                        if (lat.HasValue && lon.HasValue)
                            AddSample(lat.Value, lon.Value);
                    }
                }
                totalCount += polygons.Count;
            }
 
            // Negative + hard cap: if nearest is beyond cap, skip category entirely
            if (category.IsNegative && negativeMaxKm is > 0 &&
                minDistanceKmAny.HasValue && minDistanceKmAny.Value > negativeMaxKm.Value)
                continue;
 
            // ── Accessibility index ───────────────────────────────────────────
            // Distance component: sum of distance factors for top-N nearest POIs
            double distanceIndex = distanceFactors
                .OrderBy(x => x.DistanceKm)
                .Take(topN)
                .Sum(x => x.Factor);
 
            // Count bonus: CountWeight rewards having many options beyond TopN.
            // Bonus = CountWeight * log(count/topN) * small_scale, only when count > topN.
            // Use only the count from groups with IncludeInTotals=true so that
            // background layers like grass/forest don't inflate the bonus.
            // No entry means no group opted in — the countable count is 0, not totalCount
            // (falling back to totalCount would re-introduce the background-layer inflation).
            int countForBonus = categoryCountInTotals.TryGetValue(category.Id, out var cfb) ? cfb : 0;
            double countBonus = 0.0;
            if (!category.IsNegative && category.CountWeight > 0 && countForBonus > topN)
            {
                countBonus = category.CountWeight
                             * Math.Log((double)countForBonus / topN)
                             * 0.25;  // scale keeps bonus modest vs distance component
            }
 
            double accessibilityIndex = distanceIndex + countBonus;
 
            // ── Map accessibility → quality [0,1] → score [1,10] ─────────────
            double quality;
 
            if (!category.IsNegative)
            {
                if (totalCount > 0)
                {
                    // More/closer POIs → higher A → quality approaches 1
                    quality = 1.0 - Math.Exp(-accessibilityIndex / refA);
                }
                else
                {
                    // Nothing found — penalise based on how important presence is.
                    // NoPresentWeight=0   → quality=0.40 (score≈4.6) — absence barely noticed
                    // NoPresentWeight=1   → quality=0.15 (score≈2.4) — moderate penalty
                    // NoPresentWeight=1.5 → quality=0.03 (score≈1.3) — strong penalty
                    // Floor at 0.03 so score never hits absolute 1.0 from absence alone.
                    double absencePenalty = Math.Max(0.0, Math.Min(1.5, noPresentWeight));
                    quality = Math.Max(0.03, 0.40 - 0.25 * absencePenalty);
                }
            }
            else
            {
                if (totalCount > 0)
                {
                    // Negative (hazards, noise, prisons):
                    // More/closer → higher A → quality drops toward 0
                    quality = Math.Exp(-accessibilityIndex / refA);
                }
                else
                {
                    quality = 1.0; // no hazard found = perfect for this category
                }
            }
 
            quality = Math.Clamp(quality, 0.0, 1.0);
            double score = 1.0 + quality * 9.0;
 
            // ── Negative impact badge ─────────────────────────────────────────
            bool negativeImpactApplies = false;
            if (category.IsNegative && totalCount > 0 && minDistanceKmAny.HasValue)
            {
                negativeImpactApplies = negativeMaxKm is not > 0
                    || minDistanceKmAny.Value <= negativeMaxKm.Value;
            }
 
            // Display count: only items from groups with IncludeInTotals=true.
            // No entry means no group opted in → 0 (matches what the UI counts).
            int displayCount = categoryCountInTotals.TryGetValue(category.Id, out var cit) ? cit : 0;

            // Negative categories with a hard distance cap: don't report hazards that
            // were excluded from scoring because they lie beyond the cap.
            if (category.IsNegative && negativeMaxKm is > 0)
                displayCount = Math.Min(displayCount, distanceFactors.Count);

            scores.Add(new CategoryScoreResponse
            {
                CategoryId            = category.Id,
                CategoryName          = category.Name,
                UserFriendlyName      = string.IsNullOrWhiteSpace(category.UserFriendlyName)
                    ? null
                    : category.UserFriendlyName.Trim(),
                Score                 = Math.Round(score, 1),
                IsNegative            = category.IsNegative,
                NegativeImpactApplies = negativeImpactApplies,
                Count                 = displayCount,
                NearestDistanceKm     = minDistanceKmAny.HasValue
                    ? Math.Round(minDistanceKmAny.Value, 4)
                    : null,
                IncludeInTotals       = includeInTotals,
            });
        }
 
        // ── Total location score — weighted average ───────────────────────────
        double totalLocationScore = 5.0; // neutral default if no categories contribute
        if (scores.Count > 0)
        {
            double weightedSum = 0.0;
            double weightTotal = 0.0;

            // First pass: compute per-category weights; only categories with
            // IncludeInTotals == true contribute to the weighted-average total.
            foreach (var s in scores)
            {
                var cat = categoriesToScore.FirstOrDefault(c => c.Id == s.CategoryId);
                if (cat == null) continue;
                double w = Math.Max(0.1, Math.Abs(cat.TotalScoreWeight ?? cat.DefaultWeight));
                if (request.CategoryImportance != null &&
                    request.CategoryImportance.TryGetValue(cat.Id, out var importance) &&
                    importance > 0)
                {
                    w *= Math.Clamp(importance, 0.1, 10.0);
                }
                s.Weight = Math.Round(w, 2);
                if (s.IncludeInTotals)
                {
                    weightedSum += s.Score * w;
                    weightTotal += w;
                }
            }

            // Second pass: compute weight percentages (only among included categories)
            if (weightTotal > 0)
            {
                totalLocationScore = weightedSum / weightTotal;
                foreach (var s in scores)
                    s.WeightPercent = s.IncludeInTotals
                        ? Math.Round(s.Weight / weightTotal * 100.0, 1)
                        : 0.0;
            }
        }
 
        // ── Center proximity bonus (optional, configurable) ───────────────────
        if (request.Location != null)
        {
            var centerConfig = await _context.CenterProximityConfig.FindAsync(1);
            if (centerConfig != null && centerConfig.Enabled && centerConfig.Weight > 0)
            {
                double distKm = CalculateHaversineDistance(
                    request.Location.Latitude, request.Location.Longitude,
                    centerConfig.Latitude, centerConfig.Longitude);
 
                double factor      = Math.Exp(-distKm / Math.Max(0.1, centerConfig.DecayKm));
                double centerScore = 1.0 + factor * 9.0;
                double w           = Math.Clamp(centerConfig.Weight, 0, 1);
 
                totalLocationScore = scores.Count == 0
                    ? centerScore
                    : (1.0 - w) * totalLocationScore + w * centerScore;
            }
        }
 
        scores = scores.OrderByDescending(s => s.Score).ToList();

        // Brava na retcima: OCJENE SE RAČUNAJU NAD SVIME (totalLocationScore i
        // Weight/WeightPercent ostaju izračunati iz svih kategorija — isti stan
        // daje istu ocjenu bez obzira na paket), ali iz odgovora izlaze samo
        // retci sekcija koje je pozivatelj platio. Interni JWT dobiva sve.
        var categoryByIdForFilter = allCategories.ToDictionary(c => c.Id, c => c);
        scores = await _categoryFilter.FilterAsync(
            scores,
            s => s.CategoryId is int sid && categoryByIdForFilter.TryGetValue(sid, out var c)
                ? c.SemanticTags
                : null,
            User.CustomerTokenId());

        return Ok(new
        {
            categories         = scores,
            totalLocationScore = Math.Round(totalLocationScore, 1),
        });
    }
    catch (Exception ex)
    {
        Log.Error(ex, "Error calculating scores from data");
        return StatusCode(500, new { error = "Internal server error" });
    }
}

    /// <summary>
    /// Science-based scoring: Walk Score quadratic decay, Hansen gravity,
    /// cumulative opportunity, diminishing returns, hedonic penalty cap.
    /// Koristi iste request/POI modele kao calculate-from-data.
    /// Precompute.py poziva ovaj endpoint.
    ///
    /// OTVORENO I KUPCU (nasljeđuje sheme s klase).
    ///
    /// Ovo je put kojim aplikacija stvarno računa ocjene (`scoringConfig.js`,
    /// izvor „api"). Da je ostao samo interni, kupac bi ocjenu dobivao s
    /// `calculate-from-data` — drugi algoritam, druga brojka za istu adresu
    /// nego u prodanom DOCX/PDF izvještaju. Kupac koji to primijeti s pravom
    /// pomisli da lažemo.
    ///
    /// Ukupna ocjena se i dalje računa NAD SVIME; filtriraju se samo retci
    /// kategorija čije sekcije kupac nije platio.
    /// </summary>
    [HttpPost("calculate-science")]
    public async Task<ActionResult<ScienceScoreResponse>> CalculateScienceScores(
        [FromBody] ScoreCalculationFromDataRequest request,
        CancellationToken ct)
    {
        if (request?.Location is null)
            return BadRequest("Location is required.");

        // Jezgra računa živi u ScienceScoreCalculator — isti model za interni
        // alat i kupčevu stranicu (`CustomerScoreController`). Razlika je samo
        // u customerTokenId po kojem filter odbacuje retke iz odgovora.
        return Ok(await _scoreCalculator.CalculateAsync(request, User.CustomerTokenId(), ct));
    }

    /// <summary>
    /// Ocjena za koordinatu — POI-je sastavlja SERVER.
    ///
    /// ZAŠTO POSTOJI
    /// ─────────────
    /// Ista adresa davala je različitu ocjenu na `/map`, na `/analiza` i na
    /// ekranu za ugađanje. Uzrok nije bio u formuli nego u tome što se ULAZ za
    /// izračun sastavljao na TRI mjesta: `ScoreResults.js`, `ScoreTuner.js` i
    /// `CustomerScoreService`. Svako je imalo vlastita pravila filtriranja i
    /// sadržavanja i razišla su se (v. `NALAZ-cetiri-ocjene.md`).
    ///
    /// Ovaj endpoint uklanja razlog razilaženja: ulaz gradi
    /// <see cref="ICustomerScoreService"/> — isti kod koji hrani kupčevu ocjenu
    /// i jedini koji ispravno puni `QueriedCategoryIds` / `ConfiguredCategoryIds`.
    ///
    /// ⚠ `calculate-science` NAMJERNO ostaje. On prima gotove POI-je i time je
    /// jedini put kojim se ocjena može izračunati nad ulazom koji pozivatelj
    /// sam bira (testovi pariteta, „što ako" nad izmišljenom scenom). Ovaj je za
    /// pitanje „kolika je ocjena OVE lokacije", i na njega trebaju ići ekrani.
    ///
    /// Interni put: `[Authorize]` na klasi traži Keycloak račun. Kupac ovdje
    /// nema što tražiti — njegov put je `POST /api/customer/score`, koji lokaciju
    /// uzima iz evidencije analize umjesto iz tijela zahtjeva.
    /// </summary>
    [HttpPost("for-location")]
    public async Task<ActionResult<ScienceScoreResponse>> ScoreForLocation(
        [FromBody] ScoreForLocationRequest request,
        CancellationToken ct)
    {
        if (request is null) return BadRequest("Request is required.");
        if (Math.Abs(request.Lat) > 90 || Math.Abs(request.Lon) > 180)
            return BadRequest(new { error = "invalid_coordinates" });

        var input = await _scoreInput.BuildRequestAsync(
            request.Lat, request.Lon, request.BuildingGeometry, ct);

        // Privremeni parametri se prenose na sastavljeni ulaz — ekran za
        // ugađanje šalje klizače, a POI-je više ne mora slati sam.
        input.CategoryOverrides = request.CategoryOverrides;
        input.CategoryImportance = request.CategoryImportance;

        return Ok(await _scoreCalculator.CalculateAsync(input, User.CustomerTokenId(), ct));
    }

    /// <summary>
    /// Calculate a single aggregated location score (1–10) from POI data.
    /// This wraps the lightweight <see cref="ILocationScoringService"/> and uses
    /// the same category configuration that is already stored in the database.
    /// </summary>
    /// <summary>
    /// Alternativni agregatni score iz poslanih POI-ja. Kupčevoj stranici ne
    /// treba (koristi calculate-from-data) — samo interni JWT.
    /// </summary>
    [HttpPost("location-score-from-data")]
    [Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
    public async Task<ActionResult<object>> CalculateLocationScoreFromData([FromBody] LocationScoreFromDataRequest request)
    {
        try
        {
            if (request == null)
            {
                return BadRequest("Request data is required");
            }

            if (request.PointPois == null || request.PointPois.Count == 0)
            {
                return BadRequest("At least one POI is required to calculate location score");
            }

            // Load category configuration from DB and map it to lightweight configs
            var allCategories = await _configurationService.GetAllCategories();
            var categoryConfigs = allCategories.Select(c => new LocationCategoryConfig
            {
                Id = c.Id,
                Name = c.Name,
                // Use DefaultWeight as the main weight knob for the location score.
                // This lines up with your category table where the first numeric
                // column is the base importance (e.g. 3, 6, 10, ...).
                Weight = c.DefaultWeight,
                UseAreaScoring = c.UseAreaScoring
            }).ToList();

            // Flatten incoming POI groups into the scoring POI model.
            var scoringPois = new List<LocationPoi>();
            foreach (var group in request.PointPois)
            {
                if (!group.CategoryId.HasValue || group.Pois == null)
                    continue;

                foreach (var poi in group.Pois)
                {
                    scoringPois.Add(new LocationPoi
                    {
                        CategoryId = group.CategoryId.Value,
                        DistanceMeters = poi.DistanceMeters,
                        AreaSquareMeters = poi.AreaSquareMeters
                    });
                }
            }

            if (scoringPois.Count == 0)
            {
                return Ok(new { score = 1.0 });
            }

            var config = new ScoringConfig
            {
                MaxDistanceMeters = request.MaxDistanceMeters ?? 1000.0,
                ParkAreaScaleFactor = request.ParkAreaScaleFactor ?? 0.0001
            };

            var score = _locationScoringService.CalculateLocationScore(scoringPois, categoryConfigs, config);

            return Ok(new { score = Math.Round(score, 1) });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error calculating location score from data");
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    // ─────────────────────────────────────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────────────────────────────────────
 
/// <summary>
/// Default TopN when not set in DB. Negative categories are already forced to 1
/// in the main loop before this is reached.
/// </summary>
private const int DefaultTopNPois = 5;
 
/// <summary>
/// Fallback ReferenceAccessibilityA based on category weight and type.
/// Lower value = steeper quality curve = location punished harder for low accessibility.
/// Override per-category in DB (ReferenceAccessibilityA column).
/// </summary>
private static double GetDefaultRefA(Categories category)
{
    if (category.IsNegative)
        return 1.5;   // hazards: aggressive curve
 
    return category.DefaultWeight switch
    {
        >= 8 => 2.5,  // critical: transport, schools, parks   — must be close
        >= 6 => 3.0,  // important: health, noise              — should be close
        >= 4 => 3.5,  // useful: emergency, sports             — moderate distance OK
        >= 2 => 4.5,  // nice-to-have: culture, restaurants    — distance less critical
        _    => 5.5,  // minor: laundry, accommodation         — distance barely matters
    };
}

    /// <summary>
    /// Returns (distanceKm, factor) for use with top-N nearest logic.
    /// Factor = exp(-distance / decay).
    /// </summary>
    private (double DistanceKm, double Factor) GetDistanceAndFactor(double poiLat, double poiLon, LocationModel location, double decay)
    {
        double distance = CalculateHaversineDistance(location.Latitude, location.Longitude, poiLat, poiLon);
        double factor = Math.Exp(-distance / decay);
        return (distance, factor);
    }

    /// <summary>
    /// Default decay factor (km) by category type. Closer = more important for that category.
    /// </summary>
    private static double GetDefaultDecayKm(string categoryName)
    {
        var n = (categoryName ?? "").ToLowerInvariant();
        if (n.Contains("transport") || n.Contains("prijevoz") || n.Contains("bus") || n.Contains("tram") || n.Contains("stanica"))
            return 0.5;
        if (n.Contains("trgov") || n.Contains("shop") || n.Contains("restoran") || n.Contains("cafe") || n.Contains("dućan"))
            return 0.8;
        if (n.Contains("škola") || n.Contains("obrazovanje") || n.Contains("school") || n.Contains("vrtić"))
            return 1.5;
        if (n.Contains("park") || n.Contains("zelen") || n.Contains("green"))
            return 1.5;
        return 1.0;
    }

    /// <summary>
    /// Calculate distance between two points using Haversine formula
    /// Returns distance in kilometers
    /// </summary>
    private static double CalculateHaversineDistance(double lat1, double lon1, double lat2, double lon2)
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

    private static double ToRadians(double degrees)
    {
        return degrees * Math.PI / 180.0;
    }
}

/// <summary>Response for <c>POST /api/Score/calculate-science</c> (typed contract for OpenAPI).</summary>
public sealed record ScienceScoreResponse(
    double TotalScore,
    string? PenaltyApplied,
    IReadOnlyList<ScienceCategoryResult> Categories,
    /// <summary>
    /// Kategorije koje su provjerene i nisu vratile nijedan sadržaj — nalaz o
    /// lokaciji (zadatak A). Null/nema = nismo gledali ili interni put. Prolazi
    /// istu bravu vidljivosti kao redci: ono što kupac nije platio ne curi na
    /// popis „nema toga".
    /// </summary>
    IReadOnlyList<AbsentCategory>? CheckedEmpty = null,
    /// <summary>
    /// Odakle je došao tlocrt zgrade kojim je računato sadržavanje zona:
    /// <c>client</c> (poslao ga pozivatelj), <c>resolved</c> (našao ga server),
    /// <c>none</c> (nije ga bilo, išlo je po točki). Null na putu koji ulaz ne
    /// sastavlja sam (<c>calculate-science</c>).
    ///
    /// Postoji jer je razlika u tlocrtu bila jedan od tri uzroka zašto je ista
    /// adresa davala različite ocjene; podijeljeni izvještaj ovo zamrzne u
    /// snimku (<c>scoreCalc.footprint</c>) pa se kasnije neslaganje može
    /// razriješiti umjesto nagađati.
    /// </summary>
    string? FootprintSource = null);

/// <summary>
/// Kategorija koja je provjerena i nije vratila nijedan sadržaj (zadatak A).
/// Vraća se i ID i sekcija, ne samo ime: prikaz ih treba za spajanje s onim
/// što već ima vlastitu rečenicu „nema" na ekranu (A5).
/// </summary>
public sealed record AbsentCategory(int CategoryId, string Name, string? Section);

/// <summary>
/// Location model
/// </summary>
public class LocationModel
{
    public double Latitude { get; set; }
    public double Longitude { get; set; }
}

/// <summary>
/// Response model for category score
/// </summary>
public class CategoryScoreResponse
{
    public int CategoryId { get; set; }
    public string CategoryName { get; set; } = string.Empty;

    /// <summary>Public Croatian/localized label; null/empty falls back to <see cref="CategoryName"/> on the client.</summary>
    public string? UserFriendlyName { get; set; }

    public double Score { get; set; }
    public bool IsNegative { get; set; }

    /// <summary>
    /// True when <see cref="IsNegative"/> and the nearest POI is within <c>NegativeImpactMaxDistanceKm</c> (or no cutoff is set).
    /// Used for UI badge; false when all POIs are beyond the max distance.
    /// </summary>
    public bool NegativeImpactApplies { get; set; }

    public int Count { get; set; }

    /// <summary>Shortest distance (km) from the searched location to any POI in this category; null if none.</summary>
    public double? NearestDistanceKm { get; set; }

    /// <summary>
    /// When false, the UI should not include this category's Count in summary "nearby totals" —
    /// it still contributes to distance scoring and coverage (e.g. forests).
    /// </summary>
    public bool IncludeInTotals { get; set; } = true;

    /// <summary>Absolute weight used for this category in the weighted-average total score.</summary>
    public double Weight { get; set; }

    /// <summary>Weight as percentage of total weight across all scored categories (0-100).</summary>
    public double WeightPercent { get; set; }
}

/// <summary>
/// Request model for score calculation using actual POI data
/// </summary>
public class ScoreCalculationFromDataRequest
{
    public LocationModel? Location { get; set; }
    public double? DistanceDecayFactor { get; set; }

    /// <summary>
    /// Odakle je došao tlocrt zgrade: <c>client</c> / <c>resolved</c> /
    /// <c>none</c>. NIJE ulaz u račun — samo putuje kroz kalkulator do odgovora,
    /// da pozivatelj (i snimka podijeljenog izvještaja) znaju po čemu je brojka
    /// nastala. Puni ga <c>CustomerScoreService.BuildRequestAsync</c>; ostaje
    /// null kad ulaz stiže iz zahtjeva (<c>calculate-science</c>).
    /// </summary>
    public string? FootprintSource { get; set; }
    public List<PointPoiGroup>? PointPois { get; set; }
    public List<PolygonPoiGroup>? PolygonPois { get; set; }

    /// <summary>
    /// Optional per-category multipliers (e.g. 0.1–2.0, default 1.0).
    /// Scales the category's total-score weight and its absence penalty.
    /// </summary>
    public Dictionary<int, double>? CategoryImportance { get; set; }

    /// <summary>
    /// Kategorije čiji je sloj STVARNO upitan nad bazom — bez obzira na rezultat
    /// (zadaća „odsutna kategorija ne ulazi u ocjenu", B2).
    ///
    /// Razlikuje dvije stvari koje u <see cref="PointPois"/>/<see cref="PolygonPois"/>
    /// izgledaju identično (kategorije nema u odgovoru):
    ///  • sloj je upitan i VRATIO je nula redaka → ODSUTNOST SADRŽAJA, mjerenje
    ///    o lokaciji → smije se kazniti kad je <c>Categories.PenalizeAbsence</c>;
    ///  • sloj NIJE upitan (upit pao, tablica nedostaje) → IZOSTANAK PODATKA →
    ///    nikad se ne kažnjava, jer bi kupac jeftinijeg paketa dobio lošiju
    ///    ocjenu za istu adresu.
    ///
    /// Null (interni put — payload s karte) znači „smatraj sve upitanim":
    /// interni alat šalje sve što je dobio, pa je odsutnost u payloadu stvarna
    /// odsutnost. Kupčev put (<c>CustomerScoreService</c>) popunjava eksplicitno.
    /// </summary>
    public HashSet<int>? QueriedCategoryIds { get; set; }

    /// <summary>
    /// Kategorije koje IMAJU barem jednu konfiguraciju u sustavu (zadatak A,
    /// A2 — tri stanja odsutnosti).
    ///
    /// Razlikuje treće stanje: kategorija bez ikakve konfiguracije NIJE ni
    /// upitana ni prazna — njezina odsutnost je RUPA U NAŠIM POSTAVKAMA, ne
    /// nalaz o lokaciji, pa ne ide na popis „provjereno, nema" za kupca.
    ///
    /// Null (interni put) znači „nepoznato" — i tada se popis „provjereno,
    /// nema" NE gradi: ne znamo, pa ne tvrdimo. Kupčev put popunjava
    /// eksplicitno (isti obrazac kao <see cref="QueriedCategoryIds"/>).
    /// </summary>
    public HashSet<int>? ConfiguredCategoryIds { get; set; }

    /// <summary>
    /// PRIVREMENI parametri kategorije, samo za ovaj zahtjev — ništa se ne
    /// sprema. Služi ekranu za ugađanje ocjene (Manager → „Ugađanje ocjene"),
    /// gdje se klizačima traži raspored težina prije nego se ijedan redak upiše
    /// u bazu.
    ///
    /// RAZLIKA PREMA <see cref="CategoryImportance"/>: ono je MNOŽITELJ težine
    /// (0,1–10× nad vrijednošću iz baze) i ne dira ostale parametre. Ovo su
    /// APSOLUTNE zamjene pojedinih kolona — jer se oblik krivulje (doseg, broj
    /// najbližih, strmina) množiteljem ne može ugoditi, samo skalirati.
    /// Oba se smiju poslati zajedno; override se primijeni prvi, množitelj nad
    /// rezultatom.
    ///
    /// Polje koje je null se NE mijenja — šalje se samo ono što je dirano.
    /// </summary>
    public Dictionary<int, CategoryTuning>? CategoryOverrides { get; set; }
}

/// <summary>
/// Privremena zamjena parametara jedne kategorije (v.
/// <see cref="ScoreCalculationFromDataRequest.CategoryOverrides"/>).
/// Svako polje je neobavezno; null znači „ne diraj, uzmi iz baze".
/// </summary>
public class CategoryTuning
{
    /// <summary>Težina u ponderiranom prosjeku ukupne ocjene.</summary>
    public double? TotalScoreWeight { get; set; }

    /// <summary>Doseg u km za <c>exp(-d/L)</c>: na toj udaljenosti sadržaj vrijedi ~37 %.</summary>
    public double? DistanceDecayFactorKm { get; set; }

    /// <summary>Koliko se najbližih sadržaja uopće broji.</summary>
    public int? TopNPois { get; set; }

    /// <summary>Strmina krivulje kvalitete; manje = stroža ocjena za slabu dostupnost.</summary>
    public double? ReferenceAccessibilityA { get; set; }

    /// <summary>Kazna kad kategorije nema (djeluje samo uz <see cref="PenalizeAbsence"/>).</summary>
    public double? NoPresentWeight { get; set; }

    /// <summary>
    /// Gornja granica dometa u km. ⚠ Unatoč nazivu kolone vrijedi za SVE
    /// kategorije, ne samo rizične — v. <c>ScienceBasedScoring.ResolveParams</c>.
    /// </summary>
    public double? NegativeImpactMaxDistanceKm { get; set; }

    /// <summary>Ulazi li kategorija bez sadržaja u prosjek kao kazna.</summary>
    public bool? PenalizeAbsence { get; set; }
}

/// <summary>
/// Zahtjev za <c>POST /api/Score/for-location</c>: koordinata, neobavezan tlocrt
/// zgrade i neobavezni privremeni parametri. POI-je sastavlja server.
/// </summary>
public class ScoreForLocationRequest
{
    public double Lat { get; set; }
    public double Lon { get; set; }

    /// <summary>
    /// GeoJSON tlocrta odabrane zgrade (Polygon ili MultiPolygon), ili null.
    /// Kad je zadan, sadržavanje zone računa se preklapanjem ≥ 50 % umjesto
    /// točkom — klik uz rub zgrade inače zna pasti u susjednu zonu, a za
    /// rizične kategorije to mijenja ocjenu za bodove.
    /// </summary>
    public string? BuildingGeometry { get; set; }

    /// <summary>Privremene zamjene parametara kategorije (ekran za ugađanje).</summary>
    public Dictionary<int, CategoryTuning>? CategoryOverrides { get; set; }

    /// <summary>Množitelji težina (klizači „Važnost" u ScoreResults).</summary>
    public Dictionary<int, double>? CategoryImportance { get; set; }
}

/// <summary>
/// Group of point POIs for a category
/// </summary>
public class PointPoiGroup
{
    public int? CategoryId { get; set; }
    public string? CategoryName { get; set; }
    public List<PointPoiData>? Pois { get; set; }
    /// <summary>When false, counts from this group are excluded from summary totals and countBonus; distance scoring still applies.</summary>
    public bool IncludeInTotals { get; set; } = true;
    /// <summary>When true, this group is ignored entirely by scoring (kept for display only on the client).</summary>
    public bool IsInformationOnly { get; set; } = false;
}

/// <summary>
/// Point POI data
/// </summary>
public class PointPoiData
{
    public double? Latitude { get; set; }
    public double? Longitude { get; set; }
    public double? ReprojectedY { get; set; }
    public double? ReprojectedX { get; set; }

    // Optional pre‑computed values used by the lightweight location scoring endpoint.
    public double DistanceMeters { get; set; }
    public double? AreaSquareMeters { get; set; }
}

/// <summary>
/// Group of polygon POIs for a category
/// </summary>
public class PolygonPoiGroup
{
    public int? CategoryId { get; set; }
    public string? CategoryName { get; set; }
    public List<PolygonPoiData>? Polygons { get; set; }
    /// <summary>When true, only polygons with ContainsLocation == true are counted in scoring (location must be inside polygon).</summary>
    public bool OnlyCountWhenContainsLocation { get; set; }
    /// <summary>When false, counts from this group are excluded from summary totals and countBonus; distance scoring still applies.</summary>
    public bool IncludeInTotals { get; set; } = true;
    /// <summary>When true, this group is ignored entirely by scoring (kept for display only on the client).</summary>
    public bool IsInformationOnly { get; set; } = false;

    /// <summary>
    /// Optional hard cutoff (meters). When set, polygons farther than this distance from the analyzed
    /// location are excluded from scoring; polygons containing the location are always kept.
    /// Comes from <c>Configuration.AnalysisRadiusMeters</c> on the frontend.
    /// </summary>
    public int? AnalysisRadiusMeters { get; set; }
}

/// <summary>
/// Polygon POI data
/// </summary>
public class PolygonPoiData
{
    public double? CenterLat { get; set; }
    public double? CenterLon { get; set; }
    public double? FirstLat { get; set; }
    public double? FirstLon { get; set; }
    /// <summary>When OnlyCountWhenContainsLocation is set on the group, only polygons with this true are counted.</summary>
    public bool ContainsLocation { get; set; }
}

/// <summary>
/// Request model for aggregated location score calculation using actual POI data.
/// This is a lightweight wrapper over the existing data‑driven POI models.
/// </summary>
public class LocationScoreFromDataRequest
{
    /// <summary>
    /// Point POIs grouped by category. Each POI should include a pre‑computed
    /// distance in meters from the evaluated location, and optionally area.
    /// </summary>
    public List<PointPoiGroup>? PointPois { get; set; }

    /// <summary>
    /// Maximum distance (in meters) after which POIs no longer contribute.
    /// </summary>
    public double? MaxDistanceMeters { get; set; }

    /// <summary>
    /// Scale factor for area‑based contribution (e.g. for parks).
    /// </summary>
    public double? ParkAreaScaleFactor { get; set; }
}

