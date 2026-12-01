using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Infrastructure.Data.Repositories;

public class GenericPointRepository<T> : IGenericPointRepository<T> where T : class, IPointGeom
{
    protected readonly DreamDwellContext _context;
    private readonly DbSet<T> _table;

    public GenericPointRepository(
        DreamDwellContext context)
    {
        _context = context;
        _table = context.Set<T>();
    }

    public async Task<List<T>> GetAll()
    {
        return await _table.ToListAsync();
    }

    public async Task<List<T>> GetWithinDistance(Point location, double radius)
    {
        return await _table
                      .Where(x => x.Geom.IsWithinDistance(location, radius))
                      .ToListAsync();
    }
}
