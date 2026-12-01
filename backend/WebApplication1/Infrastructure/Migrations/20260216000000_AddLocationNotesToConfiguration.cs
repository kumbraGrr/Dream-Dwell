using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    public partial class AddLocationNotesToConfiguration : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "NoteWhenContainsLocation",
                table: "Configuration",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "NoteWhenNotContainsLocation",
                table: "Configuration",
                type: "text",
                nullable: true);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "NoteWhenContainsLocation",
                table: "Configuration");

            migrationBuilder.DropColumn(
                name: "NoteWhenNotContainsLocation",
                table: "Configuration");
        }
    }
}
