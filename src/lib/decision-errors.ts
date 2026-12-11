// BAR-107 : messages d'erreur lisibles, en français, pour l'onglet Décisions.
// Même esprit que auth-errors.ts (BAR-73) : les messages bruts de PostgREST ou
// de Postgres (« new row violates row-level security policy… ») ne sont jamais
// affichés tels quels. Tout cas inconnu reçoit un message générique.

export const MESSAGE_DROITS_DECISION =
  "Seul le créateur de la décision ou un administrateur peut faire cette action."
export const MESSAGE_DECISION_CLOSE = 'Cette décision est close : les votes sont fermés.'
export const MESSAGE_ECHEANCE_PASSEE = "L'échéance de cette décision est passée : les votes sont fermés."
/** Parcours de Zoé (BAR-138 §3) : vote envoyé pendant la publication d'une nouvelle version. */
export const MESSAGE_NOUVELLE_VERSION = 'Une nouvelle version vient d’être publiée : les votes sont remis à zéro. Relis-la puis revote.'
export const MESSAGE_RESEAU = 'Connexion au serveur impossible. Vérifiez votre accès à Internet et réessayez.'
export const MESSAGE_SESSION = 'Votre session a expiré. Reconnectez-vous puis réessayez.'
export const MESSAGE_INCONNU = 'Une erreur est survenue. Réessayez dans un instant.'

/** Code renvoyé par src/lib/decisions.ts quand la base n'a modifié aucune ligne. */
export const CODE_REFUS_SILENCIEUX = 'decision_forbidden'

/**
 * BAR-140 : codes de refus d'un vote ou d'un retrait de vote (message de l'erreur
 * Postgres, `error.message` côté supabase-js), dans l'ordre où la base les teste.
 */
export const DECISION_VOTE_REFUS = [
  'decision_vote_not_member', // 42501 : non-membre ou ancien membre
  'decision_closed', // P0001 : décision clôturée
  'decision_deadline_passed', // P0001 : échéance atteinte (même si la clôture auto n'est pas passée)
  'decision_version_required', // 22023 : aucune version envoyée
  'decision_version_not_found', // P0002 : version d'une autre décision
  'decision_version_outdated', // P0001 : une version plus récente a été publiée
  'decision_choice_invalid', // 22023 : choix incompatible avec le système de vote
  // BAR-168 (lot 3) : validation du bulletin (Disponibilités, Choisir, Noter), errcode 22023.
  'decision_choice_required', // bulletin absent
  'decision_choice_unknown_option', // option absente de la version votée
  'decision_choice_invalid_value', // disponibilité autre que yes / maybe / no
  'decision_choice_incomplete', // plus émis depuis les règles rév. 2 (bulletin partiel accepté) ; gardé pour les anciens clients
  'decision_choice_single_only', // plusieurs choix en mode choix unique
  'decision_rating_out_of_range', // note hors 1–5 ou non entière
  'decision_options_missing', // version sans option
  'decision_options_invalid', // options incompatibles avec le système
] as const
export type DecisionVoteRefus = (typeof DECISION_VOTE_REFUS)[number]

interface ErreurDecouverte {
  code: string
  message: string
}

function decouvrir(err: unknown): ErreurDecouverte {
  if (typeof err === 'string') return { code: '', message: err }
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; message?: unknown; name?: unknown }
    return {
      code: typeof e.code === 'string' ? e.code : '',
      message: [e.name, e.message].filter((x) => typeof x === 'string').join(' '),
    }
  }
  return { code: '', message: '' }
}

// Erreurs levées par les migrations 20261209143000_decisions_droits_base et
// 20261210100000_decisions_versions_votes_durcissement : le message Postgres
// est l'identifiant ci-dessous.
const PAR_IDENTIFIANT: Array<[string, string]> = [
  // BAR-168 (20261211180100_decisions_lot3_systemes). Textes provisoires : les
  // libellés définitifs viennent du parcours de Zoé (BAR-164).
  ['decision_choice_required', 'Votre réponse est vide. Choisissez avant d’enregistrer.'],
  ['decision_choice_unknown_option', 'Une des options a changé. Rechargez la page puis revotez.'],
  ['decision_choice_invalid_value', 'Répondez Oui, Si besoin ou Non pour chaque date.'],
  ['decision_choice_incomplete', 'Répondez pour chaque date ou option avant d’enregistrer.'],
  ['decision_choice_single_only', 'Une seule option peut être choisie.'],
  ['decision_rating_out_of_range', 'Chaque note va de 1 à 5 étoiles.'],
  ['decision_options_missing', 'Cette version ne propose aucune option.'],
  ['decision_options_invalid', 'Les options ne correspondent pas au système de vote choisi.'],
  ['decision_options_required', 'Ajoutez au moins une date, ou au moins deux options.'],
  ['decision_options_too_many', '30 options au maximum.'],
  ['decision_options_duplicate', 'Deux dates ou deux options sont identiques.'],
  ['decision_vote_system_locked', 'Le système de vote est fixé à la création. Créez une nouvelle décision pour en changer.'],
  ['decision_allow_multiple_invalid', '« Plusieurs réponses » ne s’applique qu’au système « Choisir une option ».'],
  // BAR-140 (20261211120000_decisions_moteur_vote). Textes provisoires : les
  // libellés définitifs viennent du parcours de Zoé (BAR-138).
  [
    'decision_version_outdated',
    MESSAGE_NOUVELLE_VERSION,
  ],
  ['decision_closed_final', 'Une décision close ne peut pas être rouverte : son résultat est figé.'],
  ['decision_result_frozen', 'Le résultat de cette décision est figé.'],
  ['decision_close_forbidden', MESSAGE_DROITS_DECISION],
  [
    'decision_settings_locked',
    'La décision a déjà reçu des votes : son sujet, son système de vote et sa confidentialité ne changent plus.',
  ],
  ['decision_privacy_unavailable', "Le vote anonyme n'est pas encore disponible."],
  ['decision_deadline_in_past', "L'échéance doit être dans le futur."],
  ['decision_status_via_rpc', 'Utilisez « Clôturer » pour clore la décision.'],
  ['decision_subject_required', 'Le sujet de la décision est obligatoire.'],
  ['decision_version_required', 'Choisissez la version sur laquelle voter.'],
  ['decision_version_not_found', "Cette version n'appartient pas à la décision. Rechargez la page."],
  ['decision_vote_not_member', 'Seuls les membres actifs du groupe peuvent voter.'],
  ['decision_choice_invalid', 'Ce choix ne correspond pas au système de vote de la décision.'],
  ['decision_not_found', "Cette décision n'existe plus ou n'est plus accessible."],
  ['decision_closed', MESSAGE_DECISION_CLOSE],
  ['decision_deadline_passed', MESSAGE_ECHEANCE_PASSEE],
  ['decision_created_by_immutable', 'Le créateur d’une décision ne peut pas être modifié.'],
  ['decision_version_immutable', 'Le numéro et l’auteur d’une version ne peuvent pas être modifiés.'],
  ['decision_vote_immutable', 'Un vote ne peut pas être déplacé vers une autre décision.'],
  // BAR-124 (20261210100000_decisions_versions_votes_durcissement).
  [
    'decision_version_locked',
    'Cette version a déjà reçu des votes, ou la décision est close : elle ne peut plus être modifiée ni supprimée.',
  ],
  ['decision_title_required', 'Le titre de la décision est obligatoire.'],
  ['decision_requires_version', 'Une décision doit avoir au moins une version.'],
  ['decision_version_invalid', 'Le contenu de la version est invalide.'],
  [CODE_REFUS_SILENCIEUX, MESSAGE_DROITS_DECISION],
]

/**
 * Traduit une erreur Supabase de l'onglet Décisions en message français.
 * `parDefaut` est renvoyé pour toute erreur non reconnue.
 */
export function messageErreurDecision(err: unknown, parDefaut = MESSAGE_INCONNU): string {
  const { code, message } = decouvrir(err)

  for (const [id, texte] of PAR_IDENTIFIANT) {
    if (code === id || new RegExp(`\\b${id}\\b`).test(message)) return texte
  }

  // Droits : refus RLS (42501) ou absence de privilège.
  if (code === '42501' || /row-level security|permission denied/i.test(message)) {
    return MESSAGE_DROITS_DECISION
  }
  // Valeur saisie invalide (date, nombre, uuid…).
  if (['22007', '22008', '22P02'].includes(code)) {
    return 'Une valeur saisie est invalide (une date, par exemple). Vérifiez le formulaire.'
  }
  // Doublon (vote ou numéro de version déjà pris).
  if (code === '23505') return 'Cette opération entre en conflit avec une modification récente. Rechargez la page.'
  // Élément supprimé entre-temps.
  if (code === '23503' || code === 'PGRST116') return "Cette décision n'existe plus ou n'est plus accessible."
  // Session.
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired|invalid jwt/i.test(message)) return MESSAGE_SESSION
  // Réseau : fetch qui échoue (Chrome, Firefox, Safari) ou délai dépassé.
  if (/failed to fetch|networkerror|network request failed|load failed|timeout|aborterror/i.test(message)) {
    return MESSAGE_RESEAU
  }
  return parDefaut
}

/**
 * BAR-134 : distingue un refus de la base (décision close, échue, droits, session…)
 * d'un échec réseau ou inconnu. Renvoie le message lisible quand la base a refusé —
 * réessayer ne servirait alors à rien —, `null` quand un nouvel essai peut aboutir.
 */
export function refusDecision(err: unknown): string | null {
  const message = messageErreurDecision(err)
  return message === MESSAGE_RESEAU || message === MESSAGE_INCONNU ? null : message
}
