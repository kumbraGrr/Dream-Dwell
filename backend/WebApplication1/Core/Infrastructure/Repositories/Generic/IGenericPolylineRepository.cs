using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IGenericPolylineRepository<T> where T : class, IPolylineGeom
{
    Task<List<T>> GetAll();
    Task<List<T>> FindWhichIsWithinPolygon(Polygon area);
    Task<List<T>> FindAutoWhichIsWithinPolygon(Polygon area);
}
