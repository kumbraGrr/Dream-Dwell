using Core.Infrastructure.Data.Models;
using DreamDwell.Services.Customer;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Kupčev token: upotrebljivost, kvota i sažimanje.
///
/// Ovo su pravila po kojima se dijeli pristup plaćenom proizvodu. Kad se
/// pokvare, ne padne ništa glasno — netko samo dobije više nego što je platio,
/// ili manje pa se žali.
/// </summary>
public class CustomerAccessTokenTests
{
    private static readonly DateTime Now = new(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    private static CustomerAccessToken Token(
        bool revoked = false,
        DateTime? expires = null,
        int? max = null,
        int used = 0) => new()
        {
            Id = Guid.NewGuid(),
            TokenHash = "x",
            IsRevoked = revoked,
            ExpiresAt = expires,
            MaxAnalyses = max,
            UsedAnalyses = used,
        };

    [Fact]
    public void SvjezToken_JeUpotrebljiv()
    {
        Assert.True(Token().IsUsable(Now));
    }

    [Fact]
    public void PovuceniToken_NijeUpotrebljiv()
    {
        Assert.False(Token(revoked: true).IsUsable(Now));
    }

    [Fact]
    public void IstekliToken_NijeUpotrebljiv()
    {
        Assert.False(Token(expires: Now.AddSeconds(-1)).IsUsable(Now));
    }

    [Fact]
    public void TokenBezIsteka_JeUpotrebljiv()
    {
        Assert.True(Token(expires: null).IsUsable(Now));
    }

    // Granica se lako napiše kao > umjesto >=, čime token vrijedi još jedan dan
    // nakon isteka.
    [Fact]
    public void TokenKojiIsticeTocnoSada_NijeUpotrebljiv()
    {
        Assert.False(Token(expires: Now).IsUsable(Now));
    }

    [Fact]
    public void KvotaNull_ZnaciNeograniceno()
    {
        Assert.False(Token(max: null, used: 10_000).IsQuotaExhausted());
    }

    [Fact]
    public void KvotaJePotrosenaKadJeDosegnuta_NeTekKadJePremasena()
    {
        Assert.False(Token(max: 3, used: 2).IsQuotaExhausted());
        Assert.True(Token(max: 3, used: 3).IsQuotaExhausted());
        Assert.True(Token(max: 3, used: 4).IsQuotaExhausted());
    }

    // Kvota i upotrebljivost su NAMJERNO odvojene: kupac s potrošenom kvotom
    // mora se moći prijaviti da bi uopće vidio poruku o tome.
    [Fact]
    public void PotrosenaKvota_NeCiniTokenNeupotrebljivim()
    {
        var t = Token(max: 1, used: 1);
        Assert.True(t.IsUsable(Now));
        Assert.True(t.IsQuotaExhausted());
    }
}

/// <summary>Generiranje i sažimanje tokena.</summary>
public class CustomerTokenServiceTests
{
    [Fact]
    public void SazetakJeStabilan()
    {
        // Da nije, svaki restart bi onesposobio sve izdane linkove.
        Assert.Equal(
            CustomerTokenService.HashToken("abc"),
            CustomerTokenService.HashToken("abc"));
    }

    [Fact]
    public void SazetakJeSha256Hex()
    {
        var hash = CustomerTokenService.HashToken("abc");
        Assert.Equal(64, hash.Length);
        Assert.All(hash, c => Assert.True(char.IsDigit(c) || (c >= 'a' && c <= 'f')));
        // Poznata vrijednost SHA-256("abc") — hvata zamjenu algoritma.
        Assert.Equal(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            hash);
    }

    [Fact]
    public void RazliciteVrijednosti_RazlicitiSazeci()
    {
        Assert.NotEqual(
            CustomerTokenService.HashToken("abc"),
            CustomerTokenService.HashToken("abd"));
    }

    [Fact]
    public void PrazanToken_BacaUmjestoDaSazmePraznuVrijednost()
    {
        // Bez ovoga bi prazno zaglavlje dalo valjan sažetak, a redak s tim
        // sažetkom u bazi otvorio bi pristup svakome tko pošalje prazan token.
        Assert.Throws<ArgumentException>(() => CustomerTokenService.HashToken(""));
        Assert.Throws<ArgumentException>(() => CustomerTokenService.HashToken("   "));
    }

    [Fact]
    public void RazmaciOkoTokena_SeIgnoriraju()
    {
        // E-pošta i međuspremnik rado dodaju razmak; kupac ne smije zbog toga
        // dobiti „link nije važeći".
        Assert.Equal(
            CustomerTokenService.HashToken("abc"),
            CustomerTokenService.HashToken("  abc  "));
    }

    [Fact]
    public void GeneriraniTokeni_SuRazliciti_IBase64Url()
    {
        var a = CustomerTokenService.GenerateToken();
        var b = CustomerTokenService.GenerateToken();

        Assert.NotEqual(a, b);
        // 32 bajta u base64 bez punjenja = 43 znaka.
        Assert.Equal(43, a.Length);
        // Base64url: nema '+', '/' ni '=' — inače se lomi u URL-u.
        Assert.DoesNotContain('+', a);
        Assert.DoesNotContain('/', a);
        Assert.DoesNotContain('=', a);
    }
}
