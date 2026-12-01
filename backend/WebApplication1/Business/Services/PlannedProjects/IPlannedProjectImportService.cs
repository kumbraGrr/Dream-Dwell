namespace Business.Services.PlannedProjects;

/// <summary>
/// Outcome of one source import. Written onto PlannedProjectSources.LastRun*
/// and returned to the Manager so the operator sees found / new / changed /
/// skipped and any error message without re-querying.
/// </summary>
/// <param name="Status">ok | error | partial</param>
public record ImportRunResult(
    string Status,
    string? Message,
    int Found,
    int New,
    int Changed,
    int Skipped)
{
    public static ImportRunResult Ok(int found, int n, int changed, int skipped) =>
        new("ok", null, found, n, changed, skipped);

    public static ImportRunResult Error(string message, int found = 0) =>
        new("error", message, found, 0, 0, 0);
}

/// <summary>
/// Imports planned-project candidates from configured sources.
///
/// The contract that matters (TASK §7): a second run creates NO duplicate and
/// does NOT change a review decision the operator already made — but it DOES
/// flag a row 'promijenjeno' when the source content changed. See the upsert in
/// <see cref="PlannedProjectImportService"/>.
/// </summary>
public interface IPlannedProjectImportService
{
    /// <summary>Import a single source by id.</summary>
    Task<ImportRunResult> RunAsync(long sourceId, CancellationToken ct = default);

    /// <summary>Import every enabled source. Never throws for one source's failure.</summary>
    Task<Dictionary<long, ImportRunResult>> RunAllAsync(CancellationToken ct = default);
}
