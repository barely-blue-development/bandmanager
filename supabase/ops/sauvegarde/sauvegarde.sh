#!/usr/bin/env bash
# Sauvegarde complète d'un projet Supabase, conservée HORS de Supabase (BAR-1171).
#
# Usage :
#   supabase/ops/sauvegarde/sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]
#
# Exemples :
#   # répétition sur la base Test
#   supabase/ops/sauvegarde/sauvegarde.sh fjicharmrcxzngaacgke ~/sauvegardes/test-$(date +%Y%m%d-%H%M)
#   # chiffrement à la volée pour le certificat du détenteur (aucun clair sur disque)
#   CHIFFRER_POUR=destinataire.pem CHIFFRER_EMPREINTE=<SHA-256 du certificat> \
#     supabase/ops/sauvegarde/sauvegarde.sh <ref> <dossier>
#
# Garde-fous (avis sécurité de Charles, BAR-1180), vérifiés avant toute connexion :
#   B1  un export en clair n'est permis que sur la base Test (fjicharmrcxzngaacgke) :
#       la prod, et tout autre projet, exige CHIFFRER_POUR. En mode chiffré, aucune
#       option pg_dump supplémentaire n'est acceptée (un « -f fichier » ferait écrire
#       l'export en clair pendant qu'openssl chiffrerait un flux vide).
#   B2  CHIFFRER_EMPREINTE (SHA-256 du certificat, fournie par l'utilisateur via Tom,
#       jamais par un agent) est obligatoire avec CHIFFRER_POUR et doit correspondre
#       au certificat ; c'est la copie vérifiée du certificat qui sert au chiffrement.
#   B5  le dossier de sortie ne peut être ni dans un dépôt git (quel qu'il soit),
#       ni dans l'espace de travail partagé /paperclip/instances/*/projects (E1).
#
# Prérequis : SUPABASE_ACCESS_TOKEN, curl, python3, git, pg_dump / pg_restore / psql 17
# (PGBIN pour un dossier de binaires), openssl si CHIFFRER_POUR est renseigné.
#
# Produit dans <dossier_de_sortie> :
#   sauvegarde.dump      export pg_dump au format « custom » (schéma + données + droits)
#   (ou sauvegarde.dump.cms si CHIFFRER_POUR : enveloppe CMS AES-256 pour ce certificat)
#   comptages_avant.txt  lignes par table juste avant l'export
#   comptages_apres.txt  idem juste après : doit être identique (sinon une écriture
#                        a eu lieu pendant l'export, le script échoue)
#   empreinte.txt        empreinte du schéma (supabase/tests/harness/schema_fingerprint.sql)
#   toc.txt              table des matières de l'export (pg_restore -l), export en
#                        clair seulement : la produire en mode chiffré exigerait le clair
#   SHA256SUMS           sommes de contrôle de tous les fichiers ci-dessus ; en mode
#                        chiffré, elle contient AUSSI la somme de sauvegarde.dump (le
#                        clair), calculée sur le flux : restaurer-*.sh vérifient ainsi
#                        le fichier déchiffré, même une fois le .cms retiré
#
# Lecture seule sur la base : aucune écriture, hormis le rôle de connexion
# temporaire que crée l'API de gestion (comme « supabase db push »).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd -P)
# shellcheck source=lib.sh
. "$here/lib.sh"

ref=${1:?usage: sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]}
out=${2:?usage: sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]}
shift 2
REF_TEST=fjicharmrcxzngaacgke
umask 077

# --- Garde-fous, avant pg_tools et avant toute connexion (B1, B2, B5) ---------
[[ "$ref" =~ ^[a-z]{20}$ ]] || die "référence de projet invalide : $ref"
hors_depot "$out" "le dossier de sortie"
out=$(python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$out")
if [ -z "${CHIFFRER_POUR:-}" ]; then
  [ "$ref" = "$REF_TEST" ] \
    || die "export en clair refusé pour $ref : seule la base Test ($REF_TEST) peut s'exporter sans CHIFFRER_POUR (B1)"
  [ -z "${CHIFFRER_EMPREINTE:-}" ] || die "CHIFFRER_EMPREINTE sans CHIFFRER_POUR"
else
  [ "$#" -eq 0 ] || die "en mode chiffré, aucune option pg_dump supplémentaire n'est acceptée (B1) : $*"
  [ -n "${CHIFFRER_EMPREINTE:-}" ] \
    || die "CHIFFRER_EMPREINTE manquante : SHA-256 du certificat, fournie par l'utilisateur via Tom (B2)"
  command -v openssl >/dev/null || die "openssl introuvable"
  [ -f "$CHIFFRER_POUR" ] || die "certificat $CHIFFRER_POUR introuvable"
  [ "$(grep -c -- '-----BEGIN CERTIFICATE-----' "$CHIFFRER_POUR")" = 1 ] \
    || die "$CHIFFRER_POUR doit contenir exactement un certificat PEM"
  ! grep -q -- 'PRIVATE KEY-----' "$CHIFFRER_POUR" \
    || die "$CHIFFRER_POUR contient une clé privée : seul le certificat public doit être transmis (B3)"
  # On chiffre avec une copie figée du certificat, celle dont on a vérifié l'empreinte.
  cert=$(mktemp)
  trap 'rm -f "$cert"' EXIT
  cp -- "$CHIFFRER_POUR" "$cert"
  norm() { tr -d ': \t' | tr 'a-f' 'A-F'; }
  attendue=$(printf '%s' "${CHIFFRER_EMPREINTE#*=}" | norm)
  [[ "$attendue" =~ ^[0-9A-F]{64}$ ]] || die "CHIFFRER_EMPREINTE n'est pas une empreinte SHA-256 (64 chiffres hexadécimaux)"
  lue=$(openssl x509 -in "$cert" -noout -fingerprint -sha256 2>/dev/null | sed 's/^.*=//' | norm) \
    || die "$CHIFFRER_POUR n'est pas un certificat X.509 lisible"
  [ "$lue" = "$attendue" ] \
    || die "l'empreinte SHA-256 de $CHIFFRER_POUR ne correspond pas à CHIFFRER_EMPREINTE : mauvais certificat, export annulé (B2)"
  echo "→ certificat épinglé vérifié (SHA-256 ${lue:0:16}…)"
fi
# ---------------------------------------------------------------------------

pg_tools
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || die "$out n'est pas vide"
work=$(mktemp -d)
trap 'rm -rf "$work" ${cert:+"$cert"}' EXIT

echo "→ connexion au projet $ref"
supabase_connect "$ref" "$work"
psql_ro -c "select 'serveur ' || current_setting('server_version')" | sed 's/^/  /'

echo "→ comptages et empreinte avant l'export"
psql_ro -f "$here/comptages.sql" > "$out/comptages_avant.txt"
psql_ro -f "$repo/supabase/tests/harness/schema_fingerprint.sql" > "$out/empreinte.txt"

echo "→ export pg_dump (format custom)"
supabase_connect "$ref" "$work"
if [ -n "${CHIFFRER_POUR:-}" ]; then
  # tee calcule au passage la somme du clair, qui n'est jamais écrit sur disque
  # (un tube nommé, pas un fichier : rien ne s'y stocke).
  mkfifo "$work/clair.fifo"
  sha256sum < "$work/clair.fifo" | sed 's|-$|./sauvegarde.dump|' > "$work/clair.sha256" &
  somme=$!
  pg_dump --role=postgres -Fc \
    | tee "$work/clair.fifo" \
    | openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER -out "$out/sauvegarde.dump.cms" "$cert"
  wait "$somme" || die "somme du clair non calculée"
  grep -qE '^[0-9a-f]{64}  \./sauvegarde\.dump$' "$work/clair.sha256" || die "somme du clair non calculée"
  dumpfile=sauvegarde.dump.cms
else
  pg_dump --role=postgres -Fc "$@" -f "$out/sauvegarde.dump"
  pg_restore -l "$out/sauvegarde.dump" > "$out/toc.txt"
  dumpfile=sauvegarde.dump
fi

echo "→ comptages après l'export"
supabase_connect "$ref" "$work"
psql_ro -f "$here/comptages.sql" > "$out/comptages_apres.txt"
if ! diff -q "$out/comptages_avant.txt" "$out/comptages_apres.txt" >/dev/null; then
  # Noms des tables seulement, jamais les comptages (B6 : tables de vote).
  echo "tables modifiées pendant l'export :" >&2
  diff <(sort "$out/comptages_avant.txt") <(sort "$out/comptages_apres.txt") \
    | sed -nE 's/^[<>] ([^|]*)\|.*/  \1/p' | sort -u >&2 || true
  die "des lignes ont changé pendant l'export : recommence quand plus personne n'écrit"
fi

(cd "$out" && sha256sum ./* > SHA256SUMS)
[ -z "${CHIFFRER_POUR:-}" ] || cat "$work/clair.sha256" >> "$out/SHA256SUMS"
echo "✓ sauvegarde terminée : $out/$dumpfile ($(du -h "$out/$dumpfile" | cut -f1))"
echo "  tables : $(wc -l < "$out/comptages_avant.txt"), lignes (hors private) : $(awk -F'|' '{s+=$2} END {print s}' "$out/comptages_avant.txt")"
echo "  empreinte : $(grep '^total' "$out/empreinte.txt" || tail -1 "$out/empreinte.txt")"
