#!/usr/bin/env bash
# Installe, SANS root, les bibliothèques système dont Chromium (Playwright) a besoin
# dans les conteneurs de run d'agent (Debian, pas de sudo). BAR-273.
#
# Principe : apt-get avec des listes/cache dans un dossier utilisateur, téléchargement
# des .deb puis extraction (dpkg -x) dans $PW_DEPS_DIR/root. Rien n'est installé
# dans le système. Le navigateur est ensuite lancé avec LD_LIBRARY_PATH pointant
# sur ces bibliothèques.
#
# Usage :
#   bash scripts/playwright-userland-deps.sh          # une fois par run (HOME propre au run)
#   source "${PW_DEPS_DIR:-$HOME/.cache/pw-userland}/env.sh"
#   npx playwright test ...
set -euo pipefail
shopt -s nullglob

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCH="$(dpkg-architecture -qDEB_HOST_MULTIARCH 2>/dev/null || echo "$(uname -m)-linux-gnu")"

D="${PW_DEPS_DIR:-$HOME/.cache/pw-userland}"
ROOT="$D/root"
mkdir -p "$D/lists/partial" "$D/cache/archives/partial" "$D/debs" "$ROOT"
O=(-o "Dir::State::Lists=$D/lists" -o "Dir::Cache=$D/cache" -o "Dir::Cache::Archives=$D/cache/archives" -o Debug::NoLocking=1 -o "APT::Sandbox::User=$(id -un)")

PKGS=(libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2
  libcups2t64 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0
  libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2
  libfontconfig1 libfreetype6 fonts-liberation fonts-noto-color-emoji)

env -u LD_LIBRARY_PATH apt-get "${O[@]}" -qq update

# Dépendances transitives absentes du système (dpkg ne les connaît pas).
mapfile -t ALL < <(apt-cache "${O[@]}" depends --recurse --no-recommends --no-suggests \
  --no-conflicts --no-breaks --no-replaces --no-enhances "${PKGS[@]}" \
  | grep -v '^ ' | grep -v '^<' | sort -u)
NEED=()
for p in "${ALL[@]}"; do
  dpkg -s "$p" >/dev/null 2>&1 || NEED+=("$p")
done

cd "$D/debs"
[ ${#NEED[@]} -gt 0 ] && env -u LD_LIBRARY_PATH apt-get "${O[@]}" -qq download "${NEED[@]}"
# LD_LIBRARY_PATH du conteneur peut casser dpkg-deb (liblzma incompatible).
for f in "$D"/debs/*.deb; do env -u LD_LIBRARY_PATH dpkg -x "$f" "$ROOT"; done

# Polices : fontconfig doit voir celles extraites.
mkdir -p "$D/fontconfig"
cat > "$D/fontconfig/fonts.conf" <<EOF
<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>$ROOT/usr/share/fonts</dir><dir>/usr/share/fonts</dir>
<cachedir>$D/fontconfig/cache</cachedir></fontconfig>
EOF

cat > "$D/env.sh" <<EOF
export LD_LIBRARY_PATH="$ROOT/usr/lib/$ARCH:$ROOT/lib/$ARCH\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$D/fontconfig/fonts.conf"
EOF

# Depuis le dépôt et sans téléchargement npm : la version de Playwright du projet
# (package-lock) installe le navigateur qu'elle attend.
(cd "$REPO" && npx --no-install playwright install chromium >/dev/null)
echo "OK : ${#NEED[@]} paquets extraits dans $ROOT"
echo "Ensuite : source \"$D/env.sh\""
