using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.DataServices;
public interface IGenericPointDataService<T> where T : class, IPointGeom
{
    Task<List<T>> GetWithinDistance(Coordinate coordinate, double radius);

    Task<T?> GetClosestWithinDistance(Coordinate location, double radius);
}
