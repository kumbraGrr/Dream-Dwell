using NetTopologySuite.Geometries;

namespace Core.Models;

/// <summary>
/// Zgrada s IZMJERENOM visinom (DGU 2022) za 3D scenu sa sjenama.
///
/// Oblik je namjerno onaj koji <c>utils/osmBuildings.js#elementToBuilding</c>
/// već proizvodi za OSM put: jedno gradilište scene na frontendu, ne dva.
/// `Ring` je vanjski prsten prvog poligona u WGS84 — isto pravilo koje primjenjuje
/// i frontend reprojekcija (MultiPolygon → prvi poligon), da DGU zgrada i OSM
/// zgrada imaju ISTO značenje polja.
/// </summary>
public class BuildingHeightDto
{
    public long Id { get; set; }

    /// <summary>Vanjski prsten u WGS84: [[lon, lat], …], zatvoren.</summary>
    public double[][] Ring { get; set; } = null!;

    /// <summary>Visina objekta u metrima (z_max − z_min).</summary>
    public double Height { get; set; }

    /// <summary>Apsolutna visina najniže točke (m n.m.) — za sjene na kosinu.</summary>
    public double? BaseElevationM { get; set; }

    /// <summary>Tlocrtna površina u m² (ST_Area nad HTRS96 geometrijom).</summary>
    public double AreaM2 { get; set; }

    /// <summary>Uvijek false: DGU visine su izmjerene, ne procijenjene.</summary>
    public bool HeightIsEstimated => false;

    public double CentroidLat { get; set; }

    public double CentroidLon { get; set; }

    /// <summary>Udaljenost točke pretrage do najbližeg dijela tlocrta (metri, HTRS96).</summary>
    public double DistanceMeters { get; set; }
}
