using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.TransformService;
public interface IRadiusService<T> where T : class, IPointGeom
{
    Task<List<T>> TryToFindClosestWithinMaxDistance(Point htrsCoordinate, double radius);

    Task<List<T>> GetWithinDistance(Point point, double radius);
}
