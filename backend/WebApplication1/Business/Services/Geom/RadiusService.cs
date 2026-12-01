using Core.Infrastructure.Repositories.Generic;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.Geom;

public class RadiusService<T> : IRadiusService<T> where T : class, IPointGeom
{
    private readonly IGenericPointRepository<T> _genericPointRepository;

    public RadiusService(IGenericPointRepository<T> genericPointRepository)
    {
        _genericPointRepository = genericPointRepository;
    }

    public async Task<List<T>> TryToFindClosestWithinMaxDistance(Point htrsCoordinate, double radius)
    {
        var radiusSearched = radius;
        var maxRadius = 20000;

        var points = await _genericPointRepository.GetWithinDistance(htrsCoordinate, radiusSearched);

        if (points.Count > 0)
            return points;

        while (true)
        {
            radiusSearched += 1000;

            if (radiusSearched > maxRadius)
                break;

            points = await _genericPointRepository.GetWithinDistance(htrsCoordinate, radiusSearched);

            if (points.Count > 0)
                return points;
        }

        return new List<T>();
    }

    public async Task<List<T>> GetWithinDistance(Point point, double radius)
    {
        return await _genericPointRepository.GetWithinDistance(point, radius);
    }
}
