using System;
using System.Collections.Generic;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

public partial class Building
{
    public int Id1 { get; set; }

    public MultiPolygon Geom { get; set; } = null!;

    public int? Id0 { get; set; }

    public int? Id { get; set; }

    public string? OsmId { get; set; }

    public int? Code { get; set; }

    public string? Fclass { get; set; }

    public string? Name { get; set; }

    public string? Type { get; set; }
}
