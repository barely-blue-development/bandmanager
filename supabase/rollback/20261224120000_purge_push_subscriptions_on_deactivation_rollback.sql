-- Retour arrière de 20261224120000_purge_push_subscriptions_on_deactivation (BAR-847).
--
-- Retire le déclencheur et sa fonction : la désactivation d'un membre ne purge
-- plus ses abonnements push. Les lignes supprimées (purge initiale et purges
-- faites par le déclencheur) ne sont pas restaurées : les membres concernés se
-- réabonnent depuis l'app.
--
-- Le filtre « membres actifs » de concert-notifications ne dépend pas de cette
-- migration : il reste en place tant que la fonction edge n'est pas redéployée
-- dans sa version précédente.
--
-- Après exécution, supprimer la ligne d'historique correspondante :
--   delete from supabase_migrations.schema_migrations where version = '20261224120000';

begin;

drop trigger if exists app_users_purge_push_subscriptions on public.app_users;
drop function if exists public.purge_push_subscriptions_on_deactivation();

commit;
