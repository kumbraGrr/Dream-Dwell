using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace DreamDwell.HealthChecks;

/// <summary>
/// Readiness probe: hits the configured Keycloak realm's OIDC discovery
/// endpoint. If Keycloak is down or misconfigured, JWT validation will fail
/// for every request — so we want the pod / container to be marked Unready
/// rather than silently 401-ing clients.
/// </summary>
public sealed class KeycloakHealthCheck : IHealthCheck
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;

    public KeycloakHealthCheck(
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration)
    {
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
    }

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        var authority = _configuration["Keycloak:Authority"];
        if (string.IsNullOrWhiteSpace(authority))
        {
            return HealthCheckResult.Unhealthy("Keycloak:Authority not configured.");
        }

        var discoveryUrl = authority.TrimEnd('/') + "/.well-known/openid-configuration";

        try
        {
            var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(5);
            var response = await client.GetAsync(discoveryUrl, cancellationToken);
            return response.IsSuccessStatusCode
                ? HealthCheckResult.Healthy($"Keycloak reachable ({(int)response.StatusCode}).")
                : HealthCheckResult.Unhealthy(
                    $"Keycloak discovery returned {(int)response.StatusCode}.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Keycloak discovery threw.", ex);
        }
    }
}
