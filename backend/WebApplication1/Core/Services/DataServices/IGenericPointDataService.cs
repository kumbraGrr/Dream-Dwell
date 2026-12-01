using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.DataServices;
public interface IGenericTypedPointService<T> where T : class, IPointGeom, IEntityType
{
    Task<List<T>> GetTypedWithinDistance<TType>(Coordinate coordinate, double radius, int type);

    Task<T?> GetClosestTypedWithinDistance<TType>(Coordinate coordinate, double radius, int type);
}
