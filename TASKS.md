# BandManager - Liste des Tâches pour Ralph Loop
## Fusion Gigator + Validator

## Instructions pour Ralph Loop

**Objectif:** Implémenter l'application BandManager selon les spécifications de [REQUIREMENTS.md](REQUIREMENTS.md).

**Approche:**
1. Travailler de façon incrémentale (un module à la fois)
2. **Mobile-first** : Tester TOUJOURS sur viewport mobile d'abord (375px)
3. Écrire les tests AVANT ou EN MÊME TEMPS que le code
4. Vérifier que tous les tests passent avant de passer à la tâche suivante
5. Commiter après chaque phase complétée
6. Si une tâche échoue après 3 tentatives, documenter le problème dans un comment et passer à la suivante
7. **Référence** : Consulter mathieusab/gigator et mathieusab/validator pour l'architecture et les patterns

**Critère de complétion:** Afficher `<promise>BANDMANAGER_COMPLETE</promise>` quand toutes les phases sont terminées, tous les tests passent, et l'app est déployable.

---

## PHASE 0 : Setup Initial du Projet

### 0.1 Bootstrap Vite + React + TypeScript
- [ ] Initialiser projet avec `npm create vite@latest app -- --template react-ts`
- [ ] Déplacer contenu de `app/` vers racine si nécessaire
- [ ] Installer dépendances de base :
  - react, react-dom
  - typescript
  - vite
  - @vitejs/plugin-react
- [ ] Configurer `vite.config.ts`
- [ ] Configurer `tsconfig.json` en mode strict
- [ ] Créer structure de dossiers selon REQUIREMENTS.md

**Tests de validation:**
```bash
npm run dev  # Doit démarrer le serveur
npm run build  # Doit compiler sans erreurs
```

### 0.2 Configuration Tailwind CSS + UI
- [ ] Installer Tailwind CSS, PostCSS, Autoprefixer
- [ ] Créer `tailwind.config.ts` avec dark mode (class-based)
- [ ] Créer `postcss.config.js`
- [ ] Ajouter directives Tailwind dans `src/index.css`
- [ ] Installer shadcn/ui CLI : `npx shadcn@latest init`
- [ ] Configurer shadcn avec :
  - Style: Default
  - Base color: Slate
  - CSS variables: Yes
- [ ] Installer composants shadcn de base :
  - Button, Input, Card, Dialog, Select, Label, Toast, Calendar, Dropdown Menu
- [ ] Installer lucide-react pour les icônes
- [ ] Installer tailwindcss-animate

**Tests de validation:**
```bash
npm run dev  # Dark mode fonctionne
# Vérifier que les composants shadcn s'affichent correctement
```

### 0.3 Configuration Routing
- [ ] Installer react-router-dom v7
- [ ] Créer `src/app/` avec routes :
  - `/` → Dashboard/Home (redirect vers /concerts)
  - `/concerts` → Liste concerts
  - `/concerts/:id` → Détails concert
  - `/concerts/:id/preparation` → Checklist préparation concert
  - `/venues` → Annuaire lieux
  - `/contacts` → Annuaire contacts
  - `/equipment` → Inventaire matériel
  - `/equipment/:id` → Détails matériel
  - `/calendar` → Calendrier
  - `/map` → Carte interactive
  - `/stats` → Statistiques
  - `/publications` → Gestion publications
  - `/publications/:id` → Détails publication
  - `/settings` → Paramètres
- [ ] Créer layout principal avec navigation mobile (bottom bar)
- [ ] Créer layout desktop avec sidebar

**Tests de validation:**
- [ ] Test E2E : Navigation entre toutes les pages fonctionne

### 0.4 Configuration Supabase
- [ ] Installer `@supabase/supabase-js`
- [ ] Créer projet Supabase (via CLI ou web)
- [ ] Créer `src/lib/supabase.ts` avec client Supabase
- [ ] Créer `supabase/migrations/` folder
- [ ] Créer migration initiale `00001_initial_schema.sql` avec toutes les tables de REQUIREMENTS.md :
  - app_users (email PK)
  - app_user_identities (auth_uid PK, FK vers app_users)
  - venues (avec opening_time, closing_time)
  - contacts
  - venue_contacts
  - concerts (avec doors_time, soundcheck_time, concert_start_time)
  - concert_lineup (ordre de passage avec horaires)
  - concert_expenses (avec catégories 'captation' et 'parking')
  - concert_captation (photo/vidéo/audio avec contact et rémunération)
  - concert_parking (statut, adresse, code d'accès, prix)
  - equipment (matériel des musiciens)
  - concert_equipment (matériel nécessaire par concert)
  - concert_preparation (suivi préparation)
  - publications
  - publication_versions (avec version_group_id, previous_version_id)
  - publication_media
  - publication_votes (composite PK: card_id, item_id, user_id)
  - publication_comments
  - custom_dictionary (composite PK: user_id, word)
  - gmail_threads
  - setlists
  - songs
  - setlist_songs
- [ ] Créer RLS (Row-Level Security) policies pour toutes les tables
- [ ] Créer `supabase/seed.sql` avec données de test
- [ ] Exécuter migrations : `npx supabase db push`

**Tests de validation:**
```bash
npx supabase db reset  # Reset + migration + seed
# Vérifier que toutes les tables existent dans Supabase Studio
```

### 0.5 Configuration Authentification Google OAuth
- [ ] Configurer Google OAuth dans Supabase Dashboard
  - Activer provider Google
  - Ajouter scopes : `email`, `profile`, `gmail.readonly`, `https://www.googleapis.com/auth/drive.readonly`
  - Configurer redirect URL
- [ ] Créer `src/lib/google-auth.ts`
- [ ] Créer `src/contexts/AuthContext.tsx` pour gérer session
- [ ] Créer page `/login` avec bouton "Sign in with Google"
- [ ] Créer page `/access-denied` pour utilisateurs non autorisés
- [ ] Créer middleware de protection des routes (vérifier `is_active`)
- [ ] Implémenter logout

**Tests de validation:**
- [ ] Test E2E : Login avec Google fonctionne
- [ ] Test E2E : Provider token récupéré dans session
- [ ] Test E2E : Utilisateur inactif redirigé vers /access-denied

### 0.6 Configuration PWA
- [ ] Installer `vite-plugin-pwa`
- [ ] Configurer plugin dans `vite.config.ts`
- [ ] Créer `public/manifest.json` avec :
  - nom, description, icônes (192x192, 512x512)
  - theme_color, background_color
  - display: "standalone"
  - start_url: "/"
- [ ] Générer icônes PWA (192x192 et 512x512)
- [ ] Configurer service worker pour cache

**Tests de validation:**
```bash
npm run build
npm run preview
# Vérifier Lighthouse PWA score > 90
# Tester installation sur mobile Android/iOS
```

### 0.7 Configuration Tests
- [ ] Installer Vitest + @testing-library/react + jsdom
- [ ] Créer `vitest.config.ts`
- [ ] Créer `src/test/setup.ts` pour setup global
- [ ] Installer Playwright
- [ ] Créer `playwright.config.ts`
- [ ] Créer test de démonstration : `src/lib/__tests__/supabase.test.ts`
- [ ] Créer test E2E de démonstration : `e2e/auth.spec.ts`

**Tests de validation:**
```bash
npm test  # Tests unitaires passent
npm run test:e2e  # Playwright démarre
```

### 0.8 Configuration Linting & Formatting
- [ ] Installer ESLint + plugins React/TypeScript
- [ ] Créer `.eslintrc.cjs`
- [ ] Installer Prettier
- [ ] Créer `.prettierrc`
- [ ] Ajouter scripts dans package.json

**Tests de validation:**
```bash
npm run lint  # Aucune erreur
npm run format:check  # Code bien formaté
```

### 0.9 Validation Phase 0
- [ ] `npm run build` réussit
- [ ] `npm run lint` sans erreurs
- [ ] `npm test` tous les tests passent
- [ ] PWA installable
- [ ] Commit : "feat: initial project setup with Vite, React, Tailwind, Supabase, PWA"

---

## PHASE 1 : Authentification & Gestion Utilisateurs (MODULE 1)

### 1.1 Page de Login
- [ ] Créer composant `LoginPage` dans `src/app/login/`
- [ ] Bouton "Sign in with Google" stylisé
- [ ] Gestion des états de loading
- [ ] Redirection après login vers /concerts
- [ ] Page responsive mobile

**Tests:**
- [ ] Test E2E : Cliquer sur bouton Google → redirect OAuth
- [ ] Test unitaire : Gestion du loading state

### 1.2 Protection des Routes
- [ ] Créer HOC `ProtectedRoute` qui vérifie :
  - Utilisateur connecté
  - Utilisateur `is_active = true`
  - Redirection vers /login ou /access-denied
- [ ] Appliquer à toutes les routes sauf /login
- [ ] Créer page `/access-denied`

**Tests:**
- [ ] Test E2E : Accès sans auth → redirect /login
- [ ] Test E2E : Accès utilisateur inactif → redirect /access-denied

### 1.3 Gestion des Utilisateurs (Admin seulement)
- [ ] Créer page `/settings/users` (admin only)
- [ ] Liste des utilisateurs avec :
  - Email, nom, photo
  - Rôle (admin/member/viewer)
  - Statut actif/inactif
  - Dernière connexion
- [ ] Actions admin :
  - Toggle actif/inactif
  - Changer rôle
- [ ] Middleware de vérification rôle admin

**Tests:**
- [ ] Test E2E : Admin peut activer/désactiver user
- [ ] Test E2E : Admin peut changer rôle
- [ ] Test E2E : Member ne peut pas accéder à /settings/users

### 1.4 Validation Phase 1
- [ ] Tous les tests unitaires passent
- [ ] Tous les tests E2E passent
- [ ] Auth Google fonctionne sur mobile
- [ ] Build réussit
- [ ] Commit : "feat: implement authentication and user management"

---

## PHASE 2 : Annuaire Lieux & Contacts (MODULE 2)

### 2.1 Modèle de Données & API Supabase
- [ ] Vérifier tables `venues`, `contacts`, `venue_contacts` dans DB
- [ ] Créer seed data pour 5-10 lieux
- [ ] Créer seed data pour 5-10 contacts
- [ ] Créer associations lieux ↔ contacts

### 2.2 Page Annuaire des Lieux
- [ ] Créer `src/app/venues/` avec :
  - Liste des lieux (cards responsive mobile)
  - Barre de recherche (debounced)
  - Filtres : type de lieu
  - Bouton "Ajouter un lieu"
- [ ] Créer composant `VenueCard` :
  - Nom, ville, type
  - Capacité, contacts associés
  - Boutons : Voir détails, Modifier, Supprimer
- [ ] Pagination si > 20 lieux

**Tests:**
- [ ] Test E2E : Rechercher un lieu par nom
- [ ] Test E2E : Filtrer par type
- [ ] Test unitaire : Debounce de recherche fonctionne

### 2.3 Formulaire Lieu (Create/Edit)
- [ ] Créer composant `VenueForm` (Dialog ou page dédiée)
- [ ] Champs :
  - Nom*, type*, ville, pays, code postal, adresse
  - Capacité, website, phone, email, instagram
  - **Heure d'ouverture habituelle** (time picker, optionnel)
  - **Heure de fermeture habituelle** (time picker, optionnel)
  - Notes
- [ ] Géocodage automatique avec Google Maps Geocoding API
- [ ] Validation avec Zod
- [ ] Sauvegarde dans Supabase

**Tests:**
- [ ] Test E2E : Créer un lieu avec adresse → lat/lng auto-générés
- [ ] Test E2E : Modifier un lieu
- [ ] Test unitaire : Validation Zod rejette données invalides

### 2.4 Page Annuaire des Contacts
- [ ] Créer `src/app/contacts/` similaire à venues
- [ ] Liste des contacts (cards)
- [ ] Recherche par nom, email
- [ ] Bouton "Ajouter un contact"
- [ ] Composant `ContactCard` :
  - Nom, rôle, email, téléphone
  - Lieux associés
  - Boutons : Voir détails, Modifier, Supprimer

**Tests:**
- [ ] Test E2E : Rechercher contact par nom
- [ ] Test E2E : Voir lieux associés à un contact

### 2.5 Formulaire Contact (Create/Edit)
- [ ] Créer composant `ContactForm`
- [ ] Champs :
  - Prénom, nom, rôle
  - Email, téléphone, instagram
  - Notes
- [ ] Validation Zod
- [ ] Sauvegarde Supabase

**Tests:**
- [ ] Test E2E : Créer un contact
- [ ] Test E2E : Modifier un contact

### 2.6 Association Lieux ↔ Contacts
- [ ] Dans page détail lieu : liste contacts associés
- [ ] Bouton "Ajouter contact" → dialog de sélection
- [ ] Toggle "Contact principal"
- [ ] Dans page détail contact : liste lieux associés
- [ ] Bouton "Associer à un lieu"

**Tests:**
- [ ] Test E2E : Associer contact à lieu
- [ ] Test E2E : Marquer contact comme principal

### 2.7 Intégration Google Maps Geocoding
- [ ] Créer `src/lib/google-maps.ts`
- [ ] Fonction `geocodeAddress(address) => {lat, lng}`
- [ ] Appeler automatiquement lors de la création/édition de lieu
- [ ] Afficher mini-carte dans formulaire (optionnel)

**Tests:**
- [ ] Test unitaire : Geocoding retourne lat/lng valides
- [ ] Test d'intégration : Géocodage lors création lieu

### 2.8 Validation Phase 2
- [ ] Tous les tests passent
- [ ] CRUD complet lieux et contacts
- [ ] Recherche et filtrage fonctionnels
- [ ] Géocodage fonctionnel
- [ ] Responsive mobile
- [ ] Build réussit
- [ ] Commit : "feat: implement venues and contacts management"

---

## PHASE 3 : Gestion des Concerts (MODULE 3)

### 3.1 Page Liste des Concerts
- [ ] Créer `src/app/concerts/` avec :
  - Section "À venir" (chronologique)
  - Section "Passés" (inverse chronologique)
  - Filtrage par statut (contacted, negotiating, accepted, etc.)
  - Bouton "Ajouter un concert"
- [ ] Composant `ConcertCard` :
  - Date, lieu, ville
  - Statut (icône colorée)
  - Cachet, dépenses estimées
  - Boutons : Voir détails, Modifier, Supprimer

**Tests:**
- [ ] Test E2E : Voir liste concerts à venir
- [ ] Test E2E : Filtrer concerts par statut

### 3.2 Formulaire Concert (Create/Edit)
- [ ] Créer composant `ConcertForm`
- [ ] Champs :
  - Date début*, date fin
  - Lieu* (select depuis venues)
  - Contact (select depuis contacts du lieu)
  - **Horaires du concert** :
    - Heure d'ouverture des portes (time picker, optionnel)
    - Heure de la balance (time picker, optionnel)
    - Heure de début du concert (time picker, optionnel)
  - Statut* (select pipeline)
  - Cachet, dépenses estimées
  - Notes
  - Setlist (select, optionnel)
- [ ] Pré-remplir horaires suggérés depuis les horaires de la salle (si disponibles)
- [ ] Validation Zod
- [ ] Sauvegarde Supabase
- [ ] Créer automatiquement une entrée lineup pour notre groupe

**Tests:**
- [ ] Test E2E : Créer un concert avec horaires
- [ ] Test E2E : Modifier un concert
- [ ] Test unitaire : Validation rejette date/heure invalide

### 3.3 Page Détails Concert
- [ ] Créer `src/app/concerts/[id]/`
- [ ] Afficher :
  - Toutes les infos du concert
  - Carte mini avec lieu
  - Section dépenses
  - Section setlist
  - Bouton "Voir emails" (si contact email)
  - Timeline du statut
- [ ] Boutons : Modifier, Supprimer

**Tests:**
- [ ] Test E2E : Ouvrir détails concert

### 3.4 Gestion des Dépenses
- [ ] Dans page détails concert, section "Dépenses"
- [ ] Liste des dépenses avec :
  - Catégorie, description, montant, payé par
- [ ] Bouton "Ajouter dépense"
- [ ] Formulaire `ExpenseForm` :
  - Catégorie (select), description, montant, payé par (select users)
- [ ] Calcul automatique : Total dépenses
- [ ] Calcul bilan : Cachet - Total dépenses
- [ ] Affichage bilan avec couleur (vert si positif, rouge si négatif)

**Tests:**
- [ ] Test E2E : Ajouter dépense à concert
- [ ] Test E2E : Voir bilan financier
- [ ] Test unitaire : Calcul bilan correct

### 3.5 Pipeline de Statuts
- [ ] Créer enum `ConcertStatus` :
  - contacted, negotiating, accepted, refused, completed, cancelled
- [ ] Icônes/couleurs pour chaque statut
- [ ] Possibilité de changer statut dans formulaire ou page détails
- [ ] (Optionnel) Timeline visuelle des changements de statut

**Tests:**
- [ ] Test E2E : Changer statut d'un concert

### 3.6 Gestion de la Captation (Photo/Vidéo/Audio)
- [ ] Dans page détails concert, section "Captation"
- [ ] Liste des captations avec :
  - Type (icône photo/vidéo/audio)
  - Nom du responsable (avec lien vers contact si existant)
  - Coordonnées (email, téléphone)
  - Badge "Rémunéré" si payé + montant
- [ ] Bouton "Ajouter captation"
- [ ] Formulaire `CaptationForm` (Dialog) :
  - Type* (select : photo, vidéo, audio)
  - Responsable :
    - Option 1 : Sélectionner un contact existant (select)
    - Option 2 : Saisir manuellement (nom, email, téléphone)
  - Toggle "Personne rémunérée"
  - Montant (si rémunéré, champ decimal)
  - Notes
- [ ] Si captation rémunérée :
  - Créer automatiquement une entrée dans `concert_expenses` (catégorie 'captation')
  - Synchroniser le montant si modifié
  - Supprimer la dépense si captation supprimée ou montant = 0
- [ ] Affichage coordonnées du responsable :
  - Bouton email (mailto:)
  - Bouton téléphone (tel:)
  - Lien vers fiche contact si existant
- [ ] Validation Zod

**Tests:**
- [ ] Test E2E : Ajouter captation photo avec contact existant
- [ ] Test E2E : Ajouter captation vidéo avec contact manuel
- [ ] Test E2E : Ajouter captation rémunérée → dépense créée automatiquement
- [ ] Test E2E : Modifier montant captation → dépense mise à jour
- [ ] Test E2E : Supprimer captation → dépense supprimée
- [ ] Test unitaire : Validation Zod rejette données invalides
- [ ] Test unitaire : Synchronisation captation ↔ dépenses

### 3.7 Gestion du Parking
- [ ] Dans page détails concert, section "Parking"
- [ ] Affichage des informations parking :
  - Statut avec badge coloré (🟢 réservé, 🟡 à réserver, ⚪ pas besoin, 🔵 gratuit)
  - Adresse du parking
  - Bouton "Ouvrir dans Maps" (si coordonnées disponibles)
  - Code d'accès (affiché de façon sécurisée, avec bouton copier)
  - Prix (si payant)
- [ ] Bouton "Gérer le parking" → ouvre formulaire
- [ ] Formulaire `ParkingForm` (Dialog) :
  - Statut* (select : réservé, à réserver, pas besoin, parking gratuit)
  - Adresse du parking (avec géocodage automatique)
  - Lien Google Maps (optionnel, auto-généré si adresse fournie)
  - Code d'accès (text, optionnel)
  - Prix (decimal, optionnel)
  - Notes (textarea)
- [ ] Si parking payant (price > 0) :
  - Créer automatiquement une entrée dans `concert_expenses` (catégorie 'parking')
  - Synchroniser le montant si modifié
  - Supprimer la dépense si prix supprimé ou = 0
- [ ] Géocodage automatique de l'adresse du parking
- [ ] Validation Zod

**Tests:**
- [ ] Test E2E : Ajouter un parking réservé avec adresse
- [ ] Test E2E : Ajouter un parking payant → dépense créée automatiquement
- [ ] Test E2E : Modifier prix parking → dépense mise à jour
- [ ] Test E2E : Supprimer prix parking → dépense supprimée
- [ ] Test E2E : Cliquer "Ouvrir dans Maps" → ouvre Google Maps
- [ ] Test unitaire : Validation Zod rejette données invalides
- [ ] Test unitaire : Synchronisation parking ↔ dépenses

### 3.8 Gestion du Lineup (Ordre de passage)
- [ ] Dans page détails concert, section "Lineup / Ordre de passage"
- [ ] Liste des groupes/artistes avec :
  - Nom du groupe
  - Heure de début et fin (ou durée)
  - Ordre de passage
  - Badge "Tête d'affiche" si applicable
  - Badge "Notre groupe" pour notre groupe
- [ ] Bouton "Ajouter un groupe au lineup"
- [ ] Formulaire `LineupForm` (Dialog) :
  - Nom du groupe/artiste*
  - Heure de début de passage (time picker)
  - Heure de fin de passage (time picker) OU durée en minutes
  - Ordre de passage*
  - Toggle "Tête d'affiche"
  - Toggle "C'est notre groupe"
  - Notes
- [ ] Drag & drop pour réordonner les groupes
- [ ] Auto-calcul de l'ordre de passage
- [ ] Vue chronologique "Déroulement de la soirée" :
  - Timeline visuelle avec tous les événements :
    - Ouverture des portes
    - Balance(s)
    - Passage de chaque groupe avec horaires
- [ ] Validation Zod

**Tests:**
- [ ] Test E2E : Ajouter un groupe au lineup
- [ ] Test E2E : Modifier l'ordre de passage
- [ ] Test E2E : Supprimer un groupe du lineup
- [ ] Test E2E : Voir le déroulement chronologique
- [ ] Test unitaire : Validation Zod rejette données invalides
- [ ] Test unitaire : Calcul automatique de l'ordre de passage

### 3.9 Validation Phase 3
- [ ] Tous les tests passent
- [ ] CRUD complet concerts
- [ ] Gestion des horaires (portes, balance, début concert) fonctionnelle
- [ ] Gestion du lineup (ordre de passage avec horaires) fonctionnelle
- [ ] Vue chronologique du déroulement de la soirée
- [ ] Gestion dépenses fonctionnelle
- [ ] Gestion captation fonctionnelle (photo/vidéo/audio)
- [ ] Synchronisation captation ↔ dépenses fonctionne
- [ ] Gestion parking fonctionnelle (statut, adresse, code, prix)
- [ ] Synchronisation parking ↔ dépenses fonctionne
- [ ] Lien Google Maps vers le parking fonctionne
- [ ] Calcul bilan correct (incluant coûts captation et parking)
- [ ] Pipeline statuts fonctionne
- [ ] Responsive mobile
- [ ] Build réussit
- [ ] Commit : "feat: implement concert management with schedules, lineup, expenses, captation and parking"

---

## PHASE 3B : Gestion du Matériel (MODULE 11)

### 3B.1 Modèle de Données Matériel
- [ ] Créer migration `equipment` avec Supabase MCP :
  - id, name, description, category (enum)
  - owner_type ('personal', 'shared')
  - owner_id (FK app_users, nullable si shared)
  - stored_at_user_id (FK app_users, nullable)
  - photo_url, serial_number, notes
  - is_active, created_at, updated_at, created_by
- [ ] Créer migration `concert_equipment` :
  - id, concert_id, equipment_id
  - is_required (boolean)
  - status enum ('pending', 'ready', 'missing', 'issue')
  - checked_by, checked_at, notes
- [ ] Créer migration `concert_preparation` :
  - id, concert_id (unique)
  - status enum ('not_started', 'in_progress', 'completed', 'overdue')
  - reminder_sent_3_days, reminder_sent_1_day
  - completed_at
- [ ] Créer RLS policies :
  - Matériel personnel : visible par tous, modifiable par propriétaire
  - Matériel partagé : visible par tous, modifiable par admins
  - Vérification concert : modifiable par propriétaire OU détenteur du matériel
- [ ] Créer seed data : 10-15 équipements (instruments, amplis, câbles, etc.)

**Tests de validation:**
```bash
# Vérifier tables créées via Supabase MCP
mcp__supabase-mcp__list_tables
mcp__supabase-mcp__get_advisors(type: "security")
```

### 3B.2 Page Inventaire du Matériel
- [ ] Créer `src/app/equipment/` avec :
  - Liste du matériel (cards responsive mobile)
  - Tabs : "Mon matériel", "Matériel du groupe", "Chez moi"
  - Barre de recherche (debounced)
  - Filtres : catégorie, propriétaire
  - Bouton "Ajouter du matériel"
- [ ] Créer composant `EquipmentCard` :
  - Nom, catégorie (icône), propriétaire
  - Photo (si disponible)
  - Localisation actuelle ("Chez X")
  - Boutons : Voir détails, Modifier, Supprimer (si propriétaire)
- [ ] Badge indiquant le nombre d'équipements par onglet

**Tests:**
- [ ] Test E2E : Voir son matériel
- [ ] Test E2E : Voir le matériel du groupe
- [ ] Test E2E : Rechercher par nom
- [ ] Test E2E : Filtrer par catégorie

### 3B.3 Formulaire Matériel (Create/Edit)
- [ ] Créer composant `EquipmentForm` (Dialog ou page)
- [ ] Champs :
  - Nom* (text)
  - Description (textarea)
  - Catégorie* (select : instrument, amplification, câble, accessoire, technique, autre)
  - Type* (radio : Personnel / Partagé - seulement admin pour "Partagé")
  - Stocké chez (select users, optionnel)
  - Photo (upload ou URL)
  - Numéro de série (optionnel)
  - Notes (textarea)
- [ ] Validation Zod
- [ ] Sauvegarde Supabase

**Tests:**
- [ ] Test E2E : Ajouter son matériel personnel
- [ ] Test E2E : Admin ajoute matériel partagé
- [ ] Test E2E : Modifier localisation du matériel
- [ ] Test unitaire : Validation Zod rejette données invalides

### 3B.4 Page Détails Matériel
- [ ] Créer `src/app/equipment/[id]/`
- [ ] Afficher :
  - Toutes les infos de l'équipement
  - Photo en grand (si disponible)
  - Propriétaire et localisation actuelle
  - Historique des concerts où il a été utilisé
- [ ] Boutons : Modifier, Supprimer (si propriétaire), Transférer (changer localisation)

**Tests:**
- [ ] Test E2E : Voir détails équipement

### 3B.5 Vue "Qui a quoi chez soi"
- [ ] Dans page inventaire, onglet "Répartition"
- [ ] Liste par utilisateur :
  - Nom de l'utilisateur
  - Liste des équipements stockés chez lui
  - Distinguer : son propre matériel vs matériel d'un autre
- [ ] Utile pour savoir qui apporte quoi au concert

**Tests:**
- [ ] Test E2E : Voir la répartition du matériel

### 3B.6 Validation Phase 3B
- [ ] Tous les tests passent
- [ ] CRUD complet matériel
- [ ] Gestion propriétaire/localisation fonctionne
- [ ] Vue répartition fonctionne
- [ ] Responsive mobile
- [ ] Build réussit
- [ ] Commit : "feat: implement equipment inventory management"

---

## PHASE 3C : Préparation des Concerts (MODULE 11 - Suite)

### 3C.1 Association Matériel ↔ Concert
- [ ] Dans page détails concert, nouvelle section "Matériel"
- [ ] Liste du matériel associé au concert :
  - Par défaut : tout le matériel actif
  - Toggle "Nécessaire pour ce concert" pour chaque équipement
  - Statut de vérification (icône colorée)
- [ ] Bouton "Gérer le matériel du concert" → dialog de sélection
- [ ] Grouper par : Propriétaire/Détenteur

**Tests:**
- [ ] Test E2E : Voir matériel associé à un concert
- [ ] Test E2E : Exclure un matériel du concert
- [ ] Test E2E : Réinclure un matériel

### 3C.2 Checklist de Préparation
- [ ] Créer composant `ConcertPreparationChecklist`
- [ ] Accessible depuis page détails concert (bouton "Préparer")
- [ ] Vue checklist avec :
  - Section "Mon matériel à vérifier"
  - Section "Matériel partagé chez moi"
  - Pour chaque équipement :
    - Nom, catégorie, photo miniature
    - Boutons de statut : ✓ Prêt, ⚠ Problème, ✗ Manquant
    - Champ notes si problème/manquant
  - Indicateur de progression globale (X/Y vérifiés)
- [ ] Sauvegarde temps réel (debounced)

**Tests:**
- [ ] Test E2E : Ouvrir checklist préparation
- [ ] Test E2E : Marquer équipement comme "Prêt"
- [ ] Test E2E : Signaler un problème avec commentaire
- [ ] Test E2E : Voir progression mise à jour

### 3C.3 Logique de Préparation
- [ ] Créer `src/lib/concert-preparation.ts` :
  - Fonction `initializePreparation(concertId)` : créer entrée concert_preparation
  - Fonction `getPreparationStatus(concertId)` : retourne status global
  - Fonction `checkEquipment(concertEquipmentId, status, notes)` : valider un équipement
  - Fonction `canUserCheckEquipment(userId, equipmentId)` : vérifier droits
- [ ] Règles de validation :
  - Un musicien peut valider son matériel personnel
  - Un musicien peut valider le matériel partagé stocké chez lui
  - Admin peut valider tout matériel partagé
- [ ] Calcul status préparation :
  - `not_started` : Aucun équipement vérifié
  - `in_progress` : Au moins un vérifié mais pas tous
  - `completed` : Tous les équipements requis sont "ready"
  - `overdue` : J-1 et non complété

**Tests:**
- [ ] Test unitaire : Logique de permission
- [ ] Test unitaire : Calcul du status préparation
- [ ] Test E2E : Impossible de valider matériel d'un autre

### 3C.4 Déclenchement Automatique J-3
- [ ] Créer Edge Function Supabase `trigger-preparation-reminders`
  - Exécutée par cron job quotidien
  - Trouve les concerts entre J-3 et J-1
  - Initialise la préparation si pas déjà fait
  - Envoie notifications Slack si configuré
- [ ] Déployer avec Supabase MCP :
  ```
  mcp__supabase-mcp__deploy_edge_function(...)
  ```

**Tests:**
- [ ] Test unitaire : Logique de sélection concerts J-3 à J-1
- [ ] Test d'intégration : Edge function s'exécute correctement

### 3C.5 Notifications Slack Préparation
- [ ] Mettre à jour `src/lib/slack.ts` :
  - Fonction `sendPreparationReminder(concert, daysUntil)`
  - Message formaté : "🎸 Concert X dans Y jours - Vérifiez votre matériel !"
  - Lien vers la checklist dans l'app
- [ ] Types de notifications :
  - J-3 : Rappel de démarrer la préparation
  - J-1 : Rappel urgent si non complété
  - Immédiat : Si matériel signalé manquant/problématique
- [ ] Dans Edge Function, envoyer notifications si :
  - `reminder_sent_3_days = false` ET J-3
  - `reminder_sent_1_day = false` ET J-1 ET status ≠ 'completed'

**Tests:**
- [ ] Test unitaire : Format message Slack correct
- [ ] Test d'intégration : Notification envoyée à J-3
- [ ] Test E2E : Notification problème envoyée

### 3C.6 Badge et Indicateurs UI
- [ ] Badge sur navigation "Concerts" si préparation à faire
- [ ] Dans liste concerts, icône indiquant :
  - 🟢 Préparation complète
  - 🟡 Préparation en cours
  - 🔴 Préparation en retard / problème
  - ⚪ Pas encore de préparation (trop tôt)
- [ ] Section "À préparer" en haut de la page concerts (J-3 à J-1)

**Tests:**
- [ ] Test E2E : Voir badge préparation
- [ ] Test E2E : Voir section "À préparer"

### 3C.7 Validation Phase 3C
- [ ] Tous les tests passent
- [ ] Checklist de préparation fonctionnelle
- [ ] Logique de permissions correcte
- [ ] Notifications Slack J-3 et J-1
- [ ] Badge et indicateurs UI
- [ ] Responsive mobile
- [ ] Build réussit
- [ ] Commit : "feat: implement concert preparation checklist with notifications"

---

## PHASE 4 : Calendrier & Carte (MODULES 4 & 5)

### 4.1 Page Calendrier
- [ ] Installer bibliothèque calendrier (react-big-calendar ou similaire)
- [ ] Créer `src/app/calendar/`
- [ ] Vue mois avec navigation
- [ ] Afficher concerts comme événements
- [ ] Clic sur événement → modal détails + lien vers page concert
- [ ] Responsive mobile (swipe entre mois)

**Tests:**
- [ ] Test E2E : Naviguer entre mois
- [ ] Test E2E : Cliquer événement → voir détails

### 4.2 Page Carte Interactive
- [ ] Installer `@googlemaps/js-api-loader` ou `@react-google-maps/api`
- [ ] Créer `src/app/map/`
- [ ] Afficher Google Map centrée sur Europe (ou région)
- [ ] Pins pour chaque concert ayant lat/lng
- [ ] Couleur du pin selon statut
- [ ] Clic sur pin → InfoWindow avec :
  - Nom lieu, date
  - Bouton "Voir détails"

**Tests:**
- [ ] Test E2E : Afficher carte
- [ ] Test E2E : Cliquer pin → voir preview

### 4.3 Filtres Carte
- [ ] Filtrer concerts par :
  - Statut (checkboxes)
  - Période (prochains 3 mois, 6 mois, année, tout)
- [ ] Réafficher pins selon filtres

**Tests:**
- [ ] Test E2E : Filtrer par statut → pins mis à jour

### 4.4 Gestion Lieux sans Coordonnées
- [ ] Afficher message si lieu n'a pas lat/lng
- [ ] Bouton "Géocoder maintenant" si adresse disponible
- [ ] Ne pas afficher pin si pas de coordonnées

**Tests:**
- [ ] Test unitaire : Gestion gracieuse lieu sans coordonnées

### 4.5 Validation Phase 4
- [ ] Calendrier fonctionnel sur mobile
- [ ] Carte fonctionnelle sur mobile (gestes tactiles)
- [ ] Pins clickables
- [ ] Filtres fonctionnent
- [ ] Tests passent
- [ ] Build réussit
- [ ] Commit : "feat: implement calendar and interactive map"

---

## PHASE 5 : Statistiques (MODULE 6)

### 5.1 Page Dashboard Statistiques
- [ ] Créer `src/app/stats/`
- [ ] Section KPIs :
  - Nombre total concerts (par statut)
  - Revenus totaux (somme cachets)
  - Dépenses totales
  - Bilan net
  - Prochains concerts (dans 30 jours)

**Tests:**
- [ ] Test unitaire : Calcul KPIs correct

### 5.2 Graphiques
- [ ] Installer `recharts`
- [ ] Graphique "Concerts par mois" (BarChart)
- [ ] Graphique "Revenus vs Dépenses" (LineChart)
- [ ] Graphique "Répartition par statut" (PieChart)
- [ ] Responsive mobile (graphiques redimensionnés)

**Tests:**
- [ ] Test E2E : Afficher dashboard stats
- [ ] Test unitaire : Données graphiques correctes

### 5.3 Filtres Statistiques
- [ ] Filtrer par période :
  - Dernier mois
  - Dernier trimestre
  - Dernière année
  - Tout
- [ ] Recalculer graphiques selon filtre

**Tests:**
- [ ] Test E2E : Filtrer par période → stats mises à jour

### 5.4 Validation Phase 5
- [ ] Dashboard stats fonctionnel
- [ ] Graphiques responsive mobile
- [ ] Calculs corrects
- [ ] Tests passent
- [ ] Build réussit
- [ ] Commit : "feat: implement statistics dashboard"

---

## PHASE 6 : Intégration Gmail (MODULE 8)

### 6.1 Configuration Gmail API
- [ ] Créer `src/lib/gmail.ts`
- [ ] Fonction `fetchThreads(contactEmail, providerToken)`
- [ ] Fonction `fetchThreadDetails(threadId, providerToken)`
- [ ] Gestion des erreurs (token expiré, rate limit)

**Tests:**
- [ ] Test unitaire : fetchThreads retourne threads
- [ ] Test unitaire : Gestion erreur token expiré

### 6.2 Synchronisation Threads Gmail
- [ ] Créer fonction `syncGmailThreads()` qui :
  - Récupère provider_token de la session
  - Appelle Gmail API
  - Stocke threads dans table `gmail_threads`
  - Marque threads comme "à traiter" si pas liés à contact/concert
- [ ] Bouton "Sync Gmail" dans settings

**Tests:**
- [ ] Test d'intégration : Sync Gmail → threads stockés dans DB

### 6.3 Vue "Emails à Traiter"
- [ ] Créer `src/app/emails/`
- [ ] Liste des threads où `is_processed = false`
- [ ] Preview : expéditeur, sujet, snippet, date
- [ ] Actions :
  - Lier à un contact existant
  - Créer nouveau contact
  - Ignorer (marquer comme traité)

**Tests:**
- [ ] Test E2E : Voir liste emails à traiter
- [ ] Test E2E : Lier email à contact

### 6.4 Vue Thread Détaillé
- [ ] Page `/emails/[threadId]`
- [ ] Afficher tous les messages du thread
- [ ] Read-only (pas d'envoi de mails en v1)
- [ ] Bouton "Lier à contact" si pas encore lié

**Tests:**
- [ ] Test E2E : Voir détails d'un thread

### 6.5 Intégration dans Page Concert
- [ ] Dans page détails concert, si contact a email :
  - Bouton "Voir emails avec ce contact"
  - → Ouvre dialog ou nouvelle page avec threads filtrés par contact_email

**Tests:**
- [ ] Test E2E : Depuis concert, voir emails du contact

### 6.6 Validation Phase 6
- [ ] Sync Gmail fonctionnelle
- [ ] Threads stockés en DB
- [ ] Vue "à traiter" fonctionne
- [ ] Lien thread → contact fonctionne
- [ ] Tests passent
- [ ] Build réussit
- [ ] Commit : "feat: implement Gmail integration"

---

## PHASE 7 : Gestion Publications (MODULE 7 - Partie 1 : Base)

### 7.1 Page Liste Publications
- [ ] Créer `src/app/publications/`
- [ ] Tabs :
  - En revue
  - Validées
  - Publiées
  - Brouillons
- [ ] Composant `PublicationCard` :
  - Type, plateforme, date prévue
  - Status, version courante
  - Auteur
  - Boutons : Voir détails, Modifier (si brouillon)

**Tests:**
- [ ] Test E2E : Voir liste publications
- [ ] Test E2E : Filtrer par tab

### 7.2 Formulaire Création Publication
- [ ] Créer composant `PublicationForm`
- [ ] Champs :
  - Type (post/story/reel)
  - Plateforme (Instagram, Facebook, TikTok, YouTube)
  - Date prévue
  - Description
  - Hashtags (textarea ou tags)
- [ ] Créer automatiquement version 1
- [ ] Sauvegarde Supabase

**Tests:**
- [ ] Test E2E : Créer publication → version 1 créée
- [ ] Test unitaire : Validation Zod

### 7.3 Page Détails Publication
- [ ] Créer `src/app/publications/[id]/`
- [ ] Afficher :
  - Infos publication (type, plateforme, date, auteur)
  - Version courante (v1, v2, etc.)
  - Tabs :
    - Contenu (description, hashtags, médias)
    - Votes
    - Commentaires
    - Historique versions

**Tests:**
- [ ] Test E2E : Voir détails publication

### 7.4 Validation Phase 7 Partie 1
- [ ] CRUD publications basique fonctionne
- [ ] Versions créées automatiquement
- [ ] Tests passent
- [ ] Build réussit
- [ ] Commit : "feat: implement publications base (CRUD)"

---

## PHASE 8 : Gestion Publications (MODULE 7 - Partie 2 : Médias & Drive)

### 8.1 Intégration Google Drive
- [ ] Créer `src/lib/google-drive.ts`
- [ ] Fonction `pickFileFromDrive(providerToken, mimeTypes)`
- [ ] Fonction `getFileUrl(fileId, providerToken)`
- [ ] Google Drive Picker API

**Tests:**
- [ ] Test unitaire : Picker retourne fileId

### 8.2 Upload Médias depuis Drive
- [ ] Dans page détails publication/version :
  - Section "Médias"
  - Bouton "Ajouter depuis Drive"
  - → Ouvre Google Picker (photos, vidéos, audio)
  - → Stocke dans `publication_media` avec `source = 'google_drive'`
- [ ] Preview des médias :
  - Images : thumbnail
  - Vidéos : video player HTML5
  - Audio : audio player HTML5

**Tests:**
- [ ] Test E2E : Ajouter image depuis Drive
- [ ] Test E2E : Ajouter vidéo depuis Drive

### 8.3 Intégration Spotify
- [ ] Créer `src/lib/spotify.ts`
- [ ] Fonction `searchTracks(query, spotifyToken)`
- [ ] Fonction `getTrackPreview(trackId)`
- [ ] Modal "Ajouter musique Spotify" :
  - Barre de recherche
  - Résultats avec preview (iframe Spotify ou audio)
  - Sélectionner track → ajouter à publication_media

**Tests:**
- [ ] Test E2E : Rechercher track Spotify
- [ ] Test E2E : Ajouter track à publication

### 8.4 Réorganisation Médias
- [ ] Drag & drop pour réordonner médias (changer `order_index`)
- [ ] Bouton supprimer média

**Tests:**
- [ ] Test E2E : Réordonner médias avec drag & drop

### 8.5 Validation Phase 8
- [ ] Intégration Drive fonctionnelle
- [ ] Intégration Spotify fonctionnelle
- [ ] Preview médias fonctionne
- [ ] Tests passent
- [ ] Commit : "feat: implement media management (Drive + Spotify)"

---

## PHASE 9 : Publications (MODULE 7 - Partie 3 : Correction Orthographe)

### 9.1 Intégration LanguageTool
- [ ] Créer `src/lib/languagetool.ts`
- [ ] Fonction `checkText(text, language)`
- [ ] Parser les erreurs retournées

**Tests:**
- [ ] Test unitaire : checkText détecte fautes

### 9.2 Correction dans Description
- [ ] Bouton "Vérifier orthographe" dans formulaire description
- [ ] Affichage inline des erreurs (soulignement rouge)
- [ ] Suggestions de correction au survol
- [ ] Auto-détection langue par phrase

**Tests:**
- [ ] Test E2E : Vérifier orthographe → erreurs affichées
- [ ] Test unitaire : Auto-détection langue

### 9.3 Dictionnaire Personnalisé
- [ ] Page `/settings/dictionary`
- [ ] Liste des mots ajoutés
- [ ] Bouton "Ajouter mot"
- [ ] Lors vérification orthographe, ignorer mots du dictionnaire

**Tests:**
- [ ] Test E2E : Ajouter mot au dictionnaire
- [ ] Test E2E : Mot du dictionnaire ignoré lors vérification

### 9.4 Validation Phase 9
- [ ] Correction orthographe fonctionne
- [ ] Dictionnaire personnalisé fonctionne
- [ ] Auto-détection langue
- [ ] Tests passent
- [ ] Commit : "feat: implement spell/grammar checking with LanguageTool"

---

## PHASE 10 : Publications (MODULE 7 - Partie 4 : Votes & Commentaires)

### 10.1 Système de Votes
- [ ] Générer validation items pour chaque version (pattern validator) :
  - Item "description"
  - Item "hashtags"
  - Item "scheduled-date"
  - Un item par média (ID unique)
- [ ] Dans page publication/version, chaque validation item votable :
  - Description : votes sous la description
  - Hashtags : votes sous les hashtags
  - Chaque média : votes sous chaque média
- [ ] Composant `VoteButtons` :
  - **5 boutons numériques : 1 2 3 4 5** (pattern validator)
  - 1 = Refus catégorique (veto)
  - 2 = Mauvais
  - 3 = Moyen
  - 4 = Bon
  - 5 = Excellent
  - Si vote 1 ou 2 → obliger commentaire
  - Afficher votes existants avec moyenne
  - Auteur ne peut pas voter
- [ ] Calcul statut selon règles exactes de REQUIREMENTS.md :
  - Veto power (vote 1)
  - Règles moyennes selon nombre de votes

**Tests:**
- [ ] Test E2E : Voter sur description
- [ ] Test E2E : Vote négatif sans commentaire → erreur
- [ ] Test E2E : Auteur ne peut pas voter
- [ ] Test unitaire : Calcul statut selon règles

### 10.2 Système de Commentaires
- [ ] Composant `Comments` :
  - Liste commentaires
  - Formulaire "Ajouter commentaire"
  - Bouton "Répondre" → fil de discussion
  - Affichage hiérarchique (parent → enfants)
- [ ] Indicateur "nouveaux commentaires" (is_read = false)
- [ ] Marquer commentaires comme lus lorsque vus

**Tests:**
- [ ] Test E2E : Ajouter commentaire
- [ ] Test E2E : Répondre à commentaire
- [ ] Test E2E : Voir indicateur nouveaux commentaires

### 10.3 Timestamps Vidéo
- [ ] Dans player vidéo, ajouter bouton "Capture timestamp"
- [ ] Formulaire commentaire : champ `timestamp_seconds` auto-rempli si capture
- [ ] Afficher timestamps comme liens cliquables dans commentaires
- [ ] Clic sur timestamp → déplacer curseur vidéo

**Tests:**
- [ ] Test E2E : Capturer timestamp et commenter
- [ ] Test E2E : Cliquer timestamp → curseur déplacé

### 10.4 Blocage Modifications & Votes
- [ ] Si version status = 'in_review', 'approved', 'refused' :
  - Bloquer édition description, hashtags, médias
  - Bloquer votes pour approved/refused
- [ ] Auteur peut toujours créer nouvelle version si refusée

**Tests:**
- [ ] Test E2E : Version approuvée → impossible de modifier
- [ ] Test E2E : Version refusée → créer v2

### 10.5 Validation Phase 10
- [ ] Système votes complet et règles respectées
- [ ] Système commentaires avec fils de discussion
- [ ] Timestamps vidéo fonctionnent
- [ ] Blocages fonctionnent
- [ ] Tests passent
- [ ] Commit : "feat: implement voting and commenting system"

---

## PHASE 11 : Publications (MODULE 7 - Partie 5 : Versions & Calendrier)

### 11.1 Système de Versions
- [ ] Bouton "Créer nouvelle version" si version refusée
- [ ] Copier éléments approuvés de version précédente vers nouvelle version
- [ ] Incrémenter `version_number`
- [ ] Afficher historique versions dans tab "Historique"

**Tests:**
- [ ] Test E2E : Version refusée → créer v2 → éléments approuvés copiés

### 11.2 Séparation Commentaires/Votes par Version
- [ ] Dans affichage commentaires/votes :
  - Afficher seulement ceux de la version courante
  - Tab "Versions précédentes" pour voir anciens commentaires/votes

**Tests:**
- [ ] Test E2E : Voir seulement commentaires de version courante

### 11.3 Calendrier Publications
- [ ] Page `/publications/calendar`
- [ ] Vue calendrier similaire à concerts
- [ ] Afficher publications planifiées (scheduled_date)
- [ ] Filtrer par plateforme, statut
- [ ] (Optionnel) Drag & drop pour changer date

**Tests:**
- [ ] Test E2E : Voir calendrier publications
- [ ] Test E2E : Filtrer par plateforme

### 11.4 Historique Publications
- [ ] Section "Contenu publié" dans `/publications`
- [ ] Liste publications avec `status = 'published'`
- [ ] Read-only

**Tests:**
- [ ] Test E2E : Voir publications publiées

### 11.5 Validation Phase 11
- [ ] Système versions complet
- [ ] Calendrier publications fonctionne
- [ ] Historique fonctionne
- [ ] Tests passent
- [ ] Commit : "feat: implement publication versions and calendar"

---

## PHASE 12 : Intégration Slack (MODULE 9)

### 12.1 Configuration Slack Webhooks
- [ ] Créer `src/lib/slack.ts`
- [ ] Fonction `sendSlackNotification(webhookUrl, message)`
- [ ] Page `/settings/slack` pour configurer :
  - Webhook URL
  - Événements à notifier (checkboxes)

**Tests:**
- [ ] Test unitaire : sendSlackNotification envoie message

### 12.2 Notifications Automatiques
- [ ] Trigger notification Slack lors de :
  - Concert créé
  - Concert statut → accepted
  - Publication version → approved
  - Publication → published
- [ ] Messages formatés avec :
  - Titre, description, lien vers détails
  - Icône emoji selon type

**Tests:**
- [ ] Test d'intégration : Concert créé → notification Slack envoyée

### 12.3 Validation Phase 12
- [ ] Webhooks Slack fonctionnels
- [ ] Notifications automatiques fonctionnent
- [ ] Configuration Slack dans settings
- [ ] Tests passent
- [ ] Commit : "feat: implement Slack notifications"

---

## PHASE 13 : PWA & Mobile Optimisations (MODULE 10)

### 13.1 Navigation Mobile
- [ ] Bottom bar navigation sur mobile (<768px)
- [ ] Icons : Home, Concerts, Publications, Map, More
- [ ] Sidebar navigation sur desktop
- [ ] Transitions fluides

**Tests:**
- [ ] Test E2E : Navigation mobile fonctionne

### 13.2 Touch Targets & Gestures
- [ ] Vérifier tous les boutons >= 44x44px
- [ ] Swipe horizontal pour naviguer entre tabs
- [ ] Pinch-zoom sur carte Google Maps
- [ ] Pull-to-refresh (optionnel)

**Tests:**
- [ ] Test manuel : Touch targets suffisants
- [ ] Test E2E : Gestures fonctionnent

### 13.3 Offline Support
- [ ] Service worker cache assets statiques
- [ ] Afficher message "Pas de connexion" si offline
- [ ] Page `/offline` avec message explicatif
- [ ] Pas de sync données offline (v1)

**Tests:**
- [ ] Test manuel : Déconnecter WiFi → message offline

### 13.4 PWA Manifest
- [ ] Vérifier manifest.json complet :
  - name, short_name, description
  - icons (192x192, 512x512)
  - theme_color, background_color
  - display: "standalone"
  - start_url, scope
- [ ] Tester installation sur Android/iOS

**Tests:**
- [ ] Test manuel : Installer PWA sur Android
- [ ] Test manuel : Installer PWA sur iOS
- [ ] Lighthouse PWA score > 90

### 13.5 Validation Phase 13
- [ ] PWA installable
- [ ] Navigation mobile fluide
- [ ] Touch targets OK
- [ ] Offline support basique
- [ ] Lighthouse PWA > 90
- [ ] Tests passent
- [ ] Commit : "feat: optimize PWA and mobile experience"

---

## PHASE 14 : Tests E2E Complets & Qualité

### 14.1 Tests E2E Critiques
- [ ] Parcours complet Gigator :
  1. Login → créer lieu (avec horaires d'ouverture) → créer contact → associer
  2. Créer concert avec horaires (portes, balance, début) → ajouter dépense
  3. Gérer le lineup : ajouter groupes, définir horaires de passage
  4. Ajouter captation vidéo rémunérée → vérifier dépense créée
  5. Ajouter parking payant → vérifier dépense créée
  6. Cliquer "Ouvrir dans Maps" → ouvre navigation
  7. Voir concert sur carte
  8. Voir concert dans calendrier
  9. Voir stats mises à jour (incluant coûts captation et parking)
- [ ] Parcours complet Matériel & Préparation :
  1. Login → ajouter matériel personnel
  2. Admin ajoute matériel partagé du groupe
  3. Indiquer localisation du matériel (chez qui)
  4. Créer concert → voir matériel associé
  5. Exclure un matériel non nécessaire pour ce concert
  6. Ouvrir checklist de préparation (J-3 à J-1)
  7. Valider son matériel comme "Prêt"
  8. Signaler un problème sur matériel partagé
  9. Voir notifications Slack de rappel
- [ ] Parcours complet Validator :
  1. Login → créer publication
  2. Ajouter description + hashtags
  3. Ajouter média depuis Drive
  4. Ajouter track Spotify
  5. Voter (2 users) → version approuvée
  6. Créer version refusée → créer v2
  7. Commenter avec timestamp vidéo
- [ ] Parcours Gmail :
  1. Sync Gmail → voir emails à traiter
  2. Lier email à contact
  3. Voir emails depuis page concert

**Tests:**
- [ ] Tous les parcours E2E passent

### 14.2 Couverture Tests Unitaires
- [ ] Vérifier couverture globale > 80%
- [ ] Tester tous les utils
- [ ] Tester tous les calculs (finances, votes, stats)
- [ ] Tester validations Zod

**Tests:**
```bash
npm run test:coverage  # Coverage > 80%
```

### 14.3 Lighthouse Audits
- [ ] Performance > 85
- [ ] Accessibility > 90
- [ ] Best Practices > 90
- [ ] PWA > 90
- [ ] SEO > 80

**Tests:**
```bash
npm run build
npm run preview
# Lighthouse sur mobile et desktop
```

### 14.4 Validation Phase 14
- [ ] Tous tests E2E passent
- [ ] Couverture > 80%
- [ ] Lighthouse scores OK
- [ ] Build réussit
- [ ] Commit : "test: complete E2E test coverage"

---

## PHASE 15 : CI/CD & Déploiement (MODULE Final)

### 15.1 GitHub Actions - CI
- [ ] Créer `.github/workflows/ci.yml`
- [ ] Trigger : PR vers main
- [ ] Jobs :
  - Linting (ESLint)
  - Tests unitaires (Vitest)
  - Tests E2E (Playwright)
  - Build check
- [ ] Fail si erreurs

**Tests:**
- [ ] Créer PR test → CI passe

### 15.2 GitHub Actions - Deploy
- [ ] Créer `.github/workflows/deploy.yml` (pattern validator)
- [ ] Trigger : merge vers main
- [ ] Utiliser **Workload Identity Federation** (pas de service account key) :
  - permissions: contents: read, id-token: write
  - google-github-actions/auth@v2
- [ ] Jobs :
  1. Checkout code
  2. Authenticate to Google Cloud via Workload Identity
  3. Setup gcloud CLI
  4. Configure Docker auth pour Artifact Registry
  5. Build Docker image avec build args (SUPABASE_URL, GOOGLE_API_KEY)
  6. Push image vers Artifact Registry
  7. Deploy sur **Cloud Run** (europe-west1, port 8080)
     - Unauthenticated access
     - Environment variables pour Spotify, Slack secrets
  8. Notification Slack du déploiement
  9. Output service URL vers GitHub Actions summary
- [ ] Concurrency limits pour éviter déploiements simultanés

**Tests:**
- [ ] Merge vers main → déploiement auto

### 15.3 Configuration GCP
- [ ] Créer projet GCP
- [ ] Activer APIs :
  - Cloud Run ou App Engine
  - Cloud Build
- [ ] Créer service account avec permissions
- [ ] Créer fichier `app.yaml` (App Engine) ou `Dockerfile` (Cloud Run)
- [ ] Configurer variables d'environnement dans GCP

**Tests:**
- [ ] Deploy manuel : `gcloud app deploy` (App Engine) ou `gcloud run deploy` (Cloud Run)
- [ ] App accessible publiquement

### 15.4 Variables d'Environnement
- [ ] Vérifier `.env.example` complet
- [ ] Documenter toutes les variables dans README
- [ ] Configurer secrets dans GitHub Actions
- [ ] Configurer variables dans GCP

### 15.5 Documentation Finale
- [ ] Mettre à jour README.md :
  - Description projet
  - Features
  - Stack technique
  - Instructions setup local
  - Instructions déploiement
  - Screenshots
- [ ] Créer `CONTRIBUTING.md` (si open source)
- [ ] Créer `CHANGELOG.md`

### 15.6 Validation Phase 15
- [ ] CI/CD fonctionnel
- [ ] App déployée sur GCP
- [ ] Documentation complète
- [ ] Commit : "ci: add GitHub Actions for CI/CD and GCP deployment"

---

## PHASE 16 : Validation Finale & Complétion

### 16.1 Tests Globaux
- [ ] `npm test` → tous passent
- [ ] `npm run test:e2e` → tous passent
- [ ] `npm run test:coverage` → > 80%
- [ ] `npm run build` → réussit
- [ ] `npm run lint` → aucune erreur
- [ ] `npm audit` → aucune vulnérabilité critique

### 16.2 Tests Manuels Mobiles
- [ ] Tester sur Android (Chrome)
- [ ] Tester sur iOS (Safari)
- [ ] Installer PWA
- [ ] Vérifier toutes les fonctionnalités sur mobile
- [ ] Vérifier gestures tactiles

### 16.3 Tests de Performance
- [ ] Lighthouse mobile Performance > 85
- [ ] Lighthouse desktop Performance > 90
- [ ] First Contentful Paint < 2s
- [ ] Time to Interactive < 4s

### 16.4 Sécurité
- [ ] RLS activé sur toutes les tables Supabase
- [ ] Pas de secrets dans le code
- [ ] Provider tokens jamais exposés
- [ ] HTTPS activé en production

### 16.5 Documentation
- [ ] README.md complet
- [ ] .env.example complet
- [ ] GUIDE.md à jour
- [ ] Commentaires dans code critiques

### 16.6 Checklist Complétion

Vérifier TOUS les critères de [REQUIREMENTS.md](REQUIREMENTS.md) :

1. ✅ Tous les 11 modules implémentés
2. ✅ Tous les tests passent (unitaires + E2E)
3. ✅ Couverture > 80%
4. ✅ Build réussit
5. ✅ Linting sans erreurs
6. ✅ PWA installable sur mobile
7. ✅ Lighthouse PWA > 90
8. ✅ Lighthouse Performance > 85
9. ✅ GitHub Actions fonctionnels (CI + Deploy)
10. ✅ Application déployée et accessible
11. ✅ Documentation complète
12. ✅ Gestion du matériel et préparation concerts fonctionnels
13. ✅ Gestion des horaires (salle, balance, concert) et lineup fonctionnelle
14. ✅ Gestion du parking (statut, adresse, code d'accès, prix) fonctionnelle

### 16.7 Message de Complétion

Quand TOUT est terminé, afficher :

```
<promise>BANDMANAGER_COMPLETE</promise>

🎸 BandManager - Application COMPLÈTE 🎉

✅ MODULE 1 : Authentification & Users
✅ MODULE 2 : Annuaire Lieux & Contacts
✅ MODULE 3 : Gestion Concerts (avec captation photo/vidéo/audio et parking)
✅ MODULE 4 : Calendrier
✅ MODULE 5 : Carte Interactive
✅ MODULE 6 : Statistiques
✅ MODULE 7 : Gestion Publications (Validator)
✅ MODULE 8 : Intégration Gmail
✅ MODULE 9 : Intégration Slack
✅ MODULE 10 : PWA & Mobile
✅ MODULE 11 : Gestion Matériel & Préparation Concerts

📊 Tests : [X/X] passent (couverture: X%)
📦 Build : Réussi
🔍 Lint : Aucune erreur
🔒 Audit : Aucune vulnérabilité critique
📱 PWA : Installable sur Android & iOS
🚀 Déploiement : https://[votre-app].run.app
📖 Documentation : Complète

L'application BandManager est prête à être utilisée !
Fusion de Gigator + Validator réussie ✨
```

---

## Notes Importantes pour Ralph Loop

### Priorités
1. **Mobile-first** : TOUJOURS tester sur mobile d'abord
2. **Tests** : Écrire tests AVANT ou PENDANT, pas après
3. **Supabase RLS** : Activer et tester sécurité
4. **Commits réguliers** : Après chaque phase
5. **Référence gigator** : Consulter mathieusab/gigator pour architecture

### En Cas de Blocage
- Après 3 tentatives, documenter le problème
- Créer issue GitHub si nécessaire
- Passer à la tâche suivante
- Revenir plus tard avec plus de contexte

### Points Critiques
- ⚠️ NE JAMAIS commiter secrets/tokens
- ⚠️ Toujours valider données côté serveur (Supabase RLS)
- ⚠️ Tester OAuth Google avec scopes Gmail + Drive
- ⚠️ Gérer expiration des provider tokens
- ⚠️ Optimiser requêtes DB (indexes, pagination)

### Outils MCP à Utiliser (OBLIGATOIRE)

Claude **DOIT** utiliser les serveurs MCP connectés pour les tâches suivantes :

#### MCP GitHub (`mcp__github-mcp__*`)
- **Créer/modifier des fichiers** sur GitHub : `create_or_update_file`, `push_files`
- **Gérer les PRs** : `create_pull_request`, `get_pull_request`, `merge_pull_request`
- **Gérer les issues** : `create_issue`, `list_issues`, `update_issue`
- **Créer des branches** : `create_branch`
- **Rechercher du code** : `search_code`, `search_repositories`

#### MCP Supabase (`mcp__supabase-mcp__*`)
- **Migrations** : jamais par le MCP (`apply_migration` proscrit) ; fichier dans `supabase/migrations/` puis `supabase db push --linked` (BAR-1153, voir `CLAUDE.md`)
- **Exécuter des requêtes SQL** : `execute_sql`, en **lecture seule** (diagnostic, empreinte)
- **Lister les tables** : `list_tables`
- **Consulter la documentation** : `search_docs`
- **Générer les types TypeScript** : `generate_typescript_types`
- **Gérer les Edge Functions** : `deploy_edge_function`, `list_edge_functions`
- **Obtenir les clés API** : `get_project_url`, `get_publishable_keys`
- **Vérifier les problèmes de sécurité** : `get_advisors`
- **Consulter les logs** : `get_logs`

#### MCP GCloud (`mcp__gcloud-mcp__*`)
- **Exécuter des commandes gcloud** : `run_gcloud_command`
- Déploiement Cloud Run, configuration GCP, etc.

**⚠️ IMPORTANT :** Ne PAS utiliser les commandes bash pour ces tâches si un MCP est disponible. Les MCP offrent une meilleure intégration et gestion des erreurs.

---

Bonne chance ! 🚀
