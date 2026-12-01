using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;
using NetTopologySuite.Geometries;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable
#pragma warning disable CS8981

namespace Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class test : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:postgis", ",,");

            migrationBuilder.CreateTable(
                name: "AdministrativeBorders",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    geom = table.Column<Polygon>(type: "geometry(Polygon,3765)", nullable: false),
                    id = table.Column<string>(type: "character varying", nullable: true),
                    admin_level = table.Column<string>(type: "character varying", nullable: true),
                    boundary = table.Column<string>(type: "character varying", nullable: true),
                    name = table.Column<string>(type: "character varying", nullable: true),
                    namede = table.Column<string>(name: "name:de", type: "character varying", nullable: true),
                    population = table.Column<string>(type: "character varying", nullable: true),
                    populationdate = table.Column<string>(name: "population:date", type: "character varying", nullable: true),
                    populationsource = table.Column<string>(name: "population:source", type: "character varying", nullable: true),
                    postal_code = table.Column<string>(type: "character varying", nullable: true),
                    short_name = table.Column<string>(type: "character varying", nullable: true),
                    source = table.Column<string>(type: "character varying", nullable: true),
                    sourcepopulation = table.Column<string>(name: "source:population", type: "character varying", nullable: true),
                    type = table.Column<string>(type: "character varying", nullable: true),
                    wikidata = table.Column<string>(type: "character varying", nullable: true),
                    wikipedia = table.Column<string>(type: "character varying", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("AdministrativeBorders_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Boundary_domestic_animals_allowed",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('granice_dopustenog_drzanja_domacih_zivotinja_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    layer = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(76)", maxLength: 76, nullable: true),
                    izvor = table.Column<string>(type: "character varying(76)", maxLength: 76, nullable: true),
                    izradio = table.Column<string>(type: "character varying(76)", maxLength: 76, nullable: true),
                    shape_leng = table.Column<double>(type: "double precision", nullable: true),
                    shape_area = table.Column<double>(type: "double precision", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("granice_dopustenog_drzanja_domacih_zivotinja_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Buildings",
                columns: table => new
                {
                    id_1 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Building_rpj_id_1_seq\"'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: false),
                    id_0 = table.Column<int>(type: "integer", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    type = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Building_rpj_pkey", x => x.id_1);
                });

            migrationBuilder.CreateTable(
                name: "Bus_station_zet",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"ChurchesPoly_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv_staj = table.Column<string>(type: "character varying(95)", maxLength: 95, nullable: true),
                    linije = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    opis = table.Column<string>(type: "character varying(51)", maxLength: 51, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Bus_station_zet_pkey", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "Churches_point",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Churches_rprj_id_0_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Churches_rprj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Churches_polygon",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"ChurchesPoly_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("ChurchesPoly_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "City_market",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('gradska_trznica_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(43)", maxLength: 43, nullable: true),
                    adresa = table.Column<string>(type: "character varying(27)", maxLength: 27, nullable: true),
                    telefon = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(19)", maxLength: 19, nullable: true),
                    web = table.Column<string>(type: "character varying(46)", maxLength: 46, nullable: true),
                    radno_vrij = table.Column<string>(type: "character varying(44)", maxLength: 44, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(49)", maxLength: 49, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("gradska_trznica_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Configuration",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    TableName = table.Column<string>(type: "text", nullable: false),
                    ColumnNames = table.Column<string>(type: "text", nullable: false),
                    ColumnDisplayNames = table.Column<List<string>>(type: "text[]", nullable: false),
                    GeomType = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Configuration", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Culture",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('kultura_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(98)", maxLength: 98, nullable: true),
                    adresa = table.Column<string>(type: "character varying(47)", maxLength: 47, nullable: true),
                    telefon = table.Column<string>(type: "character varying(107)", maxLength: 107, nullable: true),
                    fax = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(43)", maxLength: 43, nullable: true),
                    web = table.Column<string>(type: "character varying(115)", maxLength: 115, nullable: true),
                    radno_vrij = table.Column<string>(type: "character varying(250)", maxLength: 250, nullable: true),
                    osnivac = table.Column<string>(type: "character varying(57)", maxLength: 57, nullable: true),
                    energetski = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    ustanove = table.Column<string>(type: "character varying(41)", maxLength: 41, nullable: false),
                    entity_type = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("kultura_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Electric_chargers",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('elektricne_punionice_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid_1 = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    adresa = table.Column<string>(type: "character varying(39)", maxLength: 39, nullable: true),
                    broj_uticn = table.Column<int>(type: "integer", nullable: true),
                    tip_uticni = table.Column<string>(type: "character varying(6)", maxLength: 6, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("elektricne_punionice_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "ElementarySchool",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('osnovna_skola_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(68)", maxLength: 68, nullable: true),
                    adresa = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    telefon = table.Column<string>(type: "character varying(38)", maxLength: 38, nullable: true),
                    fax = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(54)", maxLength: 54, nullable: true),
                    web = table.Column<string>(type: "character varying(57)", maxLength: 57, nullable: true),
                    maticna_po = table.Column<string>(type: "character varying(9)", maxLength: 9, nullable: true),
                    smjenski_r = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    produzeni_ = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    vrsta_odg_ = table.Column<string>(type: "character varying(39)", maxLength: 39, nullable: true),
                    vrsta_obr_ = table.Column<string>(type: "character varying(14)", maxLength: 14, nullable: true),
                    tip_obr_pr = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(42)", maxLength: 42, nullable: true),
                    br_uc = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: true),
                    br_raz = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    god_izgrad = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    dogradnja_ = table.Column<string>(type: "character varying(21)", maxLength: 21, nullable: true),
                    kuhinja = table.Column<string>(type: "character varying(14)", maxLength: 14, nullable: true),
                    sport_dvor = table.Column<string>(type: "character varying(14)", maxLength: 14, nullable: true),
                    sport_tere = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    gradjevina = table.Column<string>(type: "character varying(22)", maxLength: 22, nullable: true),
                    oznaka = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: true),
                    strani_jez = table.Column<string>(type: "character varying(89)", maxLength: 89, nullable: true),
                    klasicni_j = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    encertifik = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    grad_cetvr = table.Column<string>(type: "character varying(25)", maxLength: 25, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("osnovna_skola_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "FireFighters",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    naziv = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    adresa = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    telefon = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    fax = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    email = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    web = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    izvor = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    izradio = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    grad_cetv = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("FireFighters_pkey", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "Gas_stations",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    NAZIV = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    ADRESA = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Gas_stations_pkey", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "High_school",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('srednja_skola_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(86)", maxLength: 86, nullable: true),
                    adresa = table.Column<string>(type: "character varying(42)", maxLength: 42, nullable: true),
                    telefon = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    fax = table.Column<string>(type: "character varying(11)", maxLength: 11, nullable: true),
                    email = table.Column<string>(type: "character varying(57)", maxLength: 57, nullable: true),
                    web = table.Column<string>(type: "character varying(57)", maxLength: 57, nullable: true),
                    vr_odg_us = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    vr_ob_pr = table.Column<string>(type: "character varying(14)", maxLength: 14, nullable: true),
                    tip_ob_pr = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    smjenski_r = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(42)", maxLength: 42, nullable: true),
                    broj_uceni = table.Column<int>(type: "integer", nullable: true),
                    god_izgrad = table.Column<string>(type: "character varying(13)", maxLength: 13, nullable: true),
                    sport_tere = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    sport_dvor = table.Column<string>(type: "character varying(15)", maxLength: 15, nullable: true),
                    gradevina = table.Column<string>(type: "character varying(25)", maxLength: 25, nullable: true),
                    strani_jez = table.Column<string>(type: "character varying(104)", maxLength: 104, nullable: true),
                    klasicni_j = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    encertifik = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: true),
                    grad_cetvr = table.Column<string>(type: "character varying(25)", maxLength: 25, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("srednja_skola_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Kindergarden",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('djeciji_vrtic_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(54)", maxLength: 54, nullable: true),
                    adresa = table.Column<string>(type: "character varying(55)", maxLength: 55, nullable: true),
                    grad_cetvr = table.Column<string>(type: "character varying(23)", maxLength: 23, nullable: true),
                    telefon = table.Column<string>(type: "character varying(39)", maxLength: 39, nullable: true),
                    fax = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(61)", maxLength: 61, nullable: true),
                    web = table.Column<string>(type: "character varying(97)", maxLength: 97, nullable: true),
                    vr_vrtica = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    tip_vrtica = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(42)", maxLength: 42, nullable: true),
                    gradjevina = table.Column<string>(type: "character varying(21)", maxLength: 21, nullable: true),
                    kuhinja = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    dvorana = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    vdi = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    strani_jez = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("djeciji_vrtic_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Medical_buildings",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"MedicalBuilding_id_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    OBJECTID = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(82)", maxLength: 82, nullable: true),
                    adresa = table.Column<string>(type: "character varying(31)", maxLength: 31, nullable: true),
                    telefon = table.Column<string>(type: "character varying(37)", maxLength: 37, nullable: true),
                    fax = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    web = table.Column<string>(type: "character varying(33)", maxLength: 33, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("MedicalBuilding_pkey", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "Medical_center",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('dom_zdravlja_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    domovi_zdr = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    domovi_z_1 = table.Column<string>(type: "character varying(43)", maxLength: 43, nullable: true),
                    domovi_z_2 = table.Column<string>(type: "character varying(27)", maxLength: 27, nullable: true),
                    domovi_z_3 = table.Column<string>(type: "character varying(27)", maxLength: 27, nullable: true),
                    domovi_z_4 = table.Column<string>(type: "character varying(81)", maxLength: 81, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("dom_zdravlja_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Parking",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Parking_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Parking_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Pharmacies",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('ljekarne_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(65)", maxLength: 65, nullable: true),
                    adresa = table.Column<string>(type: "character varying(46)", maxLength: 46, nullable: true),
                    telefon = table.Column<string>(type: "character varying(26)", maxLength: 26, nullable: true),
                    email = table.Column<string>(type: "character varying(37)", maxLength: 37, nullable: true),
                    web = table.Column<string>(type: "character varying(49)", maxLength: 49, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(81)", maxLength: 81, nullable: true),
                    izvor = table.Column<string>(type: "character varying(25)", maxLength: 25, nullable: true),
                    izradio = table.Column<string>(type: "character varying(76)", maxLength: 76, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("ljekarne_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "POI_point",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"POI_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("POI_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "POI_polygon",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"PoisPolygo_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PoisPolygo_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Public_garage",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('javne_garaze_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(23)", maxLength: 23, nullable: true),
                    adresa = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    telefon = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    kapacitet = table.Column<int>(type: "integer", nullable: true),
                    invalidska = table.Column<int>(type: "integer", nullable: true),
                    punionica_ = table.Column<int>(type: "integer", nullable: true),
                    mj_za_hibr = table.Column<int>(type: "integer", nullable: true),
                    parkiralis = table.Column<int>(type: "integer", nullable: true),
                    obiteljska = table.Column<int>(type: "integer", nullable: true),
                    br_etaza = table.Column<int>(type: "integer", nullable: true),
                    uk_povr_m2 = table.Column<int>(type: "integer", nullable: true),
                    preuzete_g = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: true),
                    korisnici = table.Column<string>(type: "character varying(34)", maxLength: 34, nullable: true),
                    vlasnistvo = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    nadlezan = table.Column<string>(type: "character varying(95)", maxLength: 95, nullable: true),
                    izvor = table.Column<string>(type: "character varying(54)", maxLength: 54, nullable: true),
                    izradio = table.Column<string>(type: "character varying(54)", maxLength: 54, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("javne_garaze_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Public_sport_fields",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('javna_sportska_igralista_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    rb = table.Column<int>(type: "integer", nullable: true),
                    gradska_ce = table.Column<string>(type: "character varying(22)", maxLength: 22, nullable: true),
                    mjesni_odb = table.Column<string>(type: "character varying(29)", maxLength: 29, nullable: true),
                    lokacija = table.Column<string>(type: "character varying(84)", maxLength: 84, nullable: true),
                    vrsta_obje = table.Column<string>(type: "character varying(74)", maxLength: 74, nullable: true),
                    izvor = table.Column<string>(type: "character varying(108)", maxLength: 108, nullable: true),
                    izradio = table.Column<string>(type: "character varying(76)", maxLength: 76, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("javna_sportska_igralista_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Railway",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Railway_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<MultiLineString>(type: "geometry(MultiLineString,3765)", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    layer = table.Column<long>(type: "bigint", nullable: true),
                    bridge = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true),
                    tunnel = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Railway_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Railway_stations",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('zeljeznicka_stajalista_rpj_id_0_seq'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(23)", maxLength: 23, nullable: true),
                    sifra = table.Column<double>(type: "double precision", nullable: true),
                    stacionaza = table.Column<string>(type: "character varying(7)", maxLength: 7, nullable: true),
                    opis = table.Column<string>(type: "character varying(18)", maxLength: 18, nullable: true),
                    vrsta = table.Column<string>(type: "character varying(25)", maxLength: 25, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("zeljeznicka_stajalista_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Roads",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"RoadCutZagreb_rpj_id_seq\"'::regclass)"),
                    geom = table.Column<MultiLineString>(type: "geometry(MultiLineString,3765)", nullable: true),
                    fid = table.Column<long>(type: "bigint", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    @ref = table.Column<string>(name: "ref", type: "character varying(20)", maxLength: 20, nullable: true),
                    oneway = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true),
                    maxspeed = table.Column<int>(type: "integer", nullable: true),
                    layer = table.Column<long>(type: "bigint", nullable: true),
                    bridge = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true),
                    tunnel = table.Column<string>(type: "character varying(1)", maxLength: 1, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("RoadCutZagreb_rpj_pkey", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "Sport_buildings",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Sportski_objekt_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv = table.Column<string>(type: "character varying(49)", maxLength: 49, nullable: true),
                    adresa = table.Column<string>(type: "character varying(45)", maxLength: 45, nullable: true),
                    telefon = table.Column<string>(type: "character varying(38)", maxLength: 38, nullable: true),
                    fax = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    email = table.Column<string>(type: "character varying(98)", maxLength: 98, nullable: true),
                    web = table.Column<string>(type: "character varying(57)", maxLength: 57, nullable: true),
                    kategorija = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    upravljac = table.Column<string>(type: "character varying(61)", maxLength: 61, nullable: true),
                    sportovi = table.Column<string>(type: "character varying(221)", maxLength: 221, nullable: true),
                    objekt = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    opremljeno = table.Column<string>(type: "character varying(85)", maxLength: 85, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Sportski_objekt_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Tram_stops",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"tramvajska_stajalista_ZET_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<Point>(type: "geometry(Point,3765)", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: true),
                    objectid = table.Column<int>(type: "integer", nullable: true),
                    naziv_staj = table.Column<string>(type: "character varying(34)", maxLength: 34, nullable: true),
                    linije = table.Column<string>(type: "character varying(27)", maxLength: 27, nullable: true),
                    opis = table.Column<string>(type: "character varying(58)", maxLength: 58, nullable: true),
                    napomena = table.Column<string>(type: "character varying(113)", maxLength: 113, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("tramvajska_stajalista_ZET_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Waterways",
                columns: table => new
                {
                    id_0 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Waterways_rpj_id_0_seq\"'::regclass)"),
                    geom = table.Column<MultiLineString>(type: "geometry(MultiLineString,3765)", nullable: true),
                    id = table.Column<int>(type: "integer", nullable: true),
                    osm_id = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    code = table.Column<int>(type: "integer", nullable: true),
                    fclass = table.Column<string>(type: "character varying(28)", maxLength: 28, nullable: true),
                    width = table.Column<int>(type: "integer", nullable: true),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Waterways_rpj_pkey", x => x.id_0);
                });

            migrationBuilder.CreateTable(
                name: "Zagreb_boundary",
                columns: table => new
                {
                    id_1 = table.Column<int>(type: "integer", nullable: false, defaultValueSql: "nextval('\"Zagreb_rpj_id_1_seq\"'::regclass)"),
                    geom = table.Column<MultiPolygon>(type: "geometry(MultiPolygon,3765)", nullable: true),
                    id_0 = table.Column<int>(type: "integer", nullable: true),
                    id = table.Column<long>(type: "bigint", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("Zagreb_rpj_pkey", x => x.id_1);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AdministrativeBorders");

            migrationBuilder.DropTable(
                name: "Boundary_domestic_animals_allowed");

            migrationBuilder.DropTable(
                name: "Buildings");

            migrationBuilder.DropTable(
                name: "Bus_station_zet");

            migrationBuilder.DropTable(
                name: "Churches_point");

            migrationBuilder.DropTable(
                name: "Churches_polygon");

            migrationBuilder.DropTable(
                name: "City_market");

            migrationBuilder.DropTable(
                name: "Configuration");

            migrationBuilder.DropTable(
                name: "Culture");

            migrationBuilder.DropTable(
                name: "Electric_chargers");

            migrationBuilder.DropTable(
                name: "ElementarySchool");

            migrationBuilder.DropTable(
                name: "FireFighters");

            migrationBuilder.DropTable(
                name: "Gas_stations");

            migrationBuilder.DropTable(
                name: "High_school");

            migrationBuilder.DropTable(
                name: "Kindergarden");

            migrationBuilder.DropTable(
                name: "Medical_buildings");

            migrationBuilder.DropTable(
                name: "Medical_center");

            migrationBuilder.DropTable(
                name: "Parking");

            migrationBuilder.DropTable(
                name: "Pharmacies");

            migrationBuilder.DropTable(
                name: "POI_point");

            migrationBuilder.DropTable(
                name: "POI_polygon");

            migrationBuilder.DropTable(
                name: "Public_garage");

            migrationBuilder.DropTable(
                name: "Public_sport_fields");

            migrationBuilder.DropTable(
                name: "Railway");

            migrationBuilder.DropTable(
                name: "Railway_stations");

            migrationBuilder.DropTable(
                name: "Roads");

            migrationBuilder.DropTable(
                name: "Sport_buildings");

            migrationBuilder.DropTable(
                name: "Tram_stops");

            migrationBuilder.DropTable(
                name: "Waterways");

            migrationBuilder.DropTable(
                name: "Zagreb_boundary");
        }
    }
}
