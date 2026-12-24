-- Décisions lot 6 (BAR-877 ; cadrage BAR-874 rév. 3) : valeurs d'énumération
-- des trois nouveaux systèmes de vote.
--
-- decision_vote_system +
--   majority_judgment  Mentions (jugement majoritaire, §2 du cadrage)
--   ranking            Classer (points, §3)
--   elimination        Élimination (points tour par tour, méthode de Baldwin, §4)
--
-- Fichier séparé de 20261224200100_decisions_lot6_nominatif.sql : une valeur
-- ajoutée à une énumération ne peut pas servir dans la transaction qui l'ajoute.
-- Aucun verdict nouveau : selected, tie, rejected (B5, Mentions) et no_result
-- existent déjà (note de conception BAR-877 §0).

alter type public.decision_vote_system add value if not exists 'majority_judgment';
alter type public.decision_vote_system add value if not exists 'ranking';
alter type public.decision_vote_system add value if not exists 'elimination';
