namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Pristupni token za kupčevu stranicu (<c>/analiza</c>).
///
/// Kupac nema račun — token JE vjerodajnica. Zato dva pravila koja se ne smiju
/// izgubiti pri izmjeni:
///
/// 1. <see cref="TokenHash"/> je SHA-256 sažetak, nikad plaintext. Dump baze ne
///    smije nikome dati upotrebljiv link. Plaintext postoji točno jednom — u
///    odgovoru na izdavanje.
/// 2. <see cref="SectionOverride"/> smije samo SUZITI globalnu konfiguraciju
///    sekcija, nikad je proširiti. Presjek, ne unija — inače token zaobilazi
///    ono što je operater postavio u Manageru.
/// </summary>
public class CustomerAccessToken
{
    public Guid Id { get; set; }

    /// <summary>
    /// SHA-256 sažetak tokena, hex, 64 znaka. Po njemu se token PROVJERAVA
    /// (jedinstveni indeks, brzo) — i dalje jedini oblik koji servira provjeru.
    /// </summary>
    public string TokenHash { get; set; } = string.Empty;

    /// <summary>
    /// Reverzibilni AES-GCM šifrat tokena (base64: nonce 12 || cipher || tag 16),
    /// da admin može ponovno vidjeti link. Ključ nije u bazi — bez njega je
    /// šifrat bezvrijedan, pa dump baze i dalje ne daje radne linkove.
    /// NULL = token izdan prije šifriranja ili bez konfiguriranog ključa; URL
    /// mu se ne može prikazati, ali sve ostalo radi.
    /// </summary>
    public string? TokenCipher { get; set; }

    /// <summary>
    /// Identifikator ključa kojim je <see cref="TokenCipher"/> šifriran
    /// (npr. „k1") — rotacija ključa ne znači gubitak svih linkova, samo
    /// onih sa starim ključem.
    /// </summary>
    public string? TokenCipherKeyId { get; set; }

    /// <summary>Za koga je izdan — „Agencija X, ponuda 2026-03".</summary>
    public string Label { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Interni korisnik koji je izdao token (iz JWT-a).</summary>
    public string? CreatedBy { get; set; }

    /// <summary>NULL = bez isteka.</summary>
    public DateTime? ExpiresAt { get; set; }

    /// <summary>
    /// NULL = bez ograničenja. Zadana vrijednost pri izdavanju dolazi iz
    /// konfiguracije (<c>Customer:DefaultMaxAnalyses</c>), ne iz koda.
    /// </summary>
    public int? MaxAnalyses { get; set; }

    public int UsedAnalyses { get; set; }

    public bool IsRevoked { get; set; }

    /// <summary>
    /// Suženje globalne konfiguracije sekcija: <c>{"market_prices": false}</c>.
    /// Ključ kojeg nema = vrijedi globalna postavka. <c>true</c> ovdje NE otvara
    /// sekciju koja je globalno ugašena — vidi <c>ICustomerSectionGate</c>.
    /// </summary>
    public Dictionary<string, bool>? SectionOverride { get; set; }

    /// <summary>
    /// Smije li kupac izvesti PDF. Pravo po kupcu, ne globalna postavka.
    /// Ispis mora proći kroz istu bravu kao ekran — inače je to rupa kroz koju
    /// izlazi sve što je sakriveno.
    /// </summary>
    public bool AllowPdfExport { get; set; }

    /// <summary>
    /// Prikazuje li se kupcu obavijest da gleda beta verziju. Pravo po linku,
    /// kao <see cref="AllowPdfExport"/>: rani korisnici koji isprobavaju alat
    /// je vide, kupci koji plaćaju ne.
    ///
    /// Tekst NIJE ovdje nego u konfiguraciji (<c>Customer:BetaNoticeText</c>):
    /// formulacija se mijenja bez migracije, a drugo tržište ima drugu.
    /// </summary>
    public bool ShowBetaNotice { get; set; }

    public DateTime? LastUsedAt { get; set; }

    public string? Notes { get; set; }

    /// <summary>
    /// Je li token upotrebljiv sada. Kvota se provjerava odvojeno, pri pokretanju
    /// analize — ovdje su samo razlozi zbog kojih token uopće ne vrijedi.
    /// </summary>
    public bool IsUsable(DateTime utcNow) =>
        !IsRevoked && (ExpiresAt == null || ExpiresAt > utcNow);

    /// <summary>Je li kvota potrošena. NULL kvota = neograničeno.</summary>
    public bool IsQuotaExhausted() =>
        MaxAnalyses != null && UsedAnalyses >= MaxAnalyses.Value;
}
