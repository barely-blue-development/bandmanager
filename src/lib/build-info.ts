/**
 * Numéro de version de l'application (BAR-37).
 *
 * Calculé au moment du build (vite.config.ts) puis figé dans le bundle via
 * `__APP_BUILD_INFO__`. Chaque nouveau commit déployé produit un numéro
 * différent, sans action manuelle :
 *
 *   0.1.0+a1b2c3d
 *   │     └─ commit git du build (VERCEL_GIT_COMMIT_SHA sur Vercel)
 *   └─ version « produit » de package.json (à monter à la main pour une release)
 *
 * Le SHA permet de retrouver le commit sur GitHub et le déploiement sur Vercel
 * (les déploiements Vercel affichent le même SHA court).
 *
 * Ce module ne doit dépendre de rien (il est importé par vite.config.ts).
 */

export interface BuildInfo {
  /** Version affichée, ex. `0.1.0+a1b2c3d`. */
  version: string
  /** Version de package.json, ex. `0.1.0`. */
  semver: string
  /** SHA court (7 caractères) ou `local` si inconnu. */
  commit: string
  /** Branche git, si connue. */
  branch: string | null
  /** `production`, `preview`, `development` (Vercel) ou `local`. */
  environment: string
  /** Date du build, ISO 8601. */
  builtAt: string
  /** Lien vers le commit sur GitHub, si le dépôt est connu. */
  commitUrl: string | null
}

export interface BuildEnv {
  [key: string]: string | undefined
  VERCEL_GIT_COMMIT_SHA?: string
  VERCEL_GIT_COMMIT_REF?: string
  VERCEL_GIT_REPO_OWNER?: string
  VERCEL_GIT_REPO_SLUG?: string
  VERCEL_ENV?: string
}

/** Repli hors Vercel (build local) : infos lues depuis le dépôt git, si disponible. */
export interface GitFallback {
  sha?: string | null
  branch?: string | null
}

const DEFAULT_REPO = 'mathieusab/bandmanager'

export function computeBuildInfo(
  semver: string,
  env: BuildEnv,
  git: GitFallback = {},
  now: Date = new Date(),
): BuildInfo {
  const fullSha = (env.VERCEL_GIT_COMMIT_SHA || git.sha || '').trim()
  const commit = fullSha ? fullSha.slice(0, 7) : 'local'
  const branch = (env.VERCEL_GIT_COMMIT_REF || git.branch || '').trim() || null
  const repo =
    env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG
      ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`
      : DEFAULT_REPO

  return {
    version: `${semver}+${commit}`,
    semver,
    commit,
    branch,
    environment: env.VERCEL_ENV || 'local',
    builtAt: now.toISOString(),
    commitUrl: fullSha ? `https://github.com/${repo}/commit/${fullSha}` : null,
  }
}

/** Date du build lisible en français, ex. « 7 déc. 2026, 14:32 ». */
export function formatBuildDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Paris',
  })
}
