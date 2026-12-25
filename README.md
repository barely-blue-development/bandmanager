# Captures 375 px — BAR-940 (participation inconnue si decision_voters échoue)

Branche orpheline, **à ne jamais fusionner** : elle n'héberge que les captures citées dans la PR
de BAR-940. Réglages de `scripts/capture-375.mjs` (375 × 812, DPR 2, mobile tactile, fr-FR,
Europe/Paris, thème forcé par la clé localStorage `theme`), harnais `?__e2e`, décision amorcée
`e2e-l6-classer-vote` (« Ordre de la setlist acoustique », Classer nominatif ouvert ; ont voté :
le membre connecté et Léo, soit 2 sur 5) et données fictives.

Panne simulée : `window.__e2eVotersFault = true` (RPC `decision_voters` en échec réseau).
- Avant = `0b8242e` (tête de la PR #147) + la seule panne simulée du harnais, non commitée.
- Après = tête de la PR BAR-940 (`6c6d9b7`).
