using Core.Infrastructure.Data.Models;

namespace Core.Models.Generic;

/// <summary>
/// Zamjenjuje šifre u <c>ColumnValues</c> nazivima iz šifrarnika
/// (<see cref="ColumnValueLabel"/>). Čista funkcija — bez baze, da se može
/// testirati i pozvati s bilo kojeg mjesta koje šalje poligone.
///
/// Usporedba tablice i stupca ne razlikuje velika i mala slova (PostgreSQL
/// nazivi u konfiguraciji nisu dosljedni); šifra se uspoređuje nakon Trim-a.
/// Vrijednost koje nema u šifrarniku ostaje kakva jest.
/// </summary>
public sealed class ColumnValueLabeler
{
    private readonly Dictionary<(string Table, string Column), Dictionary<string, string>> _map;

    public static readonly ColumnValueLabeler Empty = new(Array.Empty<ColumnValueLabel>());

    public ColumnValueLabeler(IEnumerable<ColumnValueLabel> rows)
    {
        _map = new Dictionary<(string, string), Dictionary<string, string>>();
        foreach (var r in rows ?? Array.Empty<ColumnValueLabel>())
        {
            if (string.IsNullOrWhiteSpace(r.TableName) || string.IsNullOrWhiteSpace(r.ColumnName)
                || r.Code == null || string.IsNullOrWhiteSpace(r.Label)) continue;
            var key = (r.TableName.Trim().ToLowerInvariant(), r.ColumnName.Trim().ToLowerInvariant());
            if (!_map.TryGetValue(key, out var codes))
            {
                codes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                _map[key] = codes;
            }
            codes[r.Code.Trim()] = r.Label.Trim();
        }
    }

    public bool IsEmpty => _map.Count == 0;

    /// <summary>
    /// Zamijeni šifre na mjestu. <paramref name="columnNames"/> su DB nazivi
    /// stupaca poravnati s <c>ColumnValues</c> (isti poredak kao u upitu).
    /// </summary>
    /// <returns>Broj zamijenjenih vrijednosti.</returns>
    public int Apply(string tableName, IReadOnlyList<string>? columnNames, IEnumerable<PolygonGenericConfigTypedModel> polygons)
    {
        if (IsEmpty || string.IsNullOrWhiteSpace(tableName) || columnNames == null || columnNames.Count == 0) return 0;
        var table = tableName.Trim().ToLowerInvariant();

        var perIndex = new Dictionary<string, string>?[columnNames.Count];
        var any = false;
        for (var i = 0; i < columnNames.Count; i++)
        {
            var col = (columnNames[i] ?? string.Empty).Trim().ToLowerInvariant();
            if (_map.TryGetValue((table, col), out var codes))
            {
                perIndex[i] = codes;
                any = true;
            }
        }
        if (!any) return 0;

        var replaced = 0;
        foreach (var p in polygons ?? Enumerable.Empty<PolygonGenericConfigTypedModel>())
        {
            if (p?.ColumnValues == null) continue;
            var n = Math.Min(p.ColumnValues.Count, perIndex.Length);
            for (var i = 0; i < n; i++)
            {
                var codes = perIndex[i];
                var raw = p.ColumnValues[i];
                if (codes == null || raw == null) continue;
                if (codes.TryGetValue(raw.Trim(), out var label))
                {
                    p.ColumnValues[i] = label;
                    replaced++;
                }
            }
        }
        return replaced;
    }
}
