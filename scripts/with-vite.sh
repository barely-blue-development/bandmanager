#!/usr/bin/env bash
# Lance Vite le temps d'une commande (captures 375 px, Playwright…), puis l'arrête à coup sûr (BAR-978).
#
# Usage (depuis la racine du dépôt ou du worktree à photographier) :
#   bash scripts/with-vite.sh [--port 5199] -- <commande> [args…]
# La commande reçoit CAPTURE_BASE_URL=http://localhost:<port>. Exemple :
#   bash scripts/with-vite.sh -- sh -c '
#     node scripts/capture-375.mjs "$CAPTURE_BASE_URL/login" /tmp/captures &&
#     node scripts/capture-375.mjs "$CAPTURE_BASE_URL/decisions" /tmp/captures /tmp/session.json'
#
# Pourquoi ce script : `npx vite … & kill $!` n'arrête que `npm exec` ; le vrai Vite survit,
# garde le port, et la capture suivante photographie en silence l'ancienne version
# (le nouveau Vite meurt sur `--strictPort` sans que rien ne le signale). Ici :
#   - on refuse de démarrer si le port est déjà en écoute (IPv4 ET IPv6 : Vite écoute sur ::1) ;
#   - Vite tourne dans son propre groupe de processus (setsid), arrêté en entier à la sortie,
#     même en cas d'erreur ou de Ctrl-C ;
#   - on vérifie que c'est bien NOTRE Vite qui répond sur le port avant de lancer la commande.
set -euo pipefail

PORT=5199
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:?--port attend un numéro}"; shift 2 ;;
    --port=*) PORT="${1#--port=}"; shift ;;
    --) shift; break ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) break ;;
  esac
done
if [ $# -eq 0 ]; then
  echo "Usage : bash scripts/with-vite.sh [--port N] -- <commande> [args…]" >&2
  exit 2
fi
case "$PORT" in ''|*[!0-9]*) echo "Port invalide : $PORT" >&2; exit 2 ;; esac

ROOT="$PWD"
VITE_JS="$ROOT/node_modules/vite/bin/vite.js"
if [ ! -f "$VITE_JS" ]; then
  echo "Vite introuvable ($VITE_JS) : lancer depuis la racine du dépôt, après npm ci." >&2
  exit 2
fi

# Port en écoute ? On lit /proc/net/tcp ET /proc/net/tcp6 (état 0A = LISTEN).
port_listening() {
  local hex
  hex=$(printf '%04X' "$PORT")
  awk -v p=":$hex" 'FNR > 1 && $4 == "0A" && substr($2, length($2) - 4) == p { found = 1 }
                    END { exit !found }' /proc/net/tcp /proc/net/tcp6 2>/dev/null
}

# PID du processus qui écoute sur le port (vide si lsof absent ou socket d'un autre utilisateur).
listener_pids() {
  command -v lsof >/dev/null 2>&1 || return 0
  lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true
}

if port_listening; then
  echo "ERREUR : le port $PORT est déjà en écoute. Un ancien serveur répondrait à la place du nôtre." >&2
  for pid in $(listener_pids); do
    echo "  occupé par PID $pid ($(ps -o args= -p "$pid" 2>/dev/null)), dossier $(readlink "/proc/$pid/cwd" 2>/dev/null || echo '?')" >&2
  done
  echo "  Arrêter ce serveur (s'il est à vous : kill -- -<PGID>, voir ps -o pid,pgid,args) ou choisir --port." >&2
  exit 1
fi

LOG=$(mktemp -t with-vite.XXXXXX.log)
VITE_PID=
CMD_PID=

# Arrête tout un groupe de processus : TERM, 5 s de grâce, puis KILL. Le signal part au groupe
# sans condition : même si le chef est déjà mort, d'autres membres (service esbuild, Chromium…)
# peuvent encore tourner.
stop_group() {
  local pgid=$1
  kill -TERM -- "-$pgid" 2>/dev/null || return 0
  for _ in $(seq 1 50); do
    kill -0 -- "-$pgid" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -KILL -- "-$pgid" 2>/dev/null || true
}

stop_vite() {
  local status=$?
  trap - EXIT INT TERM
  if [ -n "$CMD_PID" ]; then
    stop_group "$CMD_PID"
    wait "$CMD_PID" 2>/dev/null || true
  fi
  if [ -n "$VITE_PID" ]; then
    stop_group "$VITE_PID"
    wait "$VITE_PID" 2>/dev/null || true
    if port_listening; then
      echo "ATTENTION : le port $PORT est encore en écoute après l'arrêt de Vite (PID $VITE_PID)." >&2
      status=1
    fi
  fi
  rm -f "$LOG"
  exit "$status"
}
# Pièges posés AVANT de lancer Vite : un signal reçu juste après le « & » ne laisse pas d'orphelin.
trap stop_vite EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Script non interactif : le job d'arrière-plan n'est pas chef de groupe, donc setsid ne forke pas
# et $! est à la fois le PID de Vite et l'identifiant de son groupe.
setsid node "$VITE_JS" --port "$PORT" --strictPort >"$LOG" 2>&1 &
VITE_PID=$!

# ps peut passer avant que l'enfant ait appelé setsid() : on laisse jusqu'à 1 s.
own_group=
for _ in $(seq 1 10); do
  if [ "$(ps -o pgid= -p "$VITE_PID" 2>/dev/null | tr -d ' ')" = "$VITE_PID" ]; then own_group=1; break; fi
  kill -0 "$VITE_PID" 2>/dev/null || break
  sleep 0.1
done
if [ -z "$own_group" ] && kill -0 "$VITE_PID" 2>/dev/null; then
  echo "ERREUR : Vite (PID $VITE_PID) n'a pas son propre groupe de processus ; arrêt." >&2
  kill -TERM "$VITE_PID" 2>/dev/null || true
  exit 1
fi

# Attente du démarrage (60 s max) : on s'arrête net si Vite meurt (port pris entre-temps, erreur de config…).
ready=
for _ in $(seq 1 120); do
  if ! kill -0 "$VITE_PID" 2>/dev/null; then
    echo "ERREUR : Vite s'est arrêté au démarrage :" >&2
    cat "$LOG" >&2
    exit 1
  fi
  if curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/"; then ready=1; break; fi
  sleep 0.5
done
if [ -z "$ready" ]; then
  echo "ERREUR : Vite ne répond pas sur le port $PORT après 60 s :" >&2
  cat "$LOG" >&2
  exit 1
fi

# Le serveur qui répond est-il bien le nôtre ?
for pid in $(listener_pids); do
  if [ "$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')" != "$VITE_PID" ]; then
    echo "ERREUR : le port $PORT est tenu par un autre processus (PID $pid), pas par notre Vite." >&2
    exit 1
  fi
done

REV=$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo '?')
BRANCH=$(git -C "$ROOT" branch --show-current 2>/dev/null || true)
DIRTY=$(git -C "$ROOT" status --porcelain --untracked-files=no 2>/dev/null | head -c1)
echo "Vite PID $VITE_PID sur http://localhost:$PORT — $ROOT @ ${BRANCH:-HEAD détachée} $REV${DIRTY:+ (+ modifications non commitées)}" >&2

export CAPTURE_BASE_URL="http://localhost:$PORT"
# La commande tourne dans son propre groupe (setsid), en arrière-plan + wait : un SIGTERM/SIGINT
# reçu par ce script est traité tout de suite (sinon bash attend la fin de la commande), et
# stop_vite arrête tout le groupe de la commande, petits-enfants compris (sh -c 'a && b',
# Chromium lancé par capture-375.mjs…). Contrepartie : la commande n'a pas de terminal de
# contrôle ; pas gênant pour les captures ni pour `playwright test`, mais à éviter avec --ui/--debug.
setsid "$@" &
CMD_PID=$!
wait "$CMD_PID"
