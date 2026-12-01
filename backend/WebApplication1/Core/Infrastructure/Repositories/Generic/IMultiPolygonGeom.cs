using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IMultiPolygonGeom
{
    public MultiPolygon? Geom { get; set; }
}
