#!/usr/bin/env bash
#
# Osvježi GTFS feedove i ponovno izgradi OTP graf.
#
#   ./refresh-otp.sh              preuzmi → provjeri → izgradi → zamijeni → restartaj
#   ./refresh-otp.sh --check      samo preuzmi i provjeri valjanost, ništa ne mijenja
#   ./refresh-otp.sh --with-osm   uz osvježenu OSM podlogu (~200 MB, dulja gradnja)
#
# Adrese su u `gtfs-sources.conf`. Kad neki link prestane raditi, skripta pada
# s jasnom porukom i punim logom — prepraviš konfiguraciju i pokreneš ponovno.
#
# ZAŠTO SE GRAF UOPĆE GRADI
# OTP se pokreće s `--load --serve`: čita samo `graph.obj`, a .zip datoteke u
# mapi ignorira. Ubaciti novi GTFS i restartati kontejner ne mijenja ništa.
#
# SIGURNOST
# Gradnja ide u staging mapu. Radni `graph.obj` se dira tek kad novi uspješno
# nastane i prođe provjere. Prethodni ostaje kao `.bak-<datum>`.
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
CONF="$SCRIPT_DIR/gtfs-sources.conf"
CHECK="$SCRIPT_DIR/check-gtfs-horizon.py"
OTP_DIR="$REPO_ROOT/data/otp"
STAGE_DIR="$REPO_ROOT/data/otp-staging"
COMPOSE_FILE="$REPO_ROOT/docker-compose.mapzez.yml"
LOG_DIR="$SCRIPT_DIR/logs"
LOG="$LOG_DIR/refresh-$(date +%Y%m%d-%H%M%S).log"

mkdir -p "$LOG_DIR"
# Sve od ovog trenutka ide i na ekran i u log — da poslije padа imaš cijeli trag.
exec > >(tee -a "$LOG") 2>&1

MODE="full"
for a in "$@"; do
  case "$a" in
    --check)    MODE="check" ;;
    --with-osm) WITH_OSM=1 ;;
    -h|--help)  sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Nepoznat argument: $a"; exit 64 ;;
  esac
done
WITH_OSM="${WITH_OSM:-0}"

# Docker na Windowsu ne razumije MSYS putanju tipa /c/Users/... — mount se
# napravi u prazno, kontejner ne vidi nijednu datoteku, a OTP javi
# "Unable to build graph, no transit nor OSM data available." bez naznake da je
# problem u putanji. `cygpath -m` daje C:/Users/... što Docker prihvaća.
#
# MSYS_NO_PATHCONV=1 uz docker sprječava da Git Bash pretvori putanju UNUTAR
# kontejnera (/var/opentripplanner) u C:/Program Files/Git/var/opentripplanner.
host_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}
IS_WIN=0
case "${OSTYPE:-}" in msys*|cygwin*|win32) IS_WIN=1 ;; esac
docker_run() { if [ "$IS_WIN" = "1" ]; then MSYS_NO_PATHCONV=1 docker "$@"; else docker "$@"; fi; }

log()  { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die()  {
  printf '\n\033[31m✗ GREŠKA: %s\033[0m\n' "$*"
  printf '\nPuni log: %s\n' "$LOG"
  printf 'Ako je problem u adresi, prepravi: %s\n' "$CONF"
  exit 1
}

echo "═══ Osvježavanje OTP grafa — $(date '+%d.%m.%Y. %H:%M:%S') ═══"
echo "log: $LOG"

# ── Konfiguracija ────────────────────────────────────────────────────────────

[ -f "$CONF" ] || die "Nema konfiguracije: $CONF"
# shellcheck source=/dev/null
source "$CONF" || die "Konfiguracija se ne može učitati (provjeri sintaksu): $CONF"

for v in ZET_GTFS_URL ZET_GTFS_FILE HZ_GTFS_URL HZ_GTFS_FILE OTP_IMAGE OTP_CONTAINER OTP_XMX WARN_DAYS; do
  [ -n "${!v:-}" ] || die "U konfiguraciji nedostaje '$v'."
done
ok "konfiguracija učitana ($CONF)"

command -v curl    >/dev/null || die "curl nije instaliran."
command -v python3 >/dev/null || die "python3 nije instaliran (treba za provjeru valjanosti)."
[ -f "$CHECK" ] || die "Nema skripte za provjeru: $CHECK"
# Docker treba samo za gradnju. `--check` mora raditi i na stroju bez njega,
# jer mu je jedina svrha reći je li adresa u konfiguraciji dobra.
[ "$MODE" = "check" ] || command -v docker >/dev/null || die "docker nije dostupan (potreban za gradnju grafa)." 

# ── 1. Preuzimanje ───────────────────────────────────────────────────────────

log "Priprema staging mape"
rm -rf "$STAGE_DIR"; mkdir -p "$STAGE_DIR" || die "Ne mogu stvoriti $STAGE_DIR"
ok "$STAGE_DIR"

fetch() {
  local url="$1" out="$2" label="$3"
  log "Preuzimam $label"
  echo "  $url"
  local code
  code=$(curl -sSL -w '%{http_code}' --retry 3 --retry-delay 5 --connect-timeout 20 \
              -o "$out" "$url" 2>&1)
  local rc=$?
  if [ $rc -ne 0 ]; then
    echo "  curl izlazni kod $rc: $code"
    case $rc in
      6)  die "$label: ime hosta se ne može razriješiti. Provjeri adresu u konfiguraciji ili DNS." ;;
      7)  die "$label: nema veze s poslužiteljem. Ako si iza proxyja/vatrozida, provjeri izlaz prema internetu." ;;
      56) die "$label: proxy je odbio vezu (HTTP 403 na CONNECT). Host nema slobodan izlaz prema internetu." ;;
      *)  die "$label: preuzimanje nije uspjelo (curl $rc). Provjeri adresu u konfiguraciji." ;;
    esac
  fi
  [ "$code" = "200" ] || die "$label: poslužitelj vratio HTTP $code. Provjeri adresu u konfiguraciji."

  # Poslužitelj koji vrati HTML stranicu s greškom inače prođe kao „uspješno
  # preuzeto", a graf se sagradi bez tog prijevoznika — tiho i neprimjetno.
  python3 - "$out" "$label" <<'PY' || die "$label: preuzeta datoteka nije valjan GTFS. Provjeri adresu u konfiguraciji."
import sys, zipfile
path, label = sys.argv[1], sys.argv[2]
try:
    z = zipfile.ZipFile(path)
except zipfile.BadZipFile:
    head = open(path, 'rb').read(200)
    print(f'  preuzeto NIJE zip. Prvih 200 bajtova:')
    print(f'  {head!r}')
    sys.exit(1)
missing = {'stops.txt', 'trips.txt', 'routes.txt'} - set(z.namelist())
if missing:
    print(f'  u zipu nedostaje: {sorted(missing)}')
    sys.exit(1)
PY
  local size; size=$(stat -c%s "$out" 2>/dev/null || echo 0)
  ok "$label: valjan GTFS, $((size/1024)) KB"
}

fetch "$ZET_GTFS_URL" "$STAGE_DIR/$ZET_GTFS_FILE" "ZET"
fetch "$HZ_GTFS_URL"  "$STAGE_DIR/$HZ_GTFS_FILE"  "HŽ"

# ── 2. Provjera valjanosti ───────────────────────────────────────────────────

log "Provjera stvarnog horizonta (koliko još dana feed vozi)"
python3 "$CHECK" --warn-days "$WARN_DAYS" "$STAGE_DIR"/*.zip
RC=$?
case "$RC" in
  0) ok "svi feedovi voze i imaju rezerve" ;;
  1) printf '  \033[33m⚠\033[0m feed vrijedi, ali kratko — nastavljam\n' ;;
  2) die "Novi feed danas ne vozi nijedno putovanje. Gradnja otkazana, radni graf netaknut.
        Vjerojatno je adresa u konfiguraciji zastarjela ili prijevoznik nije objavio novi red vožnje." ;;
  *) die "Provjera valjanosti nije uspjela (kod $RC)." ;;
esac

# Usporedi sa starim — ako novi nije bolji, nema smisla graditi.
if [ -f "$OTP_DIR/$ZET_GTFS_FILE" ]; then
  log "Usporedba sa zatečenim feedovima"
  python3 "$CHECK" "$OTP_DIR"/*.zip || true
fi

if [ "$MODE" = "check" ]; then
  log "--check: staje ovdje, ništa nije promijenjeno"
  echo "Preuzeto u: $STAGE_DIR"
  echo "Log:        $LOG"
  exit 0
fi

# ── 3. OSM podloga ───────────────────────────────────────────────────────────

if [ "$WITH_OSM" = "1" ]; then
  log "Preuzimam OSM podlogu (~200 MB, potraje)"
  curl -fSL --retry 3 -o "$STAGE_DIR/$OSM_PBF_FILE" "$OSM_PBF_URL" \
    || die "OSM preuzimanje nije uspjelo. Provjeri OSM_PBF_URL."
  ok "OSM preuzet"
else
  log "Koristim postojeću OSM podlogu"
  cp "$OTP_DIR/$OSM_PBF_FILE" "$STAGE_DIR/" \
    || die "Nema $OTP_DIR/$OSM_PBF_FILE. Pokreni s --with-osm."
  ok "$OSM_PBF_FILE"
fi

# ── 4. Gradnja ───────────────────────────────────────────────────────────────

log "Gradim OTP graf (5–20 min, treba ~$OTP_XMX RAM-a)"
STAGE_MOUNT="$(host_path "$STAGE_DIR")"
echo "  mount: $STAGE_MOUNT → /var/opentripplanner"
echo "  sadržaj staginga:"; ls -la "$STAGE_DIR" | sed 's/^/    /'

docker_run run --rm \
  -v "${STAGE_MOUNT}:/var/opentripplanner" \
  -e JAVA_TOOL_OPTIONS="-Xmx${OTP_XMX}" \
  "$OTP_IMAGE" --build --save \
  || die "Gradnja grafa nije uspjela. Radni graf je netaknut. Pogledaj log iznad.
        Ako OTP javlja \"no transit nor OSM data available\", a staging gore nije prazan,
        problem je u mountu: provjeri je li mapa dijeljena s Dockerom (Docker Desktop → Settings → Resources → File sharing)."

[ -s "$STAGE_DIR/graph.obj" ] || die "Gradnja je prošla, ali graph.obj ne postoji ili je prazan."

NEW=$(stat -c%s "$STAGE_DIR/graph.obj")
OLD=$(stat -c%s "$OTP_DIR/graph.obj" 2>/dev/null || echo 0)
ok "novi graf $((NEW/1024/1024)) MB (stari $((OLD/1024/1024)) MB)"

# Prepolovljen graf najčešće znači da je jedan prijevoznik ispao pri gradnji —
# OTP to prijavi kao upozorenje, ne kao grešku, pa bi inače prošlo neopaženo.
if [ "$OLD" -gt 0 ] && [ "$NEW" -lt $((OLD / 2)) ]; then
  die "Novi graf je manji od pola staroga. Sumnjivo — pregledaj log prije zamjene.
        Staging je ostavljen: $STAGE_DIR"
fi

# ── 5. Zamjena i restart ─────────────────────────────────────────────────────

log "Zamjena grafa"
TS="$(date +%Y%m%d-%H%M%S)"
[ -f "$OTP_DIR/graph.obj" ] && cp "$OTP_DIR/graph.obj" "$OTP_DIR/graph.obj.bak-$TS"
cp "$STAGE_DIR/graph.obj" "$OTP_DIR/graph.obj" || die "Kopiranje grafa nije uspjelo."
cp "$STAGE_DIR"/*.zip "$OTP_DIR/"
[ "$WITH_OSM" = "1" ] && cp "$STAGE_DIR/$OSM_PBF_FILE" "$OTP_DIR/"
ok "rezerva: graph.obj.bak-$TS"

log "Restart OTP-a"
docker compose -f "$COMPOSE_FILE" up -d --force-recreate opentripplanner \
  || die "Restart nije uspio."

log "Čekam da OTP odgovori (do 10 min)"
UP=0
for i in $(seq 1 60); do
  if docker_run exec "$OTP_CONTAINER" curl -sS -o /dev/null --max-time 5 http://127.0.0.1:8080/ 2>/dev/null; then
    UP=1; ok "OTP odgovara nakon $((i*10)) s"; break
  fi
  sleep 10
done
[ "$UP" = "1" ] || die "OTP se nije podigao u 10 minuta.
        Vrati staro: mv $OTP_DIR/graph.obj.bak-$TS $OTP_DIR/graph.obj
                     docker compose -f $COMPOSE_FILE up -d --force-recreate opentripplanner"

rm -rf "$STAGE_DIR"

log "Gotovo"
echo "  Log: $LOG"
echo "  Stare rezerve počisti kad potvrdiš da radi:  ls -la $OTP_DIR/graph.obj.bak-*"
