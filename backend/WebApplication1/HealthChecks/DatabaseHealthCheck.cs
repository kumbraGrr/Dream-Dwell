using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace DreamDwell.HealthChecks;

/// <summary>
/// Readiness probe: returns Healthy only when the Postgres instance the app
/// is configured against is reachable and the connection can be opened.
/// Uses EF Core's <c>CanConnectAsync</c> — cheap, no query against user data.
/// </summary>
public sealed class DatabaseHealthCheck : IHealthCheck
{
    private readonly DreamDwellContext _db;

    public DatabaseHealthCheck(DreamDwellContext db)
    {
        _db = db;
    }

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var canConnect = await _db.Database.CanConnectAsync(cancellationToken);
            return canConnect
                ? HealthCheckResult.Healthy("Postgres reachable.")
                : HealthCheckResult.Unhealthy("Postgres not reachable.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Postgres check threw.", ex);
        }
    }
}
