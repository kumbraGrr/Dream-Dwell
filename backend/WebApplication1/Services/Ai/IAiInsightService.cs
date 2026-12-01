namespace DreamDwell.Services.Ai;

public interface IAiInsightService
{
    Task<AiInsightResponse> GetInsightAsync(AiInsightRequest req, CancellationToken ct);
}
