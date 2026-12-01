using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <summary>
    /// Obavijest „beta verzija" po pristupnom linku.
    ///
    /// Pravo LINKA, kao AllowPdfExport: rani korisnici koji isprobavaju alat
    /// vide ogradu, kupci koji plaćaju ne. Tekst nije u bazi nego u
    /// konfiguraciji (Customer:BetaNoticeText) — formulacija se mijenja bez
    /// migracije.
    ///
    /// Postojeći linkovi dobivaju FALSE: ograda koju nitko nije uključio ne
    /// smije se pojaviti sama.
    ///
    /// Pravilo 7 (stupac = migracija + snapshot): `IF NOT EXISTS`, da baza na
    /// kojoj je ručna skripta (backend/Commands/add-customer-token-beta-notice.sql)
    /// već pokrenuta ne padne. Snapshot je uz ovo dobio CIJELI blok
    /// CustomerAccessToken, kojeg dotad nije bilo — isti slučaj kao
    /// CustomerAnalysisLogEntry 30. 8. Pokreni ručno — aplikacija se NE migrira sama.
    /// </summary>
    public partial class AddShowBetaNoticeToCustomerAccessTokens : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAccessTokens\" " +
                "ADD COLUMN IF NOT EXISTS \"ShowBetaNotice\" boolean NOT NULL DEFAULT FALSE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAccessTokens\" DROP COLUMN IF EXISTS \"ShowBetaNotice\";");
        }
    }
}
