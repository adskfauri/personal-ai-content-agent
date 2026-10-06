using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SocialAI.Worker.Data.Migrations
{
    /// <inheritdoc />
    public partial class DailyCurationFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CATEGORY",
                table: "CONTENT",
                type: "nvarchar(100)",
                maxLength: 100,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "CONTENT_TYPE",
                table: "CONTENT",
                type: "nvarchar(50)",
                maxLength: 50,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "DECISION",
                table: "CONTENT",
                type: "nvarchar(2000)",
                maxLength: 2000,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "LEARNING",
                table: "CONTENT",
                type: "nvarchar(2000)",
                maxLength: 2000,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "MARKETING_VALUE",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "NOVELTY",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "PRIVACY_RISK",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "PROBLEM",
                table: "CONTENT",
                type: "nvarchar(2000)",
                maxLength: 2000,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "SCHEDULED_AT",
                table: "CONTENT",
                type: "datetimeoffset",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "SEQUENCE",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "SHARE_VALUE",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "SOURCE_ACTIVITY_IDS",
                table: "CONTENT",
                type: "nvarchar(4000)",
                maxLength: 4000,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "SOURCE_REFERENCES",
                table: "CONTENT",
                type: "nvarchar(4000)",
                maxLength: 4000,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "TECHNICAL_VALUE",
                table: "CONTENT",
                type: "int",
                nullable: false,
                defaultValue: 0);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CATEGORY",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "CONTENT_TYPE",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "DECISION",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "LEARNING",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "MARKETING_VALUE",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "NOVELTY",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "PRIVACY_RISK",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "PROBLEM",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "SCHEDULED_AT",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "SEQUENCE",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "SHARE_VALUE",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "SOURCE_ACTIVITY_IDS",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "SOURCE_REFERENCES",
                table: "CONTENT");

            migrationBuilder.DropColumn(
                name: "TECHNICAL_VALUE",
                table: "CONTENT");
        }
    }
}
