using System.ComponentModel.DataAnnotations;

namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Šifrarnik vrijednosti stupca: (tablica, stupac, šifra) → čitljiv naziv.
///
/// Izvorni slojevi nose šifre („VRSTA = 2" u vodonosnom području) koje su
/// kupcu besmislene. Umjesto da se značenje zakuca u kod (drugi grad ima druge
/// šifre), zapisuje se ovdje; `get-polygons` šifru zamijeni nazivom prije
/// slanja. Tablica nastaje migracijom `backend/Commands/create-column-value-labels.sql`.
/// </summary>
public class ColumnValueLabel
{
    public int Id { get; set; }

    /// <summary>Naziv izvorne tablice, isti kao <c>Configuration.TableName</c>.</summary>
    [Required, MaxLength(200)]
    public string TableName { get; set; } = string.Empty;

    /// <summary>Stvarni (DB) naziv stupca, isti kao u <c>Configuration.ColumnNames</c>.</summary>
    [Required, MaxLength(200)]
    public string ColumnName { get; set; } = string.Empty;

    /// <summary>Sirova vrijednost iz tablice, kao tekst.</summary>
    [Required, MaxLength(200)]
    public string Code { get; set; } = string.Empty;

    [Required, MaxLength(500)]
    public string Label { get; set; } = string.Empty;
}
