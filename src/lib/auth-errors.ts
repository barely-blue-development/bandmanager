// BAR-73 : messages d'erreur de connexion lisibles, en français.
// Les messages de GoTrue (« Database error granting user », etc.) ne sont jamais
// affichés tels quels : on les traduit, et tout cas inconnu reçoit un message
// générique.

export const MESSAGE_ACCES_REFUSE =
  "Ce compte n'a pas accès à BandManager. Si vous faites partie du groupe, demandez à un administrateur de vous ajouter."

const CORRESPONDANCES: Array<[RegExp, string]> = [
  // Échec d'un trigger sur auth.users à la connexion ou à la création du compte :
  // en pratique, un compte qui n'est rattaché à aucun membre.
  [/database error (granting|saving new|creating new|updating) user/i, MESSAGE_ACCES_REFUSE],
  [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
  [/email not confirmed/i, 'Adresse e-mail non confirmée. Vérifiez votre boîte mail.'],
  [/user already registered/i, 'Un compte existe déjà avec cette adresse e-mail.'],
  [/password should be/i, 'Mot de passe trop faible : 6 caractères minimum.'],
  [/rate limit|too many requests/i, 'Trop de tentatives. Patientez quelques minutes avant de réessayer.'],
  [/failed to fetch|network/i, 'Connexion au serveur impossible. Vérifiez votre accès à Internet.'],
]

export function messageErreurConnexion(err: unknown, parDefaut = 'La connexion a échoué. Réessayez dans un instant.'): string {
  const brut = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  for (const [motif, message] of CORRESPONDANCES) {
    if (motif.test(brut)) return message
  }
  return parDefaut
}
