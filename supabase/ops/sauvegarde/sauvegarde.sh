#!/usr/bin/env bash
# Sauvegarde complète d'un projet Supabase, conservée HORS de Supabase (BAR-1171).
#
# Usage :
#   supabase/ops/sauvegarde/sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]
#
# Exemples :
#   # répétition sur la base Test
#   supabase/ops/sauvegarde/sauvegarde.sh fjicharmrcxzngaacgke ~/sauvegardes/test-$(date +%Y%m%d-%H%M)
#   # chiffrement à la volée pour la clé publique du détenteur (aucun clair sur disque)
#   CHIFFRER_POUR=destinataire.pem supabase/ops/sauvegarde/sauvegarde.sh <ref> <dossier>
#
# Prérequis : SUPABASE_ACCESS_TOKEN, curl, python3, pg_dump / pg_restore / psql 17
# (PGBIN pour un dossier de binaires), openssl si CHIFFRER_POUR est renseigné.
#
# Produit dans <dossier_de_sortie> :
#   sauvegarde.dump      export pg_dump au format « custom » (schéma + données + droits)
#   (ou sauvegarde.dump.cms si CHIFFRER_POUR : enveloppe CMS AES-256 pour ce certificat)
#   comptages_avant.txt  lignes par table juste avant l'export
#   comptages_apres.txt  idem juste après : doit être identique (sinon une écriture
#                        a eu lieu pendant l'export, le script échoue)
#   empreinte.txt        empreinte du schéma (supabase/tests/harness/schema_fingerprint.sql)
#   toc.txt              table des matières de l'export (pg_restore -l)
#   SHA256SUMS           sommes de contrôle de tous les fichiers ci-dessus
#
# Lecture seule sur la base : aucune écriture, hormis le rôle de connexion
# temporaire que crée l'API de gestion (comme « supabase db push »).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"

ref=${1:?usage: sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]}
out=${2:?usage: sauvegarde.sh <project_ref> <dossier_de_sortie> [options pg_dump…]}
shift 2
pg_tools
umask 077
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || die "$out n'est pas vide"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "→ connexion au projet $ref"
supabase_connect "$ref" "$work"
psql_ro -c "select 'serveur ' || current_setting('server_version')" | sed 's/^/  /'

echo "→ comptages et empreinte avant l'export"
psql_ro -f "$here/comptages.sql" > "$out/comptages_avant.txt"
psql_ro -f "$repo/supabase/tests/harness/schema_fingerprint.sql" > "$out/empreinte.txt"

echo "→ export pg_dump (format custom)"
supabase_connect "$ref" "$work"
if [ -n "${CHIFFRER_POUR:-}" ]; then
  [ -f "$CHIFFRER_POUR" ] || die "certificat $CHIFFRER_POUR introuvable"
  pg_dump --role=postgres -Fc "$@" \
    | openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER -out "$out/sauvegarde.dump.cms" "$CHIFFRER_POUR"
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
  diff "$out/comptages_avant.txt" "$out/comptages_apres.txt" >&2 || true
  die "des lignes ont changé pendant l'export : recommence quand plus personne n'écrit"
fi

(cd "$out" && sha256sum ./* > SHA256SUMS)
echo "✓ sauvegarde terminée : $out/$dumpfile ($(du -h "$out/$dumpfile" | cut -f1))"
echo "  tables : $(wc -l < "$out/comptages_avant.txt"), lignes (hors private) : $(awk -F'|' '{s+=$2} END {print s}' "$out/comptages_avant.txt")"
echo "  empreinte : $(grep '^total' "$out/empreinte.txt" || tail -1 "$out/empreinte.txt")"
