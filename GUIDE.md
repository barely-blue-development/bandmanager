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
   - Geocoding API
4. Créez des credentials OAuth 2.0
5. Configurez l'écran de consentement OAuth
6. Créez une clé API pour Google Maps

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
VITE_SPOTIFY_CLIENT_SECRET=def456...

# LanguageTool (OPTIONNEL - API publique gratuite par défaut)
VITE_LANGUAGETOOL_API_URL=https://api.languagetool.org/v2

# Slack (OPTIONNEL)
VITE_SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
```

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

#### Phases 3-15 : Continuez de la même façon

Consultez [TASKS.md](TASKS.md) pour les détails de chaque phase.

**Pour chaque phase :**
```bash
/ralph-loop "Implémente la Phase X de TASKS.md. Lis REQUIREMENTS.md MODULE Y. Mobile-first. Tests obligatoires. Affiche <promise>PHASE_X_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_X_COMPLETE"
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

# Ou migrer vers Supabase cloud
npx supabase db push
```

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

# Ou recréer migration
npx supabase migration new fix_schema
```

### Erreurs Google OAuth

- Vérifiez que les redirect URIs sont configurés dans Google Cloud Console
- Vérifiez que les scopes sont activés (Gmail, Drive)
- Vérifiez que le provider est activé dans Supabase Dashboard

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
| Migrations Supabase | `mcp__supabase-mcp__apply_migration` | `npx supabase migration` |
| Requêtes SQL | `mcp__supabase-mcp__execute_sql` | `psql` ou scripts SQL manuels |
| Créer une PR | `mcp__github-mcp__create_pull_request` | `gh pr create` |
| Gérer les issues | `mcp__github-mcp__create_issue` | `gh issue create` |
| Déployer sur GCP | `mcp__gcloud-mcp__run_gcloud_command` | `gcloud` directement |
| Lister les tables DB | `mcp__supabase-mcp__list_tables` | Requêtes manuelles |
| Générer types TS | `mcp__supabase-mcp__generate_typescript_types` | Scripts manuels |

#### MCP Supabase - Utilisation Détaillée

```
# Appliquer une migration (DDL)
mcp__supabase-mcp__apply_migration(name: "create_users_table", query: "CREATE TABLE...")

# Exécuter une requête (DML)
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

# Supabase MCP (pour DB, migrations)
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
