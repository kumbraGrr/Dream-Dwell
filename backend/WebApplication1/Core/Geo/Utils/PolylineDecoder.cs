namespace Core.Geo.Utils;
public class PolylineDecoder
{
    public static List<Tuple<double, double>> DecodePolyline(string encodedPoints)
    {
        if (string.IsNullOrWhiteSpace(encodedPoints))
            throw new ArgumentNullException("encodedPoints");

        var polylineChars = encodedPoints.ToCharArray();
        int index = 0;
        int currentLat = 0;
        int currentLng = 0;
        int next5Bits;
        int sum;
        int shifter;
        var polyline = new List<Tuple<double, double>>();

        while (index < polylineChars.Length)
        {
            // Decode latitude
            sum = 0;
            shifter = 0;
            do
            {
                next5Bits = polylineChars[index++] - 63;
                sum |= (next5Bits & 31) << shifter;
                shifter += 5;
            } while (next5Bits >= 32 && index < polylineChars.Length);

            if (index >= polylineChars.Length && next5Bits >= 32)
                break;

            currentLat += (sum & 1) == 1 ? ~(sum >> 1) : (sum >> 1);

            // Decode longitude
            sum = 0;
            shifter = 0;
            do
            {
                next5Bits = polylineChars[index++] - 63;
                sum |= (next5Bits & 31) << shifter;
                shifter += 5;
            } while (next5Bits >= 32 && index < polylineChars.Length);

            if (index >= polylineChars.Length && next5Bits >= 32)
                break;

            currentLng += (sum & 1) == 1 ? ~(sum >> 1) : (sum >> 1);

            // Convert from 1E5 precision
            Tuple<double, double> p = new Tuple<double, double>(currentLat / 1E5, currentLng / 1E5);
            polyline.Add(p);
        }

        return polyline;
    }
}
