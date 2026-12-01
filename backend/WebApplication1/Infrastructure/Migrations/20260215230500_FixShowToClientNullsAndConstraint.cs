using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class FixShowToClientNullsAndConstraint : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
                UPDATE ""Configuration""
                SET ""ShowToClient"" = true
                WHERE ""ShowToClient"" IS NULL;
            ");

            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""ShowToClient"" SET DEFAULT true;
            ");

            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""ShowToClient"" SET NOT NULL;
            ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""ShowToClient"" DROP NOT NULL;
            ");

            migrationBuilder.Sql(@"
                ALTER TABLE ""Configuration""
                ALTER COLUMN ""ShowToClient"" DROP DEFAULT;
            ");
        }
    }
}
