-- Retour arrière de 20261204190918_bar6_securite_rls.sql (BAR-6)
--
-- À N'EXÉCUTER QU'EN CAS DE RÉGRESSION, avec feu vert humain.
-- Restaure l'état de production relevé le 4 déc. 2026 (y compris les failles).
-- Ce fichier n'est volontairement pas dans supabase/migrations/.

begin;

-- app_users
drop trigger if exists app_users_protect_sensitive_columns on public.app_users;
drop function if exists public.app_users_protect_sensitive_columns();
drop policy if exists "Users can update their own profile" on public.app_users;
create policy "Users can update their own profile"
  on public.app_users for update to public
  using (email = get_user_email());

-- app_user_identities
drop trigger if exists app_user_identities_enforce_auth_email on public.app_user_identities;
drop function if exists public.app_user_identities_enforce_auth_email();
drop policy if exists app_user_identities_select_own on public.app_user_identities;
drop policy if exists app_user_identities_insert_own on public.app_user_identities;
drop policy if exists app_user_identities_update_own on public.app_user_identities;

create policy app_user_identities_upsert_own on public.app_user_identities
  for insert to authenticated with check (auth_uid = auth.uid());
create policy "Users can insert their own identity" on public.app_user_identities
  for insert to public with check (auth_uid = auth.uid());
create policy "Users can upsert own identity" on public.app_user_identities
  for insert to public with check (auth_uid = auth.uid());
create policy "Users can read own identity" on public.app_user_identities
  for select to public using (auth_uid = auth.uid());
create policy app_user_identities_select_own on public.app_user_identities
  for select to authenticated using (auth_uid = auth.uid());
create policy "Users can view their own identity" on public.app_user_identities
  for select to public using (auth_uid = auth.uid());
create policy "Users can update their own identity" on public.app_user_identities
  for update to public using (auth_uid = auth.uid());
create policy "Users can update own identity" on public.app_user_identities
  for update to public using (auth_uid = auth.uid());
create policy app_user_identities_update_own on public.app_user_identities
  for update to authenticated using (auth_uid = auth.uid()) with check (auth_uid = auth.uid());

-- decision_votes
drop policy if exists "Members can insert own decision_votes" on public.decision_votes;
drop policy if exists "Members can update own decision_votes" on public.decision_votes;
drop policy if exists "Members can delete own decision_votes" on public.decision_votes;
create policy "Active users can insert decision_votes" on public.decision_votes
  for insert to public with check (is_active_user());
create policy "Active users can update decision_votes" on public.decision_votes
  for update to public using (is_active_user());
create policy "Active users can delete decision_votes" on public.decision_votes
  for delete to public using (is_active_user());

-- decision_comments
drop policy if exists "Members can insert own decision_comments" on public.decision_comments;
drop policy if exists "Members can update own decision_comments" on public.decision_comments;
drop policy if exists "Members can delete own decision_comments" on public.decision_comments;
create policy "Active users can insert decision_comments" on public.decision_comments
  for insert to public with check (is_active_user());
create policy "Active users can update decision_comments" on public.decision_comments
  for update to public using (is_active_user());
create policy "Active users can delete decision_comments" on public.decision_comments
  for delete to public using (is_active_user());

-- integration_tokens (droits Supabase par défaut)
grant all on table public.integration_tokens to anon, authenticated;

commit;
