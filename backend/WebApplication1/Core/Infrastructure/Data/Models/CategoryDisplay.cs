namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Resolved labels for <see cref="Categories"/> in API responses and scoring (UI = friendly when set).
/// </summary>
public static class CategoryDisplay
{
    /// <summary>
    /// Public label: <see cref="Categories.UserFriendlyName"/> when non-empty; otherwise <see cref="Categories.Name"/>.
    /// </summary>
    public static string GetDisplayName(Categories? category, string? fallbackWhenNoCategory = null)
    {
        if (category is null)
            return string.IsNullOrWhiteSpace(fallbackWhenNoCategory) ? "Uncategorized" : fallbackWhenNoCategory!;
        if (!string.IsNullOrWhiteSpace(category.UserFriendlyName))
            return category.UserFriendlyName.Trim();
        if (!string.IsNullOrWhiteSpace(category.Name))
            return category.Name;
        return string.IsNullOrWhiteSpace(fallbackWhenNoCategory) ? "Uncategorized" : fallbackWhenNoCategory!;
    }
}
