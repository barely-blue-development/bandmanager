-- Retour arrière de 20261230230000_creer_groupe_refus_sans_erreur (BAR-1193).
--
-- Remet creer_groupe et les droits de 20261230200000 : la fonction renvoie de
-- nouveau l'id seul et LÈVE UNE ERREUR pour chaque refus, ce qui fait
-- journaliser le nom et l'adresse saisis (BAR-1251, point 2) ; service_role
-- retrouve execute sur creer_groupe et supprimer_groupe.
-- À préférer : corriger en avant, ou retirer les trois fonctions avec le retour
-- arrière de 20261230200000 (valable aussi après cette migration).
-- Aucune table ni aucune donnée n'est touchée.
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

drop function if exists public.creer_groupe(text, text, text, text);

create or replace function public.creer_groupe(
  p_slug text,
  p_nom text,
  p_admin_email text,
  p_admin_nom text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- Espaces de début et de fin retirés (y compris tabulations et retours à la
  -- ligne d'un copier-coller) ; adresse en minuscules, comme à la connexion.
  v_nom text := pg_catalog.regexp_replace(p_nom, '^\s+|\s+$', '', 'g');
  v_email text := pg_catalog.lower(pg_catalog.regexp_replace(p_admin_email, '^\s+|\s+$', '', 'g'));
  v_admin text := pg_catalog.regexp_replace(p_admin_nom, '^\s+|\s+$', '', 'g');
  v_band uuid;
begin
  -- Slug : étiquette DNS du sous-domaine <slug>.band-manager.org. Règle de la
  -- procédure (BAR-1171) : 3 à 30 caractères [a-z0-9-], sans tiret au début ni
  -- à la fin ; plus stricte que la contrainte bands_slug_format, qui reste le
  -- dernier rempart.
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$' then
    raise exception 'band_slug_invalid'
      using errcode = '22023',
            hint = 'Slug : 3 à 30 caractères parmi a-z, 0-9 et -, sans tiret au début ni à la fin.';
  end if;
  -- Liste réservée de la contrainte bands_slug_reserved, complétée par celle de
  -- la procédure (BAR-1171).
  if p_slug = any (array['www', 'app', 'api', 'auth', 'admin', 'mail', 'smtp', 'support', 'test',
                         'dev', 'staging', 'preview', 'status', 'barely-blue']) then
    raise exception 'band_slug_reserved'
      using errcode = '22023', hint = 'Ce slug est réservé.';
  end if;
  if exists (select 1 from public.bands b where b.slug = p_slug) then
    raise exception 'band_slug_taken'
      using errcode = '23505', hint = 'Un groupe porte déjà ce slug.';
  end if;

  if v_nom is null or v_nom = '' or pg_catalog.char_length(v_nom) > 100 then
    raise exception 'band_name_invalid'
      using errcode = '22023', hint = 'Nom du groupe : 1 à 100 caractères.';
  end if;

  if v_email is null or pg_catalog.char_length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'band_admin_email_invalid'
      using errcode = '22023', hint = 'Adresse du premier admin invalide (une seule adresse, sans espace).';
  end if;
  -- G2 : une adresse appartient à un seul groupe (app_users.email est unique
  -- dans toute la base). Message neutre : il ne dit pas dans quel groupe.
  if exists (select 1 from public.app_users u where pg_catalog.lower(u.email) = v_email) then
    raise exception 'band_admin_email_taken'
      using errcode = '23505', hint = 'Cette adresse a déjà une fiche dans un groupe.';
  end if;

  if v_admin is null or v_admin = '' or pg_catalog.char_length(v_admin) > 40 then
    raise exception 'band_admin_name_invalid'
      using errcode = '22023', hint = 'Nom du premier admin : 1 à 40 caractères.';
  end if;

  insert into public.bands (slug, name)
  values (p_slug, v_nom)
  returning id into v_band;

  insert into public.app_users (band_id, email, name, role, is_active)
  values (v_band, v_email, v_admin, 'admin', true);

  return v_band;
end;
$$;

comment on function public.creer_groupe(text, text, text, text) is
  'BAR-1193 : crée un groupe (bands) et la fiche de son premier admin (app_users, admin actif, '
  'adresse en minuscules), en une transaction. Renvoie seulement l''id du groupe. Exécutée par '
  'l''utilisateur dans l''éditeur SQL (procédure BAR-1171 §2). postgres et service_role seulement.';

revoke all on function public.creer_groupe(text, text, text, text) from public, anon, authenticated;
grant execute on function public.creer_groupe(text, text, text, text) to service_role;

grant execute on function public.supprimer_groupe(text) to service_role;

comment on function public.supprimer_groupe(text) is
  'BAR-1193 (G23) : supprime toutes les lignes d''un groupe (tables à band_id lues dans le catalogue), '
  'ses fiches, les comptes Auth de ses membres et sa ligne bands ; refuse barely-blue ; renvoie des '
  'comptages par table. Tout ou rien. Jamais sans décision écrite de Hugo sur une tâche dédiée, '
  'après information de Tom. postgres et service_role seulement.';

commit;
