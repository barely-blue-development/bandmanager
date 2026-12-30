# Fonctions communes aux scripts de sauvegarde (BAR-1171). À sourcer, pas à exécuter.
# Aucune valeur secrète n'est affichée : le mot de passe du rôle temporaire va
# directement de la réponse de l'API dans un fichier .pgpass en mode 600.

die() { echo "ERREUR : $*" >&2; exit 1; }

# Binaires PostgreSQL 17 (pg_dump doit être de même version majeure que le serveur).
pg_tools() {
  if [ -n "${PGBIN:-}" ]; then export PATH="$PGBIN:$PATH"; fi
  command -v pg_dump >/dev/null || die "pg_dump introuvable (installe postgresql-client-17 ou renseigne PGBIN)"
  local v; v=$(pg_dump --version | sed -E 's/.* ([0-9]+)\..*/\1/')
  [ "$v" = "17" ] || die "pg_dump $v trouvé, il faut la version 17 (serveurs Supabase en 17.x)"
}

# Connexion à un projet Supabase sans mot de passe de base : rôle de connexion
# temporaire (valide 5 min, membre de postgres) créé par l'API de gestion,
# exactement comme le fait la CLI Supabase pour « db push ». Rappeler la
# fonction avant chaque étape si la précédente a duré plus de 4 minutes.
# Usage : supabase_connect <project_ref> <dossier_de_travail>
supabase_connect() {
  local ref=$1 work=$2 api="https://api.supabase.com/v1/projects/$1"
  : "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN absent}"
  # Le jeton passe par un fichier d'en-tête en 600 (curl -H @fichier), jamais par
  # la ligne de commande de curl, qui serait visible dans « ps » pendant l'appel.
  # printf est une commande interne de bash : pas de processus, pas de trace.
  local hdr="$work/.api-auth"
  (umask 077; printf 'Authorization: Bearer %s\n' "$SUPABASE_ACCESS_TOKEN" > "$hdr")
  local host
  host=$(curl -fsS -H @"$hdr" "$api/config/database/pooler" \
    | python3 -c 'import json,sys; print([p for p in json.load(sys.stdin) if p.get("database_type")=="PRIMARY"][0]["db_host"])') \
    || die "pooler introuvable pour $ref"
  # « read_only: false » est voulu, même pour sauvegarde.sh qui n'écrit rien :
  # un rôle temporaire en lecture seule n'est pas membre de postgres, et
  # « pg_dump --role=postgres » (seul moyen de lire private et auth en entier)
  # échouerait. La lecture seule de sauvegarde.sh tient à ce qu'il exécute.
  local role
  role=$( (umask 077; curl -fsS -X POST -H @"$hdr" -H 'Content-Type: application/json' \
      -d '{"read_only": false}' "$api/cli/login-role" \
    | python3 -c '
import json, sys
d = json.load(sys.stdin)
pw = d["password"].replace("\\", "\\\\").replace(":", "\\:")
open(sys.argv[1], "w").write("*:*:*:*:" + pw + "\n")
print(d["role"])' "$work/.pgpass") ) || die "création du rôle de connexion temporaire refusée pour $ref"
  export PGHOST="$host" PGPORT=5432 PGDATABASE=postgres PGSSLMODE=require \
         PGUSER="$role.$ref" PGPASSFILE="$work/.pgpass" PGAPPNAME="bandmanager-sauvegarde"
}

# Exécute un fichier SQL en lecture, en tant que postgres (le rôle temporaire en est membre).
# Sur une cible locale (SAUVEGARDE_LOCAL=1), pas de SET ROLE.
psql_ro() {
  if [ "${SAUVEGARDE_LOCAL:-0}" = 1 ]; then
    psql -X -At -v ON_ERROR_STOP=1 "$@" | sed '/^SET$/d'
  else
    psql -X -At -v ON_ERROR_STOP=1 -c 'set role postgres' "$@" | sed '/^SET$/d'
  fi
}

# Compare deux empreintes de schéma (sortie de schema_fingerprint.sql).
# Exige le même nombre d'objets par composante et le même md5, sauf deux écarts
# d'écriture connus et sans effet, listés pour contrôle visuel :
#  - « contraintes » : PostgreSQL réécrit les parenthèses d'un CHECK quand il
#    relit sa définition (ex. « ((a) AND (b)) AND (c) » devient « (a) AND (b) AND (c) ») ;
#  - « rls+droits tables » : un droit explicite égal au droit du propriétaire
#    (schéma private et sa table) redevient « défaut » après restauration.
# Usage : comparer_empreintes <empreinte_reference> <empreinte_restauree>
comparer_empreintes() {
  local ref=$1 got=$2 part nref href line ngot hgot rc=0
  while IFS='|' read -r part nref href; do
    line=$(grep "^$part|" "$got" || true)
    ngot=$(echo "$line" | cut -d'|' -f2); hgot=$(echo "$line" | cut -d'|' -f3)
    if [ "$nref" != "$ngot" ]; then echo "  ✗ $part : $nref objets dans la sauvegarde, ${ngot:-0} après restauration"; rc=1
    elif [ "$href" != "$hgot" ]; then
      case "$part" in
        contraintes|"rls+droits tables"|total) echo "  ~ $part : même nombre d'objets ($nref), écriture différente (écart connu, voir lib.sh)";;
        *) echo "  ✗ $part : contenu différent"; rc=1;;
      esac
    fi
  done < "$ref"
  return $rc
}
