using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ConfigurationModelPngCategory : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "PK_ConfigurationTyped",
                table: "ConfigurationTyped");

            migrationBuilder.DropColumn(
                name: "Category",
                table: "ConfigurationTyped");

            migrationBuilder.DropColumn(
                name: "Image",
                table: "ConfigurationTyped");

            migrationBuilder.RenameTable(
                name: "ConfigurationTyped",
                newName: "Configuration");

            migrationBuilder.AlterColumn<List<string>>(
                name: "TypeValues",
                table: "Configuration",
                type: "text[]",
                nullable: true,
                oldClrType: typeof(List<string>),
                oldType: "text[]");

            migrationBuilder.AddColumn<int>(
                name: "CategoryId",
                table: "Configuration",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "IconId",
                table: "Configuration",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddPrimaryKey(
                name: "PK_Configuration",
                table: "Configuration",
                column: "Id");

            migrationBuilder.CreateTable(
                name: "Categories",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Categories", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Icons",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Base64 = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Icons", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Configuration_CategoryId",
                table: "Configuration",
                column: "CategoryId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Configuration_IconId",
                table: "Configuration",
                column: "IconId");

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration",
                column: "CategoryId",
                principalTable: "Categories",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);

            migrationBuilder.AddForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration",
                column: "IconId",
                principalTable: "Icons",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Categories_CategoryId",
                table: "Configuration");

            migrationBuilder.DropForeignKey(
                name: "FK_Configuration_Icons_IconId",
                table: "Configuration");

            migrationBuilder.DropTable(
                name: "Categories");

            migrationBuilder.DropTable(
                name: "Icons");

            migrationBuilder.DropPrimaryKey(
                name: "PK_Configuration",
                table: "Configuration");

            migrationBuilder.DropIndex(
                name: "IX_Configuration_CategoryId",
                table: "Configuration");

            migrationBuilder.DropIndex(
                name: "IX_Configuration_IconId",
                table: "Configuration");

            migrationBuilder.DropColumn(
                name: "CategoryId",
                table: "Configuration");

            migrationBuilder.DropColumn(
                name: "IconId",
                table: "Configuration");

            migrationBuilder.RenameTable(
                name: "Configuration",
                newName: "ConfigurationTyped");

            migrationBuilder.AlterColumn<List<string>>(
                name: "TypeValues",
                table: "ConfigurationTyped",
                type: "text[]",
                nullable: false,
                oldClrType: typeof(List<string>),
                oldType: "text[]",
                oldNullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Category",
                table: "ConfigurationTyped",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "Image",
                table: "ConfigurationTyped",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddPrimaryKey(
                name: "PK_ConfigurationTyped",
                table: "ConfigurationTyped",
                column: "Id");
        }
    }
}
