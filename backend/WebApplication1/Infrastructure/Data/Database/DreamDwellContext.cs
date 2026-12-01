using Core.Infrastructure.Data.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

namespace Infrastructure.Data.Database;

public partial class DreamDwellContext : DbContext
{
    private readonly IConfiguration? _configuration;

    public DreamDwellContext()
    {
    }

    public DreamDwellContext(DbContextOptions<DreamDwellContext> options)
        : base(options)
    {
    }

    // Allow IConfiguration injection via DI to resolve connection string when needed
    public DreamDwellContext(DbContextOptions<DreamDwellContext> options, IConfiguration configuration)
        : base(options)
    {
        _configuration = configuration;
    }

    public virtual DbSet<AdministrativeBorder> AdministrativeBorders { get; set; }

    public virtual DbSet<Building> Buildings { get; set; }

    /// <summary>
    /// Visine građevina iz DGU snimanja. ODVOJENO od <see cref="Buildings"/> —
    /// razlog je u zaglavlju <see cref="BuildingHeight"/>.
    /// </summary>
    public virtual DbSet<BuildingHeight> BuildingHeights { get; set; }

    public virtual DbSet<Railway> Railways { get; set; }

    public virtual DbSet<Road> Roads { get; set; }

    public virtual DbSet<Waterway> Waterways { get; set; }

    public virtual DbSet<ZagrebBoundary> ZagrebBoundaries { get; set; }

    public virtual DbSet<ConfigurationModel> Configuration { get; set; }

    public virtual DbSet<Icons> Icons { get; set; }

    public virtual DbSet<Categories> Categories { get; set; }

    public virtual DbSet<MarketPrice> MarketPrices { get; set; }

    public virtual DbSet<SavedListingLink> SavedListingLinks { get; set; }

    public virtual DbSet<CenterProximityConfig> CenterProximityConfig { get; set; }

    public virtual DbSet<SharedReport> SharedReports { get; set; }

    /// <summary>Pristupni tokeni za kupčevu stranicu (/analiza).</summary>
    public virtual DbSet<CustomerAccessToken> CustomerAccessTokens { get; set; }

    /// <summary>Evidencija pokrenutih analiza; AnalysisId je ujedno propusnica.</summary>
    public virtual DbSet<CustomerAnalysisLogEntry> CustomerAnalysisLog { get; set; }

    // Planned-project scraper sources + candidate review queue. Kept separate
    // from scoring/report tables — TASK §0 forbids any score/report coupling.
    public virtual DbSet<PlannedProjectSource> PlannedProjectSources { get; set; }

    public virtual DbSet<PlannedProjectCandidate> PlannedProjectCandidates { get; set; }

    // Report section on/off overrides (see Core ReportSectionSetting).
    public virtual DbSet<ReportSectionSetting> ReportSectionSettings { get; set; }

    // Šifrarnik vrijednosti stupaca (VRSTA = 2 → čitljiv naziv).
    // Migracija: backend/Commands/create-column-value-labels.sql.
    public virtual DbSet<ColumnValueLabel> ColumnValueLabels { get; set; }

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        // Configure only if it wasn't configured in Program.cs (AddDbContext)
        if (!optionsBuilder.IsConfigured)
        {
            // Prefer DI-provided configuration if available
            var cs = _configuration?.GetConnectionString("DreamDwellDatabase");

            // Fallback to configuration name pattern so EF tools can resolve it
            if (string.IsNullOrWhiteSpace(cs))
            {
                cs = "Name=ConnectionStrings:DreamDwellDatabase";
            }

            // EnableDynamicJson mirrors Program.cs. This branch runs only when
            // the context is built outside the host (EF tooling, tests), but
            // without it those paths hit the same Npgsql failure on the
            // PlannedProjectSource jsonb dictionaries that the API hit — and
            // there the error is far harder to place.
            //
            // The "Name=..." form above is an EF indirection, not a connection
            // string; NpgsqlDataSourceBuilder cannot parse it. Only build a data
            // source when we hold a real connection string, otherwise hand the
            // string to EF and let it resolve the name as before.
            if (cs.StartsWith("Name=", StringComparison.OrdinalIgnoreCase))
            {
                optionsBuilder.UseNpgsql(cs, x => x.UseNetTopologySuite());
            }
            else
            {
                var ds = new NpgsqlDataSourceBuilder(cs);
                ds.UseNetTopologySuite();
                ds.EnableDynamicJson();
                optionsBuilder.UseNpgsql(ds.Build(), x => x.UseNetTopologySuite());
            }
        }
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasPostgresExtension("postgis");

        // Typed configuration
        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.ColumnNames)
            .HasColumnType("character varying[]");

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.ColumnDisplayNames)
            .HasColumnType("character varying[]");

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.OverridesGenericFclasses)
            .HasColumnType("text[]")
            .IsRequired(false);

        // Ensure TypeColumn is optional to avoid InvalidCastException when nulls exist
        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.TypeColumn)
            .IsRequired(false);

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.ShowToClient)
            .HasDefaultValue(true)
            .ValueGeneratedNever();

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.IncludeInTotals)
            .HasDefaultValue(true)
            .ValueGeneratedNever();

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.OnlyCountWhenContainsLocation)
            .HasDefaultValue(false);

        // Explicit mapping mirrors ShowToClient / IncludeInTotals above. Without
        // ValueGeneratedNever, in some EF + Npgsql combinations the boolean
        // column is treated as DB-generated and the materializer can fall back
        // to the CLR default (false) on read — which matches the bug where the
        // API returned isInformationOnly:false for every row even when the row
        // in DB had it set to true.
        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.IsInformationOnly)
            .HasColumnType("boolean")
            .HasDefaultValue(false)
            .ValueGeneratedNever();

        modelBuilder.Entity<ConfigurationModel>()
            .Property(e => e.AllowMultipleContaining)
            .HasColumnType("boolean")
            .HasDefaultValue(false)
            .ValueGeneratedNever();

        // Configure foreign key relationships
        modelBuilder.Entity<ConfigurationModel>()
            .HasOne(c => c.Icon)
            .WithMany(i => i.ConfigurationModels)
            .HasForeignKey(c => c.IconId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<ConfigurationModel>()
            .HasOne(c => c.Category)
            .WithOne()
            .HasForeignKey<ConfigurationModel>(c => c.CategoryId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.SetNull);

        base.OnModelCreating(modelBuilder);

        // Configure Categories entity - ensure Id is auto-generated
        // This must be after base.OnModelCreating to ensure it's not overridden
        modelBuilder.Entity<Categories>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
            entity.Property(e => e.SemanticTags)
                .HasColumnType("text[]")
                .IsRequired(false);
        });

        // Configure Icons entity - ensure Id is auto-generated
        modelBuilder.Entity<Icons>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
        });

        modelBuilder.Entity<AdministrativeBorder>(entity =>
        {
            entity.HasKey(e => e.Id0).HasName("AdministrativeBorders_pkey");

            entity.Property(e => e.Id0).HasColumnName("id_0");
            entity.Property(e => e.AdminLevel)
                .HasColumnType("character varying")
                .HasColumnName("admin_level");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(Polygon,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Boundary)
                .HasColumnType("character varying")
                .HasColumnName("boundary");
            entity.Property(e => e.Id)
                .HasColumnType("character varying")
                .HasColumnName("id");
            entity.Property(e => e.Name)
                .HasColumnType("character varying")
                .HasColumnName("name");
            entity.Property(e => e.NameDe)
                .HasColumnType("character varying")
                .HasColumnName("name:de");
            entity.Property(e => e.Population)
                .HasColumnType("character varying")
                .HasColumnName("population");
            entity.Property(e => e.PopulationDate)
                .HasColumnType("character varying")
                .HasColumnName("population:date");
            entity.Property(e => e.PopulationSource)
                .HasColumnType("character varying")
                .HasColumnName("population:source");
            entity.Property(e => e.PostalCode)
                .HasColumnType("character varying")
                .HasColumnName("postal_code");
            entity.Property(e => e.ShortName)
                .HasColumnType("character varying")
                .HasColumnName("short_name");
            entity.Property(e => e.Source)
                .HasColumnType("character varying")
                .HasColumnName("source");
            entity.Property(e => e.SourcePopulation)
                .HasColumnType("character varying")
                .HasColumnName("source:population");
            entity.Property(e => e.Type)
                .HasColumnType("character varying")
                .HasColumnName("type");
            entity.Property(e => e.Wikidata)
                .HasColumnType("character varying")
                .HasColumnName("wikidata");
            entity.Property(e => e.Wikipedia)
                .HasColumnType("character varying")
                .HasColumnName("wikipedia");
        });

        modelBuilder.Entity<Building>(entity =>
        {
            entity.HasKey(e => e.Id1).HasName("Building_rpj_pkey");

            entity.Property(e => e.Id1)
                .HasDefaultValueSql("nextval('\"Building_rpj_id_1_seq\"'::regclass)")
                .HasColumnName("id_1");
            entity.Property(e => e.Code).HasColumnName("code");
            entity.Property(e => e.Fclass)
                .HasMaxLength(28)
                .HasColumnName("fclass");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiPolygon,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.Id0).HasColumnName("id_0");
            entity.Property(e => e.Name)
                .HasMaxLength(100)
                .HasColumnName("name");
            entity.Property(e => e.OsmId)
                .HasMaxLength(12)
                .HasColumnName("osm_id");
            entity.Property(e => e.Type)
                .HasMaxLength(20)
                .HasColumnName("type");
        });

        // Tablica nastaje migracijom `backend/Commands/create-building-heights.sql`.
        // Naziv DbSet-a se poklapa s imenom tablice, pa ToTable ne treba.
        modelBuilder.Entity<BuildingHeight>(entity =>
        {
            entity.HasKey(e => e.Id);

            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.Objectid).HasColumnName("objectid");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiPolygon,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.ZMin).HasColumnName("z_min");
            entity.Property(e => e.ZMax).HasColumnName("z_max");
            entity.Property(e => e.ZDelta).HasColumnName("z_delta");
            entity.Property(e => e.SArea).HasColumnName("s_area");
            entity.Property(e => e.Volume).HasColumnName("volume");
            entity.Property(e => e.GodinaIzv).HasColumnName("godina_izv");
            entity.Property(e => e.Izvor).HasColumnName("izvor");
        });

        modelBuilder.Entity<Railway>(entity =>
        {
            entity.HasKey(e => e.Id0).HasName("Railway_rpj_pkey");

            entity.ToTable("Railway");

            entity.Property(e => e.Id0)
                .HasDefaultValueSql("nextval('\"Railway_rpj_id_0_seq\"'::regclass)")
                .HasColumnName("id_0");
            entity.Property(e => e.Bridge)
                .HasMaxLength(1)
                .HasColumnName("bridge");
            entity.Property(e => e.Code).HasColumnName("code");
            entity.Property(e => e.Fclass)
                .HasMaxLength(28)
                .HasColumnName("fclass");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiLineString,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.Layer).HasColumnName("layer");
            entity.Property(e => e.Name)
                .HasMaxLength(100)
                .HasColumnName("name");
            entity.Property(e => e.OsmId)
                .HasMaxLength(12)
                .HasColumnName("osm_id");
            entity.Property(e => e.Tunnel)
                .HasMaxLength(1)
                .HasColumnName("tunnel");
        });

        modelBuilder.Entity<Road>(entity =>
        {
            entity.HasKey(e => e.Id).HasName("RoadCutZagreb_rpj_pkey");

            entity.Property(e => e.Id)
                .HasDefaultValueSql("nextval('\"RoadCutZagreb_rpj_id_seq\"'::regclass)")
                .HasColumnName("id");
            entity.Property(e => e.Bridge)
                .HasMaxLength(1)
                .HasColumnName("bridge");
            entity.Property(e => e.Code).HasColumnName("code");
            entity.Property(e => e.Fclass)
                .HasMaxLength(28)
                .HasColumnName("fclass");
            entity.Property(e => e.Fid).HasColumnName("fid");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiLineString,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Layer).HasColumnName("layer");
            entity.Property(e => e.Maxspeed).HasColumnName("maxspeed");
            entity.Property(e => e.Name)
                .HasMaxLength(100)
                .HasColumnName("name");
            entity.Property(e => e.Oneway)
                .HasMaxLength(1)
                .HasColumnName("oneway");
            entity.Property(e => e.OsmId)
                .HasMaxLength(12)
                .HasColumnName("osm_id");
            entity.Property(e => e.Ref)
                .HasMaxLength(20)
                .HasColumnName("ref");
            entity.Property(e => e.Tunnel)
                .HasMaxLength(1)
                .HasColumnName("tunnel");
        });

        modelBuilder.Entity<Waterway>(entity =>
        {
            entity.HasKey(e => e.Id0).HasName("Waterways_rpj_pkey");

            entity.Property(e => e.Id0)
                .HasDefaultValueSql("nextval('\"Waterways_rpj_id_0_seq\"'::regclass)")
                .HasColumnName("id_0");
            entity.Property(e => e.Code).HasColumnName("code");
            entity.Property(e => e.Fclass)
                .HasMaxLength(28)
                .HasColumnName("fclass");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiLineString,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.Name)
                .HasMaxLength(100)
                .HasColumnName("name");
            entity.Property(e => e.OsmId)
                .HasMaxLength(12)
                .HasColumnName("osm_id");
            entity.Property(e => e.Width).HasColumnName("width");
        });

        modelBuilder.Entity<ZagrebBoundary>(entity =>
        {
            entity.HasKey(e => e.Id1).HasName("Zagreb_rpj_pkey");

            entity.ToTable("Zagreb_boundary");

            entity.Property(e => e.Id1)
                .HasDefaultValueSql("nextval('\"Zagreb_rpj_id_1_seq\"'::regclass)")
                .HasColumnName("id_1");
            entity.Property(e => e.Geom)
                .HasColumnType("geometry(MultiPolygon,3765)")
                .HasColumnName("geom");
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.Id0).HasColumnName("id_0");
        });

        modelBuilder.Entity<MarketPrice>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();

            entity.Property(e => e.PropertyType)
                .HasMaxLength(50)
                .HasDefaultValue("stan");

            entity.Property(e => e.PriceEur)
                .HasColumnType("decimal(12,2)");

            entity.Property(e => e.AreaM2)
                .HasColumnType("decimal(10,2)");

            entity.Property(e => e.PricePerM2)
                .HasColumnType("decimal(12,2)")
                .HasComputedColumnSql(
                    @"CASE WHEN ""AreaM2"" IS NOT NULL AND ""AreaM2"" > 0
                           THEN ROUND(""PriceEur"" / ""AreaM2"", 2)
                           ELSE NULL END",
                    stored: true);

            entity.Property(e => e.Rooms)
                .HasColumnType("decimal(3,1)");

            entity.Property(e => e.CreatedAt)
                .HasDefaultValueSql("NOW()");

            // Column names match the SQL written by add-market-price-source-url.sql.
            // PostgreSQL stores unquoted identifiers as lower-case, so the scraper
            // created "Source" and "Sourceurl" (not "SourceUrl").
            entity.Property(e => e.Source)
                .HasColumnName("Source")
                .HasMaxLength(50);

            entity.Property(e => e.SourceUrl)
                .HasColumnName("Sourceurl");

            // Provenance + denormalised area membership. Created by
            // Commands/add-marketprice-spatial-and-provenance.sql, which also
            // installs the trigger that keeps SettlementId/OpcinaId current.
            entity.Property(e => e.GeocodePrecision)
                .HasMaxLength(16);

            entity.HasIndex(e => e.PropertyType);
            entity.HasIndex(e => e.ListingDate);
            // Kept for point lookups. NOTE: this is a btree over two doubles and
            // does nothing for spatial containment — the GiST index on the
            // generated geom_4326 column is what makes the area joins fast.
            entity.HasIndex(e => new { e.Latitude, e.Longitude });
            entity.HasIndex(e => e.SettlementId);
            entity.HasIndex(e => e.OpcinaId);
        });

        modelBuilder.Entity<SavedListingLink>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
            entity.Property(e => e.Url).IsRequired();
            entity.Property(e => e.Source).HasMaxLength(50).HasDefaultValue("njuskalo");
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.HasIndex(e => e.Url).IsUnique();
        });

        modelBuilder.Entity<CenterProximityConfig>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
        });

        modelBuilder.Entity<SharedReport>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.LocationLabel).HasMaxLength(500);
            // Store as text (valid JSON string) — avoids Npgsql/jsonb edge cases with plain strings
            entity.Property(e => e.ScoreDataJson).HasColumnType("text");
            entity.Property(e => e.PriceStatsJson).HasColumnType("text").IsRequired(false);
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.HasIndex(e => e.CreatedAt);
        });

        // Kupčevi tokeni.
        //
        // `SectionOverride` je jsonb → Dictionary<string,bool>. Npgsql 8 je
        // maknuo refleksijski JSON, pa bez `EnableDynamicJson()` (Program.cs
        // i OnConfiguring) ovo puca s UnsupportedTypeInfoResolver. Ista zamka
        // je već jednom srušila PlannedProjects import.
        modelBuilder.Entity<CustomerAccessToken>(entity =>
        {
            entity.ToTable("CustomerAccessTokens");
            entity.HasKey(e => e.Id);
            // Id postavlja kontroler (kao kod SharedReport). Baza ima default
            // radi ručnog INSERT-a, ali EF ga ne smije čekati.
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.TokenHash).HasColumnType("text").IsRequired();
            // Reverzibilni šifrat URL-a (BLOK 1): nullable jer kod mora raditi
            // i prije migracije i bez konfiguriranog ključa.
            entity.Property(e => e.TokenCipher).HasColumnType("text");
            entity.Property(e => e.TokenCipherKeyId).HasColumnType("text");
            entity.Property(e => e.Label).HasColumnType("text").HasDefaultValue(string.Empty);
            entity.Property(e => e.CreatedBy).HasColumnType("text");
            entity.Property(e => e.Notes).HasColumnType("text");
            entity.Property(e => e.SectionOverride).HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.Property(e => e.UsedAnalyses).HasDefaultValue(0);
            entity.Property(e => e.IsRevoked).HasDefaultValue(false);
            entity.Property(e => e.AllowPdfExport).HasDefaultValue(false);
            // Pravilo 7: isti default mora stajati i u snapshotu i u migraciji
            // (add-customer-token-beta-notice.sql). Postojeći linkovi = FALSE.
            entity.Property(e => e.ShowBetaNotice).HasDefaultValue(false);
            // Traži se po sažetku na svakom kupčevom zahtjevu — mora biti brzo
            // i jedinstveno.
            entity.HasIndex(e => e.TokenHash).IsUnique();
            entity.HasIndex(e => e.CreatedAt);
        });

        modelBuilder.Entity<CustomerAnalysisLogEntry>(entity =>
        {
            entity.ToTable("CustomerAnalysisLog");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd().UseIdentityByDefaultColumn();
            entity.Property(e => e.RequestedAt).HasDefaultValueSql("NOW()");
            entity.Property(e => e.Address).HasColumnType("text");
            entity.Property(e => e.ClientIp).HasColumnType("text");
            entity.HasIndex(e => new { e.TokenId, e.RequestedAt });
            // Jedinstvenost propusnice NE vrijedi za „pokušaj bez propusnice":
            // neuspjela pretraga se bilježi s AnalysisId = Guid.Empty (analiza
            // nije ni počela), pa bi puni unique indeks srušio DRUGI neuspjeli
            // pokušaj istog tokena.
            //
            // Filtar mora stajati OVDJE, a ne samo u migraciji i snapshotu:
            // snapshot je zrcalo OnModelCreating. Dok su se razlikovali,
            // sljedeći `dotnet ef migrations add` generirao bi migraciju koja
            // vraća puni unique indeks — i time opet ruši drugi neuspjeh.
            // (Isti oblik kvara kao Categories.PenalizeAbsence: dva mjesta koja
            // se moraju slagati, a slagalo se samo jedno.)
            entity.HasIndex(e => e.AnalysisId)
                  .IsUnique()
                  .HasFilter("\"AnalysisId\" <> '00000000-0000-0000-0000-000000000000'");
        });

        // Planned-project sources: all city/source-specific mappings are jsonb,
        // so a new source is a row, not code (skill config-over-code).
        modelBuilder.Entity<PlannedProjectSource>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
            entity.Property(e => e.QueryParams).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.FieldMapping).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.CategoryMapping).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.StatusMapping).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
            // Phase D report fields (add-plannedproject-source-report-fields.sql).
            // Mirrored in the model snapshot — the two change TOGETHER (rule 7).
            entity.Property(e => e.ReportRadiusMeters).HasDefaultValue(1000);
            entity.Property(e => e.ReportCitation).HasColumnType("text");
        });

        // Planned-project candidates: geom from NetTopologySuite mapped to the
        // plain geom_4326 column (the trigger derives it when the importer
        // supplies only Lat/Lon). Indexes mirror the raw-SQL migration.
        modelBuilder.Entity<PlannedProjectCandidate>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
            entity.Property(e => e.Geom4326)
                .HasColumnType("geometry(Geometry,4326)")
                .HasColumnName("geom_4326");
            entity.Property(e => e.RawJson).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.EstimatedValueEur).HasColumnType("numeric");
            entity.Property(e => e.FirstSeenAt).HasDefaultValueSql("NOW()");
            entity.Property(e => e.LastSeenAt).HasDefaultValueSql("NOW()");
            entity.HasIndex(e => new { e.SourceId, e.ReviewStatus });
            entity.HasIndex(e => e.ReviewStatus);
            entity.HasIndex(e => e.CategoryKey);
            // The unique natural key also exists in the DB (uq_candidate_source_
            // external). Declaring it here keeps EF honest and guards any code
            // path that bypasses the importer's upsert.
            entity.HasIndex(e => new { e.SourceId, e.ExternalId }).IsUnique();

            entity.HasOne(e => e.Source)
                .WithMany()
                .HasForeignKey(e => e.SourceId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // Report sections: unique key, override-only storage (missing row =
        // enabled per frontend catalog default).
        modelBuilder.Entity<ReportSectionSetting>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id)
                .ValueGeneratedOnAdd()
                .UseIdentityByDefaultColumn();
            entity.Property(e => e.SectionKey)
                .HasMaxLength(100)
                .IsRequired();
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
            entity.HasIndex(e => e.SectionKey).IsUnique();
        });

        OnModelCreatingPartial(modelBuilder);
    }

    partial void OnModelCreatingPartial(ModelBuilder modelBuilder);
}
