using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

public partial class ZagrebBoundary : IMultiPolygonGeom
{
    public int Id1 { get; set; }

    public MultiPolygon? Geom { get; set; }

    public int? Id0 { get; set; }

    public long? Id { get; set; }
}
