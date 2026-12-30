-- BAR-1168, critère 5 : groupe de recette « Démo » sur la BASE DE TEST
-- (fjicharmrcxzngaacgke) UNIQUEMENT. Jamais en prod.
--
-- Crée le groupe Démo (slug demo) et deux fiches app_users : un admin et un
-- membre. Uniquement des INSERT, rejouable sans effet (on conflict do nothing) :
-- aucune ligne existante n'est modifiée ni supprimée.
--
-- Ordre :
--   1. ce script (les fiches doivent exister avant les comptes Auth : le
--      déclencheur on_auth_user_created rattache l'identité par l'e-mail) ;
--   2. l'utilisateur crée lui-même, dans le tableau de bord Supabase de la base
--      de test (Authentication > Add user, « Auto confirm »), un compte Auth par
--      e-mail ci-dessous, avec un mot de passe qu'il choisit ;
--   3. il range les identifiants dans le secret Paperclip
--      BANDMANAGER_TEST_RECETTE_COMPTES (jamais dans une tâche ni un commentaire).
-- Barely Blue : réutiliser l'admin et le membre de recette déjà rangés dans ce
-- secret ; s'il en manque un, le créer de la même façon (fiche Barely Blue).
--
-- Garde : s'arrête si la base n'a pas le schéma multi-groupe, ou si le groupe
-- demo existe déjà avec un autre identifiant. Le choix du projet (Test, jamais
-- la prod) se vérifie avant de lancer : SQL Editor du projet
-- « Band Manager – Test », ou project_id fjicharmrcxzngaacgke.

begin;

do $$
begin
  if to_regclass('public.bands') is null then
    raise exception 'BAR-1168 recette : schéma multi-groupe absent ; rien n''a été modifié';
  end if;
  if exists (select 1 from public.bands
              where slug = 'demo' and id <> 'dddddddd-0000-4000-8000-000000000001') then
    raise exception 'BAR-1168 recette : un groupe demo existe déjà ; rien n''a été modifié';
  end if;
end;
$$;

insert into public.bands (id, slug, name)
values ('dddddddd-0000-4000-8000-000000000001', 'demo', 'Démo')
on conflict do nothing;

insert into public.app_users (band_id, email, name, role, is_active)
values
  ((select id from public.bands where slug = 'demo'), 'admin@demo-bandmanager.test', 'Admin Démo', 'admin', true),
  ((select id from public.bands where slug = 'demo'), 'membre@demo-bandmanager.test', 'Membre Démo', 'member', true)
on conflict do nothing;

-- Contrôle : 2 fiches dans Démo, aucune ailleurs sous ces e-mails.
select u.email, u.role, b.slug
  from public.app_users u join public.bands b on b.id = u.band_id
 where u.email like '%@demo-bandmanager.test'
 order by u.email;

commit;
