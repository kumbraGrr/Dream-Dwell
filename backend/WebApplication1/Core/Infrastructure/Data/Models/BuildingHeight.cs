using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Građevina iz DGU multisenzorskog snimanja — tlocrt S IZMJERENOM VISINOM.
///
/// ZAŠTO ODVOJENO OD <see cref="Building"/>
/// ────────────────────────────────────────
/// <see cref="Building"/> je OSM izvoz (osm_id, fclass, type, name) i NEMA
/// visinu. Ovo je odvojeno mjerenje iste ulice: obrisi objekata iz zračnog
/// snimanja. Poligoni se NE poklapaju — OSM ima zgrade koje DGU nema (novije,
/// ucrtane ručno), DGU ima objekte koje OSM ne mapira (nadstrešnice, šupe) a
/// koji sjenu ipak bacaju.
///
/// Spajanje po prostornom preklapanju tiho gubi retke u oba smjera, a rezultat
/// i dalje izgleda uredno. Zato dvije tablice i JEDAN izvor po sceni — nikad
/// mješavina.
///
/// Tablica nastaje migracijom `backend/Commands/create-building-heights.sql`.
/// </summary>
public partial class BuildingHeight
{
    public long Id { get; set; }

    /// <summary>OBJECTID iz DGU izvora. Nije jamčeno jedinstven — poveznica natrag, ne ključ.</summary>
    public int? Objectid { get; set; }

    public MultiPolygon Geom { get; set; } = null!;

    /// <summary>Apsolutna visina najniže točke objekta (m n.m.). NIJE visina zgrade.</summary>
    public double? ZMin { get; set; }

    /// <summary>Apsolutna visina najviše točke objekta (m n.m.).</summary>
    public double? ZMax { get; set; }

    /// <summary>
    /// VISINA OBJEKTA u metrima (<c>ZMax - ZMin</c>) — broj za ekstruziju i sjene.
    ///
    /// Na kosom terenu je <see cref="ZMin"/> najniža točka objekta, pa ova
    /// brojka precjenjuje visinu gledano s uzbrdne strane. Za sjene je to na
    /// strani sigurnosti i NE ispravlja se ovdje.
    /// </summary>
    public double ZDelta { get; set; }

    /// <summary>
    /// PAŽNJA: nije tlocrtna površina nego 3D površina plašta (krov + zidovi).
    /// Provjereno na uzorku: 3127,8 iz izvora prema 1249,8 m² koliko daje
    /// <c>ST_Area(geom)</c>. Za svaki filtar po veličini koristi geometriju.
    /// </summary>
    public double? SArea { get; set; }

    public double? Volume { get; set; }

    public string? GodinaIzv { get; set; }

    public string? Izvor { get; set; }
}
