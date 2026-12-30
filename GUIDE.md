# Guide de Démarrage - BandManager avec Ralph Loop

## Vue d'ensemble

Ce projet utilise **Ralph Loop**, une technique de développement autonome où Claude Code travaille de manière itérative jusqu'à ce que toutes les tâches soient complètes.

**BandManager** fusionne deux applications existantes :
- **[Gigator](https://github.com/mathieusab/gigator)** - Gestion de concerts, lieux, contacts
- **[Validator](https://github.com/mathieusab/validator)** - Validation de publications social media

L'application sera une PWA mobile-first avec Supabase et Google APIs.

## Fichiers Importants

- **[REQUIREMENTS.md](REQUIREMENTS.md)** - Spécifications complètes (10 modules détaillés)
- **[TASKS.md](TASKS.md)** - Liste des 19 phases pour Ralph Loop (phases 0-16 + sous-phases 3B, 3C)
- **[package.json](package.json)** - Dépendances (React 19, Vite, Supabase, etc.)
- **[.env.example](.env.example)** - Variables d'environnement à configurer

---

## Prérequis

Avant de lancer Ralph Loop, assurez-vous d'avoir :

### 1. Environnement de Développement

- ✅ **Node.js** >= 20.0.0 installé
- ✅ **npm** >= 10.0.0
- ✅ **Git** configuré
- ✅ **GitHub Codespaces** (recommandé) ou environnement local

### 2. Claude Code avec Ralph Loop

```bash
# Vérifier si Ralph Loop est installé
/plugin list

# Si pas installé, installer le plugin
/plugin install ralph-loop@claude-plugins-official
```

### 3. Comptes & API Keys (à obtenir)

Vous aurez besoin de créer des comptes et obtenir des clés API pour :

- **Supabase** → https://supabase.com/dashboard (gratuit)
- **Google Cloud** → https://console.cloud.google.com/ (gratuit tier disponible)
- **Spotify** → https://developer.spotify.com/dashboard (gratuit)
- **Slack** → https://api.slack.com/ (optionnel)

---

## Configuration Initiale (Avant Ralph Loop)

Ralph Loop peut tout faire, mais pour gagner du temps et éviter les erreurs :

### Option A : Laisser Ralph Loop tout faire (Recommandé)

Laissez Ralph Loop configurer tout automatiquement en lançant directement le projet complet.

### Option B : Pré-configuration manuelle (Plus rapide)

#### 1. Créer les Comptes Nécessaires

**Supabase :**
1. Allez sur https://supabase.com/dashboard
2. Créez un nouveau projet
3. Notez l'URL et la clé Anon (Project Settings → API)

**Google Cloud :**
1. Allez sur https://console.cloud.google.com/
2. Créez un nouveau projet
3. Activez les APIs :
   - Google OAuth 2.0 API
   - Gmail API
   - Google Drive API
   - Google Maps JavaScript API
   - Places API
   - Geocoding API
4. Créez des credentials OAuth 2.0
5. Configurez l'écran de consentement OAuth
6. Créez une clé API pour Google Maps. L'appli n'appelle Google que depuis le navigateur, par l'API
   JavaScript (carte, suggestions Places, géocodage par `google.maps.Geocoder`) : la clé peut être
   restreinte à ces trois API et au site (référents HTTP).
   **Chargement à la demande (BAR-1247, RGPD) :** aucun appel à Google avant un geste du membre :
   « Afficher la carte » (ou l'option « Toujours afficher la carte sur cet appareil »), 3 caractères
   saisis dans le nom d'un lieu, enregistrement d'une adresse. N'appelez jamais `loadGoogleMaps()` au
   montage d'une page ou d'un formulaire.

**Spotify :**
1. Allez sur https://developer.spotify.com/dashboard
2. Créez une app
3. Notez Client ID et Client Secret

#### 2. Créer le fichier .env

```bash
cp .env.example .env
```

Puis modifiez `.env` avec vos vraies valeurs :

```env
# Supabase (REQUIS)
VITE_SUPABASE_URL=https://xxxxxxxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# Google OAuth (REQUIS)
VITE_GOOGLE_CLIENT_ID=123456789-abc.apps.googleusercontent.com

# Google Maps (REQUIS)
VITE_GOOGLE_MAPS_API_KEY=AIzaSy...

# Spotify (REQUIS)
VITE_SPOTIFY_CLIENT_ID=abc123...

# LanguageTool (OPTIONNEL - API publique gratuite par défaut)
VITE_LANGUAGETOOL_API_URL=https://api.languagetool.org/v2
```

> ⚠️ Toute variable `VITE_*` est publique : elle part dans le bundle envoyé au navigateur. Aucun secret (secret client OAuth, clé service-role…) ne doit porter ce préfixe. Les secrets vont dans les secrets des fonctions edge Supabase (`supabase secrets set NOM=...`). `npm run lint` échoue si un tel nom apparaît dans `src/` ou `.env.example` (`scripts/check-public-env.mjs`).

#### Compte de service Google Drive (fonction `drive-media`, BAR-211)

Les miniatures Drive des décisions sont lues **côté serveur** par un compte de service Google en lecture seule ; les membres n'ont aucune connexion Google à faire. Règles de l'avis sécurité (BAR-212, B1), à respecter à la création comme à chaque rotation :

1. **Un compte de service par environnement** (test et production), dans un projet GCP où seule l'API Google Drive est activée. **Aucun rôle IAM** sur le projet, **aucune délégation à l'échelle du domaine**.
2. Le groupe partage **un dossier dédié** (ou un Drive partagé dédié) avec l'adresse du compte (`…@….iam.gserviceaccount.com`), rôle **Lecteur**. Jamais « Mon Drive » entier d'un membre. Le compte de test n'est partagé qu'avec un dossier de test.
3. Créer une clé JSON et la poser **uniquement** en secret de fonction edge : `supabase secrets set GOOGLE_DRIVE_SA_KEY="$(cat cle.json)" --project-ref <ref>`, puis supprimer le fichier local. Jamais dans le dépôt, une variable `VITE_*`, une PR, un commentaire ou un journal. Sans secret (ou secret illisible), `drive-media` répond 503 et n'appelle pas Google.
4. **Rotation** : créer une nouvelle clé dans la console GCP, mettre à jour `GOOGLE_DRIVE_SA_KEY`, vérifier qu'une miniature s'affiche, puis **supprimer l'ancienne clé** dans GCP. En cas de fuite : supprimer la clé tout de suite et retirer le partage du dossier.

Le code ne demande que le scope `drive.readonly` et n'appelle que `files.get` sur un id précis : jamais de liste ni de recherche dans le Drive.

---

## Lancer Ralph Loop

Vous avez **3 options** pour lancer le développement :

---

### ⭐ OPTION 1 : Projet Complet en Une Fois (Recommandé)

Cette commande lance Ralph Loop pour construire l'application complète (16 phases).

```bash
/ralph-loop "Tu es un développeur expert en React, TypeScript et Supabase. Implémente l'application BandManager en suivant TASKS.md étape par étape. Lis REQUIREMENTS.md pour les spécifications détaillées.

Pour chaque phase:
1) Implémente le code mobile-first (viewport 375px)
2) Écris les tests AVANT ou PENDANT le code
3) Vérifie que tout passe (tests + lint + build)
4) Commit avec message descriptif

Consulte mathieusab/gigator comme référence pour l'architecture et les patterns.

Si un test échoue, debug immédiatement.
Si bloqué après 3 tentatives, documente et continue.

Affiche <promise>BANDMANAGER_COMPLETE</promise> quand toutes les 16 phases sont terminées, tous les tests passent, et l'app est déployable." --max-iterations 150 --completion-promise "BANDMANAGER_COMPLETE"
```

**Durée estimée :** 150 itérations (~10-20h selon API)
**Coût estimé :** ~$500-800 API Claude
**Résultat :** Application complète prête à déployer

---

### OPTION 2 : Phase par Phase (Contrôle Maximum)

Lancez Ralph Loop pour chaque phase individuellement.

#### Phase 0 : Setup Initial

```bash
/ralph-loop "Implémente la Phase 0 de TASKS.md (Setup Initial du Projet). Lis REQUIREMENTS.md.

Tâches:
- Bootstrap Vite + React + TypeScript
- Configuration Tailwind + shadcn/ui
- Setup Supabase (migrations + RLS)
- Google OAuth
- PWA configuration
- Tests (Vitest + Playwright)

Mobile-first viewport 375px.
Vérifie que npm run build, npm run lint et npm test fonctionnent.

Affiche <promise>PHASE_0_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_0_COMPLETE"
```

#### Phase 1 : Authentification & Users

```bash
/ralph-loop "Implémente la Phase 1 de TASKS.md (Authentification & Gestion Utilisateurs). Lis REQUIREMENTS.md MODULE 1.

Tâches:
- Page login avec Google OAuth
- Protection des routes
- Gestion utilisateurs (admin only)
- Tests E2E auth

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_1_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_1_COMPLETE"
```

#### Phase 2 : Annuaire Lieux & Contacts

```bash
/ralph-loop "Implémente la Phase 2 de TASKS.md (Annuaire Lieux & Contacts). Lis REQUIREMENTS.md MODULE 2.

Tâches:
- CRUD Lieux avec géolocalisation Google Maps
- CRUD Contacts
- Association lieux ↔ contacts
- Recherche/filtrage
- Tests E2E

Mobile-first. Géocodage automatique.

Affiche <promise>PHASE_2_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_2_COMPLETE"
```

#### Phase 3 : Gestion des Concerts

```bash
/ralph-loop "Implémente la Phase 3 de TASKS.md (Gestion des Concerts). Lis REQUIREMENTS.md MODULE 3.

Tâches:
- Page liste concerts (à venir / passés)
- Formulaire concert avec horaires (portes, balance, début)
- Page détails concert
- Gestion des dépenses avec calcul bilan
- Pipeline de statuts (contacted → completed)
- Gestion captation (photo/vidéo/audio avec rémunération)
- Gestion parking (statut, adresse, code d'accès, prix)
- Gestion du lineup (ordre de passage avec horaires)
- Vue chronologique déroulement de la soirée
- Synchronisation captation/parking ↔ dépenses automatique

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_3_COMPLETE</promise> quand terminé." --max-iterations 40 --completion-promise "PHASE_3_COMPLETE"
```

#### Phase 3B : Gestion du Matériel

```bash
/ralph-loop "Implémente la Phase 3B de TASKS.md (Gestion du Matériel). Lis REQUIREMENTS.md MODULE 11.

Tâches:
- Migration tables equipment et concert_equipment (fichier dans supabase/migrations/, appliqué avec supabase db push --linked)
- Page inventaire matériel (Mon matériel / Matériel du groupe / Chez moi)
- Formulaire matériel (personnel/partagé)
- Page détails matériel
- Vue 'Qui a quoi chez soi' (répartition)
- RLS policies (personnel modifiable par propriétaire, partagé par admins)

Mobile-first. Tests obligatoires. Migrations par la CLI uniquement (supabase migration new, puis supabase db push --linked --dry-run et supabase db push --linked) ; MCP Supabase en lecture seule.

Affiche <promise>PHASE_3B_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_3B_COMPLETE"
```

#### Phase 3C : Préparation des Concerts

```bash
/ralph-loop "Implémente la Phase 3C de TASKS.md (Préparation des Concerts). Lis REQUIREMENTS.md MODULE 11.

Tâches:
- Association matériel ↔ concert
- Checklist de préparation (valider son matériel: Prêt/Problème/Manquant)
- Logique de permissions (propriétaire ou détenteur peut valider)
- Edge Function déclenchement automatique J-3
- Notifications Slack J-3 et J-1
- Badge et indicateurs UI (préparation en cours/complète/retard)

Mobile-first. Tests obligatoires. Utilise mcp__supabase-mcp__deploy_edge_function.

Affiche <promise>PHASE_3C_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_3C_COMPLETE"
```

#### Phase 4 : Calendrier & Carte

```bash
/ralph-loop "Implémente la Phase 4 de TASKS.md (Calendrier & Carte Interactive). Lis REQUIREMENTS.md MODULES 4 & 5.

Tâches:
- Page calendrier avec vue mois et navigation
- Concerts affichés comme événements clickables
- Page carte Google Maps interactive
- Pins pour chaque concert avec couleur selon statut
- InfoWindow au clic avec détails concert
- Filtres (statut, période)
- Gestion lieux sans coordonnées

Mobile-first. Gestures tactiles (swipe, pinch-zoom). Tests obligatoires.

Affiche <promise>PHASE_4_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_4_COMPLETE"
```

#### Phase 5 : Statistiques

```bash
/ralph-loop "Implémente la Phase 5 de TASKS.md (Statistiques). Lis REQUIREMENTS.md MODULE 6.

Tâches:
- Page dashboard statistiques avec KPIs
- Graphiques avec recharts (concerts/mois, revenus vs dépenses, répartition statuts)
- Filtres par période (mois, trimestre, année, tout)
- Calculs corrects incluant captation et parking

Mobile-first. Graphiques responsive. Tests obligatoires.

Affiche <promise>PHASE_5_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_5_COMPLETE"
```

#### Phase 6 : Intégration Gmail

```bash
/ralph-loop "Implémente la Phase 6 de TASKS.md (Intégration Gmail). Lis REQUIREMENTS.md MODULE 8.

Tâches:
- Configuration Gmail API avec provider_token
- Synchronisation threads Gmail
- Vue 'Emails à traiter' (lier à contact ou ignorer)
- Vue thread détaillé (read-only)
- Intégration dans page concert (voir emails du contact)
- Gestion token expiré

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_6_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_6_COMPLETE"
```

#### Phase 7 : Publications - Base

```bash
/ralph-loop "Implémente la Phase 7 de TASKS.md (Gestion Publications - Base). Lis REQUIREMENTS.md MODULE 7.

Tâches:
- Page liste publications (tabs: En revue, Validées, Publiées, Brouillons)
- Formulaire création publication (type, plateforme, date, description, hashtags)
- Création automatique version 1
- Page détails publication avec tabs (Contenu, Votes, Commentaires, Historique)

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_7_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_7_COMPLETE"
```

#### Phase 8 : Publications - Médias & Drive

```bash
/ralph-loop "Implémente la Phase 8 de TASKS.md (Publications - Médias & Drive). Lis REQUIREMENTS.md MODULE 7.

Tâches:
- Intégration Google Drive (Picker API)
- Upload médias depuis Drive (photos, vidéos, audio)
- Preview médias (thumbnail, video player, audio player)
- Intégration Spotify (recherche tracks, preview)
- Ajouter track Spotify à publication
- Drag & drop pour réordonner médias

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_8_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_8_COMPLETE"
```

#### Phase 9 : Publications - Correction Orthographe

```bash
/ralph-loop "Implémente la Phase 9 de TASKS.md (Publications - Correction Orthographe). Lis REQUIREMENTS.md MODULE 7.

Tâches:
- Intégration LanguageTool API
- Bouton 'Vérifier orthographe' dans description
- Affichage inline des erreurs (soulignement rouge)
- Suggestions de correction au survol
- Auto-détection langue par phrase
- Dictionnaire personnalisé (page settings + ignorer mots)

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_9_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_9_COMPLETE"
```

#### Phase 10 : Publications - Votes & Commentaires

```bash
/ralph-loop "Implémente la Phase 10 de TASKS.md (Publications - Votes & Commentaires). Lis REQUIREMENTS.md MODULE 7.

Tâches:
- Système de votes (5 boutons: 1-2-3-4-5, veto power sur vote 1)
- Validation items pour chaque élément (description, hashtags, médias)
- Vote négatif (1-2) oblige commentaire
- Auteur ne peut pas voter
- Calcul statut selon règles REQUIREMENTS.md
- Système commentaires avec fils de discussion
- Timestamps vidéo (capture + clic = déplace curseur)
- Blocage modifications si version en review/approved/refused

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_10_COMPLETE</promise> quand terminé." --max-iterations 35 --completion-promise "PHASE_10_COMPLETE"
```

#### Phase 11 : Publications - Versions & Calendrier

```bash
/ralph-loop "Implémente la Phase 11 de TASKS.md (Publications - Versions & Calendrier). Lis REQUIREMENTS.md MODULE 7.

Tâches:
- Système de versions (créer v2 si refusée, copier éléments approuvés)
- Historique versions dans tab dédié
- Séparation commentaires/votes par version
- Calendrier publications (vue calendrier, filtrer par plateforme/statut)
- Section 'Contenu publié' (historique read-only)

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_11_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_11_COMPLETE"
```

#### Phase 12 : Intégration Slack

```bash
/ralph-loop "Implémente la Phase 12 de TASKS.md (Intégration Slack). Lis REQUIREMENTS.md MODULE 9.

Tâches:
- Configuration Slack webhooks
- Page settings/slack pour configurer webhook et événements
- Notifications automatiques (concert créé, statut accepted, publication approved/published)
- Messages formatés avec titre, description, lien, emoji

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_12_COMPLETE</promise> quand terminé." --max-iterations 20 --completion-promise "PHASE_12_COMPLETE"
```

#### Phase 13 : PWA & Mobile Optimisations

```bash
/ralph-loop "Implémente la Phase 13 de TASKS.md (PWA & Mobile Optimisations). Lis REQUIREMENTS.md MODULE 10.

Tâches:
- Bottom bar navigation mobile (<768px)
- Sidebar navigation desktop
- Touch targets >= 44x44px
- Swipe entre tabs, pinch-zoom carte
- Service worker cache assets statiques
- Page /offline si pas de connexion
- PWA manifest complet (icons, theme_color, display standalone)
- Lighthouse PWA > 90

Mobile-first. Tests obligatoires.

Affiche <promise>PHASE_13_COMPLETE</promise> quand terminé." --max-iterations 25 --completion-promise "PHASE_13_COMPLETE"
```

#### Phase 14 : Tests E2E Complets & Qualité

```bash
/ralph-loop "Implémente la Phase 14 de TASKS.md (Tests E2E Complets & Qualité).

Tâches:
- Parcours E2E complet Gigator (lieu → contact → concert → dépenses → captation → parking → lineup → carte → calendrier → stats)
- Parcours E2E complet Matériel & Préparation (inventaire → association concert → checklist → notifications)
- Parcours E2E complet Validator (publication → médias → votes → versions → timestamps)
- Parcours E2E Gmail (sync → lier contact → voir depuis concert)
- Couverture tests unitaires > 80%
- Lighthouse: Performance > 85, Accessibility > 90, PWA > 90

Mobile-first. Tous tests doivent passer.

Affiche <promise>PHASE_14_COMPLETE</promise> quand terminé." --max-iterations 35 --completion-promise "PHASE_14_COMPLETE"
```

#### Phase 15 : CI/CD & Déploiement

```bash
/ralph-loop "Implémente la Phase 15 de TASKS.md (CI/CD & Déploiement).

Tâches:
- GitHub Actions CI (.github/workflows/ci.yml): lint, tests, build sur PR
- GitHub Actions Deploy (.github/workflows/deploy.yml): Workload Identity Federation, Cloud Run
- Dockerfile pour build
- Configuration GCP (Cloud Run europe-west1, port 8080)
- Variables d'environnement dans GCP
- Notification Slack du déploiement
- Documentation README.md complète

Utilise mcp__gcloud-mcp pour les commandes GCP.

Affiche <promise>PHASE_15_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_15_COMPLETE"
```

---

### OPTION 3 : MVP Rapide (Gigator Core uniquement)

Pour obtenir rapidement un MVP fonctionnel (sans les fonctionnalités Validator) :

```bash
/ralph-loop "Implémente le MVP de BandManager (Gigator uniquement):
- Phase 0: Setup
- Phase 1: Authentification
- Phase 2: Annuaire Lieux & Contacts
- Phase 3: Gestion Concerts avec dépenses
- Phase 4: Calendrier & Carte Google Maps
- Phase 5: Statistiques

Suis TASKS.md phases 0-5. Lis REQUIREMENTS.md modules 1-6.
Mobile-first. Tests obligatoires.

Affiche <promise>MVP_GIGATOR_COMPLETE</promise> quand terminé." --max-iterations 80 --completion-promise "MVP_GIGATOR_COMPLETE"
```

**Durée estimée :** 80 itérations (~6-10h)
**Coût estimé :** ~$300-500 API Claude
**Résultat :** Application Gigator fonctionnelle (concerts, lieux, contacts, carte, calendrier, stats)

---

## Pendant l'Exécution

### Ralph Loop va :

1. **Lire** REQUIREMENTS.md et TASKS.md
2. **Créer** la structure du projet (Vite, React, TypeScript)
3. **Configurer** Supabase, Google OAuth, PWA
4. **Implémenter** chaque module étape par étape
5. **Écrire** les tests (unitaires et E2E)
6. **Vérifier** que tout passe (lint, build, tests)
7. **Commiter** après chaque phase
8. **Continuer** jusqu'à complétion ou max-iterations

### Surveiller la Progression

Vous pouvez suivre la progression en regardant :

- **Commits Git** : Ralph Loop commit après chaque phase
- **Fichiers créés** : `src/`, `supabase/`, etc.
- **Messages** : Ralph Loop affiche son état dans la console
- **Tests** : `npm test` pour vérifier l'état actuel

### Annuler Ralph Loop

Si vous devez arrêter Ralph Loop avant la fin :

```bash
/cancel-ralph
```

---

## Après l'Exécution

Une fois Ralph Loop terminé :

### 1. Vérifier le Résultat

```bash
# Vérifier que tous les tests passent
npm test

# Vérifier que le build fonctionne
npm run build

# Vérifier le linting
npm run lint

# Lancer en mode développement
npm run dev
```

Ouvrez http://localhost:5173 dans votre navigateur.

### 2. Exécuter les Tests E2E

```bash
# Installer les navigateurs Playwright (si pas déjà fait)
npx playwright install

# Lancer les tests E2E
npm run test:e2e

# Ou en mode UI pour débugger
npm run test:e2e:ui
```

### 3. Initialiser Supabase (si pas fait par Ralph Loop)

```bash
# Démarrer Supabase local
npm run supabase:start
```

Pour appliquer des migrations sur Supabase cloud (prod), ne lancez jamais `npx supabase db push` directement : suivez la procédure avec garde-fous de `CLAUDE.md`, section « Migration history (BAR-70) » (base de test d'abord, `migration list`, contrôle d'empreinte, `--dry-run`, décision écrite de Hugo sur la tâche).

### 4. Tester l'Application

1. Créez un compte Google (ou utilisez le vôtre)
2. Connectez-vous à l'app
3. Explorez les modules :
   - Créez un lieu
   - Créez un contact
   - Créez un concert
   - Ajoutez une dépense
   - Voyez le concert sur la carte
   - Créez une publication (si module Validator implémenté)

### 5. PWA - Installer sur Mobile

1. Ouvrez l'app dans Chrome mobile (Android) ou Safari (iOS)
2. Cliquez "Ajouter à l'écran d'accueil"
3. L'app s'installe comme une vraie app native

---

## Tests E2E (Playwright) dans un run d'agent

Le conteneur de run n'a ni les bibliothèques système de Chromium ni **aucune police** (pas de
`/etc/fonts` ni de `/usr/share/fonts`). Il faut fournir les deux, avec le script de BAR-273
(détails dans la section suivante) :

```sh
env -u NODE_ENV npm ci                     # avec les dépendances de dev (Playwright)
bash scripts/playwright-userland-deps.sh   # une fois par run : bibliothèques ET polices
source ~/.cache/pw-userland/env.sh         # dans chaque shell : LD_LIBRARY_PATH ET FONTCONFIG_FILE
npx playwright test e2e/profile.spec.ts --reporter=list
```

- **Une fois par run, pas par conteneur** : `HOME` est propre à chaque run (`/tmp/paperclip-ai-…`),
  donc le cache `~/.cache/pw-userland` ne passe pas d'un run à l'autre. Relancez le script à chaque
  run (20 s à 1 min). La ligne `rm: cannot remove '/var/cache/apt/archives/partial/*.deb':
  Permission denied` est sans effet : seule compte la dernière, `OK : … paquets extraits`.

- **Ne posez jamais `LD_LIBRARY_PATH` seul**, par exemple vers des bibliothèques extraites à la
  main dans `/tmp` par un autre run. Chromium démarre, mais sans aucune police. Il ignore alors
  la saisie (`fill`, `type`, `press`) dans un champ, même avec les polices web de l'app (Inter et
  Outfit, servies par l'app depuis BAR-1192) : aucun événement `input`, la valeur ne change pas, et
  le test échoue 30 s plus tard, par exemple sur un bouton « Enregistrer » resté désactivé. Les
  tests sans saisie passent : les échecs ont l'air instables. C'est la cause de BAR-1019 (6 échecs
  sur `profile.spec.ts` en local, alors que la CI était verte).
- `e2e/global-setup.ts` le vérifie avant les tests : sans police locale, le run s'arrête tout de
  suite avec ce rappel.
- La CI n'est pas concernée : elle installe les dépendances système de Chromium, polices
  comprises (`npx playwright install --with-deps chromium`, ou `install-deps` si le navigateur
  est en cache).
- Hors CI, Playwright réutilise sans prévenir un serveur déjà en écoute sur le port 5173
  (`reuseExistingServer`). Les runs d'agent partagent le même conteneur : vérifiez que le port est
  libre avant de lancer (`lsof -nP -iTCP:5173 -sTCP:LISTEN`). Sinon, vos tests visent peut-être le
  code d'un autre dossier.

---

## Captures mobile 375 px (clair et sombre) dans un run d'agent

Les PR d'écran doivent joindre une capture 375 px en thème clair et en thème sombre.
Le conteneur de run n'a pas les bibliothèques système de Chromium (libnss3, libgbm, libX11…)
et les agents n'ont pas root : `npx playwright install --with-deps` échoue. Le script
`scripts/playwright-userland-deps.sh` télécharge les paquets Debian nécessaires et les extrait
dans `~/.cache/pw-userland`, sans rien installer dans le système (BAR-273).

```sh
# 1. Une fois par run (~1 min ; HOME est propre au run, voir la section précédente)
bash scripts/playwright-userland-deps.sh
# 2. Dans chaque shell qui lance Chromium
source ~/.cache/pw-userland/env.sh
# 3. Captures 375 px clair + sombre (thème forcé via la clé localStorage `theme`),
#    depuis la racine du dépôt ou du worktree à photographier (base de TEST uniquement, jamais la prod).
#    scripts/with-vite.sh lance Vite, attend qu'il réponde, exécute la commande puis arrête Vite
#    à coup sûr, même en cas d'erreur ; la commande reçoit CAPTURE_BASE_URL=http://localhost:<port>.
bash scripts/with-vite.sh --port 5199 -- sh -c '
  node scripts/capture-375.mjs "$CAPTURE_BASE_URL/login" /tmp/captures &&
  node scripts/capture-375.mjs "$CAPTURE_BASE_URL/decisions" /tmp/captures /tmp/session.json'
#    (page connectée : 3e argument = storageState Playwright d'une session de la base de test)
# Les tests E2E fonctionnent aussi après le `source` : voir la section précédente
```

- **Ne lancez plus Vite avec `npx vite … &` puis `kill $!`** (BAR-978) : `$!` est le PID de
  `npm exec`, pas celui de Vite. Le `kill` arrête npm, Vite survit (rattaché au PID 1) et garde
  le port. Au lancement suivant, `--strictPort` fait échouer le nouveau Vite, mais l'ancien
  répond toujours : la capture montre **l'ancienne version**, sans erreur visible.
  `with-vite.sh` refuse de démarrer si le port est déjà en écoute (il affiche alors le PID et le
  dossier du serveur en place), lance Vite dans son propre groupe de processus (`setsid`),
  vérifie que c'est bien lui qui répond, puis arrête tout le groupe (`kill -- -<PGID>`).
- La commande tourne elle aussi dans son propre groupe, arrêté en entier à la sortie (Ctrl-C,
  SIGTERM, erreur ou fin normale) : les petits-enfants (`node capture-375.mjs`, son Chromium,
  un `&` oublié dans `sh -c`) ne restent pas en arrière-plan. Contrepartie : la commande n'a pas
  de terminal de contrôle ; sans effet sur les captures ni sur `npx playwright test`, mais
  n'utilisez pas le script pour `playwright test --ui` ou `--debug`.
- La ligne `Vite PID … — <dossier> @ <branche> <commit>` du script indique la version servie :
  vérifiez-la, surtout pour des captures « avant / après » faites dans deux worktrees.
  Utilisez un port différent par worktree si deux runs capturent en même temps.
- Pour vérifier un port à la main, `/proc/net/tcp` ne suffit pas : Vite écoute sur `localhost`
  en IPv6 (`::1`), visible dans `/proc/net/tcp6`. `lsof -nP -iTCP:5199 -sTCP:LISTEN` montre les deux.
- Vite orphelin d'un ancien run : `ps -eo pid,pgid,etime,args | grep [v]ite`, puis, s'il est à vous,
  `kill -- -<PGID>` (tout le groupe, pas seulement `npm exec`).

- **Pleine page : les éléments fixes restent en bas (BAR-979).** En `fullPage`, Chromium dessine
  les éléments `position: fixed` (barre de navigation, barres d'action, notifications) là où ils
  sont dans la fenêtre, vers 812 px. Sur une page plus haute, ils tombent au milieu, par-dessus
  le contenu. `capture-375.mjs` agrandit donc la fenêtre à la hauteur de la page le temps de la
  prise de vue (`scripts/capture-full-page.mjs`). Ces éléments reviennent en bas, comme après un
  défilement jusqu'en bas. Les masquer les retirerait de la capture. Les passer en `absolute` ne
  change rien : ils restent à 812 px du haut, et l'image est la même.
  - Dans un script de capture temporaire (avec interactions), importez `screenshotFullPage` de ce
    module au lieu d'appeler `page.screenshot({ fullPage: true })`.
  - Pour une notification ou une boîte de dialogue, capturez la seule fenêtre (`page.screenshot()`
    sans `fullPage`) : c'est ce que voit le téléphone.
- **`NODE_ENV=production` dans les runs d'agent : deux pièges.**
  - `npm ci` n'installe pas les dépendances de dev (Vitest, Playwright…) : lancez
    `env -u NODE_ENV npm ci`. Sinon `playwright-userland-deps.sh` échoue (`npx --no-install playwright`).
  - Vite sert `import.meta.env.DEV` à `false` : le harnais `?__e2e` est coupé et la page demande
    une connexion (BAR-74). `playwright.config.ts` corrige cela pour `npx playwright test`, mais
    pas `with-vite.sh`. Préfixez la commande avec les valeurs factices, non secrètes, de
    `playwright.config.ts` :
    `NODE_ENV=development VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=e2e-placeholder-anon-key bash scripts/with-vite.sh -- …`

- Les captures sortent en `<page>-375-light.png` / `<page>-375-dark.png` : les joindre à la PR,
  ne pas les commiter (`/captures/` est ignoré par git).
- Sans `.env`, l'app a besoin au minimum de `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`
  (ou `VITE_SUPABASE_PUBLISHABLE_API_KEY`) de la base de test pour démarrer ; une valeur factice suffit pour les pages publiques (connexion).
- Erreur `version 'XZ_5.4' not found` : un `LD_LIBRARY_PATH` du conteneur gêne `dpkg-deb` ;
  le script l'ignore déjà pour apt/dpkg.

---

## Vote anonyme : règles d'exploitation (C11, BAR-411)

Le vote anonyme des Décisions (lot 5, BAR-407) promet aux membres que **personne ne voit leur choix dans l'application, administrateurs compris**. L'application tient cette promesse : compteurs seuls, rangés dans un schéma que l'API n'expose pas, et résultat publié seulement après la clôture. Une personne qui a un accès technique à la base pourrait en revanche la contourner. Les règles ci-dessous s'appliquent à toute l'équipe, agents compris. Elles reprennent la condition C11 de l'avis sécurité de Charles (BAR-119).

### Règle 1 : aucune copie de données de vote de la prod

Aucune donnée de vote réelle ne quitte la prod (`vxjavwfqbtmaqayukaan`), quel que soit le mode du vote, nominatif ou anonyme. C'est interdit vers :
- la base de test (`fjicharmrcxzngaacgke`) ;
- une branche Supabase ;
- un poste local (fichier, base locale, PGlite, capture d'écran de résultats bruts).

Cela vise notamment `supabase db dump` avec données (`--data-only`, `pg_dump` sans `--schema-only`), l'export CSV du tableau de bord, un seed construit à partir de la prod et le collage de résultats de requête dans une tâche ou une PR.

Restent autorisées les lectures du **schéma** : `supabase migration list --linked`, `supabase db dump` sans `--data-only` (la commande ne sort que le schéma par défaut ; l'option `--schema-only` n'existe pas dans le CLI Supabase), la requête d'empreinte `supabase/tests/harness/schema_fingerprint.sql`, les conseillers (advisors). Les données de recette sont toujours synthétiques (`supabase/tests/seed/`, comptes `@bandmanager.test`).

### Règle 2 : personne ne lit les compteurs anonymes en prod

Les tables de compteurs du vote anonyme (schéma non exposé créé par la migration du lot 5) ne se lisent **jamais** directement en prod, ni pendant ni après le vote. Cela vaut par toutes les voies :
- éditeur SQL, Table Editor ou tout autre écran du tableau de bord ;
- l'assistant IA du tableau de bord Supabase ;
- `psql` ou `supabase db` ;
- MCP `execute_sql`, Composio ;
- `pageinspect`, lecture des journaux WAL ;
- les statistiques du planificateur sur ce schéma (`pg_stats`, `pg_statistic`, `pg_stats_ext`, `pg_statistic_ext_data`) : après un `ANALYZE`, manuel ou lancé par l'autovacuum, elles contiennent des valeurs de colonnes (valeurs fréquentes, histogrammes), donc des valeurs de compteurs, même pendant le vote ;
- les statistiques cumulatives sur ce schéma (`pg_stat_*_tables`, `pg_statio_*_tables`).

Le seul résultat légitime, même après la clôture, est celui que publie l'application. Sous le seuil de 3 votants, ce résultat se limite au nombre de participants.

Restent autorisés :
- la lecture du catalogue : droits, triggers, `pg_publication_tables`, empreinte du schéma. Les vues de statistiques (`pg_stats`, `pg_statistic`, `pg_stats_ext`, `pg_statistic_ext_data`, `pg_stat_*_tables`, `pg_statio_*_tables`) en sont exclues pour le schéma des compteurs ;
- la liste des participations, que les membres voient déjà dans l'app ;
- les journaux d'erreurs des RPC. Exigence pour les RPC du vote (BAR-410, vérifiée en revue) : aucune n'écrit de valeur de bulletin dans un message d'erreur ni dans un journal.

Les contrôles d'après mise en production passent par l'écran, jamais par une lecture des compteurs. Si un incident semble exiger de toucher à ces tables, on s'arrête et on le signale sur la tâche : il faut la relecture de Charles et la décision écrite de Hugo.

### Règle 3 : installer `pg_graphql` oblige à rejouer l'attaque A2

L'extension `pg_graphql` est absente de la prod et de la base de test (relevé du 17/12/2026). Si quelqu'un l'installe, sur l'une ou l'autre base, il faut **rejouer l'attaque A2 du lot 5** (`POST /graphql/v1` : introspection et requête sur les décisions, plan de test de BAR-412, §5) et obtenir l'accord de Charles **avant la mise en service** (avant de laisser l'extension active en prod).

La protection des compteurs reste le `REVOKE` de C2 (schéma non exposé, aucun droit pour `anon`, `authenticated` et `service_role`). L'absence de l'extension n'est pas une protection : A2 vérifie justement que le `REVOKE` tient aussi par GraphQL.

### Règle 4 : journalisation et délais de l'API sous revue sécurité

Aucun changement des réglages de journalisation de Postgres ni des délais des rôles de l'API Data sans revue sécurité de Charles.

### Bulletins Mentions, Classer et Élimination (lot 6, BAR-877)

Mêmes bulletins en nominatif (`cast_decision_ballot`) et en anonyme (`cast_anonymous_ballot`) : `{"mentions": {"<option_id>": 0..5}}` pour Mentions, `{"ranking": ["<option_id>", …]}` pour Classer et Élimination, toujours complets (toutes les options). **Clés JSON en double** dans un bulletin Mentions : le type `jsonb` les fusionne avant l'appel et garde la dernière valeur, l'option reçoit donc une seule mention. C'est accepté (avis sécurité BAR-878 §4) : la base ne peut pas les voir, et elles ne donnent aucun poids en plus. Même règle pour les nombres `1e0` et `-0`, lus `1` et `0` ; `1.0`, `"1"`, `true` et un identifiant écrit autrement que sa forme canonique sont refusés.

### Document interne : limites et accès à la prod

Les limites du vote anonyme et la liste des accès au projet Supabase de production ne sont pas dans le dépôt. Elles sont tenues dans un document interne : tâche **BAR-411**, document **`acces-prod-vote-anonyme`**. Tom le met à jour à chaque changement : nouvel agent, nouvelle connexion, nouveau membre de l'organisation ou changement de plan. Ces informations ne reviennent pas dans le dépôt.

Le texte présenté aux membres est celui de l'arbitrage A7 de BAR-407 : il est fixé mot pour mot, et toute modification repasse par Charles.

---

## Dépannage

### Ralph Loop ne démarre pas

- Vérifiez que le plugin est installé : `/plugin list`
- Vérifiez que vous êtes dans le bon répertoire : `pwd`
- Vérifiez les permissions : Ralph Loop a-t-il accès au dossier ?

### Ralph Loop tourne en boucle sans progresser

- **Annulez** : `/cancel-ralph`
- **Vérifiez TASKS.md** : Peut-être une tâche est bloquée
- **Vérifiez les logs** : Lisez les erreurs dans la console
- **Relancez** : Avec un prompt plus spécifique ou une phase isolée

### Erreurs de Build

```bash
# Nettoyez et réinstallez
rm -rf node_modules .next dist
npm install
npm run build
```

### Erreurs Supabase

```bash
# Reset DB locale
npm run supabase:reset

# Ou corriger par une nouvelle migration (jamais en SQL direct, BAR-1153)
npx supabase migration new fix_schema
```

#### 403 Forbidden sur `app_users` (permission denied)

Symptômes typiques :

- Requête `GET /rest/v1/app_users?...` en **403 Forbidden**
- Console : `permission denied for table users` ou `permission denied for table app_users`

Cause : les rôles PostgREST (`anon` / `authenticated`) n'ont pas les **GRANT** nécessaires et/ou les **policies RLS** ne sont pas configurées.

Fix : les droits et politiques attendus sont dans la migration de référence [supabase/migrations/20261204190919_baseline_prod.sql](supabase/migrations/20261204190919_baseline_prod.sql) (BAR-70).

- Supabase Local : `npm run supabase:reset` (rejoue `supabase/migrations/` + `seed.sql`)
- Supabase Cloud : ne rien coller à la main en prod ; voir « Migration history » dans [CLAUDE.md](CLAUDE.md) et attendre la décision écrite de Hugo sur la tâche (circuit de revue passé)

### Erreurs Google OAuth

- Si vous voyez : `{ "code": 400, "error_code": "validation_failed", "msg": "Unsupported provider: provider is not enabled" }`
   - Activez Google dans Supabase : **Authentication → Providers → Google → Enable**
   - Renseignez **Client ID** et **Client Secret** (Google Cloud Console)
   - Dans Google Cloud Console → OAuth 2.0 Client → **Authorized redirect URIs**, ajoutez :
      - `https://<VOTRE_PROJECT_REF>.supabase.co/auth/v1/callback`
   - Dans Supabase : **Authentication → URL Configuration**
      - Vérifiez le **Site URL** (ex: `http://localhost:5173` en dev)
      - Ajoutez vos URLs dans **Additional Redirect URLs** si nécessaire (ex: `http://localhost:5173/**`)
- Vérifiez que les redirect URIs sont configurés dans Google Cloud Console
- Vérifiez que les scopes sont activés (Gmail, Drive)

### Recette Google (Drive, Gmail) sur une préversion Vercel

Non concerné : la connexion à l'app (Supabase Auth). Ce point ne touche que Drive et Gmail, qui suivent deux flux différents. Chaque branche Vercel a sa propre URL, et Google n'accepte pas de joker `*.vercel.app`.

**Drive (sélecteur, flux navigateur `initTokenClient`)**
- Symptôme : `Erreur 400 : origin_mismatch`.
- Réglage en cause : « Origines JavaScript autorisées » du client OAuth (console Google).

**Gmail (fonction edge `gmail-auth`, flux serveur)**
- Aucune origine JavaScript n'est en jeu. Deux réglages doivent contenir l'origine exacte :
  - le secret des fonctions edge `ALLOWED_ORIGINS` (Supabase). Sans lui : `Invalid redirect_uri` renvoyé par `gmail-auth` ;
  - `<origine>/settings/gmail-callback` dans les « URI de redirection autorisés » du client OAuth. Sans lui : `redirect_uri_mismatch`.
- Si `ALLOWED_ORIGINS` est vide, seuls `band-manager.org`, `www.band-manager.org` et `localhost:5173` / `127.0.0.1:5173` sont acceptés. S'il est renseigné, il **remplace** cette liste par défaut (il ne la complète pas). On ne présume pas qu'une URL Vercel (même l'alias `dev`) est autorisée : en cas de doute, demander à Tom de vérifier le secret.

Règle :
- **Par défaut**, la recette Drive se fait sur l'alias stable de `dev` après fusion de la PR (`https://bandmanager-git-dev-mathieusabs-projects.vercel.app`). Sur la préversion de branche, on recette tout le reste et on note « recette Google : après fusion » dans la PR. Pour Gmail, la recette se fait sur une origine dont Tom a confirmé la présence dans les deux réglages ci-dessus. À défaut, sur `band-manager.org` ou en local.
- **Exception** : si une recette Google doit précéder la fusion, demander à Tom (action humaine) d'ajouter l'origine exacte de la préversion. Pour Drive, il l'ajoute aux origines JavaScript. Pour Gmail, il renseigne dans `ALLOWED_ORIGINS` la **liste complète** (valeur actuelle, ou origines par défaut si le secret est vide, + l'origine de la préversion) — n'y mettre que la préversion casserait Gmail en production — et ajoute l'URI de redirection `/settings/gmail-callback`. Une fois la recette faite, retirer ces ajouts et remettre `ALLOWED_ORIGINS` à sa valeur précédente.
- Aucun agent ne modifie la console Google, les secrets Supabase ni les variables Vercel. Aucun identifiant de client ni secret dans le dépôt, les PR ou les tâches.

### Liens d'e-mail de connexion : vérification sur la base de test, sans e-mail (BAR-1182)

`scripts/verif-liens-email-test.mjs` rejoue dans Chromium, avec de **vrais liens**, les sessions ouvertes par « mot de passe oublié » et par la confirmation d'inscription : aiguillage vers le nouveau mot de passe, fermeture de la session du lien, jeton de rafraîchissement refusé ensuite. Les liens viennent de l'API d'administration de Supabase Auth (`generate_link`), sans envoi d'e-mail : la vérification ne dépend donc pas du fournisseur d'envoi.

- **Base de test seulement** (ou Supabase local) : le script refuse toute autre base. Il lui faut la clé service de Test, donc un agent qui écrit dans Supabase (Karim, Jerome). La clé reste en mémoire ; le script n'affiche ni jeton, ni clé, ni mot de passe.
- L'appli est servie en local par `scripts/with-vite.sh`, branchée sur Test (les préversions Vercel demandent une connexion Vercel). Commande complète en tête du script ; étapes Chromium dans « Tests E2E (Playwright) dans un run d'agent ».
- **CLI Supabase** : sans les clés dans l'environnement, le script prend la CLI du dépôt (`node_modules/.bin/supabase`, dépendance de dev), sinon celle du `PATH`. Le conteneur de run n'en a pas dans le `PATH` : pour une commande à la main, utilisez `npx supabase …` (BAR-1234).
- Deux comptes jetables `@example.com` sont créés puis supprimés, même en cas d'échec ou d'arrêt (Ctrl-C, ou SIGTERM quand `with-vite.sh` est arrêté). Après son SIGTERM, `with-vite.sh` laisse 5 s avant SIGKILL : c'est assez quand la base répond normalement. Les adresses des comptes sont affichées au début. Si la ligne `Comptes jetables supprimés` manque ou n'est pas `2/2` (base lente, arrêt forcé, second Ctrl-C), supprimez-les sur Test (Karim, Jerome).
- Le script indique aussi l'adresse de retour retenue par le serveur : la Site URL veut dire que `redirect_to` n'est pas dans les URL de redirection autorisées.
- **Après une modification du script**, rejouez-le d'abord en local contre le faux Supabase Auth `scripts/verif-liens-email-faux-auth.mjs` (mode d'emploi en tête du fichier), avant de le relancer sur Test (BAR-1267). Attendu :
  - sans option : 10 vérifications sur 10 ;
  - avec `--panne put-user`, qui fait échouer B au milieu : B noté en échec, C joué, comptes supprimés, bilan `NON CONFORME`, code 1.

### Tests échouent

- Ralph Loop essaie de les corriger automatiquement
- Si persistant, lisez les erreurs : `npm test -- --reporter=verbose`
- Corrigez manuellement ou relancez Ralph Loop sur la phase spécifique

---

## Configuration Avancée

### MCP Servers (Model Context Protocol)

Ralph Loop **DOIT** utiliser les MCP servers connectés pour interagir avec les services externes. Les MCP offrent une meilleure intégration, gestion des erreurs et sécurité que les commandes bash.

#### Quand Utiliser les MCP (OBLIGATOIRE)

**Claude doit TOUJOURS privilégier les MCP aux commandes bash pour ces tâches :**

| Tâche | MCP à utiliser | Au lieu de |
|-------|----------------|------------|
| Requêtes SQL de **lecture** (diagnostic, empreinte) | `mcp__supabase-mcp__execute_sql` | `psql` ou scripts SQL manuels |
| Créer une PR | `mcp__github-mcp__create_pull_request` | `gh pr create` |
| Gérer les issues | `mcp__github-mcp__create_issue` | `gh issue create` |
| Déployer sur GCP | `mcp__gcloud-mcp__run_gcloud_command` | `gcloud` directement |
| Lister les tables DB | `mcp__supabase-mcp__list_tables` | Requêtes manuelles |
| Générer types TS | `mcp__supabase-mcp__generate_typescript_types` | Scripts manuels |

#### MCP Supabase - Utilisation Détaillée

**Le MCP Supabase sert à lire, jamais à modifier une base (BAR-1153)**, sur la base de test comme en prod :
- `execute_sql` (MCP ou Composio) en **lecture seule** : diagnostic, contrôles, empreinte du schéma. Jamais de DDL, de DML ni d'écriture dans l'historique des migrations par cette voie.
- **Plus d'`apply_migration` MCP** : il enregistre sa propre version et désaligne l'historique.
- Toute modification de base = un fichier `supabase/migrations/YYYYMMDDHHMMSS_nom.sql` (créé avec `npx supabase migration new <nom>` ou à la main, horodatage unique), relu en PR, puis appliqué avec la CLI depuis un dossier lié au bon projet : `supabase db push --linked --dry-run`, puis `supabase db push --linked`. Base de test d'abord, prod ensuite (procédure : `CLAUDE.md`, « Migration history »).
- Un retour arrière = une **nouvelle migration qui annule**. Un historique faux (SQL inchangé) se corrige avec `supabase migration repair --linked` : autorisé sur la base de test ; en prod, seulement sur décision écrite de Hugo sur la tâche, `--dry-run` collé avant et après.
- **Pas de SQL direct destructif** (`DROP`, `DELETE`, `TRUNCATE`, `UPDATE` sans `WHERE`) : Supabase ouvrirait une carte de confirmation à l'utilisateur et le travail resterait bloqué. Si un cas ne peut vraiment se faire qu'ainsi : l'écrire sur la tâche avec la raison, demander à Tom, regrouper le tout en une seule carte, ouverte seulement après sa réponse.

```
# Créer une migration (puis la remplir, la relire en PR et l'appliquer avec supabase db push --linked)
npx supabase migration new create_users_table

# Exécuter une requête de lecture
mcp__supabase-mcp__execute_sql(query: "SELECT * FROM users")

# Consulter la documentation Supabase
mcp__supabase-mcp__search_docs(graphql_query: "{ searchDocs(query: \"RLS policies\") { nodes { title href content } } }")

# Vérifier les problèmes de sécurité (IMPORTANT après chaque migration)
mcp__supabase-mcp__get_advisors(type: "security")

# Générer les types TypeScript (après modifications de schéma)
mcp__supabase-mcp__generate_typescript_types()
```

#### MCP GitHub - Utilisation Détaillée

```
# Créer une branche
mcp__github-mcp__create_branch(owner: "user", repo: "bandmanager", branch: "feature/auth")

# Pousser des fichiers
mcp__github-mcp__push_files(owner: "user", repo: "bandmanager", branch: "main", files: [...], message: "feat: add auth")

# Créer une PR
mcp__github-mcp__create_pull_request(owner: "user", repo: "bandmanager", title: "Add auth", head: "feature/auth", base: "main")
```

#### MCP GCloud - Utilisation Détaillée

```
# Déployer sur Cloud Run
mcp__gcloud-mcp__run_gcloud_command(args: ["run", "deploy", "bandmanager", "--image", "..."])

# Lister les services
mcp__gcloud-mcp__run_gcloud_command(args: ["run", "services", "list"])
```

#### Installer les MCP (si pas déjà configurés)

```bash
# GitHub MCP (pour PRs, issues)
npm install -g @modelcontextprotocol/server-github

# Supabase MCP (lecture : requêtes, advisors, types — pas les migrations)
npm install -g @modelcontextprotocol/server-supabase

# Google MCP (pour Drive, Gmail, Maps)
npm install -g @modelcontextprotocol/server-google
```

#### Configurer les MCP dans Claude Code

Ajoutez dans `.mcp.json`

Redémarrez Claude Code pour charger les MCP.

---

## Personnalisation

### Modifier les Spécifications

Si vous voulez changer quelque chose :

1. **Modifiez [REQUIREMENTS.md](REQUIREMENTS.md)** avec vos besoins
2. **Modifiez [TASKS.md](TASKS.md)** en conséquence
3. **Relancez Ralph Loop** avec le prompt mis à jour

### Ajouter une Fonctionnalité

1. Ajoutez la fonctionnalité à [REQUIREMENTS.md](REQUIREMENTS.md) (nouveau module ou extension)
2. Ajoutez les tâches correspondantes à [TASKS.md](TASKS.md)
3. Lancez Ralph Loop avec un prompt ciblé :

```bash
/ralph-loop "Ajoute la fonctionnalité X au projet BandManager. Lis REQUIREMENTS.md section Y. Implémente selon TASKS.md. Mobile-first. Tests obligatoires. Affiche <promise>FEATURE_X_COMPLETE</promise> quand terminé." --max-iterations 20 --completion-promise "FEATURE_X_COMPLETE"
```

---

## Conseils pour de Meilleurs Résultats

### ✅ Bonnes Pratiques

1. **Soyez spécifique** dans vos prompts Ralph Loop
2. **Utilisez --max-iterations** pour éviter boucles infinies (recommandé : 30-50 par phase)
3. **Commitez régulièrement** (Ralph Loop le fait automatiquement)
4. **Testez après chaque phase** au lieu d'attendre la fin
5. **Lisez REQUIREMENTS.md et TASKS.md** avant de lancer
6. **Mobile-first toujours** : Vérifiez viewport 375px en priorité
7. **Consultez gigator** comme référence : https://github.com/mathieusab/gigator

### ❌ À Éviter

1. ❌ Prompts trop vagues ("fais l'app")
2. ❌ Pas de completion-promise (→ boucle infinie)
3. ❌ Modifier du code pendant que Ralph Loop tourne
4. ❌ Trop d'iterations (>200 peut être très long et coûteux)
5. ❌ Ignorer les erreurs de tests

---

## Coûts Estimés (API Claude)

Basé sur des projets similaires avec Ralph Loop :

| Approche | Itérations | Temps estimé | Coût API Claude |
|----------|------------|--------------|-----------------|
| **MVP Gigator (Phases 0-5)** | ~80 | 6-10h | $300-500 |
| **Projet Complet (16 phases)** | ~150 | 10-20h | $500-800 |
| **Phase individuelle** | ~25-30 | 1-3h | $30-80 |

**Notes :**
- Coûts approximatifs avec Claude Sonnet 4.5
- Temps dépend de la vitesse d'API et complexité
- Plus d'iterations = plus de coût mais aussi plus de qualité/raffinement
- Utiliser Haiku pour phases simples peut réduire coûts

---

## Déploiement

Une fois l'app terminée, déployez-la :

### Option A : Vercel (Recommandé pour rapidité)

```bash
# Installer Vercel CLI
npm install -g vercel

# Déployer
vercel

# Configurer les variables d'environnement dans Vercel Dashboard
```

> **Les préversions utilisent la base de test (BAR-117).** Dans Vercel, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` et `VITE_SUPABASE_PUBLISHABLE_API_KEY` existent en deux exemplaires : cible `preview` → base « Band Manager – Test » (`fjicharmrcxzngaacgke`), cibles `production` + `development` → base de prod (`vxjavwfqbtmaqayukaan`). Pour modifier l'une de ces variables, éditer **uniquement** l'enregistrement de la cible voulue, sans changer les cases cochées de l'autre ; toute modification côté production se fait sur décision écrite de Hugo ; une valeur secrète (création, rotation) reste à l'utilisateur via Tom.

### Option B : Google Cloud Platform

Utilisez les GitHub Actions créées par Ralph Loop en Phase 15 :

1. Configurez secrets GitHub (GCP_PROJECT_ID, GCP_SERVICE_ACCOUNT_KEY, etc.)
2. Merge vers `main` → déploiement automatique
3. Notification Slack du déploiement

---

## Ressources

- **Ralph Loop Documentation** : https://github.com/anthropics/claude-code/blob/main/plugins/ralph-wiggum/README.md
- **Gigator (référence)** : https://github.com/mathieusab/gigator
- **Validator (référence)** : https://github.com/mathieusab/validator
- **Supabase Docs** : https://supabase.com/docs
- **Google Maps API** : https://developers.google.com/maps/documentation
- **React 19 Docs** : https://react.dev/
- **Vite Docs** : https://vite.dev/

---

## Support

Si vous rencontrez des problèmes :

1. **Consultez [TASKS.md](TASKS.md)** pour voir quelle tâche est bloquée
2. **Lisez les erreurs** dans la console Claude Code
3. **Consultez les logs** de Ralph Loop
4. **Annulez et relancez** avec prompt plus précis
5. **Demandez de l'aide** à la communauté Claude Code

---

## Prochaines Étapes

Prêt à démarrer ? **Choisissez une option** :

### 🚀 Option 1 : Projet Complet (Recommandé)

```bash
/ralph-loop "Tu es un développeur expert en React, TypeScript et Supabase. Implémente l'application BandManager en suivant TASKS.md étape par étape. Lis REQUIREMENTS.md pour les spécifications détaillées. Pour chaque phase: 1) Implémente le code mobile-first (viewport 375px), 2) Écris les tests AVANT ou PENDANT le code, 3) Vérifie que tout passe (tests + lint + build), 4) Commit avec message descriptif. Consulte mathieusab/gigator comme référence. Si un test échoue, debug immédiatement. Affiche <promise>BANDMANAGER_COMPLETE</promise> quand toutes les 16 phases sont terminées et que tous les tests passent." --max-iterations 150 --completion-promise "BANDMANAGER_COMPLETE"
```

### ⚡ Option 2 : MVP Rapide (Gigator uniquement)

```bash
/ralph-loop "Implémente le MVP de BandManager (Gigator uniquement): Phase 0-5 de TASKS.md. Lis REQUIREMENTS.md modules 1-6. Mobile-first. Tests obligatoires. Affiche <promise>MVP_GIGATOR_COMPLETE</promise> quand terminé." --max-iterations 80 --completion-promise "MVP_GIGATOR_COMPLETE"
```

### 🎯 Option 3 : Phase par Phase

Commencez par :

```bash
/ralph-loop "Implémente la Phase 0 de TASKS.md (Setup Initial du Projet). Lis REQUIREMENTS.md. Vérifie que npm run build, npm run lint et npm test fonctionnent. Mobile-first viewport 375px. Affiche <promise>PHASE_0_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_0_COMPLETE"
```

---

Bonne chance avec votre projet BandManager ! 🎸✨

**Date de création** : 2026-01-23
**Version** : 0.1.0
