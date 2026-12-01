-- Report section visibility overrides (see Controllers/ReportSectionsController.cs
-- and Fronted/dream-dwell/src/config/reportSections.js).
--
-- The table stores ONLY overrides: a row with "IsEnabled" = false removes that
-- report podnaslov from every generated DOCX/PDF; a missing row means the
-- frontend catalog default (enabled). Keys are owned by the frontend catalog —
-- unknown keys here are harmless (generators ignore them).

CREATE TABLE IF NOT EXISTS "ReportSectionSettings" (
    "Id"         serial PRIMARY KEY,
    "SectionKey" varchar(100) NOT NULL,
    "IsEnabled"  boolean      NOT NULL DEFAULT true,
    "UpdatedAt"  timestamp    NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_ReportSectionSettings_SectionKey"
    ON "ReportSectionSettings" ("SectionKey");
