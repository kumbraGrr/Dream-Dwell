using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IGenericPolygonDataRepository<T> where T : class, IPolygonGeom
{
    Task<List<T>> GetAll();
    Task<List<T>> FindWhichContainsPoint(Point location);
}
