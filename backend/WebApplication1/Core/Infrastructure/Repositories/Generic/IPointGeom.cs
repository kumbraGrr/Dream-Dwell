using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;
public interface IPointGeom
{
    public Point Geom { get; set; }
}
