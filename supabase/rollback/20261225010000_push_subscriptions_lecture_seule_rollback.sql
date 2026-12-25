-- Retour arrière de 20261225010000_push_subscriptions_lecture_seule (BAR-916).
--
-- Rétablit l'état de la baseline (20261204190919) : droits de table complets
-- pour anon et authenticated, politiques « Users can manage own
-- push_subscriptions » (FOR ALL) et « Users can read own push_subscriptions »
-- (SELECT), toutes deux avec passe-droit administrateur.
--
-- Aucune donnée n'est touchée : la migration ne modifie aucune ligne.
-- Les fonctions edge n'ont pas à être redéployées (elles écrivent avec le
-- client service-role, dont les droits ne changent ni dans un sens ni dans
-- l'autre).
--
-- Après exécution, supprimer la ligne d'historique correspondante :
--   delete from supabase_migrations.schema_migrations where version = '20261225010000';

begin;

drop policy if exists "Users can read own push_subscriptions" on public.push_subscriptions;

create policy "Users can manage own push_subscriptions" on public.push_subscriptions as permissive for all to authenticated using ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email())))) with check ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email()))));
create policy "Users can read own push_subscriptions" on public.push_subscriptions as permissive for select to authenticated using ((is_active_user() AND (is_admin_user() OR (app_user_email = get_user_email()))));

-- ACL reconstruite dans l'ordre de la baseline
-- ({postgres, anon, authenticated, service_role}, tous droits) : un simple
-- « grant all to anon, authenticated » rendrait les mêmes droits dans un autre
-- ordre, et l'empreinte de schéma (relacl::text) ne reviendrait pas à sa valeur
-- d'avant. service_role n'est retiré qu'à l'intérieur de la transaction.
revoke all on table public.push_subscriptions from anon, authenticated, service_role;
grant all on table public.push_subscriptions to anon, authenticated, service_role;

commit;
