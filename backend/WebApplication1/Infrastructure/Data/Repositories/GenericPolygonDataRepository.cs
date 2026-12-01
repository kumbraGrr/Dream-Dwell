using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Infrastructure.Data.Repositories;
public class GenericPolygonDataRepository<T> : IGenericPolygonDataRepository<T> where T : class, IPolygonGeom
{
    protected readonly DreamDwellContext _context;
    private readonly DbSet<T> _table;

    public GenericPolygonDataRepository(
        DreamDwellContext context)
    {
        _context = context;
        _table = context.Set<T>();
    }

    public async Task<List<T>> GetAll()
    {
        return await _table.ToListAsync();
    }

    public async Task<List<T>> FindWhichContainsPoint(Point location)
    {
        return await _table
              .Where(x => location.Within(x.Geom))
              .ToListAsync();
    }
}
