# BandManager - Spécifications du Projet
## Application Complète de Gestion de Groupe Musical

## Vue d'ensemble

**BandManager** est une Progressive Web App (PWA) mobile-first qui fusionne les fonctionnalités de **Gigator** (gestion de concerts) et **Validator** (validation de contenu social media) en une seule application moderne pour groupes musicaux.

L'application doit être **agréable à utiliser sur mobile** en priorité et installable sur Android et iOS via le navigateur.

## Stack Technologique

### Frontend
- **Framework**: React 19 + TypeScript
- **Build Tool**: Vite
- **Routing**: react-router-dom v7
- **Styling**: Tailwind CSS avec dark mode (class-based + CSS variables)
- **UI Components**:
  - shadcn/ui (composants de base)
  - lucide-react (icônes)
  - tailwindcss-animate (animations)
- **PWA**: vite-plugin-pwa avec manifest et service worker
- **Cartes**: Google Maps JavaScript API
- **Charts**: recharts (pour statistiques)

### Backend & Services
- **Base de données**: Supabase (PostgreSQL + Auth)
- **Authentification**: Google OAuth via Supabase Auth
- **Stockage fichiers**: Google Drive API
- **Email**: Gmail API (lecture seule)
- **Notifications**: Slack API (webhooks)
- **Correction orthographe**: LanguageTool API
- **Musique**: Spotify Web API

### Déploiement & CI/CD
- **Hosting**: Google Cloud Platform (Cloud Run ou App Engine)
- **CI/CD**: GitHub Actions (déploiement auto sur merge main)
- **Environnement dev**: GitHub Codespaces

### Outils MCP (Model Context Protocol) - OBLIGATOIRE

Claude **DOIT** utiliser les serveurs MCP connectés plutôt que les commandes bash pour les tâches suivantes :

| MCP | Utilisation obligatoire |
|-----|------------------------|
| **GitHub MCP** | PRs, issues, branches, push de fichiers, reviews |
| **Supabase MCP** | Migrations SQL, requêtes, types TypeScript, Edge Functions, audits sécurité |
| **GCloud MCP** | Déploiement Cloud Run, configuration GCP |

**⚠️ Les MCP offrent :**
- Meilleure gestion des erreurs
- Intégration native avec les services
- Sécurité renforcée (pas de tokens exposés en CLI)
- Logs et traçabilité automatiques

## Architecture Générale

```
bandmanager/
├── .github/
│   └── workflows/
│       ├── deploy.yml          # Déploiement auto sur merge main
│       └── ci.yml              # Tests CI
├── public/
│   ├── manifest.json           # PWA manifest
│   └── icons/                  # Icons pour PWA
├── src/
│   ├── app/                    # Routes principales
│   │   ├── concerts/           # Module Concerts (Gigator)
│   │   ├── venues/             # Module Lieux
│   │   ├── contacts/           # Module Contacts
│   │   ├── equipment/          # Module Matériel
│   │   ├── publications/       # Module Publications (Validator)
│   │   ├── calendar/           # Calendrier unifié
│   │   ├── map/                # Carte interactive
│   │   ├── stats/              # Statistiques
│   │   └── settings/           # Paramètres
│   ├── components/
│   │   ├── ui/                 # shadcn components
│   │   └── features/           # Feature components
│   ├── lib/
│   │   ├── supabase.ts         # Client Supabase
│   │   ├── google-auth.ts      # Google OAuth
│   │   ├── google-drive.ts     # Drive integration
│   │   ├── gmail.ts            # Gmail integration
│   │   ├── spotify.ts          # Spotify integration
│   │   ├── slack.ts            # Slack webhooks
│   │   └── languagetool.ts     # Correction orthographe
│   ├── hooks/                  # Custom React hooks
│   ├── types/                  # TypeScript types
│   └── utils/                  # Utilitaires
├── supabase/
│   ├── migrations/             # SQL migrations
│   └── seed.sql               # Données de test
├── .env.example
├── vite.config.ts
├── tailwind.config.ts
└── package.json
```

## Modèle de Données (Supabase)

### Table: `app_users`
Utilisateurs autorisés de l'application (membres du groupe).

```sql
- email: text (PK)
- name: text (NOT NULL, non vide après btrim, 40 caractères au plus)
- role: enum ('admin', 'member')
- is_active: boolean (default true)
- color: text (couleur du membre ; modifiable par un admin seulement)
- instruments: text[] (default '{}' ; 10 au plus, chacun de 1 à 30 caractères)
- phone: text (facultatif, format E.164 : +33612345678)
- created_at: timestamp
- updated_at: timestamp
```

Un membre modifie lui-même son `name`, son `phone` et ses `instruments`. `role`, `is_active`, `email` et `color` ne sont modifiables que par un administrateur (déclencheur `app_users_protect_sensitive_columns`, BAR-842).

### Table: `app_user_identities`
Lien entre auth Supabase et utilisateurs autorisés (pattern validator).

```sql
- auth_uid: uuid (PK, FK -> auth.users)
- email: text (unique, FK -> app_users.email)
- last_login_at: timestamp (heure du serveur à chaque connexion)
- previous_login_at: timestamp (connexion précédente, tenue par la base, jamais par le client)
- created_at: timestamp
- updated_at: timestamp
```

### Table: `venues`
Annuaire des lieux (salles, festivals, etc.).

```sql
- id: uuid (PK)
- name: text (not null)
- type: enum ('salle', 'festival', 'bar', 'autre')
- address: text
- city: text
- country: text
- postal_code: text
- lat: float
- lng: float
- capacity: integer
- opening_time: time (nullable) -- Heure d'ouverture habituelle de la salle
- closing_time: time (nullable) -- Heure de fermeture habituelle de la salle
- website: text
- phone: text
- email: text
- instagram: text
- notes: text
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- `opening_time` et `closing_time` sont les horaires habituels de la salle (utile pour planifier les balances et concerts)
- Ces horaires peuvent être différents des horaires spécifiques d'un concert

### Table: `contacts`
Annuaire des contacts (programmateurs, organisateurs).

```sql
- id: uuid (PK)
- first_name: text
- last_name: text
- role: text (ex: "Programmateur", "Gérant", "Connaissance")
- email: text
- phone: text
- instagram: text
- notes: text
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

### Table: `venue_contacts`
Relation many-to-many entre venues et contacts.

```sql
- id: uuid (PK)
- venue_id: uuid (FK -> venues)
- contact_id: uuid (FK -> contacts)
- is_primary: boolean (contact principal du lieu)
- created_at: timestamp
```

### Table: `concerts`
Concerts passés et à venir.

```sql
- id: uuid (PK)
- date_start: timestamp (not null) -- Date du concert
- date_end: timestamp
- doors_time: time (nullable) -- Heure d'ouverture des portes au public
- soundcheck_time: time (nullable) -- Heure de la balance
- concert_start_time: time (nullable) -- Heure de début du concert (1er groupe)
- status: enum ('contacted', 'negotiating', 'accepted', 'refused', 'completed', 'cancelled')
- venue_id: uuid (FK -> venues)
- contact_id: uuid (FK -> contacts, nullable)
- cachet: decimal (montant cachet)
- expenses: decimal (dépenses prévues)
- notes: text
- setlist_id: uuid (FK -> setlists, nullable)
- gmail_thread_id: text (ID du thread Gmail associé)
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- `doors_time` : Heure d'ouverture des portes au public
- `soundcheck_time` : Heure de la balance (important pour la préparation)
- `concert_start_time` : Heure de début du concert (premier groupe)
- Le détail des horaires de passage de chaque groupe est dans la table `concert_lineup`

### Table: `concert_expenses`
Dépenses liées à un concert (transport, hébergement, captation, parking, etc.).

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts)
- category: enum ('transport', 'hebergement', 'repas', 'materiel', 'captation', 'parking', 'autre')
- description: text
- amount: decimal
- paid_by: uuid (FK -> app_users)
- created_at: timestamp
```

### Table: `concert_parking`
Informations sur le parking pour le jour du concert.

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts, not null, unique)
- status: enum ('reserved', 'to_book', 'not_needed', 'free_parking')
- address: text (nullable) -- Adresse du parking
- lat: float (nullable) -- Coordonnées pour Google Maps
- lng: float (nullable) -- Coordonnées pour Google Maps
- google_maps_url: text (nullable) -- Lien direct Google Maps
- access_code: text (nullable) -- Code d'accès si parking privé
- price: decimal (nullable) -- Prix si parking payant (automatiquement ajouté aux dépenses)
- notes: text
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- Un concert peut avoir au maximum un parking associé (`unique` sur `concert_id`)
- `status` :
  - `reserved` : Place réservée/confirmée
  - `to_book` : À réserver (action requise)
  - `not_needed` : Pas besoin de parking
  - `free_parking` : Parking gratuit disponible
- Si `price` est défini et > 0, une dépense de catégorie 'parking' est automatiquement créée/synchronisée dans `concert_expenses`
- `google_maps_url` permet d'ouvrir directement la navigation vers le parking

### Table: `concert_captation`
Informations sur la captation photo/vidéo/audio d'un concert.

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts, not null)
- type: enum ('photo', 'video', 'audio')
- contact_id: uuid (FK -> contacts, nullable) -- Personne en charge si contact existant
- contact_name: text (nullable) -- Nom si pas de contact existant
- contact_email: text (nullable)
- contact_phone: text (nullable)
- is_paid: boolean (default false)
- amount: decimal (nullable) -- Montant si payé (automatiquement ajouté aux dépenses)
- notes: text
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- Une captation peut être liée à un contact existant (`contact_id`) OU avoir des infos de contact manuelles (`contact_name`, `contact_email`, `contact_phone`)
- Si `is_paid = true` et `amount` est défini, une dépense de catégorie 'captation' est automatiquement créée/synchronisée dans `concert_expenses`
- Un concert peut avoir plusieurs captations (photo + vidéo par exemple)

### Table: `publications`
Publications social media (posts, stories, reels).

```sql
- id: uuid (PK)
- type: enum ('post', 'story', 'reel')
- platform: enum ('instagram', 'facebook', 'tiktok', 'youtube')
- scheduled_date: timestamp
- published_date: timestamp (nullable)
- status: enum ('draft', 'in_review', 'approved', 'refused', 'published')
- current_version: integer (version actuelle)
- author_id: uuid (FK -> app_users)
- created_at: timestamp
- updated_at: timestamp
```

### Table: `publication_versions`
Versions d'une publication (v1, v2, etc. après refus).
Pattern validator : chaque version est liée via versionGroupId.

```sql
- id: uuid (PK)
- publication_id: uuid (FK -> publications)
- version_group_id: uuid (not null) -- Groupe toutes les versions ensemble
- version_number: integer (1, 2, 3...)
- previous_version_id: uuid (nullable, FK -> publication_versions) -- Version précédente
- description: text
- hashtags: text[]
- status: enum ('in_review', 'approved', 'refused')
- created_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Note :** Les versions d'une même publication partagent le même `version_group_id`.
`previous_version_id` permet de tracer l'historique (v2 → v1, v3 → v2, etc.)

### Table: `publication_media`
Médias associés à une version de publication.

```sql
- id: uuid (PK)
- version_id: uuid (FK -> publication_versions)
- type: enum ('photo', 'video', 'audio')
- source: enum ('google_drive', 'spotify', 'upload')
- google_drive_id: text (nullable)
- spotify_track_id: text (nullable)
- file_url: text (nullable, si upload direct)
- file_name: text
- mime_type: text
- duration: integer (secondes, pour video/audio)
- order_index: integer (ordre d'affichage)
- created_at: timestamp
```

### Table: `publication_votes`
Votes sur les validation items d'une version (pattern validator).

```sql
- card_id: text (PK, composite avec item_id et user_id)
- item_id: text (PK, ex: 'description', 'hashtags', 'media-uuid')
- user_id: uuid (PK, FK -> app_users)
- vote: smallint (1-5, nullable)
  # 1 = Refus catégorique (veto)
  # 2 = Mauvais
  # 3 = Moyen
  # 4 = Bon
  # 5 = Excellent
- comment: text (nullable)
- updated_at: timestamp
```

**Note :** Composite PK (card_id, item_id, user_id) = un vote par user par item.
Le vote 1 a un pouvoir de veto (refus automatique de l'item).

### Table: `publication_comments`
Commentaires avec timestamps pour vidéos et fil de discussion.

```sql
- id: uuid (PK)
- version_id: uuid (FK -> publication_versions)
- element_type: enum ('description', 'hashtags', 'media', 'general')
- element_id: uuid (nullable)
- user_id: uuid (FK -> app_users)
- parent_comment_id: uuid (FK -> publication_comments, nullable pour réponses)
- comment: text (not null)
- timestamp_seconds: integer (nullable, pour commentaire sur vidéo)
- is_read: boolean (default false)
- created_at: timestamp
- updated_at: timestamp
```

### Table: `custom_dictionary`
Dictionnaire personnalisé pour correction orthographe (pattern validator).

```sql
- user_id: uuid (PK, composite avec word)
- word: text (PK)
- created_at: timestamp
- updated_at: timestamp
```

**Note :** Composite PK (user_id, word) = chaque user a son propre dictionnaire.
Pas de champ language car LanguageTool auto-détecte la langue.

### Table: `gmail_threads`
Cache des conversations Gmail (pour éviter trop d'appels API).

```sql
- id: uuid (PK)
- thread_id: text (unique, ID Gmail)
- contact_email: text
- subject: text
- snippet: text
- last_message_date: timestamp
- message_count: integer
- is_processed: boolean (traité et ajouté dans l'app)
- created_at: timestamp
- updated_at: timestamp
```

### Table: `equipment`
Matériel des musiciens et du groupe.

```sql
- id: uuid (PK)
- name: text (not null)
- description: text
- category: enum ('instrument', 'amplification', 'cable', 'accessoire', 'in-ears', 'technique', 'autre')
- owner_type: enum ('personal', 'shared') -- personnel ou partagé (groupe)
- owner_id: uuid (FK -> app_users, nullable si shared)
- stored_at_user_id: uuid (FK -> app_users, nullable) -- chez qui est stocké le matériel
- photo_url: text (nullable)
- notes: text
- is_active: boolean (default true)
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- `owner_type = 'personal'` : Matériel appartenant à un musicien (`owner_id` requis)
- `owner_type = 'shared'` : Matériel du groupe (`owner_id` = null)
- `stored_at_user_id` : Permet de savoir chez qui est physiquement stocké le matériel (peut être différent du propriétaire)

### Table: `concert_equipment`
Matériel nécessaire pour un concert et son statut de préparation.

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts, not null)
- equipment_id: uuid (FK -> equipment, not null)
- is_required: boolean (default true) -- matériel nécessaire pour ce concert
- status: enum ('pending', 'ready', 'missing', 'issue') (default 'pending')
- checked_by: uuid (FK -> app_users, nullable)
- checked_at: timestamp (nullable)
- notes: text (nullable)
- created_at: timestamp
- updated_at: timestamp
```

**Notes :**
- `is_required = true` : Ce matériel est nécessaire pour le concert
- `status` :
  - `pending` : Pas encore vérifié
  - `ready` : Prêt pour le concert
  - `missing` : Matériel manquant
  - `issue` : Problème signalé (voir notes)
- Un musicien valide son propre matériel (owner_type = 'personal') ou le matériel partagé qu'il a chez lui

### Table: `concert_preparation`
Suivi de la phase de préparation d'un concert.

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts, unique)
- status: enum ('not_started', 'in_progress', 'completed', 'overdue') (default 'not_started')
- reminder_sent_3_days: boolean (default false)
- reminder_sent_1_day: boolean (default false)
- completed_at: timestamp (nullable)
- created_at: timestamp
- updated_at: timestamp
```

**Notes :**
- La préparation démarre automatiquement 3 jours avant le concert
- Status `overdue` si non complétée la veille du concert
- Les rappels Slack sont envoyés à J-3 et J-1

### Table: `concert_lineup`
Ordre de passage et horaires de chaque groupe/artiste pour un concert.

```sql
- id: uuid (PK)
- concert_id: uuid (FK -> concerts, not null)
- artist_name: text (not null) -- Nom du groupe/artiste
- set_start_time: time (nullable) -- Heure de début de passage
- set_end_time: time (nullable) -- Heure de fin de passage
- set_duration_minutes: integer (nullable) -- Durée du set en minutes
- order_index: integer (not null) -- Ordre de passage (1 = premier, 2 = deuxième, etc.)
- is_headliner: boolean (default false) -- Tête d'affiche
- is_own_band: boolean (default false) -- True si c'est notre groupe
- notes: text
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

**Notes :**
- Un concert peut avoir plusieurs groupes dans son lineup
- `order_index` : Ordre de passage (1 = premier groupe, 2 = deuxième, etc.)
- `is_headliner` : Indique si c'est la tête d'affiche
- `is_own_band` : Indique si c'est notre propre groupe (pour le distinguer des autres groupes)
- Les horaires peuvent être définis soit par `set_start_time`/`set_end_time`, soit par `set_start_time` + `set_duration_minutes`
- Par défaut, notre groupe devrait toujours être ajouté au lineup avec `is_own_band = true`

### Table: `setlists`
Setlists pour concerts.

```sql
- id: uuid (PK)
- name: text (not null)
- duration_minutes: integer
- created_at: timestamp
- updated_at: timestamp
- created_by: uuid (FK -> app_users)
```

### Table: `songs`
Morceaux du répertoire.

```sql
- id: uuid (PK)
- title: text (not null)
- artist: text
- duration_minutes: integer
- created_at: timestamp
```

### Table: `setlist_songs`
Relation many-to-many setlists et songs.

```sql
- id: uuid (PK)
- setlist_id: uuid (FK -> setlists)
- song_id: uuid (FK -> songs)
- order_index: integer
```

## Row-Level Security (RLS)

Toutes les tables doivent avoir RLS activé :

- **app_users** : Seuls les admins peuvent voir/modifier tous les users
- **Toutes les autres tables** : Accessibles uniquement si `is_active = true`
- **Opérations de modification** : Vérifier le rôle (admin vs member)

## Fonctionnalités Détaillées

---

## MODULE 1 : AUTHENTIFICATION & USERS

### Fonctionnalités

1. **Connexion Google OAuth**
   - Sign-in avec compte Google
   - Récupération avatar + email + nom
   - Stockage du `provider_token` pour accès Gmail/Drive
   - Déconnexion

2. **Gestion des utilisateurs (Admin uniquement)**
   - Liste des utilisateurs
   - Activer/désactiver un utilisateur
   - Changer le rôle (admin/member/viewer)
   - Attribuer la couleur d'un membre

3. **Départ d'un membre (BAR-834)**
   - Quand un membre quitte le groupe, son compte est désactivé et son nom reste dans l'historique (votes, matériel, encaissements…). On ne supprime pas sa fiche.
   - Sa fiche est alors figée : il ne peut plus la modifier (seul un administrateur actif le peut). Son téléphone est effacé à la désactivation et n'est pas restauré s'il est réactivé ; son nom, ses instruments et sa couleur sont conservés (BAR-894).

### Critères d'acceptation

- ✅ OAuth Google fonctionne sur mobile
- ✅ Provider token stocké en session pour APIs Google
- ✅ Utilisateurs non actifs ne peuvent pas accéder à l'app
- Un membre qui quitte le groupe est désactivé, pas supprimé : son nom reste affiché dans l'historique
- Un membre désactivé ne peut plus modifier sa fiche, et son téléphone est effacé à la désactivation (vérifié dans la base : politique RLS et déclencheur)
- ✅ Page d'accès refusé pour comptes non autorisés

---

## MODULE 2 : ANNUAIRE LIEUX & CONTACTS

### Fonctionnalités

1. **Gestion des Lieux**
   - CRUD complet sur les lieux
   - Recherche/filtrage par nom, ville, type
   - Géolocalisation automatique via le géocodeur de l'API Maps JavaScript (`google.maps.Geocoder`),
     seulement si l'adresse a changé ou si les coordonnées manquent ; un échec n'empêche pas
     l'enregistrement : lieu sans coordonnées, avec un message (BAR-1247)
   - Suggestions Google Places chargées à la première saisie (3 caractères), jamais à l'ouverture
     du formulaire (RGPD, BAR-1246 / BAR-1247)
   - **Horaires d'ouverture/fermeture** de la salle (optionnel)
   - Affichage des contacts associés

2. **Gestion des Contacts**
   - CRUD complet sur les contacts
   - Recherche/filtrage par nom, email
   - Affichage des lieux associés
   - Lien vers conversations Gmail

3. **Association Lieux ↔ Contacts**
   - Ajouter/retirer contacts à un lieu
   - Marquer un contact comme principal

### Critères d'acceptation

- ✅ CRUD complet fonctionnel et responsive mobile
- ✅ Recherche instantanée (debounced)
- ✅ Géocodage automatique si adresse fournie
- ✅ Tests unitaires couverture > 80%

---

## MODULE 3 : GESTION DES CONCERTS

### Fonctionnalités

1. **CRUD Concerts**
   - Créer/modifier/supprimer un concert
   - Champs : date début/fin, lieu, contact, cachet, dépenses, notes, statut
   - **Horaires du concert** :
     - Heure d'ouverture des portes (`doors_time`)
     - Heure de la balance (`soundcheck_time`)
     - Heure de début du concert (`concert_start_time`)
   - Lier une setlist au concert
   - Lier un thread Gmail au concert

2. **Pipeline de Statuts**
   - **contacted** → contact initial effectué
   - **negotiating** → négociation en cours
   - **accepted** → concert confirmé
   - **refused** → proposition refusée
   - **completed** → concert passé
   - **cancelled** → concert annulé

3. **Gestion des Dépenses**
   - Ajouter dépenses par concert
   - Catégories : transport, hébergement, repas, matériel, captation, parking, autre
   - Calculer bilan financier (cachet - dépenses)

4. **Vue Liste**
   - Section "À venir" (chronologique)
   - Section "Passés" (inverse chronologique)
   - Filtrage par statut
   - Icônes de statut visibles

5. **Intégration Gmail**
   - Bouton "Voir emails" sur un concert
   - Affiche le thread Gmail avec le contact du concert
   - Marquer thread comme "traité"

6. **Gestion de la Captation** (Nouveau)
   - Ajouter une ou plusieurs captations par concert (photo, vidéo, audio)
   - Pour chaque captation :
     - Type de captation (photo/vidéo/audio)
     - Personne en charge :
       - Soit lien vers un contact existant
       - Soit informations manuelles (nom, email, téléphone)
     - Affichage des coordonnées du responsable
     - Indicateur si la personne est rémunérée
     - Montant de la rémunération (si payée)
   - Si captation payée : le montant est automatiquement ajouté aux dépenses du concert (catégorie 'captation')
   - Vue récapitulative des captations dans la page détail du concert

7. **Gestion du Parking** (Nouveau)
   - Chaque concert peut avoir un parking associé
   - Informations du parking :
     - Statut : réservé, à réserver, pas besoin, parking gratuit
     - Adresse du parking (avec géolocalisation)
     - Lien Google Maps pour navigation directe
     - Code d'accès (si parking privé payant)
     - Prix (si parking payant)
   - Si parking payant : le prix est automatiquement ajouté aux dépenses du concert (catégorie 'parking')
   - Affichage visuel :
     - Badge de statut coloré (🟢 réservé, 🟡 à réserver, ⚪ pas besoin, 🔵 gratuit)
     - Bouton "Ouvrir dans Maps" pour lancer la navigation
   - Vue récapitulative dans la page détail du concert

8. **Phase de Préparation du Concert** (Nouveau)
   - Checklist de matériel à vérifier avant le concert
   - Période de préparation : entre J-3 et J-1
   - Chaque musicien valide son matériel personnel
   - Le matériel partagé est validé par celui qui l'a chez lui
   - Indicateur de progression de la préparation
   - Alertes pour matériel manquant ou problématique

9. **Gestion du Lineup (Ordre de passage)** (Nouveau)
   - Ajouter/modifier/supprimer des groupes/artistes au lineup d'un concert
   - Pour chaque groupe :
     - Nom du groupe/artiste
     - Heure de début de passage
     - Heure de fin de passage (ou durée du set)
     - Ordre de passage (1er, 2ème, etc.)
     - Indicateur tête d'affiche
     - Indicateur "notre groupe" (pour distinguer des autres groupes)
   - Vue chronologique du déroulement de la soirée :
     - Ouverture des portes
     - Balance(s)
     - Passage de chaque groupe avec horaires
   - Notre groupe est automatiquement ajouté au lineup à la création du concert
   - Vue récapitulative dans la page détail du concert

### Critères d'acceptation

- ✅ CRUD complet avec validation
- ✅ Pipeline de statuts respecté
- ✅ Gestion des horaires (portes, balance, début concert)
- ✅ Gestion du lineup (ordre de passage avec horaires)
- ✅ Calcul financier automatique (cachet - dépenses)
- ✅ Intégration Gmail fonctionnelle
- ✅ Gestion de la captation (photo/vidéo/audio) avec contact et rémunération
- ✅ Coûts de captation intégrés automatiquement aux dépenses
- ✅ Gestion du parking (statut, adresse, code d'accès, prix)
- ✅ Coût du parking intégré automatiquement aux dépenses
- ✅ Lien Google Maps pour navigation vers le parking
- ✅ Phase de préparation avec checklist matériel
- ✅ Responsive mobile
- ✅ Tests E2E : créer concert, définir horaires, gérer lineup, ajouter dépense, ajouter captation, gérer parking, voir emails, valider préparation

---

## MODULE 4 : CALENDRIER UNIFIÉ

### Fonctionnalités

1. **Vue Calendrier Mensuelle**
   - Navigation mois par mois
   - Affichage de tous les concerts comme événements
   - Clic sur événement → modal avec détails + lien vers page concert

2. **Types d'événements**
   - Concerts
   - (Future : répétitions, réunions)

### Critères d'acceptation

- ✅ Navigation fluide sur mobile
- ✅ Affichage clair des événements
- ✅ Gestion de plusieurs concerts le même jour
- ✅ Tests E2E : naviguer calendrier, cliquer événement

---

## MODULE 5 : CARTE INTERACTIVE

### Fonctionnalités

1. **Google Maps avec pins**
   - Pin pour chaque concert (ayant lat/lng)
   - Clic sur pin → preview (nom lieu + date)
   - Clic sur preview → page concert détaillée
   - Chargement à la demande (RGPD, BAR-1246 / BAR-1247) : aucun appel à Google à l'ouverture de
     la page. Un encart explique que l'adresse IP de l'appareil est transmise à Google et propose
     « Afficher la carte », avec l'option « Toujours afficher la carte sur cet appareil »
     (localStorage, rien côté serveur), retirée par « Ne plus charger la carte automatiquement ».
     Filtres et concerts sans coordonnées restent utilisables sans la carte.

2. **Filtres**
   - Filtrer par statut de concert
   - Filtrer par période (prochains 3 mois, année, tout)

3. **Planification de tournées (Future)**
   - Sélectionner plusieurs concerts
   - Calculer itinéraire optimal
   - Estimer coûts de transport

### Critères d'acceptation

- ✅ Carte affichée correctement sur mobile
- ✅ Pins clickables
- ✅ Géolocalisation des lieux fonctionnelle
- ✅ Gestion gracieuse des lieux sans coordonnées
- ✅ Tests E2E : afficher carte, cliquer pin

---

## MODULE 6 : STATISTIQUES

### Fonctionnalités

1. **Métriques Générales**
   - Nombre total de concerts (par statut)
   - Revenus totaux (cachets)
   - Dépenses totales
   - Bilan net

2. **Graphiques**
   - Concerts par mois (bar chart)
   - Revenus vs dépenses par mois (line chart)
   - Répartition par statut (pie chart)

3. **Filtres**
   - Période (mois, trimestre, année, tout)

### Critères d'acceptation

- ✅ Dashboard avec KPIs clairs
- ✅ Graphiques responsive mobile
- ✅ Données à jour
- ✅ Tests unitaires sur calculs

---

## MODULE 7 : GESTION DES PUBLICATIONS (Validator)

### Fonctionnalités

1. **CRUD Publications**
   - Créer une publication (post/story/reel)
   - Définir plateforme (Instagram, Facebook, TikTok, YouTube)
   - Définir date de publication prévue
   - Description + hashtags

2. **Système de Versions**
   - Version initiale (v1)
   - Si refusée → créer v2, v3, etc.
   - Chaque version contient : description, hashtags, médias
   - Les éléments approuvés de la version précédente sont copiés

3. **Gestion des Médias**
   - Upload depuis Google Drive (photos, vidéos)
   - Upload fichier audio depuis Drive
   - Lier track Spotify (avec preview)
   - Preview Spotify intégré
   - **Pattern validator** : Vite middleware `/api/spotify/search` pour proxy Spotify API
     - Gère l'auth client credentials flow
     - Cache les tokens (30s+)
     - Évite d'exposer les credentials client-side

4. **Correction Orthographe/Grammaire**
   - Vérification automatique avec LanguageTool
   - Auto-détection de la langue par phrase
   - Dictionnaire personnalisé (whitelist)
   - Affichage des erreurs inline
   - Suggestions de correction

5. **Système de Votes**
   - **Pattern validator** : Génération de validation items pour chaque élément
     - Un item pour la description
     - Un item pour les hashtags
     - Un item par média (photo/vidéo/audio)
     - Un item pour la date de publication
     - Chaque item a un ID unique (ex: "description", "media-uuid-123")
   - Chaque validation item votable séparément
   - **5 niveaux numériques** (pattern validator) :
     - **1** = Refus catégorique (veto power)
     - **2** = Mauvais
     - **3** = Moyen
     - **4** = Bon
     - **5** = Excellent
   - Vote négatif (1-2) impossible sans commentaire
   - **Règles de décision** (exactement comme validator) :
     - **Veto Power** : Si au moins 1 vote = 1 → **refusé** (automatique, peu importe les autres votes)
     - **0 vote** : En attente
     - **1 vote** (≠ 1) : En attente (pas assez de votes)
     - **2 votes** :
       - Moyenne < 3 → **refusé**
       - 3 ≤ moyenne < 4 → **en attente**
       - Moyenne ≥ 4 → **validé**
     - **3+ votes** :
       - Moyenne < 4 → **refusé**
       - Moyenne ≥ 4 → **validé**
   - **Règles de version** :
     - Si un validation item refusé → version refusée
     - Si tous validation items validés → version validée
     - Sinon → version en revue
   - **Restrictions** :
     - Auteur ne peut pas voter
     - Modifications bloquées une fois version en revue
     - Votes bloqués pour versions approuvées/refusées/publiées

6. **Système de Commentaires**
   - Commenter chaque élément
   - Répondre à un commentaire (fil de discussion)
   - Timestamps pour vidéos (horodatage)
   - Bouton "Capture timestamp" dans player vidéo
   - Clic sur timestamp → déplace curseur vidéo
   - Indicateur de nouveaux commentaires non lus

7. **Calendrier de Publications**
   - Vue calendrier des publications planifiées
   - Filtrer par plateforme, statut
   - Drag & drop pour changer date (optionnel)

8. **Historique des Publications**
   - Section "Contenu publié"
   - Archive des publications passées

### Critères d'acceptation

- ✅ CRUD complet publications
- ✅ Système de versions fonctionnel (v1, v2, v3...)
- ✅ Intégration Google Drive pour médias
- ✅ Intégration Spotify (preview)
- ✅ Correction orthographe multi-langue
- ✅ Dictionnaire personnalisé fonctionne
- ✅ Système de votes respecte les règles
- ✅ Commentaires avec timestamps sur vidéos
- ✅ Fils de discussion
- ✅ Indicateurs de commentaires non lus
- ✅ Tests E2E : créer publication, voter, commenter, créer v2 après refus

---

## MODULE 8 : INTÉGRATION GMAIL

### Fonctionnalités

1. **Synchronisation Automatique**
   - Récupérer threads Gmail de l'adresse du groupe
   - Stocker dans table `gmail_threads`
   - Marquer threads "à traiter" si pas encore liés à un contact/concert

2. **Vue "Emails à Traiter"**
   - Liste des threads non traités
   - Preview : expéditeur, sujet, snippet
   - Action : lier à un contact ou ignorer

3. **Vue Thread**
   - Afficher tous les messages d'un thread
   - Read-only (pas d'envoi de mails dans v1)

### Critères d'acceptation

- ✅ Synchro Gmail fonctionnelle (avec provider_token)
- ✅ Liste "À traiter" affichée
- ✅ Lien thread → contact fonctionne
- ✅ Affichage thread complet
- ✅ Gestion erreurs (token expiré, etc.)

---

## MODULE 9 : INTÉGRATION SLACK

### Fonctionnalités

1. **Notifications Automatiques**
   - Nouveau concert créé → notification Slack
   - Concert accepté → notification Slack
   - Publication validée → notification Slack
   - Publication publiée → notification Slack
   - **Rappels de préparation concert** (Nouveau) :
     - J-3 : Rappel pour commencer la vérification du matériel
     - J-1 : Rappel urgent si préparation non complétée
     - Notification si matériel signalé manquant ou problématique

2. **Configuration**
   - Admin peut configurer webhook URL Slack
   - Choisir quels événements notifier

### Critères d'acceptation

- ✅ Webhooks Slack fonctionnels
- ✅ Messages formatés correctement
- ✅ Configuration des notifications
- ✅ Rappels de préparation envoyés à J-3 et J-1

---

## MODULE 10 : PWA & MOBILE

### Fonctionnalités

1. **Progressive Web App**
   - Manifest.json avec metadata
   - Service worker pour cache
   - Installable sur home screen (Android/iOS)
   - Icons 192x192, 512x512

2. **Design Mobile-First**
   - Navigation bottom bar (mobile)
   - Touch targets minimum 44x44px
   - Responsive à 375px viewport
   - Gestes tactiles (swipe, pinch-zoom sur carte)

3. **Offline Support (Minimal)**
   - Message "Pas de connexion" si offline
   - Pas de sync de données offline (v1)

### Critères d'acceptation

- ✅ App installable sur Android et iOS
- ✅ Utilisable sans pinch-zoom
- ✅ Navigation fluide sur mobile
- ✅ Lighthouse PWA score > 90
- ✅ Tests sur vraies devices mobiles

---

## MODULE 11 : GESTION DU MATÉRIEL

### Fonctionnalités

1. **Inventaire du Matériel**
   - Chaque musicien peut ajouter son propre matériel
   - Catégories : instrument, amplification, câble, accessoire, technique, autre
   - Informations : nom, description, photo, numéro de série, notes
   - Distinction matériel personnel vs matériel partagé (groupe)

2. **Localisation du Matériel**
   - Indiquer chez qui est stocké chaque matériel
   - Le matériel peut être chez quelqu'un d'autre que le propriétaire
   - Vue d'ensemble "Qui a quoi chez soi"

3. **CRUD Matériel**
   - Créer/modifier/supprimer son matériel personnel
   - Admin peut gérer le matériel partagé du groupe
   - Marquer matériel comme inactif (sans le supprimer)

4. **Association Matériel ↔ Concert**
   - Sélectionner le matériel nécessaire pour un concert
   - Par défaut, tout le matériel actif est inclus
   - Possibilité d'exclure certains équipements (non utilisés pour ce concert)
   - Vue checklist par concert

5. **Phase de Préparation**
   - Déclenchement automatique J-3 avant le concert
   - Chaque musicien voit son matériel à vérifier :
     - Son matériel personnel nécessaire
     - Le matériel partagé stocké chez lui
   - Statuts de vérification :
     - `pending` : Pas encore vérifié
     - `ready` : Prêt pour le concert
     - `missing` : Matériel manquant
     - `issue` : Problème signalé (avec commentaire)
   - Indicateur de progression globale

6. **Rappels et Notifications**
   - Notification Slack à J-3 : "Préparation du concert X - Vérifiez votre matériel"
   - Notification Slack à J-1 : Rappel urgent si non complété
   - Notification si matériel signalé manquant/problématique
   - Badge sur l'app pour concerts à préparer

### Critères d'acceptation

- ✅ CRUD complet du matériel (personnel et partagé)
- ✅ Gestion de la localisation du matériel
- ✅ Association matériel ↔ concert fonctionnelle
- ✅ Checklist de préparation avec statuts
- ✅ Notifications Slack à J-3 et J-1
- ✅ Seul le propriétaire ou le détenteur peut valider un équipement
- ✅ Responsive mobile
- ✅ Tests E2E : ajouter matériel, préparer concert, valider checklist

---

## Exigences Non-Fonctionnelles

### Performance
- First Contentful Paint < 2s (mobile 3G)
- Time to Interactive < 4s (mobile 3G)
- Lighthouse Performance > 85

### Sécurité
- RLS activé sur toutes les tables Supabase
- Provider tokens jamais exposés client-side
- Validation côté serveur (Supabase Functions si nécessaire)
- Rate limiting sur APIs tierces
- Pas de secrets dans le code (utiliser .env)
- ⚠️ NE JAMAIS commiter de mots de passe/tokens

### Accessibilité
- Navigation clavier fonctionnelle
- Labels ARIA appropriés
- Contraste WCAG AA minimum

### Responsive
- Mobile-first (320px → ∞)
- Breakpoints : mobile (< 768px), tablet (768-1024px), desktop (> 1024px)

### Internationalization (Future)
- Support FR + EN
- i18n avec react-i18next (préparé mais pas implémenté en v1)

---

## Tests Requis

### Tests Unitaires (Vitest)
- Couverture globale > 80%
- Tous les utils testés
- Toutes les fonctions de calcul testées (finances, votes, etc.)

### Tests d'Intégration
- Flows CRUD complets
- Intégrations APIs (mocked)

### Tests E2E (Playwright)
- Parcours utilisateur critiques :
  - Login → créer concert → voir sur carte
  - Créer publication → voter → refuser → créer v2
  - Ajouter lieu → associer contact → créer concert
  - Voir emails Gmail d'un contact
  - Upload média depuis Drive
  - Commenter vidéo avec timestamp

---

## CI/CD & Déploiement

### GitHub Actions

**Workflow CI** (`.github/workflows/ci.yml`)
- Trigger sur PR vers main
- Linting (ESLint)
- Tests unitaires (Vitest)
- Tests E2E (Playwright)
- Build check

**Workflow Deploy** (`.github/workflows/deploy.yml`)
- Trigger sur merge vers main
- **Pattern validator** : Google Cloud Run avec Workload Identity Federation
  - Auth via Workload Identity (pas de service account key)
  - Build Docker image avec build args (Supabase URL, Google API key)
  - Push vers Artifact Registry
  - Deploy sur Cloud Run (europe-west1, port 8080)
  - Unauthenticated access
  - Environment variables pour secrets (Spotify, Slack)
- Notification Slack du déploiement
- Output: Service URL dans GitHub Actions summary

### Variables d'Environnement

Toutes les secrets doivent être dans GitHub Secrets et .env :

```env
# Supabase
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

# Google OAuth
VITE_GOOGLE_CLIENT_ID=

# Google APIs
VITE_GOOGLE_MAPS_API_KEY=
GOOGLE_DRIVE_API_KEY=

# Slack
SLACK_WEBHOOK_URL=

# LanguageTool
LANGUAGETOOL_API_URL=

# Spotify (secret de fonction edge : `supabase secrets set`, jamais de préfixe VITE_)
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=

# Déploiement
GCP_PROJECT_ID=
GCP_SERVICE_ACCOUNT_KEY=
```

---

## Livrables

### Code
- ✅ Code TypeScript strict (pas de `any`)
- ✅ Tous les tests passent (`npm test`)
- ✅ Build réussit (`npm run build`)
- ✅ Linting sans erreurs (`npm run lint`)
- ✅ PWA Lighthouse score > 90

### Documentation
- ✅ README.md avec instructions setup
- ✅ .env.example complet
- ✅ Documentation des APIs utilisées
- ✅ Schéma de DB documenté (auto via Supabase)

### Déploiement
- ✅ GitHub Actions configurés
- ✅ Déployable sur GCP
- ✅ Migrations Supabase versionnées

---

## Critères de Complétion

Le projet est considéré **COMPLET** quand :

1. ✅ Tous les 11 modules sont implémentés
2. ✅ Tous les tests passent (unitaires + E2E)
3. ✅ Couverture de tests > 80%
4. ✅ `npm run build` réussit
5. ✅ `npm run lint` sans erreurs
6. ✅ PWA installable sur mobile
7. ✅ Lighthouse PWA score > 90
8. ✅ Lighthouse Performance > 85
9. ✅ GitHub Actions fonctionnels (CI + Deploy)
10. ✅ Application déployée et accessible
11. ✅ Documentation complète

---

## Priorités de Développement

### Phase 1 : Setup & Auth (MVP Minimal)
1. Setup projet Vite + React + TypeScript + Tailwind
2. Configuration Supabase (DB + Auth)
3. Google OAuth login/logout
4. PWA setup (manifest + service worker)
5. Navigation de base + layout mobile

### Phase 2 : Gigator Core (Concerts)
6. Annuaire lieux
7. Annuaire contacts
8. Gestion concerts (CRUD + pipeline statuts)
9. Vue liste concerts
10. Carte Google Maps avec pins
11. Calendrier concerts

### Phase 3 : Gigator Advanced
12. Gestion dépenses concerts
13. Gestion du matériel (inventaire)
14. Préparation concerts (checklist matériel)
15. Intégration Gmail (threads)
16. Statistiques concerts

### Phase 4 : Validator Core (Publications)
15. CRUD publications
16. Système de versions
17. Upload médias depuis Google Drive
18. Intégration Spotify (preview)

### Phase 5 : Validator Advanced
19. Correction orthographe (LanguageTool)
20. Système de votes complet
21. Système de commentaires + timestamps vidéo
22. Calendrier publications

### Phase 6 : Intégrations & Notifications
23. Intégration Slack (webhooks)
24. Gmail sync automatique
25. Emails "à traiter"

### Phase 7 : Polish & Deploy
26. Tests E2E complets
27. Optimisations performance
28. Accessibilité
29. GitHub Actions (CI/CD)
30. Déploiement GCP

---

## Notes Importantes pour Ralph Loop

- **Mobile-first** : Toujours tester sur viewport mobile en priorité
- **Supabase RLS** : Activer et tester la sécurité des données
- **Pas de shortcuts** : Implémenter tous les critères d'acceptation
- **Tests obligatoires** : Ne pas passer à la phase suivante si tests échouent
- **Commits réguliers** : Commit après chaque module complété
- **Lecture du code existant** : Toujours vérifier gigator comme référence
- **Utiliser les MCP** : TOUJOURS privilégier les MCP connectés (Supabase, GitHub, GCloud) aux commandes bash équivalentes. Exception Supabase (BAR-1153) : MCP en lecture seule (`mcp__supabase-mcp__execute_sql` pour les requêtes de lecture) ; les migrations passent par un fichier `supabase/migrations/` appliqué avec `supabase db push --linked`, jamais par `apply_migration` ; `mcp__github-mcp__*` pour les opérations GitHub, etc.

---

**Inspirations :**
- Architecture : mathieusab/gigator
- Déploiement : mathieusab/validator (GitHub Actions)
- UI/UX : Mobile-first, dark mode, moderne
