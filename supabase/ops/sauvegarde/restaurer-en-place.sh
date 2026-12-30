#!/usr/bin/env bash
# Retour arrière EN PLACE d'une base Supabase à l'état d'une sauvegarde (BAR-1171).
#
# Remplace intégralement les schémas applicatifs public et private (structure,
# données, droits) et l'historique des migrations par le contenu de la
# sauvegarde, en UNE transaction : tout passe ou rien ne change. Ne touche ni
# aux comptes (auth.users, sessions), ni aux fichiers (storage), ni aux
# tâches pg_cron, ni aux secrets. Les déclencheurs et règles d'autres schémas
# qui dépendent de public (ex. déclencheurs sur auth.users) sont recréés.
#
# Usage :
#   restaurer-en-place.sh <dossier_de_sauvegarde> <project_ref>         # prépare et vérifie, n'écrit rien
#   restaurer-en-place.sh <dossier_de_sauvegarde> <project_ref> --executer
#   restaurer-en-place.sh <dossier_de_sauvegarde> --local <url> [--executer]   # répétition sur une copie locale
#
# OPÉRATION DESTRUCTIVE : en prod, uniquement en incident, sur décision écrite
# de Hugo sur la tâche, Tom prévenu AVANT (opération destructive sur des
# données réelles, BAR-1153 §4). Sans --executer, le script ne fait que
# préparer le plan (restauration_en_place.sql) et le valider à blanc.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"

usage="usage: restaurer-en-place.sh <dossier> (<project_ref> | --local <url>) [--executer]"
dir=${1:?$usage}; shift
target=${1:?$usage}; shift
url=
if [ "$target" = "--local" ]; then url=${1:?$usage}; shift; export SAUVEGARDE_LOCAL=1; fi
executer=0; [ "${1:-}" = "--executer" ] && executer=1
pg_tools
dump="$dir/sauvegarde.dump"
[ -f "$dump" ] || die "$dump introuvable (déchiffre d'abord une sauvegarde .cms)"
(cd "$dir" && sha256sum --quiet --ignore-missing -c SHA256SUMS) || die "sommes de contrôle incorrectes"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
umask 077

connect() {
  if [ -n "$url" ]; then psql() { command psql -d "$url" "$@"; }
  else supabase_connect "$target" "$work"; fi
}
role_sql() { [ -n "$url" ] && echo "" || echo "set role postgres;"; }

echo "→ objets hors public/private qui dépendent de public ou private (catalogue, lecture seule)"
connect
psql_ro -f "$here/dependances_externes.sql" > "$work/deps.txt"
pg_restore -l "$dump" > "$work/toc.txt"
: > "$work/extra.toc"
while IFS='|' read -r kind sch tbl name; do
  [ -n "${kind:-}" ] || continue
  case "$kind" in
    trigger)    pat="TRIGGER $sch $tbl $name ";;
    policy)     pat="POLICY $sch $tbl $name ";;
    constraint) pat="FK CONSTRAINT $sch $tbl $name ";;
    *) die "dépendance non gérée : $kind $sch $name (à traiter à la main avant toute restauration)";;
  esac
  grep -F "$pat" "$work/toc.txt" >> "$work/extra.toc" || die "absent de la sauvegarde : $kind $name sur $sch.$tbl"
  echo "  à recréer : $kind $name sur $sch.$tbl"
done < "$work/deps.txt"
# Droits sur les schémas eux-mêmes (USAGE pour anon / authenticated / service_role…).
grep -E '^[0-9]+; [0-9]+ [0-9]+ ACL - SCHEMA (public|private) ' "$work/toc.txt" >> "$work/extra.toc" || true

echo "→ préparation du plan : $dir/restauration_en_place.sql"
plan="$dir/restauration_en_place.sql"
{
  echo "-- Retour arrière en place depuis $(basename "$dir") (généré le $(date -Is))"
  role_sql
  echo "drop schema if exists private cascade;"
  echo "drop schema public cascade;"
  echo "create schema public;"
  echo "alter schema public owner to pg_database_owner;"
  echo "truncate supabase_migrations.schema_migrations;"
  grep -E '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - private|COMMENT - SCHEMA (public|private)) ' "$work/toc.txt" > "$work/schemas.toc" || true
  [ -s "$work/schemas.toc" ] && pg_restore --no-owner -L "$work/schemas.toc" -f - "$dump"
  pg_restore --no-owner -n public -n private -f - "$dump"
  pg_restore --no-owner --data-only -n supabase_migrations -f - "$dump"
  if [ -s "$work/extra.toc" ]; then pg_restore --no-owner -L "$work/extra.toc" -f - "$dump"; fi
} > "$plan"
echo "  $(wc -l < "$plan") lignes"

if [ "$executer" != 1 ]; then
  echo "→ validation à blanc du plan (transaction annulée)"
  connect
  { cat "$plan"; echo "rollback;"; } | psql -X -q -v ON_ERROR_STOP=1 -c "begin" -f - >/dev/null 2> "$work/err" \
    || die "le plan échoue (rien n'a changé) : $(grep -m3 ERROR "$work/err")"
  echo "✓ plan valide (transaction annulée, rien n'a changé). Relance avec --executer pour l'appliquer."
  exit 0
fi

echo "→ EXÉCUTION en une transaction"
connect
PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f "$plan" >/dev/null
echo "→ vérification"
connect
psql_ro -f "$here/comptages.sql" > "$dir/comptages_restauration_en_place.txt"
psql_ro -f "$repo/supabase/tests/harness/schema_fingerprint.sql" > "$dir/empreinte_restauration_en_place.txt"
ok=1
diff <(grep -v -E '^auth\.' "$dir/comptages_avant.txt") <(grep -v -E '^auth\.' "$dir/comptages_restauration_en_place.txt") || ok=0
comparer_empreintes "$dir/empreinte.txt" "$dir/empreinte_restauration_en_place.txt" || ok=0
[ "$ok" = 1 ] || die "la base ne correspond pas à la sauvegarde (comptages ou empreinte) : voir ci-dessus"
echo "✓ base remise à l'état de la sauvegarde (comptages identiques hors auth, qui n'est pas restauré)"
