using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Core.Services.Services;
using NetTopologySuite.Geometries;

namespace Business.Services.DataServices;
public class AdministrativeBorderService : IAdministrativeBorderService
{
    private readonly IGenericPolygonDataService<AdministrativeBorder> _genericPolygonDataService;

    public AdministrativeBorderService(IGenericPolygonDataService<AdministrativeBorder> genericPolygonDataService)
    {
        _genericPolygonDataService = genericPolygonDataService;
    }

    public async Task<List<AdministrativeBorder>> GetAll()
    {
        return await _genericPolygonDataService.GetAll();
    }

    public async Task<List<AdministrativeBorder>> FindWhichContainsPoint(Coordinate coordinate)
    {
        return await _genericPolygonDataService.FindWhichContainsPoint(coordinate);
    }
}
