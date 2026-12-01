using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.TransformService;
public interface ITypedRadiusService<T> where T : class, IPointGeom, IEntityType
{
    Task<List<T>> TryToFindClosestTypedWithinMaxDistance(Point htrsCoordinate, double radius, int type);

    Task<List<T>> GetTypedWithinDistance(Point point, double radius, int type);
}
