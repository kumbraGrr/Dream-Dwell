using Core.Infrastructure.Repositories.Generic;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.Geom;

public class TypedRadiusService<T> : ITypedRadiusService<T> where T : class, IPointGeom, IEntityType
{
    private readonly IGenericTypedPointRepository<T> _genericTypedPointRepository;

    public TypedRadiusService(IGenericTypedPointRepository<T> genericTypedPointRepository)
    {
        _genericTypedPointRepository = genericTypedPointRepository;
    }

    public async Task<List<T>> TryToFindClosestTypedWithinMaxDistance(Point htrsCoordinate, double radius, int type)
    {
        var radiusSearched = radius;
        var maxRadius = 20000;

        var points = await _genericTypedPointRepository.GetTypedWithinDistance(htrsCoordinate, radiusSearched, type);

        if (points.Count > 0)
            return points;

        while (true)
        {
            radiusSearched += 1000;

            if (radiusSearched > maxRadius)
                break;

            points = await _genericTypedPointRepository.GetTypedWithinDistance(htrsCoordinate, radiusSearched, type);

            if (points.Count > 0)
                return points;
        }

        return new List<T>();
    }

    public async Task<List<T>> GetTypedWithinDistance(Point point, double radius, int type)
    {
        return await _genericTypedPointRepository.GetTypedWithinDistance(point, radius, type);
    }
}
