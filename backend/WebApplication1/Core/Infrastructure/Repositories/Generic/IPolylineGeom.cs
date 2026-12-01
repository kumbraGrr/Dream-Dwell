using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Repositories.Generic;

public interface IPolylineGeom
{
    public MultiLineString Geom { get; set; }
}
