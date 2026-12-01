using System.Text;
using System.Text.Json;

namespace Infrastructure.External.OpenTripPlanner
{
    public interface IOtp2Client
    {
        Task<string> ExecuteAsync(string graphQlQuery, object? variables = null, CancellationToken ct = default);
    }

    public class Otp2Client : IOtp2Client
    {
        private readonly IHttpClientFactory _httpClientFactory;
        public Otp2Client(IHttpClientFactory httpClientFactory)
        {
            _httpClientFactory = httpClientFactory;
        }

        public async Task<string> ExecuteAsync(string graphQlQuery, object? variables = null, CancellationToken ct = default)
        {
            var client = _httpClientFactory.CreateClient("Otp2Client");
            var endpoint = "routers/default/index/graphql";

            var payload = new
            {
                query = graphQlQuery,
                variables = variables ?? new { }
            };

            var content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            using var resp = await client.PostAsync(endpoint, content, ct);
            resp.EnsureSuccessStatusCode();
            return await resp.Content.ReadAsStringAsync(ct);
        }
    }
}