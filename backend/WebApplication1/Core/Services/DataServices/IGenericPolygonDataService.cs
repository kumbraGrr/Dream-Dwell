using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.DataServices;
public interface IGenericPolygonDataService<T> where T : class, IPolygonGeom
{
    Task<List<T>> GetAll();

    Task<List<T>> FindWhichContainsPoint(Coordinate coordinate);
}
