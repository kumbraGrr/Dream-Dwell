using NetTopologySuite.Geometries;
using NetTopologySuite.Operation.Distance;

namespace DreamDwell.Services.PlannedProjects;

/// <summary>
/// Udaljenost i smjer od lokacije do planiranog zahvata (točka, linija ili
/// poligon u WGS84).
///
/// ZAŠTO U C#, A NE ST_Distance U BAZI
/// ───────────────────────────────────
/// Baza radi samo grubi predfiltar (`ST_DWithin` u stupnjevima, nad GiST
/// indeksom). Točan izračun je ovdje jer je čist i provjerljiv testom —
/// PostGIS se ne da unit-testirati (AI_CONTEXT §2.5), a upravo je smjer ono
/// što čitatelj izvještaja provjerava pogledom na kartu.
///
/// LOKALNA RAVNINA OKO LOKACIJE
/// ────────────────────────────
/// Koordinate se preslikaju u metre na ravnini koja dodiruje Zemlju u točki
/// lokacije (x = Δλ·cos φ₀·R, y = Δφ·R). Za doseg od nekoliko kilometara
/// pogreška je ispod 0,1 %. Stupnjevi izravno NE valjaju: na 45,8° stupanj
/// dužine je 30 % kraći od stupnja širine, pa bi „najbliža točka" linije i
/// smjer prema njoj bili iskrivljeni prema istoku/zapadu.
/// </summary>
public static class PlannedProjectGeo
{
    private const double EarthRadiusM = 6371008.8;
    private const double MetersPerDegree = EarthRadiusM * Math.PI / 180.0;

    /// <summary>Ispod ovoga zahvat je NA lokaciji — smjer nema smisla.</summary>
    public const double OnSiteDistanceM = 1.0;

    /// <summary>
    /// Polumjer u stupnjevima koji sigurno pokriva <paramref name="radiusM"/>
    /// i po širini i po dužini (uzima kraći, istočno-zapadni stupanj). Služi
    /// samo za predfiltar: smije uhvatiti višak, ne smije propustiti.
    /// </summary>
    public static double PrefilterDegrees(double radiusM, double originLat)
    {
        var cos = Math.Max(0.01, Math.Cos(originLat * Math.PI / 180.0));
        return radiusM / (MetersPerDegree * cos);
    }

    /// <summary>
    /// Najkraća udaljenost (m) od lokacije do geometrije i smjer (0–360° od
    /// sjevera, u smjeru kazaljke) prema NAJBLIŽOJ točki — za liniju to nije
    /// njezin prvi vrh. <c>null</c> kad je geometrija prazna. Smjer je
    /// <c>null</c> kad je lokacija na samom zahvatu (ili unutar poligona).
    /// </summary>
    public static (double DistanceM, double? BearingDeg)? DistanceAndBearing(
        double originLat, double originLon, Geometry? target)
    {
        if (target == null || target.IsEmpty) return null;

        var kx = MetersPerDegree * Math.Cos(originLat * Math.PI / 180.0);
        var local = target.Copy();
        local.Apply(new ToLocalPlane(originLat, originLon, kx, MetersPerDegree));
        local.GeometryChanged();

        var origin = local.Factory.CreatePoint(new Coordinate(0, 0));
        var nearest = DistanceOp.NearestPoints(local, origin)[0];
        var distance = Math.Sqrt(nearest.X * nearest.X + nearest.Y * nearest.Y);
        if (distance < OnSiteDistanceM) return (distance, null);

        var bearing = Math.Atan2(nearest.X, nearest.Y) * 180.0 / Math.PI;
        if (bearing < 0) bearing += 360.0;
        return (distance, bearing);
    }

    private sealed class ToLocalPlane : ICoordinateSequenceFilter
    {
        private readonly double _lat0, _lon0, _kx, _ky;

        public ToLocalPlane(double lat0, double lon0, double kx, double ky)
        {
            _lat0 = lat0; _lon0 = lon0; _kx = kx; _ky = ky;
        }

        public void Filter(CoordinateSequence seq, int i)
        {
            var x = (seq.GetOrdinate(i, Ordinate.X) - _lon0) * _kx;
            var y = (seq.GetOrdinate(i, Ordinate.Y) - _lat0) * _ky;
            seq.SetOrdinate(i, Ordinate.X, x);
            seq.SetOrdinate(i, Ordinate.Y, y);
        }

        public bool Done => false;
        public bool GeometryChanged => true;
    }
}
