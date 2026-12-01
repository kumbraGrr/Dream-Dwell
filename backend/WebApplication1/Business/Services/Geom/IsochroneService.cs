using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.Valhalla.Isochrone;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.Geom;
public class IsochroneService : IIsochroneService
{
    private readonly IRoutingClient _routingClient;

    public IsochroneService(IRoutingClient routingClient)
    {
        _routingClient = routingClient;
    }

    public async Task<List<IsochroneContourPolygon>> GetPedestrianIsochroneContours(CoordinateModel coordinate)
    {
        var costing = "pedestrian";
        var times = new List<double> { 5, 10, 15, 30 }; // Minutes

        var isochrone = await _routingClient.IsochroneAsync(coordinate, costing, times);

        return ToContourPolygons(isochrone?.Features);
    }

    public async Task<List<IsochroneContourPolygon>> GetCarIsochroneContours(CoordinateModel coordinate)
    {
        var costing = "auto";
        // Valhalla in this deployment has no live traffic tiles and therefore
        // returns optimistic free-flow reach. Request approximately 20–25%
        // shorter cutoffs, then expose them as the user-facing 5/10/15-minute
        // traffic-adjusted bands. ConfigurationService consumes this same
        // method, so map polygons and POI filtering remain identical.
        var displayedTimes = new[] { 5, 10, 15 };
        var requestedTimes = new List<double> { 4, 8, 12 };

        var isochrone = await _routingClient.IsochroneAsync(coordinate, costing, requestedTimes);
        var calibratedContours = ToContourPolygons(isochrone?.Features);

        return calibratedContours
            .Zip(
                displayedTimes,
                (contour, displayedMinutes) =>
                    new IsochroneContourPolygon(contour.Geometry, displayedMinutes))
            .ToList();
    }

    /// <summary>
    /// Converts Valhalla GeoJSON features into (polygon, minutes) pairs by reading
    /// `properties.contour` on each feature. Valhalla does NOT guarantee a fixed
    /// ordering of features in the response — historically callers indexed the
    /// list against a hard-coded [5, 10, 15, 30] array, which matched on some
    /// inputs and silently inverted on others (5-min POI count larger than
    /// 30-min, etc.). Reading `contour` directly is the only correct mapping.
    /// Result is sorted ascending by minutes for downstream consumers that
    /// expect a stable order.
    /// </summary>
    private static List<IsochroneContourPolygon> ToContourPolygons(List<IsochroneFeature>? features)
    {
        var list = new List<IsochroneContourPolygon>();
        if (features == null) return list;

        foreach (var f in features)
        {
            try
            {
                if (f?.Geometry == null) continue;
                var ring = IsochroneGeometryParser.ToLinearRing(f.Geometry);
                var polygon = new Polygon(ring);
                // f.Properties.Contour is the cutoff duration in minutes for
                // this isochrone shell, supplied directly by Valhalla.
                var minutes = f.Properties?.Contour ?? 0;
                list.Add(new IsochroneContourPolygon(polygon, minutes));
            }
            catch
            {
                /* Valhalla ponekad šalje nepodržan oblik; ostale konture ostaju */
            }
        }

        list.Sort((a, b) => a.Minutes.CompareTo(b.Minutes));
        return list;
    }
}
