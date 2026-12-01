using Core.Infrastructure.Repositories.Generic;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.Data.Models;

public partial class AdministrativeBorder : IPolygonGeom
{
    public Polygon Geom { get; set; } = null!;

    public int Id0 { get; set; }

    public string? Id { get; set; }

    public string? AdminLevel { get; set; }

    public string? Boundary { get; set; }

    public string? Name { get; set; }

    public string? NameDe { get; set; }

    public string? Population { get; set; }

    public string? PopulationDate { get; set; }

    public string? PopulationSource { get; set; }

    public string? PostalCode { get; set; }

    public string? ShortName { get; set; }

    public string? Source { get; set; }

    public string? SourcePopulation { get; set; }

    public string? Type { get; set; }

    public string? Wikidata { get; set; }

    public string? Wikipedia { get; set; }
}
