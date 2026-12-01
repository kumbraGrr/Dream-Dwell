using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddDescriptionAndNameFieldsToIconsAndCategories : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Add Description column to Categories table
            migrationBuilder.AddColumn<string>(
                name: "Description",
                table: "Categories",
                type: "text",
                nullable: true);

            // Add Name column to Icons table
            migrationBuilder.AddColumn<string>(
                name: "Name",
                table: "Icons",
                type: "text",
                nullable: false,
                defaultValue: "");

            // Add Description column to Icons table
            migrationBuilder.AddColumn<string>(
                name: "Description",
                table: "Icons",
                type: "text",
                nullable: true);

            // Rename Base64 column to Image in Icons table
            migrationBuilder.RenameColumn(
                name: "Base64",
                table: "Icons",
                newName: "Image");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Remove Description column from Categories table
            migrationBuilder.DropColumn(
                name: "Description",
                table: "Categories");

            // Remove Name column from Icons table
            migrationBuilder.DropColumn(
                name: "Name",
                table: "Icons");

            // Remove Description column from Icons table
            migrationBuilder.DropColumn(
                name: "Description",
                table: "Icons");

            // Rename Image column back to Base64 in Icons table
            migrationBuilder.RenameColumn(
                name: "Image",
                table: "Icons",
                newName: "Base64");
        }
    }
}
