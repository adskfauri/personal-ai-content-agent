using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SocialAI.Worker.Data.Migrations
{
    /// <inheritdoc />
    public partial class InitialCreate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ACTIVITY",
                columns: table => new
                {
                    ID = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    SOURCE = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    ACTIVITY_TYPE = table.Column<string>(type: "nvarchar(50)", maxLength: 50, nullable: false),
                    TITLE = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    CONTENT = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    SOURCE_ID = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    SOURCE_URL = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true),
                    ACTIVITY_DATE = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false),
                    PROCESSED_YN = table.Column<string>(type: "nvarchar(1)", maxLength: 1, nullable: false),
                    REG_DATE = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ACTIVITY", x => x.ID);
                });

            migrationBuilder.CreateTable(
                name: "CONTENT",
                columns: table => new
                {
                    ID = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    TOPIC = table.Column<string>(type: "nvarchar(300)", maxLength: 300, nullable: false),
                    SUMMARY = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: false),
                    THREADS_TEXT = table.Column<string>(type: "nvarchar(3000)", maxLength: 3000, nullable: false),
                    X_TEXT = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: false),
                    SCORE = table.Column<int>(type: "int", nullable: false),
                    STATUS = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    CONTENT_HASH = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    CREATED_AT = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CONTENT", x => x.ID);
                });

            migrationBuilder.CreateTable(
                name: "PUBLISH_LOG",
                columns: table => new
                {
                    ID = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    CONTENT_ID = table.Column<long>(type: "bigint", nullable: false),
                    PLATFORM = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    REMOTE_POST_ID = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    STATUS = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    HTTP_STATUS_CODE = table.Column<int>(type: "int", nullable: true),
                    ERROR_MESSAGE = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    RETRY_COUNT = table.Column<int>(type: "int", nullable: false),
                    PUBLISHED_AT = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: true),
                    REG_DATE = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PUBLISH_LOG", x => x.ID);
                    table.ForeignKey(
                        name: "FK_PUBLISH_LOG_CONTENT_CONTENT_ID",
                        column: x => x.CONTENT_ID,
                        principalTable: "CONTENT",
                        principalColumn: "ID",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ACTIVITY_PROCESSED_DATE",
                table: "ACTIVITY",
                columns: new[] { "PROCESSED_YN", "ACTIVITY_DATE" });

            migrationBuilder.CreateIndex(
                name: "UX_ACTIVITY_SOURCE_SOURCE_ID",
                table: "ACTIVITY",
                columns: new[] { "SOURCE", "SOURCE_ID" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_CONTENT_STATUS_CREATED_AT",
                table: "CONTENT",
                columns: new[] { "STATUS", "CREATED_AT" });

            migrationBuilder.CreateIndex(
                name: "UX_CONTENT_CONTENT_HASH",
                table: "CONTENT",
                column: "CONTENT_HASH",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PUBLISH_LOG_CONTENT_PLATFORM_STATUS",
                table: "PUBLISH_LOG",
                columns: new[] { "CONTENT_ID", "PLATFORM", "STATUS" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ACTIVITY");

            migrationBuilder.DropTable(
                name: "PUBLISH_LOG");

            migrationBuilder.DropTable(
                name: "CONTENT");
        }
    }
}
