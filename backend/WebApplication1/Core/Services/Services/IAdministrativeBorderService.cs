using Core.Infrastructure.Data.Models;
using NetTopologySuite.Geometries;

namespace Core.Services.Services;
public interface IAdministrativeBorderService
{
    Task<List<AdministrativeBorder>> GetAll();

    Task<List<AdministrativeBorder>> FindWhichContainsPoint(Coordinate coordinate);
}
