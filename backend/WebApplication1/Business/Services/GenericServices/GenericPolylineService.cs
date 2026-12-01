using Core.Infrastructure.Repositories.Generic;
using Core.Services.DataServices;
using NetTopologySuite.Geometries;

namespace Business.Services.GenericServices;
public class GenericPolylineService<T> : IGenericPolylineService<T> where T : class, IPolylineGeom
{
    private IGenericPolylineRepository<T> _genericPolylineRepositoy;

    public GenericPolylineService(IGenericPolylineRepository<T> genericPolylineRepository)
    {
        _genericPolylineRepositoy = genericPolylineRepository;
    }

    public async Task<List<T>> FindWhichIsWithinPolygon(Polygon area)
    {
        return await _genericPolylineRepositoy.FindWhichIsWithinPolygon(area);
    }

    public async Task<List<T>> GetAll()
    {
        return await _genericPolylineRepositoy.GetAll();
    }
}
