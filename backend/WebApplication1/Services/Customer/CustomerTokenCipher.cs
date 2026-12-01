using System.Security.Cryptography;
using System.Text;

namespace DreamDwell.Services.Customer;

/// <summary>
/// Reverzibilni šifrat pristupnog tokena (AES-GCM), uz postojeći SHA-256
/// sažetak (PLAN-analiza-v2, BLOK 1).
///
/// Token nije lozinka: kupcu već putuje e-poštom u čitljivom obliku i sjedi u
/// njegovoj adresnoj traci. Prijetnja od koje se branimo nije „admin vidi
/// token" nego „dump baze daje radne linkove". Sažetak zato OSTAJE (po njemu
/// radi provjera i jedinstveni indeks), a uz njega ide šifrat kojemu ključ
/// nije u bazi.
///
/// NULL-semantika je namjerna i jedna je na oba kraja:
/// • bez ključa <see cref="Protect"/> vraća null — izdavanje tokena i dalje
///   radi, samo se URL poslije ne može ponovno prikazati. Kriva konfiguracija
///   ne smije rušiti prodaju;
/// • <see cref="Unprotect"/> s krivim keyId (rotacija ključa) vraća null, ne
///   baca — popis linkova ostaje, samo starijima nestane URL.
/// </summary>
public interface ICustomerTokenCipher
{
    /// <summary>Je li ključ za šifriranje konfiguriran (i ispravne duljine).</summary>
    bool IsConfigured { get; }

    /// <summary>
    /// ZAŠTO ključ nije konfiguriran, ili <c>null</c> kad jest.
    ///
    /// Postoji jer je „nije konfiguriran" imalo ČETIRI različita uzroka i
    /// nijedan se nije razlikovao prema van: nedostaje ključ, nedostaje
    /// oznaka ključa, ključ nije valjan base64, ključ je krive duljine. Sve
    /// četiri su dale istu poruku — i to poruku koja je tvrdila peti uzrok
    /// („link je star"). Poruka koja pogađa uzrok šalje čovjeka u krivom
    /// smjeru; ovo je razlika između pet minuta i pola dana.
    /// </summary>
    string? NotConfiguredReason { get; }

    /// <summary>Identifikator trenutnog ključa (npr. „k1"); prazan kad nije postavljen.</summary>
    string KeyId { get; }

    /// <summary>Šifrat tokena, ili null kad ključ nije postavljen.</summary>
    string? Protect(string plainToken);

    /// <summary>Originalni token, ili null kad se ne da otključati (kriv ključ, kriv keyId, oštećen šifrat).</summary>
    string? Unprotect(string cipher, string? keyId);
}

public sealed class CustomerTokenCipher : ICustomerTokenCipher
{
    private const int NonceBytes = 12;
    private const int TagBytes = 16;
    private const int KeyBytes = 32; // AES-256

    private readonly byte[]? _key;
    private readonly string? _keyId;
    private readonly string? _reason;

    public CustomerTokenCipher(IConfiguration configuration)
    {
        var keyId = configuration["Customer:TokenCipherKeyId"];
        var base64 = configuration["Customer:TokenCipherKey"];

        var hasKey = !string.IsNullOrWhiteSpace(base64);
        var hasKeyId = !string.IsNullOrWhiteSpace(keyId);

        /* OBA su obavezna, i to je najčešći previd: postavi se samo
           `Customer__TokenCipherKey`, oznaka se zaboravi, i šifriranje tiho
           ostane isključeno. Zato se razlozi razlikuju. */
        if (!hasKey && !hasKeyId)
        {
            _reason = "Nisu postavljeni Customer__TokenCipherKey ni Customer__TokenCipherKeyId.";
            return;
        }
        if (!hasKey)
        {
            _reason = "Nije postavljen Customer__TokenCipherKey (oznaka ključa jest).";
            return;
        }
        if (!hasKeyId)
        {
            _reason = "Nije postavljen Customer__TokenCipherKeyId (ključ jest). Oba su obavezna.";
            return;
        }

        try
        {
            var key = Convert.FromBase64String(base64!.Trim());
            if (key.Length != KeyBytes)
            {
                // Najčešće: ključ generiran s krivim brojem bajtova.
                _reason = $"Customer__TokenCipherKey ima {key.Length} bajtova, a treba točno {KeyBytes} "
                        + "(generiraj s `openssl rand -base64 32`).";
                return;
            }
            _key = key;
            _keyId = keyId!.Trim();
        }
        catch (FormatException)
        {
            // Krivi base64 se tretira kao nepostavljen ključ — NE baca se.
            // Ovdje bi iznimka značila da loša konfiguracija ruši izdavanje.
            _reason = "Customer__TokenCipherKey nije valjan base64.";
        }
    }

    public bool IsConfigured => _key != null;

    public string? NotConfiguredReason => _reason;

    public string KeyId => _keyId ?? string.Empty;

    public string? Protect(string plainToken)
    {
        if (_key == null || string.IsNullOrEmpty(plainToken)) return null;

        // Nonce je SLUČAJAN iz RNG-a, nikad fiksan ili izveden iz sadržaja:
        // ponovljeni nonce uz isti ključ kod GCM-a ruši cijelu shemu, a ne
        // samo jednu poruku.
        var nonce = RandomNumberGenerator.GetBytes(NonceBytes);
        var plain = Encoding.UTF8.GetBytes(plainToken);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagBytes];

        using var aes = new AesGcm(_key, TagBytes);
        aes.Encrypt(nonce, plain, cipher, tag);

        // Raspored je dio ugovora s Unprotect: nonce(12) || cipher || tag(16).
        var packed = new byte[NonceBytes + cipher.Length + TagBytes];
        Buffer.BlockCopy(nonce, 0, packed, 0, NonceBytes);
        Buffer.BlockCopy(cipher, 0, packed, NonceBytes, cipher.Length);
        Buffer.BlockCopy(tag, 0, packed, NonceBytes + cipher.Length, TagBytes);
        return Convert.ToBase64String(packed);
    }

    public string? Unprotect(string cipherText, string? keyId)
    {
        if (_key == null || string.IsNullOrWhiteSpace(cipherText)) return null;

        // Šifrirano drugim (starim) ključem → null. Rotacija ključa smije
        // sakriti URL starijih linkova, ne smije srušiti popis.
        if (!string.Equals(keyId?.Trim(), _keyId, StringComparison.Ordinal)) return null;

        try
        {
            var raw = Convert.FromBase64String(cipherText.Trim());
            if (raw.Length < NonceBytes + TagBytes + 1) return null;

            var nonce = new byte[NonceBytes];
            Buffer.BlockCopy(raw, 0, nonce, 0, NonceBytes);
            var tag = new byte[TagBytes];
            Buffer.BlockCopy(raw, raw.Length - TagBytes, tag, 0, TagBytes);
            var cipher = new byte[raw.Length - NonceBytes - TagBytes];
            Buffer.BlockCopy(raw, NonceBytes, cipher, 0, cipher.Length);

            var plain = new byte[cipher.Length];
            using var aes = new AesGcm(_key, TagBytes);
            aes.Decrypt(nonce, cipher, tag, plain); // kriv tag → CryptographicException
            return Encoding.UTF8.GetString(plain);
        }
        catch (CryptographicException)
        {
            return null; // oštećen šifrat ili kriv ključ — ne baca
        }
        catch (FormatException)
        {
            return null; // nije base64
        }
    }
}
