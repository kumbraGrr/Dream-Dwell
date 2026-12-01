using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IGenericTypedPointRepository<T> where T : class, IPointGeom, IEntityType
{
    Task<List<T>> GetTypedWithinDistance(Point location, double radius, int type);
}
