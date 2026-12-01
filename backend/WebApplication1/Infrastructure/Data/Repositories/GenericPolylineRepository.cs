using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Infrastructure.Data.Repositories;

public class GenericPolylineRepository<T> : IGenericPolylineRepository<T> where T : class, IPolylineGeom
{
    protected readonly DreamDwellContext _context;
    private readonly DbSet<T> _table;

    public GenericPolylineRepository(DreamDwellContext context)
    {
        _context = context;
        _table = context.Set<T>();
    }

    public async Task<List<T>> FindWhichIsWithinPolygon(Polygon area)
    {
        return await _table
                      .Where(x => x.Geom.Intersects(area))
                      .ToListAsync();
    }

    public async Task<List<T>> FindAutoWhichIsWithinPolygon(Polygon area)
    {
        return await _table
                      .Where(x => x.Geom.Within(area))
                      .ToListAsync();
    }

    public async Task<List<T>> GetAll()
    {
        return await _table.ToListAsync();
    }
}
