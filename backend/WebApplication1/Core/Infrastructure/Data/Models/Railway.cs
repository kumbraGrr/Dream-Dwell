using System;
using System.Collections.Generic;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

public partial class Railway
{
    public int Id0 { get; set; }

    public MultiLineString? Geom { get; set; }

    public int? Id { get; set; }

    public string? OsmId { get; set; }

    public int? Code { get; set; }

    public string? Fclass { get; set; }

    public string? Name { get; set; }

    public long? Layer { get; set; }

    public string? Bridge { get; set; }

    public string? Tunnel { get; set; }
}
