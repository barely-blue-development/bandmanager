// Erreurs des fonctions edge renvoyées au client (BAR-21).
// Règle : le client ne reçoit jamais error.message brut (détails Google,
// Postgres ou internes). Seuls les messages fixes déclarés ici ou via
// PublicError sortent ; le détail part dans les journaux avec le requestId.
// Module pur (sans API Deno) : testé sous vitest.

/** Erreur dont le message est volontairement exposé au client. */
export class PublicError extends Error {
  readonly status: number
  readonly publicMessage: string

  /**
   * @param status statut HTTP renvoyé
   * @param publicMessage message fixe montré au client (jamais de donnée externe)
   * @param detail détail pour les journaux uniquement
   */
  constructor(status: number, publicMessage: string, detail?: string) {
    super(detail ? `${publicMessage}: ${detail}` : publicMessage)
    this.name = 'PublicError'
    this.status = status
    this.publicMessage = publicMessage
  }
}

/** Requête invalide (400) avec un message fixe. */
export function badRequest(publicMessage: string): PublicError {
  return new PublicError(400, publicMessage)
}

/** Erreur de l'API Gmail, convertie selon le statut HTTP de Google. */
export function gmailApiError(status: number, detail: string): PublicError {
  if (status === 401 || status === 403) return new PublicError(401, 'Gmail auth failed', detail)
  if (status === 404) return new PublicError(404, 'Gmail resource not found', detail)
  if (status === 429) return new PublicError(429, 'Gmail rate limit', detail)
  return new PublicError(502, 'Gmail API error', detail)
}

export function createRequestId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`
  }
}

export type ClientErrorResponse = {
  status: number
  body: { error: string; requestId: string }
  /** Détail complet, à journaliser côté serveur seulement. */
  logMessage: string
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

/** Transforme une erreur quelconque en réponse sûre pour le client. */
export function toClientError(err: unknown, requestId: string): ClientErrorResponse {
  const logMessage = describe(err)
  if (err instanceof PublicError) {
    return { status: err.status, body: { error: err.publicMessage, requestId }, logMessage }
  }
  return { status: 500, body: { error: 'Internal error', requestId }, logMessage }
}
