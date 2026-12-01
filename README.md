# DreamDwell

Analiza lokacija nekretnina (Grad Zagreb i Zagrebačka županija): karta s
dostupnošću sadržaja, ocjena lokacije i izvještaj za kupce i developere
(Word, PDF i dijeljeni web link).

## Prije prve izmjene

Pročitaj **[`AGENTS.md`](AGENTS.md)** (kratka tvrda pravila) i
**[`AI_CONTEXT.md`](AI_CONTEXT.md)** (arhitektura, izvještaji, ocjena,
prenosivost). Vrijede za ljude i za AI alate.

## Struktura

| Mapa | Sadržaj |
|---|---|
| `Fronted/dream-dwell/` | React (CRA) — karta, Manager, izvještaji. Da, „Fronted" bez r. |
| `backend/WebApplication1/` | ASP.NET Core 8 API + EF/PostGIS. Četiri projekta: web, `Core/`, `Infrastructure/`, `DreamDwell.Tests/` |
| `backend/Commands/` | Ručne SQL migracije — pokreću se rukom (pgAdmin/psql), idempotentne |
| `backend/Scripts/` | Python skripte: POI pipeline, `hex_scores`, scraper cijena, sjene, GTFS |
| `keycloak/` | Realm datoteke za lokalni Keycloak |
| `docs/planovi/` | Planovi, zadaće i predaje po zahvatima |
| `docs/postavljanje/` | Upute za postavljanje (Keycloak tema, branding, rotacija tajni) |
| `docs/arhiva/` | Zastarjeli dokumenti, samo za povijest |
| `.claude/skills/`, `agent-skills/` | Vodiči po području za AI alate |

`data/` (Nominatim, Valhalla, OTP) i velike podatkovne datoteke skripti nisu u
repozitoriju — generiraju se ili preuzimaju lokalno.

## Pokretanje (lokalno)

1. Kopiraj `.env.example` u `.env` i upiši vlastite vrijednosti. **`.env` se
   nikad ne commita.**
2. Cijeli stack: `docker compose -f docker-compose.local.yml up -d`
3. Ili posebno:
   - backend: `start-backend.sh` / `start-backend.bat` (`dotnet run`, API na `http://localhost:5212`)
   - frontend: `cd Fronted/dream-dwell && npm install && npm start`

## Testovi

- Frontend: `cd Fronted/dream-dwell && CI=true npx react-scripts test --watchAll=false`
- Backend: `cd backend/WebApplication1 && dotnet test DreamDwell.Tests/DreamDwell.Tests.csproj`

## Tajne

Lozinke, API ključevi i tokeni idu **samo** u `.env` (lokalno) ili u
konfiguraciju poslužitelja — nikad u kod, README ni SQL. Skripte u
`backend/Scripts/` ih čitaju iz `.env`. Ako tajna ikad završi u commitu,
smatraj je procurjelom i rotiraj je (`docs/postavljanje/SECRETS_ROTATION.md`).
