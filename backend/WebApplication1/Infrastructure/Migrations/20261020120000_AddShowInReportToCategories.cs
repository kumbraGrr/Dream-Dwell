using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <summary>
    /// `Categories.ShowInReport` — prikazuje li se kategorija u izvještaju
    /// (4.1, najjače/slabije, prednosti/nedostaci). Ocjenu ne mijenja.
    ///
    /// Pravilo 7 (stupac = migracija + snapshot): `IF NOT EXISTS`, da baza na
    /// kojoj je ručna skripta (backend/Commands/add-category-show-in-report.sql)
    /// već pokrenuta ne padne. Zadano TRUE — nijedan postojeći izvještaj ne
    /// mijenja izgled dok operater ne ugasi kategoriju.
    ///
    /// Početne vrijednosti FALSE (smještaj, turizam, vjerski sadržaji, praonice,
    /// noćni život) NISU ovdje: to su zagrebački Id-evi, a migracija se pokreće
    /// i na bazi drugog grada. Postavlja ih samo ručna skripta, uz komentar.
    /// Pokreni ručno — aplikacija se NE migrira sama.
    /// </summary>
    public partial class AddShowInReportToCategories : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"Categories\" " +
                "ADD COLUMN IF NOT EXISTS \"ShowInReport\" boolean NOT NULL DEFAULT TRUE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"Categories\" DROP COLUMN IF EXISTS \"ShowInReport\";");
        }
    }
}
