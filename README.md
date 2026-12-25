# Captures 375 px — BAR-879 (Décisions lot 6, écran)

Branche orpheline, **à ne jamais fusionner** : elle n'héberge que les captures citées dans la PR
de BAR-879. Réglages de `scripts/capture-375.mjs` (375 × 812, DPR 2, mobile tactile, fr-FR,
Europe/Paris, thème forcé par la clé localStorage `theme`), harnais `?__e2e`, décisions amorcées
`E2E_LOT6_IDS` (données fictives). Avant = base de la PR #141 (f72c1b3), après = tête de la PR.

## BAR-952 (retours de Susan sur BAR-937) — dossier `bar-952/`

Avant = `0b8242e`, après = `6c6251c` (même harnais et mêmes réglages). Chaque image assemble
« Avant | Après » pour un thème. Mentions et Classer : écran entier, juste après le geste.
E9 et M4 : la section seule, capturée dans une fenêtre de 375 × 2400 pour que l'en-tête fixe
ne la recouvre pas (largeur inchangée, donc mêmes coupures de ligne, vérifié).
`mesures-avant.json` / `mesures-apres.json` : élément actif, `:focus-visible` et anneau
calculé après le geste ; lignes réellement affichées, mesurées caractère par caractère.
