using Business.Services.Geom;
using Core.Infrastructure.Repositories.Generic;
using Core.Services.DataServices;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.GenericServices;
public class GenericPolygonDataService<T> : IGenericPolygonDataService<T> where T : class, IPolygonGeom
{
    private readonly IGenericPolygonDataRepository<T> _genericPolygonRepository;

    public GenericPolygonDataService(
        IGenericPolygonDataRepository<T> genericPolygonRepository)
    {
        _genericPolygonRepository = genericPolygonRepository;
    }

    public async Task<List<T>> FindWhichContainsPoint(Coordinate coordinate)
    {
        // Mercator point
        var location = new Point(coordinate);

        // Transform to HTRS96 coordinates 
        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);

        var polygons = await _genericPolygonRepository.FindWhichContainsPoint(htrsCoordinate);

        if (polygons.Count == 0)
            return new List<T>();

        var entitiesWithTransformedGeometry = new List<T>();

        foreach (var polygon in polygons)
        {
            var transformedPolygon = TransformService.TransformHTRS96ToWgs84(polygon.Geom);
            polygon.Geom = transformedPolygon;
            entitiesWithTransformedGeometry.Add(polygon);
        }
        
        return entitiesWithTransformedGeometry;
    }

    [Obsolete("Returns results in HTRS96 coordinates without coordinate transformation. Transform results before use, and note there is no pagination — this loads all records.")]
    public async Task<List<T>> GetAll()
    {
        return await _genericPolygonRepository.GetAll();
    }
}
