using Business.Services.Geom;
using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using Serilog;

namespace DreamDwell.Services;

/// <summary>
/// Najmanja građevina (po površini) koja SADRŽI zadanu točku, u HTRS96.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Isti upit je do sada živio samo u <c>BuildingsController.GetAtLocation</c>,
/// pa je tlocrt imao samo onaj tko ga je kliknuo na karti. Kupac na
/// <c>/analiza</c> upisuje adresu i nikad ne odabire zgradu, a ekran za
/// ugađanje ga također ne šalje — pa su ta dva puta odgovarala na pitanje
/// „sadrži li zona ovu lokaciju" po TOČKI, dok je karta odgovarala po
/// preklapanju tlocrta ≥ 50 %. Za zonske slojeve (buka, opasnosti, naselja) to
/// je razlika između „na 0 m" i stvarne udaljenosti, dakle razlika u ocjeni —
/// jedan od tri preostala uzroka iz <c>NALAZ-cetiri-ocjene.md</c>.
///
/// Sada isti upit služi oba pozivatelja, pa se ne mogu razići.
/// </summary>
public interface IBuildingFootprintResolver
{
    /// <summary>
    /// Tlocrt i centroid u HTRS96 (SRID 3765), ili <c>(null, null)</c> kad na
    /// toj koordinati nema građevine. NIKAD ne baca — pozivatelj koji ostane
    /// bez tlocrta samo pada na test po točki.
    /// </summary>
    Task<(Geometry? Footprint, Point? Centroid)> TryResolveHtrs96Async(
        double lat, double lon, CancellationToken ct = default);

    /// <summary>
    /// Cijeli redak građevine — za <c>Buildings/at-location</c>, kojem trebaju i
    /// ime, OSM id i tip. Isti upit kao gore; postoji da kontroler ne bi držao
    /// vlastitu kopiju.
    /// </summary>
    Task<Building?> FindSmallestContainingAsync(
        double lat, double lon, CancellationToken ct = default);
}

public class BuildingFootprintResolver : IBuildingFootprintResolver
{
    private readonly DreamDwellContext _context;

    public BuildingFootprintResolver(DreamDwellContext context)
    {
        _context = context;
    }

    public async Task<Building?> FindSmallestContainingAsync(
        double lat, double lon, CancellationToken ct = default)
    {
        var wgsPoint = new Point(lon, lat) { SRID = 4326 };
        var htrsPoint = TransformService.TransformWgs84ToHTRS96(wgsPoint);

        return await _context.Buildings
            .AsNoTracking()
            .Where(b => b.Geom.Contains(htrsPoint))
            .OrderBy(b => b.Geom.Area)
            .FirstOrDefaultAsync(ct);
    }

    public async Task<(Geometry? Footprint, Point? Centroid)> TryResolveHtrs96Async(
        double lat, double lon, CancellationToken ct = default)
    {
        try
        {
            var building = await FindSmallestContainingAsync(lat, lon, ct);
            if (building?.Geom == null || building.Geom.IsEmpty) return (null, null);

            // WKT round-trip kroz EF zna izgubiti SRID (AI_CONTEXT §2.5) —
            // vrati ga eksplicitno, inače `PolygonOverlap.ContainsLocation`
            // preskoči granu preklapanja i tiho padne na točku.
            Geometry footprint = building.Geom;
            footprint.SRID = 3765;

            var centroid = footprint.Centroid;
            centroid.SRID = 3765;

            return (footprint, centroid);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            // Izostanak tlocrta nije razlog da nema ocjene — pada na test po
            // točki, isto ponašanje kao prije ovog razrješavanja.
            Log.Warning(ex,
                "BuildingFootprintResolver: upit za građevinu na ({Lat:F5}, {Lon:F5}) je pao; nastavlja se bez tlocrta",
                lat, lon);
            return (null, null);
        }
    }
}
