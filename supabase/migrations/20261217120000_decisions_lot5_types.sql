-- Décisions lot 5 (BAR-410) : valeur d'énumération du vote anonyme.
--
-- decision_verdict + withheld : décision anonyme close avec moins de 3
-- participants. Le résultat n'est pas publié ; seul le nombre de participants
-- l'est. Distinct de rejected et de no_result.
--
-- Fichier séparé de 20261217120100_decisions_lot5_vote_anonyme.sql : une valeur
-- ajoutée à une énumération ne peut pas servir dans la transaction qui l'ajoute.

alter type public.decision_verdict add value if not exists 'withheld';
