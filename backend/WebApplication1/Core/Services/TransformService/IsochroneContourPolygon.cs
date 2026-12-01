using NetTopologySuite.Geometries;

namespace Core.Services.TransformService;

/// <summary>
/// One isochrone contour returned by the routing engine, paired with the
/// duration (in minutes) it represents. Until this DTO existed, callers had to
/// guess minutes from list index — Valhalla, however, may emit features in any
/// order, which is the root cause of the "5 min has more POIs than 30 min"
/// inversion bug observed in the PDF/DOCX accessibility tables.
/// </summary>
/// <param name="Geometry">Isochrone polygon in WGS84.</param>
/// <param name="Minutes">Cutoff duration, in minutes (e.g. 5, 10, 15, 30).</param>
public sealed record IsochroneContourPolygon(Polygon Geometry, int Minutes);
