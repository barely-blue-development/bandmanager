/**
 * Multi-groupe (BAR-1167, contrat d'architecture §1 et §5 ; front : BAR-1173).
 *
 * Deux notions à ne pas confondre :
 * - le groupe **du compte connecté** (`app_users.band_id` → `bands`), lu avec le profil
 *   (`fetchAppUserByEmail`). C'est lui qu'affiche l'en-tête, et la RLS borne les données à ce
 *   groupe : la sécurité vient du compte ;
 * - le groupe **de l'adresse** : `<slug>.band-manager.org`, ou un choix de développement en
 *   préversion et en local. Il ne sert qu'à l'accueil (nom du groupe sur la page de connexion) et
 *   à la cohérence (un compte connecté sur l'adresse d'un autre groupe est renvoyé vers la sienne).
 *   **La sécurité n'en dépend jamais.**
 */
import { supabase } from '@/lib/supabase'
import { E2E_BAND, isE2EMode } from '@/lib/e2e'

/** Groupe tel que le front l'utilise (`public.bands`). */
export interface Band {
  id: string
  slug: string
  name: string
}

/** Domaine de production : chaque groupe a son sous-domaine `<slug>.band-manager.org`. */
export const BAND_ROOT_DOMAIN = 'band-manager.org'

/** Groupe de `band-manager.org` et de `www` pendant la bêta : Barely Blue (contrat §5). */
export const ROOT_BAND_SLUG = 'barely-blue'

/**
 * Paramètre de développement : `?groupe=<slug>` choisit le groupe de l'adresse en préversion et en
 * local (retenu sur l'appareil, `?groupe=` vide l'oublie). Ignoré sur `*.band-manager.org`.
 */
export const DEV_BAND_PARAM = 'groupe'
export const DEV_BAND_STORAGE_KEY = 'bm_dev_band'

/**
 * Marqueur ajouté à l'adresse du groupe du compte quand on y renvoie un membre connecté sur
 * l'adresse d'un autre groupe : la page de connexion explique alors pourquoi se reconnecter.
 */
export const BAND_REDIRECT_MARKER = 'autre-groupe'

/** Slug = une étiquette DNS : minuscules, chiffres et tirets, ni en tête ni en fin, 63 au plus. */
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export function isValidBandSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG_PATTERN.test(value)
}

/** Valeur lue (base, réponse PostgREST) → groupe, ou `null` si elle n'en a pas la forme. */
export function toBand(value: unknown): Band | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { id, slug, name } = value as Record<string, unknown>
  if (typeof id !== 'string' || !id) return null
  if (!isValidBandSlug(slug)) return null
  if (typeof name !== 'string' || !name.trim()) return null
  return { id, slug, name: name.trim() }
}

/**
 * Groupe de l'adresse.
 * - `root` : `band-manager.org` ou `www` (Barely Blue). L'écran ne change pas pour l'utilisateur.
 * - `subdomain` : `<slug>.band-manager.org`.
 * - `unknown` : sous-domaine de `band-manager.org` qui n'est pas un slug (`a.b.band-manager.org`).
 * - `dev` : tout autre hôte (`localhost`, préversion Vercel). `chosen` : groupe choisi par le
 *   paramètre `?groupe=`, l'appareil ou `VITE_BAND_SLUG` ; sinon Barely Blue, comme `root`.
 */
export type HostBand =
  | { kind: 'root'; slug: string }
  | { kind: 'subdomain'; slug: string }
  | { kind: 'unknown' }
  | { kind: 'dev'; slug: string; chosen: boolean }

export interface HostBandInput {
  hostname: string
  /** `location.search` : seul `?groupe=` est lu, et seulement hors `band-manager.org`. */
  search?: string
  /** Choix retenu sur l'appareil (`?groupe=` d'une visite précédente). */
  storedSlug?: string | null
  /** `VITE_BAND_SLUG` (variable non secrète, par environnement Vercel). */
  envSlug?: string | null
}

function normalizeSlug(value: string | null | undefined): string | null {
  const slug = value?.trim().toLowerCase()
  return isValidBandSlug(slug) ? slug : null
}

export function resolveHostBand({ hostname, search, storedSlug, envSlug }: HostBandInput): HostBand {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '')
  if (host === BAND_ROOT_DOMAIN || host === `www.${BAND_ROOT_DOMAIN}`) {
    return { kind: 'root', slug: ROOT_BAND_SLUG }
  }
  if (host.endsWith(`.${BAND_ROOT_DOMAIN}`)) {
    const label = host.slice(0, -(BAND_ROOT_DOMAIN.length + 1))
    return isValidBandSlug(label) ? { kind: 'subdomain', slug: label } : { kind: 'unknown' }
  }
  // Préversions et local : paramètre, puis choix retenu, puis variable d'environnement.
  const fromParam = new URLSearchParams(search ?? '').get(DEV_BAND_PARAM)
  for (const candidate of [fromParam, storedSlug, envSlug]) {
    const slug = normalizeSlug(candidate)
    if (slug) return { kind: 'dev', slug, chosen: true }
  }
  return { kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false }
}

/**
 * Slug dont la page de connexion affiche le nom : sous-domaine d'un groupe, ou groupe choisi en
 * préversion. `null` sur `band-manager.org` et `www` : leur page de connexion ne change pas.
 */
export function hostBandSlugToGreet(hostBand: HostBand): string | null {
  if (hostBand.kind === 'subdomain') return hostBand.slug
  if (hostBand.kind === 'dev' && hostBand.chosen) return hostBand.slug
  return null
}

/**
 * Adresse de production d'un groupe : `https://band-manager.org` pour Barely Blue (bêta), sinon
 * `https://<slug>.band-manager.org`. `null` si cette adresse ne renverrait pas à ce même groupe
 * (slug invalide, ou réservé comme `www`) : on ne redirige jamais vers une adresse qui bouclerait.
 */
export function bandOrigin(slug: string): string | null {
  if (!isValidBandSlug(slug)) return null
  const host = slug === ROOT_BAND_SLUG ? BAND_ROOT_DOMAIN : `${slug}.${BAND_ROOT_DOMAIN}`
  const back = resolveHostBand({ hostname: host })
  if ((back.kind !== 'root' && back.kind !== 'subdomain') || back.slug !== slug) return null
  return `https://${host}`
}

/**
 * `origin` + le chemin de la page, posé **comme chemin** (G19). Jamais `new URL(pathname, origin)` :
 * `//evil.com` ou `/\evil.com` y seraient lus comme une autre adresse (redirection ouverte). Les
 * barres obliques de tête sont ramenées à une seule ; `?` et `#` du chemin restent encodés.
 * `null` si l'adresse obtenue n'a pas exactement l'origine demandée.
 */
function sameOriginUrl(origin: string, pathname: string): URL | null {
  const expected = new URL(origin).origin
  const target = new URL(expected)
  target.pathname = `/${pathname.replace(/^[/\\]+/, '')}`
  return target.origin === expected ? target : null
}

/**
 * Adresse où renvoyer un compte connecté sur l'adresse d'un autre groupe, ou `null` s'il est déjà
 * sur la bonne (ou si son groupe est inconnu : sans groupe lisible, pas de redirection, la RLS
 * protège les données).
 * - Production : même chemin sur l'adresse du groupe du compte, avec le marqueur pour la page de
 *   connexion. La session ne passe pas d'un sous-domaine à l'autre : le membre s'y reconnecte.
 *   Ni la requête ni le fragment ne suivent (un `?code=` ou un `#access_token=` OAuth ne doit
 *   jamais partir vers une autre origine).
 * - Préversion et local : même origine, `?groupe=<slug du compte>` (la session reste).
 *
 * L'origine d'arrivée ne vient que du slug du compte, validé, et du suffixe fixe
 * `.band-manager.org` : rien de l'adresse courante (chemin, requête) ne peut la choisir (G19).
 */
export function bandRedirectUrl({
  hostBand,
  accountBand,
  origin,
  pathname,
}: {
  hostBand: HostBand
  accountBand: Pick<Band, 'slug'> | null | undefined
  origin: string
  pathname: string
}): string | null {
  const accountSlug = accountBand?.slug
  if (!isValidBandSlug(accountSlug)) return null

  if (hostBand.kind === 'dev') {
    if (hostBand.slug === accountSlug) return null
    const target = sameOriginUrl(origin, pathname)
    if (!target) return null
    target.searchParams.set(DEV_BAND_PARAM, accountSlug)
    return target.href
  }

  if (hostBand.kind !== 'unknown' && hostBand.slug === accountSlug) return null
  const targetOrigin = bandOrigin(accountSlug)
  if (!targetOrigin || targetOrigin === new URL(origin).origin) return null
  const target = sameOriginUrl(targetOrigin, pathname)
  if (!target) return null
  target.searchParams.set(BAND_REDIRECT_MARKER, '1')
  return target.href
}

/** L'adresse porte le marqueur de redirection (`?autre-groupe=1`). */
export function hasBandRedirectMarker(search: string | null | undefined): boolean {
  return new URLSearchParams(search ?? '').has(BAND_REDIRECT_MARKER)
}

function readStoredDevBand(storage: Pick<Storage, 'getItem'> | null): string | null {
  try {
    return storage?.getItem(DEV_BAND_STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/**
 * Au démarrage (main.tsx) : retient sur l'appareil le groupe choisi par `?groupe=<slug>`, ou
 * l'oublie avec `?groupe=` vide. Sans effet sur `band-manager.org` et ses sous-domaines.
 */
export function rememberDevBandChoice(
  location: Pick<Location, 'hostname' | 'search'> = window.location,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = browserStorage()
): void {
  if (resolveHostBand({ hostname: location.hostname }).kind !== 'dev') return
  const params = new URLSearchParams(location.search)
  if (!params.has(DEV_BAND_PARAM)) return
  const raw = params.get(DEV_BAND_PARAM)?.trim() ?? ''
  const slug = normalizeSlug(raw)
  try {
    if (raw === '') storage?.removeItem(DEV_BAND_STORAGE_KEY)
    else if (slug) storage?.setItem(DEV_BAND_STORAGE_KEY, slug)
  } catch {
    // Stockage indisponible (navigation privée) : le choix vaut pour cette page seulement.
  }
}

let hostBandOfThisPage: HostBand | null = null

/**
 * Groupe de l'adresse de la page courante. Calculé une fois par chargement : l'adresse ne change
 * qu'au rechargement (sous-domaine fixe, et `?groupe=` retenu au démarrage).
 */
export function currentHostBand(): HostBand {
  if (hostBandOfThisPage) return hostBandOfThisPage
  if (typeof window === 'undefined') return { kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false }
  hostBandOfThisPage = resolveHostBand({
    hostname: window.location.hostname,
    search: window.location.search,
    storedSlug: readStoredDevBand(browserStorage()),
    envSlug: import.meta.env.VITE_BAND_SLUG,
  })
  return hostBandOfThisPage
}

/** Tests uniquement : oublie le groupe d'adresse calculé pour la page. */
export function resetCurrentHostBandForTests(): void {
  hostBandOfThisPage = null
}

/** Navigation vers l'adresse du groupe du compte (isolée pour être simulée dans les tests). */
export function replaceLocation(url: string): void {
  window.location.replace(url)
}

/**
 * Nom public d'un groupe, pour la page de connexion de son adresse (avant toute connexion).
 * Passe par la fonction `band_public_name` (contrat BAR-1167 §5, BAR-1168) : un slug exact donne
 * un nom, jamais une liste ; `null` pour un slug inconnu. Toute erreur (fonction absente, réseau)
 * donne aussi `null` : la page de connexion reste alors celle de `band-manager.org`.
 * Affichage seulement : le slug n'est l'autorité de rien (G18).
 */
export async function fetchPublicBandName(slug: string): Promise<string | null> {
  if (!isValidBandSlug(slug)) return null
  if (isE2EMode()) return slug === E2E_BAND.slug ? E2E_BAND.name : null
  try {
    const { data, error } = await supabase.rpc('band_public_name', { p_slug: slug })
    if (error) return null
    // Typée `string`, mais la fonction renvoie `null` pour un slug inconnu.
    const name = typeof data === 'string' ? data.trim() : ''
    return name || null
  } catch {
    return null
  }
}
