#!/usr/bin/env bash
# Restaure une sauvegarde dans une base PostgreSQL 17 VIDE, hors de Supabase,
# puis vérifie qu'elle est complète (BAR-1171).
#
# Usage :
#   supabase/ops/sauvegarde/restaurer-local.sh <dossier_de_sauvegarde> <url_base_vide>
#   ex. : restaurer-local.sh ~/sauvegardes/prod-20270115 postgresql://postgres@localhost:5432/restauration
#
# Sert à : prouver qu'une sauvegarde est restaurable (comptages et empreinte
# identiques à ceux relevés au moment de l'export) et, en cas d'incident,
# consulter les données d'avant la migration sans toucher à la prod.
#
# Restaure les schémas applicatifs (public, private) et les schémas Supabase
# porteurs de données (auth, storage, supabase_migrations). Les extensions
# propres à Supabase (pg_cron, pg_net, vault…) n'existent pas sur un
# PostgreSQL ordinaire : leurs schémas ne sont pas restaurés ici, ils restent
# dans le fichier et sont repris par la restauration en place.
# Une sauvegarde chiffrée (.cms) se déchiffre d'abord, par son détenteur :
#   openssl cms -decrypt -binary -inform DER -inkey cle_privee.pem -in sauvegarde.dump.cms -out sauvegarde.dump
# Le fichier déchiffré est en clair (tout le contenu de la base) : le supprimer
# dès la vérification faite.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"

dir=${1:?usage: restaurer-local.sh <dossier_de_sauvegarde> <url_base_vide>}
url=${2:?usage: restaurer-local.sh <dossier_de_sauvegarde> <url_base_vide>}
pg_tools
dump="$dir/sauvegarde.dump"
[ -f "$dump" ] || die "$dump introuvable (déchiffre d'abord une sauvegarde .cms)"
grep -qE '^[0-9a-f]{64}  \./sauvegarde\.dump$' "$dir/SHA256SUMS" || die "sauvegarde.dump absent de SHA256SUMS : fichier non vérifiable"
(cd "$dir" && sha256sum --quiet --ignore-missing -c SHA256SUMS) || die "sommes de contrôle incorrectes"

n=$(psql -X -At -d "$url" -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage','private') and c.relkind='r'")
[ "$n" = 0 ] || die "la base cible n'est pas vide ($n tables) : utilise une base neuve"

echo "→ préparation : rôles Supabase cités dans la sauvegarde, schémas, extensions"
schemas=(-n public -n private -n auth -n storage -n supabase_migrations)
roles=$(pg_restore --schema-only "${schemas[@]}" -f - "$dump" \
  | grep -E '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES|CREATE POLICY|  TO )' \
  | grep -oE '(TO|FROM|FOR ROLE) [a-z_][a-z0-9_]*(, [a-z_][a-z0-9_]*)*' | sed -E 's/^(TO|FROM|FOR ROLE) //' \
  | tr ',' '\n' | tr -d ' ' | grep -v -E '^(public|current_user|session_user)$' | sort -u | paste -sd, -)
PGOPTIONS="-c restauration.roles=$roles" psql -X -q -v ON_ERROR_STOP=1 -d "$url" <<'SQL'
do $$
declare r text;
begin
  foreach r in array string_to_array(current_setting('restauration.roles'), ',') loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;
create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;
create schema if not exists supabase_migrations;
create schema if not exists private;
create extension if not exists pgcrypto schema extensions;
create extension if not exists "uuid-ossp" schema extensions;
SQL

echo "→ pg_restore"
pg_restore -d "$url" --no-owner --exit-on-error "${schemas[@]}" "$dump"

echo "→ vérification"
export SAUVEGARDE_LOCAL=1
psql_ro -d "$url" -f "$here/comptages.sql" > "$dir/comptages_restauration_locale.txt"
psql_ro -d "$url" -f "$repo/supabase/tests/harness/schema_fingerprint.sql" > "$dir/empreinte_restauration_locale.txt"
ok=1
diff "$dir/comptages_avant.txt" "$dir/comptages_restauration_locale.txt" || ok=0
comparer_empreintes "$dir/empreinte.txt" "$dir/empreinte_restauration_locale.txt" || ok=0
[ "$ok" = 1 ] || die "la restauration ne correspond pas à l'export"
echo "✓ restauration complète : $(wc -l < "$dir/comptages_avant.txt") tables, comptages identiques, $(grep '^total' "$dir/empreinte.txt" | cut -d'|' -f2) objets de schéma"
