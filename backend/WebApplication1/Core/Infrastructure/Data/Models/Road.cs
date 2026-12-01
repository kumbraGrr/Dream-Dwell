using System;
using System.Collections.Generic;
using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

public partial class Road : IPolylineGeom
{
    public int Id { get; set; }

    public MultiLineString Geom { get; set; } = null!;

    public long? Fid { get; set; }

    public string? OsmId { get; set; }

    public int? Code { get; set; }

    public string? Fclass { get; set; }

    public string? Name { get; set; }

    public string? Ref { get; set; }

    public string? Oneway { get; set; }

    public int? Maxspeed { get; set; }

    public long? Layer { get; set; }

    public string? Bridge { get; set; }

    public string? Tunnel { get; set; }
}
