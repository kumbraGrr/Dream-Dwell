using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Infrastructure.Data.Repositories;
public class GenericTypedPointRepository<T> : IGenericTypedPointRepository<T> where T : class, IPointGeom, IEntityType
{
    protected readonly DreamDwellContext _context;
    private readonly DbSet<T> _table;

    public GenericTypedPointRepository(
        DreamDwellContext context)
    {
        _context = context;
        _table = context.Set<T>();
    }

    public async Task<List<T>> GetTypedWithinDistance(Point location, double radius, int type)
    {
        return await _table
                      .Where(x => x.EntityType == type)
                      .Where(x => x.Geom.IsWithinDistance(location, radius))
                      .ToListAsync();
    }
}
