using Business.Services.Geom;
using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Core.Services.Services;
using NetTopologySuite.Geometries;

namespace Business.Services.DataServices;
public class StreetsService : IStreetsService
{
    private List<string> carTags = new()
    {
        "motorway",
        "motorway_link",
        "trunk",
        "trunk_link",
        "primary",
        "primary_link",
        "secondary",
        "secondary_link",
        "tertiary",
        "tertiary_link",
        "residential",
        "service",
        "driveway",
        "drive-through",
        "turning_circle",
        "turning_loop"
    };

    private readonly IGenericPolylineService<Road> _genericPolylineService;

    public StreetsService(
        IGenericPolylineService<Road> genericPointDataService)
    {
        _genericPolylineService = genericPointDataService;
    }

    public async Task<IEnumerable<Road>> FindWhichIsWithinPolygon(Point location)
    {
        // Create a polygon from the location with a radius of 1000 meters

        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);
        var polygonGeometry = htrsCoordinate.Buffer(500);
        var polygon = new Polygon(new LinearRing(polygonGeometry.Coordinates));
        polygon.SRID = 3765;

        var lines = await _genericPolylineService.FindWhichIsWithinPolygon(polygon);

        var streetLines = lines.Where(x => x.Fclass != null && carTags.Contains(x.Fclass));

        return streetLines;
    }

    [Obsolete("Loads the entire roads table into memory. Use FindWhichIsWithinPolygon instead.")]
    public async Task<List<Road>> GetAll()
    {
        return await _genericPolylineService.GetAll();
    }
}
