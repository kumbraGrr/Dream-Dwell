using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Šifrarnik: „VRSTA = 2" u informativnom sloju → čitljiv naziv.
/// </summary>
public class ColumnValueLabelerTests
{
    private static ColumnValueLabeler Labeler() => new(new[]
    {
        new ColumnValueLabel { TableName = "Vodonosno_podrucje", ColumnName = "VRSTA", Code = "2", Label = "Vodonosnik srednje izdašnosti" },
    });

    private static PolygonGenericConfigTypedModel Poly(params string[] values) =>
        new() { ColumnValues = values.ToList(), Type = "" };

    [Fact]
    public void Zamjenjuje_sifru_u_pravom_stupcu()
    {
        var p = Poly("2", "Vodonosno područje");
        var n = Labeler().Apply("vodonosno_podrucje", new[] { "vrsta", "KATEGORIJA" }, new[] { p });
        Assert.Equal(1, n);
        Assert.Equal("Vodonosnik srednje izdašnosti", p.ColumnValues[0]);
        Assert.Equal("Vodonosno područje", p.ColumnValues[1]);
    }

    [Fact]
    public void Ne_dira_isti_kod_u_drugom_stupcu_ili_tablici()
    {
        var p = Poly("x", "2");
        Labeler().Apply("Vodonosno_podrucje", new[] { "OPIS", "KATEGORIJA" }, new[] { p });
        Assert.Equal("2", p.ColumnValues[1]);

        var q = Poly("2");
        Labeler().Apply("Druga_tablica", new[] { "VRSTA" }, new[] { q });
        Assert.Equal("2", q.ColumnValues[0]);
    }

    [Fact]
    public void Nepoznata_sifra_ostaje_i_prazan_sifrarnik_ne_radi_nista()
    {
        var p = Poly("3");
        Labeler().Apply("Vodonosno_podrucje", new[] { "VRSTA" }, new[] { p });
        Assert.Equal("3", p.ColumnValues[0]);
        Assert.Equal(0, ColumnValueLabeler.Empty.Apply("Vodonosno_podrucje", new[] { "VRSTA" }, new[] { p }));
    }
}
