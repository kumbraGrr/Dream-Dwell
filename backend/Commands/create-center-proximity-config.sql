-- Center proximity scoring config (singleton, Id=1)
-- Blizina centru grada doprinosi ukupnoj ocjeni lokacije.

CREATE TABLE IF NOT EXISTS "CenterProximityConfig" (
    "Id"              INTEGER PRIMARY KEY DEFAULT 1,
    "Enabled"         BOOLEAN NOT NULL DEFAULT false,
    "Latitude"        DOUBLE PRECISION NOT NULL DEFAULT 45.8131,
    "Longitude"       DOUBLE PRECISION NOT NULL DEFAULT 15.9775,
    "DecayKm"         DOUBLE PRECISION NOT NULL DEFAULT 2.0,
    "Weight"          DOUBLE PRECISION NOT NULL DEFAULT 0.1,
    "UpdatedAt"       TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO "CenterProximityConfig" ("Id", "Enabled", "Latitude", "Longitude", "DecayKm", "Weight")
VALUES (1, false, 45.8131, 15.9775, 2.0, 0.1)
ON CONFLICT ("Id") DO NOTHING;
