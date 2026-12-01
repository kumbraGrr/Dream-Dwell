using HotChocolate;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Infrastructure.External.OpenTripPlanner
{
    public class Otp2GraphQlQuery
    {
        public async Task<string> tripPlan(
            [Service] IOtp2Client client,
            double fromLat,
            double fromLon,
            double toLat,
            double toLon,
            string? modes = "WALK,TRANSIT",
            string? date = null,
            string? time = null,
            bool? arriveBy = null,
            CancellationToken ct = default)
        {
            var query = @"
query TripPlan($fromLat: Float!, $fromLon: Float!, $toLat: Float!, $toLon: Float!, $date: String, $time: String, $arriveBy: Boolean) {
  plan(
    from: { lat: $fromLat, lon: $fromLon }
    to: { lat: $toLat, lon: $toLon }
    transportModes: [#{modesPlaceholder}]
    date: $date
    time: $time
    arriveBy: $arriveBy
  ) {
    itineraries {
      duration
      walkTime
      legs {
        mode
        distance
        legGeometry { points }
        from { name lat lon }
        to { name lat lon }
      }
    }
  }
}";

            var modeTokens = (modes ?? "WALK,TRANSIT")
                .Split(',', System.StringSplitOptions.RemoveEmptyEntries | System.StringSplitOptions.TrimEntries)
                .Select(m => m.ToUpperInvariant())
                .ToArray();

            var modesInline = string.Join(", ", modeTokens.Select(m => $"{{ mode: {m} }}"));
            query = query.Replace("#{modesPlaceholder}", modesInline);

            var variables = new
            {
                fromLat,
                fromLon,
                toLat,
                toLon,
                date,
                time,
                arriveBy
            };

            return await client.ExecuteAsync(query, variables, ct);
        }
    }
}