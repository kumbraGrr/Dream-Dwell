using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IPolygonGeom
{
    public Polygon Geom { get; set; }
}
