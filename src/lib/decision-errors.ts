// BAR-107 : messages d'erreur lisibles, en français, pour l'onglet Décisions.
// Même esprit que auth-errors.ts (BAR-73) : les messages bruts de PostgREST ou
// de Postgres (« new row violates row-level security policy… ») ne sont jamais
// affichés tels quels. Tout cas inconnu reçoit un message générique.

export const MESSAGE_DROITS_DECISION =
  'Seul le créateur de la décision ou un administrateur peut faire cette action.'
export const MESSAGE_DECISION_CLOSE = 'Cette décision est close : les votes sont fermés.'
export const MESSAGE_ECHEANCE_PASSEE = "L'échéance de cette décision est passée : les votes sont fermés."
/** Parcours de Zoé (BAR-138 §3) : vote envoyé pendant la publication d'une nouvelle version. */
export const MESSAGE_NOUVELLE_VERSION =
  'Une nouvelle version vient d’être publiée : les votes sont remis à zéro. Relis-la puis revote.'
/** Lot 3 : les options du bulletin ne sont plus celles de la version (écran périmé). */
export const MESSAGE_OPTIONS_CHANGEES = 'Les options ont changé entre-temps. Recharge la page puis revote.'
/**
 * Lot 5, vote anonyme : une version publiée avant le 1er vote rend le bulletin périmé. Pas de
 * « revote » : en anonyme, une nouvelle version n'est possible qu'avant tout vote (A10).
 */
export const MESSAGE_NOUVELLE_VERSION_ANONYME = 'Une nouvelle version vient d’être publiée : relis-la avant de voter.'
/** Lot 5 : bulletin refusé par la base (`decision_ballot_invalid`), message générique sans aucune valeur. */
export const MESSAGE_BULLETIN_REFUSE = 'Ton vote ne correspond plus à la décision, qui a changé entre-temps. Recharge la page puis vote.'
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
  // Lot 3 (BAR-168, contrat §5) : bulletins des systèmes à options (errcode 22023).
  'decision_choice_required',
  'decision_choice_unknown_option',
  'decision_choice_invalid_value',
  'decision_choice_incomplete', // lots 2-3 : plus émis depuis les règles rév. 2 ; lot 6 (BAR-877) : bulletin Mentions, Classer ou Élimination incomplet (B3)
  'decision_choice_single_only',
  'decision_rating_out_of_range',
  'decision_options_missing',
  'decision_options_invalid',
  // Lot 6 (BAR-877, note de conception §7) : Mentions, Classer, Élimination (bulletin complet, B3).
  'decision_mention_out_of_range',
  'decision_ranking_duplicate',
] as const
export type DecisionVoteRefus = (typeof DECISION_VOTE_REFUS)[number]

/**
 * Lot 5 (BAR-410 §3.1) : codes de `cast_anonymous_ballot`, liste fermée. Le message de
 * l'erreur est le code seul, jamais une valeur du bulletin. `decision_already_voted` n'est
 * pas une erreur pour l'écran : il mène à « Tu as voté. ».
 */
export const DECISION_ANONYMOUS_VOTE_REFUS = [
  'decision_vote_not_member', // 42501
  'decision_not_found', // P0002
  'decision_not_anonymous', // 22023
  'decision_closed', // P0001
  'decision_deadline_passed', // P0001
  'decision_version_outdated', // P0001
  'decision_ballot_invalid', // 22023
  'decision_already_voted', // P0001
] as const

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
  // Lot 5 (BAR-410 §3.1 et §7) : vote anonyme. Messages génériques, sans valeur de bulletin.
  ['decision_already_voted', 'Tu as déjà voté sur cette décision.'],
  ['decision_not_anonymous', "Cette décision n'est pas en vote anonyme. Recharge la page."],
  ['decision_ballot_invalid', MESSAGE_BULLETIN_REFUSE],
  ['decision_anonymous_ballot_required', 'Cette décision est en vote anonyme. Recharge la page pour voter.'],
  [
    'decision_anonymous_version_locked',
    'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.',
  ],
  ['decision_privacy_locked', 'Une décision anonyme ne peut pas repasser en nominatif.'],
  ['decision_privacy_system_unavailable', 'Ce système de vote est toujours nominatif.'],
  ['decision_privacy_busy', 'Un vote est en cours d’envoi : réessaie dans un instant.'],
  ['decision_participation_immutable', 'Une participation ne peut être ni modifiée ni supprimée.'],
  ['decision_result_before_close', 'Le résultat n’est publié qu’à la clôture.'],
  // Lot 4 (BAR-213 / BAR-222) : publication validée élément par élément.
  ['decision_vote_author', 'Tu es l’auteur de cette publication : tu ne votes pas dessus.'],
  ['decision_element_comment_required', 'Un commentaire est obligatoire pour « À modifier » et « Veto ».'],
  ['decision_element_not_found', 'Cet élément n’existe plus dans la version affichée. Recharge la page.'],
  ['decision_element_vote_delete_forbidden', 'Un vote se change, il ne se retire pas.'],
  ['decision_draft', 'Cette publication est encore un brouillon : elle ne se vote pas.'],
  ['decision_publish_forbidden', 'Seul l’auteur ou un administrateur marque une publication comme publiée.'],
  ['decision_publication_forbidden', 'Seul l’auteur modifie ou envoie sa publication.'],
  ['decision_publication_invalid', 'Cette décision n’est pas une publication.'],
  ['publication_not_ready', 'La publication n’est pas prête : chaque élément doit être validé par tous.'],
  // BAR-465 : mêmes mots que le verdict « Fichier Drive modifié » de la fiche.
  [
    'publication_media_changed',
    'Le fichier Drive d’un média a changé depuis la validation : renvoie une nouvelle version au vote.',
  ],
  // BAR-466 : type lu dans Drive (Google Docs natif…), refusé à l'enregistrement, à l'envoi et au marquage « publiée ».
  [
    'publication_media_type_invalid',
    'Seules les photos et les vidéos du Drive se publient : retire ce fichier (nouvelle version si la publication est déjà envoyée).',
  ],
  // BAR-490 : au marquage « publiée », média Drive dont le serveur n'a jamais lu le type.
  ['publication_media_unverified', 'Ouvre l’aperçu de chaque média pour qu’il soit vérifié, puis réessaie.'],
  ['publication_url_invalid', 'Le lien de la publication doit commencer par https://.'],
  ['publication_media_required', 'Ajoute au moins un média.'],
  ['publication_media_too_many', '10 médias au maximum.'],
  ['publication_media_duplicate', 'Ce fichier est déjà dans la publication.'],
  ['publication_media_url_forbidden', 'Un média se choisit dans le Drive du groupe, pas par un lien.'],
  ['publication_media_invalid', 'Un média est invalide : choisis-le à nouveau dans le Drive.'],
  ['publication_format_mixed', 'Tous les médias d’une publication ont le même format.'],
  [
    'publication_reel_single_video',
    'Un Reel contient une seule vidéo : garde une vidéo ou choisis Post/Story.',
  ],
  ['publication_caption_too_long', 'La légende fait 2 200 caractères au plus.'],
  ['publication_tags_invalid', 'Chaque tag est un mot sans espace (100 caractères au plus).'],
  ['publication_tags_too_many', '30 hashtags et 60 tags au maximum.'],
  ['publication_music_invalid', 'Musique : le titre est obligatoire et le lien commence par https://.'],
  ['publication_date_required', 'La date de publication est obligatoire.'],
  ['publication_date_in_past', 'La date de publication doit être dans le futur.'],
  ['publication_date_invalid', 'La date de publication est invalide.'],
  ['publication_deadline_after_date', 'L’échéance de validation doit précéder la date de publication.'],
  ['publication_content_invalid', 'Le contenu de la publication est invalide.'],
  // Lot 3 (BAR-168, contrat §5). Textes provisoires, à valider par Zoé. Placés avant
  // `decision_choice_invalid` et `decision_options_*` plus courts : on teste le code exact.
  ['decision_choice_required', 'Ton vote est vide : choisis au moins une réponse.'],
  ['decision_choice_unknown_option', MESSAGE_OPTIONS_CHANGEES],
  ['decision_choice_invalid_value', 'Réponse invalide : choisis Oui, Si besoin ou Non.'],
  ['decision_choice_incomplete', 'Ton vote est incomplet : réponds pour chaque date ou chaque option.'],
  ['decision_choice_single_only', 'Une seule réponse est possible pour cette décision.'],
  ['decision_rating_out_of_range', 'Chaque note doit aller de 1 à 5 étoiles.'],
  ['decision_options_missing', "Cette version n'a aucune date ni option : le vote est impossible."],
  // Lot 6 (BAR-877, note de conception §7). Textes provisoires, à valider par Zoé.
  ['decision_mention_out_of_range', 'Chaque option reçoit une mention, de «\u00a0À rejeter\u00a0» à «\u00a0Très bien\u00a0».'],
  ['decision_ranking_duplicate', 'Chaque option ne se classe qu’une seule fois.'],
  ['decision_options_bounds', 'Ce système de vote demande de 3 à 10 options.'],
  ['decision_options_invalid', 'Les dates ou options ne correspondent pas au système de vote.'],
  ['decision_options_required', 'Ajoute au moins 2 dates ou options.'],
  ['decision_options_too_many', '30 dates ou options au maximum.'],
  ['decision_options_duplicate', 'Deux dates ou options sont identiques : corrige-les.'],
  [
    'decision_vote_system_locked',
    'Le système de vote est fixé à la création : crée une nouvelle décision pour en changer.',
  ],
  [
    'decision_allow_multiple_invalid',
    '« Plusieurs réponses possibles » ne concerne que « Choisir une option ».',
  ],
  // BAR-140 (20261211120000_decisions_moteur_vote). Textes provisoires : les
  // libellés définitifs viennent du parcours de Zoé (BAR-138).
  ['decision_version_outdated', MESSAGE_NOUVELLE_VERSION],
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
  // BAR-185 : erreur 23505 sur l'unicité (version_id, user_id). Ce compte a déjà un
  // bulletin sur la version, déposé au nom d'un autre membre (l'e-mail du compte a
  // changé depuis) : la base refuse un second bulletin. Recharger n'y change rien.
  [
    'decision_votes_version_id_user_id_key',
    'Ce compte a déjà voté sur cette version au nom d’un autre membre. Demande à un administrateur de vérifier ton compte.',
  ],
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
  if (code === '23505')
    return 'Cette opération entre en conflit avec une modification récente. Rechargez la page.'
  // Élément supprimé entre-temps.
  if (code === '23503' || code === 'PGRST116') return "Cette décision n'existe plus ou n'est plus accessible."
  // Session.
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired|invalid jwt/i.test(message))
    return MESSAGE_SESSION
  // Réseau : fetch qui échoue (Chrome, Firefox, Safari) ou délai dépassé.
  if (/failed to fetch|networkerror|network request failed|load failed|timeout|aborterror/i.test(message)) {
    return MESSAGE_RESEAU
  }
  return parDefaut
}

/**
 * Lot 6 (BAR-941, suggestion 2 de Victor sur #141) : `decision_choice_incomplete` selon le
 * système du bulletin. Le texte des lots 2-3 (« chaque date ou chaque option ») ne dit pas quoi
 * faire en Mentions ni en Classer ; les autres systèmes le gardent.
 */
const BULLETIN_INCOMPLET: ReadonlyMap<string, string> = new Map([
  ['majority_judgment', 'Ton vote est incomplet : donne une mention à chaque option.'],
  ['ranking', 'Ton vote est incomplet : classe toutes les options.'],
  ['elimination', 'Ton vote est incomplet : classe toutes les options.'],
])

/**
 * BAR-134 : distingue un refus de la base (décision close, échue, droits, session…)
 * d'un échec réseau ou inconnu. Renvoie le message lisible quand la base a refusé —
 * réessayer ne servirait alors à rien —, `null` quand un nouvel essai peut aboutir.
 * `system` : système de vote du bulletin refusé, quand le message en dépend (BAR-941).
 */
export function refusDecision(err: unknown, system?: string | null): string | null {
  const message = messageErreurDecision(err)
  if (message === MESSAGE_RESEAU || message === MESSAGE_INCONNU) return null
  const incomplet = system ? BULLETIN_INCOMPLET.get(system) : undefined
  return incomplet && aLeCode(err, 'decision_choice_incomplete') ? incomplet : message
}

/** L'erreur porte-t-elle ce code (champ `code`, ou identifiant cité dans le message) ? */
function aLeCode(err: unknown, id: string): boolean {
  const { code, message } = decouvrir(err)
  return code === id || new RegExp(`\\b${id}\\b`).test(message)
}

/**
 * Lot 5 : suite à donner à l'échec d'un envoi anonyme (parcours de Zoé §2.3, spec de Susan §4.5).
 * - `already_voted` : la participation existe déjà → « Tu as voté. », jamais une erreur ;
 * - `closed` : décision close ou échéance passée entre-temps → pas de « Réessayer » ;
 * - `outdated` : la décision a changé (nouvelle version, options) → relire la fiche ;
 * - `refused` : autre refus de la base, avec son message. `retry` : « Réessayer » n'est proposé
 *   que si un nouvel essai peut aboutir (pas pour un non-membre ou une décision disparue) ;
 * - `unknown` : on ne sait pas si le vote est arrivé (réseau, réponse illisible) → relire la
 *   participation avant d'afficher quoi que ce soit (A10 §2.3).
 */
export type AnonymousSendOutcome =
  | { kind: 'already_voted' }
  | { kind: 'closed' }
  | { kind: 'outdated'; message: string }
  | { kind: 'refused'; message: string; retry: boolean }
  | { kind: 'unknown'; network: boolean }

/** Refus définitifs d'un envoi anonyme : renvoyer le même bulletin échouerait toujours. */
const REFUS_ANONYMES_DEFINITIFS = [
  'decision_vote_not_member',
  'decision_not_found',
  'decision_not_anonymous',
  'decision_anonymous_ballot_required',
  'decision_privacy_system_unavailable',
] as const

export function anonymousSendOutcome(err: unknown): AnonymousSendOutcome {
  const { code, message } = decouvrir(err)
  const is = (id: string) => code === id || new RegExp(`\\b${id}\\b`).test(message)
  if (is('decision_already_voted')) return { kind: 'already_voted' }
  if (is('decision_closed') || is('decision_deadline_passed')) return { kind: 'closed' }
  if (is('decision_version_outdated')) return { kind: 'outdated', message: MESSAGE_NOUVELLE_VERSION_ANONYME }
  if (is('decision_ballot_invalid')) return { kind: 'outdated', message: MESSAGE_BULLETIN_REFUSE }
  const refusal = refusDecision(err)
  if (refusal) return { kind: 'refused', message: refusal, retry: !REFUS_ANONYMES_DEFINITIFS.some(is) }
  return { kind: 'unknown', network: messageErreurDecision(err) === MESSAGE_RESEAU }
}
