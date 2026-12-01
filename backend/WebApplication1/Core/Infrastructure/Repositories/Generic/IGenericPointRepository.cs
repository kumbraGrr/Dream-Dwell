using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IGenericPointRepository<T> where T : class, IPointGeom
{
    Task<List<T>> GetAll();

    Task<List<T>> GetWithinDistance(Point location, double radius);
}
