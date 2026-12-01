using Core.Infrastructure.Data.Models;
using NetTopologySuite.Geometries;

namespace Core.Services.Services;
public interface IStreetsService
{
    public Task<List<Road>> GetAll();
    public Task<IEnumerable<Road>> FindWhichIsWithinPolygon(Point location);
}
