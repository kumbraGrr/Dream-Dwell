# Secrets Rotation Checklist

Every secret listed here was committed to git at some point (plaintext in
`appsettings.json`, `appsettings.Development.json`, and `docker-compose.*.yml`).
Anyone who has ever had read access to the repo (clone, mirror, GitHub search,
old branch, CI cache) has them. Rotate all of them now, even if the repo is
"private".

Work top to bottom. Check off each row the moment it's done.

---

## 1. TomTom API key

**Leaked value:** `<uklonjeno — vidi upravitelj lozinki>`

- [ ] Log in at <https://developer.tomtom.com/user/me/apps>
- [ ] Find the key above, click **Revoke**
- [ ] Create a new key with the same restrictions (IP allowlist, referrer allowlist)
- [ ] Put the new key in:
  - Local dev: `.env` → `TOMTOM_API_KEY=...`
  - Production: `.env.mapzez` on the prod host → `TOMTOM_API_KEY=...`
- [ ] Restart backend containers: `docker compose -f docker-compose.mapzez.yml up -d --force-recreate backend`
- [ ] Hit `GET /api/routing/car-route-tomtom` with a sample request and verify 200 OK

## 2. Postgres — superuser password (`postgres` / `<uklonjeno — vidi upravitelj lozinki>`)

**Leaked value:** `<uklonjeno — vidi upravitelj lozinki>`

- [ ] SSH to production DB host
- [ ] `sudo -u postgres psql -c "ALTER USER postgres WITH PASSWORD '<new>';"`
- [ ] Update `.env.mapzez` → `APP_DB_PASSWORD=<new>`
- [ ] Restart backend: `docker compose -f docker-compose.mapzez.yml up -d --force-recreate backend`
- [ ] Watch logs for successful DB connection: `docker logs -f production_backend | grep -iE 'connect|postgres'`
- [ ] Repeat for any dev machine that has `.env` files

## 3. Postgres — Keycloak DB user (`keycloak` / `<uklonjeno — vidi upravitelj lozinki>`)

**Leaked value:** `<uklonjeno — vidi upravitelj lozinki>`

- [ ] `sudo -u postgres psql -c "ALTER USER keycloak WITH PASSWORD '<new>';"`
- [ ] Update `.env.mapzez` → `KC_DB_PASSWORD=<new>`
- [ ] Restart Keycloak: `docker compose -f docker-compose.mapzez.yml up -d --force-recreate keycloak`
- [ ] Verify login at <https://auth.mapzez.com/admin/>

## 4. Keycloak admin console

**Leaked value:** `admin` / `<uklonjeno — vidi upravitelj lozinki>` on **production** (`auth.mapzez.com`).
This is the worst of the four. Anyone on the internet could attempt this login.

- [ ] Log in at <https://auth.mapzez.com/admin/> with current `admin/<uklonjeno — vidi upravitelj lozinki>`
- [ ] Create a second admin user (emergency backdoor) with a long unique password; store in password manager
- [ ] Change the `admin` user's password to a 32+ character random string
- [ ] Update `.env.mapzez` → `KEYCLOAK_ADMIN_PASSWORD=<new>`
- [ ] Review realm logins in **Events** for the last 30 days for suspicious access
- [ ] If anything suspicious: force-logout all sessions and rotate **all** client secrets

## 4b. AI Insight provider key (OpenAI / Azure / compatible)

The "Zatraži AI tumačenje" CTA in `ScoreResults` calls `POST /api/ai/insight`,
which forwards to the configured LLM provider via `IAiInsightProvider`. The key
is read from `Ai:ApiKey` (env: `Ai__ApiKey`). Until it is set, the endpoint
returns 503 and the frontend disables the button — there is no risk of leakage,
but you also have no AI feature.

**Where to put it (pick ONE):**

- Local dev (preferred): `dotnet user-secrets set "Ai:ApiKey" "<key>"` inside
  `backend/WebApplication1` (matches the project's existing `UserSecretsId`).
- Local dev via env file: `.env` → `AI__APIKEY=<key>` and `AI__ENABLED=true`.
- Production: `.env.mapzez` on the prod host (mode `0600`, owned by root):
  `AI__APIKEY=<key>` and `AI__ENABLED=true`. Restart with
  `docker compose -f docker-compose.mapzez.yml up -d --force-recreate backend`.

**Verify:**

- `GET /api/ai/status` → JSON with `"configured": true`.
- Click the "Zatraži AI tumačenje" button → response renders inline within ~5–10 s.
- One row per call appears in `ai_insight_cache` (TTL 24h by default).

**If the key leaks (commit, log, screenshot, …):**

- [ ] Revoke at the provider (OpenAI: <https://platform.openai.com/api-keys>; Azure: regenerate Key1/Key2).
- [ ] Issue a new key, put it in the same place above, restart backend.
- [ ] Truncate old cache so future calls re-issue with the new key:
      `psql -d dreamdwell -c "TRUNCATE ai_insight_cache;"`.

## 5. Keycloak client secrets

After the admin credential above is safe, rotate every confidential client's secret:

- [ ] In each realm → **Clients** → for every "Access Type: confidential" client:
  - [ ] Tab **Credentials** → **Regenerate Secret**
  - [ ] Update secret in `.env` / `.env.mapzez` / Keycloak-aware backend services
- [ ] If the frontend is a public client, no secret rotation needed — but verify its redirect URIs are locked down to `https://app.mapzez.com/*` only.

## 6. Git history scrub (optional but recommended)

The leaked values above are permanently in git history. If the repo is (or ever
was) public, even rotating won't fully close the door for other keys that used
patterns like `<uklonjeno — vidi upravitelj lozinki>`.

- [ ] Scan history for leaks: `git log -p | grep -iE '<uklonjeno — vidi upravitelj lozinki>|<uklonjeno — vidi upravitelj lozinki>|<prefiks starog ključa>'`
- [ ] Consider running [BFG Repo-Cleaner](https://rtyley.github.io/bfg-repo-cleaner/) or `git filter-repo` to remove the blobs — this **rewrites history** and requires a force-push; coordinate with anyone else working on the repo.
- [ ] Invalidate old GitHub/GitLab tokens and CI caches after the rewrite.

## 7. Verify rotation is complete

Run this on the prod host to confirm nothing in the compose files references
the old secrets anymore:

```bash
grep -rnE '<uklonjeno — vidi upravitelj lozinki>|<uklonjeno — vidi upravitelj lozinki>|<prefiks starog ključa>|keycloakpass' .
```

Expected output: empty (except this file itself, and possibly `SECRETS_ROTATION.md`).

---

## Going forward

- Never paste secrets into `appsettings*.json` or `docker-compose*.yml` files.
- Local dev: `dotnet user-secrets` or `.env` (gitignored).
- CI / prod: inject via environment (`.env.mapzez`, kept at `0600` on the host,
  owned by root, not in git).
- Before committing, run `grep -E 'password|apikey|secret' <files>` as a sanity check.
