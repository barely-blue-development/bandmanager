-- BAR-213 (Décisions, lot 4 ; plan BAR-6 §2.4 ; audit BAR-5) : valeurs
-- d'énumération du lot 4, publication validée élément par élément.
--
-- Fichier séparé, comme au lot 3 : Postgres n'accepte pas qu'une valeur ajoutée
-- par ALTER TYPE ... ADD VALUE serve dans la même transaction. Les contraintes,
-- fonctions et politiques qui les utilisent sont dans
-- 20261212200100_decisions_lot4_publication.sql.
--
--   decision_vote_system  + element_review : OK / À modifier / Veto par élément
--   decision_status       + draft          : publication en brouillon (auteur seul)
--   decision_verdict      + published      : marquée comme publiée (figée)
--                         + withdrawn      : close avant publication (figée)
--
-- Compatible avec l'écran en ligne : aucune ligne n'utilise ces valeurs tant que
-- les RPC du lot 4 ne sont pas appelées.
-- Retour arrière : supabase/rollback/20261212200000_decisions_lot4_types_rollback.sql

alter type public.decision_vote_system add value if not exists 'element_review';
alter type public.decision_status add value if not exists 'draft';
alter type public.decision_verdict add value if not exists 'published';
alter type public.decision_verdict add value if not exists 'withdrawn';
