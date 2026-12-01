using System.Security.Cryptography;
using System.Text;

namespace DreamDwell.Services.Customer;

/// <summary>
/// Generiranje i sažimanje kupčevih tokena.
///
/// Izdvojeno iz kontrolera jer se sažimanje koristi na DVA mjesta — pri
/// izdavanju i pri svakoj provjeri u autentikacijskoj shemi. Dvije kopije istog
/// algoritma znače da promjena na jednom mjestu tiho onesposobi sve postojeće
/// linkove.
/// </summary>
public static class CustomerTokenService
{
    /// <summary>
    /// 32 bajta entropije. Kraće od toga nije ozbiljno za vjerodajnicu koja
    /// stoji u URL-u i nema ni lozinku ni drugi faktor uz sebe.
    /// </summary>
    private const int TokenBytes = 32;

    /// <summary>Novi token u base64url obliku (~43 znaka, bez '+', '/' i '=').</summary>
    public static string GenerateToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(TokenBytes);
        // Base64Url jer token putuje u URL fragmentu; obični base64 bi tražio
        // enkodiranje i lako bi se pokvario pri kopiranju iz e-pošte.
        return Base64UrlEncode(bytes);
    }

    /// <summary>
    /// SHA-256 sažetak, hex, mala slova.
    ///
    /// Bez soli i bez sporog KDF-a namjerno: token je 256 bita slučajnosti, pa
    /// ga rječnik ne pogađa, a provjera se radi na svakom zahtjevu. bcrypt bi
    /// ovdje bio trošak bez dobitka. (Za LOZINKE bi bio obrnuto.)
    /// </summary>
    public static string HashToken(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            throw new ArgumentException("Token je prazan.", nameof(token));

        var digest = SHA256.HashData(Encoding.UTF8.GetBytes(token.Trim()));
        return Convert.ToHexString(digest).ToLowerInvariant();
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
}
