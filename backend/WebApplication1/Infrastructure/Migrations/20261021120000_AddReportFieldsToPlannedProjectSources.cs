using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <summary>
    /// `PlannedProjectSources.ReportRadiusMeters` i `ReportCitation` — faza D
    /// (planirani zahvati u izvještaju, samo informativno; ocjenu ne mijenja).
    ///
    /// Pravilo 7 (stupac = migracija + snapshot): `IF NOT EXISTS`, da baza na
    /// kojoj je ručna skripta (backend/Commands/add-plannedproject-source-report-fields.sql)
    /// već pokrenuta ne padne. Zadani radijus 1000 m; navod NULL = `Name`.
    ///
    /// Zagrebački navodi izvora („Kapitalna ulaganja Grada Zagreba 2024.") NISU
    /// ovdje: to je tekst za jednu instalaciju, a migracija se pokreće i na bazi
    /// drugog grada. Postavlja ih samo ručna skripta, uz komentar.
    /// Pokreni ručno — aplikacija se NE migrira sama.
    /// </summary>
    public partial class AddReportFieldsToPlannedProjectSources : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" " +
                "ADD COLUMN IF NOT EXISTS \"ReportRadiusMeters\" integer NOT NULL DEFAULT 1000;");
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" " +
                "ADD COLUMN IF NOT EXISTS \"ReportCitation\" text;");
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" " +
                "DROP CONSTRAINT IF EXISTS \"CK_PlannedProjectSources_ReportRadiusMeters\";");
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" " +
                "ADD CONSTRAINT \"CK_PlannedProjectSources_ReportRadiusMeters\" " +
                "CHECK (\"ReportRadiusMeters\" BETWEEN 50 AND 5000);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" " +
                "DROP CONSTRAINT IF EXISTS \"CK_PlannedProjectSources_ReportRadiusMeters\";");
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" DROP COLUMN IF EXISTS \"ReportCitation\";");
            migrationBuilder.Sql(
                "ALTER TABLE \"PlannedProjectSources\" DROP COLUMN IF EXISTS \"ReportRadiusMeters\";");
        }
    }
}
