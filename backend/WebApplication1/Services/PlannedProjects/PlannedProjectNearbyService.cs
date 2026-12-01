using Core.Infrastructure.Data.Models;
using DreamDwell.Controllers.PlannedProjects;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace DreamDwell.Services.PlannedProjects;

/// <summary>Granice konfiguracije bloka u izvještaju — iste kao DB CHECK.</summary>
public static class PlannedProjectReport
{
    public const int DefaultRadiusMeters = 1000;
    public const int MinRadiusMeters = 50;
    public const int MaxRadiusMeters = 5000;

    public const int DefaultLimit = 20;
    public const int MaxLimit = 50;
}

/// <summary>
/// Prihvaćeni planirani zahvati u blizini lokacije — ulaz u blok izvještaja
/// „Planirani gradski zahvati u blizini" (faza D, ključ `planned_projects`).
/// Samo informativno: ništa odavde ne ulazi u ocjenu.
/// </summary>
public interface IPlannedProjectNearbyService
{
    Task<List<PlannedProjectNearbyDto>> FindNearAsync(double lat, double lon, int limit, CancellationToken ct);
}

/// <summary>
/// ŠTO SMIJE U IZVJEŠTAJ — „zatvori po defaultu", isto kao cijene (§2.6):
///
/// • SAMO <c>ReviewStatus = 'prihvaceno'</c>. Nepregledan (`novo`) je prijedlog
///   uvoza, ne tvrdnja; `promijenjeno` znači da se izvor promijenio nakon
///   operaterove odluke — dok je ponovno ne potvrdi, ne zna se je li još
///   točan. Izvještaj je zamrznuta snimka koju kupac čuva; netočan zahvat u
///   njemu ostaje zauvijek.
/// • SAMO preciznost <c>exact</c>/<c>street</c>. Zahvat smješten u centar
///   četvrti dao bi „oko 350 m sjeverno" o nečemu čija lokacija nije poznata.
/// • BEZ statusa <c>gotovo</c>/<c>otkazano</c> — to više nije plan.
/// • Radijus je PO IZVORU (<c>PlannedProjectSources.ReportRadiusMeters</c>),
///   ne konstanta: različiti izvori imaju različit relevantan doseg.
/// </summary>
public sealed class PlannedProjectNearbyService : IPlannedProjectNearbyService
{
    /// <summary>Preciznosti koje smiju u izvještaj; ostalo nema provjerljivu lokaciju.</summary>
    internal static readonly string[] ReportablePrecisions = { "exact", "street" };

    /// <summary>
    /// NAŠI statusi (PLAN §2.1, životni ciklus) koji više nisu plan: gotov
    /// zahvat je postojeći objekt, otkazan ne smije nositi ništa. Izvorni tekst
    /// („IZGRAĐENO") se u njih prevodi kroz StatusMapping izvora, pa ovo nije
    /// grana po gradu nego po vlastitom rječniku statusa.
    /// </summary>
    internal static readonly string[] NotPlannedStatuses = { "gotovo", "otkazano" };

    private readonly DreamDwellContext _db;

    public PlannedProjectNearbyService(DreamDwellContext db)
    {
        _db = db;
    }

    public async Task<List<PlannedProjectNearbyDto>> FindNearAsync(
        double lat, double lon, int limit, CancellationToken ct)
    {
        var take = Math.Clamp(limit, 1, PlannedProjectReport.MaxLimit);

        var sources = await _db.PlannedProjectSources
            .AsNoTracking()
            .Select(s => new { s.Id, s.Name, s.ReportCitation, s.ReportRadiusMeters })
            .ToListAsync(ct);
        // Grad bez ijednog izvora: prazan popis, blok izostaje (skill backend:
        // „endpoint koji vraća sve mora podnijeti prazno").
        if (sources.Count == 0) return new List<PlannedProjectNearbyDto>();
        var sourceById = sources.ToDictionary(s => s.Id);

        // Predfiltar pokriva NAJVEĆI radijus među izvorima; točan radijus po
        // izvoru provjerava se niže, nad izmjerenom udaljenošću.
        var maxRadius = sources.Max(s => s.ReportRadiusMeters);
        var deg = PlannedProjectGeo.PrefilterDegrees(maxRadius, lat);
        var origin = new Point(lon, lat) { SRID = 4326 };
        double minLat = lat - deg, maxLat = lat + deg, minLon = lon - deg, maxLon = lon + deg;

        var rows = await _db.PlannedProjectCandidates
            .AsNoTracking()
            .Where(c => c.ReviewStatus == PlannedProjectReviewStatus.Prihvaceno)
            .Where(c => ReportablePrecisions.Contains(c.LocationPrecision))
            .Where(c => !NotPlannedStatuses.Contains(c.Status))
            // geom_4326 puni trigger iz Lat/Lon, pa je druga grana rezerva za
            // bazu na kojoj trigger još nije pokrenut (i za InMemory testove).
            .Where(c => (c.Geom4326 != null && c.Geom4326.IsWithinDistance(origin, deg))
                     || (c.Geom4326 == null && c.Lat != null && c.Lon != null
                         && c.Lat >= minLat && c.Lat <= maxLat
                         && c.Lon >= minLon && c.Lon <= maxLon))
            .Select(c => new
            {
                c.Id, c.SourceId, c.Title, c.Description, c.CategoryKey, c.Status, c.RawStatus,
                c.PlannedYear, c.LocationText, c.Lat, c.Lon, c.Geom4326, c.SourceUrl,
                c.LastSeenAt, c.ReviewedAt,
            })
            .ToListAsync(ct);

        var result = new List<PlannedProjectNearbyDto>(rows.Count);
        foreach (var r in rows)
        {
            if (!sourceById.TryGetValue(r.SourceId, out var source)) continue;

            Geometry? geom = r.Geom4326;
            if (geom == null && r.Lat.HasValue && r.Lon.HasValue)
                geom = new Point(r.Lon.Value, r.Lat.Value) { SRID = 4326 };

            var measured = PlannedProjectGeo.DistanceAndBearing(lat, lon, geom);
            if (measured == null) continue;
            var (distanceM, bearingDeg) = measured.Value;
            if (distanceM > source.ReportRadiusMeters) continue;

            result.Add(new PlannedProjectNearbyDto
            {
                Id = r.Id,
                Title = r.Title,
                Description = r.Description,
                CategoryKey = r.CategoryKey,
                Status = r.Status,
                RawStatus = r.RawStatus,
                PlannedYear = r.PlannedYear,
                LocationText = r.LocationText,
                DistanceM = Math.Round(distanceM, 1),
                BearingDeg = bearingDeg.HasValue ? Math.Round(bearingDeg.Value, 1) : null,
                SourceId = source.Id,
                SourceName = source.Name,
                SourceCitation = string.IsNullOrWhiteSpace(source.ReportCitation) ? source.Name : source.ReportCitation.Trim(),
                SourceUrl = r.SourceUrl,
                LastSeenAt = r.LastSeenAt,
                ReviewedAt = r.ReviewedAt,
            });
        }

        // Id kao drugi ključ: isti ulaz → isti poredak, jer snimka izvještaja
        // mora biti reproducibilna (AI_CONTEXT §3, „sve je deterministično").
        return result
            .OrderBy(x => x.DistanceM)
            .ThenBy(x => x.Id)
            .Take(take)
            .ToList();
    }
}
