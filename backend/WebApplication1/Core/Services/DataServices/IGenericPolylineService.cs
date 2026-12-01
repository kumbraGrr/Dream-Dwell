using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Services.DataServices;
public interface IGenericPolylineService<T> where T : class, IPolylineGeom
{
    Task<List<T>> GetAll();

    Task<List<T>> FindWhichIsWithinPolygon(Polygon area);
}
