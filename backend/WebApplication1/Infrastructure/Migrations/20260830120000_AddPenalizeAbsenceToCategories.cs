using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <summary>
    /// `Categories.PenalizeAbsence` — vidi `PLAN-ocjena-odsutnih-kategorija.md`.
    ///
    /// ZAŠTO POSTOJI OVA DATOTEKA, IAKO POSTOJI I RUČNA SKRIPTA
    /// ───────────────────────────────────────────────────────
    /// Svojstvo je dodano na model bez migracije; postojala je samo ručna
    /// `backend/Commands/add-category-penalize-absence.sql`. EF stupac ipak
    /// upisuje u SVAKI `SELECT` nad `Categories`, pa je u okolini u kojoj
    /// skripta nije pokrenuta cijelo čitanje kategorija padalo s
    /// `42703 column c.PenalizeAbsence does not exist` — a s njim i lijepa
    /// imena, ocjene i popis sadržaja („nije pronađeno nijedno stajalište").
    ///
    /// Ručna skripta popravlja jednu bazu. Migracija popravlja svaku sljedeću.
    /// `IF NOT EXISTS` u skripti znači da je bezopasno ako je već pokrenuta;
    /// ova migracija zato koristi isti oblik, da baza koja je već popravljena
    /// ne padne na drugom prolazu.
    /// </summary>
    public partial class AddPenalizeAbsenceToCategories : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Namjerno sirovi SQL umjesto `AddColumn`: baze na kojima je već
            // pokrenuta ručna skripta inače padnu s „column already exists".
            migrationBuilder.Sql(
                "ALTER TABLE \"Categories\" " +
                "ADD COLUMN IF NOT EXISTS \"PenalizeAbsence\" boolean NOT NULL DEFAULT FALSE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE \"Categories\" DROP COLUMN IF EXISTS \"PenalizeAbsence\";");
        }
    }
}
