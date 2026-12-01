using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <summary>
    /// Analitika pretraga na kupčevim linkovima (zadatak B,
    /// „tko je preko kojeg linka što tražio").
    ///
    /// TRI STUPCA:
    ///  • RawQuery — doslovno upisano, prije geokodiranja („ilica 5 zg");
    ///  • Outcome — ok / not_found / invalid; tekst, ne bool, jer se treća
    ///    vrijednost uvijek pojavi, a bool se tada ne da proširiti bez migracije;
    ///  • Charged — je li pokušaj potrošio analizu; bez njega su „iskoristio 40"
    ///    i „40 puta pokušao" isti zapis.
    ///
    /// Postojeći retci: do sada su se zapisivale SAMO uspješne analize, pa su
    /// zadane vrijednosti (Outcome='ok', Charged=true) za njih točne — a
    /// RawQuery ostaje NULL: za povijest ne znamo što je bilo upisano i ne
    /// izmišljamo („prazno ≠ nepoznuto").
    ///
    /// DJELOMIČNI UNIQUE INDEKS: neuspjeli pokušaji nose AnalysisId = Guid.Empty
    /// (nema propusnice — analiza nije počela), a indeks nad AnalysisId je
    /// unique. Bez izuzimanja praznog GUID-a drugi neuspjeli pokušaj ruši zapis
    /// s duplikatom. Jedinstvenost PRAVIH propusnica ostaje.
    ///
    /// Pravilo 7 (stupac = migracija + snapshot): `IF NOT EXISTS` u cijelosti,
    /// da baza na kojoj je ručna skripta već pokrenuta ne padne. Pokreni je
    /// ručno — aplikacija se NE migrira sama.
    /// </summary>
    public partial class AddAnalyticsColumnsToCustomerAnalysisLog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" " +
                "ADD COLUMN IF NOT EXISTS \"RawQuery\" text NULL;");

            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" " +
                "ADD COLUMN IF NOT EXISTS \"Outcome\" text NOT NULL DEFAULT 'ok';");

            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" " +
                "ADD COLUMN IF NOT EXISTS \"Charged\" boolean NOT NULL DEFAULT TRUE;");

            // Unique na AnalysisId ostaje, ali VIŠE NE vrijedi za prazni GUID
            // (redovi „pokušaj bez propusnice"). Vidi napomenu u razredu.
            migrationBuilder.Sql(
                "DROP INDEX IF EXISTS \"IX_CustomerAnalysisLog_AnalysisId\";");

            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_CustomerAnalysisLog_AnalysisId\" " +
                "ON \"CustomerAnalysisLog\" (\"AnalysisId\") " +
                "WHERE \"AnalysisId\" <> '00000000-0000-0000-0000-000000000000';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "DROP INDEX IF EXISTS \"IX_CustomerAnalysisLog_AnalysisId\";");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_CustomerAnalysisLog_AnalysisId\" " +
                "ON \"CustomerAnalysisLog\" (\"AnalysisId\");");
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" DROP COLUMN IF EXISTS \"Charged\";");
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" DROP COLUMN IF EXISTS \"Outcome\";");
            migrationBuilder.Sql(
                "ALTER TABLE \"CustomerAnalysisLog\" DROP COLUMN IF EXISTS \"RawQuery\";");
        }
    }
}
