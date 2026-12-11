-- BAR-168 (Décisions, lot 3 ; plan BAR-6 §2.2, §3 ; audit BAR-5) : nouvelles
-- valeurs d'énumération des systèmes de vote et des verdicts.
--
-- Fichier séparé : Postgres refuse d'utiliser une valeur ajoutée par
-- ALTER TYPE ... ADD VALUE dans la transaction qui l'ajoute. Les contraintes et
-- les fonctions qui s'en servent sont dans 20261211180100_decisions_lot3_systemes.sql.
--
-- decision_vote_system : + availability (Disponibilités : Oui · Si besoin · Non par date),
--                          + choice (Choisir une option ; plusieurs réponses selon decisions.allow_multiple),
--                          + rating (Noter : 1 à 5 par option).
-- decision_verdict     : + selected (une option ou une date retenue),
--                          + tie (égalité en tête : aucune retenue, ex æquo listés dans tally),
--                          + no_result (aucun vote, ou aucune option éligible).
--
-- Compatible avec l'écran du lot 2 : aucune ligne existante ne change.
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261211180000_decisions_lot3_types_rollback.sql
-- (Postgres ne sait pas retirer une valeur d'énumération : voir ce fichier.)

alter type public.decision_vote_system add value if not exists 'availability';
alter type public.decision_vote_system add value if not exists 'choice';
alter type public.decision_vote_system add value if not exists 'rating';

alter type public.decision_verdict add value if not exists 'selected';
alter type public.decision_verdict add value if not exists 'tie';
alter type public.decision_verdict add value if not exists 'no_result';
