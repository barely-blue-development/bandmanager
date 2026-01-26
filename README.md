# 🎸 BandManager

**Application PWA mobile-first pour la gestion complète de groupes musicaux**
Fusion de [Gigator](https://github.com/mathieusab/gigator) (gestion de concerts) et [Validator](https://github.com/mathieusab/validator) (validation de contenu social media)

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg?logo=typescript)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-2.0-3ECF8E.svg?logo=supabase)](https://supabase.com/)

---

## 🚀 Démarrage Rapide avec Ralph Loop

Ce projet est conçu pour être développé avec **Ralph Loop**, une technique de développement autonome où Claude Code travaille de manière itérative jusqu'à complétion.

### Commande de Lancement (Projet Complet)

```bash
/ralph-loop "Tu es un développeur expert en React, TypeScript et Supabase. Implémente l'application BandManager en suivant TASKS.md étape par étape. Lis REQUIREMENTS.md pour les spécifications détaillées. Pour chaque phase: 1) Implémente le code, 2) Écris les tests, 3) Vérifie que tout passe, 4) Commit. Mobile-first TOUJOURS. Si un test échoue, debug immédiatement. Affiche <promise>BANDMANAGER_COMPLETE</promise> quand toutes les phases sont terminées et que tous les tests passent." --max-iterations 150 --completion-promise "BANDMANAGER_COMPLETE"
```

### Ou Phase par Phase

Pour plus de contrôle, lancez Ralph Loop pour chaque phase individuellement :

```bash
# Phase 0 : Setup Initial
/ralph-loop "Implémente la Phase 0 de TASKS.md (Setup Initial du Projet). Lis REQUIREMENTS.md. Vérifie que npm run build et npm run lint fonctionnent. Mobile-first. Affiche <promise>PHASE_0_COMPLETE</promise> quand terminé." --max-iterations 30 --completion-promise "PHASE_0_COMPLETE"
```

Puis continuez avec les phases 1-15 (voir [GUIDE.md](GUIDE.md) pour toutes les commandes).

---

## 📚 Documentation

- **[GUIDE.md](GUIDE.md)** - Guide complet pour utiliser Ralph Loop avec ce projet
- **[REQUIREMENTS.md](REQUIREMENTS.md)** - Spécifications détaillées de l'application (11 modules)
- **[TASKS.md](TASKS.md)** - Liste des 19 phases de développement pour Ralph Loop (phases 0-16 + sous-phases 3B, 3C)

---

## ✨ Fonctionnalités

### 🎤 Module Gigator - Gestion de Concerts

- ✅ **Annuaire de Lieux** - Salles, festivals, bars avec géolocalisation Google Maps
- ✅ **Annuaire de Contacts** - Programmateurs, organisateurs, contacts associés aux lieux
- ✅ **Gestion de Concerts** - CRUD complet avec pipeline de statuts (contacted → negotiating → accepted → completed)
- ✅ **Gestion Financière** - Cachets, dépenses par concert, bilan financier automatique
- ✅ **Calendrier** - Vue mensuelle de tous les concerts
- ✅ **Carte Interactive** - Google Maps avec pins colorés par statut de concert
- ✅ **Statistiques** - Dashboards avec KPIs, graphiques (recharts)
- ✅ **Intégration Gmail** - Synchro threads Gmail, emails "à traiter", lien aux contacts

### 📱 Module Validator - Validation de Publications Social Media

- ✅ **CRUD Publications** - Posts, stories, reels pour Instagram, Facebook, TikTok, YouTube
- ✅ **Système de Versions** - v1, v2, v3... après refus avec copie des éléments approuvés
- ✅ **Gestion de Médias**
  - Upload depuis Google Drive (photos, vidéos, audio)
  - Intégration Spotify (recherche tracks, preview)
  - Preview médias (images, vidéos avec player HTML5)
- ✅ **Correction Orthographe/Grammaire**
  - LanguageTool API
  - Auto-détection langue par phrase (FR/EN mix)
  - Dictionnaire personnalisé
- ✅ **Système de Votes** - 5 niveaux (❌ 🙁 😐 🙂 ✅) avec règles complexes de validation
- ✅ **Système de Commentaires**
  - Fils de discussion (réponses aux commentaires)
  - Timestamps pour vidéos (horodatage cliquable)
  - Indicateurs de nouveaux commentaires non lus
- ✅ **Calendrier de Publications** - Planification des posts
- ✅ **Historique** - Archive des publications publiées

### 🔔 Intégrations & Notifications

- ✅ **Slack Webhooks** - Notifications automatiques (concerts acceptés, publications validées)
- ✅ **Google OAuth** - Authentification avec scopes Gmail + Drive
- ✅ **Progressive Web App (PWA)** - Installable sur Android & iOS

---

## 🛠️ Stack Technologique

### Frontend
- **Framework**: React 19 + TypeScript 5.7
- **Build**: Vite 6
- **Routing**: react-router-dom v7
- **Styling**: Tailwind CSS + shadcn/ui + lucide-react
- **State**: Zustand
- **PWA**: vite-plugin-pwa

### Backend & Services
- **Base de données**: Supabase (PostgreSQL + Auth)
- **Authentification**: Google OAuth via Supabase
- **Stockage**: Google Drive API
- **Email**: Gmail API (read-only)
- **Maps**: Google Maps JavaScript API + Geocoding
- **Notifications**: Slack Webhooks
- **Spell Check**: LanguageTool API
- **Musique**: Spotify Web API

### Déploiement & CI/CD
- **Hosting**: Google Cloud Platform (Cloud Run / App Engine)
- **CI/CD**: GitHub Actions
- **Environment**: GitHub Codespaces

### Tests
- **Unit**: Vitest + @testing-library/react
- **E2E**: Playwright
- **Coverage**: > 80% requis

---

## 📋 Prérequis

- **Node.js** >= 20.0.0
- **npm** >= 10.0.0
- **Supabase CLI** (optionnel pour développement local)
- **Google Cloud Account** (pour APIs Google)
- **Claude Code** avec le plugin ralph-loop

---

## 🏁 Setup Manuel (Sans Ralph Loop)

Si vous préférez configurer manuellement le projet :

### 1. Cloner le Repository

```bash
git clone https://github.com/mathieusab/bandmanager.git
cd bandmanager
```

### 2. Installer les Dépendances

```bash
npm install
```

### 3. Configurer les Variables d'Environnement

```bash
cp .env.example .env
```

Puis modifiez `.env` avec vos vraies clés API (voir [GUIDE.md](GUIDE.md) pour obtenir les clés).

### 4. Configurer Supabase

Option A : Utiliser Supabase Cloud

1. Créez un projet sur [supabase.com](https://supabase.com/dashboard)
2. Copiez l'URL et la clé Anon dans `.env`
3. Exécutez les migrations (voir [GUIDE.md](GUIDE.md))

Option B : Supabase Local

```bash
npm run supabase:start
npm run supabase:migrate
```

### 5. Lancer en Développement

```bash
npm run dev
```

Ouvrez [http://localhost:5173](http://localhost:5173)

### 6. Build Production

```bash
npm run build
npm run preview
```

---

## 🧪 Tests

```bash
# Tests unitaires
npm test

# Tests E2E
npm run test:e2e

# Coverage
npm run test:coverage

# E2E UI mode
npm run test:e2e:ui
```

---

## 📦 Scripts Disponibles

| Script | Description |
|--------|-------------|
| `npm run dev` | Lance le serveur de développement |
| `npm run build` | Build production (TypeScript + Vite) |
| `npm run preview` | Preview du build production |
| `npm run lint` | Linting ESLint |
| `npm run lint:fix` | Fix automatique linting |
| `npm run format` | Formattage Prettier |
| `npm test` | Tests unitaires (Vitest) |
| `npm run test:e2e` | Tests E2E (Playwright) |
| `npm run test:coverage` | Couverture de tests |
| `npm run supabase:start` | Démarrer Supabase local |
| `npm run supabase:reset` | Reset DB locale |
| `npm run supabase:migrate` | Exécuter migrations |
| `npm run supabase:gen-types` | Générer types TypeScript |

---

## 🗂️ Structure du Projet

```
bandmanager/
├── .github/
│   └── workflows/          # GitHub Actions (CI/CD)
├── public/
│   ├── manifest.json       # PWA manifest
│   └── icons/              # PWA icons
├── src/
│   ├── app/                # Routes (react-router-dom)
│   │   ├── concerts/       # Module Concerts
│   │   ├── venues/         # Module Lieux
│   │   ├── contacts/       # Module Contacts
│   │   ├── publications/   # Module Publications
│   │   ├── calendar/       # Calendrier
│   │   ├── map/            # Carte interactive
│   │   └── stats/          # Statistiques
│   ├── components/
│   │   ├── ui/             # shadcn components
│   │   └── features/       # Feature components
│   ├── lib/
│   │   ├── supabase.ts     # Client Supabase
│   │   ├── google-auth.ts  # Google OAuth
│   │   ├── google-drive.ts # Drive integration
│   │   ├── gmail.ts        # Gmail integration
│   │   ├── spotify.ts      # Spotify integration
│   │   ├── slack.ts        # Slack webhooks
│   │   └── languagetool.ts # Spell check
│   ├── hooks/              # Custom hooks
│   ├── types/              # TypeScript types
│   └── utils/              # Utilitaires
├── supabase/
│   ├── migrations/         # SQL migrations
│   └── seed.sql           # Seed data
├── tests/
│   ├── unit/
│   └── e2e/
├── .env.example
├── REQUIREMENTS.md
├── TASKS.md
├── GUIDE.md
└── package.json
```

---

## 🎯 Roadmap

### Phase 1 : MVP (En cours avec Ralph Loop)
- [x] Setup projet
- [x] Authentification Google OAuth
- [ ] Modules Gigator (Lieux, Contacts, Concerts)
- [ ] Modules Validator (Publications, Votes, Commentaires)
- [ ] PWA déployée

### Phase 2 : Optimisations
- [ ] Performance (Lighthouse > 90)
- [ ] Accessibilité (WCAG AA)
- [ ] i18n (FR/EN)

### Phase 3 : Features Avancées
- [ ] Planification de tournées avec itinéraire optimal
- [ ] Sync bidirectionnelle Google Calendar
- [ ] Publication automatique sur réseaux sociaux
- [ ] Push notifications
- [ ] Mode offline avec sync

---

## 🤝 Contribution

Les contributions sont les bienvenues ! Consultez [CONTRIBUTING.md](CONTRIBUTING.md) (à venir).

1. Fork le projet
2. Créez une branche (`git checkout -b feature/amazing-feature`)
3. Commit (`git commit -m 'Add amazing feature'`)
4. Push (`git push origin feature/amazing-feature`)
5. Ouvrez une Pull Request

---

## 📄 License

MIT License - Voir [LICENSE](LICENSE) pour plus de détails.

---

## 🙏 Remerciements

- Inspiré par [Gigator](https://github.com/mathieusab/gigator) et [Validator](https://github.com/mathieusab/validator)
- Built with [React](https://react.dev/), [Supabase](https://supabase.com/), [Tailwind CSS](https://tailwindcss.com/)
- Developed with [Ralph Loop](https://github.com/anthropics/claude-code) technique

---

## 📞 Support

Si vous rencontrez des problèmes :

1. Consultez [GUIDE.md](GUIDE.md)
2. Vérifiez les [Issues](https://github.com/mathieusab/bandmanager/issues) existantes
3. Créez une nouvelle Issue si nécessaire

---

**Généré pour être utilisé avec Claude Code et Ralph Loop** 🤖✨

*Version: 0.1.0 - Date: 2026-01-23*
