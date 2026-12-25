# Captures 375 px — BAR-954 (badge « Tu as voté » d'une décision à bulletin)

Branche orpheline, **à ne jamais fusionner** : elle n'héberge que les captures citées dans les PR
de BAR-954. Réglages de `scripts/capture-375.mjs` (375 × 812, DPR 2, mobile tactile, fr-FR,
Europe/Paris, thème forcé par la clé localStorage `theme`), harnais `?__e2e`, données fictives.

## Lot 3, PR vers `dev` (#153)
Scénario : localStorage vidé, bulletin sur « Morceau d'ouverture » (Choisir, option « Rivière »,
« Valider mon vote »), puis sur « Date de la répétition générale » (Disponibilités, « Oui » à la
première date), puis retour à `/decisions?__e2e`.

- Avant = `da34a05`, base commune de `dev` et du lot 6, sans le correctif : les deux cartes
  « En cours » affichent « À revoter ».
- Après = `fd9eb10`, tête de #153 : « Tu as voté ».
- Fichiers `avant-liste-*` et `apres-liste-*`.

## Lot 6, PR empilée sur #151
Scénario : localStorage vidé, puis `/decisions?__e2e`. Les bulletins sont amorcés par le harnais
(le membre connecté et Léo) sur « Salle de la soirée de lancement » (Mentions) et « Ordre de la
setlist acoustique » (Classer).

- Avant = `6c6d9b7`, tête de #151 : les deux cartes « En cours » affichent « À revoter ».
- Après = `e6a1588`, fusion du correctif : « Tu as voté ».
- Fichiers `avant-l6-liste-*` et `apres-l6-liste-*`.

## Formats
- `*-liste-en-cours-375-*` et `*-l6-liste-en-cours-375-*` : l'écran, titre « En cours » juste
  sous l'en-tête.
- `*-liste-375-*` : la page entière. L'en-tête et la barre du bas, fixes, apparaissent au milieu :
  c'est un artefact connu de la capture pleine page.
