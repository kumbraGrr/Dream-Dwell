namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Spremljeni URL oglasa (npr. Njuškalo) bez punog MarketPrice unosa (cijena / koordinate).
/// </summary>
public class SavedListingLink
{
    public int Id { get; set; }

    public string Url { get; set; } = string.Empty;

    public string? Title { get; set; }

    public string Source { get; set; } = "njuskalo";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
