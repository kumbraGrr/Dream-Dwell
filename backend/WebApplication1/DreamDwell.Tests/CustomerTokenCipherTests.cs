using DreamDwell.Services.Customer;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Reverzibilni šifrat pristupnih linkova (PLAN-analiza-v2, BLOK 1).
///
/// Ključne tvrdnje nisu o AES-GCM (to je provjereno), nego o SEMANTICI naše
/// zamotnice: random nonce, null umjesto iznimke bez ključa, null umjesto
/// iznimke pri rotaciji ključa. Te su odluke uvjet da kriva konfiguracija ne
/// ruši izdavanje, a rotacija ključa ne ruši popis linkova.
/// </summary>
public class CustomerTokenCipherTests
{
    private const string KeyId = "k1";

    private static string FreshKeyB64()
    {
        var key = new byte[32];
        System.Security.Cryptography.RandomNumberGenerator.Fill(key);
        return Convert.ToBase64String(key);
    }

    private static CustomerTokenCipher Make(string? keyId, string? keyB64)
    {
        var values = new Dictionary<string, string?>();
        if (keyId != null) values["Customer:TokenCipherKeyId"] = keyId;
        if (keyB64 != null) values["Customer:TokenCipherKey"] = keyB64;
        var config = new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        return new CustomerTokenCipher(config);
    }

    private static CustomerTokenCipher Working() => Make(KeyId, FreshKeyB64());

    [Fact]
    public void RoundTrip_VracaOriginal()
    {
        var cipher = Working();
        var token = "fdSoThH_NaP1o-aezhuHvh0ldKnKcEAEvvUmIzTv2Eo";

        var sealedBox = cipher.Protect(token);

        Assert.NotNull(sealedBox);
        Assert.Equal(token, cipher.Unprotect(sealedBox!, KeyId));
    }

    /// <summary>
    /// Dokaz da je nonce slučajan: dva šifriranja istog tokena moraju se
    /// razlikovati. Fiksan nonce uz isti ključ kod GCM-a ruši cijelu shemu,
    /// a deterministički izlaz bi izgledao sasvim ispravno dok ne potkopa
    /// povjerljivost svih linkova odjednom.
    /// </summary>
    [Fact]
    public void DvaSifriranja_IstogTokena_DajuRazlicitIzlaz()
    {
        var cipher = Working();
        var token = "isti-token-isti-token-isti-token-isti";

        var first = cipher.Protect(token);
        var second = cipher.Protect(token);

        Assert.NotNull(first);
        Assert.NotNull(second);
        Assert.NotEqual(first, second);
        // Otključana, oba ipak daju isti original.
        Assert.Equal(token, cipher.Unprotect(first!, KeyId));
        Assert.Equal(token, cipher.Unprotect(second!, KeyId));
    }

    [Fact]
    public void Unprotect_KrivKeyId_VracaNull()
    {
        var cipher = Working();
        var sealedBox = cipher.Protect("token");

        // Rotacija ključa: stari zapisi nose stari keyId.
        Assert.Null(cipher.Unprotect(sealedBox!, "k0"));
        Assert.Null(cipher.Unprotect(sealedBox!, null));
    }

    [Fact]
    public void Unprotect_SifratDrugogKljuca_VracaNull()
    {
        // Isti keyId, drugi ključ: prolazi provjeru keyId-a i tek GCM tag
        // otkriva da ključ nije pravi. Mora biti null, ne iznimka — rotacija
        // ključa bez micanja keyId-a ne smije srušiti popis.
        var first = Make(KeyId, FreshKeyB64());
        var second = Make(KeyId, FreshKeyB64());
        var sealedBox = first.Protect("token");

        Assert.Null(second.Unprotect(sealedBox!, KeyId));
    }

    [Fact]
    public void BezKljuca_ProtectVracaNull_NeBaca()
    {
        var cipher = Make(null, null);
        Assert.False(cipher.IsConfigured);
        Assert.Equal(string.Empty, cipher.KeyId);
        Assert.Null(cipher.Protect("token"));
    }

    [Theory]
    [InlineData("kratko")]   // nije base64 duljine ključa
    [InlineData("AAAA")]     // ispravan base64, ali 3 bajta
    public void KrivKljuc_SeTretiraKaoNepostavljen(string badKey)
    {
        var cipher = Make(KeyId, badKey);
        Assert.False(cipher.IsConfigured);
        Assert.Null(cipher.Protect("token"));
    }

    [Fact]
    public void OsteceniSifrat_VracaNull_NeBaca()
    {
        var cipher = Working();
        var sealedBox = cipher.Protect("token-od-43-znakova-aaaaaaaaaaaaaaaaaaaa")!;
        var tampered = sealedBox[..^2] + (sealedBox[^2] == 'A' ? "B" : "A");

        Assert.Null(cipher.Unprotect(tampered, KeyId));
    }

    [Fact]
    public void Sifrat_NijePlaintextNiNjegovBase64()
    {
        // Prihvatni kriterij iz plana: u bazi ne smije stajati ništa iz čega se
        // token vidi bez ključa.
        var cipher = Working();
        var token = "fdSoThH_NaP1o-aezhuHvh0ldKnKcEAEvvUmIzTv2Eo";

        var sealedBox = cipher.Protect(token)!;

        Assert.DoesNotContain(token, sealedBox);
        Assert.DoesNotContain(
            Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(token)),
            sealedBox);
    }
}
